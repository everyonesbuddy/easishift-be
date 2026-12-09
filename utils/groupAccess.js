/**
 * Which buildings a signed-in person can open, and with what roles
 * (database side of config/groups.js).
 */
const Tenant = require("../models/tenantModel");
const GroupMember = require("../models/groupMemberModel");
const Group = require("../models/groupModel");
const { getUserRoles } = require("../config/authorization");
const { rolesInBuilding, buildingsFor } = require("../config/groups");

const membershipOf = (userId) => GroupMember.findOne({ userId }).lean();

/**
 * Roles for `user` in building `tenantId`, or null when they can't open it.
 * Returns { roles, member, tenant } (tenant: { _id, groupId }).
 */
async function accessTo(user, tenantId, { member } = {}) {
  if (!user || !tenantId) return null;
  const m = member !== undefined ? member : await liveMembership(await membershipOf(user._id));
  const home = String(user.tenantId) === String(tenantId);
  if (home && !m) {
    const roles = user.groupOnly ? [] : getUserRoles(user);
    return roles.length ? { roles, member: null, tenant: { _id: tenantId } } : null;
  }
  const tenant = await Tenant.findById(tenantId).select("groupId").lean();
  if (!tenant) return null;
  const roles = rolesInBuilding({
    userRoles: getUserRoles(user),
    userTenantId: user.tenantId,
    groupOnly: user.groupOnly,
    member: m,
    tenant,
  });
  return roles ? { roles, member: m, tenant } : null;
}

/** Every building in the person's group they can open (name order). */
async function buildingsOf(member, select = "name facilityType groupId setupCompletedAt") {
  if (!member) return [];
  const all = await Tenant.find({ groupId: member.groupId }).select(select).sort({ name: 1 }).lean();
  return buildingsFor(member, all);
}

/**
 * The building to open on sign-in: home if they can open it, else the first
 * building their group role covers (a regional limited to other buildings).
 */
async function landingTenantId(user) {
  const member = await membershipOf(user._id);
  if (await accessTo(user, user.tenantId, { member })) return user.tenantId;
  const [first] = await buildingsOf(member, "name groupId");
  return first ? first._id : null;
}

/**
 * A community whose group no longer exists (removed by hand) is a single
 * facility again: clear the stale link. Returns the groupId if the group is
 * real, else null.
 */
async function liveGroupId(tenant) {
  if (!tenant?.groupId) return null;
  if (await Group.exists({ _id: tenant.groupId })) return tenant.groupId;
  await Tenant.updateOne({ _id: tenant._id, groupId: tenant.groupId }, { $set: { groupId: null, groupPlan: null, billedByGroup: false } });
  return null;
}

/** A membership whose group no longer exists is removed. */
async function liveMembership(member) {
  if (!member) return null;
  if (await Group.exists({ _id: member.groupId })) return member;
  await GroupMember.deleteOne({ _id: member._id });
  return null;
}

module.exports = { membershipOf, accessTo, buildingsOf, landingTenantId, liveGroupId, liveMembership };
