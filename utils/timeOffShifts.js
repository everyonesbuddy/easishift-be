// utils/timeOffShifts.js
// When time off is approved for days someone is already scheduled, those
// shifts come off the schedule. The shift's Minimum Staffing row is left as
// it is: if that drops the watch below its minimum, it shows as open to fill;
// if the watch still has enough people, nothing needs doing.
const Schedule = require("../models/scheduleModel");

/**
 * Take this person off their upcoming shifts inside [startTime, endTime).
 * Only shifts that haven't started ("scheduled") are touched.
 * Returns [{ scheduleId, coverageId, role, shiftType, startTime, endTime }].
 */
async function removeShiftsDuringTimeOff({ tenantId, staffId, startTime, endTime }) {
  const shifts = await Schedule.find({
    tenantId,
    staffId,
    status: "scheduled",
    startTime: { $lt: endTime },
    endTime: { $gt: startTime },
  })
    .select("coverageId role shiftType startTime endTime")
    .lean();
  if (!shifts.length) return [];
  await Schedule.deleteMany({ tenantId, _id: { $in: shifts.map((s) => s._id) } });
  return shifts.map((s) => ({
    scheduleId: s._id,
    coverageId: s.coverageId || null,
    role: s.role,
    shiftType: s.shiftType,
    startTime: s.startTime,
    endTime: s.endTime,
  }));
}

module.exports = { removeShiftsDuringTimeOff };
