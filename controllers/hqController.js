/**
 * HQ: WiserShifts' own command center (founders only; HQ accounts and
 * sign-in are separate from workspaces, see middleware/hqAuthMiddleware). Facilities we market to, the people
 * there, who signed up and how they're doing, what to do next, and the
 * marketing numbers from Klaviyo, GA4, Search Console, YouTube, LinkedIn
 * and the Contentful blog.
 */
const mongoose = require("mongoose");
const HqFacility = require("../models/hqFacilityModel");
const HqContact = require("../models/hqContactModel");
const HqActivity = require("../models/hqActivityModel");
const HqLead = require("../models/hqLeadModel");
const HqEmailSignal = require("../models/hqEmailSignalModel");
const HqSync = require("../models/hqSyncModel");
const HqLinkedinPost = require("../models/hqLinkedinPostModel");
const { loadWorkspaces } = require("../utils/hq/productSignals");
const { KINDS } = require("../utils/hq/workspaceTags");
const HqWorkspaceTag = require("../models/hqWorkspaceTagModel");
const Tenant = require("../models/tenantModel");
const { buildPlays } = require("../utils/hq/plays");
const { buildContentPlays } = require("../utils/hq/contentPlays");
const { lastWeeks, dayToDate } = require("../utils/hq/weeks");
const { linkSignups } = require("../utils/hq/linkSignups");
const { LABELS, roleFromTitle, CHAMPIONS } = require("../utils/hq/roles");
const { domainOf } = require("../utils/hq/domain");
const importCsv = require("../utils/hq/importCsv");
const klaviyo = require("../utils/hq/klaviyo");
const google = require("../utils/hq/google");
const youtube = require("../utils/hq/youtube");
const contentful = require("../utils/hq/contentful");

const HOUR = 60 * 60 * 1000;
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const by = (req) => req.hqUser?.name || req.hqUser?.email || "";
const errText = (err) =>
  err?.response?.data?.error?.message || err?.response?.data?.errors?.[0]?.detail || err?.response?.data?.message || err?.message || "Failed";

const FACILITY_FIELDS = [
  "name", "accountType", "placeholder", "city", "state", "timeZone", "facilityType", "group", "buildingsInGroup", "website", "frontDeskPhone",
  "tier", "score", "whyTier", "stage", "attempts", "lastCallDate", "nextStep", "nextDate", "scheduler",
  "currentTool", "biggestPain", "notes", "test",
];
const CONTACT_FIELDS = ["name", "title", "role", "email", "phone", "linkedin", "group", "facilityId", "facilityName", "priority", "rep", "emailReply", "dealClosed", "notes", "test"];
const pick = (body, fields) => Object.fromEntries(fields.filter((f) => body?.[f] !== undefined).map((f) => [f, body[f]]));

// Tests are hidden unless you ask for them (?tests=1 lists only the tests).
const testFilter = (query) => (query.tests === "1" ? true : { $ne: true });
const TEST_NOTE = "Marked test on its HQ facility";

/**
 * A record marked as a test leaves this week's list (what's not done yet).
 * A facility with a workspace tags the workspace as a test too, so it's off
 * customer counts; unmarking removes only a tag this made.
 */
async function afterTestChange({ test, ids = [], tenantId = null, who = "" }) {
  if (test) {
    const HqWeekPlan = require("../models/hqWeekPlanModel");
    const { lastWeeks } = require("../utils/hq/weeks");
    const key = lastWeeks(1, new Date())[0].key;
    await HqWeekPlan.updateOne({ weekKey: key }, { $pull: { items: { refId: { $in: ids }, done: { $ne: true } } } });
  }
  if (!tenantId) return;
  if (test) await HqWorkspaceTag.updateOne({ tenantId }, { $setOnInsert: { kind: "test", note: TEST_NOTE, by: who } }, { upsert: true });
  else await HqWorkspaceTag.deleteOne({ tenantId, note: TEST_NOTE });
}

/** email -> signal */
async function signalsFor(emails) {
  const list = emails.filter(Boolean);
  if (!list.length) return new Map();
  const rows = await HqEmailSignal.find({ email: { $in: list } }).lean();
  return new Map(rows.map((r) => [r.email, r]));
}

/** id -> newest activity date, for facilities and contacts */
async function lastTouchMap() {
  const rows = await HqActivity.aggregate([
    { $match: { kind: { $ne: "note" } } },
    { $group: { _id: { f: "$facilityId", c: "$contactId" }, at: { $max: "$at" } } },
  ]);
  const m = new Map();
  const bump = (k, at) => {
    if (!k) return;
    const key = String(k);
    if (!m.has(key) || m.get(key) < at) m.set(key, at);
  };
  for (const r of rows) {
    bump(r._id.f, r.at);
    bump(r._id.c, r.at);
  }
  return m;
}

/** Cached outside report (1 hour), refreshed on ?refresh=1. */
async function cached(key, ttlMs, refresh, load) {
  const doc = await HqSync.findOne({ key }).lean();
  if (!refresh && doc?.data && doc.lastOkAt && Date.now() - new Date(doc.lastOkAt) < ttlMs) {
    return { data: doc.data, fetchedAt: doc.lastOkAt, error: "" };
  }
  try {
    const data = await load();
    const now = new Date();
    await HqSync.updateOne({ key }, { $set: { data, lastOkAt: now, lastRunAt: now, error: "" } }, { upsert: true });
    return { data, fetchedAt: now, error: "" };
  } catch (err) {
    const error = errText(err).slice(0, 300);
    await HqSync.updateOne({ key }, { $set: { lastRunAt: new Date(), error } }, { upsert: true });
    // Show the last good copy if there is one.
    return { data: doc?.data || null, fetchedAt: doc?.lastOkAt || null, error };
  }
}

// ── Access / connections ────────────────────────────────────────────────────
exports.getAccess = (req, res) => res.json({ ok: true, email: req.hqUser.email });

