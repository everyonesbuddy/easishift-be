/**
 * Departments from roles, for any customer. Roles are free text ("Server",
 * "COOK", "Med Tech", "Care Partner"), so they're grouped by keyword into
 * the departments most shift teams have. A role that matches none stays its
 * own department under its own name (a security firm's "Site Supervisor",
 * a department's "Patrol"), so every customer gets a sensible breakdown.
 *
 * Pure. buildDepartments says, per department: how many people, whether
 * it's scheduled in WiserShifts in the period (or loaded but not yet),
 * hours a week, who opened it this week, who can get texts, call-outs.
 */
const DAY = 24 * 3600000;

const RULES = [
  { name: "Care and nursing", re: /\b(cna|lpn|lvn|rn|nurse|nursing|aide|aides|caregiver|care ?partner|care ?giver|med(ication)? ?(tech|aide)|qma|hha|pca|dsp|direct support|resident care|personal care)\b/i },
  { name: "Dining and culinary", re: /\b(server|servers|cook|cooks|chef|sous|dietary|dining|kitchen|culinary|dish ?washer|dishwasher|food|barista|bartender|wait ?staff|busser)\b/i },
  { name: "Resident experience and front desk", re: /\b(concierge|resident experience|front desk|reception(ist)?|activit(y|ies)|life enrichment|engagement|lifestyle|recreation)\b/i },
  { name: "Housekeeping and laundry", re: /\b(housekeep(er|ing)?|laundry|janitor(ial)?|custodian|custodial|environmental|evs|cleaner|cleaning)\b/i },
  { name: "Maintenance and transport", re: /\b(maintenance|driver|transport(ation)?|grounds|facilit(y|ies)|engineer(ing)?|porter)\b/i },
  { name: "Security", re: /\b(security|guard|guards)\b/i },
  { name: "Management and admin", re: /\b(director|manager|admin(istrator)?|scheduler|supervisor|coordinator|owner|executive|office)\b/i },
];

const pretty = (role) => {
  const r = String(role || "").replace(/[_-]+/g, " ").trim();
  if (!r) return "No role set";
  return r.length <= 4 && !r.includes(" ") ? r.toUpperCase() : r.replace(/\b\w/g, (m) => m.toUpperCase());
};

/** The department a role belongs to. */
function departmentOf(role) {
  const r = String(role || "").replace(/[_-]+/g, " ");
  for (const rule of RULES) if (rule.re.test(r)) return rule.name;
  return pretty(role);
}

/** A person's department: from their first role that matches a known one, else their first role. */
function departmentOfPerson(roles = []) {
  const list = (roles || []).filter(Boolean);
  for (const r of list) {
    const d = departmentOf(r);
    if (RULES.some((x) => x.name === d)) return d;
  }
  return list.length ? departmentOf(list[0]) : "No role set";
}

const latest = (...ds) => ds.filter(Boolean).map((d) => new Date(d)).sort((a, b) => b - a)[0] || null;

/**
 * Per department, over the period:
 *  staff: [{ _id, roles, phoneE164, lastSeenAt }]
 *  schedules: [{ staffId, role, startTime, endTime, status }] in the period
 *  linkSeen: Map staffId -> last time their personal link was opened
 */
function buildDepartments({ staff = [], schedules = [], linkSeen = new Map(), period = 8, now = new Date() }) {
  const since7 = new Date(now.getTime() - 7 * DAY);
  const depts = new Map();
  const get = (name) => {
    if (!depts.has(name)) depts.set(name, { name, people: 0, scheduledPeople: new Set(), shifts: 0, hours: 0, seenThisWeek: 0, neverOpened: 0, cantText: 0, callOuts: 0, noShows: 0, roles: new Set() });
    return depts.get(name);
  };
  const deptOfStaff = new Map();
  for (const p of staff) {
    const name = departmentOfPerson(p.roles);
    const d = get(name);
    deptOfStaff.set(String(p._id), name);
    d.people += 1;
    (p.roles || []).forEach((r) => d.roles.add(pretty(r)));
    const seen = latest(p.lastSeenAt, linkSeen.get(String(p._id)));
    if (!seen) d.neverOpened += 1;
    else if (seen >= since7) d.seenThisWeek += 1;
    if (!p.phoneE164) d.cantText += 1;
  }
  for (const s of schedules) {
    // A shift counts for the department of its role (or, without one, its person's).
    const name = s.role ? departmentOf(s.role) : deptOfStaff.get(String(s.staffId)) || "No role set";
    const d = get(name);
    if (s.status === "call_out") d.callOuts += 1;
    else if (s.status === "no_show") d.noShows += 1;
    else {
      d.shifts += 1;
      d.hours += Math.max(0, (new Date(s.endTime) - new Date(s.startTime)) / 3600000);
    }
    if (s.staffId) d.scheduledPeople.add(String(s.staffId));
  }
  return [...depts.values()]
    .map((d) => ({
      name: d.name,
      roles: [...d.roles].slice(0, 6),
      people: d.people,
      scheduledPeople: d.scheduledPeople.size,
      onWiserShifts: d.shifts > 0,
      shifts: d.shifts,
      hoursPerWeek: Math.round(d.hours / Math.max(1, period)),
      seenThisWeek: d.seenThisWeek,
      neverOpened: d.neverOpened,
      cantText: d.cantText,
      callOuts: d.callOuts,
      noShows: d.noShows,
    }))
    .filter((d) => d.people > 0 || d.shifts > 0)
    .sort((a, b) => Number(b.onWiserShifts) - Number(a.onWiserShifts) || b.hoursPerWeek - a.hoursPerWeek || b.people - a.people);
}

module.exports = { departmentOf, departmentOfPerson, buildDepartments, RULES };
