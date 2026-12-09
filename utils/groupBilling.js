/**
 * One invoice per group, each community on its own plan.
 *
 * The group has one Stripe subscription with a line per plan (Starter × 2,
 * Growth × 3, Premium × 1). Every line is priced at the plan's price less
 * the volume discount for the group's total number of communities
 * (config/groups.js priceGroupPlans). Each community's plan is
 * Tenant.groupPlan (suggested from its staff when it's added); it's copied
 * onto the community as its plan, so its own limits and features work
 * exactly like a single facility's: a community on Starter is limited to
 * 50 staff and gets the usual prompts, which point to the group owner.
 *
 * Communities that already pay on their own are left alone.
 */
const Stripe = require("stripe");
const Group = require("../models/groupModel");
const Tenant = require("../models/tenantModel");
const User = require("../models/userModel");
const { PLANS, PAID_PLAN_KEYS, PAID_STATUSES, CHECKOUT_TRIAL_DAYS } = require("../config/plans");
const { communityPlan, priceGroupPlans } = require("../config/groups");

const stripe = Stripe(process.env.STRIPE_SECRET_KEY || "sk_test_dummy_key");
const frontendUrl = () => (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/+$/, "");

const productName = (plan) => `WiserShifts ${PLANS[plan].label}, per community`;
const httpError = (status, message, errorCode) => Object.assign(new Error(message), { statusCode: status, errorCode });
const PLAN_RANK = Object.fromEntries(PAID_PLAN_KEYS.map((k, i) => [k, i]));

// ---------- pure ----------

/** Buildings that pay on their own (Stripe subscription of their own, not the group's). */
const ownSubscriptions = (buildings) =>
  buildings.filter((b) => !b.billedByGroup && b.stripeSubscriptionId && PAID_STATUSES.includes(b.subscriptionStatus));

/** The communities the group invoice covers (everyone but those paying on their own). */
const onGroupInvoice = (buildings) => {
  const own = new Set(ownSubscriptions(buildings).map((b) => String(b._id)));
  return buildings.filter((b) => !own.has(String(b._id)));
};

/** Plan fields for one community from the group's billing (pure). */
function buildingPlanFields(billing, plan) {
  const paying = billing && PAID_STATUSES.includes(billing.status) && PAID_PLAN_KEYS.includes(plan);
  if (paying) {
    return { plan, billingInterval: billing.interval, subscriptionStatus: billing.status, billedByGroup: true };
  }
  // Not paying (or ended): back to Free. Nothing is deleted.
  return { plan: "free", billingInterval: null, subscriptionStatus: billing?.status === "canceled" ? "canceled" : "inactive", billedByGroup: false };
}

/**
 * Card trial on the group's first checkout: 7 days monthly, 30 yearly, the
 * same as a single community. Not after a group subscription, or when one of
 * its communities already paid or trialed through Stripe.
 */
function groupTrialDays(group, buildings, interval) {
  if (group.billing?.trialUsedAt || group.billing?.stripeSubscriptionId || group.billing?.stripeCustomerId) return 0;
  if (buildings.some((b) => b.cardTrialUsedAt || b.stripeSubscriptionId)) return 0;
  return CHECKOUT_TRIAL_DAYS[interval] || 0;
}

/** What the group pays now, from its communities' plans. */
const quoteFor = (buildings, interval) => priceGroupPlans({ plans: buildings.map(communityPlan), interval });

/**
 * The Stripe item changes to go from the subscription's current lines to the
 * wanted ones (pure). current: [{ plan, id, unitAmount, quantity }];
 * wanted: quote.lines. priceIds: plan → a Price at the wanted amount (only
 * for lines whose amount changed or that are new).
 */
function itemChanges(current, wanted, priceIds = {}) {
  const changes = [];
  const byPlan = new Map(current.map((c) => [c.plan, c]));
  for (const w of wanted) {
    const c = byPlan.get(w.plan);
    if (!c) {
      changes.push({ price: priceIds[w.plan], quantity: w.quantity });
      continue;
    }
    const change = { id: c.id };
    if (c.quantity !== w.quantity) change.quantity = w.quantity;
    if (c.unitAmount !== w.each) change.price = priceIds[w.plan];
    if (Object.keys(change).length > 1) changes.push(change);
  }
  const wantedPlans = new Set(wanted.map((w) => w.plan));
  for (const c of current) if (!wantedPlans.has(c.plan)) changes.push({ id: c.id, deleted: true });
  return changes;
}

