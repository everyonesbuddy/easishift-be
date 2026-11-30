/**
 * HQ government contracts: federal listings from SAM.gov (pulled daily),
 * state, county and city ones added by hand, and where we stand on each,
 * from new through reviewing and bidding to won or lost.
 */
const mongoose = require("mongoose");
const HqGovListing = require("../models/hqGovListingModel");
const HqGovPortal = require("../models/hqGovPortalModel");
const gov = require("../utils/hq/gov");
const sam = require("../utils/hq/samGov");
const fb = require("../utils/hq/facebook");

const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));
const fail = (res, status, message) => res.status(status).json({ message });

const TEXT = ["title", "agency", "state", "solicitationNumber", "value", "notes", "url"];
const DATES = ["dueAt", "questionsDueAt"];
const LEVELS = ["federal", "state", "county", "city", "other"];

/** What can be set from HQ, cleaned. */
function clean(b = {}) {
  const out = {};
  for (const k of TEXT) if (b[k] !== undefined) out[k] = String(b[k] || "").trim().slice(0, k === "notes" ? 8000 : 400);
  if (out.url !== undefined) out.url = out.url ? fb.fullUrl(out.url) : "";
  if (out.state !== undefined) out.state = out.state.slice(0, 40);
  for (const k of DATES) {
    if (b[k] === undefined) continue;
    const d = b[k] ? new Date(b[k]) : null;
    out[k] = d && !Number.isNaN(d.getTime()) ? d : null;
  }
  if (b.level !== undefined && LEVELS.includes(b.level)) out.level = b.level;
  if (b.status !== undefined && gov.STATUSES[b.status]) out.status = b.status;
  if (b.portalId !== undefined) out.portalId = isId(b.portalId) ? b.portalId : null;
  if (b.foundOn !== undefined) out.foundOn = String(b.foundOn || "").trim().slice(0, 120);
  if (Array.isArray(b.checklist)) {
    out.checklist = b.checklist
      .map((c) => ({ text: String(c?.text || "").trim().slice(0, 300), done: Boolean(c?.done) }))
      .filter((c) => c.text)
      .slice(0, 40);
  }
  return out;
}

const shape = (l) => ({ ...l, _id: String(l._id), statusLabel: gov.STATUSES[l.status] || l.status });

async function feedState() {
  const s = await sam.state();
  return { on: sam.isConfigured(), running: sam.isRunning(), lastFetchAt: s.lastFetchAt || null, lastTriedAt: s.lastTriedAt || null, lastError: s.lastError || "", lastAdded: s.lastAdded ?? null };
}

/** GET /hq/gov: everything, newest first within each status, plus the feed's state and the deadlines. */
exports.list = async (req, res, next) => {
  try {
    const [rows, portalRows] = await Promise.all([HqGovListing.find({}).sort({ dueAt: 1, createdAt: -1 }).limit(2000).lean(), HqGovPortal.find({}).sort({ name: 1 }).lean()]);
    const listings = rows.map(shape);
    const portals = portalRows.map(shapePortal);
    const names = new Map(portals.map((p) => [p._id, p.name]));
    for (const l of listings) l.foundOn = l.foundOn || (l.portalId ? names.get(String(l.portalId)) || "" : l.source === "sam" ? "SAM.gov" : "");
    const used = [...new Set(listings.map((l) => l.foundOn).filter(Boolean))];
    res.json({
      listings,
      statuses: gov.STATUSES,
      feed: await feedState(),
      deadlines: gov.deadlineTodos(listings),
      checklist: gov.CHECKLIST,
      portals,
      portalTodos: gov.portalTodos(portalRows),
      registration: gov.REGISTRATION,
      terms: gov.TERMS,
      sources: [...new Set([...gov.SOURCES, ...used])],
      startersMissing: gov.PORTAL_STARTERS.filter((s) => !portals.some((p) => p.name.toLowerCase() === s.name.toLowerCase())).length,
    });
  } catch (err) {
    next(err);
  }
};

/** POST /hq/gov: add a listing by hand (state, county, city, or a federal one the feed missed). */
exports.create = async (req, res, next) => {
  try {
    const body = clean(req.body);
    if (!body.title) return fail(res, 400, "Give it a title.");
    const status = body.status && body.status !== "new" ? body.status : "reviewing";
    const doc = await HqGovListing.create({ level: "state", ...body, source: "manual", status, statusAt: new Date(), checklist: body.checklist || (status === "bidding" ? gov.CHECKLIST.map((text) => ({ text, done: false })) : []) });
    res.status(201).json(shape(doc.toObject()));
  } catch (err) {
    next(err);
  }
};

/** PATCH /hq/gov/:id: status, dates, notes, checklist. Moving to bidding adds the checklist if it has none. */
exports.update = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return fail(res, 404, "That listing is gone");
    const l = await HqGovListing.findById(req.params.id).lean();
    if (!l) return fail(res, 404, "That listing is gone");
    const set = clean(req.body);
    if (set.title === "") delete set.title;
    if (set.status && set.status !== l.status) {
      set.statusAt = new Date();
      if (set.status === "bidding" && !(set.checklist || l.checklist || []).length) set.checklist = gov.CHECKLIST.map((text) => ({ text, done: false }));
    }
    const doc = await HqGovListing.findByIdAndUpdate(l._id, { $set: set }, { new: true }).lean();
    res.json(shape(doc));
  } catch (err) {
    next(err);
  }
};

