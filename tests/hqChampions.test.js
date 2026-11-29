const test = require("node:test");
const assert = require("node:assert/strict");
const { roleFromTitle, CHAMPIONS } = require("../utils/hq/roles");
const plan = require("../utils/hq/weekPlan");
const v24 = require("../utils/hq/playbookChampionsV24");

test("department heads get their own role", () => {
  for (const t of ["Dietary Manager", "Director of Dining Services", "Food Service Director", "Executive Chef", "Cook Supervisor"]) assert.equal(roleFromTitle(t), "dietary", t);
  for (const t of ["Housekeeping Supervisor", "Director of Environmental Services", "Laundry Lead"]) assert.equal(roleFromTitle(t), "housekeeping", t);
  assert.equal(roleFromTitle("Activities Director"), "dept_head");
  assert.equal(roleFromTitle("Director of Nursing"), "don");
  assert.equal(roleFromTitle("Staffing Coordinator"), "scheduler");
  assert.equal(roleFromTitle("Executive Director"), "executive_director");
  assert.equal(roleFromTitle("Regional Director of Dining"), "regional");
  assert.deepEqual([...CHAMPIONS].sort(), ["dept_head", "dietary", "don", "housekeeping", "scheduler"]);
  assert.match(require("../utils/hq/roles").LABELS.dietary, /\(department head\)$/);
});

test("calls to department heads: named ones first, then the front desk of other buildings", () => {
  const now = new Date("2026-11-30T15:00:00Z");
  const play = { channel: "calls", audience: ["scheduler"] };
  const facilities = [
    { _id: "f1", name: "Oak Manor", frontDeskPhone: "555-0100", tier: 1 },
    { _id: "f2", name: "Silver Pines", frontDeskPhone: "555-0200", tier: 1 },
    { _id: "f3", name: "Maple House", frontDeskPhone: "555-0300", tier: 2 },
  ];
  const contacts = [
    { _id: "c1", name: "Dana", title: "Dietary Manager", role: "dietary", facilityId: "f2", phone: "555-0201" },
    { _id: "c2", name: "Ann", title: "Director of Nursing", role: "don", facilityId: "f2", phone: "555-0202" },
    { _id: "c3", name: "Ed", title: "Executive Director", role: "executive_director", facilityId: "f3", phone: "555-0301" },
  ];
  const list = plan.peopleFor(play, { facilities, contacts, now });
  assert.deepEqual(list.map((t) => `${t.kind}:${t.refId}`), ["contact:c2", "facility:f1", "facility:f3"], "one department head per building, the ED isn't a champion, Silver Pines' front desk is skipped");
  assert.equal(list[0].phone, "555-0202");

  // The executive director call only reaches executive directors and administrators, and only once a department head is in.
  const plays = [{ _id: "fd", audience: ["scheduler"] }, { _id: "ed", audience: ["director"] }];
  const edPlay = { channel: "calls", audience: ["director"] };
  assert.deepEqual(plan.peopleFor(edPlay, { facilities, contacts, now, plays, acts: [] }).map((t) => t.refId), []);
  assert.deepEqual(plan.peopleFor(edPlay, { facilities, contacts, now, plays, acts: [{ playId: "fd", facilityId: "f3", outcome: "voicemail", at: now }] }).map((t) => t.refId), [], "a voicemail isn't a department head in");
  assert.deepEqual(plan.peopleFor(edPlay, { facilities, contacts, now, plays, acts: [{ playId: "fd", facilityId: "f3", outcome: "reached", at: now }] }).map((t) => t.refId), ["c3"]);
  assert.deepEqual(plan.peopleFor(edPlay, { facilities, contacts, now, plays, acts: [{ playId: "ed", facilityId: "f3", outcome: "reached", at: now }] }).map((t) => t.refId), [], "talking to the executive director isn't a department head in");
});

test("version 24 scripts: what This week looks for is there", () => {
  const labels = v24.FRONT_DESK.map((s) => s.label);
  assert.ok(labels.some((l) => /^\d+\. Department head: open/.test(l)));
  assert.ok(labels.some((l) => /voicemail/i.test(l)));
  assert.ok(v24.EXECUTIVE.some((s) => /department head sent you/i.test(s.label) && s.body.startsWith("[Use this when HQ shows")));
  assert.ok(v24.EXECUTIVE.some((s) => /ask for the department head/i.test(s.label)));
  assert.ok(v24.REFERRAL_PLAY.scripts.length >= 3);
  for (const b of Object.values(v24.BUYERS)) assert.ok(b.name && b.who);
});

