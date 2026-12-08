const test = require("node:test");
const assert = require("node:assert/strict");

const { rolesInBuilding, buildingRoleFor, buildingsFor, groupPrice, volumeDiscount, canManageGroup } = require("../config/groups");
const { getEffectivePermissions } = require("../config/authorization");
const { summarizeBuilding, rollUp } = require("../utils/groupOverview");
const { buildingPlanFields, billingFromSubscription, ownSubscriptions } = require("../utils/groupBilling");
const { buildGroupEmail } = require("../utils/groupReport");

const G = "g1";
const A = { _id: "a", groupId: G, name: "Oak Hill" };
const B = { _id: "b", groupId: G, name: "Willow Creek" };
const OTHER = { _id: "x", groupId: "g2", name: "Elsewhere" };

test("a group role becomes a normal role in each building it covers", () => {
  const coo = { groupId: G, role: "group_owner", tenantIds: [] };
  assert.equal(buildingRoleFor(coo, A), "administrator");
  assert.equal(buildingRoleFor(coo, OTHER), null, "not another group's building");

  const regional = { groupId: G, role: "regional", tenantIds: ["a"] };
  assert.equal(buildingRoleFor(regional, A), "regional");
  assert.equal(buildingRoleFor(regional, B), null, "only the buildings they cover");
  assert.deepEqual(buildingsFor(regional, [A, B, OTHER]).map((b) => b._id), ["a"]);

  const viewer = { groupId: G, role: "group_viewer", tenantIds: [] };
  assert.deepEqual(buildingsFor(viewer, [A, B, OTHER]).map((b) => b._id), ["a", "b"], "empty list = every building");
  assert.equal(canManageGroup(viewer), false);
  assert.equal(canManageGroup(coo), true);
});

test("roles in a building: own roles at home, group role everywhere it reaches", () => {
  const regional = { groupId: G, role: "regional", tenantIds: [] };
  // A scheduler at Oak Hill who is also a regional: both at home, regional elsewhere.
  assert.deepEqual(rolesInBuilding({ userRoles: ["scheduler"], userTenantId: "a", member: regional, tenant: A }), ["scheduler", "regional"]);
  assert.deepEqual(rolesInBuilding({ userRoles: ["scheduler"], userTenantId: "a", member: regional, tenant: B }), ["regional"]);
  // No group role: home only, as before.
  assert.deepEqual(rolesInBuilding({ userRoles: ["owner"], userTenantId: "a", tenant: A }), ["owner"]);
  assert.equal(rolesInBuilding({ userRoles: ["owner"], userTenantId: "a", tenant: B }), null);
  // A group-only account (a COO added under Group people) has nothing of its own.
  const viewer = { groupId: G, role: "group_viewer", tenantIds: ["b"] };
  assert.deepEqual(rolesInBuilding({ userRoles: ["viewer"], userTenantId: "a", groupOnly: true, member: viewer, tenant: B }), ["viewer"]);
  assert.equal(rolesInBuilding({ userRoles: ["viewer"], userTenantId: "a", groupOnly: true, member: viewer, tenant: A }), null, "not their home either, unless covered");
});

test("regionals run schedules and labor but not billing or settings", () => {
  const perms = getEffectivePermissions({ roles: ["regional"] });
  for (const p of ["schedule.manage", "staff.manage", "labor.costs", "labor.manage"]) assert.ok(perms.includes(p), p);
  for (const p of ["billing.manage", "tenant.settings", "tenant.delete", "roles.manage"]) assert.ok(!perms.includes(p), p);
});

test("group price: per building, less a volume discount", () => {
  assert.equal(volumeDiscount(2), 0);
  assert.equal(volumeDiscount(3), 0.05);
  assert.equal(volumeDiscount(6), 0.1);
  assert.equal(volumeDiscount(12), 0.15);
  const six = groupPrice({ plan: "growth", interval: "month", buildings: 6 });
  assert.equal(six.each, 72000); // $800 less 10%
  assert.equal(six.total, 432000);
  assert.equal(groupPrice({ plan: "starter", interval: "month", buildings: 1 }).total, 50000, "one building pays list");
  assert.equal(groupPrice({ plan: "enterprise", buildings: 3 }), null);
});

test("billing: the group's plan is copied to its buildings, and taken off when it ends", () => {
  assert.deepEqual(buildingPlanFields({ plan: "growth", interval: "month", status: "active" }), {
    plan: "growth", billingInterval: "month", subscriptionStatus: "active", billedByGroup: true,
  });
  assert.equal(buildingPlanFields({ plan: "growth", status: "canceled" }).plan, "free");
  assert.equal(buildingPlanFields(null).billedByGroup, false);

  const sub = { id: "sub_1", status: "active", metadata: { groupId: G, plan: "premium", interval: "year" }, items: { data: [{ quantity: 4, price: { id: "price_1" } }] } };
  assert.deepEqual(billingFromSubscription(sub), { plan: "premium", interval: "year", status: "active", stripeSubscriptionId: "sub_1", stripePriceId: "price_1", quantity: 4 });
  assert.equal(billingFromSubscription({ ...sub, status: "canceled" }).stripeSubscriptionId, null);

  const paying = [
    { name: "Oak Hill", billedByGroup: false, stripeSubscriptionId: "sub_own", subscriptionStatus: "active" },
    { name: "Willow Creek", billedByGroup: true, stripeSubscriptionId: null, subscriptionStatus: "active" },
    { name: "Cedar Ridge", billedByGroup: false, stripeSubscriptionId: null, subscriptionStatus: "inactive" },
  ];
  assert.deepEqual(ownSubscriptions(paying).map((b) => b.name), ["Oak Hill"], "already paying on its own");
});

