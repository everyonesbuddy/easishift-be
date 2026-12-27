const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { buildGrowthReport, buildingNumbers } = require("../utils/hq/growthReport");

const id = () => new mongoose.Types.ObjectId();
const now = new Date("2027-01-10T12:00:00Z");
const ago = (d, h = 0) => new Date(now.getTime() - d * 86400000 + h * 3600000);

// A building like Silver Comet: 30 weeks on WiserShifts, scheduling every week, no call-outs sent through it.
function silverComet() {
  const facility = { _id: id(), name: "Silver Comet", city: "Powder Springs", state: "GA", tenantId: id() };
  const weeks = Array.from({ length: 30 }, (_, i) => ({
    weekStart: `w${i}`,
    staffedHours: 2000 + i * 5,
    neededHours: 2150,
    overtimeHours: i < 4 ? 69 : i >= 26 ? 49 : 60,
    callOuts: i < 4 ? 9 : i >= 26 ? 6 : 7,
    noShows: i < 4 ? 2 : i >= 26 ? 1 : 1,
  }));
  weeks.push({ weekStart: "now", staffedHours: 900, neededHours: 2150, overtimeHours: 10, inProgress: true });
  const scheduleWeeks = [8, 15, 22, 29, 36, 43, 50].map((d) => ({ weekStart: ago(d - 7), status: "published", publishedAt: ago(d) })); // 7 days ahead
  return {
    facility,
    tenant: { createdAt: ago(212) },
    weeks,
    scheduleWeeks,
    team: { people: 92, seen7: 61, neverSeen: 12 },
    timeOff: [{ status: "approved", reviewedAt: ago(3) }, { status: "denied", reviewedAt: ago(9) }, { status: "pending" }],
    swaps: [{ status: "accepted", respondedAt: ago(4) }],
    callouts: [],
    pickups: [],
    settings: null,
    departments: [
      { name: "Dining and culinary", roles: ["Server", "COOK", "CHEF"], people: 34, onWiserShifts: true, hoursPerWeek: 900, seenThisWeek: 14, neverOpened: 6, cantText: 2 },
      { name: "Resident experience and front desk", roles: ["Concierge"], people: 12, onWiserShifts: true, hoursPerWeek: 300, seenThisWeek: 1, neverOpened: 8, cantText: 0 },
      { name: "Care and nursing", roles: ["Resident Aide", "Care Partner", "Med Tech"], people: 45, onWiserShifts: false, hoursPerWeek: 0, seenThisWeek: 0, neverOpened: 45, cantText: 40 },
      { name: "Management and admin", roles: ["Scheduler"], people: 1, onWiserShifts: false, hoursPerWeek: 0, seenThisWeek: 0, neverOpened: 1, cantText: 0 },
    ],
  };
}

test("since they started: first month vs now, from the weeks that had a schedule", () => {
  const b = buildingNumbers({ ...silverComet(), period: 8, now });
  assert.equal(b.weeksLive, 30);
  assert.equal(b.weeksWithSchedule, 30); // the week in progress doesn't count
  assert.deepEqual(b.since.overtime, { first: 69, last: 49 });
  assert.deepEqual(b.since.callOuts, { first: 9, last: 6 });
  assert.ok(b.since.coverage.last > b.since.coverage.first);
  assert.equal(b.scheduling.leadDays, 7);
  assert.equal(b.scheduling.weeksPublished, 7);
  assert.deepEqual(b.team, { people: 92, seenThisWeek: 61, neverOpened: 12 });
  assert.deepEqual(b.handled, { timeOff: 2, swaps: 1 });
  assert.equal(b.openShifts.ownTeamShifts, 0);
  // 20 fewer overtime hours a week × $18 (no rates set) × the 0.5 premium × 52 weeks.
  assert.equal(b.estimate.overtimePremiumYear, 9360);
  assert.equal(b.estimate.payFromWorkspace, false);
});

