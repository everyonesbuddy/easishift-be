// utils/bidRoster.js
// Shift bid results -> the roster. Each shift bid slot can carry its watch
// (shiftType + shiftTag from Facility Preferences), the days it works and the
// role; the bid carries the period (rosterStart..rosterEnd). Publishing puts
// every person on their slot's days for the whole period.
const mongoose = require("mongoose");
const Coverage = require("../models/coverageModel");
const Schedule = require("../models/scheduleModel");
const TimeOff = require("../models/timeOffModel");
const {
  buildShiftSlotLookup,
  buildWindowFromShiftSlot,
  dateKeyToCoverageDate,
  weekdayOfKey,
  weekStartFor,
  addDaysToKey,
} = require("./dateUtils");
const { getWeekSettings, ensureWeek } = require("./weekService");

const MAX_DAYS = 366;
const isKey = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));

/** Does this bid have what it needs to build a roster? Returns an error string or null. */
function rosterProblem(bid) {
  if (bid.kind !== "shift") return "Only shift bids build a roster";
  if (!isKey(bid.rosterStart) || !isKey(bid.rosterEnd)) return "Set the roster period (first and last day)";
  if (bid.rosterEnd < bid.rosterStart) return "The roster period ends before it starts";
  const days = Math.round((Date.parse(bid.rosterEnd) - Date.parse(bid.rosterStart)) / 864e5) + 1;
  if (days > MAX_DAYS) return "The roster period can be at most a year";
  const usable = (bid.slots || []).filter((s) => s.shiftType && s.shiftTag && (s.daysOfWeek || []).length);
  if (!usable.length) return "Give at least one slot its watch and days";
  return null;
}

/**
 * Pure plan: one line per person per working day.
 * people: Map(staffId -> { roles }). Returns [{ staffId, dateKey, role, shiftType, shiftTag, slotId }].
 */
function planRoster(bid, people) {
  const slots = new Map((bid.slots || []).map((s) => [String(s._id), s]));
  const out = [];
  const days = [];
  for (let d = bid.rosterStart; d <= bid.rosterEnd; d = addDaysToKey(d, 1)) days.push(d);
  for (const p of bid.participants || []) {
    const person = people.get(String(p.staffId));
    for (const pick of p.picks || []) {
      const slot = slots.get(String(pick.slotId));
      if (!slot?.shiftType || !slot?.shiftTag || !(slot.daysOfWeek || []).length) continue;
      const role = slot.role || person?.roles?.[0] || null;
      if (!role) continue;
      for (const dateKey of days) {
        if (!slot.daysOfWeek.includes(weekdayOfKey(dateKey))) continue;
        out.push({ staffId: String(p.staffId), dateKey, role, shiftType: slot.shiftType, shiftTag: slot.shiftTag, slotId: String(slot._id) });
      }
    }
  }
  return out;
}

/** Does [start, end) overlap any of these { startTime, endTime } spans? */
function overlapsAny(spans, start, end) {
  if (!spans?.length) return false;
  const s = new Date(start).getTime();
  const e = new Date(end).getTime();
  return spans.some((t) => new Date(t.startTime).getTime() < e && new Date(t.endTime).getTime() > s);
}

/** Approved time off for the people on these lines, around their dates. Map(staffId -> spans). */
async function approvedTimeOffByStaff(tenantId, lines) {
  const out = new Map();
  if (!lines.length) return out;
  const staffIds = [...new Set(lines.map((x) => String(x.staffId)))];
  const keys = lines.map((x) => x.dateKey).sort();
  // A day either side covers overnight shifts and time zones.
  const from = new Date(`${addDaysToKey(keys[0], -1)}T00:00:00Z`);
  const to = new Date(`${addDaysToKey(keys[keys.length - 1], 2)}T00:00:00Z`);
  const rows = await TimeOff.find({
    tenantId,
    staffId: { $in: staffIds },
    status: "approved",
    startTime: { $lt: to },
    endTime: { $gt: from },
  })
    .select("staffId startTime endTime")
    .lean();
  for (const r of rows) {
    const k = String(r.staffId);
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(r);
  }
  return out;
}