const labor = (over = {}) => ({
  hours: { scheduled: 1000 },
  budget: { scheduledPPD: 3.2, targetPPD: 3.6, residentDays: 300 },
  costs: { scheduled: 30000, overtimePremium: 400 },
  overtime: { totalOvertimeHours: 14, people: [{ name: "Maria", role: "cna", projectedHours: 52 }, { name: "Joe", role: "cna", projectedHours: 46 }] },
  credentials: { expired: [], expiringSoon: [{}, {}] },
  ...over,
});

test("a building's row flags what needs a leader's attention", () => {
  const row = summarizeBuilding({
    building: { _id: "a", name: "Oak Hill", setupCompletedAt: new Date() },
    labor: labor(),
    today: { required: 20, filled: 18, open: 2, callOuts: 3 },
    openNext48: 4,
    nextWeek: "draft",
  });
  assert.equal(row.status, "needs_help");
  assert.deepEqual(row.issues.map((i) => i.kind), ["short_today", "under_budget", "overtime", "open_soon", "next_week", "credentials"]);
  assert.match(row.issues[2].detail, /mostly Maria, Joe/);

  const calm = summarizeBuilding({
    building: { _id: "b", name: "Willow Creek", setupCompletedAt: new Date() },
    labor: labor({ budget: { scheduledPPD: 3.0, targetPPD: 3.0, residentDays: 200 }, overtime: { totalOvertimeHours: 2, people: [] }, credentials: { expired: [], expiringSoon: [] } }),
    today: { required: 12, filled: 12, open: 0, callOuts: 0 },
    nextWeek: "published",
  });
  assert.equal(calm.status, "ok");
  assert.deepEqual(calm.issues, []);

  const empty = summarizeBuilding({ building: { _id: "c", name: "New Place" }, labor: null, today: null });
  assert.equal(empty.setupDone, false);
  assert.deepEqual(empty.issues.map((i) => i.kind), ["setup"], "a building still being set up isn't nagged about next week");
});

test("group totals add up, staffing weighted by resident days, worst first", () => {
  const rows = [
    summarizeBuilding({ building: { _id: "b", name: "Willow Creek", setupCompletedAt: 1 }, labor: labor({ hours: { scheduled: 600 }, budget: { scheduledPPD: 3, targetPPD: 3, residentDays: 200 }, overtime: { totalOvertimeHours: 0, people: [] }, credentials: { expired: [], expiringSoon: [] } }), today: { required: 10, filled: 10, open: 0, callOuts: 1 }, nextWeek: "published" }),
    summarizeBuilding({ building: { _id: "a", name: "Oak Hill", setupCompletedAt: 1 }, labor: labor(), today: { required: 20, filled: 18, open: 2, callOuts: 3 }, nextWeek: "draft" }),
  ];
  const out = rollUp(rows);
  assert.deepEqual(out.buildings.map((b) => b.name), ["Oak Hill", "Willow Creek"]);
  assert.deepEqual(out.totals.today, { required: 30, filled: 28, open: 2, callOuts: 4 });
  assert.equal(out.totals.overtime.hours, 14);
  assert.equal(out.totals.laborCost, 60000);
  // (1000 + 600) hours over (300 + 200) resident days; target (3.6*300 + 3*200) / 500
  assert.deepEqual(out.totals.hprd, { actual: 3.2, target: 3.36, buildings: 2 });
  assert.equal(out.totals.nextWeekNotSent, 1);
  assert.equal(out.attention[0].severity, "high");

  const html = buildGroupEmail({ groupName: "Magnolia <Senior> Living", overview: out });
  assert.match(html, /Magnolia &lt;Senior&gt; Living/);
  assert.match(html, /28 of 30/);
  assert.match(html, /Oak Hill has 2 open spots today/);
});

const { crossBuildingOvertime, rankFloatCandidates, personKey } = require("../utils/float");
const { pick, PREF_FIELDS } = require("../utils/copySettings");

const at = (d, h) => new Date(Date.UTC(2026, 11, d, h));
const shift = (staffId, tenantId, d, h, len = 8, status = "scheduled") => ({ staffId, tenantId, startTime: at(d, h), endTime: at(d, h + len), status });

