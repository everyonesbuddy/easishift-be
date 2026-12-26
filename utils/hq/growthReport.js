/**
 * Group growth report: what WiserShifts has done at the group's buildings
 * that use it, in their own numbers, to take to the rest of the group.
 *
 * Pure (no database). Built from what the workspaces actually record, and
 * from what they use, not what they don't:
 *  - since they started: their first full month on WiserShifts against the
 *    last month (overtime, coverage, call-outs and no-shows a week)
 *  - scheduling: hours scheduled a week, weeks published and how far ahead
 *  - their team: how many staff, how many opened WiserShifts this week
 *  - handled in the app: time-off requests, swaps; open shifts their own
 *    staff took (call-outs refilled, pickups) only when there are any
 *  - an estimate in dollars only where the data supports one (the overtime
 *    premium they no longer pay), labeled as an estimate
 * Talking points use only numbers that are there. What they could do next
 * (features they don't use yet) is a note for us, never printed. No names.
 */
const HOUR = 3600000;
const DAY = 24 * HOUR;
const DEFAULT_PAY = 18; // when the workspace has no pay rates set
const OT_PREMIUM = 0.5; // the extra half on top of regular pay for an overtime hour
const MONTH = 4; // weeks compared at each end

const round = (n, d = 0) => Math.round(n * 10 ** d) / 10 ** d;
const median = (xs) => {
  const a = xs.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};
const hoursOf = (c) => (c?.startTime && c?.endTime ? Math.max(0, (new Date(c.endTime) - new Date(c.startTime)) / HOUR) : 0);
const pretty = (role) => {
  const r = String(role || "Other").replace(/[_-]+/g, " ").trim();
  return r.length <= 4 && !r.includes(" ") ? r.toUpperCase() : r.replace(/\b\w/g, (m) => m.toUpperCase());
};
const usd = (n) => `$${(Math.round(n / 100) * 100).toLocaleString("en-US")}`;
const avgOf = (list, key) => (list.length ? list.reduce((s, w) => s + (Number(w[key]) || 0), 0) / list.length : null);
const coverageOf = (list) => {
  const needed = list.reduce((s, w) => s + (Number(w.neededHours) || 0), 0);
  if (!needed) return null;
  const staffed = list.reduce((s, w) => s + Math.min(Number(w.staffedHours) || 0, Number(w.neededHours) || 0), 0);
  return round((staffed / needed) * 100);
};

/** One building's numbers. `weeks` is every week since they started (oldest first); `period` is the last N of them. */
function buildingNumbers({
  facility,
  tenant = null,
  weeks = [],
  period = 8,
  scheduleWeeks = [],
  team = null,
  timeOff = [],
  callouts = [],
  pickups = [],
  swaps = [],
  coverageById = new Map(),
  settings = null,
  now = new Date(),
}) {
  const from = new Date(now.getTime() - period * 7 * DAY);
  const inPeriod = (d) => d && new Date(d) >= from && new Date(d) <= now;
  const done = weeks.filter((w) => !w.inProgress && (Number(w.staffedHours) || 0) > 0); // weeks that are over and had a schedule
  const recent = done.slice(-period);

  // Since they started: first month vs the last month (needs two months of weeks with a schedule).
  let since = null;
  if (done.length >= MONTH * 2) {
    const first = done.slice(0, MONTH);
    const last = done.slice(-MONTH);
    const m = (key) => ({ first: round(avgOf(first, key), 1), last: round(avgOf(last, key), 1) });
    since = {
      firstFrom: first[0].weekStart,
      lastTo: last[last.length - 1].weekStart,
      overtime: m("overtimeHours"),
      callOuts: m("callOuts"),
      noShows: m("noShows"),
      coverage: { first: coverageOf(first), last: coverageOf(last) },
      staffedHours: m("staffedHours"),
    };
  }

  // Scheduling in the period.
  const published = scheduleWeeks.filter((w) => w.status === "published" && w.publishedAt && inPeriod(w.weekStart));
  const lead = published.map((w) => (new Date(w.weekStart) - new Date(w.publishedAt)) / DAY);
  const scheduling = {
    hoursPerWeek: recent.length ? round(avgOf(recent, "staffedHours")) : null,
    weeksPublished: published.length,
    leadDays: lead.length ? round(median(lead)) : null,
    coverage: coverageOf(recent),
  };

  // Handled in the app, in the period.
  const timeOffHandled = timeOff.filter((t) => ["approved", "denied"].includes(t.status) && inPeriod(t.reviewedAt || t.updatedAt)).length;
  const swapsDone = swaps.filter((s) => s.status === "accepted" && inPeriod(s.respondedAt || s.updatedAt || s.createdAt)).length;
  const offers = callouts.filter((o) => inPeriod(o.createdAt));
  const filled = offers.filter((o) => o.status === "filled" && o.filledAt);
  const picked = pickups.filter((p) => p.status === "approved" && inPeriod(p.reviewedAt || p.updatedAt || p.createdAt));
  const byRole = new Map();
  for (const x of [...filled, ...picked]) {
    const c = coverageById.get(String(x.coverageId));
    const role = pretty(c?.role);
    const r = byRole.get(role) || { role, shifts: 0, hours: 0 };
    r.shifts += 1;
    r.hours += hoursOf(c);
    byRole.set(role, r);
  }
  const ownTeamHours = [...filled, ...picked].reduce((s, x) => s + hoursOf(coverageById.get(String(x.coverageId))), 0);

  // Dollars, only where the data supports it: the overtime premium no longer paid, a year.
  const rates = (settings?.payRates || []).map((r) => Number(r.hourlyRate)).filter((n) => n > 0);
  const pay = rates.length ? rates.reduce((a, b) => a + b, 0) / rates.length : null;
  const usePay = pay || DEFAULT_PAY;
  const otDrop = since ? Math.max(0, since.overtime.first - since.overtime.last) : 0;
  const overtimePremiumYear = otDrop > 0 ? round(otDrop * usePay * OT_PREMIUM * 52) : 0;

  const liveDays = tenant?.createdAt ? Math.max(0, (now - new Date(tenant.createdAt)) / DAY) : null;
  return {
    facilityId: String(facility._id),
    name: facility.name,
    city: [facility.city, facility.state].filter(Boolean).join(", "),
    weeksLive: liveDays === null ? null : Math.floor(liveDays / 7),
    weeksWithSchedule: done.length,
    team: team ? { people: team.people, seenThisWeek: team.seen7, neverOpened: team.neverSeen } : null,
    since,
    scheduling,
    handled: { timeOff: timeOffHandled, swaps: swapsDone },
    openShifts: {
      sent: offers.length,
      filled: filled.length,
      medianMinutes: filled.length ? round(median(filled.map((o) => (new Date(o.filledAt) - new Date(o.createdAt)) / 60000))) : null,
      pickups: picked.length,
      ownTeamShifts: filled.length + picked.length,
      ownTeamHours: round(ownTeamHours, 1),
      byRole: [...byRole.values()].map((r) => ({ ...r, hours: round(r.hours, 1) })).sort((a, b) => b.shifts - a.shifts),
    },
    estimate: { overtimePremiumYear, overtimeHoursDrop: round(otDrop, 1), pay: round(usePay, 2), payFromWorkspace: Boolean(pay) },
  };
}