/** The subscription's lines as { plan, id, unitAmount, quantity } (price.product expanded, or our saved items). */
function linesOf(subscription, saved = []) {
  const savedByItem = new Map(saved.map((i) => [i.stripeItemId, i.plan]));
  return (subscription.items?.data || [])
    .map((it) => ({
      plan: it.price?.product?.metadata?.plan || it.price?.metadata?.plan || savedByItem.get(it.id) || null,
      id: it.id,
      priceId: it.price?.id || null,
      unitAmount: it.price?.unit_amount ?? null,
      quantity: it.quantity || 0,
    }))
    .filter((l) => PAID_PLAN_KEYS.includes(l.plan));
}

/** Billing fields from a Stripe subscription (pure). */
function billingFromSubscription(subscription, meta = {}, saved = []) {
  const m = { ...(subscription.metadata || {}), ...meta };
  const status = subscription.status === "incomplete_expired" ? "canceled" : subscription.status;
  const lines = linesOf(subscription, saved);
  const first = subscription.items?.data?.[0];
  const top = lines.map((l) => l.plan).sort((a, b) => PLAN_RANK[b] - PLAN_RANK[a])[0] || (PAID_PLAN_KEYS.includes(m.plan) ? m.plan : null);
  return {
    plan: top,
    interval: ["month", "year"].includes(m.interval) ? m.interval : first?.price?.recurring?.interval || null,
    status: ["trialing", "active", "past_due", "canceled"].includes(status) ? status : "inactive",
    stripeSubscriptionId: status === "canceled" ? null : subscription.id,
    stripePriceId: first?.price?.id || null,
    quantity: lines.reduce((a, l) => a + l.quantity, 0),
    items: lines.map((l) => ({ plan: l.plan, quantity: l.quantity, unitAmount: l.unitAmount, stripeItemId: l.id, stripePriceId: l.priceId })),
  };
}

// ---------- database ----------

const BUILDING_FIELDS = "name groupPlan estimatedStaff billedByGroup stripeSubscriptionId subscriptionStatus cardTrialUsedAt setupCompletedAt";

/** The group's communities with their active staff counts. */
async function communitiesOf(groupId) {
  const buildings = await Tenant.find({ groupId }).select(BUILDING_FIELDS).sort({ name: 1 }).lean();
  const counts = await User.aggregate([
    { $match: { tenantId: { $in: buildings.map((b) => b._id) }, loginEnabled: false, status: "active", floatOf: null } },
    { $group: { _id: "$tenantId", n: { $sum: 1 } } },
  ]);
  const byId = new Map(counts.map((c) => [String(c._id), c.n]));
  return buildings.map((b) => ({ ...b, activeStaff: byId.get(String(b._id)) || 0 }));
}

/** Saves each community's plan (filling in suggestions where none was chosen yet). */
async function fixPlans(buildings) {
  for (const b of buildings) {
    if (!PAID_PLAN_KEYS.includes(b.groupPlan)) {
      b.groupPlan = communityPlan(b);
      await Tenant.updateOne({ _id: b._id }, { $set: { groupPlan: b.groupPlan } });
    }
  }
  return buildings;
}

/** Copies each community's plan onto it (only the ones the group bills). */
async function applyGroupPlan(group) {
  const buildings = await Tenant.find({ groupId: group._id }).select(BUILDING_FIELDS).lean();
  const ownIds = new Set(ownSubscriptions(buildings).map((b) => String(b._id)));
  for (const b of buildings) {
    if (ownIds.has(String(b._id))) continue;
    const plan = PAID_PLAN_KEYS.includes(b.groupPlan) ? b.groupPlan : group.billing?.plan;
    const fields = buildingPlanFields(group.billing, plan);
    // Only take back what the group gave: a community not billed by the group keeps its plan.
    if (!fields.billedByGroup && !b.billedByGroup) continue;
    await Tenant.updateOne({ _id: b._id }, { $set: fields });
  }
}