test("the report says what they do, leaves out what they don't, and notes the next wins for us", () => {
  const sc = silverComet();
  const others = [
    { _id: id(), name: "Gardens of Clanton", city: "Clanton", state: "AL" },
    { _id: id(), name: "Limestone Lodge", city: "Athens", state: "AL", stage: "calling", nextStep: "Call the DON" },
  ];
  const r = buildGrowthReport({ group: { _id: id(), name: "Cavalier Senior Living" }, buildings: [sc.facility, ...others], using: [sc], weeks: 8, now });
  const b = r.using[0];
  const text = b.points.join(" ");
  assert.match(text, /Overtime at Silver Comet went from about 69 hours a week in their first month on WiserShifts to 49 now/);
  assert.match(text, /\$9,400 a year in overtime premium alone \(an estimate\)/);
  assert.match(text, /Call-outs and no-shows went from about 11 a week to 7/);
  assert.match(text, /Schedules go out about 7 days before/);
  assert.match(text, /At Silver Comet, the dining and resident experience teams run their schedules in WiserShifts \(46 staff\)/);
  // Under half of the staff on it opened it this week: not a selling point, a watch-out.
  assert.doesNotMatch(text, /15 of the 46/);
  assert.ok(b.watchOuts.some((w) => /Only 15 of 46/.test(w)));
  assert.ok(b.nextWins.some((w) => /^Care and nursing \(45 people: Resident Aide, Care Partner, Med Tech\) are loaded but not scheduled.*biggest win.*add numbers first/.test(w)));
  assert.ok(!b.nextWins.some((w) => /Management and admin/.test(w)));
  assert.ok(b.nextWins.some((w) => /2 staff in the departments using it can't get texts/.test(w)));
  assert.ok(b.nextWins.some((w) => /14 staff in the departments using it have never opened/.test(w)));
  assert.doesNotMatch(text, /time-off requests/); // 3 is too few to sell
  assert.doesNotMatch(text, /picked up 0|NaN|undefined/);
  assert.ok(b.nextWins.some((w) => /isn't sending call-outs/.test(w)));
  assert.ok(b.nextWins.some((w) => /No pay rates/.test(w)));
  assert.equal(r.rest.length, 2);
  assert.deepEqual(r.projection, { perBuildingYear: 9360, buildings: 2, groupYear: 18720 });
});

test("open shifts their own staff took show up when there are any", () => {
  const sc = silverComet();
  const c = { _id: id(), role: "cna", startTime: ago(3), endTime: new Date(ago(3).getTime() + 8 * 3600000) };
  const b = buildingNumbers({
    ...sc,
    callouts: [{ coverageId: c._id, status: "filled", createdAt: ago(3), filledAt: ago(3, 0.5) }],
    pickups: [{ coverageId: c._id, status: "approved", reviewedAt: ago(2) }],
    coverageById: new Map([[String(c._id), c]]),
    settings: { payRates: [{ hourlyRate: 20 }] },
    period: 8,
    now,
  });
  assert.equal(b.openShifts.ownTeamShifts, 2);
  assert.equal(b.openShifts.ownTeamHours, 16);
  assert.equal(b.openShifts.medianMinutes, 30);
  assert.deepEqual(b.openShifts.byRole.map((r) => r.role), ["CNA"]);
  assert.equal(b.estimate.pay, 20);
});

test("too new for a comparison: no first-month numbers, and it says so", () => {
  const sc = silverComet();
  const r = buildGrowthReport({ group: { _id: id(), name: "G" }, buildings: [sc.facility], using: [{ ...sc, weeks: sc.weeks.slice(0, 5) }], now });
  assert.equal(r.using[0].since, null);
  assert.equal(r.using[0].estimate.overtimePremiumYear, 0);
  assert.equal(r.projection, null);
  assert.ok(r.using[0].nextWins.some((w) => /under 8 weeks/.test(w)));
});

test("Silver Comet's real numbers: only the selling points show; the weak ones become watch-outs", () => {
  const { sellSignals } = require("../utils/hq/growthReport");
  const b = {
    name: "Silver Comet",
    weeksLive: 30,
    weeksWithSchedule: 29,
    since: { overtime: { first: 66, last: 49 }, coverage: { first: 76, last: 79 }, callOuts: { first: 0, last: 2 }, noShows: { first: 0, last: 0.3 } },
    scheduling: { hoursPerWeek: 671, leadDays: -3, coverage: 63, weeksPublished: 6 },
    departmentsOn: { names: ["Dining and culinary", "Resident experience and front desk"], people: 39, seenThisWeek: 15 },
    handled: { timeOff: 0, swaps: 0 },
    openShifts: { ownTeamShifts: 0, ownTeamHours: 0, medianMinutes: null },
    estimate: { overtimePremiumYear: 7956, overtimeHoursDrop: 17, pay: 18, payFromWorkspace: false },
  };
  const { signals, watchOuts } = sellSignals(b);
  assert.deepEqual(signals.map((x) => x.key), ["departments", "scale", "steady", "overtime", "premium", "coverage"]);
  const say = signals.map((x) => x.sentence).join(" ");
  assert.match(say, /dining and resident experience teams run their schedules/);
  assert.match(say, /about 671 hours of shifts a week at Silver Comet, about 34,900 a year/);
  assert.match(say, /29 weeks running/);
  assert.match(say, /66 hours a week in their first month on WiserShifts to 49 now/);
  assert.doesNotMatch(say, /-3|0 time-off|2\.3|63%|15 of/);
  const notes = watchOuts.join(" ");
  assert.match(notes, /3 days after the week starts/);
  assert.match(notes, /from 0 to 2\.3 a week/);
  assert.match(notes, /covered at 63%/);
  assert.match(notes, /Only 15 of 39/);
  assert.match(notes, /aren't going through the app yet/);
});
