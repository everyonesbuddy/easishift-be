// utils/pickupApproval.js
// Open-shift pickups that need a supervisor: roles listed in Facility
// Preferences → overtime.approvalRoles (e.g. dispatchers), while everyone
// else's pickups are assigned right away (e.g. patrol).
const mongoose = require("mongoose");
const Coverage = require("../models/coverageModel");
const FacilityPreferences = require("../models/facilityPreferencesModel");
const PickupRequest = require("../models/pickupRequestModel");
const { notifySchedulers, escapeHtml, firstName } = require("./notify");

const needsApproval = (prefs, role) =>
  Boolean(role) && (prefs?.overtime?.approvalRoles || []).includes(String(role).toLowerCase());

/**
 * If this pickup needs approval, record the request (once) and tell the
 * schedulers. Returns { status, body } to send, or null to pick up as usual.
 */
async function requestPickupIfNeeded({ tenantId, coverageId, staff, tenant }) {
  if (!mongoose.Types.ObjectId.isValid(String(coverageId || ""))) return null;
  const prefs = await FacilityPreferences.findOne({ tenantId }).select("overtime facilityTimezone").lean();
  if (!prefs?.overtime?.approvalRoles?.length) return null;
  const coverage = await Coverage.findOne({ _id: coverageId, tenantId }).lean();
  if (!coverage || !needsApproval(prefs, coverage.role)) return null;

  const existing = await PickupRequest.findOne({ tenantId, coverageId, staffId: staff._id, status: "pending" }).lean();
  if (existing) {
    return { status: 202, body: { pending: true, request: existing, message: "Already requested. A supervisor will approve or decline it." } };
  }
  const request = await PickupRequest.create({ tenantId, coverageId, staffId: staff._id });
  try {
    const zone = prefs.facilityTimezone || "UTC";
    const when = new Date(coverage.startTime).toLocaleString("en-US", { timeZone: zone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    await notifySchedulers({
      tenantId,
      subject: `Pickup to approve: ${staff.name || "Someone"} (${coverage.role})`,
      html: (person) => `
        <p>Hi ${escapeHtml(firstName(person.name))},</p>
        <p>${escapeHtml(staff.name || "Someone")} asked to pick up the ${escapeHtml(coverage.role)} shift on <strong>${escapeHtml(when)}</strong>${coverage.otCode ? ` (overtime: ${escapeHtml(coverage.otCode)})` : ""}.</p>
        <p>Approve or decline it in WiserShifts under Pickup approvals.</p>`,
    });
  } catch (err) {
    console.error("Pickup approval email failed:", err && err.message ? err.message : err);
  }
  return { status: 202, body: { pending: true, request, message: "Requested. A supervisor will approve or decline it." } };
}

/** Add needsApproval / requested to the open shifts a staff member sees. */
async function markApprovalOnOpenShifts({ tenantId, staffId, prefs, coverages }) {
  if (!prefs?.overtime?.approvalRoles?.length || !coverages.length) return coverages;
  const mine = await PickupRequest.find({ tenantId, staffId, status: "pending", coverageId: { $in: coverages.map((c) => c._id) } })
    .select("coverageId")
    .lean();
  const requested = new Set(mine.map((r) => String(r.coverageId)));
  return coverages.map((c) => ({ ...c, needsApproval: needsApproval(prefs, c.role), requested: requested.has(String(c._id)) }));
}

module.exports = { needsApproval, requestPickupIfNeeded, markApprovalOnOpenShifts };
