const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const focus = require("../utils/hq/playbookFocus");
const plan = require("../utils/hq/weekPlan");
const { matchSnapshots } = require("../utils/hq/snapshots");

const id = () => new mongoose.Types.ObjectId();
const DAY = 86400000;

test("focused playbook: three motions; calls, warm emails, LinkedIn, Klaviyo, three Google Ads campaigns, customers", () => {
  const keys = [...focus.PLAYS].sort((a, b) => a.order - b.order).map((p) => p.seedKey);
  assert.deepEqual(keys, ["calls-group-leaders", "calls-front-desk", "email-recaps", "linkedin-rotation", "newsletter", "ads-brand", "ads-retargeting", "ads-new-customers", "customer-checkins", "calls-champion-referrals"]);
  // Every play belongs to a motion, and the motions read in order: outbound, inbound, customers.
  const rank = { outbound: 0, inbound: 1, customers: 2 };
  const sorted = [...focus.PLAYS].sort((a, b) => a.order - b.order);
  for (let i = 1; i < sorted.length; i++) assert.ok(rank[sorted[i].motion] >= rank[sorted[i - 1].motion], sorted[i].seedKey);
  assert.deepEqual(focus.MOTIONS.map((m) => m.key), ["outbound", "inbound", "customers"]);
  assert.equal(focus.FUNNEL[0], "Reached");
  // Every play also sits in one of each: free/paid, cold/warm, new/existing.
  for (const p of focus.PLAYS) {
    assert.ok(["free", "paid"].includes(p.cost), p.seedKey);
    assert.ok(["cold", "warm"].includes(p.warmth), p.seedKey);
    assert.ok(["new", "existing"].includes(p.reaches), p.seedKey);
  }
  const paidCold = focus.PLAYS.filter((p) => p.cost === "paid" && p.warmth === "cold").map((p) => p.seedKey);
  assert.deepEqual(paidCold, ["ads-new-customers"]); // the only cold paid play, and it starts off
  assert.deepEqual(focus.LENSES.map((l) => l.key), ["cost", "warmth", "reaches"]);
  assert.equal(focus.FUNNEL.at(-1), "Paying");
  const byKey = Object.fromEntries(focus.PLAYS.map((p) => [p.seedKey, p]));
  // Running now: brand and retargeting. Ready, not running: new customers.
  assert.notEqual(byKey["ads-brand"].active, false);
  assert.notEqual(byKey["ads-retargeting"].active, false);
  assert.equal(byKey["ads-new-customers"].active, false);
  assert.match(byKey["ads-new-customers"].when, /Turn on when/);
  assert.deepEqual(byKey["email-recaps"].followUps, [3, 7, 14]);
  assert.equal(byKey["linkedin-rotation"].scripts.length, 4);
  // Every play ends at the snapshot, and nothing public names an industry in the line.
  assert.equal(focus.MESSAGE.line, "Cut agency and overtime spend. Happier staff.");
  for (const p of focus.PLAYS) assert.ok(p.title && p.goal && p.steps.length, p.seedKey);
  assert.ok(focus.KEEP.has("calls-front-desk") && !focus.KEEP.has("facebook-page"));
});

