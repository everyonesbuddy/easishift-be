const mongoose = require("mongoose");

/**
 * Group — a company that runs several buildings (communities). Each building
 * is still its own workspace (Tenant) with its own schedule, staff and
 * settings; Tenant.groupId ties it to its group. People with a group role
 * (GroupMember) can open every building in the group, or the ones assigned
 * to them, without a separate login per building.
 *
 * Billing: when the group pays (one subscription priced per building), the
 * plan is copied onto every building (Tenant.billedByGroup), so limits and
 * features keep working per building exactly as before.
 */
const groupSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    billing: {
      plan: { type: String, enum: ["starter", "growth", "premium", null], default: null },
      interval: { type: String, enum: ["month", "year", null], default: null },
      status: {
        type: String,
        enum: ["inactive", "trialing", "active", "past_due", "canceled"],
        default: "inactive",
      },
      billingEmail: { type: String, lowercase: true, trim: true, default: null },
      stripeCustomerId: { type: String, default: null },
      stripeSubscriptionId: { type: String, default: null, index: true },
      stripePriceId: { type: String, default: null },
      // Buildings on the subscription the last time it was synced.
      quantity: { type: Number, default: 0 },
    },
    // Monday group email (to group owners and admins).
    mondayReport: {
      enabled: { type: Boolean, default: true },
      lastSentWeek: { type: String, default: null },
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Group", groupSchema);
