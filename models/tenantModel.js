const mongoose = require("mongoose");

const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

const tenantSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    // Contact email for the workspace (the owner's login email lives on User).
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },

    tenantPhone: {
      type: String,
      default: null,
      trim: true,
    },

    tenantPhoneCountryCode: {
      type: String,
      default: null,
      trim: true,
    },

    address: {
      type: String,
      default: null,
      trim: true,
    },

    /**
     * FACILITY TYPE
     * Picked during onboarding; drives the default roles, shifts and template.
     */
    facilityType: {
      type: String,
      enum: [
        "assisted_living",
        "memory_care",
        "skilled_nursing",
        "group_home",
        "behavioral_health",
        "hospice_house",
        "home_care",
        "police_public_safety",
        "other",
        null,
      ],
      default: null,
    },

    setupCompletedAt: {
      type: Date,
      default: null,
    },

    /**
     * GROUP
     * The group (company) this building belongs to, if any. billedByGroup:
     * the plan fields below are copied from the group's subscription.
     */
    groupId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Group",
      default: null,
      index: true,
    },
    billedByGroup: {
      type: Boolean,
      default: false,
    },
    // In a group: the plan this community is on (each community can be on
    // its own plan, all on the group's one invoice), and roughly how many
    // staff it has (given when it was added, before staff are entered).
    groupPlan: {
      type: String,
      enum: ["starter", "growth", "premium", null],
      default: null,
    },
    estimatedStaff: {
      type: Number,
      min: 0,
      max: 5000,
      default: null,
    },

    /**
     * TERMS AND CONDITIONS
     * Captures whether tenant accepted terms and which version.
     */
    termsAccepted: {
      type: Boolean,
      default: false,
    },

    termsVersion: {
      type: String,
      default: null,
      trim: true,
    },

    termsAcceptedAt: {
      type: Date,
      default: null,
    },

    /**
     * PLAN
     * `plan` is the PAID plan from Stripe ("free" until someone pays). The
     * plan a workspace actually gets is computed by getEffectivePlanKey() in
     * config/plans.js from plan + subscriptionStatus + trialEndsAt.
     */
    plan: {
      type: String,
      // pro/facility/organization are older keys (read as starter/growth/enterprise).
      enum: ["free", "starter", "growth", "premium", "enterprise", "pro", "facility", "organization"],
      default: "free",
    },

    billingInterval: {
      type: String,
      enum: ["month", "year", null],
      default: null,
    },

    foundingMember: {
      type: Boolean,
      default: false,
    },

    subscriptionStatus: {
      type: String,
      enum: ["inactive", "trialing", "active", "past_due", "canceled"],
      default: "inactive",
      index: true,
    },

    /**
     * BILLING (Stripe)
     * Filled after checkout/webhook.
     */
    billingEmail: {
      type: String,
      lowercase: true,
      trim: true,
      default: null,
    },

    stripeCustomerId: {
      type: String,
      default: null,
      index: true,
    },

    stripeSubscriptionId: {
      type: String,
      default: null,
      index: true,
    },

    stripePriceId: {
      type: String,
      default: null,
    },

    // First Stripe checkout gets the card trial (7 days monthly, 30 yearly) once.
    cardTrialUsedAt: {
      type: Date,
      default: null,
    },

    // After a trial ends over the limits, one week (YYYY-MM-DD) may still be
    // published (and re-published) within GRACE_DAYS.
    graceWeekStart: {
      type: String,
      default: null,
    },

    /**
     * STARTER TRIAL (opt-in, no card, once per workspace)
     * trialUsedAt: when the owner started it. trialEndsAt: when it ends.
     */
    trialUsedAt: {
      type: Date,
      default: null,
    },

    trialEndsAt: {
      type: Date,
      default: null,
    },

    // Set once each so the trial emails are only sent one time.
    trialReminderSentAt: {
      type: Date,
      default: null,
    },

    trialEndedEmailSentAt: {
      type: Date,
      default: null,
    },

    /**
     * WHITE-LABEL BRANDING (logo + colors used in emails)
     */
    /**
     * SIGNUP ANSWERS (for WiserShifts' own marketing; optional)
     * Who signed up, how they heard about us, and the first page/UTMs that
     * brought them (from the website).
     */
    signupRole: {
      type: String,
      enum: ["scheduler", "don", "executive_director", "administrator", "regional", "owner", "other", null],
      default: null,
    },
    heardAbout: { type: String, trim: true, default: null },
    // "How many communities do you run?" at signup (1 = one; 2+ starts a group).
    signupCommunities: { type: Number, min: 1, max: 500, default: null },
    heardAboutOther: { type: String, trim: true, maxlength: 120, default: null },
    signupSource: { type: Object, default: null },
    // A referral partner's code (HQ → Partners), e.g. "SAFEHANDS": typed or
    // linked at signup, or typed at checkout. The matching Stripe promotion
    // code is applied at checkout; referralRedeemedAt is when it was used.
    referralCode: { type: String, trim: true, uppercase: true, default: null },
    referralRedeemedAt: { type: Date, default: null },

    branding: {
      displayName: { type: String, trim: true, maxlength: 80, default: null },
      primaryColor: {
        type: String,
        trim: true,
        match: HEX_COLOR_PATTERN,
        default: null,
      },
      secondaryColor: {
        type: String,
        trim: true,
        match: HEX_COLOR_PATTERN,
        default: null,
      },
      // Set when a logo is stored in TenantAsset; doubles as a cache-buster.
      logoUpdatedAt: { type: Date, default: null },
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Tenant", tenantSchema);
