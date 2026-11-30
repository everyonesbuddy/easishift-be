/**
 * HQ: sort a job title into the buyer roles we market to. Order matters:
 * "Regional Director of Operations" is regional, not executive director.
 */
const RULES = [
  ["regional", /\b(regional|rvp|rdo|avp|svp|vp|vice president|svp|evp|chief|coo|ceo|cfo|cno|president|director of (?:business )?operations|area director|divisional)\b/i],
  ["owner", /\b(owner|founder|co-founder|principal|proprietor|managing member|partner)\b/i],
  ["don", /\b(d\.?o\.?n\.?|director of nursing|director of clinical|nurse manager|health services director|director of health|wellness director|director of wellness|resident care director|dhs|rcd|adon|assistant director of nursing)\b/i],
  ["dietary", /\b(dietary|dietitian|food service|foodservice|dining|culinary|chef|cook|kitchen|nutrition)\b/i],
  ["housekeeping", /\b(housekeeping|environmental services|evs|laundry)\b/i],
  ["dept_head", /\b(activities director|activity director|director of activities|life enrichment|maintenance director|director of maintenance|department head)\b/i],
  ["assistant_ed", /\b(assistant executive director|associate executive director|a\.?e\.?d\.?|assistant e\.?d\.?)\b/i],
  ["executive_director", /\b(executive director|e\.?d\.?|community director|general manager|residence director)\b/i],
  ["administrator", /\b(administrator|nha|facility director|campus director|operations manager)\b/i],
  ["scheduler", /\b(schedul\w*|staffing coordinator|staffing manager|staffing)\b/i],
];

const LABELS = {
  executive_director: "Executive Director",
  assistant_ed: "Assistant Executive Director",
  administrator: "Administrator",
  don: "Director of Nursing (department head)",
  regional: "Regional / C-suite",
  owner: "Owner",
  scheduler: "Scheduler / staffing coordinator (department head)",
  dietary: "Dietary manager (department head)",
  housekeeping: "Housekeeping / EVS (department head)",
  dept_head: "Other department head",
  other: "Other",
};

const roleFromTitle = (title = "") => {
  const t = String(title || "").trim();
  if (!t) return "other";
  for (const [role, re] of RULES) if (re.test(t)) return role;
  return "other";
};

/** Roles that read the Monday labor email and sign the check. */
const LEADERSHIP = ["executive_director", "assistant_ed", "administrator", "don", "regional", "owner"];

/**
 * Department heads who build the schedule and use WiserShifts: our
 * champions. The executive director or administrator signs off.
 */
const CHAMPIONS = ["don", "scheduler", "dietary", "housekeeping", "dept_head"];

module.exports = { roleFromTitle, LABELS, LEADERSHIP, CHAMPIONS };
