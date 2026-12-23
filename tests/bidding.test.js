const test = require("node:test");
const assert = require("node:assert/strict");

const b = require("../utils/bidding");

const people = [
  { _id: "a", name: "Alvarez", seniorityDate: "2004-03-04", rankLevel: 3, badgeNumber: "1204" },
  { _id: "k", name: "Okafor", seniorityDate: "2006-06-18", rankLevel: 2, badgeNumber: "2210" },
  { _id: "t", name: "Brooks", seniorityDate: "2014-02-02", rankLevel: 1, badgeNumber: "3301" },
  { _id: "p", name: "Patel", seniorityDate: "2014-02-02", rankLevel: 1, badgeNumber: "3290" },
  { _id: "n", name: "New Hire", seniorityDate: null, rankLevel: null, badgeNumber: null },
];

const shiftBid = (extra = {}) => ({
  kind: "shift",
  status: "draft",
  rule: { order: ["seniority", "badge"] },
  turnMinutes: 240,
  picksPerPerson: 1,
  slots: [
    { _id: "w1", name: "Watch I", capacity: 2 },
    { _id: "w3", name: "Watch III", capacity: 1 },
  ],
  participants: [],
  history: [],
  ...extra,
});

test("orders by seniority, then badge; missing data picks last", () => {
  const order = b.orderPeople(people, { order: ["seniority", "badge"] }).map((p) => p._id);
  assert.deepEqual(order, ["a", "k", "p", "t", "n"], "Patel's lower badge breaks the tie");
});

test("rank first, then seniority", () => {
  const order = b.orderPeople(people, { order: ["rank", "seniority"] }).map((p) => p._id);
  assert.equal(order[0], "a");
  assert.equal(order.at(-1), "n");
});

test("normalizeRule drops unknown keys and repeats", () => {
  assert.deepEqual(b.normalizeRule({ order: ["badge", "badge", "shoe size"] }), { order: ["badge"], manual: false });
  assert.deepEqual(b.normalizeRule({}).order, ["seniority", "badge"]);
});

test("opening a bid hands the first turn to the most senior person", () => {
  const bid = shiftBid();
  const events = b.openBid(bid, people, { now: new Date("2027-01-12T15:00:00Z") });
  assert.equal(bid.status, "open");
  assert.equal(b.current(bid).staffId, "a");
  assert.deepEqual(events, [{ type: "turn", staffId: "a" }]);
});

