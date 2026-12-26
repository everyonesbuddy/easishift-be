/**
 * Group growth report: what WiserShifts has done at the group's buildings
 * that use it, in their own numbers, to take to the rest of the group.
 *
 * Pure (no database). Built from what the workspaces actually record, and
 * from what they use, not what they don't:
 *  - since they started: their first full month on WiserShifts against the
 *    last month (overtime, coverage, call-outs and no-shows a week)
 *  - scheduling: hours scheduled a week, weeks published and how far ahead
 *  - departments: which run their schedule in WiserShifts and which are
 *    loaded but not yet (culinary and resident experience on it, care not
 *    yet, say), with hours, who opened it and who can get texts in each
 *  - their team: how many staff, how many opened WiserShifts this week
 *  - handled in the app: time-off requests, swaps; open shifts their own
 *    staff took (call-outs refilled, pickups) only when there are any
 *  - an estimate in dollars only where the data supports one (the overtime
 *    premium they no longer pay), labeled as an estimate
 * It's a sales piece for the group: only numbers that clear a bar are shown
 * (sellSignals); weak numbers become watch-outs, and what they could do
 * next becomes next wins, both for us and never printed. No names.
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
  departments = [],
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
    departments,
    departmentsOn: summarizeOn(departments),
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

// Management isn't a department to roll out to.
const ROLLOUT = (d) => d.name !== "Management and admin" && d.name !== "No role set";

/** The departments that schedule in WiserShifts, together. */
function summarizeOn(departments = []) {
  const on = departments.filter((d) => d.onWiserShifts && ROLLOUT(d));
  return {
    names: on.map((d) => d.name),
    people: on.reduce((s, d) => s + d.people, 0),
    seenThisWeek: on.reduce((s, d) => s + d.seenThisWeek, 0),
    hoursPerWeek: on.reduce((s, d) => s + d.hoursPerWeek, 0),
  };
}

// Short names for sentences ("the dining and resident experience teams").
const SHORT = {
  "Care and nursing": "care",
  "Dining and culinary": "dining",
  "Resident experience and front desk": "resident experience",
  "Housekeeping and laundry": "housekeeping",
  "Maintenance and transport": "maintenance",
  Security: "security",
};
const shortName = (n) => SHORT[n] || n.toLowerCase();
const listNames = (names) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/**
 * The selling points: only numbers that make a group want it, each with a
 * bar it has to clear. Anything that doesn't clear it isn't shown; the
 * weak ones become watch-outs for us (never printed). Works for any
 * building: a signal with no data simply isn't there.
 */