const CONNECTIONS = () => [
  { key: "klaviyo", name: "Klaviyo", configured: klaviyo.isConfigured(), env: ["KLAVIYO_PRIVATE_KEY", "KLAVIYO_LIST_ID"], what: "Email clicks per person (real vs scanner), calculator sign-ups" },
  { key: "ga4", name: "Google Analytics", configured: google.gaConfigured(), env: ["GOOGLE_SERVICE_ACCOUNT_JSON", "GA4_PROPERTY_ID"], what: "Website visitors, top pages, sources, sign-ups" },
  { key: "gsc", name: "Search Console", configured: google.gscConfigured(), env: ["GOOGLE_SERVICE_ACCOUNT_JSON", "GSC_SITE_URL"], what: "Google searches that found us, clicks, positions" },
  { key: "sheets", name: "Google Sheets", configured: google.sheetsConfigured(), env: ["GOOGLE_SERVICE_ACCOUNT_JSON"], what: "Bring in new rows from your CRM sheet (set up above)" },
  { key: "youtube", name: "YouTube", configured: youtube.isConfigured(), env: ["YOUTUBE_API_KEY", "YOUTUBE_CHANNEL_ID"], what: "Subscribers, views per video" },
  { key: "contentful", name: "Contentful", configured: contentful.isConfigured(), env: ["CONTENTFUL_SPACE_ID", "CONTENTFUL_DELIVERY_TOKEN", "CONTENTFUL_ENVIRONMENT"], what: "Blog posts" },
  { key: "linkedin", name: "LinkedIn", configured: true, env: [], what: "Upload your LinkedIn analytics export (no API for personal posts)" },
];

exports.getConnections = async (req, res, next) => {
  try {
    const syncs = await HqSync.find({}).select("key lastRunAt lastOkAt error").lean();
    const s = new Map(syncs.map((x) => [x.key, x]));
    const linkedinPosts = await HqLinkedinPost.countDocuments();
    res.json({
      connections: CONNECTIONS().map((c) => {
        const sync = s.get(c.key) || s.get({ ga4: "web", gsc: "search", youtube: "video", contentful: "blog" }[c.key]);
        return {
          ...c,
          lastOkAt: sync?.lastOkAt || null,
          error: sync?.error || "",
          ...(c.key === "linkedin" ? { configured: linkedinPosts > 0, posts: linkedinPosts } : {}),
        };
      }),
    });
  } catch (err) {
    next(err);
  }
};

// ── Overview ───────────────────────────────────────────────────────────────
exports.getOverview = async (req, res, next) => {
  try {
    const now = new Date();
    const workspaces = await loadWorkspaces({ now });
    await linkSignups(workspaces);
    const [facilities, contacts, roleCounts, emailTotals, leads7, plays] = await Promise.all([
      HqFacility.countDocuments(),
      HqContact.countDocuments(),
      HqContact.aggregate([{ $group: { _id: "$role", n: { $sum: 1 } } }]),
      HqEmailSignal.aggregate([
        { $group: { _id: null, people: { $sum: 1 }, delivered: { $sum: "$delivered" }, human: { $sum: "$humanClicks" }, bot: { $sum: "$botClicks" }, clickers: { $sum: { $cond: [{ $gt: ["$humanClicks", 0] }, 1, 0] } } } },
      ]),
      HqLead.countDocuments({ createdAt: { $gte: new Date(now - 7 * 24 * HOUR) } }),
      computePlays(now, workspaces),
    ]);
    const week = 7 * 24 * HOUR;
    res.json({
      facilities,
      contacts,
      contactsByRole: Object.fromEntries(roleCounts.map((r) => [r._id || "other", r.n])),
      roleLabels: LABELS,
      signups: {
        total: workspaces.length,
        last7: workspaces.filter((w) => now - new Date(w.createdAt) <= week).length,
        active: workspaces.filter((w) => w.active).length,
        paid: workspaces.filter((w) => w.paid).length,
        trialing: workspaces.filter((w) => w.trialDaysLeft !== null).length,
      },
      email: emailTotals[0] ? { ...emailTotals[0], _id: undefined } : { people: 0, delivered: 0, human: 0, bot: 0, clickers: 0 },
      leads7,
      plays: { total: plays.length, today: plays.filter((p) => p.priority === 1).length, top: plays.slice(0, 6) },
      connections: CONNECTIONS().map(({ key, name, configured }) => ({ key, name, configured })),
    });
  } catch (err) {
    next(err);
  }
};

// ── Plays ──────────────────────────────────────────────────────────────────
async function computePlays(now, workspaces) {
  // Required here: these controllers require this one's helpers indirectly.
  const { loadItems } = require("./hqContentPlanController");
  const { scoreboard, ensureSeeded } = require("./hqPlaybookController");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  await ensureSeeded();
  const [facilities, contacts, lastTouch, done, leads, items, playbook] = await Promise.all([
    HqFacility.find({}).select("name group tenantId tier stage nextDate nextStep scheduler").lean(),
    HqContact.find({}).select("name title role email group facilityId emailReply").lean(),
    lastTouchMap(),
    HqActivity.distinct("playKey", { playKey: { $type: "string" } }),
    HqLead.find({ createdAt: { $gte: new Date(now - 10 * 24 * HOUR) } }).sort({ createdAt: -1 }).lean(),
    loadItems(),
    HqPlaybookPlay.find({ active: true }).lean(),
  ]);
  const doneKeys = new Set(done);
  const signals = await signalsFor([...contacts.map((c) => c.email), ...leads.map((l) => l.email)]);
  const people = buildPlays({ workspaces, facilities, contacts, signals, lastTouch, leads, doneKeys, now });

  const week = lastWeeks(1, now)[0];
  const counts = new Map((await scoreboard(playbook, [week])).map((x) => [x.playId, x.weeks[0]]));
  const dayOfWeek = Math.min(6, Math.max(0, Math.floor((now - week.start) / (24 * HOUR))));
  const content = buildContentPlays({
    items,
    plays: playbook.map((p) => ({ ...p, done: counts.get(String(p._id)) || 0 })),
    now,
    dayOfWeek,
    weekKey: week.key,
    weekStart: week.start,
    doneKeys,
  });

  const fName = new Map(facilities.map((f) => [String(f._id), f.name]));
  const cName = new Map(contacts.map((c) => [String(c._id), { name: c.name, title: c.title, email: c.email }]));
  return [...people, ...content.filter((p) => p.kind !== "cadence")]
    .sort((a, b) => a.priority - b.priority)
    .map((p) => ({
      ...p,
      roleLabel: LABELS[p.role] || "",
      facilityName: p.facilityId ? fName.get(p.facilityId) || "" : "",
      contact: p.contactId ? cName.get(p.contactId) || null : null,
    }));
}