test("a pick fills the slot and passes the turn; full slots can't be picked", () => {
  const bid = shiftBid();
  b.openBid(bid, people);
  b.pick(bid, { staffId: "a", slotId: "w3" });
  assert.equal(b.current(bid).staffId, "k");
  assert.equal(b.remainingBySlot(bid).w3, 0);
  assert.throws(() => b.pick(bid, { staffId: "k", slotId: "w3" }), /full/);
  assert.throws(() => b.pick(bid, { staffId: "p", slotId: "w1" }), /isn't your turn/);
});

test("time running out skips the person; a supervisor can pick for them later", () => {
  const bid = shiftBid();
  const start = new Date("2027-01-12T15:00:00Z");
  b.openBid(bid, people, { now: start });
  assert.deepEqual(b.expireTurn(bid, new Date(start.getTime() + 60 * 60 * 1000)), [], "still within 4 hours");
  const events = b.expireTurn(bid, new Date(start.getTime() + 5 * 60 * 60 * 1000));
  assert.equal(events[0].type, "skipped");
  assert.equal(b.current(bid).staffId, "k");
  b.pick(bid, { staffId: "a", slotId: "w1", byUserId: "sup" });
  assert.equal(b.current(bid).staffId, "k", "picking for a skipped person doesn't take the current turn");
  assert.equal(bid.participants.find((p) => p.staffId === "a").picks[0].byUserId, "sup");
});

test("the bid closes once every slot is full", () => {
  const bid = shiftBid();
  b.openBid(bid, people);
  b.pick(bid, { staffId: "a", slotId: "w1" });
  b.pick(bid, { staffId: "k", slotId: "w1" });
  const events = b.pick(bid, { staffId: "p", slotId: "w3" });
  assert.equal(bid.status, "closed");
  assert.equal(events.at(-1).type, "closed");
  assert.deepEqual(b.results(bid).slice(0, 3), [
    { staffId: "a", slotIds: ["w1"] },
    { staffId: "k", slotIds: ["w1"] },
    { staffId: "p", slotIds: ["w3"] },
  ]);
});

test("vacation bids go round by round, one pick per turn", () => {
  const bid = shiftBid({
    kind: "vacation",
    picksPerPerson: 2,
    slots: [
      { _id: "jul6", name: "Week of Jul 6", capacity: 1, startDate: "2027-07-06", endDate: "2027-07-12" },
      { _id: "jul13", name: "Week of Jul 13", capacity: 2 },
      { _id: "aug3", name: "Week of Aug 3", capacity: 2 },
    ],
  });
  b.openBid(bid, people.slice(0, 2));
  b.pick(bid, { staffId: "a", slotId: "jul6" });
  b.pick(bid, { staffId: "k", slotId: "jul13" });
  assert.equal(bid.round, 2);
  assert.equal(b.current(bid).staffId, "a", "round 2 starts again from the top");
  assert.throws(() => b.pick(bid, { staffId: "a", slotId: "jul6" }), /Already picked|full/);
  b.pick(bid, { staffId: "a", slotId: "jul13" });
  b.pick(bid, { staffId: "k", slotId: "aug3" });
  assert.equal(bid.status, "closed");
  assert.equal(bid.participants.every((p) => p.status === "done"), true);
});

test("passing keeps the turn moving; a closing time closes the bid", () => {
  const bid = shiftBid({ closesAt: "2027-01-30T01:00:00Z" });
  b.openBid(bid, people);
  b.pass(bid, { staffId: "a" });
  assert.equal(b.current(bid).staffId, "k");
  assert.deepEqual(b.closeIfDue(bid, new Date("2027-01-20T00:00:00Z")), []);
  b.closeIfDue(bid, new Date("2027-01-30T02:00:00Z"));
  assert.equal(bid.status, "closed");
  assert.equal(b.current(bid), null);
});

test("manual order is kept as saved", () => {
  const bid = shiftBid({
    rule: { order: ["seniority"], manual: true },
    participants: [
      { staffId: "t", position: 1 },
      { staffId: "a", position: 2 },
    ],
  });
  b.openBid(bid, people);
  assert.equal(b.current(bid).staffId, "t");
});

test("roster: each person goes on their watch's days for the whole period", () => {
  const { planRoster, rosterProblem } = require("../utils/bidRoster");
  const bid = {
    kind: "shift",
    rosterStart: "2027-02-07", // Sunday
    rosterEnd: "2027-02-20", // two weeks
    slots: [
      { _id: "w1", name: "Watch I", capacity: 2, shiftType: "day", shiftTag: "watch_1", daysOfWeek: [1, 2, 3, 4] },
      { _id: "beach", name: "Beach team", capacity: 1, shiftType: "day", shiftTag: "watch_1", daysOfWeek: [5, 6, 0], role: "officer" },
      { _id: "x", name: "No pattern", capacity: 1 },
    ],
    participants: [
      { staffId: "sgt", picks: [{ slotId: "w1" }] },
      { staffId: "off", picks: [{ slotId: "beach" }] },
      { staffId: "none", picks: [{ slotId: "x" }] },
    ],
  };
  assert.equal(rosterProblem(bid), null);
  const people = new Map([["sgt", { roles: ["sergeant"] }], ["off", { roles: ["officer"] }], ["none", { roles: ["officer"] }]]);
  const plan = planRoster(bid, people);
  const sgt = plan.filter((x) => x.staffId === "sgt");
  assert.equal(sgt.length, 8, "Mon-Thu for two weeks");
  assert.equal(sgt[0].dateKey, "2027-02-08");
  assert.equal(sgt[0].role, "sergeant", "blank slot role = their own role");
  assert.equal(plan.filter((x) => x.staffId === "off").length, 6, "Fri-Sun for two weeks");
  assert.equal(plan.filter((x) => x.staffId === "none").length, 0, "a slot with no watch puts nothing on the roster");
  assert.match(rosterProblem({ ...bid, rosterEnd: "2027-01-01" }), /ends before/);
  assert.match(rosterProblem({ ...bid, slots: [{ _id: "x" }] }), /watch and days/);
  assert.match(rosterProblem({ ...bid, rosterStart: null }), /roster period/);
});

test("special assignment: checks the input and lists its working days", () => {
  const { assignmentProblem, assignmentLines } = require("../utils/specialAssignments");
  const a = { staffId: "off", name: "Beach detail", startDate: "2027-07-04", endDate: "2027-07-10", shiftType: "day", shiftTag: "watch_1", daysOfWeek: [1, 2, 3, 4, 5] };
  assert.equal(assignmentProblem(a), null);
  const lines = assignmentLines(a, "officer");
  assert.equal(lines.length, 5, "Mon-Fri of that week");
  assert.equal(lines[0].dateKey, "2027-07-05");
  assert.match(assignmentProblem({ ...a, daysOfWeek: [] }), /days/);
  assert.match(assignmentProblem({ ...a, endDate: "2027-07-01" }), /before/);
  assert.match(assignmentProblem({ ...a, name: " " }), /name/);
});

// ---------- Schedule mode and time off ----------
const { scheduleModeOf, SCHEDULE_MODES } = require("../config/industries");
const { overlapsAny } = require("../utils/bidRoster");

test("schedule mode: one way to build the schedule, from bidding.enabled", () => {
  assert.deepEqual(SCHEDULE_MODES, ["weekly", "bid"]);
  assert.equal(scheduleModeOf(null), "weekly");
  assert.equal(scheduleModeOf({}), "weekly");
  assert.equal(scheduleModeOf({ bidding: { enabled: false } }), "weekly");
  assert.equal(scheduleModeOf({ bidding: { enabled: true } }), "bid");
});

test("roster skips a shift that overlaps approved time off", () => {
  const leave = [{ startTime: "2027-03-10T07:00:00Z", endTime: "2027-03-17T07:00:00Z" }];
  // Inside the vacation.
  assert.equal(overlapsAny(leave, "2027-03-12T14:00:00Z", "2027-03-13T00:00:00Z"), true);
  // Overnight shift that starts before and runs into it.
  assert.equal(overlapsAny(leave, "2027-03-10T04:00:00Z", "2027-03-10T14:00:00Z"), true);
  // Ends exactly when the vacation starts: no overlap.
  assert.equal(overlapsAny(leave, "2027-03-09T21:00:00Z", "2027-03-10T07:00:00Z"), false);
  // After it.
  assert.equal(overlapsAny(leave, "2027-03-17T07:00:00Z", "2027-03-17T17:00:00Z"), false);
  assert.equal(overlapsAny(undefined, "2027-03-12T14:00:00Z", "2027-03-13T00:00:00Z"), false);
});
