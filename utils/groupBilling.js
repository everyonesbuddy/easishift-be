/**
 * One invoice per group: a single Stripe subscription priced per building
 * (config/groups.js groupPrice: the plan's price less a volume discount,
 * times the number of buildings). The plan is copied onto every building so
 * limits and features keep working per building.
 */
const Stripe = require("stripe");
const Group = require("../models/groupModel");
const Tenant = require("../models/tenantModel");
const { PLANS, PAID_PLAN_KEYS, PAID_STATUSES, CHECKOUT_TRIAL_DAYS } = require("../config/plans");
const { groupPrice } = require("../config/groups");

const stripe = Stripe(process.env.STRIPE_SECRET_KEY || "sk_test_dummy_key");
const frontendUrl = () => (process.env.FRONTEND_URL || "http://localhost:5173").replace(/\/+$/, "");

const priceName = (plan) => `WiserShifts ${PLANS[plan].label}, per community`;

/** Plan fields to write on each building from the group's billing (pure). */
function buildingPlanFields(billing) {
  const paying = billing && PAID_PLAN_KEYS.includes(billing.plan) && PAID_STATUSES.includes(billing.status);
  if (paying) {
    return { plan: billing.plan, billingInterval: billing.interval, subscriptionStatus: billing.status, billedByGroup: true };
  }
  // Ended: the buildings go back to Free (nothing is deleted).
  return { plan: "free", billingInterval: null, subscriptionStatus: billing?.status === "canceled" ? "canceled" : "inactive", billedByGroup: false };
}

/** Copies the group's plan onto its buildings (only the ones the group bills). */
async function applyGroupPlan(group) {
  const fields = buildingPlanFields(group.billing);
  const filter = fields.billedByGroup
    ? { groupId: group._id, $or: [{ billedByGroup: true }, { stripeSubscriptionId: null }] }
    : { groupId: group._id, billedByGroup: true };
  await Tenant.updateMany(filter, { $set: fields });
}

/** Buildings that still pay on their own (they need moving over by hand first). */
const ownSubscriptions = (buildings) =>
  buildings.filter((b) => !b.billedByGroup && b.stripeSubscriptionId && PAID_STATUSES.includes(b.subscriptionStatus));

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

/** How many communities to pay for: what they ask, never fewer than the group has. */
const communitiesToBill = (asked, have) => Math.min(500, Math.max(1, have, Number.isInteger(Number(asked)) ? Number(asked) : 0));

/** Stripe Checkout for the whole group. */
async function createGroupCheckout(group, { plan, interval = "month", email, communities }) {
  const buildings = await Tenant.find({ groupId: group._id }).select("name billedByGroup stripeSubscriptionId subscriptionStatus cardTrialUsedAt").lean();
  const quote = groupPrice({ plan, interval, buildings: communitiesToBill(communities, buildings.length) });
  if (!quote) {
    const err = new Error(`plan must be one of: ${PAID_PLAN_KEYS.join(", ")}; interval month or year`);
    err.statusCode = 400;
    throw err;
  }
  const own = ownSubscriptions(buildings);
  if (own.length) {
    const err = new Error(
      `${own.map((b) => b.name).join(", ")} already pay${own.length === 1 ? "s" : ""} on ${own.length === 1 ? "its" : "their"} own. Contact us and we'll move ${own.length === 1 ? "it" : "them"} onto the group invoice.`,
    );
    err.statusCode = 409;
    err.errorCode = "BUILDING_PAYS_SEPARATELY";
    throw err;
  }
  const trialDays = groupTrialDays(group, buildings, interval);
  const metadata = { groupId: String(group._id), plan, interval, ...(trialDays ? { cardTrial: String(trialDays) } : {}) };
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    line_items: [
      {
        price_data: { currency: "usd", product_data: { name: priceName(plan) }, unit_amount: quote.each, recurring: { interval } },
        quantity: quote.buildings,
      },
    ],
    client_reference_id: `group:${group._id}`,
    metadata,
    ...(group.billing?.stripeCustomerId
      ? { customer: group.billing.stripeCustomerId }
      : email
        ? { customer_email: email }
        : {}),
    subscription_data: { metadata, ...(trialDays ? { trial_period_days: trialDays } : {}) },
    success_url: `${frontendUrl()}/group?tab=billing&billing=success`,
    cancel_url: `${frontendUrl()}/group?tab=billing&billing=cancel`,
  });
  return { url: session.url, quote, trialDays };
}

