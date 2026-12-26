const mongoose = require("mongoose");
const HqFacility = require("../models/hqFacilityModel");
const Tenant = require("../models/tenantModel");
const CalloutOffer = require("../models/calloutOfferModel");
const PickupRequest = require("../models/pickupRequestModel");
const ShiftSwap = require("../models/shiftSwapModel");
const Coverage = require("../models/coverageModel");
const LaborSettings = require("../models/laborSettingsModel");
const ScheduleWeek = require("../models/scheduleWeekModel");
const TimeOff = require("../models/timeOffModel");
const { loadTeamCounts } = require("../utils/hq/teamActivity");
const { loadLaborTrends } = require("./laborController");
const { buildGrowthReport } = require("../utils/hq/growthReport");
const { buildDepartments } = require("../utils/hq/departments");
const User = require("../models/userModel");
const StaffLink = require("../models/staffLinkModel");
const Schedule = require("../models/scheduleModel");

const { norm } = require("../utils/hq/groups"); // the same matching This week uses

/**
 * GET /hq/groups/:id/growth-report?weeks=8
 * The group's buildings that use WiserShifts, in their own numbers: since
 * they started (first month vs now) and the last N weeks. Plus the rest of
 * the group's buildings: the report to grow inside a group. Totals only; no
 * staff names.
 */
exports.groupReport = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) return res.status(404).json({ message: "Group not found" });
    const group = await HqFacility.findById(id).lean();
    if (!group || group.accountType !== "group") return res.status(404).json({ message: "Group not found" });
    const weeks = Math.min(26, Math.max(4, Number(req.query.weeks) || 8));
    const now = new Date();
    const from = new Date(now.getTime() - weeks * 7 * 86400000);
    const key = norm(group.group || group.name);
    const buildings = (await HqFacility.find({ accountType: { $nin: ["group", "company"] }, test: { $ne: true } }).select("name city state group stage nextStep nextDate placeholder tenantId").lean()).filter(
      (f) => norm(f.group) === key,
    );

    const using = [];
    for (const facility of buildings.filter((f) => f.tenantId)) {
      const tenantId = facility.tenantId;
      const tenant = await Tenant.findById(tenantId).select("name createdAt").lean();
      // Every week since they started (up to a year), so "first month vs now" is real.
      const live = tenant?.createdAt ? Math.ceil((now - new Date(tenant.createdAt)) / (7 * 86400000)) + 1 : weeks;
      const [trends, scheduleWeeks, team, timeOff, callouts, pickups, swaps, settings] = await Promise.all([
        loadLaborTrends({ tenantId, weeks: Math.min(52, Math.max(weeks, live)), includeCosts: false, now }).catch(() => []),
        ScheduleWeek.find({ tenantId, weekStart: { $gte: from } }).select("weekStart status publishedAt").lean(),
        loadTeamCounts([tenantId], now).then((m) => m.get(String(tenantId)) || null),
        TimeOff.find({ tenantId, reviewedAt: { $gte: from } }).select("status reviewedAt").lean(),
        CalloutOffer.find({ tenantId, createdAt: { $gte: from } }).select("coverageId status createdAt filledAt expiresAt").lean(),
        PickupRequest.find({ tenantId, status: "approved", updatedAt: { $gte: from } }).select("coverageId status reviewedAt updatedAt createdAt").lean(),
        ShiftSwap.find({ tenantId, status: "accepted", updatedAt: { $gte: from } }).select("status respondedAt updatedAt createdAt").lean(),
        LaborSettings.findOne({ tenantId }).select("payRates").lean(),
      ]);
      // Departments: who's on the schedule in WiserShifts, and who's loaded but not yet.
      const [staff, links, periodShifts] = await Promise.all([
        User.find({ tenantId, loginEnabled: false, status: "active" }).select("roles phoneE164 lastSeenAt").lean(),
        StaffLink.find({ tenantId, revokedAt: null }).select("staffId lastUsedAt").lean(),
        Schedule.find({ tenantId, startTime: { $gte: from, $lt: now } }).select("staffId role startTime endTime status").lean(),
      ]);
      const departments = buildDepartments({ staff, schedules: periodShifts, linkSeen: new Map(links.map((l) => [String(l.staffId), l.lastUsedAt])), period: weeks, now });
      const covIds = [...callouts, ...pickups].map((x) => x.coverageId).filter(Boolean);
      const coverage = covIds.length ? await Coverage.find({ _id: { $in: covIds } }).select("role startTime endTime").lean() : [];
      using.push({ facility, tenant, weeks: trends, scheduleWeeks, team, departments, timeOff, callouts, pickups, swaps, settings, coverageById: new Map(coverage.map((c) => [String(c._id), c])) });
    }

    res.json(buildGrowthReport({ group, buildings, using, weeks, now }));
  } catch (err) {
    next(err);
  }
};
