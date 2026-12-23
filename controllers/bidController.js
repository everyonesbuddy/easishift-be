// controllers/bidController.js
// Shift and vacation bidding: administrators set up a bid (slots, who's in,
// the priority rule) and open it; staff pick one at a time from their staff
// link; supervisors can pick for someone; publishing sends results (and, for
// vacation bids, records the time off as approved).
const mongoose = require("mongoose");
const Bid = require("../models/bidModel");
const User = require("../models/userModel");
const TimeOff = require("../models/timeOffModel");
const FacilityPreferences = require("../models/facilityPreferencesModel");
const { DateTime } = require("luxon");
const bidding = require("../utils/bidding");
const { notifyBidEvents, notifyResults } = require("../utils/bidJobs");
const { biddingEnabled } = require("../middleware/biddingMiddleware");
const { rosterProblem, buildRoster } = require("../utils/bidRoster");
const { removeShiftsDuringTimeOff } = require("../utils/timeOffShifts");

const PERSON_FIELDS = "name seniorityDate rank rankLevel badgeNumber roles status";
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));

const cleanSlots = (input, kind) => {
  if (!Array.isArray(input)) return { error: "slots must be a list" };
  const slots = [];
  for (const raw of input) {
    const name = String(raw?.name || "").trim().slice(0, 80);
    const capacity = Number(raw?.capacity);
    if (!name) return { error: "Every slot needs a name" };
    if (!Number.isInteger(capacity) || capacity < 1) return { error: `'${name}' needs a capacity of 1 or more` };
    const slot = {
      name,
      detail: String(raw?.detail || "").trim().slice(0, 120),
      capacity,
      color: raw?.color ? String(raw.color).slice(0, 20) : null,
      startDate: null,
      endDate: null,
    };
    if (raw?._id && isId(raw._id)) slot._id = raw._id;
    if (kind === "shift") {
      // Optional: the watch, days and role this slot puts on the roster.
      slot.shiftType = raw?.shiftType ? String(raw.shiftType).slice(0, 40) : null;
      slot.shiftTag = raw?.shiftTag ? String(raw.shiftTag).slice(0, 40) : null;
      const days = Array.isArray(raw?.daysOfWeek) ? raw.daysOfWeek.map(Number) : [];
      if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return { error: `'${name}' has an invalid day (0 = Sunday ... 6 = Saturday)` };
      slot.daysOfWeek = [...new Set(days)].sort();
      slot.role = raw?.role ? String(raw.role).trim().toLowerCase().slice(0, 40) : null;
    }
    if (kind === "vacation") {
      const ok = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ""));
      if (!ok(raw?.startDate) || !ok(raw?.endDate) || raw.endDate < raw.startDate) {
        return { error: `'${name}' needs a start and end date (YYYY-MM-DD), in order` };
      }
      slot.startDate = raw.startDate;
      slot.endDate = raw.endDate;
    }
    slots.push(slot);
  }
  return { slots };
};

/** Apply editable fields from the body to a draft bid. */
const applyDraftFields = async (bid, body, tenantId) => {
  if (body.name !== undefined) {
    const name = String(body.name || "").trim().slice(0, 120);
    if (!name) return "Give the bid a name";
    bid.name = name;
  }
  if (body.description !== undefined) bid.description = String(body.description || "").trim().slice(0, 500);
  if (body.slots !== undefined) {
    const { slots, error } = cleanSlots(body.slots, bid.kind);
    if (error) return error;
    bid.slots = slots;
  }
  if (body.rule !== undefined) bid.rule = bidding.normalizeRule(body.rule);
  if (body.turnMinutes !== undefined) {
    const m = Number(body.turnMinutes);
    if (!Number.isFinite(m) || m < 5 || m > 7 * 24 * 60) return "turnMinutes must be between 5 and 10080";
    bid.turnMinutes = Math.round(m);
  }
  if (body.picksPerPerson !== undefined) {
    const n = Number(body.picksPerPerson);
    if (!Number.isInteger(n) || n < 1 || n > 20) return "picksPerPerson must be 1 to 20";
    bid.picksPerPerson = bid.kind === "shift" ? 1 : n;
  }
  for (const key of ["rosterStart", "rosterEnd"]) {
    if (body[key] !== undefined) {
      if (body[key] === null || body[key] === "") bid[key] = null;
      else if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body[key]))) return `${key} must be YYYY-MM-DD`;
      else bid[key] = String(body[key]);
    }
  }
  if (body.closesAt !== undefined) {
    if (body.closesAt === null || body.closesAt === "") bid.closesAt = null;
    else {
      const d = new Date(body.closesAt);
      if (Number.isNaN(d.getTime())) return "Invalid closesAt";
      bid.closesAt = d;
    }
  }
  // Who's in, in this order (the order is used when rule.manual is on).
  if (body.staffIds !== undefined) {
    if (!Array.isArray(body.staffIds)) return "staffIds must be a list";
    const ids = [...new Set(body.staffIds.map(String))].filter(isId);
    const found = await User.find({ _id: { $in: ids }, tenantId, loginEnabled: false }).select("_id").lean();
    const ok = new Set(found.map((u) => String(u._id)));
    bid.participants = ids.filter((id) => ok.has(id)).map((id, i) => ({ staffId: id, position: i + 1, status: "waiting", picks: [] }));
  }
  return null;
};