/** Sentences for the call or the email, from the numbers that are there (no zeros, no guesses). */
function talkingPoints(b) {
  const out = [];
  const s = b.since;
  if (s && s.overtime.last < s.overtime.first) out.push(`Overtime at ${b.name} went from about ${s.overtime.first} hours a week in their first month on WiserShifts to ${s.overtime.last} now.`);
  if (b.estimate.overtimePremiumYear > 0) out.push(`That's roughly ${usd(b.estimate.overtimePremiumYear)} a year in overtime premium alone (an estimate at $${b.estimate.pay} an hour).`);
  if (s && s.coverage.first !== null && s.coverage.last !== null && s.coverage.last > s.coverage.first) out.push(`Shifts covered went from ${s.coverage.first}% to ${s.coverage.last}% of what they need.`);
  const absences = s ? { first: s.callOuts.first + s.noShows.first, last: s.callOuts.last + s.noShows.last } : null;
  if (absences && absences.last < absences.first) out.push(`Call-outs and no-shows went from about ${round(absences.first, 1)} a week to ${round(absences.last, 1)}.`);
  if (b.scheduling.leadDays !== null && b.scheduling.leadDays >= 3) out.push(`Schedules go out about ${b.scheduling.leadDays} days before the week starts.`);
  if (b.team?.people && b.team.seenThisWeek) out.push(`${b.team.seenThisWeek} of their ${b.team.people} staff opened WiserShifts this week.`);
  if (b.handled.timeOff + b.handled.swaps > 0) {
    const bits = [b.handled.timeOff ? `${b.handled.timeOff} time-off requests` : "", b.handled.swaps ? `${b.handled.swaps} shift swaps` : ""].filter(Boolean).join(" and ");
    out.push(`${bits} were handled in the app, not by phone or paper.`);
  }
  if (b.openShifts.ownTeamShifts > 0) out.push(`Their own staff picked up ${b.openShifts.ownTeamShifts} open shifts (${b.openShifts.ownTeamHours} hours) through WiserShifts.`);
  if (b.openShifts.filled > 0 && b.openShifts.medianMinutes !== null) out.push(`Call-outs were refilled by their own team in a median of ${b.openShifts.medianMinutes} minutes.`);
  return out;
}

/** What this building could do next, for us (never printed). */
function nextWins(b) {
  const out = [];
  if (b.openShifts.sent === 0) out.push(`${b.name} isn't sending call-outs through WiserShifts. Showing them the call-out texts (open shifts to their own staff first) is the fastest way to cut agency use, and it gives this report its strongest numbers.`);
  if (!b.estimate.payFromWorkspace) out.push(`No pay rates are set at ${b.name}, so dollar figures use $${DEFAULT_PAY} an hour. Setting them makes the numbers theirs.`);
  if (b.team?.people && b.team.neverOpened > b.team.people * 0.25) out.push(`${b.team.neverOpened} of ${b.team.people} staff have never opened WiserShifts. More staff on it means more shifts filled by their own people.`);
  if (!b.since) out.push(`${b.name} has under 8 weeks with a schedule, so there's no first-month comparison yet.`);
  return out;
}

/** The whole report for a group. */
function buildGrowthReport({ group, buildings = [], using = [], weeks = 8, now = new Date() }) {
  const numbers = using.map((u) => buildingNumbers({ ...u, period: weeks, now }));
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
  const premiums = numbers.map((b) => b.estimate.overtimePremiumYear).filter((n) => n > 0);
  const perBuildingYear = premiums.length ? premiums.reduce((a, b) => a + b, 0) / premiums.length : null;
  return {
    group: { id: String(group._id), name: group.name },
    weeks,
    generatedAt: now,
    using: numbers.map((b) => ({ ...b, points: talkingPoints(b), nextWins: nextWins(b) })),
    rest,
    projection: perBuildingYear && rest.length ? { perBuildingYear: round(perBuildingYear), buildings: rest.length, groupYear: round(perBuildingYear * rest.length) } : null,
  };
}

module.exports = { buildGrowthReport, buildingNumbers, talkingPoints, nextWins };
