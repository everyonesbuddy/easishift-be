// models/pickupRequestModel.js
// An open-shift pickup that waits for a supervisor (roles listed in
// Facility Preferences → overtime.approvalRoles). Approving it assigns the
// shift the same way a direct pickup does.
const mongoose = require("mongoose");

const pickupRequestSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: "Tenant", required: true, index: true },
    coverageId: { type: mongoose.Schema.Types.ObjectId, ref: "Coverage", required: true },
    staffId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    status: { type: String, enum: ["pending", "approved", "denied", "withdrawn"], default: "pending", index: true },
    scheduleId: { type: mongoose.Schema.Types.ObjectId, ref: "Schedule", default: null },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
    note: { type: String, default: "" },
  },
  { timestamps: true },
);
pickupRequestSchema.index({ tenantId: 1, coverageId: 1, staffId: 1, status: 1 });

module.exports = mongoose.model("PickupRequest", pickupRequestSchema);