function sellSignals(b) {
  const signals = [];
  const watchOuts = [];
  const s = b.since;
  const on = b.departmentsOn;
  const pct = (a, z) => Math.round(((a - z) / a) * 100);

  if (on?.names.length) {
    signals.push({
      key: "departments",
      label: "Running on WiserShifts",
      value: on.names.map((n) => SHORT[n] || n).map((n) => n[0].toUpperCase() + n.slice(1)).join(", "),
      note: `${on.people} staff`,
      sentence: `At ${b.name}, the ${listNames(on.names.map(shortName))} ${on.names.length === 1 ? "team runs its" : "teams run their"} schedules in WiserShifts (${on.people} staff).`,
    });
  }
  const hours = b.scheduling.hoursPerWeek;
  if (hours >= 100) {
    const year = Math.round((hours * 52) / 100) * 100;
    signals.push({ key: "scale", label: "Hours scheduled a week", value: hours.toLocaleString("en-US"), note: `about ${year.toLocaleString("en-US")} a year`, sentence: `WiserShifts schedules about ${hours.toLocaleString("en-US")} hours of shifts a week at ${b.name}, about ${year.toLocaleString("en-US")} a year.` });
  }
  if (b.weeksLive >= 8 && b.weeksWithSchedule >= b.weeksLive * 0.75) {
    signals.push({ key: "steady", label: "Scheduling in it", value: `${b.weeksWithSchedule} weeks`, note: "week after week since they started", sentence: `They've built their schedule in WiserShifts ${b.weeksWithSchedule} weeks running since they started.` });
  }
  if (s && s.overtime.first > 0) {
    if (s.overtime.last <= s.overtime.first * 0.9) {
      signals.push({ key: "overtime", label: "Overtime a week", value: `${s.overtime.first} → ${s.overtime.last} h`, note: `${pct(s.overtime.first, s.overtime.last)}% less than their first month`, sentence: `Overtime at ${b.name} went from about ${s.overtime.first} hours a week in their first month on WiserShifts to ${s.overtime.last} now.` });
      if (b.estimate.overtimePremiumYear > 0) {
        signals.push({
          key: "premium",
          label: "Overtime premium saved",
          value: `${usd(b.estimate.overtimePremiumYear)}/yr`,
          note: `estimate: ${b.estimate.overtimeHoursDrop} fewer hours a week × the half-time premium${b.estimate.payFromWorkspace ? "" : ` at $${b.estimate.pay}/h`}`,
          sentence: `That's roughly ${usd(b.estimate.overtimePremiumYear)} a year in overtime premium alone (an estimate).`,
        });
      }
    } else if (s.overtime.last > s.overtime.first) watchOuts.push(`Overtime is up since their first month (${s.overtime.first} → ${s.overtime.last} hours a week).`);
  }
  if (s && s.coverage.first !== null && s.coverage.last !== null) {
    if (s.coverage.last - s.coverage.first >= 3) signals.push({ key: "coverage", label: "Shifts covered", value: `${s.coverage.first}% → ${s.coverage.last}%`, note: "of the hours they need", sentence: `Shifts covered went from ${s.coverage.first}% to ${s.coverage.last}% of what they need.` });
  }
  if (b.scheduling.coverage !== null && b.scheduling.coverage < 85) watchOuts.push(`Lately shifts are covered at ${b.scheduling.coverage}% of what they need. Check their staffing needs are set right before quoting coverage.`);
  if (s) {
    const first = s.callOuts.first + s.noShows.first;
    const last = s.callOuts.last + s.noShows.last;
    if (first > 0 && last <= first * 0.8) signals.push({ key: "absences", label: "Call-outs and no-shows a week", value: `${round(first, 1)} → ${round(last, 1)}`, sentence: `Call-outs and no-shows went from about ${round(first, 1)} a week to ${round(last, 1)}.` });
    else if (last > first) watchOuts.push(`Call-outs and no-shows logged went from ${round(first, 1)} to ${round(last, 1)} a week. Often that's just them starting to log call-outs in WiserShifts; don't quote it.`);
  }
  const lead = b.scheduling.leadDays;
  if (lead !== null && lead >= 3) signals.push({ key: "lead", label: "Schedules go out", value: `${lead} days ahead`, sentence: `Schedules go out about ${lead} days before the week starts.` });
  else if (lead !== null) watchOuts.push(`Schedules go out ${lead < 0 ? `${-lead} days after the week starts` : `${lead} days ahead`} (median). Help them publish earlier; it's a selling point once it's a week.`);
  if (on?.people >= 5) {
    const share = on.seenThisWeek / on.people;
    if (share >= 0.5) signals.push({ key: "adoption", label: "Staff using it", value: `${on.seenThisWeek} of ${on.people}`, note: "opened it this week", sentence: `${on.seenThisWeek} of the ${on.people} staff on it opened WiserShifts this week.` });
    else watchOuts.push(`Only ${on.seenThisWeek} of ${on.people} staff in the departments on it opened WiserShifts this week.`);
  }
  const handled = b.handled.timeOff + b.handled.swaps;
  if (handled >= 5) {
    const bits = [b.handled.timeOff ? `${b.handled.timeOff} time-off requests` : "", b.handled.swaps ? `${b.handled.swaps} shift swaps` : ""].filter(Boolean).join(" and ");
    signals.push({ key: "handled", label: "Handled in the app", value: String(handled), note: bits, sentence: `${bits} were handled in the app, not by phone or paper.` });
  } else watchOuts.push("Time-off requests and swaps aren't going through the app yet.");
  if (b.openShifts.ownTeamShifts >= 3) {
    signals.push({ key: "openShifts", label: "Open shifts their own staff took", value: String(b.openShifts.ownTeamShifts), note: `${b.openShifts.ownTeamHours} hours`, sentence: `Their own staff picked up ${b.openShifts.ownTeamShifts} open shifts (${b.openShifts.ownTeamHours} hours) through WiserShifts.` });
    if (b.openShifts.medianMinutes !== null && b.openShifts.medianMinutes <= 120) signals.push({ key: "fillTime", label: "Call-out to filled", value: `${b.openShifts.medianMinutes} min`, note: "median", sentence: `Call-outs were refilled by their own team in a median of ${b.openShifts.medianMinutes} minutes.` });
  }
  return { signals, watchOuts };
}

