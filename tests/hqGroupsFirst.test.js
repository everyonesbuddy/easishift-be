const test = require("node:test");
const assert = require("node:assert/strict");
const { peopleFor, groupSizes, groupFit } = require("../utils/hq/weekPlan");
const v34 = require("../utils/hq/playbookGroupsFirstV34");

const facilities = [
  { _id: "g1", name: "Riverstone Senior Living", group: "Riverstone Senior Living", accountType: "group", buildingsInGroup: 6 },
  { _id: "b1", name: "Riverstone Oak Hill", group: "Riverstone Senior Living", frontDeskPhone: "555-0101" },
  { _id: "g2", name: "Mega Care", group: "Mega Care", accountType: "group", buildingsInGroup: 120 },
  { _id: "b2", name: "Mega Care North", group: "Mega Care", frontDeskPhone: "555-0102" },
  { _id: "b3", name: "Sunny Acres", group: "Sunny Acres", frontDeskPhone: "555-0103", tier: 1 },
  { _id: "g4", name: "Two Oaks", group: "Two Oaks", accountType: "group", buildingsInGroup: 2 },
];

test("group size: 3 to 20 first, then 2, then chains, then independents", () => {
  const size = groupSizes(facilities);
  assert.equal(size(facilities[1]), 6);
  assert.equal(size(facilities[3]), 120);
  assert.equal(size(facilities[4]), 1);
  assert.deepEqual([6, 2, 120, 1].map(groupFit), [0, 1, 2, 4]);
});

test("the group leader list reaches leaders on group records, right-size groups first", () => {
  const contacts = [
    { _id: "c1", name: "Ann COO", role: "regional", facilityId: "g2", phone: "555-1" },
    { _id: "c2", name: "Bo VP", role: "regional", facilityId: "g1", phone: "555-2" },
    { _id: "c3", name: "Cy Owner", role: "owner", facilityId: "b3", phone: "555-3" },
    { _id: "c4", name: "Di Admin", role: "administrator", facilityId: "b1", phone: "555-4" },
  ];
  const out = peopleFor({ ...v34.GROUP_PLAY, active: true }, { facilities, contacts });
  assert.deepEqual(out.map((t) => t.refId), ["c2", "c1", "c3"], "6-building group, then the chain, then an independent; administrators aren't group leaders");
});

test("building calls work buildings in right-size groups first", () => {
  const out = peopleFor({ channel: "calls", audience: ["scheduler"], active: true, weeklyTarget: 24 }, { facilities, contacts: [] });
  assert.deepEqual(out.map((t) => t.title), ["Riverstone Oak Hill", "Mega Care North", "Sunny Acres"]);
});