/** Run due timeouts / closing on read, so the page is never stale. */
const settle = async (bid, tenant) => {
  if (bid.status !== "open") return;
  const now = new Date();
  const events = [...bidding.closeIfDue(bid, now), ...bidding.expireTurn(bid, now)];
  if (events.length) {
    await bid.save();
    await notifyBidEvents({ bid, tenant, events });
  }
};

const view = async (bid) => {
  const doc = bid.toObject ? bid.toObject() : bid;
  const ids = (doc.participants || []).map((p) => p.staffId);
  const people = await User.find({ _id: { $in: ids } }).select(PERSON_FIELDS).lean();
  const byId = new Map(people.map((p) => [String(p._id), p]));
  const remaining = bidding.remainingBySlot(doc);
  const slotName = new Map((doc.slots || []).map((s) => [String(s._id), s.name]));
  return {
    ...doc,
    slots: (doc.slots || []).map((s) => ({ ...s, remaining: remaining[String(s._id)] ?? s.capacity })),
    participants: [...(doc.participants || [])]
      .sort((a, b) => a.position - b.position)
      .map((p) => {
        const person = byId.get(String(p.staffId)) || {};
        return {
          ...p,
          name: person.name || "(removed)",
          rank: person.rank || null,
          rankLevel: person.rankLevel ?? null,
          seniorityDate: person.seniorityDate || null,
          badgeNumber: person.badgeNumber || null,
          pickNames: (p.picks || []).map((x) => slotName.get(String(x.slotId)) || ""),
        };
      }),
    stats: {
      people: (doc.participants || []).length,
      picked: (doc.participants || []).filter((p) => (p.picks || []).length).length,
      slotsLeft: Object.values(remaining).reduce((a, n) => a + n, 0),
    },
  };
};

const load = async (req, res) => {
  if (!isId(req.params.id)) {
    res.status(404).json({ message: "Bid not found" });
    return null;
  }
  const bid = await Bid.findOne({ _id: req.params.id, tenantId: req.tenantId });
  if (!bid) res.status(404).json({ message: "Bid not found" });
  return bid;
};

const fail = (res, err) => res.status(400).json({ message: err.message || String(err) });

// ---------- Administrators ----------

exports.listBids = async (req, res, next) => {
  try {
    const filter = { tenantId: req.tenantId };
    if (["shift", "vacation"].includes(req.query.kind)) filter.kind = req.query.kind;
    const bids = await Bid.find(filter).sort({ createdAt: -1 }).limit(100);
    for (const bid of bids) await settle(bid, req.tenant);
    res.json(
      bids.map((b) => ({
        _id: b._id,
        kind: b.kind,
        name: b.name,
        status: b.status,
        closesAt: b.closesAt,
        openedAt: b.openedAt,
        publishedAt: b.publishedAt,
        people: b.participants.length,
        picked: b.participants.filter((p) => p.picks.length).length,
        slots: b.slots.length,
        createdAt: b.createdAt,
      })),
    );
  } catch (err) {
    next(err);
  }
};

exports.createBid = async (req, res, next) => {
  try {
    const kind = req.body?.kind;
    if (!["shift", "vacation"].includes(kind)) return res.status(400).json({ message: "kind must be shift or vacation" });
    const bid = new Bid({ tenantId: req.tenantId, kind, name: "Untitled bid", createdBy: req.user._id });
    const error = await applyDraftFields(bid, { name: "Untitled bid", ...req.body }, req.tenantId);
    if (error) return res.status(400).json({ message: error });
    bid.history.push({ action: "created", byUserId: req.user._id });
    await bid.save();
    res.status(201).json(await view(bid));
  } catch (err) {
    next(err);
  }
};

exports.getBid = async (req, res, next) => {
  try {
    const bid = await load(req, res);
    if (!bid) return;
    await settle(bid, req.tenant);
    res.json(await view(bid));
  } catch (err) {
    next(err);
  }
};

