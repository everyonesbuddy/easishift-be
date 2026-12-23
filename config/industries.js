/**
 * Industries: what kind of organization a workspace is.
 *
 * The scheduling core is shared (shifts, roles, coverage, time off, swaps,
 * staff links). The industry decides the defaults: which optional features
 * start on, and (in the app) the words and menu people see. Every feature
 * can still be switched on or off in Facility Preferences.
 *
 *  - care: senior living, nursing, group homes, home care. The manager
 *    builds the week; staff fill open shifts. (Everyone before 2027.)
 *  - public_safety: police, sheriff, 911 dispatch, fire. Union contracts:
 *    seniority bids set the roster; sergeants run daily minimum staffing
 *    and overtime.
 */

const INDUSTRIES = Object.freeze({
  care: { label: "Healthcare and senior care" },
  public_safety: { label: "Police and public safety" },
});
const INDUSTRY_KEYS = Object.keys(INDUSTRIES);

// Optional features. `fits` = the industries it's made for; switching it on
// elsewhere shows the warning first (in the app) and is still allowed.
const FEATURES = Object.freeze({
  bidding: {
    label: "Shift and vacation bidding",
    fits: ["public_safety"],
  },
  overtimeCodes: {
    label: "Overtime codes",
    fits: ["public_safety"],
  },
  pickupApproval: {
    label: "Approval for open-shift pickups (by role)",
    fits: ["public_safety", "care"],
  },
  specialAssignments: {
    label: "Special assignments",
    fits: ["public_safety"],
  },
});
const FEATURE_KEYS = Object.keys(FEATURES);

// What each industry starts with.
const DEFAULT_FEATURES = Object.freeze({
  care: { bidding: false, overtimeCodes: false, pickupApproval: false, specialAssignments: false },
  public_safety: { bidding: true, overtimeCodes: true, pickupApproval: true, specialAssignments: true },
});

// Overtime codes a public-safety workspace starts with (RFP 10090474-27-E 3.27).
const DEFAULT_OVERTIME_CODES = Object.freeze(["voluntary", "mandatory", "dedicated", "comp"]);

/** Setup facility type -> industry. Anything not public safety is care. */
const industryForFacilityType = (facilityType) =>
  facilityType === "police_public_safety" ? "public_safety" : "care";

const normalizeIndustry = (value) => (INDUSTRY_KEYS.includes(value) ? value : "care");

/**
 * How a facility builds its schedule. One or the other, never both:
 *  - "weekly": the scheduler builds each week (Weekly Needs, auto-fill).
 *  - "bid":    people bid by seniority and the bid builds the roster.
 * Stored as bidding.enabled so older records need no migration.
 */
const SCHEDULE_MODES = ["weekly", "bid"];
const scheduleModeOf = (prefs) => (prefs?.bidding?.enabled ? "bid" : "weekly");

/** Is a feature on for these preferences? (bidding keeps its own field.) */
const featureOn = (prefs, key) => {
  if (!prefs) return false;
  if (key === "bidding") return Boolean(prefs.bidding?.enabled);
  if (key === "overtimeCodes") return Boolean(prefs.overtime?.codesEnabled);
  if (key === "pickupApproval") return Boolean(prefs.overtime?.approvalRoles?.length);
  if (key === "specialAssignments") return Boolean(prefs.specialAssignments?.enabled);
  return false;
};

/** The FacilityPreferences $set for an industry's defaults (setup). */
const industryDefaults = (industry, roleFamilies = []) => {
  const key = normalizeIndustry(industry);
  const f = DEFAULT_FEATURES[key];
  return {
    industry: key,
    "bidding.enabled": f.bidding,
    "overtime.codesEnabled": f.overtimeCodes,
    "overtime.codes": f.overtimeCodes ? [...DEFAULT_OVERTIME_CODES] : [],
    // Police: dispatch pickups need a supervisor; patrol ones don't.
    "overtime.approvalRoles": f.pickupApproval ? roleFamilies.filter((r) => r === "dispatcher") : [],
    "specialAssignments.enabled": f.specialAssignments,
  };
};

module.exports = {
  SCHEDULE_MODES,
  scheduleModeOf,
  INDUSTRIES,
  INDUSTRY_KEYS,
  FEATURES,
  FEATURE_KEYS,
  DEFAULT_FEATURES,
  DEFAULT_OVERTIME_CODES,
  industryForFacilityType,
  normalizeIndustry,
  featureOn,
  industryDefaults,
};
