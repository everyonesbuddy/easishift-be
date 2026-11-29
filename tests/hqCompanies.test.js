const test = require("node:test");
const assert = require("node:assert/strict");
const { companyTodos, STARTERS } = require("../utils/hq/companies");
const plan = require("../utils/hq/weekPlan");

const now = new Date("2026-11-30T15:00:00Z"); // a Monday
const weekEnd = new Date("2026-12-07T05:00:00Z");

test("companies: next steps due this week, overdue first, and the ones with no next step", () => {
  const facilities = [
    { _id: "a", accountType: "company", name: "Thomas Cuisine", nextDate: new Date("2026-12-03T15:00:00Z"), nextStep: "Email the VP of operations" },
    { _id: "b", accountType: "company", name: "Healthcare Services Group", nextDate: new Date("2026-11-25T15:00:00Z"), nextStep: "Call back the district manager" },
    { _id: "c", accountType: "company", name: "Cura Hospitality" },
    { _id: "d", accountType: "company", name: "Restaura", nextDate: new Date("2026-12-20T15:00:00Z") },
    { _id: "e", accountType: "company", name: "Zest Culinary Services", stage: "Not interested" },
    { _id: "f", name: "Silver Comet", nextDate: new Date("2026-12-01T15:00:00Z") },
  ];
  const todos = companyTodos(facilities, { now, weekEnd });
  assert.deepEqual(todos.map((t) => `${t.refId}:${t.kind}`), ["b:late", "a:due", "c:plan"]);
  assert.equal(todos[0].detail, "Call back the district manager");
  assert.equal(new Set(STARTERS.map((s) => s.name)).size, STARTERS.length);
});

test("companies stay off the building call lists", () => {
  const play = { channel: "calls", audience: ["scheduler"] };
  const facilities = [
    { _id: "f1", name: "Oak Manor", frontDeskPhone: "555-0100" },
    { _id: "f2", name: "Healthcare Services Group", accountType: "company", frontDeskPhone: "555-0101" },
  ];
  const names = plan.peopleFor(play, { facilities, now }).map((t) => t.title || t.name);
  assert.equal(names.length, 1);
  assert.ok(!JSON.stringify(plan.peopleFor(play, { facilities, now })).includes("Healthcare Services Group"));
});