test("one calls list: executive directors where a department head is in, then department heads, then front desks; follow-ups by person", () => {
  const now = new Date("2026-11-30T15:00:00Z");
  const calls = { _id: "fd", channel: "calls", audience: ["scheduler"], weeklyTarget: 10, countsFrom: "activities", active: true };
  const facilities = [
    { _id: "f1", name: "Oak Manor", frontDeskPhone: "555-0100", tier: 1 },
    { _id: "f2", name: "Silver Pines", frontDeskPhone: "555-0200", tier: 1 },
    { _id: "g1", name: "Sunrise", accountType: "group", frontDeskPhone: "555-0900", tier: 1 },
    { _id: "p1", name: "Sunrise · Facility 2", group: "Sunrise", placeholder: true, tier: 1 },
  ];
  const contacts = [
    { _id: "ed2", name: "Eve", role: "executive_director", facilityId: "f2", phone: "555-0299" },
    { _id: "don2", name: "Ann", role: "don", facilityId: "f2", phone: "555-0201" },
  ];
  const acts = [{ _id: "a1", playId: "fd", kind: "call", contactId: "don2", facilityId: "f2", outcome: "reached", at: new Date("2026-11-25T15:00:00Z") }];
  const list = plan.todosFor(calls, { facilities, contacts, acts, plays: [calls], now, lastTouch: new Map([["don2", new Date("2026-11-25T15:00:00Z")]]) });
  assert.deepEqual(list.map((t) => `${t.stage}:${t.refId}`), ["executive:ed2", "front_desk:f1", "front_desk:p1"], "the group record is never a front desk");
  assert.match(list[0].detail, /Department head: Talked Nov 25/);
  assert.equal(list[2].needsPhone, true);

  // A call-back with the DON comes back as a call to the DON, not the building.
  const cb = [{ _id: "a2", playId: "fd", kind: "call", contactId: "don2", facilityId: "f2", outcome: "callback", nextDate: new Date("2026-12-02T15:00:00Z"), at: new Date("2026-11-30T14:00:00Z") }];
  const ups = plan.followUpTodos(calls, { acts: cb, facilities, contacts, now, weekStart: new Date("2026-11-30T05:00:00Z"), weekEnd: new Date("2026-12-07T05:00:00Z") });
  assert.deepEqual(ups.map((t) => `${t.kind}:${t.refId}:${t.stage}:${t.reason}`), ["contact:don2:department_head:Call back"]);

  // A campaign that stopped taking new people still gets its follow-ups.
  assert.equal(plan.todosFor({ ...calls, startNew: false }, { facilities, contacts, acts, plays: [calls], now }).length, 0);
});

test("recaps: one email owed after each real conversation on a call, until it's sent", () => {
  const calls = { _id: "fd", channel: "calls", audience: ["scheduler"] };
  const recap = { _id: "rc", seedKey: "email-recaps", channel: "email", audience: ["scheduler", "director"], weeklyTarget: 5, countsFrom: "activities", startNew: false, followUps: [] };
  const facilities = [{ _id: "f1", name: "Maple House", city: "Marietta", state: "GA" }];
  const contacts = [
    { _id: "don", name: "Ann Lee", role: "don", email: "ann@maple.org", facilityId: "f1" },
    { _id: "ed", name: "Eve Stone", role: "executive_director", email: "", facilityId: "f1" },
    { _id: "vm", name: "Val", role: "dietary", email: "val@maple.org", facilityId: "f1" },
  ];
  const weekStart = new Date("2026-11-30T05:00:00Z");
  const weekEnd = new Date("2026-12-07T05:00:00Z");
  const now = new Date("2026-12-01T18:00:00Z");
  const acts = [
    { _id: "a1", playId: "fd", kind: "call", contactId: "don", facilityId: "f1", outcome: "reached", at: new Date("2026-11-30T15:00:00Z") },
    { _id: "a2", playId: "fd", kind: "call", contactId: "don", facilityId: "f1", outcome: "booked", at: new Date("2026-12-01T15:00:00Z") },
    { _id: "a3", playId: "fd", kind: "call", contactId: "ed", facilityId: "f1", outcome: "reached", at: new Date("2026-12-01T16:00:00Z") },
    { _id: "a4", playId: "fd", kind: "call", contactId: "vm", facilityId: "f1", outcome: "voicemail", at: new Date("2026-12-01T16:00:00Z") },
    { _id: "a5", playId: "fd", kind: "call", facilityId: "f1", outcome: "reached", at: new Date("2026-12-01T16:00:00Z") },
  ];
  const list = plan.followUpTodos(recap, { acts, facilities, contacts, plays: [calls, recap], now, weekStart, weekEnd });
  assert.deepEqual(list.map((t) => `${t.refId}:${t.stage}:${t.reason}`), ["don:department_head:Recap: Booked the setup Dec 1", "ed:executive:Recap: Talked Dec 1 (add their email)"], "the latest talk per person; a voicemail or a front-desk talk isn't a recap");
  assert.equal(list[0].email, "ann@maple.org");
  // Sent: gone.
  const sent = [...acts, { _id: "s1", playId: "rc", kind: "email", contactId: "don", at: new Date("2026-12-01T17:00:00Z") }];
  assert.deepEqual(plan.followUpTodos(recap, { acts: sent, facilities, contacts, plays: [calls, recap], now, weekStart, weekEnd }).map((t) => t.refId), ["ed"]);
  // Never reaches anyone new.
  assert.equal(plan.todosFor(recap, { acts, facilities, contacts, plays: [calls, recap], now }).length, 0);
});