exports.getPlays = async (req, res, next) => {
  try {
    const now = new Date();
    const workspaces = await loadWorkspaces({ now });
    await linkSignups(workspaces);
    let plays = await computePlays(now, workspaces);
    if (req.query.role) plays = plays.filter((p) => p.role === req.query.role);
    if (req.query.kind) plays = plays.filter((p) => p.kind === req.query.kind);
    res.json({ plays });
  } catch (err) {
    next(err);
  }
};

exports.completePlay = async (req, res, next) => {
  try {
    const { key, notes = "", outcome = "Done", facilityId = null, contactId = null } = req.body || {};
    if (!key || typeof key !== "string") return res.status(400).json({ message: "key is required" });
    const act = await HqActivity.create({
      playKey: key.slice(0, 200),
      kind: "note",
      outcome: String(outcome).slice(0, 200),
      notes: String(notes).slice(0, 4000),
      facilityId: isId(facilityId) ? facilityId : null,
      contactId: isId(contactId) ? contactId : null,
      by: by(req),
    });
    res.status(201).json({ activity: act });
  } catch (err) {
    next(err);
  }
};

// ── Facilities ─────────────────────────────────────────────────────────────
exports.listFacilities = async (req, res, next) => {
  try {
    const { q, tier, stage, state, group, customers, kind, sort = "tier" } = req.query;
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    const page = Math.max(1, Number(req.query.page) || 1);
    const filter = { test: testFilter(req.query) };
    if (q) {
      const re = new RegExp(escapeRe(q), "i");
      filter.$or = [{ name: re }, { group: re }, { city: re }, { ref: re }, { "scheduler.name": re }];
    }
    if (tier) filter.tier = Number(tier);
    if (stage) filter.stage = stage;
    if (state) filter.state = state;
    if (group) filter.group = group;
    if (customers === "1") filter.tenantId = { $ne: null };
    if (customers === "0") filter.tenantId = null;
    if (kind === "company") filter.accountType = "company";
    if (kind === "group") filter.accountType = "group";
    if (kind === "building") filter.accountType = { $nin: ["company", "group"] };
    const sorts = { tier: { tier: 1, score: -1, name: 1 }, name: { name: 1 }, next: { nextDate: 1 }, recent: { updatedAt: -1 } };
    const [rows, total, stages, states] = await Promise.all([
      HqFacility.find(filter).select("-imported").sort(sorts[sort] || sorts.tier).skip((page - 1) * limit).limit(limit).lean(),
      HqFacility.countDocuments(filter),
      HqFacility.distinct("stage"),
      HqFacility.distinct("state"),
    ]);
    const ids = rows.map((r) => r._id);
    const contacts = await HqContact.find({ facilityId: { $in: ids } }).select("facilityId role email").lean();
    const signals = await signalsFor(contacts.map((c) => c.email));
    const per = new Map();
    for (const c of contacts) {
      const k = String(c.facilityId);
      const e = per.get(k) || { contacts: 0, leaders: 0, humanClicks: 0 };
      e.contacts += 1;
      if (c.role !== "scheduler" && c.role !== "other") e.leaders += 1;
      e.humanClicks += signals.get(c.email)?.humanClicks || 0;
      per.set(k, e);
    }
    // Each group's facilities: how many on our list, how many are customers, how many to rename.
    const groupNames = rows.filter((r) => r.accountType === "group").map((r) => r.group || r.name);
    const members = new Map();
    if (groupNames.length) {
      const inGroups = await HqFacility.find({ group: { $in: groupNames }, accountType: { $nin: ["group", "company"] }, test: { $ne: true } }).select("group tenantId placeholder").lean();
      const fake = new Set(((await require("../utils/hq/workspaceTags").taggedIds()) || []).map(String));
      for (const m of inGroups) {
        if (m.tenantId && fake.has(String(m.tenantId))) continue;
        const e = members.get(m.group) || { facilities: 0, customers: 0, placeholders: 0 };
        e.facilities += 1;
        if (m.tenantId) e.customers += 1;
        if (m.placeholder) e.placeholders += 1;
        members.set(m.group, e);
      }
    }
    res.json({
      total,
      page,
      limit,
      stages: stages.filter(Boolean).sort(),
      states: states.filter(Boolean).sort(),
      facilities: rows.map((r) => ({
        ...r,
        ...(per.get(String(r._id)) || { contacts: 0, leaders: 0, humanClicks: 0 }),
        customer: Boolean(r.tenantId),
        ...(r.accountType === "group" ? { members: members.get(r.group || r.name) || { facilities: 0, customers: 0, placeholders: 0 } } : {}),
      })),
    });
  } catch (err) {
    next(err);
  }
};

