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
const { PLAN_PRICES, PAID_PLAN_KEYS } = require("./plans");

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

module.exports = {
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