/** Stripe Checkout for the whole group: one line per plan. */
async function createGroupCheckout(group, { interval = "month", email }) {
  if (!["month", "year"].includes(interval)) throw httpError(400, "interval must be month or year");
  const all = await communitiesOf(group._id);
  const own = ownSubscriptions(all);
  if (own.length) {
    throw httpError(
      409,
      `${own.map((b) => b.name).join(", ")} already pay${own.length === 1 ? "s" : ""} on ${own.length === 1 ? "its" : "their"} own. Move ${own.length === 1 ? "it" : "them"} onto the group invoice first (Billing: "Move to group invoice").`,
      "BUILDING_PAYS_SEPARATELY",
    );
  }
  const buildings = await fixPlans(all);
  const quote = quoteFor(buildings, interval);
  if (!quote.lines.length) throw httpError(400, "Add a community first");
  const trialDays = groupTrialDays(group, buildings, interval);
  const metadata = { groupId: String(group._id), interval, ...(trialDays ? { cardTrial: String(trialDays) } : {}) };
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    line_items: quote.lines.map((l) => ({
      price_data: {
        currency: "usd",
        product_data: { name: productName(l.plan), metadata: { plan: l.plan } },
        unit_amount: l.each,
        recurring: { interval },
      },
      quantity: l.quantity,
    })),
    client_reference_id: `group:${group._id}`,
    metadata,
    ...(group.billing?.stripeCustomerId ? { customer: group.billing.stripeCustomerId } : email ? { customer_email: email } : {}),
    subscription_data: { metadata, ...(trialDays ? { trial_period_days: trialDays } : {}) },
    success_url: `${frontendUrl()}/group?tab=billing&billing=success`,
    cancel_url: `${frontendUrl()}/group?tab=billing&billing=cancel`,
  });
  return { url: session.url, quote, trialDays };
}

const retrieveSubscription = (id) => stripe.subscriptions.retrieve(id, { expand: ["items.data.price.product"] });

/** Saves billing on the group and copies each community's plan onto it. */
async function saveGroupBilling(groupId, fields) {
  const set = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => [`billing.${k}`, v]));
  const group = await Group.findByIdAndUpdate(groupId, { $set: set }, { new: true });
  if (group) await applyGroupPlan(group);
  return group;
}

/**
 * Stripe webhook events for group subscriptions. Returns true when the
 * event was a group's (stripeController then skips its per-building update).
 */
async function handleGroupEvent(type, object) {
  if (type === "checkout.session.completed") {
    const groupId = object.metadata?.groupId;
    if (!groupId || !object.subscription) return false;
    const subscription = await retrieveSubscription(object.subscription);
    await saveGroupBilling(groupId, {
      ...billingFromSubscription(subscription, object.metadata),
      stripeCustomerId: object.customer || null,
      billingEmail: object.customer_details?.email || object.customer_email || null,
      ...(object.metadata?.cardTrial ? { trialUsedAt: new Date() } : {}),
    });
    console.log(`✅ Group ${groupId} subscribed`);
    return true;
  }
  if (type === "customer.subscription.updated" || type === "customer.subscription.deleted") {
    const group = await Group.findOne({ "billing.stripeSubscriptionId": object.id }).select("_id billing.items").lean();
    if (!group) return Boolean(object.metadata?.groupId);
    if (type === "customer.subscription.deleted") {
      await saveGroupBilling(group._id, billingFromSubscription({ ...object, status: "canceled" }, {}, group.billing?.items));
    } else {
      const subscription = await retrieveSubscription(object.id).catch(() => object);
      await saveGroupBilling(group._id, billingFromSubscription(subscription, {}, group.billing?.items));
    }
    return true;
  }
  if (type === "invoice.paid" || type === "invoice.payment_failed") {
    const subId = object.subscription || object.parent?.subscription_details?.subscription || null;
    if (!subId) return false;
    const group = await Group.findOne({ "billing.stripeSubscriptionId": subId }).select("_id").lean();
    if (!group) return false;
    await saveGroupBilling(group._id, { status: type === "invoice.paid" ? "active" : "past_due" });
    return true;
  }
  return false;
}

/**
 * After a community is added or its plan changes: the subscription's lines
 * follow (quantities per plan, and prices when the volume tier changed).
 * Prorated by Stripe. Without a group subscription, only the communities'
 * plans are saved.
 */
