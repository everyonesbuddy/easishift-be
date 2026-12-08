/**
 * Group roles and pricing (pure: no database).
 *
 * A group role turns into an ordinary building role in each building it
 * covers, so every existing permission check keeps working per building:
 *
 *   group_owner, group_admin → administrator (everything but deleting the
 *                              building or transferring its ownership)
 *   regional                 → regional (runs schedules, staff and labor,
 *                              sees labor costs; no billing or settings)
 *   group_viewer             → viewer
 */
const { PLAN_PRICES, PAID_PLAN_KEYS, PLANS } = require("./plans");

const GROUP_ROLES = Object.freeze({
  group_owner: { label: "Group owner", building: "administrator", manage: true, allBuildings: true },
  group_admin: { label: "Group admin", building: "administrator", manage: true, allBuildings: true },
  regional: { label: "Regional", building: "regional", manage: false, allBuildings: false },
  group_viewer: { label: "Group viewer", building: "viewer", manage: false, allBuildings: false },
});
const GROUP_ROLE_KEYS = Object.keys(GROUP_ROLES);

const id = (v) => String(v?._id || v || "");

/** Whether this membership covers this building (same group, and assigned if limited). */
const coversBuilding = (member, tenant) => {
  if (!member || !tenant?.groupId) return false;
  if (id(member.groupId) !== id(tenant.groupId)) return false;
  const role = GROUP_ROLES[member.role];
  if (!role) return false;
  const limited = !role.allBuildings && Array.isArray(member.tenantIds) && member.tenantIds.length > 0;
  return !limited || member.tenantIds.some((t) => id(t) === id(tenant._id || tenant.id));
};

/** The building role a group membership gives in this building, or null. */
const buildingRoleFor = (member, tenant) =>
  coversBuilding(member, tenant) ? GROUP_ROLES[member.role].building : null;

/**
 * Roles someone has in the building they're looking at.
 * home: the building their account belongs to (its own roles count there).
 * Returns null when they have no way into this building.
 */
const rolesInBuilding = ({ userRoles = [], userTenantId, groupOnly = false, member = null, tenant }) => {
  const home = id(userTenantId) === id(tenant?._id);
  const own = home && !groupOnly ? userRoles : [];
  const fromGroup = buildingRoleFor(member, tenant);
  const roles = [...new Set([...own, ...(fromGroup ? [fromGroup] : [])])];
  if (!home && !fromGroup) return null;
  if (!roles.length) return null;
  return roles;
};

const canManageGroup = (member) => Boolean(member && GROUP_ROLES[member.role]?.manage);

/** The buildings this person can open, from the group's list. */
const buildingsFor = (member, buildings = []) => buildings.filter((b) => coversBuilding(member, b));

// Suggested volume pricing: the more buildings, the less each costs.
const VOLUME_TIERS = Object.freeze([
  { from: 1, off: 0 },
  { from: 3, off: 0.05 },
  { from: 6, off: 0.1 },
  { from: 11, off: 0.15 },
]);

const volumeDiscount = (buildings) =>
  VOLUME_TIERS.reduce((off, t) => (buildings >= t.from ? t.off : off), 0);

/**
 * What a group pays: the plan's price per building, less the volume
 * discount, times the number of buildings. Amounts in cents.
 */
const groupPrice = ({ plan, interval = "month", buildings }) => {
  if (!PAID_PLAN_KEYS.includes(plan) || !PLAN_PRICES[plan]?.[interval]) return null;
  const count = Math.max(1, Number(buildings) || 1);
  const list = PLAN_PRICES[plan][interval];
  const off = volumeDiscount(count);
  const each = Math.round((list * (1 - off)) / 100) * 100; // whole dollars
  return { plan, interval, buildings: count, listEach: list, each, off, total: each * count };
};

/**
 * The plan a community needs for its staff: the smallest whose staff limit
 * fits (Starter 50, Growth 100, Premium 150). Over 150 is still Premium here;
 * bigger than that is an Enterprise conversation.
 */
const suggestPlan = (staff) => {
  const n = Math.max(0, Number(staff) || 0);
  return PAID_PLAN_KEYS.find((k) => n <= PLANS[k].staff) || PAID_PLAN_KEYS[PAID_PLAN_KEYS.length - 1];
};

/** The plan a community is on in its group: chosen, else suggested from its staff (real or estimated). */
const communityPlan = (b = {}) =>
  PAID_PLAN_KEYS.includes(b.groupPlan) ? b.groupPlan : suggestPlan(Math.max(Number(b.activeStaff) || 0, Number(b.estimatedStaff) || 0));

/**
 * What a group pays when each community is on its own plan: one line per
 * plan (quantity = communities on it), each at the plan's price less the
 * volume discount for the group's total number of communities. Cents.
 */
const priceGroupPlans = ({ plans = [], interval = "month" }) => {
  const valid = plans.filter((p) => PAID_PLAN_KEYS.includes(p));
  const count = valid.length;
  const off = volumeDiscount(count);
  const lines = PAID_PLAN_KEYS.map((plan) => {
    const quantity = valid.filter((p) => p === plan).length;
    const listEach = PLAN_PRICES[plan][interval];
    const each = Math.round((listEach * (1 - off)) / 100) * 100;
    return { plan, quantity, listEach, each, amount: each * quantity };
  }).filter((l) => l.quantity > 0);
  const total = lines.reduce((a, l) => a + l.amount, 0);
  const listTotal = lines.reduce((a, l) => a + l.listEach * l.quantity, 0);
  return { interval, communities: count, off, lines, total, saved: listTotal - total };
};

module.exports = {
  suggestPlan,
  communityPlan,
  priceGroupPlans,
  GROUP_ROLES,
  GROUP_ROLE_KEYS,
  VOLUME_TIERS,
  coversBuilding,
  buildingRoleFor,
  rolesInBuilding,
  canManageGroup,
  buildingsFor,
  volumeDiscount,
  groupPrice,
};
