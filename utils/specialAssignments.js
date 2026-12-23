// utils/specialAssignments.js
// Special assignments: move someone onto a temporary watch for a period.
// Their regular shifts in the period come off (their spots open up for
// others), are kept on the assignment, and go back if it ends early or is
// cancelled.
const { DateTime } = require("luxon");
const Schedule = require("../models/scheduleModel");
const { addDaysToKey, weekdayOfKey } = require("./dateUtils");
const { getWeekSettings } = require("./weekService");
const { placeShifts } = require("./bidRoster");

const isKey = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));

/** Problems with the input, or null. */
function assignmentProblem(a) {
  if (!String(a.name || "").trim()) return "Give the assignment a name";
  if (!isKey(a.startDate) || !isKey(a.endDate)) return "Pick the first and last day";
  if (a.endDate < a.startDate) return "The last day is before the first";
  if (Math.round((Date.parse(a.endDate) - Date.parse(a.startDate)) / 864e5) > 366) return "An assignment can be at most a year";
  if (!a.shiftType || !a.shiftTag) return "Pick the shift they'll work";
  if (!Array.isArray(a.daysOfWeek) || !a.daysOfWeek.length) return "Pick the days they'll work";
  if (a.daysOfWeek.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return "Days are 0 (Sunday) to 6 (Saturday)";
  return null;
}

/** One line per working day of the assignment (pure). */
function assignmentLines(a, role) {
  const lines = [];
  for (let d = a.startDate; d <= a.endDate; d = addDaysToKey(d, 1)) {
    if (a.daysOfWeek.includes(weekdayOfKey(d))) lines.push({ staffId: String(a.staffId), dateKey: d, role, shiftType: a.shiftType, shiftTag: a.shiftTag });
  }
  return lines;
}

/** Facility-time bounds [from, to) of a date range. */
async function bounds(tenantId, fromKey, toKey) {
  const { timezone } = await getWeekSettings(tenantId);
  const from = DateTime.fromISO(fromKey, { zone: timezone }).startOf("day").toUTC().toJSDate();
  const to = DateTime.fromISO(toKey, { zone: timezone }).plus({ days: 1 }).startOf("day").toUTC().toJSDate();
  return { from, to };
}

/** Start an assignment (doc already validated, not yet saved). */
async function startAssignment({ assignment, person, byUserId }) {
  const { tenantId } = assignment;
  const { from, to } = await bounds(tenantId, assignment.startDate, assignment.endDate);
  // Their regular shifts in the period, not started yet.
  const regular = await Schedule.find({
    tenantId,
    staffId: person._id,
    status: "scheduled",
    specialAssignmentId: null,
    startTime: { $gte: from, $lt: to },
  }).lean();
  assignment.replaced = regular;
  if (regular.length) await Schedule.deleteMany({ _id: { $in: regular.map((r) => r._id) } });

  const role = assignment.role || person.roles?.[0];
  const placed = await placeShifts({
    tenantId,
    lines: assignmentLines(assignment, role),
    extra: { specialAssignmentId: assignment._id },
    source: "special_assignment",
    byUserId,
    rowSource: "manual",
  });
  assignment.created = placed.created;
  return { replaced: regular.length, created: placed.created, skipped: placed.skipped };
}

/**
 * End an assignment from `fromKey` on (cancel = from its first day):
 * remove its shifts from then, and put back the regular shifts it replaced
 * from then that don't clash with anything now on the schedule.
 */
async function endAssignment({ assignment, fromKey }) {
  const { tenantId } = assignment;
  const { from } = await bounds(tenantId, fromKey, fromKey);
  const removed = await Schedule.deleteMany({ tenantId, specialAssignmentId: assignment._id, startTime: { $gte: from } });
  let restored = 0;
  for (const shift of assignment.replaced || []) {
    if (new Date(shift.startTime) < from) continue;
    const clash = await Schedule.exists({
      tenantId,
      staffId: shift.staffId,
      status: { $ne: "call_out" },
      startTime: { $lt: shift.endTime },
      endTime: { $gt: shift.startTime },
    });
    if (clash) continue;
    const { _id, __v, createdAt, updatedAt, ...rest } = shift;
    await Schedule.create({ ...rest, _id });
    restored += 1;
  }
  return { removed: removed.deletedCount || 0, restored };
}

module.exports = { assignmentProblem, assignmentLines, startAssignment, endAssignment };