async function syncGroupBilling(groupId) {
  const group = await Group.findById(groupId).lean();
  const b = group?.billing;
  const buildings = await fixPlans(onGroupInvoice(await communitiesOf(groupId)));
  if (!b?.stripeSubscriptionId || !PAID_STATUSES.includes(b.status)) return { synced: false };
  const interval = b.interval || "month";
  const quote = quoteFor(buildings, interval);
  const subscription = await retrieveSubscription(b.stripeSubscriptionId);
  const current = linesOf(subscription, b.items);
  const byPlan = new Map(current.map((c) => [c.plan, c]));
  const priceIds = {};
  for (const w of quote.lines) {
    const c = byPlan.get(w.plan);
    if (c && c.unitAmount === w.each) continue;
    const price = await stripe.prices.create({
      currency: "usd",
      unit_amount: w.each,
      recurring: { interval },
      product_data: { name: productName(w.plan), metadata: { plan: w.plan } },
      metadata: { plan: w.plan, perCommunity: "true" },
    });
    priceIds[w.plan] = price.id;
  }
  const items = itemChanges(current, quote.lines, priceIds);
  if (!items.length) {
    await applyGroupPlan(group);
    return { synced: false, reason: "no_change", quote };
  }
  const updated = await stripe.subscriptions.update(b.stripeSubscriptionId, {
    items,
    proration_behavior: "create_prorations",
    expand: ["items.data.price.product"],
  });
  await saveGroupBilling(groupId, billingFromSubscription(updated, { interval }, b.items));
  return { synced: true, quote };
}

/**
 * Moves a community that already pays on its own onto the group's invoice,
 * by turning its own Stripe subscription into the group's (pure part: what
 * the new subscription lines are). Every community in the group is included,
 * at its plan, on the interval the subscription already has.
 */
function adoptionPlan({ community, buildings, interval }) {
  const plans = buildings.map((b) => (String(b._id) === String(community._id) && !PAID_PLAN_KEYS.includes(b.groupPlan) && PAID_PLAN_KEYS.includes(community.plan) ? community.plan : communityPlan(b)));
  return priceGroupPlans({ plans, interval });
}

/** Why this community can't be moved now, or null (pure). */
function adoptionBlocker({ group, community, buildings }) {
  if (!community?.stripeSubscriptionId || community.billedByGroup || !PAID_STATUSES.includes(community.subscriptionStatus)) {
    return "This community doesn't pay on its own";
  }
  if (group.billing?.stripeSubscriptionId && PAID_STATUSES.includes(group.billing.status)) {
    return "The group already has an invoice. Contact us to fold this community into it";
  }
  const others = ownSubscriptions(buildings).filter((b) => String(b._id) !== String(community._id));
  if (others.length) return `${others.map((b) => b.name).join(", ")} also pay${others.length === 1 ? "s" : ""} on ${others.length === 1 ? "its" : "their"} own. Contact us to move more than one`;
  return null;
}

/**
 * What moving looks like, for the confirm step: the community's current
 * subscription, and the group invoice it becomes (same card, same billing
 * date, same monthly or yearly).
 */
async function previewAdoption(group, tenantId) {
  const buildings = await communitiesOf(group._id);
  const community = buildings.find((b) => String(b._id) === String(tenantId));
  if (!community) throw httpError(404, "Community not found");
  const full = await Tenant.findById(tenantId).select("plan billingInterval subscriptionStatus stripeSubscriptionId stripeCustomerId billedByGroup").lean();
  const merged = { ...community, ...full };
  const blocker = adoptionBlocker({ group, community: merged, buildings: buildings.map((b) => (String(b._id) === String(tenantId) ? merged : b)) });
  if (blocker) throw httpError(409, blocker, "CANT_MOVE");
  const subscription = await retrieveSubscription(merged.stripeSubscriptionId);
  const item = subscription.items?.data?.[0];
  const interval = item?.price?.recurring?.interval === "year" ? "year" : "month";
  const currentAmount = (subscription.items?.data || []).reduce((a, it) => a + (it.price?.unit_amount || 0) * (it.quantity || 1), 0);
  const quote = adoptionPlan({ community: merged, buildings, interval });
  const periodEnd = subscription.current_period_end || item?.current_period_end || null;
  return {
    community: { _id: merged._id, name: merged.name, plan: merged.plan },
    interval,
    current: { amount: currentAmount, status: subscription.status },
    next: quote,
    nextBillingDate: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
    subscription,
    merged,
    buildings,
  };
}