/** The sentences to say, from the selling points. */
const talkingPoints = (b) => sellSignals(b).signals.map((x) => x.sentence);

/** What this building could do next, for us (never printed). */
function nextWins(b) {
  const out = [];
  if (b.openShifts.sent === 0) out.push(`${b.name} isn't sending call-outs through WiserShifts. Showing them the call-out texts (open shifts to their own staff first) is the fastest way to cut agency use, and it gives this report its strongest numbers.`);
  if (!b.estimate.payFromWorkspace) out.push(`No pay rates are set at ${b.name}, so dollar figures use $${DEFAULT_PAY} an hour. Setting them makes the numbers theirs.`);
  // Departments loaded but not scheduled yet: the next rollout inside the building.
  for (const d of (b.departments || []).filter((x) => !x.onWiserShifts && ROLLOUT(x) && x.people >= 3)) {
    const care = d.name === "Care and nursing";
    out.push(`${d.name} (${d.people} people: ${d.roles.slice(0, 3).join(", ")}) ${d.people === 1 ? "is" : "are"} loaded but not scheduled in WiserShifts yet.${care ? " That's usually where agency and overtime are, so it's the biggest win." : ""}${d.cantText >= d.people / 2 ? ` Most have no mobile number, so add numbers first.` : ""}`);
  }
  // In the departments using it: people who can't get texts or never opened it.
  const onDepts = (b.departments || []).filter((x) => x.onWiserShifts && ROLLOUT(x));
  const cant = onDepts.reduce((s, d) => s + d.cantText, 0);
  const never = onDepts.reduce((s, d) => s + d.neverOpened, 0);
  if (cant) out.push(`${cant} staff in the departments using it can't get texts (no mobile number). Fix those so call-outs and schedules reach them.`);
  if (never) out.push(`${never} staff in the departments using it have never opened their schedule link. Ask the scheduler to show them at shift change.`);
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
  // Projection only from a building whose overtime drop is a selling point.
  const premiums = numbers.filter((b) => sellSignals(b).signals.some((x) => x.key === "premium")).map((b) => b.estimate.overtimePremiumYear);
  const perBuildingYear = premiums.length ? premiums.reduce((a, b) => a + b, 0) / premiums.length : null;
  return {
    group: { id: String(group._id), name: group.name },
    weeks,
    generatedAt: now,
    using: numbers.map((b) => {
      const { signals, watchOuts } = sellSignals(b);
      return { ...b, signals, points: signals.map((x) => x.sentence), watchOuts, nextWins: nextWins(b) };
    }),
    rest,
    projection: perBuildingYear && rest.length ? { perBuildingYear: round(perBuildingYear), buildings: rest.length, groupYear: round(perBuildingYear * rest.length) } : null,
  };
}

module.exports = { buildGrowthReport, buildingNumbers, sellSignals, talkingPoints, nextWins };
