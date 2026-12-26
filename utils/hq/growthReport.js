/**
 * Group growth report: what WiserShifts has done at the group's buildings
 * that use it, in their own numbers, to take to the rest of the group.
 *
 * Pure (no database). Built only from what the workspaces record: call-out
 * offers (who took the shift, how fast), approved pickups and swaps, and the
 * weekly labor numbers (call-outs, overtime). Nothing is invented: a number
 * the data can't support is left out, and the one estimate (agency cost
 * avoided) says it's an estimate and how it's worked out. No staff names.
 */
const HOUR = 3600000;
const AGENCY_RATE = 2; // agency staff cost about 2× regular pay (same as the savings calculator)
const DEFAULT_PAY = 18; // when the workspace has no pay rates set

const round = (n, d = 0) => Math.round(n * 10 ** d) / 10 ** d;
const median = (xs) => {
  const a = xs.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const hoursOf = (c) => (c?.startTime && c?.endTime ? Math.max(0, (new Date(c.endTime) - new Date(c.startTime)) / HOUR) : 0);
// "cna" → "CNA", "med_tech" → "Med Tech": short role codes are acronyms.
const pretty = (role) => {
  const r = String(role || "Other").replace(/[_-]+/g, " ").trim();
  return r.length <= 4 && !r.includes(" ") ? r.toUpperCase() : r.replace(/\b\w/g, (m) => m.toUpperCase());
};
const usd = (n) => `$${(Math.round(n / 100) * 100).toLocaleString("en-US")}`;

/** One building's numbers over the period. */
function buildingNumbers({ facility, tenant = null, weeks = [], callouts = [], pickups = [], swaps = [], coverageById = new Map(), staffCount = 0, settings = null, from, now = new Date() }) {
  const inPeriod = (d) => d && new Date(d) >= from && new Date(d) <= now;
  const offers = callouts.filter((o) => inPeriod(o.createdAt));
  const filled = offers.filter((o) => o.status === "filled" && o.filledAt);
  const unfilled = offers.filter((o) => o.status === "expired" || (o.status === "open" && new Date(o.expiresAt) < now));
  const fillMinutes = filled.map((o) => (new Date(o.filledAt) - new Date(o.createdAt)) / 60000);
  const picked = pickups.filter((p) => p.status === "approved" && inPeriod(p.reviewedAt || p.updatedAt || p.createdAt));
  const swapped = swaps.filter((s) => ["approved", "accepted"].includes(s.status) && inPeriod(s.respondedAt || s.updatedAt || s.createdAt));

  const filledHours = filled.reduce((sum, o) => sum + hoursOf(coverageById.get(String(o.coverageId))), 0);
  const pickupHours = picked.reduce((sum, p) => sum + hoursOf(coverageById.get(String(p.coverageId))), 0);
  const ownTeamShifts = filled.length + picked.length;
  const ownTeamHours = filledHours + pickupHours;

  // Departments: open shifts their own staff took, by role.
  const byRole = new Map();
  for (const x of [...filled, ...picked]) {
    const role = pretty(coverageById.get(String(x.coverageId))?.role);
    const r = byRole.get(role) || { role, shifts: 0, hours: 0 };
    r.shifts += 1;
    r.hours += hoursOf(coverageById.get(String(x.coverageId)));
    byRole.set(role, r);
  }

  // Weekly numbers: only weeks that are over.
  const done = weeks.filter((w) => !w.inProgress);
  const callOuts = done.reduce((sum, w) => sum + (w.callOuts || 0), 0);
  const half = Math.floor(done.length / 2);
  const avg = (list) => (list.length ? list.reduce((sum, w) => sum + (w.overtimeHours || 0), 0) / list.length : null);
  const overtime =
    done.length >= 4
      ? { firstWeeks: half, firstAvg: round(avg(done.slice(0, half)), 1), lastWeeks: done.length - half, lastAvg: round(avg(done.slice(half)), 1) }
      : null;

  const rates = (settings?.payRates || []).map((r) => Number(r.hourlyRate)).filter((n) => n > 0);
  const pay = rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null;
  const usePay = pay || DEFAULT_PAY;
  // If those hours had gone to an agency at about 2× pay instead of their own staff at regular pay.
  const agencyAvoided = ownTeamHours * usePay * (AGENCY_RATE - 1);
  const liveDays = tenant?.createdAt ? Math.max(0, (now - new Date(tenant.createdAt)) / (24 * HOUR)) : null;

  return {
    facilityId: String(facility._id),
    name: facility.name,
    city: [facility.city, facility.state].filter(Boolean).join(", "),
    weeksLive: liveDays === null ? null : Math.floor(liveDays / 7),
    staffCount,
    weeksCounted: done.length,
    callOuts,
    offers: { sent: offers.length, filled: filled.length, unfilled: unfilled.length, medianMinutes: fillMinutes.length ? round(median(fillMinutes)) : null },
    pickups: picked.length,
    swaps: swapped.length,
    ownTeamShifts,
    ownTeamHours: round(ownTeamHours, 1),
    byRole: [...byRole.values()].map((r) => ({ ...r, hours: round(r.hours, 1) })).sort((a, b) => b.shifts - a.shifts),
    overtime,
    estimate: { agencyAvoided: round(agencyAvoided), pay: round(usePay, 2), payFromWorkspace: Boolean(pay) },
  };
}

/** Sentences to say on the call, from the numbers that are there (no zeros, no guesses). */
function talkingPoints(b, { weeks }) {
  const out = [];
  const span = `In the last ${weeks} weeks`;
  if (b.ownTeamShifts > 0) out.push(`${span}, ${b.name}'s own staff picked up ${b.ownTeamShifts} open ${b.ownTeamShifts === 1 ? "shift" : "shifts"} (${b.ownTeamHours} hours) through WiserShifts.`);
  if (b.offers.filled > 0 && b.offers.medianMinutes !== null) out.push(`When someone called out, the shift was filled by their own team in a median of ${b.offers.medianMinutes} minutes (${b.offers.filled} of ${b.offers.sent} call-outs sent out were filled).`);
  if (b.byRole.length) out.push(`By department: ${b.byRole.slice(0, 3).map((r) => `${r.role} ${r.shifts}`).join(", ")}.`);
  if (b.swaps > 0) out.push(`${b.swaps} shift ${b.swaps === 1 ? "swap was" : "swaps were"} worked out between staff, with no manager phone calls.`);
  if (b.overtime && b.overtime.lastAvg < b.overtime.firstAvg) out.push(`Overtime went from about ${b.overtime.firstAvg} hours a week to ${b.overtime.lastAvg}.`);
  if (b.estimate.agencyAvoided > 0) out.push(`If those hours had gone to an agency, that's roughly ${usd(b.estimate.agencyAvoided)} more (an estimate: agency at about 2× pay).`);
  return out;
}

/**
 * The whole report for a group: its buildings that use WiserShifts (with
 * their numbers), the rest of its buildings (where we stand with each), and
 * what to say.
 */
function buildGrowthReport({ group, buildings = [], using = [], weeks = 8, now = new Date() }) {
  const numbers = using.map((u) => buildingNumbers({ ...u, now }));
  const total = numbers.reduce(
    (t, b) => ({
      ownTeamShifts: t.ownTeamShifts + b.ownTeamShifts,
      ownTeamHours: t.ownTeamHours + b.ownTeamHours,
      agencyAvoided: t.agencyAvoided + b.estimate.agencyAvoided,
      callOuts: t.callOuts + b.callOuts,
    }),
    { ownTeamShifts: 0, ownTeamHours: 0, agencyAvoided: 0, callOuts: 0 },
  );
  const usingIds = new Set(numbers.map((b) => b.facilityId));
  const rest = buildings
    .filter((f) => !usingIds.has(String(f._id)))
    .map((f) => ({
      facilityId: String(f._id),
      name: f.name,
      city: [f.city, f.state].filter(Boolean).join(", "),
      stage: f.stage || "",
      nextStep: f.nextStep || "",
      nextDate: f.nextDate || null,
      placeholder: Boolean(f.placeholder),
    }));
  // The same results at each of the other buildings, a year: a projection, only with 4+ weeks of data.
  const perBuildingYear = numbers.length && numbers.every((b) => b.weeksCounted >= 4) ? (total.agencyAvoided / numbers.length) * (52 / weeks) : null;
  const notes = [];
  for (const b of numbers) {
    if (b.offers.sent === 0) notes.push(`${b.name} hasn't sent call-outs through WiserShifts in this period, so fill times aren't shown.`);
    if (b.weeksCounted < 4) notes.push(`${b.name} has under 4 full weeks of data; numbers are early.`);
    if (!b.estimate.payFromWorkspace && b.estimate.agencyAvoided > 0) notes.push(`${b.name} has no pay rates set, so the estimate uses $${DEFAULT_PAY} an hour.`);
  }
  return {
    group: { id: String(group._id), name: group.name },
    weeks,
    generatedAt: now,
    using: numbers.map((b) => ({ ...b, points: talkingPoints(b, { weeks }) })),
    total: { ...total, ownTeamHours: round(total.ownTeamHours, 1), agencyAvoided: round(total.agencyAvoided) },
    rest,
    projection: perBuildingYear && rest.length ? { perBuildingYear: round(perBuildingYear), buildings: rest.length, groupYear: round(perBuildingYear * rest.length) } : null,
    notes,
  };
}

module.exports = { buildGrowthReport, buildingNumbers, talkingPoints };