/**
 * Moves it: the community's own subscription becomes the group's. Same
 * Stripe customer and card, same billing date; its lines become one per
 * plan for every community in the group. The difference for the rest of the
 * period is added to the next invoice (prorated). No new trial.
 */
async function adoptSubscription(group, tenantId) {
  const p = await previewAdoption(group, tenantId);
  const { subscription, merged, interval } = p;
  const groupId = group._id;

  // Its plan carries over as its plan in the group (unless one was chosen).
  if (!PAID_PLAN_KEYS.includes(merged.groupPlan) && PAID_PLAN_KEYS.includes(merged.plan)) {
    await Tenant.updateOne({ _id: merged._id }, { $set: { groupPlan: merged.plan } });
  }
  await fixPlans(p.buildings.filter((b) => String(b._id) !== String(merged._id)));

  // A subscription run by a Stripe schedule (e.g. one started on a set date)
  // can't have its lines changed directly: release it; the subscription stays.
  if (subscription.schedule) {
    await stripe.subscriptionSchedules.release(typeof subscription.schedule === "string" ? subscription.schedule : subscription.schedule.id);
  }

  // Route this subscription's webhooks to the group before changing it.
  const before = { billing: group.billing ? JSON.parse(JSON.stringify(group.billing)) : {} };
  await Group.updateOne(
    { _id: groupId },
    {
      $set: {
        "billing.stripeSubscriptionId": subscription.id,
        "billing.stripeCustomerId": merged.stripeCustomerId || subscription.customer || null,
        "billing.interval": interval,
        "billing.status": subscription.status,
        "billing.trialUsedAt": group.billing?.trialUsedAt || new Date(), // moved, not new: no group trial
      },
    },
  );
  await Tenant.updateOne({ _id: merged._id }, { $set: { stripeSubscriptionId: null, stripePriceId: null, billedByGroup: true } });

  try {
    const priceIds = {};
    for (const line of p.next.lines) {
      const price = await stripe.prices.create({
        currency: "usd",
        unit_amount: line.each,
        recurring: { interval },
        product_data: { name: productName(line.plan), metadata: { plan: line.plan } },
        metadata: { plan: line.plan, perCommunity: "true" },
      });
      priceIds[line.plan] = price.id;
    }
    const items = [
      ...(subscription.items?.data || []).map((it) => ({ id: it.id, deleted: true })),
      ...p.next.lines.map((l) => ({ price: priceIds[l.plan], quantity: l.quantity })),
    ];
    const updated = await stripe.subscriptions.update(subscription.id, {
      items,
      proration_behavior: "create_prorations",
      metadata: { groupId: String(groupId), interval, tenantId: "", plan: "" },
      expand: ["items.data.price.product"],
    });
    await saveGroupBilling(groupId, billingFromSubscription(updated, { interval }));
    return { moved: true, community: p.community, next: p.next, nextBillingDate: p.nextBillingDate };
  } catch (err) {
    // Put everything back the way it was: the community keeps paying on its own.
    await Group.updateOne({ _id: groupId }, { $set: { billing: before.billing } });
    await Tenant.updateOne({ _id: merged._id }, { $set: { stripeSubscriptionId: subscription.id, billedByGroup: false } });
    throw err;
  }
}

/**
 * Takes a community out of its group. It stays its own facility (schedule,
 * staff and history untouched); on the group invoice, its line comes off
 * (Stripe credits the unused part) and it goes to Free until its own owner
 * or administrator picks a plan. A community paying on its own keeps paying.
 * If Stripe can't follow, nothing changes.
 */
