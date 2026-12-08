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
  // Each community gets its own plan from the group's subscription.
  assert.deepEqual(buildingPlanFields({ interval: "month", status: "active" }, "starter"), {
    plan: "starter", billingInterval: "month", subscriptionStatus: "active", billedByGroup: true,
  });
  assert.equal(buildingPlanFields({ status: "canceled" }, "growth").plan, "free");
  assert.equal(buildingPlanFields(null, "growth").billedByGroup, false);

  const item = (id, plan, quantity, amount) => ({ id, quantity, price: { id: `price_${id}`, unit_amount: amount, recurring: { interval: "year" }, product: { metadata: { plan } } } });
  const sub = { id: "sub_1", status: "active", metadata: { groupId: G, interval: "year" }, items: { data: [item("si_s", "starter", 2, 432000), item("si_p", "premium", 1, 864000)] } };
  const out = billingFromSubscription(sub);
  assert.equal(out.plan, "premium", "the biggest plan, for display");
  assert.equal(out.quantity, 3);
  assert.deepEqual(out.items.map((i) => [i.plan, i.quantity, i.stripeItemId]), [["starter", 2, "si_s"], ["premium", 1, "si_p"]]);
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

test("group checkout: card trial once", () => {
  const { groupTrialDays } = require("../utils/groupBilling");
  assert.equal(groupTrialDays({ billing: {} }, [{}], "month"), 7);
  assert.equal(groupTrialDays({ billing: {} }, [{}], "year"), 30);
  assert.equal(groupTrialDays({ billing: { trialUsedAt: new Date() } }, [], "month"), 0);
  assert.equal(groupTrialDays({ billing: {} }, [{ stripeSubscriptionId: "sub_1" }], "month"), 0, "a community already paid through Stripe");
});

test("each community on the plan that fits its staff, one invoice, discount for the whole group", () => {
  const { suggestPlan, communityPlan, priceGroupPlans } = require("../config/groups");
  assert.deepEqual([0, 50, 51, 100, 101, 150, 400].map(suggestPlan), ["starter", "starter", "growth", "growth", "premium", "premium", "premium"]);
  // Chosen beats suggested; real staff beats a low estimate.
  assert.equal(communityPlan({ groupPlan: "premium", activeStaff: 20 }), "premium");
  assert.equal(communityPlan({ estimatedStaff: 40, activeStaff: 70 }), "growth");

  // 100 (Silver Comet), 50, 100, 150, 40 and 90 staff: 6 communities, 10% off each.
  const plans = [100, 50, 100, 150, 40, 90].map(suggestPlan);
  const q = priceGroupPlans({ plans, interval: "month" });
  assert.equal(q.communities, 6);
  assert.equal(q.off, 0.1);
  assert.deepEqual(q.lines.map((l) => [l.plan, l.quantity, l.each]), [["starter", 2, 45000], ["growth", 3, 72000], ["premium", 1, 90000]]);
  assert.equal(q.total, 396000);
  assert.equal(q.saved, 44000);
});

test("changing the invoice: quantities move, a new plan is added, an empty plan is removed", () => {
  const { itemChanges } = require("../utils/groupBilling");
  const current = [
    { plan: "starter", id: "si_s", unitAmount: 47500, quantity: 2 },
    { plan: "growth", id: "si_g", unitAmount: 76000, quantity: 1 },
  ];
  // Community A moves up to Growth and a Premium community is added (4 communities, still 5% off).
  const wanted = [
    { plan: "starter", quantity: 1, each: 47500 },
    { plan: "growth", quantity: 2, each: 76000 },
    { plan: "premium", quantity: 1, each: 95000 },
  ];
  assert.deepEqual(itemChanges(current, wanted, { premium: "price_p" }), [
    { id: "si_s", quantity: 1 },
    { id: "si_g", quantity: 2 },
    { price: "price_p", quantity: 1 },
  ]);
  // A sixth community crosses into 10% off: every line gets a new price; Starter is gone.
  const sixth = [{ plan: "growth", quantity: 6, each: 72000 }];
  assert.deepEqual(itemChanges(current, sixth, { growth: "price_g2" }), [
    { id: "si_g", quantity: 6, price: "price_g2" },
    { id: "si_s", deleted: true },
  ]);
  assert.deepEqual(itemChanges(current, [{ plan: "starter", quantity: 2, each: 47500 }, { plan: "growth", quantity: 1, each: 76000 }]), [], "nothing to change");
});
