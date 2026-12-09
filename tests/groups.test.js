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

test("moving a community that pays on its own onto the group invoice", () => {
  const { adoptionPlan, adoptionBlocker } = require("../utils/groupBilling");
  const sc = { _id: "sc", name: "Silver Comet", plan: "growth", subscriptionStatus: "active", stripeSubscriptionId: "sub_sc", billedByGroup: false };
  const buildings = [sc, { _id: "a", name: "A", estimatedStaff: 40 }, { _id: "b", name: "B", estimatedStaff: 140 }, { _id: "c", name: "C", activeStaff: 70 }];
  // Silver Comet keeps Growth; the others get the plan for their staff; 4 communities = 5% off.
  const q = adoptionPlan({ community: sc, buildings, interval: "month" });
  assert.deepEqual(q.lines.map((l) => [l.plan, l.quantity, l.each]), [["starter", 1, 47500], ["growth", 2, 76000], ["premium", 1, 95000]]);
  assert.equal(q.total, 294500);

  assert.equal(adoptionBlocker({ group: { billing: {} }, community: sc, buildings }), null);
  assert.match(adoptionBlocker({ group: { billing: {} }, community: { ...sc, stripeSubscriptionId: null }, buildings }), /doesn't pay on its own/);
  assert.match(adoptionBlocker({ group: { billing: { stripeSubscriptionId: "sub_g", status: "active" } }, community: sc, buildings }), /already has an invoice/);
  const two = [...buildings, { _id: "d", name: "Dover", stripeSubscriptionId: "sub_d", subscriptionStatus: "active" }];
  assert.match(adoptionBlocker({ group: { billing: {} }, community: sc, buildings: two }), /Dover also pays/);
});

test("moving Silver Comet: its own subscription becomes the group's, same customer, schedule released, no trial", async () => {
  const gb = require("../utils/groupBilling");
  const Group = require("../models/groupModel");
  const Tenant = require("../models/tenantModel");
  const User = require("../models/userModel");
  const s = gb._stripe;
  const saved = {
    stripe: { r: s.subscriptions.retrieve, u: s.subscriptions.update, p: s.prices.create, rel: s.subscriptionSchedules.release },
    t: { find: Tenant.find, findById: Tenant.findById, updateOne: Tenant.updateOne },
    g: { updateOne: Group.updateOne, findByIdAndUpdate: Group.findByIdAndUpdate },
    u: { aggregate: User.aggregate },
  };
  const q = (v) => ({ select() { return this; }, sort() { return this; }, lean: async () => v });
  const calls = [];
  const sc = { _id: "sc", name: "Silver Comet", groupId: "g1", plan: "growth", subscriptionStatus: "active", stripeSubscriptionId: "sub_sc", stripeCustomerId: "cus_sc", billedByGroup: false };
  const others = [{ _id: "a", name: "Aspen", groupId: "g1", estimatedStaff: 40 }, { _id: "b", name: "Birch", groupId: "g1", estimatedStaff: 140 }];
  Tenant.find = () => q([sc, ...others]);
  Tenant.findById = () => q(sc);
  Tenant.updateOne = async (f, u) => calls.push(["tenant", f._id, u.$set]);
  User.aggregate = async () => [{ _id: "sc", n: 92 }];
  Group.updateOne = async (f, u) => calls.push(["group", u.$set]);
  Group.findByIdAndUpdate = async (id, u) => ({ _id: id, billing: { status: u.$set["billing.status"], interval: "month" } });
  s.subscriptions.retrieve = async () => ({
    id: "sub_sc", customer: "cus_sc", status: "active", schedule: "sub_sched_1", current_period_end: 1797292800,
    items: { data: [{ id: "si_old", quantity: 1, price: { id: "price_old", unit_amount: 80000, recurring: { interval: "month" } } }] },
  });
  s.subscriptionSchedules.release = async (id) => calls.push(["release", id]);
  s.prices.create = async (p) => ({ id: `price_${p.product_data.metadata.plan}` });
  s.subscriptions.update = async (id, body) => {
    calls.push(["update", id, body]);
    return { id, status: "active", metadata: body.metadata, items: { data: body.items.filter((i) => i.price).map((i, k) => ({ id: `si_${k}`, quantity: i.quantity, price: { id: i.price, unit_amount: 1, recurring: { interval: "month" }, product: { metadata: { plan: i.price.replace("price_", "") } } } })) } };
  };
  try {
    const out = await gb.adoptSubscription({ _id: "g1", billing: {} }, "sc");
    assert.equal(out.moved, true);
    // Silver Comet keeps Growth; Aspen Starter, Birch Premium; 3 communities = 5% off.
    assert.deepEqual(out.next.lines.map((l) => [l.plan, l.quantity, l.each]), [["starter", 1, 47500], ["growth", 1, 76000], ["premium", 1, 95000]]);
    const order = calls.map((c) => c[0]);
    assert.ok(order.indexOf("release") < order.indexOf("update"), "schedule released before changing the subscription");
    const routed = calls.find((c) => c[0] === "group");
    assert.equal(routed[1]["billing.stripeSubscriptionId"], "sub_sc");
    assert.equal(routed[1]["billing.stripeCustomerId"], "cus_sc", "same customer, same card");
    assert.ok(routed[1]["billing.trialUsedAt"], "no new trial for a group that moved");
    assert.ok(order.indexOf("group") < order.indexOf("update"), "webhooks go to the group before Stripe changes");
    const update = calls.find((c) => c[0] === "update")[2];
    assert.deepEqual(update.items[0], { id: "si_old", deleted: true });
    assert.equal(update.proration_behavior, "create_prorations");
    assert.equal(update.metadata.groupId, "g1");
    assert.equal(update.metadata.tenantId, "", "no longer the community's own subscription");
  } finally {
    Object.assign(s.subscriptions, { retrieve: saved.stripe.r, update: saved.stripe.u });
    s.prices.create = saved.stripe.p;
    s.subscriptionSchedules.release = saved.stripe.rel;
    Object.assign(Tenant, saved.t);
    Object.assign(Group, saved.g);
    Object.assign(User, saved.u);
  }
});

test("moving: if Stripe fails, the community keeps paying on its own", async () => {
  const gb = require("../utils/groupBilling");
  const Group = require("../models/groupModel");
  const Tenant = require("../models/tenantModel");
  const User = require("../models/userModel");
  const s = gb._stripe;
  const saved = { r: s.subscriptions.retrieve, u: s.subscriptions.update, p: s.prices.create, t: { find: Tenant.find, findById: Tenant.findById, updateOne: Tenant.updateOne }, g: Group.updateOne, a: User.aggregate };
  const q = (v) => ({ select() { return this; }, sort() { return this; }, lean: async () => v });
  const sc = { _id: "sc", name: "Silver Comet", groupId: "g1", plan: "growth", subscriptionStatus: "active", stripeSubscriptionId: "sub_sc", billedByGroup: false };
  const last = {};
  Tenant.find = () => q([sc]);
  Tenant.findById = () => q(sc);
  Tenant.updateOne = async (f, u) => { last.tenant = u.$set; };
  User.aggregate = async () => [];
  Group.updateOne = async (f, u) => { last.group = u.$set; };
  s.subscriptions.retrieve = async () => ({ id: "sub_sc", status: "active", items: { data: [{ id: "si_old", quantity: 1, price: { unit_amount: 80000, recurring: { interval: "month" } } }] } });
  s.prices.create = async () => ({ id: "price_x" });
  s.subscriptions.update = async () => { throw new Error("card declined"); };
  try {
    await assert.rejects(gb.adoptSubscription({ _id: "g1", billing: { status: "inactive" } }, "sc"), /card declined/);
    assert.deepEqual(last.tenant, { stripeSubscriptionId: "sub_sc", billedByGroup: false });
    assert.deepEqual(last.group, { billing: { status: "inactive" } });
  } finally {
    Object.assign(s.subscriptions, { retrieve: saved.r, update: saved.u });
    s.prices.create = saved.p;
    Object.assign(Tenant, saved.t);
    Group.updateOne = saved.g;
    User.aggregate = saved.a;
  }
});

// ---------- taking communities out, closing a group, stale links ----------

const stubs = () => {
  const gb = require("../utils/groupBilling");
  const Group = require("../models/groupModel");
  const Tenant = require("../models/tenantModel");
  const User = require("../models/userModel");
  const s = gb._stripe;
  const saved = {
    r: s.subscriptions.retrieve, u: s.subscriptions.update, p: s.prices.create,
    t: { findOne: Tenant.findOne, find: Tenant.find, countDocuments: Tenant.countDocuments, updateOne: Tenant.updateOne, updateMany: Tenant.updateMany, findById: Tenant.findById },
    g: { updateOne: Group.updateOne, findById: Group.findById, findByIdAndUpdate: Group.findByIdAndUpdate, exists: Group.exists },
    a: User.aggregate,
  };
  const restore = () => {
    Object.assign(s.subscriptions, { retrieve: saved.r, update: saved.u });
    s.prices.create = saved.p;
    Object.assign(Tenant, saved.t);
    Object.assign(Group, saved.g);
    User.aggregate = saved.a;
  };
  const q = (v) => ({ select() { return this; }, sort() { return this; }, lean: async () => v });
  return { gb, Group, Tenant, User, s, restore, q };
};

test("taking a paying community out: it goes to Free, the invoice loses its line; if Stripe fails nothing changes", async () => {
  const { gb, Group, Tenant, User, s, restore, q } = stubs();
  const calls = [];
  const oak = { _id: "oak", name: "Oak Hill", groupId: "g1", groupPlan: "starter", billedByGroup: true, plan: "starter", subscriptionStatus: "active", billingInterval: "month" };
  const rest = [{ _id: "mg", name: "Maple", groupId: "g1", groupPlan: "growth", billedByGroup: true }, { _id: "wc", name: "Willow", groupId: "g1", groupPlan: "growth", billedByGroup: true }];
  let removed = false;
  Tenant.findOne = () => q(oak);
  Tenant.countDocuments = async () => 3;
  Tenant.find = () => q(removed ? rest : [oak, ...rest]);
  Tenant.updateOne = async (f, u) => { calls.push(["tenant", f._id, u.$set]); if (f._id === "oak" && u.$set.groupId === null) removed = true; if (u.$set.groupId === "g1") removed = false; };
  User.aggregate = async () => [];
  Group.findById = () => q({ _id: "g1", billing: { status: "active", interval: "month", stripeSubscriptionId: "sub_g", items: [] } });
  Group.findByIdAndUpdate = async (id, u) => ({ _id: id, billing: { status: "active", interval: "month" } });
  s.subscriptions.retrieve = async () => ({ id: "sub_g", status: "active", items: { data: [
    { id: "si_s", quantity: 1, price: { id: "p_s", unit_amount: 47500, recurring: { interval: "month" }, product: { metadata: { plan: "starter" } } } },
    { id: "si_g", quantity: 2, price: { id: "p_g", unit_amount: 76000, recurring: { interval: "month" }, product: { metadata: { plan: "growth" } } } },
  ] } });
  s.prices.create = async (p) => ({ id: `new_${p.metadata.plan}` });
  s.subscriptions.update = async (id, body) => { calls.push(["update", body.items]); return { id, status: "active", items: { data: [] } }; };
  try {
    const out = await gb.removeFromGroup("g1", "oak");
    assert.equal(out.wasOnGroupInvoice, true);
    assert.deepEqual(calls[0][2], { groupId: null, groupPlan: null, estimatedStaff: null, billedByGroup: false, plan: "free", subscriptionStatus: "inactive", billingInterval: null });
    // 2 communities left: no discount, so Growth goes back to list price; Starter's line is removed.
    const items = calls.find((c) => c[0] === "update")[1];
    assert.deepEqual(items, [{ id: "si_g", price: "new_growth" }, { id: "si_s", deleted: true }]);

    // Stripe fails: the community is put back in the group as it was.
    calls.length = 0;
    s.subscriptions.update = async () => { throw new Error("stripe down"); };
    await assert.rejects(gb.removeFromGroup("g1", "oak"), /stripe down/);
    const back = calls.filter((c) => c[0] === "tenant").pop()[2];
    assert.equal(back.groupId, "g1");
    assert.equal(back.billedByGroup, true);
    assert.equal(back.plan, "starter");

    // The last community can't be taken out: close the group instead.
    Tenant.countDocuments = async () => 1;
    await assert.rejects(gb.removeFromGroup("g1", "oak"), /Close the group instead/);
  } finally {
    restore();
  }
});

test("closing a paying group: its subscription becomes the last community's own, same customer, normal price", async () => {
  const { gb, Group, Tenant, s, restore } = stubs();
  const calls = [];
  const stripeCtl = require("../controllers/stripeController");
  const savedPrice = stripeCtl.ensurePriceId;
  stripeCtl.ensurePriceId = async (plan, interval) => `price_${plan}_${interval}`;
  Group.updateOne = async (f, u) => calls.push(["group", u.$set]);
  Tenant.updateOne = async (f, u) => calls.push(["tenant", u.$set]);
  s.subscriptions.retrieve = async () => ({ id: "sub_g", customer: "cus_g", status: "active", items: { data: [{ id: "si_g", quantity: 1, price: { recurring: { interval: "year" } } }] } });
  s.subscriptions.update = async (id, body) => { calls.push(["update", body]); return { id, status: "active" }; };
  try {
    const out = await gb.handBackSubscription({ _id: "g1", billing: { status: "active", plan: "growth", stripeSubscriptionId: "sub_g", stripeCustomerId: "cus_g" } }, { _id: "mg", groupPlan: "premium" });
    assert.deepEqual(out, { handedBack: true, plan: "premium", interval: "year" });
    const order = calls.map((c) => c[0]);
    assert.deepEqual(order, ["group", "tenant", "update", "tenant"], "webhooks go to the community before Stripe changes");
    assert.equal(calls[0][1]["billing.stripeSubscriptionId"], null);
    assert.deepEqual(calls[1][1], { stripeSubscriptionId: "sub_g", stripeCustomerId: "cus_g", stripePriceId: "price_premium_year" });
    const update = calls[2][1];
    assert.deepEqual(update.items, [{ id: "si_g", deleted: true }, { price: "price_premium_year", quantity: 1 }]);
    assert.deepEqual(update.metadata, { groupId: "", tenantId: "mg", plan: "premium", interval: "year" });
    assert.deepEqual(calls[3][1], { plan: "premium", billingInterval: "year", subscriptionStatus: "active", billedByGroup: false });

    // Not paying: nothing to hand back.
    assert.deepEqual(await gb.handBackSubscription({ _id: "g1", billing: { status: "inactive" } }, { _id: "mg" }), { handedBack: false });
  } finally {
    stripeCtl.ensurePriceId = savedPrice;
    restore();
  }
});

test("a community whose group was removed by hand is a single facility again", async () => {
  const { Group, Tenant, restore } = stubs();
  const { liveGroupId } = require("../utils/groupAccess");
  const cleared = [];
  Group.exists = async () => null;
  Tenant.updateOne = async (f, u) => cleared.push(u.$set);
  try {
    assert.equal(await liveGroupId({ _id: "olutayo", groupId: "gone" }), null);
    assert.deepEqual(cleared, [{ groupId: null, groupPlan: null, billedByGroup: false }]);
    assert.equal(await liveGroupId({ _id: "x" }), null, "not in a group");
    Group.exists = async () => ({ _id: "g1" });
    assert.equal(await liveGroupId({ _id: "x", groupId: "g1" }), "g1");
  } finally {
    restore();
  }
});

test("the old unique index on a workspace's email is dropped, so group communities can share one", async () => {
  const Tenant = require("../models/tenantModel");
  const { dropLegacyIndexes } = require("../utils/legacyIndexes");
  const col = Tenant.collection;
  const orig = { indexes: col.indexes, dropIndex: col.dropIndex };
  const dropped = [];
  try {
    col.dropIndex = async (name) => { dropped.push(name); };
    col.indexes = async () => [{ name: "_id_" }, { name: "email_1", key: { email: 1 }, unique: true }];
    assert.equal(await dropLegacyIndexes(), true);
    assert.deepEqual(dropped, ["email_1"]);

    col.indexes = async () => [{ name: "_id_" }];
    assert.equal(await dropLegacyIndexes(), false, "nothing to do once it's gone");
    col.indexes = async () => [{ name: "email_1", key: { email: 1 } }];
    assert.equal(await dropLegacyIndexes(), false, "a plain (non-unique) email index is left alone");
    assert.deepEqual(dropped, ["email_1"]);
  } finally {
    Object.assign(col, orig);
  }
});

test("floats from a sister community are never picked automatically or counted toward the plan", async () => {
  const Schedule = require("../models/scheduleModel");
  const TimeOff = require("../models/timeOffModel");
  const User = require("../models/userModel");
  const { eligibleStaffForCoverage, getCompatibleFacilityConfig } = require("../utils/eligibility");
  const { countActiveStaff } = require("../utils/planLimits");
  const chain = (rows) => ({ select: () => ({ lean: async () => rows }), lean: async () => rows });
  const orig = [Schedule.find, TimeOff.find, User.find, User.countDocuments];
  const queries = [];
  Schedule.find = () => chain([]);
  TimeOff.find = () => chain([]);
  User.find = (q) => {
    queries.push(q);
    return chain(q.floatOf?.$in ? [] : [{ _id: "mine", name: "Mine", roles: ["cna"] }]);
  };
  User.countDocuments = async (q) => {
    queries.push(q);
    return 0;
  };
  try {
    const args = {
      tenantId: "t",
      coverage: { _id: "c1", role: "cna", startTime: new Date("2026-12-10T12:00:00Z"), endTime: new Date("2026-12-10T20:00:00Z") },
      facilityConfig: getCompatibleFacilityConfig({ facilityTimezone: "UTC", roleFamilies: ["cna"] }),
      weekStart: new Date("2026-12-06T00:00:00Z"),
      weekEnd: new Date("2026-12-13T00:00:00Z"),
    };
    // Loaded from the database: floats are left out of the query.
    await eligibleStaffForCoverage(args);
    assert.equal(queries[0].floatOf, null);
    queries.length = 0;

    // Passed in: a float copy is dropped (auto-fill, last week's people, call-out texts, Can take it).
    const out = await eligibleStaffForCoverage({
      ...args,
      staffList: [{ _id: "mine", name: "Mine", roles: ["cna"] }, { _id: "f", name: "Float", roles: ["cna"], floatOf: "home1" }],
    });
    assert.deepEqual(out.map((r) => String(r.staff._id)), ["mine"]);

    await countActiveStaff("t");
    assert.equal(queries.at(-1).floatOf, null, "they count at their home community");
  } finally {
    [Schedule.find, TimeOff.find, User.find, User.countDocuments] = orig;
  }
});

test("at home, a shift they're floating at a sister community blocks the same time and counts toward their hours", async () => {
  const Schedule = require("../models/scheduleModel");
  const TimeOff = require("../models/timeOffModel");
  const User = require("../models/userModel");
  const { eligibleStaffForCoverage, getCompatibleFacilityConfig } = require("../utils/eligibility");
  const chain = (rows) => ({ select: () => ({ lean: async () => rows }), lean: async () => rows });
  const at = (iso, h) => ({ startTime: new Date(iso), endTime: new Date(new Date(iso).getTime() + h * 3600e3) });
  // Dante's contact at Maple Grove ("copy") is floating Thu 7a-3p and worked 32h there this week.
  const floatShifts = [
    { staffId: "copy", ...at("2026-12-10T12:00:00Z", 8) },
    { staffId: "copy", ...at("2026-12-07T12:00:00Z", 24) },
  ];
  const orig = [Schedule.find, TimeOff.find, User.find];
  Schedule.find = (q) => {
    const ids = (q.staffId?.$in || []).map(String);
    if (!ids.includes("copy")) return chain([]);
    const rows = floatShifts.filter((r) =>
      q.startTime.$gte ? r.startTime >= q.startTime.$gte && r.startTime < q.startTime.$lt : r.startTime < q.startTime.$lt && r.endTime > q.endTime.$gt,
    );
    return chain(rows);
  };
  TimeOff.find = () => chain([]);
  User.find = (q) => chain(q.floatOf?.$in ? [{ _id: "copy", floatOf: "dante" }] : []);
  try {
    const base = {
      tenantId: "willow",
      facilityConfig: getCompatibleFacilityConfig({ facilityTimezone: "UTC", roleFamilies: ["cna"] }),
      weekStart: new Date("2026-12-06T00:00:00Z"),
      weekEnd: new Date("2026-12-13T00:00:00Z"),
      overtimeThresholdMinutes: 40 * 60,
      staffList: [{ _id: "dante", name: "Dante Dunn", roles: ["cna"] }],
    };
    const [same] = await eligibleStaffForCoverage({ ...base, coverage: { _id: "c1", role: "cna", ...at("2026-12-10T14:00:00Z", 8) } });
    assert.ok(same.reasons.includes("conflict"), "already floating then");
    const [later] = await eligibleStaffForCoverage({ ...base, coverage: { _id: "c2", role: "cna", ...at("2026-12-11T12:00:00Z", 12) } });
    assert.ok(!later.reasons.includes("conflict"));
    assert.equal(later.weekMinutes, 32 * 60, "float hours count at home");
    assert.equal(later.overtimeIfAssigned, true);
  } finally {
    [Schedule.find, TimeOff.find, User.find] = orig;
  }
});