exports.getFacility = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: "Not found" });
    const facility = await HqFacility.findById(req.params.id).select("-imported").lean();
    if (!facility) return res.status(404).json({ message: "Not found" });
    const [contacts, activities, workspace, sameGroup] = await Promise.all([
      HqContact.find({ facilityId: facility._id }).select("-imported").sort({ role: 1, name: 1 }).lean(),
      HqActivity.find({ facilityId: facility._id }).sort({ at: -1 }).limit(100).lean(),
      facility.tenantId ? loadWorkspaces({ tenantIds: [facility.tenantId] }).then((w) => w[0] || null) : null,
      facility.group
        ? HqFacility.find({ group: facility.group, _id: { $ne: facility._id }, test: { $ne: true } }).select("name city state tenantId tier stage accountType placeholder lastCallDate").sort({ accountType: -1, name: 1 }).limit(60).lean()
        : [],
    ]);
    // The group record above this building (or this record, when it is the group).
    const isGroup = facility.accountType === "group";
    const groupRecord = !isGroup && facility.group ? await HqFacility.findOne({ accountType: "group", group: facility.group }).select("name group").lean() : null;
    // Group-level people: at the group record, or with the group's name and no building.
    const groupContacts = facility.group && !isGroup
      ? await HqContact.find({ $or: [...(groupRecord ? [{ facilityId: groupRecord._id }] : []), { group: facility.group, facilityId: null }] }).select("name title role email phone linkedin facilityName facilityId test").limit(50).lean()
      : [];
    // A group's buildings: where each one is, and which pay.
    let groupSummary = null;
    if (isGroup) {
      const { buildingStep } = require("../utils/hq/groups");
      const { championBuildings } = require("../utils/hq/weekPlan");
      // Facilities on a workspace tagged test, demo or app review aren't real: leave them out.
      const fake = new Set(((await require("../utils/hq/workspaceTags").taggedIds()) || []).map(String));
      for (let i = sameGroup.length - 1; i >= 0; i -= 1) if (sameGroup[i].tenantId && fake.has(String(sameGroup[i].tenantId))) sameGroup.splice(i, 1);
      const buildings = sameGroup.filter((b) => b.accountType !== "group" && b.accountType !== "company");
      const [ws, acts, plays] = await Promise.all([
        loadWorkspaces({ tenantIds: buildings.filter((b) => b.tenantId).map((b) => b.tenantId) }),
        HqActivity.find({ facilityId: { $in: buildings.map((b) => b._id) } }).select("playId facilityId outcome at").lean(),
        require("../models/hqPlaybookPlayModel").find({}).select("audience").lean(),
      ]);
      const paid = new Set(ws.filter((w) => w.paid).map((w) => String(w.tenantId)));
      const inside = championBuildings(acts, plays);
      for (const b of sameGroup) b.step = b.accountType === "group" ? null : buildingStep(b, { paid, inside });
      groupSummary = {
        buildings: buildings.length,
        expected: facility.buildingsInGroup || null,
        paying: buildings.filter((b) => b.step?.key === "paying").map((b) => b.name),
        using: buildings.filter((b) => b.step?.key === "trial").map((b) => b.name),
        departmentHeadIn: buildings.filter((b) => b.step?.key === "department_head").length,
        placeholders: buildings.filter((b) => b.placeholder).length,
      };
    }
    const signals = await signalsFor([...contacts, ...groupContacts].map((c) => c.email));
    const withSignal = (c) => ({ ...c, signal: signals.get(c.email) || null });
    res.json({
      facility,
      contacts: contacts.map(withSignal),
      groupContacts: groupContacts.map(withSignal),
      activities,
      workspace,
      sameGroup,
      groupRecord,
      groupSummary,
    });
  } catch (err) {
    next(err);
  }
};

exports.createFacility = async (req, res, next) => {
  try {
    const body = pick(req.body, FACILITY_FIELDS);
    if (!String(body.name || "").trim()) return res.status(400).json({ message: "name is required" });
    body.domain = domainOf(body.website);
    if (body.accountType === "group" && !String(body.group || "").trim()) body.group = String(body.name).trim();
    // Every facility sits in a group: one added on its own is a group of one, named like it.
    if ((body.accountType || "building") === "building" && !String(body.group || "").trim()) body.group = String(body.name).trim();
    const facility = await HqFacility.create({ ...body, source: "manual" });
    await ensureGroupRecord(facility);
    res.status(201).json({ facility });
  } catch (err) {
    next(err);
  }
};

/**
 * A building put in a group gets the group's record if there isn't one yet,
 * so "Silver Comet's group is Cavalier Senior Living" is all it takes.
 */
async function ensureGroupRecord(f) {
  const name = String(f?.group || "").trim();
  if (!name || f.accountType === "company") return;
  if (f.accountType === "group") return;
  const exists = await HqFacility.exists({ accountType: "group", group: new RegExp(`^${escapeRe(name)}$`, "i") });
  if (!exists) await HqFacility.create({ name, group: name, accountType: "group", state: f.state || "", source: "manual" });
}

/** POST /hq/groups { name, facilities, city, state, website }: a group, with its count of facilities as placeholders to rename. */
exports.createGroup = async (req, res, next) => {
  try {
    const name = String(req.body?.name || "").trim().slice(0, 200);
    if (!name) return res.status(400).json({ message: "Give the group a name." });
    if (await HqFacility.exists({ accountType: "group", group: new RegExp(`^${escapeRe(name)}$`, "i") })) return res.status(409).json({ message: "There's already a group with that name." });
    const { newGroup } = require("../utils/hq/groups");
    const clip = (v, n = 120) => String(v || "").trim().slice(0, n);
    const plan = newGroup({ name, facilities: req.body?.facilities, city: clip(req.body?.city), state: clip(req.body?.state, 40), website: clip(req.body?.website, 300) });
    const group = await HqFacility.create(plan.group);
    if (plan.placeholders.length) await HqFacility.insertMany(plan.placeholders);
    res.status(201).json({ group, placeholders: plan.placeholders.length });
  } catch (err) {
    next(err);
  }
};

