const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { buildGrowthReport, buildingNumbers } = require("../utils/hq/growthReport");

const id = () => new mongoose.Types.ObjectId();
const now = new Date("2027-01-10T12:00:00Z");
const ago = (d, h = 0) => new Date(now.getTime() - d * 86400000 + h * 3600000);
const cov = (role, hours) => ({ _id: id(), role, startTime: ago(3), endTime: new Date(ago(3).getTime() + hours * 3600000) });

function sample() {
  const silver = { _id: id(), name: "Silver Comet", city: "Powder Springs", state: "GA", tenantId: id() };
  const cna = cov("cna", 8);
  const nurse = cov("lpn", 12);
  const pick = cov("cna", 8);
  const coverageById = new Map([cna, nurse, pick].map((c) => [String(c._id), c]));
  const callouts = [
    { coverageId: cna._id, status: "filled", createdAt: ago(5), filledAt: ago(5, 0.25), expiresAt: ago(4) }, // 15 minutes
    { coverageId: nurse._id, status: "filled", createdAt: ago(9), filledAt: ago(9, 0.75), expiresAt: ago(8) }, // 45 minutes
    { coverageId: cna._id, status: "expired", createdAt: ago(12), expiresAt: ago(11) },
    { coverageId: cna._id, status: "filled", createdAt: ago(80), filledAt: ago(80, 1), expiresAt: ago(79) }, // before the period
  ];
  const weeks = [
    { weekStart: "w1", overtimeHours: 30, callOuts: 4 },
    { weekStart: "w2", overtimeHours: 26, callOuts: 3 },
    { weekStart: "w3", overtimeHours: 18, callOuts: 5 },
    { weekStart: "w4", overtimeHours: 14, callOuts: 2 },
    { weekStart: "w5", overtimeHours: 99, callOuts: 9, inProgress: true }, // not over: not counted
  ];
  return {
    silver,
    using: {
      facility: silver,
      tenant: { createdAt: ago(70) },
      weeks,
      callouts,
      pickups: [{ coverageId: pick._id, status: "approved", reviewedAt: ago(2) }],
      swaps: [{ status: "accepted", respondedAt: ago(6) }],
      coverageById,
      staffCount: 48,
      settings: { payRates: [{ role: "cna", hourlyRate: 17 }, { role: "lpn", hourlyRate: 27 }] },
      from: ago(56),
    },
  };
}

test("one building's numbers come only from what the workspace recorded", () => {
  const { using } = sample();
  const b = buildingNumbers({ ...using, now });
  assert.equal(b.weeksLive, 10);
  assert.equal(b.offers.sent, 3); // the old one is outside the 8 weeks
  assert.equal(b.offers.filled, 2);
  assert.equal(b.offers.unfilled, 1);
  assert.equal(b.offers.medianMinutes, 30);
  assert.equal(b.pickups, 1);
  assert.equal(b.swaps, 1);
  assert.equal(b.ownTeamShifts, 3);
  assert.equal(b.ownTeamHours, 28); // 8 + 12 + 8
  assert.deepEqual(b.byRole.map((r) => [r.role, r.shifts]), [["CNA", 2], ["LPN", 1]]);
  assert.equal(b.callOuts, 14); // finished weeks only
  assert.deepEqual(b.overtime, { firstWeeks: 2, firstAvg: 28, lastWeeks: 2, lastAvg: 16 });
  // Agency at about 2× their average pay ($22), minus what their own staff were paid: 28 h × $22.
  assert.equal(b.estimate.pay, 22);
  assert.equal(b.estimate.agencyAvoided, 616);
  assert.equal(b.estimate.payFromWorkspace, true);
});

test("the report: talking points, the rest of the group, a projection, and honest notes", () => {
  const { silver, using } = sample();
  const g = { _id: id(), name: "Cavalier Senior Living" };
  const others = [
    { _id: id(), name: "Riverchase", city: "Hoover", state: "AL", stage: "calling", nextStep: "Call the DON" },
    { _id: id(), name: "Cavalier · Facility 3", placeholder: true },
  ];
  const r = buildGrowthReport({ group: g, buildings: [silver, ...others], using: [using], weeks: 8, now });
  assert.equal(r.group.name, "Cavalier Senior Living");
  assert.equal(r.using.length, 1);
  assert.equal(r.rest.length, 2);
  assert.equal(r.rest[1].placeholder, true);
  const points = r.using[0].points.join(" ");
  assert.match(points, /own staff picked up 3 open shifts \(28 hours\)/);
  assert.match(points, /median of 30 minutes \(2 of 3/);
  assert.match(points, /Overtime went from about 28 hours a week to 16/);
  assert.match(points, /an estimate/);
  assert.ok(!/undefined|NaN/.test(points));
  assert.equal(r.projection.buildings, 2);
  assert.equal(r.projection.perBuildingYear, Math.round(616 * (52 / 8)));
  assert.deepEqual(r.notes, []);
});

test("thin data says so instead of guessing", () => {
  const { silver, using } = sample();
  const thin = { ...using, callouts: [], pickups: [], swaps: [], weeks: using.weeks.slice(0, 2), settings: null };
  const r = buildGrowthReport({ group: { _id: id(), name: "G" }, buildings: [silver], using: [thin], weeks: 8, now });
  const b = r.using[0];
  assert.equal(b.ownTeamShifts, 0);
  assert.equal(b.offers.medianMinutes, null);
  assert.equal(b.overtime, null);
  assert.deepEqual(b.points, []);
  assert.equal(r.projection, null);
  assert.ok(r.notes.some((n) => /hasn't sent call-outs/.test(n)));
  assert.ok(r.notes.some((n) => /under 4 full weeks/.test(n)));
});