async function removeFromGroup(groupId, tenantId) {
  const tenant = await Tenant.findOne({ _id: tenantId, groupId }).select("name groupPlan estimatedStaff billedByGroup plan subscriptionStatus billingInterval stripeSubscriptionId").lean();
  if (!tenant) throw httpError(404, "Community not found");
  const count = await Tenant.countDocuments({ groupId });
  if (count <= 1) throw httpError(409, "It's the group's last community. Close the group instead.", "LAST_COMMUNITY");

  const before = { groupId, groupPlan: tenant.groupPlan ?? null, estimatedStaff: tenant.estimatedStaff ?? null, billedByGroup: tenant.billedByGroup, plan: tenant.plan, subscriptionStatus: tenant.subscriptionStatus, billingInterval: tenant.billingInterval ?? null };
  const set = { groupId: null, groupPlan: null, estimatedStaff: null };
  if (tenant.billedByGroup) Object.assign(set, { billedByGroup: false, plan: "free", subscriptionStatus: "inactive", billingInterval: null });
  await Tenant.updateOne({ _id: tenantId }, { $set: set });
  try {
    await syncGroupBilling(groupId);
  } catch (err) {
    await Tenant.updateOne({ _id: tenantId }, { $set: before });
    throw err;
  }
  return { removed: true, community: { _id: tenant._id, name: tenant.name }, wasOnGroupInvoice: Boolean(tenant.billedByGroup) };
}

/**
 * Closes a group down to its last community, which becomes a single
 * facility again. If the group pays, its subscription becomes that
 * community's own: same customer and card, same billing date, at its plan's
 * normal price (one community has no volume discount). If Stripe can't
 * follow, nothing changes.
 */
async function handBackSubscription(group, tenant) {
  const b = group.billing || {};
  if (!b.stripeSubscriptionId || !PAID_STATUSES.includes(b.status)) return { handedBack: false };
  const plan = PAID_PLAN_KEYS.includes(tenant.groupPlan) ? tenant.groupPlan : PAID_PLAN_KEYS.includes(b.plan) ? b.plan : "growth";
  const subscription = await retrieveSubscription(b.stripeSubscriptionId);
  const interval = subscription.items?.data?.[0]?.price?.recurring?.interval === "year" ? "year" : b.interval || "month";
  // Required here: stripeController requires this module.
  const priceId = await require("../controllers/stripeController").ensurePriceId(plan, interval);

  // Route the subscription's webhooks to the community before changing it.
  const groupBefore = JSON.parse(JSON.stringify(b));
  await Group.updateOne({ _id: group._id }, { $set: { "billing.stripeSubscriptionId": null, "billing.status": "inactive" } });
  await Tenant.updateOne(
    { _id: tenant._id },
    { $set: { stripeSubscriptionId: subscription.id, stripeCustomerId: b.stripeCustomerId || subscription.customer || null, stripePriceId: priceId } },
  );
  try {
    const updated = await stripe.subscriptions.update(subscription.id, {
      items: [...(subscription.items?.data || []).map((it) => ({ id: it.id, deleted: true })), { price: priceId, quantity: 1 }],
      proration_behavior: "create_prorations",
      metadata: { groupId: "", tenantId: String(tenant._id), plan, interval },
    });
    await Tenant.updateOne(
      { _id: tenant._id },
      { $set: { plan, billingInterval: interval, subscriptionStatus: updated.status, billedByGroup: false } },
    );
    return { handedBack: true, plan, interval };
  } catch (err) {
    await Group.updateOne({ _id: group._id }, { $set: { billing: groupBefore } });
    await Tenant.updateOne({ _id: tenant._id }, { $set: { stripeSubscriptionId: null, stripePriceId: null } });
    throw err;
  }
}

/** Stripe's billing portal for the group's customer. */
async function groupPortal(group) {
  if (!group.billing?.stripeCustomerId) throw httpError(400, "The group has no billing account yet");
  const session = await stripe.billingPortal.sessions.create({
    customer: group.billing.stripeCustomerId,
    return_url: `${frontendUrl()}/group`,
  });
  return { url: session.url };
}

module.exports = {
  groupTrialDays,
  buildingPlanFields,
  billingFromSubscription,
  itemChanges,
  linesOf,
  ownSubscriptions,
  onGroupInvoice,
  quoteFor,
  communitiesOf,
  applyGroupPlan,
  createGroupCheckout,
  handleGroupEvent,
  saveGroupBilling,
  syncGroupBilling,
  // Old name, still used when a community is added.
  syncGroupQuantity: syncGroupBilling,
  groupPortal,
  adoptionPlan,
  adoptionBlocker,
  previewAdoption,
  adoptSubscription,
  removeFromGroup,
  handBackSubscription,
  _stripe: stripe, // tests stub its calls
};