/** Billing fields from a Stripe subscription (pure). */
function billingFromSubscription(subscription, meta = {}) {
  const item = subscription.items?.data?.[0];
  const m = { ...(subscription.metadata || {}), ...meta };
  const status = subscription.status === "incomplete_expired" ? "canceled" : subscription.status;
  return {
    plan: PAID_PLAN_KEYS.includes(m.plan) ? m.plan : null,
    interval: ["month", "year"].includes(m.interval) ? m.interval : item?.price?.recurring?.interval || null,
    status: ["trialing", "active", "past_due", "canceled"].includes(status) ? status : "inactive",
    stripeSubscriptionId: status === "canceled" ? null : subscription.id,
    stripePriceId: item?.price?.id || null,
    quantity: item?.quantity || 0,
  };
}

/** Saves billing on the group and copies the plan to its buildings. */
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
    const subscription = await stripe.subscriptions.retrieve(object.subscription);
    await saveGroupBilling(groupId, {
      ...billingFromSubscription(subscription, object.metadata),
      stripeCustomerId: object.customer || null,
      billingEmail: object.customer_details?.email || object.customer_email || null,
      ...(object.metadata?.cardTrial ? { trialUsedAt: new Date() } : {}),
    });
    console.log(`✅ Group ${groupId} subscribed (${object.metadata?.plan})`);
    return true;
  }
  if (type === "customer.subscription.updated" || type === "customer.subscription.deleted") {
    const group = await Group.findOne({ "billing.stripeSubscriptionId": object.id }).select("_id").lean();
    if (!group) return Boolean(object.metadata?.groupId);
    const sub = type === "customer.subscription.deleted" ? { ...object, status: "canceled" } : object;
    await saveGroupBilling(group._id, billingFromSubscription(sub));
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
 * After a building is added or removed: the subscription's quantity (and
 * the per-building price, if the volume tier changed) follow the count.
 * Prorated by Stripe. No-op when the group doesn't pay through Stripe.
 */
async function syncGroupQuantity(groupId) {
  const group = await Group.findById(groupId);
  const b = group?.billing;
  if (!b?.stripeSubscriptionId || !PAID_STATUSES.includes(b.status) || !b.plan) return { synced: false };
  const count = await Tenant.countDocuments({ groupId });
  // Paid for more than they've set up yet: nothing to change.
  if (count <= (b.quantity || 0)) return { synced: false, reason: "within_paid" };
  const quote = groupPrice({ plan: b.plan, interval: b.interval || "month", buildings: count });
  const subscription = await stripe.subscriptions.retrieve(b.stripeSubscriptionId);
  const item = subscription.items?.data?.[0];
  if (!item) return { synced: false };
  const update = { id: item.id, quantity: quote.buildings };
  if (item.price?.unit_amount !== quote.each) {
    const price = await stripe.prices.create({
      currency: "usd",
      unit_amount: quote.each,
      recurring: { interval: quote.interval },
      product_data: { name: priceName(b.plan) },
      metadata: { plan: b.plan, interval: quote.interval, perBuilding: "true" },
    });
    update.price = price.id;
  }
  await stripe.subscriptions.update(b.stripeSubscriptionId, { items: [update], proration_behavior: "create_prorations" });
  await saveGroupBilling(groupId, { quantity: quote.buildings, ...(update.price ? { stripePriceId: update.price } : {}) });
  return { synced: true, quote };
}

/** Stripe's billing portal for the group's customer. */
async function groupPortal(group) {
  if (!group.billing?.stripeCustomerId) {
    const err = new Error("The group has no billing account yet");
    err.statusCode = 400;
    throw err;
  }
  const session = await stripe.billingPortal.sessions.create({
    customer: group.billing.stripeCustomerId,
    return_url: `${frontendUrl()}/group`,
  });
  return { url: session.url };
}

module.exports = {
  groupTrialDays,
  communitiesToBill,
  buildingPlanFields,
  billingFromSubscription,
  ownSubscriptions,
  applyGroupPlan,
  createGroupCheckout,
  handleGroupEvent,
  saveGroupBilling,
  syncGroupQuantity,
  groupPortal,
};