test("LinkedIn rotates the four ways week by week; Ads checks are named for the play", () => {
  const monday = new Date("2027-01-04T05:00:00Z");
  const seen = [0, 1, 2, 3].map((i) => focus.wayFor(new Date(monday.getTime() + i * 7 * DAY)).key);
  assert.deepEqual([...seen].sort(), ["clip", "number", "offer", "proof"]);
  assert.equal(focus.wayFor(monday).key, focus.wayFor(new Date(monday.getTime() + 28 * DAY)).key);
  const li = focus.PLAYS.find((p) => p.seedKey === "linkedin-rotation");
  assert.match(focus.checkTitle(li, monday), /^Post on LinkedIn: .+ \(week \d of 4\)$/);
  const ads = focus.PLAYS.find((p) => p.seedKey === "ads-brand");
  assert.equal(focus.checkTitle(ads, monday), "Check Google Ads · brand: spend, clicks, conversions");
  // Klaviyo: the monthly email in the first week of a month, a check the other weeks.
  const kl = focus.PLAYS.find((p) => p.seedKey === "newsletter");
  assert.match(focus.checkTitle(kl, new Date("2027-01-04T12:00:00Z")), /^Send this month's Klaviyo email: /);
  assert.equal(focus.checkTitle(kl, new Date("2027-01-11T12:00:00Z")), "Check Klaviyo: new leads, flow emails, replies");
});

test("weekly checks: one to-do a week for a running check play, none when it's off", () => {
  const play = { _id: id(), ...focus.PLAYS.find((p) => p.seedKey === "ads-retargeting"), active: true };
  assert.equal(plan.listKind(play), "check");
  const todos = plan.todosFor(play, { weekStart: new Date("2027-01-04T05:00:00Z") });
  assert.equal(todos.length, 1);
  assert.equal(todos[0].kind, "check");
  assert.equal(todos[0].refId, String(play._id));
  assert.equal(todos[0].day, 4); // Friday
  assert.deepEqual(plan.todosFor(play, { have: todos }), []);
  assert.equal(plan.listKind({ ...play, active: false }), null);
  assert.equal(plan.listKind({ ...play, archived: true }), null);
  assert.deepEqual(plan.moreFor(play, {}), []);
});

test("snapshot email: email 1 after a talk, then day 3, 7 and 14, stopped by a reply", () => {
  const calls = { _id: id(), channel: "calls", active: true, weeklyTarget: 10, countsFrom: "activities", audience: ["scheduler"] };
  const recap = { _id: id(), seedKey: "email-recaps", channel: "email", active: true, weeklyTarget: null, countsFrom: "activities", audience: ["scheduler"], followUps: [3, 7, 14] };
  assert.equal(plan.listKind(recap), "people");
  assert.deepEqual(plan.todosFor(recap, {}), []); // no cold list, only what's owed
  assert.deepEqual(plan.moreFor(recap, {}), []);
  const fid = id();
  const cid = id();
  const contacts = [{ _id: cid, name: "Ann Lee", email: "ann@oak.example", facilityId: fid, role: "don" }];
  const facilities = [{ _id: fid, name: "Oak Manor" }];
  const weekStart = new Date("2027-01-04T05:00:00Z");
  const weekEnd = new Date(weekStart.getTime() + 7 * DAY);
  const talked = { _id: id(), playId: calls._id, kind: "call", outcome: "reached", contactId: cid, facilityId: fid, at: new Date(weekStart.getTime() + 1 * DAY) };
  const ctx = { facilities, contacts, plays: [calls, recap], weekStart, weekEnd, now: new Date(weekStart.getTime() + 2 * DAY) };
  const first = plan.followUpTodos(recap, { ...ctx, acts: [talked] });
  assert.equal(first.length, 1);
  assert.match(first[0].reason, /^Recap: Talked/);
  // Email 1 sent on Tuesday: email 2 is due day 3 (Friday).
  const sent = { playId: recap._id, kind: "email", contactId: cid, step: 1, at: new Date(weekStart.getTime() + 1 * DAY + 3600000) };
  const next = plan.followUpTodos(recap, { ...ctx, acts: [talked, sent] });
  assert.equal(next.length, 1);
  assert.equal(next[0].step, 2);
  assert.equal(next[0].reason, "Email 2 · day 3");
  // A reply ends it.
  const replied = { playId: recap._id, kind: "email", contactId: cid, outcome: "replied", at: new Date(weekStart.getTime() + 2 * DAY) };
  assert.equal(plan.followUpTodos(recap, { ...ctx, acts: [talked, sent, replied], now: new Date(weekStart.getTime() + 3 * DAY) }).filter((t) => t.step).length, 0);
});

test("opened snapshots are matched by email, then domain, then company name", () => {
  const oak = { _id: id(), name: "Oak Manor", group: "Oak Ridge Group", website: "https://www.oakridge.example", frontDeskPhone: "555-0100" };
  const elm = { _id: id(), name: "Elm House" };
  const ann = { _id: id(), name: "Ann Lee", title: "DON", email: "ann@elm.example", phone: "555-0199", facilityId: elm._id };
  const out = matchSnapshots(
    [
      { code: "aaaa1111", email: "ann@elm.example", views: 2, inputs: { people: 60 } },
      { code: "bbbb2222", email: "bob@oakridge.example", views: 1 },
      { code: "cccc3333", company: "Oak Ridge Group, LLC", views: 4 },
      { code: "dddd4444", email: "someone@gmail.com", company: "Nobody We Know", views: 1 },
      { code: "eeee5555", email: "new@lead.example", views: 0 },
    ],
    { facilities: [oak, elm], contacts: [ann] },
  );
  assert.equal(out[0].facilityName, "Elm House");
  assert.equal(out[0].contactName, "Ann Lee, DON");
  assert.equal(out[0].phone, "555-0199");
  assert.equal(out[0].link, "https://wisershifts.com/savings/aaaa1111");
  assert.equal(out[1].facilityName, "Oak Manor");
  assert.equal(out[2].facilityName, "Oak Manor");
  assert.equal(out[2].opens, 4);
  assert.equal(out[3].facilityId, null);
  assert.equal(out[0].kind, "opened");
  assert.equal(out[4].kind, "lead"); // saved with an email on the calculator, not opened yet
});

test("applying the playbook: kept plays updated in place, the ready Ads play left off, the rest archived", async (t) => {
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const HqSync = require("../models/hqSyncModel");
  const calls = [];
  const stub = (obj, k, fn) => t.mock.method(obj, k, fn);
  stub(HqPlaybookPlay, "updateOne", async (f, u, o) => calls.push(["one", f, u, o]));
  stub(HqPlaybookPlay, "updateMany", async (f, u) => calls.push(["many", f, u]));
  stub(HqSync, "findOne", () => ({ lean: async () => ({ data: { founders: ["Joe", "Mannie"] } }) }));
  stub(HqSync, "updateOne", async (f, u) => calls.push(["meta", f, u]));
  await require("../controllers/hqPlaybookController")._applyFocus();
  const upserts = calls.filter(([k, , , o]) => k === "one" && o?.upsert);
  assert.equal(upserts.length, focus.PLAYS.length);
  const ready = upserts.find(([, f]) => f.seedKey === "ads-new-customers");
  assert.equal(ready[2].$setOnInsert.active, false);
  assert.equal(ready[2].$set.active, undefined); // never switched on by an update
  assert.ok(!calls.some(([k, f, u]) => k === "one" && f.seedKey === "ads-new-customers" && u.$set?.active === true));
  assert.ok(calls.some(([k, f, u]) => k === "one" && f.seedKey === "calls-front-desk" && u.$set?.active === true));
  const archive = calls.find(([k]) => k === "many");
  assert.deepEqual(archive[2], { $set: { active: false, archived: true } });
  assert.deepEqual(archive[1].$or[0].seedKey.$nin.sort(), [...focus.KEEP].sort());
  const meta = calls.find(([k]) => k === "meta")[2].$set;
  assert.equal(meta["data.message"].line, focus.LINE);
  assert.deepEqual(meta["data.founders"], ["Joe", "Mannie"]); // edited names stay
});