/** DELETE /hq/gov/:id: only ones you added by hand (feed ones are marked "Not for us", so they don't come back). */
exports.remove = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return fail(res, 404, "That listing is gone");
    const l = await HqGovListing.findById(req.params.id).select("source").lean();
    if (!l) return fail(res, 404, "That listing is gone");
    if (l.source === "sam") return fail(res, 400, "Mark it \"Not for us\" instead, so the feed doesn't add it again.");
    await HqGovListing.deleteOne({ _id: l._id });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /hq/gov/refresh: start a pull from SAM.gov and answer straight away
 * (it can take a few minutes, longer than a web request may last). The page
 * checks back until the feed's lastTriedAt moves.
 */
exports.refresh = async (req, res, next) => {
  try {
    if (!sam.isConfigured()) return fail(res, 400, "Add SAM_GOV_API_KEY to turn on the federal feed.");
    sam.start().catch((err) => console.error("🚫 HQ SAM.gov pull failed:", err));
    res.status(202).json({ started: true, feed: await feedState() });
  } catch (err) {
    next(err);
  }
};

/**
 * Deadlines for This week; never fails the page. Listings found anywhere are
 * added by hand with where they were found, so there are no reminders to
 * check portals.
 */
exports.deadlines = async (now = new Date(), tz) => {
  try {
    const listings = await HqGovListing.find({ status: { $in: ["reviewing", "bidding"] } }).select("title agency url status dueAt questionsDueAt checklist").lean();
    return gov.deadlineTodos(listings, { now, tz });
  } catch {
    return [];
  }
};

// ── Places we check by hand ────────────────────────────────────────────────

const PORTAL_TEXT = ["name", "url", "state", "how", "blocker", "notes"];
const PORTAL_LEVELS = ["federal", "state", "county", "city", "cooperative", "other"];

function cleanPortal(b = {}) {
  const out = {};
  for (const k of PORTAL_TEXT) if (b[k] !== undefined) out[k] = String(b[k] || "").trim().slice(0, k === "notes" || k === "how" ? 4000 : 400);
  if (out.url) out.url = fb.fullUrl(out.url);
  if (out.state !== undefined) out.state = out.state.slice(0, 40);
  if (b.level !== undefined && PORTAL_LEVELS.includes(b.level)) out.level = b.level;
  if (b.registration !== undefined && gov.REGISTRATION[b.registration]) out.registration = b.registration;
  if (b.active !== undefined) out.active = Boolean(b.active);
  if (b.everyDays !== undefined) out.everyDays = Math.min(90, Math.max(1, Math.round(Number(b.everyDays)) || 7));
  if (b.terms !== undefined) {
    const list = Array.isArray(b.terms) ? b.terms : String(b.terms || "").split(/[,\n]/);
    out.terms = [...new Set(list.map((t) => String(t || "").trim().slice(0, 80)).filter(Boolean))].slice(0, 30);
  }
  return out;
}

function shapePortal(p) {
  const due = gov.portalDueAt(p);
  return { ...p, _id: String(p._id), registrationLabel: gov.REGISTRATION[p.registration] || p.registration, dueAt: due, due: p.active !== false && (!due || due <= new Date()), checks: (p.checks || []).slice(0, 10) };
}

/** POST /hq/gov/portals: a place to check by hand. */
exports.createPortal = async (req, res, next) => {
  try {
    const body = cleanPortal(req.body);
    if (!body.name) return fail(res, 400, "Give it a name.");
    const doc = await HqGovPortal.create({ terms: gov.TERMS, ...body });
    res.status(201).json(shapePortal(doc.toObject()));
  } catch (err) {
    next(err);
  }
};

/** PATCH /hq/gov/portals/:id */
exports.updatePortal = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return fail(res, 404, "That place is gone");
    const set = cleanPortal(req.body);
    if (set.name === "") delete set.name;
    const doc = await HqGovPortal.findByIdAndUpdate(req.params.id, { $set: set }, { new: true, runValidators: true }).lean();
    if (!doc) return fail(res, 404, "That place is gone");
    res.json(shapePortal(doc));
  } catch (err) {
    next(err);
  }
};

/** DELETE /hq/gov/portals/:id (listings found there keep their details). */
exports.removePortal = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return fail(res, 404, "That place is gone");
    const r = await HqGovPortal.deleteOne({ _id: req.params.id });
    if (!r.deletedCount) return fail(res, 404, "That place is gone");
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
};

/** POST /hq/gov/portals/:id/checked { found, note }: you looked; the next check is everyDays from now. */
exports.checkedPortal = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return fail(res, 404, "That place is gone");
    const check = {
      at: new Date(),
      found: Math.max(0, Math.min(500, Math.round(Number(req.body?.found)) || 0)),
      note: String(req.body?.note || "").trim().slice(0, 1000),
      by: req.hqUser?.name || req.hqUser?.email || "",
    };
    const doc = await HqGovPortal.findByIdAndUpdate(req.params.id, { $set: { lastCheckedAt: check.at }, $push: { checks: { $each: [check], $position: 0, $slice: 50 } } }, { new: true }).lean();
    if (!doc) return fail(res, 404, "That place is gone");
    res.json(shapePortal(doc));
  } catch (err) {
    next(err);
  }
};

/** POST /hq/gov/portals/starters: add the starter places you don't have yet (by name). */
exports.addStarterPortals = async (req, res, next) => {
  try {
    const have = new Set((await HqGovPortal.find({}).select("name").lean()).map((p) => p.name.toLowerCase()));
    const add = gov.PORTAL_STARTERS.filter((s) => !have.has(s.name.toLowerCase()));
    if (add.length) await HqGovPortal.insertMany(add);
    res.json({ added: add.length });
  } catch (err) {
    next(err);
  }
};