test("overtime across buildings: the same person, matched by phone, adds up", () => {
  const staff = [
    { _id: "m1", tenantId: "a", name: "Maria", phoneE164: "+15550001" },
    { _id: "m2", tenantId: "b", name: "Maria R.", phoneE164: "+15550001" },
    { _id: "j1", tenantId: "a", name: "Joe", phoneE164: "+15550002" },
  ];
  const schedules = [
    ...[7, 8, 9].map((d) => shift("m1", "a", d, 7)), // 24 h at Oak Hill
    ...[10, 11].map((d) => shift("m2", "b", d, 7)), // 16 h at Willow Creek
    shift("m2", "b", 12, 7), // +8 = 48 h across both
    shift("m2", "b", 13, 7, 8, "call_out"), // doesn't count
    ...[7, 8, 9, 10, 11, 12].map((d) => shift("j1", "a", d, 7)), // 48 h but one building: its own Labor page shows it
  ];
  const out = crossBuildingOvertime({ schedules, staff, buildingNames: { a: "Oak Hill", b: "Willow Creek" } });
  assert.equal(out.length, 1);
  assert.equal(out[0].totalHours, 48);
  assert.equal(out[0].overtimeHours, 8);
  assert.deepEqual(out[0].buildings.map((b) => [b.name, b.hours]), [["Oak Hill", 24], ["Willow Creek", 24]]);
  assert.equal(personKey({ _id: "x", email: "A@B.com" }), "e:a@b.com");
});

test("float candidates: right role and certifications, free, and hours counted across the group", () => {
  const coverage = { role: "cna", requiredCertificationTags: ["med pass"], startTime: at(12, 7), endTime: at(12, 15) };
  const contacts = [
    { _id: "ana", tenantId: "b", name: "Ana", roles: ["cna"], certificationTags: ["Med Pass"], phoneE164: "+1" },
    { _id: "ben", tenantId: "b", name: "Ben", roles: ["cna"], certificationTags: [], phoneE164: "+2" },
    { _id: "cy", tenantId: "c", name: "Cy", roles: ["cna"], certificationTags: ["med pass"], phoneE164: "+3" },
    { _id: "cy-here", tenantId: "a", name: "Cy", roles: ["cna"], phoneE164: "+3" },
    { _id: "dee", tenantId: "c", name: "Dee", roles: ["med_tech"], certificationTags: ["med pass"], phoneE164: "+4" },
    { _id: "eve", tenantId: "c", name: "Eve", roles: ["cna"], certificationTags: ["med pass"], phoneE164: "+5" },
  ];
  const schedules = [
    // Cy works at Oak Hill (here) at the same time: a clash, found through his contact here.
    shift("cy-here", "a", 12, 9, 4),
    // Eve has 36 h this week at her home building: this shift would be overtime.
    ...[7, 8, 9].map((d) => shift("eve", "c", d, 7, 12)),
  ];
  const rows = rankFloatCandidates({
    coverage,
    candidates: contacts.filter((c) => c.tenantId !== "a"),
    schedules,
    contacts,
    weekStart: at(6, 0),
    weekEnd: at(13, 0),
    buildingNames: { b: "Willow Creek", c: "Cedar Ridge" },
  });
  const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
  assert.equal(rows[0].name, "Ana", "eligible and no overtime first");
  assert.equal(byName.Ana.home, "Willow Creek");
  assert.deepEqual(byName.Ben.reasons, ["certification"]);
  assert.deepEqual(byName.Cy.reasons, ["conflict"]);
  assert.deepEqual(byName.Dee.reasons, ["role"]);
  assert.equal(byName.Eve.eligible, true);
  assert.equal(byName.Eve.overtimeIfAssigned, true);
  assert.equal(byName.Eve.hoursIfAssigned, 44);
});

test("copying setup takes roles and shifts, never the time zone or time clock", () => {
  assert.ok(!PREF_FIELDS.includes("facilityTimezone"));
  assert.ok(!PREF_FIELDS.includes("timeTracking"));
  const out = pick({ roleFamilies: ["cna"], facilityTimezone: "America/Denver", weekStartsOn: 1 }, PREF_FIELDS);
  assert.deepEqual(out, { roleFamilies: ["cna"], weekStartsOn: 1 });
});

test("group checkout: pay for the communities you run, card trial once", () => {
  const { groupTrialDays, communitiesToBill } = require("../utils/groupBilling");
  assert.equal(communitiesToBill(6, 1), 6, "signed up with 6, one set up so far");
  assert.equal(communitiesToBill(2, 4), 4, "never fewer than the group has");
  assert.equal(communitiesToBill(undefined, 3), 3);
  assert.equal(groupTrialDays({ billing: {} }, [{}], "month"), 7);
  assert.equal(groupTrialDays({ billing: {} }, [{}], "year"), 30);
  assert.equal(groupTrialDays({ billing: { trialUsedAt: new Date() } }, [], "month"), 0);
  assert.equal(groupTrialDays({ billing: {} }, [{ stripeSubscriptionId: "sub_1" }], "month"), 0, "a community already paid through Stripe");
});
