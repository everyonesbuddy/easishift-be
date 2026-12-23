// utils/bidRoster.js
// Shift bid results -> the roster. Each shift bid slot can carry its watch
// (shiftType + shiftTag from Facility Preferences), the days it works and the
// role; the bid carries the period (rosterStart..rosterEnd). Publishing puts
// every person on their slot's days for the whole period.
const mongoose = require("mongoose");
const Coverage = require("../models/coverageModel");
const Schedule = require("../models/scheduleModel");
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

/**
 * Write the roster: make sure each week exists (Minimum Staffing rows),
 * attach each shift to its watch's row for that day (adding the row when the
 * template has none), and skip anyone who already has a shift then.
 * Returns { created, skipped }.
 */
async function buildRoster({ bid, tenantId, people, byUserId }) {
  const settings = await getWeekSettings(tenantId);
  const { prefs, timezone, weekStartsOn } = settings;
  const slotLookup = buildShiftSlotLookup(prefs);
  const plan = planRoster(bid, people);

  // Weeks first, so Minimum Staffing rows exist before we attach to them.
  const weeks = new Set(plan.map((x) => weekStartFor(new Date(`${x.dateKey}T12:00:00Z`), timezone, weekStartsOn)));
  for (const weekStart of weeks) await ensureWeek({ tenantId, weekStart, settings });

  let created = 0;
  let skipped = 0;
  const docs = [];
  for (const x of plan) {
    const date = dateKeyToCoverageDate(x.dateKey);
    const window = buildWindowFromShiftSlot({ date, shiftType: x.shiftType, shiftTag: x.shiftTag, slotLookup, facilityTimezone: timezone });
    if (window.error) {
      skipped += 1;
      continue;
    }
    const filter = { tenantId, date, role: x.role, unitArea: null, shiftType: x.shiftType, shiftTag: x.shiftTag, startTime: window.startTime, endTime: window.endTime };
    const row = await Coverage.findOneAndUpdate(
      filter,
      { $setOnInsert: { ...filter, requiredCount: 0, source: "bid", overridden: false } },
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
      skipped += 1;
      continue;
    }
    docs.push({
      tenantId,
      staffId: new mongoose.Types.ObjectId(x.staffId),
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
      bidId: bid._id,
      meta: { createdBy: byUserId || null, publishedAt: new Date(), source: "bid" },
    });
  }
  for (let i = 0; i < docs.length; i += 500) {
    const batch = docs.slice(i, i + 500);
    await Schedule.insertMany(batch, { ordered: false });
    created += batch.length;
  }
  return { created, skipped };
}

module.exports = { rosterProblem, planRoster, buildRoster, MAX_DAYS };
