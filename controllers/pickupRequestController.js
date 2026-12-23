// controllers/pickupRequestController.js — supervisors approve or decline
// open-shift pickups for roles that need approval.
const mongoose = require("mongoose");
const PickupRequest = require("../models/pickupRequestModel");
const User = require("../models/userModel");
const { claimCoverage } = require("./scheduleController");
const { sendToStaff, escapeHtml, firstName } = require("../utils/notify");
const { getEffectivePlanKey } = require("../config/plans");

exports.listPickupRequests = async (req, res, next) => {
  try {
    const status = ["pending", "approved", "denied"].includes(req.query.status) ? req.query.status : "pending";
    const rows = await PickupRequest.find({ tenantId: req.tenantId, status })
      .sort({ createdAt: status === "pending" ? 1 : -1 })
      .limit(200)
      .populate("staffId", "name roles rank seniorityDate")
      .populate("coverageId", "role unitArea shiftType shiftTag startTime endTime otCode requiredCount")
      .lean();
    res.json(rows);
  } catch (err) {
    next(err);
  }
};

const tell = async ({ tenant, staff, approved, coverage }) => {
  try {
    const what = `${coverage.role} shift on ${new Date(coverage.startTime).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
    await sendToStaff({
      tenant,
      planKey: getEffectivePlanKey(tenant),
      staff,
      kind: approved ? "pickup_approved" : "pickup_denied",
      sms: `${tenant.name}: your request for the ${what} was ${approved ? "approved. It's on your schedule." : "declined."}`,
      emailSubject: `Pickup ${approved ? "approved" : "declined"}: ${what}`,
      emailHtml: `<p>Hi ${escapeHtml(firstName(staff.name))},</p><p>Your request for the ${escapeHtml(what)} was <strong>${approved ? "approved" : "declined"}</strong>.</p>`,
    });
  } catch (err) {
    console.error("Pickup decision message failed:", err && err.message ? err.message : err);
  }
};

const load = async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(String(req.params.id || ""))) {
    res.status(404).json({ message: "Request not found" });
    return null;
  }
  const request = await PickupRequest.findOne({ _id: req.params.id, tenantId: req.tenantId });
  if (!request) res.status(404).json({ message: "Request not found" });
  else if (request.status !== "pending") {
    res.status(409).json({ message: `Already ${request.status}` });
    return null;
  }
  return request;
};

exports.approvePickupRequest = async (req, res, next) => {
  try {
    const request = await load(req, res);
    if (!request) return;
    const staff = await User.findOne({ _id: request.staffId, tenantId: req.tenantId });
    if (!staff) return res.status(404).json({ message: "That person is no longer on staff" });
    const result = await claimCoverage({ tenantId: req.tenantId, coverageId: request.coverageId, staff, source: "staff_pickup" });
    if (!result.ok) return res.status(result.status).json({ message: result.message, errorCode: result.code });
    request.status = "approved";
    request.scheduleId = result.schedule._id;
    request.reviewedBy = req.user._id;
    request.reviewedAt = new Date();
    await request.save();
    await tell({ tenant: req.tenant, staff, approved: true, coverage: result.schedule });
    res.json({ request, schedule: result.schedule });
  } catch (err) {
    next(err);
  }
};

exports.denyPickupRequest = async (req, res, next) => {
  try {
    const request = await load(req, res);
    if (!request) return;
    request.status = "denied";
    request.note = String(req.body?.note || "").slice(0, 300);
    request.reviewedBy = req.user._id;
    request.reviewedAt = new Date();
    await request.save();
    const [staff, populated] = await Promise.all([
      User.findById(request.staffId),
      PickupRequest.findById(request._id).populate("coverageId", "role startTime").lean(),
    ]);
    if (staff && populated?.coverageId) await tell({ tenant: req.tenant, staff, approved: false, coverage: populated.coverageId });
    res.json({ request });
  } catch (err) {
    next(err);
  }
};
