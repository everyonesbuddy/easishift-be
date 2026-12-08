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
    // How many communities they said they run (signup); the default number to pay for.
    plannedCommunities: { type: Number, min: 1, max: 500, default: null },
    billing: {
      // The biggest plan on the invoice (for display); each community has its own (Tenant.groupPlan).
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
      // Communities on the invoice (all lines together).
      quantity: { type: Number, default: 0 },
      // One line per plan on the subscription: Starter × 2, Growth × 3, ...
      items: {
        type: [
          new mongoose.Schema(
            {
              plan: { type: String, enum: ["starter", "growth", "premium"], required: true },
              quantity: { type: Number, default: 0 },
              unitAmount: { type: Number, default: null },
              stripeItemId: { type: String, default: null },
              stripePriceId: { type: String, default: null },
            },
            { _id: false },
          ),
        ],
        default: [],
      },
      // The first checkout gets the card trial once (like a single community).
      trialUsedAt: { type: Date, default: null },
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