exports.updateBid = async (req, res, next) => {
  try {
    const bid = await load(req, res);
    if (!bid) return;
    if (bid.status !== "draft") {
      // Once open, only the closing time can change.
      const { closesAt, ...rest } = req.body || {};
      if (Object.keys(rest).length) return res.status(409).json({ message: "Only a draft bid can be edited. You can still change the closing time." });
      const error = await applyDraftFields(bid, { closesAt }, req.tenantId);
      if (error) return res.status(400).json({ message: error });
    } else {
      const error = await applyDraftFields(bid, req.body || {}, req.tenantId);
      if (error) return res.status(400).json({ message: error });
    }
    bid.history.push({ action: "edited", byUserId: req.user._id });
    await bid.save();
    res.json(await view(bid));
  } catch (err) {
    next(err);
  }
};

exports.deleteBid = async (req, res, next) => {
  try {
    const bid = await load(req, res);
    if (!bid) return;
    if (bid.status !== "draft") return res.status(409).json({ message: "Only a draft bid can be deleted" });
    await bid.deleteOne();
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
};

exports.openBid = async (req, res, next) => {
  try {
    const bid = await load(req, res);
    if (!bid) return;
    const ids = bid.participants.map((p) => p.staffId);
    const people = await User.find({ _id: { $in: ids }, tenantId: req.tenantId }).select(PERSON_FIELDS).lean();
    let events;
    try {
      events = bidding.openBid(bid, people, { byUserId: req.user._id });
    } catch (err) {
      return fail(res, err);
    }
    await bid.save();
    await notifyBidEvents({ bid, tenant: req.tenant, events });
    res.json(await view(bid));
  } catch (err) {
    next(err);
  }
};

const act = (fn) => async (req, res, next) => {
  try {
    const bid = await load(req, res);
    if (!bid) return;
    await settle(bid, req.tenant);
    let events;
    try {
      events = fn(bid, req);
    } catch (err) {
      return fail(res, err);
    }
    await bid.save();
    await notifyBidEvents({ bid, tenant: req.tenant, events });
    res.json(await view(bid));
  } catch (err) {
    next(err);
  }
};

// A supervisor picks for someone.
exports.pickFor = act((bid, req) =>
  bidding.pick(bid, { staffId: req.body?.staffId, slotId: req.body?.slotId, byUserId: req.user._id }),
);
exports.passFor = act((bid, req) => bidding.pass(bid, { staffId: req.body?.staffId, byUserId: req.user._id }));
exports.closeBid = act((bid, req) => {
  if (bid.status !== "open") throw new Error("Only an open bid can be closed");
  const events = bidding.close(bid, new Date(), "Closed by a supervisor");
  bid.history[bid.history.length - 1].byUserId = req.user._id;
  return events;
});

const publishNote = ({ timeOffCreated, removed, roster }) => {
  if (timeOffCreated) {
    return `${timeOffCreated} time-off records approved${removed ? `, ${removed} shifts on those days taken off the roster` : ""}`;
  }
  if (!roster) return "";
  return `${roster.created} shifts put on the roster${roster.skipped ? `, ${roster.skipped} skipped (time off or already working)` : ""}`;
};

exports.publishBid = async (req, res, next) => {
  try {
    const bid = await load(req, res);
    if (!bid) return;
    await settle(bid, req.tenant);
    if (bid.status !== "closed") return res.status(409).json({ message: "Close the bid before publishing results" });

    // Vacation: each pick becomes approved time off (whole days, facility time),
    // and the person comes off any shifts they already had on those days.
    let timeOffCreated = 0;
    const removed = [];
    if (bid.kind === "vacation") {
      const prefs = await FacilityPreferences.findOne({ tenantId: req.tenantId }).select("facilityTimezone").lean();
      const zone = prefs?.facilityTimezone || "UTC";
      const slots = new Map(bid.slots.map((s) => [String(s._id), s]));
      for (const p of bid.participants) {
        for (const pickItem of p.picks) {
          const slot = slots.get(String(pickItem.slotId));
          if (!slot?.startDate) continue;
          const startTime = DateTime.fromISO(slot.startDate, { zone }).startOf("day").toUTC().toJSDate();
          const endTime = DateTime.fromISO(slot.endDate, { zone }).plus({ days: 1 }).startOf("day").toUTC().toJSDate();
          await TimeOff.create({
            tenantId: req.tenantId,
            staffId: p.staffId,
            startTime,
            endTime,
            reason: `Vacation bid: ${bid.name} (${slot.name})`,
            status: "approved",
            reviewedBy: req.user._id,
            reviewedAt: new Date(),
          });
          timeOffCreated += 1;
          const freed = await removeShiftsDuringTimeOff({ tenantId: req.tenantId, staffId: p.staffId, startTime, endTime });
          for (const f of freed) removed.push({ staffId: p.staffId, role: f.role, shiftType: f.shiftType, startTime: f.startTime, endTime: f.endTime });
        }
      }
    }

    // Shift bids with watches and a period: put everyone on the roster.
    let roster = null;
    if (bid.kind === "shift" && (bid.rosterStart || bid.slots.some((s) => s.shiftType))) {
      const problem = rosterProblem(bid);
      if (problem) return res.status(400).json({ message: `Can't build the roster: ${problem}.` });
      const ids = bid.participants.map((p) => p.staffId);
      const people = new Map((await User.find({ _id: { $in: ids } }).select("roles").lean()).map((u) => [String(u._id), u]));
      roster = await buildRoster({ bid, tenantId: req.tenantId, people, byUserId: req.user._id });
      bid.roster = { builtAt: new Date(), created: roster.created, skipped: roster.skipped, skippedList: roster.skippedList.slice(0, 500) };
    }
    if (bid.kind === "vacation") bid.removedShifts = removed.slice(0, 500);

    bid.status = "published";
    bid.publishedAt = new Date();
    bid.history.push({ action: "published", byUserId: req.user._id, note: publishNote({ timeOffCreated, removed: removed.length, roster }) });
    await bid.save();
    await notifyResults({ bid, tenant: req.tenant });
    res.json({
      ...(await view(bid)),
      timeOffCreated,
      removedShifts: removed.length,
      roster: roster ? { created: roster.created, skipped: roster.skipped } : null,
    });
  } catch (err) {
    next(err);
  }
};

// ---------- Staff (personal link) ----------

const staffView = (bid, staffId) => {
  const me = bid.participants.find((p) => String(p.staffId) === String(staffId));
  const remaining = bidding.remainingBySlot(bid);
  const ahead = me ? bid.participants.filter((p) => p.position < me.position && ["waiting", "picking"].includes(p.status)).length : 0;
  return {
    _id: bid._id,
    kind: bid.kind,
    name: bid.name,
    description: bid.description,
    status: bid.status,
    closesAt: bid.closesAt,
    turnMinutes: bid.turnMinutes,
    picksPerPerson: bid.picksPerPerson,
    round: bid.round,
    me: me
      ? {
          position: me.position,
          status: me.status,
          turnStartedAt: me.turnStartedAt,
          picks: me.picks.map((x) => String(x.slotId)),
          peopleAhead: ahead,
        }
      : null,
    slots: bid.slots.map((s) => ({
      _id: s._id,
      name: s.name,
      detail: s.detail,
      startDate: s.startDate,
      endDate: s.endDate,
      color: s.color,
      remaining: remaining[String(s._id)] ?? 0,
    })),
  };
};

exports.getMyBids = async (req, res, next) => {
  try {
    // Bidding off: nothing to show on their page.
    if (!(await biddingEnabled(req.tenantId))) return res.json([]);
    const bids = await Bid.find({
      tenantId: req.tenantId,
      status: { $in: ["open", "closed", "published"] },
      "participants.staffId": req.user._id,
    })
      .sort({ createdAt: -1 })
      .limit(20);
    for (const bid of bids) await settle(bid, req.tenant);
    res.json(bids.map((b) => staffView(b, req.user._id)));
  } catch (err) {
    next(err);
  }
};

const myAct = (fn) => async (req, res, next) => {
  try {
    if (!(await biddingEnabled(req.tenantId))) return res.status(403).json({ message: "Bidding is off", errorCode: "BIDDING_OFF" });
    if (!isId(req.params.id)) return res.status(404).json({ message: "Bid not found" });
    const bid = await Bid.findOne({ _id: req.params.id, tenantId: req.tenantId, "participants.staffId": req.user._id });
    if (!bid) return res.status(404).json({ message: "Bid not found" });
    await settle(bid, req.tenant);
    let events;
    try {
      events = fn(bid, req);
    } catch (err) {
      return fail(res, err);
    }
    await bid.save();
    await notifyBidEvents({ bid, tenant: req.tenant, events });
    res.json(staffView(bid, req.user._id));
  } catch (err) {
    next(err);
  }
};

exports.pickMine = myAct((bid, req) => bidding.pick(bid, { staffId: req.user._id, slotId: req.body?.slotId }));
exports.passMine = myAct((bid, req) => bidding.pass(bid, { staffId: req.user._id }));

// For tests / jobs.
exports._internal = { cleanSlots, view, staffView };
