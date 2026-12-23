// models/specialAssignmentModel.js
// A temporary assignment (e.g. a week of day-shift detail) that replaces
// someone's regular shifts for a period. Their regular shifts are kept here
// and put back when the assignment ends early or is cancelled.
const mongoose = require("mongoose");

const specialAssignmentSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: "Tenant", required: true, index: true },
    staffId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true },
    note: { type: String, default: "", trim: true },
    startDate: { type: String, required: true }, // YYYY-MM-DD, facility dates
    endDate: { type: String, required: true },
    shiftType: { type: String, required: true },
    shiftTag: { type: String, required: true },
    daysOfWeek: { type: [Number], default: [] },
    role: { type: String, default: null },
    status: { type: String, enum: ["active", "ended", "cancelled"], default: "active", index: true },
    // The regular shifts it replaced (full copies), to put back.
    replaced: { type: [mongoose.Schema.Types.Mixed], default: [] },
    created: { type: Number, default: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    endedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

module.exports = mongoose.model("SpecialAssignment", specialAssignmentSchema);