/** GET /hq/groups: every group of facilities, for picking one. */
exports.listGroups = async (req, res, next) => {
  try {
    const groups = await HqFacility.find({ accountType: "group" }).select("name group buildingsInGroup").sort({ name: 1 }).lean();
    res.json({ groups: groups.map((g) => ({ _id: String(g._id), name: g.name, group: g.group || g.name, buildingsInGroup: g.buildingsInGroup || null })) });
  } catch (err) {
    next(err);
  }
};

/**
 * Groups of facilities: a group record above its buildings, and placeholder
 * buildings ("<group> · Facility 3") for the ones we only have a count for.
 * Safe to run again: it only adds what's missing.
 */
async function setupGroups() {
  const { planGroups } = require("../utils/hq/groups");
  const facilities = await HqFacility.find({ name: { $exists: true } }).select("name group buildingsInGroup accountType tier website city state").lean();
  const plan = planGroups(facilities);
  for (const a of plan.assign) await HqFacility.updateOne({ _id: a.id, group: { $in: ["", null] } }, { $set: { group: a.group } });
  if (plan.groups.length) await HqFacility.insertMany(plan.groups);
  if (plan.placeholders.length) await HqFacility.insertMany(plan.placeholders);
  return { groups: plan.groups.length, placeholders: plan.placeholders.length, grouped: plan.assign.length };
}
exports.setupGroups = setupGroups;

/** POST /hq/facilities/setup-groups */
exports.setupGroupsRoute = async (req, res, next) => {
  try {
    res.json(await setupGroups());
  } catch (err) {
    next(err);
  }
};

/** POST /hq/facilities/starter-companies: add the contract-services firms we don't have yet (by name). */
exports.addStarterCompanies = async (req, res, next) => {
  try {
    const { STARTERS } = require("../utils/hq/companies");
    const have = new Set((await HqFacility.find({ name: { $in: STARTERS.map((s) => s.name) } }).collation({ locale: "en", strength: 2 }).select("name").lean()).map((f) => f.name.toLowerCase()));
    const add = STARTERS.filter((s) => !have.has(s.name.toLowerCase())).map((s) => ({ ...s, accountType: "company", group: s.name, source: "manual" }));
    if (add.length) await HqFacility.insertMany(add);
    res.json({ added: add.length });
  } catch (err) {
    next(err);
  }
};

exports.updateFacility = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: "Not found" });
    const body = pick(req.body, FACILITY_FIELDS);
    if (body.website !== undefined) body.domain = domainOf(body.website);
    // A placeholder you've renamed is a real building now.
    if (body.name && !/ · Facility \d+$/.test(body.name) && body.placeholder === undefined) body.placeholder = false;
    // A group's name is its group: renaming it moves its facilities and people along.
    const before = body.name ? await HqFacility.findById(req.params.id).select("name group accountType").lean() : null;
    const isGroup = (body.accountType || before?.accountType) === "group";
    if (isGroup && body.name) body.group = body.name.trim();
    const facility = await HqFacility.findByIdAndUpdate(req.params.id, { $set: body }, { new: true, runValidators: true }).lean();
    if (!facility) return res.status(404).json({ message: "Not found" });
    if (isGroup && before?.group && before.group !== body.group) {
      await HqFacility.updateMany({ group: before.group, _id: { $ne: facility._id } }, { $set: { group: body.group } });
      await HqContact.updateMany({ group: before.group }, { $set: { group: body.group } });
    }
    await ensureGroupRecord(facility);
    if (body.test !== undefined) {
      const people = await HqContact.find({ facilityId: facility._id }).distinct("_id");
      await afterTestChange({ test: Boolean(body.test), ids: [facility._id, ...(people || [])], tenantId: facility.tenantId, who: by(req) });
    }
    res.json({ facility });
  } catch (err) {
    next(err);
  }
};

// ── Contacts (people) ──────────────────────────────────────────────────────
exports.listContacts = async (req, res, next) => {
  try {
    const { q, role, group, engaged } = req.query;
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
    const page = Math.max(1, Number(req.query.page) || 1);
    // People marked test, or at a facility marked test, are hidden unless you ask for the tests.
    const testFacilities = await HqFacility.find({ test: true }).distinct("_id");
    const filter = req.query.tests === "1" ? { $or: [{ test: true }, { facilityId: { $in: testFacilities || [] } }] } : { test: { $ne: true }, ...(testFacilities?.length ? { facilityId: { $nin: testFacilities } } : {}) };
    if (q) {
      const re = new RegExp(escapeRe(q), "i");
      filter.$and = [...(filter.$and || []), { $or: [{ name: re }, { email: re }, { title: re }, { group: re }, { facilityName: re }] }];
    }
    if (role) filter.role = role === "leadership" ? { $in: ["executive_director", "assistant_ed", "administrator", "regional", "owner"] } : role === "champions" ? { $in: CHAMPIONS } : role;
    if (group) filter.group = group;
    // Level: people at a group of facilities (the group record, or a group name and no building), or at a building.
    const groupIds = await HqFacility.find({ accountType: "group" }).distinct("_id");
    if (req.query.level === "group") filter.$and = [...(filter.$and || []), { $or: [{ facilityId: { $in: groupIds } }, { facilityId: null, group: { $nin: ["", null] } }] }];
    if (req.query.level === "building") filter.$and = [...(filter.$and || []), { facilityId: { $ne: null, $nin: groupIds } }];
    if (engaged === "1") {
      const clickers = await HqEmailSignal.find({ humanClicks: { $gt: 0 } }).select("email").lean();
      filter.email = { $in: clickers.map((c) => c.email) };
    }
    const [rows, total] = await Promise.all([
      HqContact.find(filter).select("-imported").sort({ updatedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      HqContact.countDocuments(filter),
    ]);
    const signals = await signalsFor(rows.map((r) => r.email));
    const gid = new Set(groupIds.map(String));
    const level = (r) => (r.facilityId ? (gid.has(String(r.facilityId)) ? "group" : "building") : r.group ? "group" : "");
    const contacts = rows.map((r) => ({ ...r, level: level(r), signal: signals.get(r.email) || null }));
    if (engaged === "1") contacts.sort((a, b) => (b.signal?.humanClicks || 0) - (a.signal?.humanClicks || 0));
    res.json({ total, page, limit, roleLabels: LABELS, contacts });
  } catch (err) {
    next(err);
  }
};

exports.createContact = async (req, res, next) => {
  try {
    const body = pick(req.body, CONTACT_FIELDS);
    if (!body.name && !body.email) return res.status(400).json({ message: "name or email is required" });
    if (body.facilityId && !isId(body.facilityId)) body.facilityId = null;
    if (!body.role) body.role = roleFromTitle(body.title);
    const contact = await HqContact.create({ ...body, source: "manual" });
    res.status(201).json({ contact });
  } catch (err) {
    next(err);
  }
};

exports.updateContact = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: "Not found" });
    const body = pick(req.body, CONTACT_FIELDS);
    if (body.facilityId !== undefined && body.facilityId && !isId(body.facilityId)) body.facilityId = null;
    const contact = await HqContact.findByIdAndUpdate(req.params.id, { $set: body }, { new: true, runValidators: true }).lean();
    if (!contact) return res.status(404).json({ message: "Not found" });
    if (body.test !== undefined) await afterTestChange({ test: Boolean(body.test), ids: [contact._id] });
    res.json({ contact });
  } catch (err) {
    next(err);
  }
};

