const mongoose = require("mongoose");

/**
 * HQ: a place we check by hand for government bids (Euna, the Georgia
 * Procurement Registry, Sourcewell, a city's bid page…). SAM.gov is pulled
 * by itself; these aren't, so each one says what to search for and how
 * often, and This week reminds you when a check is due.
 */
const checkSchema = new mongoose.Schema(
  {
    at: { type: Date, default: Date.now },
    found: { type: Number, default: 0, min: 0 }, // listings added from this check
    note: { type: String, trim: true, default: "" },
    by: { type: String, trim: true, default: "" },
  },
  { _id: false },
);

const hqGovPortalSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    url: { type: String, trim: true, default: "" },
    level: { type: String, enum: ["federal", "state", "county", "city", "cooperative", "other"], default: "state" },
    state: { type: String, trim: true, default: "" },
    terms: { type: [String], default: [] }, // what to search for there
    how: { type: String, trim: true, default: "" }, // where to click, which filter, which alert to set
    everyDays: { type: Number, min: 1, max: 90, default: 7 },
    // Signing up as a supplier: not started, waiting on them, done, or stuck on something (insurance, a W-9…).
    registration: { type: String, enum: ["not_started", "pending", "registered", "blocked"], default: "not_started" },
    blocker: { type: String, trim: true, default: "" },
    active: { type: Boolean, default: true },
    lastCheckedAt: { type: Date, default: null },
    checks: { type: [checkSchema], default: [] }, // newest first, the last 50
    notes: { type: String, default: "" },
  },
  { timestamps: true },
);

module.exports = mongoose.model("HqGovPortal", hqGovPortalSchema);