/**
 * Put shifts on the schedule for these lines: make sure each week exists
 * (Minimum Staffing rows), attach each shift to its watch's row for that day
 * (adding the row when the template has none), and skip anyone already
 * working or on approved time off then.
 * lines: [{ staffId, dateKey, role, shiftType, shiftTag }].
 * extra: fields set on every shift (e.g. { bidId }).
 * Returns { created, skipped, skippedList, ids }; skippedList says who, which
 * day and why: "time_off", "already_working" or "no_shift_time".
 */
async function placeShifts({ tenantId, lines, extra = {}, source, byUserId, rowSource = "bid" }) {
  const settings = await getWeekSettings(tenantId);
  const { prefs, timezone, weekStartsOn } = settings;
  const slotLookup = buildShiftSlotLookup(prefs);

  // Weeks first, so Minimum Staffing rows exist before we attach to them.
  const weeks = new Set(lines.map((x) => weekStartFor(new Date(`${x.dateKey}T12:00:00Z`), timezone, weekStartsOn)));
  for (const weekStart of weeks) await ensureWeek({ tenantId, weekStart, settings });

  // Approved time off for everyone on these lines, loaded once.
  const leave = await approvedTimeOffByStaff(tenantId, lines);

  const skippedList = [];
  const skip = (x, reason) => skippedList.push({ staffId: String(x.staffId), dateKey: x.dateKey, reason });
  const docs = [];
  for (const x of lines) {
    const date = dateKeyToCoverageDate(x.dateKey);
    const window = buildWindowFromShiftSlot({ date, shiftType: x.shiftType, shiftTag: x.shiftTag, slotLookup, facilityTimezone: timezone });
    if (window.error) {
      skip(x, "no_shift_time");
      continue;
    }
    if (overlapsAny(leave.get(String(x.staffId)), window.startTime, window.endTime)) {
      skip(x, "time_off");
      continue;
    }
    const filter = { tenantId, date, role: x.role, unitArea: null, shiftType: x.shiftType, shiftTag: x.shiftTag, startTime: window.startTime, endTime: window.endTime };
    const row = await Coverage.findOneAndUpdate(
      filter,
      { $setOnInsert: { ...filter, requiredCount: 0, source: rowSource, overridden: false } },
      { upsert: true, new: true },
    );
    const clash = await Schedule.exists({
      tenantId,
      staffId: x.staffId,
      status: { $ne: "call_out" },
      startTime: { $lt: window.endTime },
      endTime: { $gt: window.startTime },
    });
    if (clash) {
      skip(x, "already_working");
      continue;
    }
    docs.push({
      tenantId,
      staffId: new mongoose.Types.ObjectId(String(x.staffId)),
      coverageId: row._id,
      role: x.role,
      unitArea: null,
      shiftType: x.shiftType,
      shiftTag: x.shiftTag,
      startTime: window.startTime,
      endTime: window.endTime,
      status: "scheduled",
      state: "published",
      timezone,
      ...extra,
      meta: { createdBy: byUserId || null, publishedAt: new Date(), source },
    });
  }
  const ids = [];
  for (let i = 0; i < docs.length; i += 500) {
    const made = await Schedule.insertMany(docs.slice(i, i + 500), { ordered: false });
    ids.push(...made.map((m) => m._id));
  }
  return { created: ids.length, skipped: skippedList.length, skippedList, ids };
}

/** Publish a shift bid's roster. Returns { created, skipped, skippedList }. */
async function buildRoster({ bid, tenantId, people, byUserId }) {
  const { created, skipped, skippedList } = await placeShifts({
    tenantId,
    lines: planRoster(bid, people),
    extra: { bidId: bid._id },
    source: "bid",
    byUserId,
  });
  return { created, skipped, skippedList };
}

module.exports = { rosterProblem, planRoster, buildRoster, placeShifts, overlapsAny, MAX_DAYS };