// ── Activities (log a call, email, note) ───────────────────────────────────
exports.createActivity = async (req, res, next) => {
  try {
    const { facilityId, contactId, kind = "note", outcome = "", notes = "", at, nextDate, nextStep, stage, playKey, playId } = req.body || {};
    // A touch is about a facility or person, or is a batch logged against a play ("15 calls").
    if (!isId(facilityId) && !isId(contactId) && !isId(playId)) return res.status(400).json({ message: "Pick a facility, a person or a play" });
    const count = Math.min(500, Math.max(1, Math.round(Number(req.body?.count) || 1)));
    let fid = isId(facilityId) ? facilityId : null;
    if (!fid && isId(contactId)) fid = (await HqContact.findById(contactId).select("facilityId").lean())?.facilityId || null;
    const activity = await HqActivity.create({
      facilityId: fid,
      contactId: isId(contactId) ? contactId : null,
      kind: ["call", "email", "linkedin", "meeting", "note"].includes(kind) ? kind : "note",
      outcome: String(outcome).slice(0, 200),
      notes: String(notes).slice(0, 4000),
      at: at ? dayToDate(at) : new Date(),
      nextDate: nextDate ? new Date(nextDate) : null,
      playKey: typeof playKey === "string" && playKey ? playKey.slice(0, 200) : null,
      playId: isId(playId) ? playId : null,
      count,
      by: by(req),
    });
    // Keep the facility's call-list columns current.
    if (fid) {
      const set = {};
      const inc = {};
      if (kind === "call") {
        set.lastCallDate = activity.at;
        inc.attempts = 1;
      }
      if (nextDate !== undefined) set.nextDate = nextDate ? new Date(nextDate) : null;
      if (nextStep !== undefined) set.nextStep = String(nextStep).slice(0, 200);
      if (stage) set.stage = String(stage).slice(0, 100);
      if (Object.keys(set).length || Object.keys(inc).length) {
        await HqFacility.updateOne({ _id: fid }, { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(inc).length ? { $inc: inc } : {}) });
      }
    }
    res.status(201).json({ activity });
  } catch (err) {
    next(err);
  }
};

const ACTIVITY_KINDS = ["call", "email", "linkedin", "meeting", "note"];

/** Fix a logged touch (HQ is the record, so history is editable). */
exports.updateActivity = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: "Not found" });
    const b = req.body || {};
    const set = {};
    if (b.kind !== undefined) set.kind = ACTIVITY_KINDS.includes(b.kind) ? b.kind : "note";
    if (b.outcome !== undefined) set.outcome = String(b.outcome).slice(0, 200);
    if (b.notes !== undefined) set.notes = String(b.notes).slice(0, 4000);
    if (b.at) set.at = new Date(b.at);
    if (b.nextDate !== undefined) set.nextDate = b.nextDate ? new Date(b.nextDate) : null;
    if (b.contactId !== undefined) set.contactId = isId(b.contactId) ? b.contactId : null;
    if (b.playId !== undefined) set.playId = isId(b.playId) ? b.playId : null;
    if (b.count !== undefined) set.count = Math.min(500, Math.max(1, Math.round(Number(b.count) || 1)));
    if (b.facilityId !== undefined) set.facilityId = isId(b.facilityId) ? b.facilityId : null;
    const activity = await HqActivity.findByIdAndUpdate(req.params.id, { $set: set }, { new: true }).lean();
    if (!activity) return res.status(404).json({ message: "Not found" });
    res.json({ activity });
  } catch (err) {
    next(err);
  }
};

exports.deleteActivity = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: "Not found" });
    const r = await HqActivity.deleteOne({ _id: req.params.id });
    if (!r.deletedCount) return res.status(404).json({ message: "Not found" });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
};

