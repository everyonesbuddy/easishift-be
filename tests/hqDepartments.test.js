const test = require("node:test");
const assert = require("node:assert/strict");
const { departmentOf, departmentOfPerson, buildDepartments } = require("../utils/hq/departments");

test("roles map to departments; unknown roles keep their own name", () => {
  const cases = {
    Server: "Dining and culinary",
    COOK: "Dining and culinary",
    CHEF: "Dining and culinary",
    "Med Tech": "Care and nursing",
    "Medication Aide": "Care and nursing",
    "Care Partner": "Care and nursing",
    "Resident Aide": "Care and nursing",
    cna: "Care and nursing",
    Concierge: "Resident experience and front desk",
    "Resident Experience Assistant": "Resident experience and front desk",
    Housekeeper: "Housekeeping and laundry",
    Driver: "Maintenance and transport",
    "Maintenance Assistant": "Maintenance and transport",
    "Security Officer": "Security",
    Scheduler: "Management and admin",
    "Patrol": "Patrol",
    "warehouse_picker": "Warehouse Picker",
  };
  for (const [role, dept] of Object.entries(cases)) assert.equal(departmentOf(role), dept, role);
  assert.equal(departmentOfPerson(["CHEF", "COOK"]), "Dining and culinary");
  assert.equal(departmentOfPerson(["Night Lead", "Care Partner"]), "Care and nursing"); // a known department wins
  assert.equal(departmentOfPerson([]), "No role set");
});

test("a building like Silver Comet: dining and resident experience on it, care loaded but not scheduled", () => {
  const now = new Date("2027-01-10T12:00:00Z");
  const ago = (d) => new Date(now.getTime() - d * 86400000);
  const staff = [];
  const add = (n, roles, { phone = true, seen = null } = {}) => {
    for (let i = 0; i < n; i++) staff.push({ _id: `${roles[0]}-${i}`, roles, phoneE164: phone ? "+15555550100" : null, lastSeenAt: seen });
  };
  add(20, ["Server"], { seen: ago(2) });
  add(8, ["CHEF", "COOK"], { seen: ago(20) });
  add(6, ["Concierge"]);
  add(30, ["Resident Aide", "Care Partner"], { phone: false });
  add(10, ["Med Tech"], { phone: false });
  add(5, ["Housekeeper"]);
  const shifts = [];
  for (let i = 0; i < 160; i++) shifts.push({ staffId: `Server-${i % 20}`, role: "Server", startTime: ago(1 + (i % 50)), endTime: new Date(ago(1 + (i % 50)).getTime() + 6 * 3600000), status: "completed" });
  for (let i = 0; i < 60; i++) shifts.push({ staffId: `CHEF-${i % 8}`, role: "COOK", startTime: ago(2 + (i % 50)), endTime: new Date(ago(2 + (i % 50)).getTime() + 8 * 3600000), status: i % 20 === 0 ? "call_out" : "completed" });
  for (let i = 0; i < 30; i++) shifts.push({ staffId: `Concierge-${i % 6}`, role: "Concierge", startTime: ago(3 + i), endTime: new Date(ago(3 + i).getTime() + 8 * 3600000), status: "completed" });
  const d = buildDepartments({ staff, schedules: shifts, linkSeen: new Map([["Concierge-0", ago(1)]]), period: 8, now });
  const by = Object.fromEntries(d.map((x) => [x.name, x]));
  assert.deepEqual(
    d.map((x) => [x.name, x.onWiserShifts]),
    [
      ["Dining and culinary", true],
      ["Resident experience and front desk", true],
      ["Care and nursing", false],
      ["Housekeeping and laundry", false],
    ],
  );
  assert.equal(by["Dining and culinary"].people, 28);
  assert.equal(by["Dining and culinary"].seenThisWeek, 20);
  assert.equal(by["Dining and culinary"].callOuts, 3);
  assert.equal(by["Dining and culinary"].hoursPerWeek, Math.round((160 * 6 + 57 * 8) / 8));
  assert.equal(by["Resident experience and front desk"].seenThisWeek, 1);
  assert.equal(by["Resident experience and front desk"].neverOpened, 5);
  assert.equal(by["Care and nursing"].people, 40);
  assert.equal(by["Care and nursing"].cantText, 40);
  assert.equal(by["Care and nursing"].shifts, 0);
});
