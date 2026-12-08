const mongoose = require("mongoose");

/**
 * GroupMember — someone with a role across a group's buildings (COO, VP of
 * operations, regional director, a group-wide viewer). Their login is their
 * usual User account; this adds access to the group's buildings.
 *
 * role (see config/groups.js):
 *   group_owner  — everything, every building, billing, group people
 *   group_admin  — the same, except removing the group owner
 *   regional     — runs schedules and labor in their buildings, no billing
 *   group_viewer — looks only
 * tenantIds: the buildings a regional or viewer covers; empty = all.
 */
const groupMemberSchema = new mongoose.Schema(
  {
    groupId: { type: mongoose.Schema.Types.ObjectId, ref: "Group", required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    role: {
      type: String,
      enum: ["group_owner", "group_admin", "regional", "group_viewer"],
      required: true,
    },
    tenantIds: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: "Tenant" }], default: [] },
    title: { type: String, trim: true, maxlength: 80, default: "" },
  },
  { timestamps: true },
);

groupMemberSchema.index({ userId: 1 }, { unique: true }); // one group per person
groupMemberSchema.index({ groupId: 1 });

module.exports = mongoose.model("GroupMember", groupMemberSchema);