/** Remove a person (their history stays on the facility, unlinked from them). */
exports.deleteContact = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: "Not found" });
    const r = await HqContact.deleteOne({ _id: req.params.id });
    if (!r.deletedCount) return res.status(404).json({ message: "Not found" });
    await HqActivity.updateMany({ contactId: req.params.id }, { $set: { contactId: null } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
};

/** Remove a facility we no longer market to (its people and history go too). Customers can't be removed. */
exports.deleteFacility = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: "Not found" });
    const f = await HqFacility.findById(req.params.id).select("tenantId accountType group name").lean();
    if (!f) return res.status(404).json({ message: "Not found" });
    if (f.tenantId) return res.status(400).json({ message: "This facility has a WiserShifts workspace, so it stays." });
    // Deleting a group deletes the facilities under it. One with a WiserShifts workspace stays, on its own.
    const under =
      f.accountType === "group" && f.group
        ? await HqFacility.find({ group: f.group, _id: { $ne: f._id }, accountType: { $nin: ["group", "company"] } }).select("tenantId name").lean()
        : [];
    const kept = under.filter((x) => x.tenantId);
    const ids = [f._id, ...under.filter((x) => !x.tenantId).map((x) => x._id)];
    const people = await HqContact.find({ $or: [{ facilityId: { $in: ids } }, ...(f.accountType === "group" && f.group ? [{ group: f.group, facilityId: null }] : [])] }).distinct("_id");
    const HqWeekPlan = require("../models/hqWeekPlanModel");
    const gone = [...ids, ...(people || [])];
    await Promise.all([
      HqFacility.deleteMany({ _id: { $in: ids } }),
      HqContact.deleteMany({ _id: { $in: people || [] } }),
      HqActivity.deleteMany({ $or: [{ facilityId: { $in: ids } }, { contactId: { $in: people || [] } }] }),
      // Their to-dos come off every week's list (what's done stays as history).
      HqWeekPlan.updateMany({}, { $pull: { items: { done: { $ne: true }, $or: [{ refId: { $in: gone } }, { facilityId: { $in: ids } }] } } }),
      kept.length ? HqFacility.updateMany({ _id: { $in: kept.map((x) => x._id) } }, { $set: { group: "" } }) : null,
    ]);
    res.json({ ok: true, deleted: ids.length, people: (people || []).length, kept: kept.map((x) => x.name) });
  } catch (err) {
    next(err);
  }
};

/** Everything in HQ as CSV (a backup, or to open in a spreadsheet). */
exports.exportCsv = async (req, res, next) => {
  try {
    const { rowsToCsv } = importCsv;
    const d = (v) => (v ? new Date(v).toISOString().slice(0, 10) : "");
    let header;
    let rows;
    if (req.params.kind === "facilities") {
      header = ["Call ID", "Building", "City", "State", "Group", "Buildings in Group", "Tier", "Score", "Stage", "Attempts", "Last Call Date", "Next Step", "Next Date", "Front Desk Phone", "Website", "Scheduler Name", "Scheduler Title", "Scheduler Email", "Scheduler Phone", "Current Tool", "Biggest Pain", "Customer", "Notes"];
      rows = (await HqFacility.find({}).sort({ tier: 1, name: 1 }).lean()).map((f) => [
        f.ref, f.name, f.city, f.state, f.group, f.buildingsInGroup ?? "", f.tier ?? "", f.score ?? "", f.stage, f.attempts, d(f.lastCallDate), f.nextStep, d(f.nextDate), f.frontDeskPhone, f.website,
        f.scheduler?.name, f.scheduler?.title, f.scheduler?.email, f.scheduler?.phone, f.currentTool, f.biggestPain, f.tenantId ? "Yes" : "", f.notes,
      ]);
    } else if (req.params.kind === "contacts") {
      header = ["Lead ID", "Contact Name", "Contact Title", "Role", "Contact Email", "Contact Phone", "Contact LinkedIn", "Ownership Group / Company", "Facility (Entry Point)", "Priority", "Assigned Sales Rep", "Notes"];
      rows = (await HqContact.find({}).sort({ group: 1, name: 1 }).lean()).map((c) => [c.ref, c.name, c.title, LABELS[c.role] || c.role, c.email, c.phone, c.linkedin, c.group, c.facilityName, c.priority, c.rep, c.notes]);
    } else if (req.params.kind === "activities") {
      header = ["Date", "What", "Outcome", "Facility", "Person", "Notes", "Next Date", "By"];
      rows = (await HqActivity.find({}).sort({ at: -1 }).populate("facilityId", "name").populate("contactId", "name").lean()).map((a) => [
        d(a.at), a.kind, a.outcome, a.facilityId?.name || "", a.contactId?.name || "", a.notes, d(a.nextDate), a.by,
      ]);
    } else return res.status(404).json({ message: "Not found" });
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set("Content-Disposition", `attachment; filename="wisershifts-hq-${req.params.kind}-${d(new Date())}.csv"`);
    res.send(rowsToCsv([header, ...rows]));
  } catch (err) {
    next(err);
  }
};

exports.listActivities = async (req, res, next) => {
  try {
    const filter = {};
    if (isId(req.query.facilityId)) filter.facilityId = req.query.facilityId;
    if (isId(req.query.contactId)) filter.contactId = req.query.contactId;
    const playIds = String(req.query.playIds || "").split(",").filter(isId);
    if (playIds.length) filter.playId = { $in: playIds };
    if (req.query.since) {
      const since = new Date(req.query.since);
      if (!Number.isNaN(since.getTime())) filter.at = { $gte: since };
    }
    const limit = Math.min(500, Number(req.query.limit) || 50);
    const activities = await HqActivity.find(filter).sort({ at: -1 }).limit(limit).populate("facilityId", "name").populate("contactId", "name").lean();
    res.json({ activities });
  } catch (err) {
    next(err);
  }
};

