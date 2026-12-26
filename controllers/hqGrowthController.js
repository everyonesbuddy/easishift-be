const mongoose = require("mongoose");
const HqFacility = require("../models/hqFacilityModel");
const Tenant = require("../models/tenantModel");
const User = require("../models/userModel");
const CalloutOffer = require("../models/calloutOfferModel");
const PickupRequest = require("../models/pickupRequestModel");
const ShiftSwap = require("../models/shiftSwapModel");
const Coverage = require("../models/coverageModel");
const LaborSettings = require("../models/laborSettingsModel");
const { loadLaborTrends } = require("./laborController");
const { buildGrowthReport } = require("../utils/hq/growthReport");

const { norm } = require("../utils/hq/groups"); // the same matching This week uses

/**
 * GET /hq/groups/:id/growth-report?weeks=8
 * The group's buildings that use WiserShifts, in their own numbers (last N
 * weeks), and the rest of the group's buildings: the report to grow inside
 * a group. Aggregates only; no staff names.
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
      const [tenant, trends, callouts, pickups, swaps, staffCount, settings] = await Promise.all([
        Tenant.findById(tenantId).select("name createdAt").lean(),
        loadLaborTrends({ tenantId, weeks, includeCosts: false, now }).catch(() => []),
        CalloutOffer.find({ tenantId, createdAt: { $gte: from } }).select("coverageId status createdAt filledAt expiresAt").lean(),
        PickupRequest.find({ tenantId, status: "approved", updatedAt: { $gte: from } }).select("coverageId status reviewedAt updatedAt createdAt").lean(),
        ShiftSwap.find({ tenantId, status: "accepted", updatedAt: { $gte: from } }).select("status respondedAt updatedAt createdAt").lean(),
        User.countDocuments({ tenantId, loginEnabled: false, status: "active" }),
        LaborSettings.findOne({ tenantId }).select("payRates").lean(),
      ]);
      const covIds = [...callouts, ...pickups].map((x) => x.coverageId).filter(Boolean);
      const coverage = covIds.length ? await Coverage.find({ _id: { $in: covIds } }).select("role startTime endTime").lean() : [];
      using.push({ facility, tenant, weeks: trends, callouts, pickups, swaps, staffCount, settings, coverageById: new Map(coverage.map((c) => [String(c._id), c])), from });
    }

    res.json(buildGrowthReport({ group, buildings, using, weeks, now }));
  } catch (err) {
    next(err);
  }
};