// ── Import ─────────────────────────────────────────────────────────────────
exports.importCsv = async (req, res, next) => {
  try {
    const { kind } = req.params;
    if (!importCsv.KINDS.includes(kind)) return res.status(400).json({ message: `kind must be one of ${importCsv.KINDS.join(", ")}` });
    // An Excel file sent as-is (an old .xls, as LinkedIn exports, or an .xlsx)
    // isn't CSV; say so instead of a CSV parser error.
    const sig = req.file?.buffer?.subarray(0, 4).toString("hex");
    if (sig === "d0cf11e0" || sig === "504b0304") {
      return res.status(400).json({
        message:
          sig === "d0cf11e0"
            ? "That's an old-style Excel file (.xls), which is what LinkedIn exports. Open it in Excel or Google Sheets, save it as .xlsx, and upload that."
            : "That's an Excel file. Pick it with the Excel option (choose the tab), or save the tab as CSV.",
      });
    }
    const text = req.file ? req.file.buffer.toString("utf8") : req.body?.csv;
    if (!text) return res.status(400).json({ message: "Attach a CSV file (field: file) or send { csv }" });
    const tier = Number(req.body?.tier || req.query.tier) || null;
    const { rows, matchedColumns, totalRows } = importCsv.normalize(kind, text, { defaultTier: tier });
    if (!matchedColumns.length) return res.status(400).json({ message: "None of the columns were recognized. Check you exported the right tab." });
    const dryRun = String(req.body?.dryRun ?? req.query.dryRun ?? "") === "1" || req.body?.dryRun === true;
    if (dryRun) return res.json({ dryRun: true, totalRows, usable: rows.length, matchedColumns, sample: rows.slice(0, 5) });
    const result = await importCsv.apply(kind, rows, { by: by(req) });
    res.json({ dryRun: false, totalRows, usable: rows.length, matchedColumns, ...result });
  } catch (err) {
    next(err);
  }
};

// ── Signups & leads ────────────────────────────────────────────────────────
exports.getSignups = async (req, res, next) => {
  try {
    // Every workspace, tagged ones too (so they can be untagged); counts elsewhere leave tagged ones out.
    const workspaces = await loadWorkspaces({ includeTagged: true });
    await linkSignups(workspaces.filter((w) => !w.tag));
    const facilities = await HqFacility.find({ tenantId: { $in: workspaces.map((w) => w.tenantId) } }).select("tenantId group tier").lean();
    const fBy = new Map(facilities.map((f) => [String(f.tenantId), f]));
    const leads = await HqLead.find({}).sort({ createdAt: -1 }).limit(200).lean();
    res.json({
      workspaces: workspaces.map((w) => ({ ...w, facilityId: fBy.get(w.tenantId)?._id || null, group: fBy.get(w.tenantId)?.group || "" })),
      leads,
      tagKinds: KINDS,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * PUT /hq/signups/:tenantId/tag { kind: "real" | "test" | "app_review" | "demo" | "other", note? }
 * Real (the default) removes the tag. Tagged workspaces drop out of customer
 * success, check-ins, signup counts and money; nothing in the workspace changes.
 */
exports.tagWorkspace = async (req, res, next) => {
  try {
    const { tenantId } = req.params;
    if (!isId(tenantId)) return res.status(400).json({ message: "Which workspace?" });
    const kind = String(req.body?.kind || "");
    if (!KINDS[kind]) return res.status(400).json({ message: `Tag must be one of: ${Object.keys(KINDS).join(", ")}` });
    if (!(await Tenant.exists({ _id: tenantId }))) return res.status(404).json({ message: "That workspace isn't here." });
    if (kind === "real") await HqWorkspaceTag.deleteOne({ tenantId });
    else
      await HqWorkspaceTag.updateOne(
        { tenantId },
        { $set: { kind, note: String(req.body?.note || "").slice(0, 200), by: by(req) } },
        { upsert: true },
      );
    res.json({ tenantId, tag: kind === "real" ? null : { kind, note: String(req.body?.note || "").slice(0, 200) } });
  } catch (err) {
    next(err);
  }
};

// ── Content & marketing numbers ────────────────────────────────────────────
exports.getContent = async (req, res, next) => {
  try {
    const refresh = req.query.refresh === "1";
    const [blog, video, linkedin] = await Promise.all([
      contentful.isConfigured() ? cached("blog", HOUR, refresh, () => contentful.listPosts()) : { data: null, error: "not_configured" },
      youtube.isConfigured() ? cached("video", HOUR, refresh, () => youtube.channelSummary()) : { data: null, error: "not_configured" },
      HqLinkedinPost.find({}).sort({ postedAt: -1 }).limit(100).lean(),
    ]);
    // Blog page views from GA4, if connected (path /blog/<slug>).
    let blogViews = {};
    if (google.gaConfigured() && blog.data?.length) {
      const web = await cached("web", HOUR, false, () => google.webSummary());
      for (const p of web.data?.pages || []) {
        const m = String(p.pagePath).match(/^\/blog\/([^/?#]+)/);
        if (m) blogViews[m[1]] = (blogViews[m[1]] || 0) + p.screenPageViews;
      }
    }
    res.json({
      blog: { ...blog, data: blog.data ? blog.data.map((p) => ({ ...p, views28: blogViews[p.slug] ?? null })) : null },
      video,
      linkedin: { posts: linkedin },
    });
  } catch (err) {
    next(err);
  }
};

exports.getWeb = async (req, res, next) => {
  try {
    const refresh = req.query.refresh === "1";
    const [analytics, search] = await Promise.all([
      google.gaConfigured() ? cached("web", HOUR, refresh, () => google.webSummary()) : { data: null, error: "not_configured" },
      google.gscConfigured() ? cached("search", HOUR * 6, refresh, () => google.searchSummary()) : { data: null, error: "not_configured" },
    ]);
    res.json({ analytics, search });
  } catch (err) {
    next(err);
  }
};

exports.syncKlaviyo = async (req, res, next) => {
  try {
    if (!klaviyo.isConfigured()) return res.status(400).json({ message: "Klaviyo isn't connected yet (KLAVIYO_PRIVATE_KEY)." });
    const result = await klaviyo.syncEmailSignals();
    if (!result.ok) return res.status(502).json({ message: result.error });
    res.json(result);
  } catch (err) {
    next(err);
  }
};

exports.lastTouchMap = lastTouchMap;

/** The blog's posts from Contentful (the same hourly copy the Blog list uses); [] if not connected. */
exports.blogPosts = async () => {
  if (!contentful.isConfigured()) return [];
  const r = await cached("blog", HOUR, false, () => contentful.listPosts());
  return Array.isArray(r.data) ? r.data : [];
};
