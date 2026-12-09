/**
 * Groups: one company, several buildings (communities).
 *
 * Every building stays its own workspace. A group adds:
 *  - group people (COO, VP ops, regionals, viewers) who open any building of
 *    the group, or the ones assigned to them, with one login
 *  - a building switcher (POST /groups/switch reopens the session on another building)
 *  - the group overview: every building's day, overtime, budget and
 *    next week in one place, and a Monday group email
 *  - one invoice for the whole group, priced per building
 *
 * Routes: /api/v1/groups
 */
const mongoose = require("mongoose");
const { DateTime } = require("luxon");
const Group = require("../models/groupModel");
const GroupMember = require("../models/groupMemberModel");
const Tenant = require("../models/tenantModel");
const User = require("../models/userModel");
const FacilityPreferences = require("../models/facilityPreferencesModel");
const { GROUP_ROLES, GROUP_ROLE_KEYS, canManageGroup, VOLUME_TIERS, suggestPlan, communityPlan } = require("../config/groups");
const { hasPermission } = require("../config/authorization");
const { FACILITY_TYPES } = require("../config/facilityPresets");
const { PAID_PLAN_KEYS, PLANS, PLAN_PRICES, getPlan, getEffectivePlanKey } = require("../config/plans");
const { assertLimit } = require("../utils/planLimits");
const { accessTo, buildingsOf, liveGroupId } = require("../utils/groupAccess");
const { loadGroupOverview, sendGroupReport } = require("../utils/groupReport");
const groupBilling = require("../utils/groupBilling");
const float = require("../utils/float");
const { copySettings, PARTS } = require("../utils/copySettings");
const { createPasswordSetupLink, getPasswordSetupValidityText } = require("../utils/passwordLinks");
const { sendEmail } = require("../utils/sendEmail");
const { escapeHtml } = require("../utils/notify");
const { signToken, sendTokenResponse } = require("./authController");

const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
const clean = (v, n = 120) => (typeof v === "string" ? v.trim().slice(0, n) : "");
const fail = (res, status, message, errorCode) => res.status(status).json({ message, ...(errorCode ? { errorCode } : {}) });

/** The signed-in person's group membership, or a 403. */
const requireMember = (req, res) => {
  if (!req.groupMember) {
    fail(res, 403, "You're not part of a group", "NOT_IN_GROUP");
    return null;
  }
  return req.groupMember;
};
const requireManager = (req, res) => {
  const m = requireMember(req, res);
  if (!m) return null;
  if (!canManageGroup(m)) {
    fail(res, 403, "Only group owners and admins can do this");
    return null;
  }
  return m;
};

/**
 * Group billing for the billing tab: every community with its staff and plan
 * (chosen or suggested), what the invoice is (or would be), list prices and
 * discount tiers so the page can show the effect of a change before it's made.
 */
const billingView = (group, communities) => {
  const covered = groupBilling.onGroupInvoice(communities);
  const coveredIds = new Set(covered.map((b) => String(b._id)));
  return {
    status: group.billing?.status || "inactive",
    interval: group.billing?.interval || null,
    hasAccount: Boolean(group.billing?.stripeCustomerId),
    plannedCommunities: Math.max(communities.length, Number(group.plannedCommunities) || 0),
    // Card trial on the first group checkout, by interval (0 = none).
    trialDays: { month: groupBilling.groupTrialDays(group, communities, "month"), year: groupBilling.groupTrialDays(group, communities, "year") },
    communities: communities.map((b) => ({
      _id: b._id,
      name: b.name,
      activeStaff: b.activeStaff,
      estimatedStaff: b.estimatedStaff ?? null,
      plan: communityPlan(b),
      chosen: PAID_PLAN_KEYS.includes(b.groupPlan),
      suggested: suggestPlan(Math.max(b.activeStaff || 0, b.estimatedStaff || 0)),
      paysOnItsOwn: !coveredIds.has(String(b._id)),
    })),
    quote: { month: groupBilling.quoteFor(covered, "month"), year: groupBilling.quoteFor(covered, "year") },
    plans: PAID_PLAN_KEYS.map((key) => ({ key, label: PLANS[key].label, staff: PLANS[key].staff, month: PLAN_PRICES[key].month, year: PLAN_PRICES[key].year })),
    tiers: VOLUME_TIERS,
  };
};

const LEADER_ROLES = ["owner", "administrator"];
const roleOf = (u) => (u.roles?.length ? u.roles : [u.role]).find((r) => LEADER_ROLES.includes(r)) || null;

/** Each community's own owner/administrators (not group people), by community. */
async function leadersOf(tenantIds) {
  const users = await User.find({
    tenantId: { $in: tenantIds },
    loginEnabled: true,
    groupOnly: { $ne: true },
    status: { $ne: "archived" },
    $or: [{ roles: { $in: LEADER_ROLES } }, { role: { $in: LEADER_ROLES } }],
  })
    .select("tenantId name email roles role +passwordHash")
    .sort({ createdAt: 1 })
    .lean();
  const out = new Map();
  for (const u of users) {
    const key = String(u.tenantId);
    if (!out.has(key)) out.set(key, []);
    out.get(key).push({ _id: u._id, name: u.name, email: u.email, role: roleOf(u), invitePending: !u.passwordHash });
  }
  return out;
}

/**
 * GET /groups/me
 * The group, my role, and the buildings I can open. For a building that
 * isn't in a group: { group: null, canCreate }.
 */
exports.getMine = async (req, res, next) => {
  try {
    const m = req.groupMember;
    if (!m) {
      const tenant = await Tenant.findById(req.tenantId).select("groupId").lean();
      const groupId = await liveGroupId(tenant);
      return res.json({
        group: null,
        canCreate: !groupId && hasPermission(req.user, "tenant.settings"),
        currentTenantId: req.tenantId,
      });
    }
    const [group, buildings, all] = await Promise.all([
      Group.findById(m.groupId).lean(),
      buildingsOf(m),
      Tenant.countDocuments({ groupId: m.groupId }),
    ]);
    const leaders = await leadersOf(buildings.map((b) => b._id));
    res.json({
      group: { _id: group._id, name: group.name, mondayReport: group.mondayReport?.enabled !== false },
      role: m.role,
      roleLabel: GROUP_ROLES[m.role]?.label || m.role,
      title: m.title || "",
      canManage: canManageGroup(m),
      buildings: buildings.map((b) => ({
        _id: b._id,
        name: b.name,
        facilityType: b.facilityType,
        setupDone: Boolean(b.setupCompletedAt),
        leaders: leaders.get(String(b._id)) || [],
      })),
      totalBuildings: all,
      currentTenantId: req.tenantId,
      billing: canManageGroup(m) ? billingView(group, await groupBilling.communitiesOf(m.groupId)) : null,
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /groups { name, title? }
 * Turns this building into the first building of a new group, with me as
 * group owner (the upgrade path for a customer that grows).
 */
exports.createGroup = async (req, res, next) => {
  try {
    const name = clean(req.body?.name);
    if (!name) return fail(res, 400, "Group name is required");
    if (!hasPermission(req.user, "tenant.settings")) return fail(res, 403, "Only the owner or an admin can create a group");
    if (req.groupMember) return fail(res, 409, "You're already part of a group", "ALREADY_IN_GROUP");
    const tenant = await Tenant.findById(req.tenantId);
    if (await liveGroupId(tenant)) return fail(res, 409, "This community is already in a group", "ALREADY_IN_GROUP");

    const group = await Group.create({ name, createdBy: req.user._id });
    try {
      await GroupMember.create({ groupId: group._id, userId: req.user._id, role: "group_owner", title: clean(req.body?.title, 80) });
      tenant.groupId = group._id;
      await tenant.save();
    } catch (err) {
      await Promise.all([Group.deleteOne({ _id: group._id }), GroupMember.deleteMany({ groupId: group._id })]);
      if (err?.code === 11000) return fail(res, 409, "You're already part of a group", "ALREADY_IN_GROUP");
      throw err;
    }
    res.status(201).json({ group: { _id: group._id, name: group.name }, role: "group_owner" });
  } catch (err) {
    next(err);
  }
};

/** PATCH /groups { name?, mondayReport? } */
exports.updateGroup = async (req, res, next) => {
  try {
    const m = requireManager(req, res);
    if (!m) return;
    const set = {};
    if (req.body?.name !== undefined) {
      const name = clean(req.body.name);
      if (!name) return fail(res, 400, "Group name is required");
      set.name = name;
    }
    if (typeof req.body?.mondayReport === "boolean") set["mondayReport.enabled"] = req.body.mondayReport;
    const group = await Group.findByIdAndUpdate(m.groupId, { $set: set }, { new: true }).lean();
    res.json({ group: { _id: group._id, name: group.name, mondayReport: group.mondayReport?.enabled !== false } });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /groups/switch { tenantId }
 * Reopens my session on another building of the group.
 */
exports.switchBuilding = async (req, res, next) => {
  try {
    const tenantId = String(req.body?.tenantId || "");
    if (!mongoose.isValidObjectId(tenantId)) return fail(res, 400, "tenantId is required");
    const user = await User.findById(req.user._id);
    const access = await accessTo(user, tenantId);
    if (!access) return fail(res, 403, "You don't have access to that community");
    const tenant = await Tenant.findById(tenantId).select("name").lean();
    const token = signToken(user._id, access.roles, tenantId);
    sendTokenResponse(res, token, { tenant: { _id: tenantId, name: tenant?.name || "" }, roles: access.roles });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /groups/buildings { name, facilityType?, timezone? }
 * Adds a new building to the group. It starts empty; whoever opens it next
 * goes through the usual setup (roles, shifts, weekly needs, staff).
 * Billing follows: on the group invoice if the group pays, Free otherwise.
 */
exports.addBuilding = async (req, res, next) => {
  try {
    const m = requireManager(req, res);
    if (!m) return;
    const name = clean(req.body?.name);
    if (!name) return fail(res, 400, "Community name is required");
    const facilityType = FACILITY_TYPES.includes(req.body?.facilityType) ? req.body.facilityType : null;
    const current = await Tenant.findById(req.tenantId).select("email termsVersion").lean();
    const currentPrefs = await FacilityPreferences.findOne({ tenantId: req.tenantId }).select("facilityTimezone").lean();
    const timezone = clean(req.body?.timezone, 60) || currentPrefs?.facilityTimezone || "UTC";
    if (!DateTime.local().setZone(timezone).isValid) return fail(res, 400, `Invalid timezone '${timezone}'`, "INVALID_TIMEZONE");

    const group = await Group.findById(m.groupId).lean();
    // Its plan on the group invoice: chosen, or suggested from roughly how many staff it has.
    const estimatedStaff = Number.isFinite(Number(req.body?.estimatedStaff)) && req.body?.estimatedStaff !== "" && req.body?.estimatedStaff !== null
      ? Math.max(0, Math.min(5000, Math.round(Number(req.body.estimatedStaff))))
      : null;
    const groupPlan = PAID_PLAN_KEYS.includes(req.body?.plan) ? req.body.plan : suggestPlan(estimatedStaff || 0);
    const plan = groupBilling.buildingPlanFields(group.billing, groupPlan);
    const tenant = await Tenant.create({
      name,
      email: req.user.email || current?.email,
      facilityType,
      groupId: m.groupId,
      termsAccepted: true,
      termsVersion: current?.termsVersion || "1.0",
      termsAcceptedAt: new Date(),
      groupPlan,
      estimatedStaff,
      ...(plan.billedByGroup ? plan : {}),
    });
    try {
      await FacilityPreferences.create({ tenantId: tenant._id, facilityTimezone: timezone, facilityTimezoneConfirmed: true, unitAreas: [] });
    } catch (err) {
      await Tenant.deleteOne({ _id: tenant._id });
      throw err;
    }
    // The group invoice grows by one (prorated). Best-effort: billing can be fixed later.
    const sync = await groupBilling.syncGroupQuantity(m.groupId).catch((err) => {
      console.error(`Group ${m.groupId}: quantity sync failed:`, err?.message || err);
      return { synced: false, error: true };
    });
    res.status(201).json({ building: { _id: tenant._id, name: tenant.name, facilityType: tenant.facilityType, setupDone: false, plan: groupPlan }, billing: sync });
  } catch (err) {
    next(err);
  }
};

/** PATCH /groups/buildings/:id { name } */
exports.renameBuilding = async (req, res, next) => {
  try {
    const m = requireManager(req, res);
    if (!m) return;
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, "Community not found");
    const set = {};
    if (req.body?.name !== undefined) {
      const name = clean(req.body.name);
      if (!name) return fail(res, 400, "Community name is required");
      set.name = name;
    }
    if (req.body?.plan !== undefined) {
      if (!PAID_PLAN_KEYS.includes(req.body.plan)) return fail(res, 400, `plan must be one of: ${PAID_PLAN_KEYS.join(", ")}`);
      set.groupPlan = req.body.plan;
    }
    if (req.body?.estimatedStaff !== undefined) {
      const n = Number(req.body.estimatedStaff);
      set.estimatedStaff = req.body.estimatedStaff === null || req.body.estimatedStaff === "" || !Number.isFinite(n) ? null : Math.max(0, Math.min(5000, Math.round(n)));
    }
    if (!Object.keys(set).length) return fail(res, 400, "Nothing to change");
    const before = await Tenant.findOne({ _id: req.params.id, groupId: m.groupId }).select("groupPlan").lean();
    if (!before) return fail(res, 404, "Community not found");
    const tenant = await Tenant.findOneAndUpdate({ _id: req.params.id, groupId: m.groupId }, { $set: set }, { new: true }).lean();
    // A new plan: the invoice follows right away (prorated), and so do the community's limits.
    let billing = null;
    if (set.groupPlan && set.groupPlan !== before.groupPlan) {
      try {
        billing = await groupBilling.syncGroupBilling(m.groupId);
      } catch (err) {
        // The invoice couldn't follow: put the plan back so what they pay and what they get match.
        console.error(`Group ${m.groupId}: plan change sync failed:`, err?.message || err);
        await Tenant.updateOne({ _id: tenant._id }, { $set: { groupPlan: before.groupPlan ?? null } });
        return fail(res, 502, "Couldn't update the group's invoice, so the plan wasn't changed. Try again in a minute.");
      }
    }
    res.json({ building: { _id: tenant._id, name: tenant.name, plan: tenant.groupPlan, estimatedStaff: tenant.estimatedStaff ?? null }, billing });
  } catch (err) {
    next(err);
  }
};

const COMMUNITY_ROLES = ["administrator", "scheduler", "viewer"];
const COMMUNITY_ROLE_LABEL = { administrator: "an administrator", scheduler: "a scheduler", viewer: "a viewer" };

/**
 * POST /groups/buildings/:id/invite { name, email, role? }
 * Invites a community's own leader (an Executive Director as administrator,
 * by default) from the group page, without switching to that community.
 * They sign in to that community only and can invite its schedulers and
 * viewers and add its staff themselves.
 */
exports.inviteToBuilding = async (req, res, next) => {
  try {
    const m = requireManager(req, res);
    if (!m) return;
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, "Community not found");
    const tenant = await Tenant.findOne({ _id: req.params.id, groupId: m.groupId });
    if (!tenant) return fail(res, 404, "Community not found");
    const name = clean(req.body?.name, 80);
    const email = clean(req.body?.email, 200).toLowerCase();
    const role = String(req.body?.role || "administrator").toLowerCase();
    if (!name || !isEmail(email)) return fail(res, 400, "Name and a valid email are required");
    if (!COMMUNITY_ROLES.includes(role)) return fail(res, 400, "role must be administrator, scheduler or viewer");

    const existing = await User.findOne({ email, loginEnabled: true }).select("tenantId").lean();
    if (existing) {
      return fail(
        res,
        409,
        String(existing.tenantId) === String(tenant._id)
          ? `This person is already on ${tenant.name}'s team`
          : "This email already has a WiserShifts account (one community per login). Use a different email, or add them under Group people.",
        "EMAIL_IN_USE",
      );
    }
    // Admins and schedulers take one of the community's scheduler seats; viewers are free.
    if (role !== "viewer") {
      await assertLimit({ tenantId: tenant._id, plan: getPlan(getEffectivePlanKey(tenant)) }, "schedulers");
    }

    const member = await User.create({ tenantId: tenant._id, name, email, loginEnabled: true, role, roles: [role], status: "active" });
    let inviteSent = false;
    try {
      const link = await createPasswordSetupLink(req, member);
      const inviter = req.user.name || "Your team";
      const html = `<p>Hi ${escapeHtml(name)},</p>
        <p>${escapeHtml(inviter)} invited you to <strong>${escapeHtml(tenant.name)}</strong> on WiserShifts as ${COMMUNITY_ROLE_LABEL[role]}.</p>
        ${role === "administrator" ? "<p>You'll run this community's schedule: add your staff, invite your schedulers, and publish the week.</p>" : ""}
        <p>Set your password to get started (${getPasswordSetupValidityText()}):</p>
        <p><a href="${link}">${link}</a></p>`;
      const r = await sendEmail(email, `${inviter} invited you to ${tenant.name}`, html, null, { tenantId: tenant._id });
      inviteSent = Boolean(r?.success);
    } catch (err) {
      console.error("Community invite email failed:", err?.message || err);
    }
    res.status(201).json({ _id: member._id, name, email, role, tenantId: tenant._id, invitePending: true, inviteSent });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ message: err.message, errorCode: err.errorCode, details: err.details });
    next(err);
  }
};

/**
 * DELETE /groups/buildings/:id
 * Takes a community out of the group (it was sold, closed or split off). It
 * stays its own facility with everything in it; its line comes off the group
 * invoice (prorated credit) and it's on Free until its owner or administrator
 * picks a plan. Its own team keeps their logins; group people lose access.
 */
exports.removeBuilding = async (req, res, next) => {
  try {
    const m = requireManager(req, res);
    if (!m) return;
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, "Community not found");
    const out = await groupBilling.removeFromGroup(m.groupId, req.params.id);
    const removedId = new mongoose.Types.ObjectId(req.params.id);
    // Group people limited to just that community have nothing left in the group.
    const onlyThere = await GroupMember.find({ groupId: m.groupId, tenantIds: [removedId] }).select("userId").lean();
    if (onlyThere.length) {
      await GroupMember.deleteMany({ _id: { $in: onlyThere.map((x) => x._id) } });
      await User.updateMany({ _id: { $in: onlyThere.map((x) => x.userId) }, groupOnly: true }, { $set: { status: "archived" } });
    }
    await GroupMember.updateMany({ groupId: m.groupId }, { $pull: { tenantIds: removedId } });
    // Group-only logins based in that community move to one still in the group.
    const stay = await Tenant.findOne({ groupId: m.groupId }).sort({ createdAt: 1 }).select("_id").lean();
    if (stay) await User.updateMany({ tenantId: removedId, groupOnly: true, status: { $ne: "archived" } }, { $set: { tenantId: stay._id } });
    // If I was in the community I removed, my session moves to one still in the group.
    const reopen = String(req.tenantId) === String(removedId) && stay ? String(stay._id) : null;
    res.json({ ...out, groupPeopleRemoved: onlyThere.length, reopenTenantId: reopen });
  } catch (err) {
    if (err.statusCode) return fail(res, err.statusCode, err.message, err.errorCode);
    console.error("Removing a community from its group failed:", err?.message || err);
    return fail(res, 502, "Couldn't update the group's invoice, so the community is still in the group. Try again in a minute.");
  }
};

/**
 * POST /groups/close (group owner)
 * Closes the group when one community is left: it becomes a single facility
 * again. A paying group's subscription becomes that community's own (same
 * card and billing date, its plan's normal price). Group-only logins are
 * switched off; the community's own team keeps theirs.
 */
exports.closeGroup = async (req, res, next) => {
  try {
    const m = requireMember(req, res);
    if (!m) return;
    if (m.role !== "group_owner") return fail(res, 403, "Only the group owner can close the group");
    const buildings = await Tenant.find({ groupId: m.groupId }).select("name groupPlan").lean();
    if (buildings.length !== 1) {
      return fail(res, 409, `The group still has ${buildings.length} communities. Remove all but one first (each stays its own facility).`, "MORE_THAN_ONE");
    }
    const last = buildings[0];
    // Someone has to run it after: an owner or administrator of its own.
    const leaders = await User.countDocuments({
      tenantId: last._id,
      loginEnabled: true,
      groupOnly: { $ne: true },
      status: { $ne: "archived" },
      $or: [{ roles: { $in: ["owner", "administrator"] } }, { role: { $in: ["owner", "administrator"] } }],
    });
    if (!leaders) {
      return fail(res, 409, `${last.name} has no administrator of its own. Invite one (Communities → Invite administrator) first, so someone can run it after the group closes.`, "NO_ADMIN");
    }
    const group = await Group.findById(m.groupId).lean();
    let billing = { handedBack: false };
    try {
      billing = await groupBilling.handBackSubscription(group, last);
    } catch (err) {
      console.error("Closing a group: handing back the subscription failed:", err?.message || err);
      return fail(res, 502, "Couldn't move the group's subscription back to the community, so nothing changed. Try again in a minute.");
    }
    const set = { groupId: null, groupPlan: null, estimatedStaff: null };
    if (!billing.handedBack) Object.assign(set, { billedByGroup: false, ...(group.billing?.status && group.billing.status !== "inactive" ? { plan: "free", subscriptionStatus: "inactive", billingInterval: null } : {}) });
    await Tenant.updateOne({ _id: last._id }, { $set: set });
    const members = await GroupMember.find({ groupId: m.groupId }).select("userId").lean();
    await User.updateMany({ _id: { $in: members.map((x) => x.userId) }, groupOnly: true }, { $set: { status: "archived" } });
    await GroupMember.deleteMany({ groupId: m.groupId });
    await Group.deleteOne({ _id: m.groupId });
    res.json({ closed: true, community: { _id: last._id, name: last.name }, billing });
  } catch (err) {
    next(err);
  }
};

/** GET /groups/overview — the group dashboard (buildings I can open). */
exports.getOverview = async (req, res, next) => {
  try {
    const m = requireMember(req, res);
    if (!m) return;
    const buildings = await buildingsOf(m, "name facilityType setupCompletedAt groupId");
    const includeCosts = m.role !== "group_viewer";
    const [overview, week] = await Promise.all([
      loadGroupOverview(buildings, { includeCosts }),
      float.groupWeekStats(m.groupId).catch((err) => {
        console.error("Group overview: week stats failed:", err?.message || err);
        return null;
      }),
    ]);
    // Overtime only the group can see: one person, several buildings.
    const mine = new Set(buildings.map((b) => String(b._id)));
    const cross = (week?.crossOvertime || []).filter((p) => p.buildings.some((b) => mine.has(String(b._id))));
    for (const p of cross) {
      overview.attention.push({
        kind: "cross_overtime",
        severity: "medium",
        text: `${p.name} is at ${p.totalHours} h across ${p.buildings.length} communities`,
        detail: `${p.buildings.map((b) => `${b.hours} h at ${b.name}`).join(", ")}. No single community sees the overtime.`,
        buildingId: p.buildings[0]._id,
        building: p.buildings[0].name,
      });
    }
    const SEV = { high: 0, medium: 1, low: 2 };
    overview.attention.sort((a, b) => SEV[a.severity] - SEV[b.severity] || a.building.localeCompare(b.building));
    res.json({
      ...overview,
      float: week ? { willing: week.willing, floatShifts: week.floatShifts, floatHours: week.floatHours } : null,
      crossOvertime: cross,
      includeCosts,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    next(err);
  }
};

/** POST /groups/report/send — the Monday group email, now, to me. */
exports.sendReportNow = async (req, res, next) => {
  try {
    const m = requireManager(req, res);
    if (!m) return;
    const group = await Group.findById(m.groupId).lean();
    const result = await sendGroupReport(group, { force: true, to: req.user.email });
    res.json(result);
  } catch (err) {
    next(err);
  }
};

// ---------- group people ----------

const memberView = (gm, user) => ({
  _id: gm._id,
  userId: gm.userId,
  name: user?.name || "",
  email: user?.email || "",
  role: gm.role,
  roleLabel: GROUP_ROLES[gm.role]?.label || gm.role,
  title: gm.title || "",
  tenantIds: gm.tenantIds || [],
  invitePending: user ? !user.passwordHash : false,
});

/** GET /groups/members */
exports.listMembers = async (req, res, next) => {
  try {
    const m = requireMember(req, res);
    if (!m) return;
    const members = await GroupMember.find({ groupId: m.groupId }).sort({ createdAt: 1 }).lean();
    const users = await User.find({ _id: { $in: members.map((x) => x.userId) } }).select("name email +passwordHash").lean();
    const byId = new Map(users.map((u) => [String(u._id), u]));
    res.json(members.map((gm) => memberView(gm, byId.get(String(gm.userId)))));
  } catch (err) {
    next(err);
  }
};

/** Checks a role + building list sent by a group manager. */
const readRoleAndBuildings = async (req, m) => {
  const role = String(req.body?.role || "");
  if (!GROUP_ROLE_KEYS.includes(role) || role === "group_owner") {
    return { error: "role must be group_admin, regional or group_viewer" };
  }
  if (role === "group_admin" && m.role !== "group_owner") return { error: "Only the group owner can add group admins" };
  const ids = Array.isArray(req.body?.tenantIds) ? req.body.tenantIds.map(String).filter((x) => mongoose.isValidObjectId(x)) : [];
  const valid = ids.length ? await Tenant.find({ _id: { $in: ids }, groupId: m.groupId }).select("_id").lean() : [];
  if (valid.length !== ids.length) return { error: "Some of those communities aren't in this group" };
  return { role, tenantIds: GROUP_ROLES[role].allBuildings ? [] : valid.map((t) => t._id) };
};

/**
 * POST /groups/members { name, email, role, title?, tenantIds? }
 * Adds someone at the group level. If they already have an account in one
 * of the group's buildings, they keep it and gain the group role; otherwise
 * an account is made and they get an email to set their password.
 */
exports.addMember = async (req, res, next) => {
  try {
    const m = requireManager(req, res);
    if (!m) return;
    const name = clean(req.body?.name, 80);
    const email = clean(req.body?.email, 200).toLowerCase();
    if (!name || !isEmail(email)) return fail(res, 400, "Name and a valid email are required");
    const parsed = await readRoleAndBuildings(req, m);
    if (parsed.error) return fail(res, 400, parsed.error);

    let user = await User.findOne({ email, loginEnabled: true });
    let created = false;
    if (user) {
      const home = await Tenant.findById(user.tenantId).select("groupId").lean();
      if (String(home?.groupId || "") !== String(m.groupId)) {
        return fail(res, 409, "This email already has a WiserShifts account outside this group", "EMAIL_IN_USE");
      }
      if (await GroupMember.exists({ userId: user._id })) return fail(res, 409, "This person is already in the group", "ALREADY_IN_GROUP");
    } else {
      user = await User.create({
        tenantId: req.tenantId,
        name,
        email,
        loginEnabled: true,
        groupOnly: true,
        role: "viewer",
        roles: [],
        status: "active",
      });
      created = true;
    }
    let gm;
    try {
      gm = await GroupMember.create({ groupId: m.groupId, userId: user._id, role: parsed.role, tenantIds: parsed.tenantIds, title: clean(req.body?.title, 80) });
    } catch (err) {
      if (created) await User.deleteOne({ _id: user._id });
      throw err;
    }

    const group = await Group.findById(m.groupId).select("name").lean();
    const label = GROUP_ROLES[parsed.role].label.toLowerCase();
    let inviteSent = false;
    try {
      const appUrl = String(process.env.FRONTEND_URL || "").replace(/\/+$/, "");
      const link = created ? await createPasswordSetupLink(req, user) : appUrl;
      const html = created
        ? `<p>Hi ${escapeHtml(name)},</p><p>${escapeHtml(req.user.name || "Your team")} added you to <strong>${escapeHtml(group.name)}</strong> on WiserShifts as ${escapeHtml(label)}.</p><p>Set your password to get started (${getPasswordSetupValidityText()}):</p><p><a href="${link}">${link}</a></p>`
        : `<p>Hi ${escapeHtml(user.name || name)},</p><p>${escapeHtml(req.user.name || "Your team")} gave you ${escapeHtml(label)} access to every community you cover in <strong>${escapeHtml(group.name)}</strong>. Sign in as usual and use the community switcher.</p>${link ? `<p><a href="${link}">Open WiserShifts</a></p>` : ""}`;
      const r = await sendEmail(email, `${req.user.name || "Your team"} added you to ${group.name}`, html, null, { tenantId: req.tenantId });
      inviteSent = Boolean(r?.success);
    } catch (err) {
      console.error("Group invite email failed:", err?.message || err);
    }
    const fresh = await User.findById(user._id).select("name email +passwordHash").lean();
    res.status(201).json({ ...memberView(gm.toObject(), fresh), inviteSent });
  } catch (err) {
    next(err);
  }
};

/** PATCH /groups/members/:id { role?, title?, tenantIds? } */
exports.updateMember = async (req, res, next) => {
  try {
    const m = requireManager(req, res);
    if (!m) return;
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, "Not found");
    const gm = await GroupMember.findOne({ _id: req.params.id, groupId: m.groupId });
    if (!gm) return fail(res, 404, "Not found");
    if (gm.role === "group_owner") return fail(res, 400, "The group owner's role can't be changed here");
    if (gm.role === "group_admin" && m.role !== "group_owner") return fail(res, 403, "Only the group owner can change a group admin");
    if (req.body?.role !== undefined || req.body?.tenantIds !== undefined) {
      const parsed = await readRoleAndBuildings({ body: { role: req.body?.role ?? gm.role, tenantIds: req.body?.tenantIds ?? gm.tenantIds } }, m);
      if (parsed.error) return fail(res, 400, parsed.error);
      gm.role = parsed.role;
      gm.tenantIds = parsed.tenantIds;
    }
    if (req.body?.title !== undefined) gm.title = clean(req.body.title, 80);
    await gm.save();
    const user = await User.findById(gm.userId).select("name email +passwordHash").lean();
    res.json(memberView(gm.toObject(), user));
  } catch (err) {
    next(err);
  }
};

/**
 * DELETE /groups/members/:id
 * Removes the group role. A group-only account (no role in any building of
 * its own) is archived so it can't sign in; others keep their own building.
 */
exports.removeMember = async (req, res, next) => {
  try {
    const m = requireManager(req, res);
    if (!m) return;
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, "Not found");
    const gm = await GroupMember.findOne({ _id: req.params.id, groupId: m.groupId });
    if (!gm) return fail(res, 404, "Not found");
    if (gm.role === "group_owner") return fail(res, 400, "The group owner can't be removed");
    if (gm.role === "group_admin" && m.role !== "group_owner") return fail(res, 403, "Only the group owner can remove a group admin");
    await GroupMember.deleteOne({ _id: gm._id });
    await User.updateOne({ _id: gm.userId, groupOnly: true }, { $set: { status: "archived" } });
    res.json({ removed: true });
  } catch (err) {
    next(err);
  }
};

// ---------- float pool ----------

/** The current community must be in a group, and I must run its schedule. */
const requireGroupBuilding = async (req, res) => {
  if (!hasPermission(req.user, "schedule.manage")) {
    fail(res, 403, "Only schedulers can do this");
    return null;
  }
  const tenant = await Tenant.findById(req.tenantId).select("groupId").lean();
  if (!tenant?.groupId) {
    fail(res, 400, "This community isn't part of a group", "NOT_IN_GROUP");
    return null;
  }
  return tenant.groupId;
};

/** GET /groups/float/candidates?coverageId= — sister communities' staff who could take this spot. */
exports.floatCandidates = async (req, res, next) => {
  try {
    const groupId = await requireGroupBuilding(req, res);
    if (!groupId) return;
    res.json(await float.floatCandidates({ tenantId: req.tenantId, groupId, coverageId: req.query.coverageId }));
  } catch (err) {
    if (err.statusCode) return fail(res, err.statusCode, err.message);
    next(err);
  }
};

/** POST /groups/float/assign { coverageId, staffId } — put them on the spot. */
exports.floatAssign = async (req, res, next) => {
  try {
    const groupId = await requireGroupBuilding(req, res);
    if (!groupId) return;
    const out = await float.assignFloat({ tenantId: req.tenantId, groupId, coverageId: req.body?.coverageId, staffId: req.body?.staffId, userId: req.user._id });
    res.status(201).json(out);
  } catch (err) {
    if (err.statusCode) return fail(res, err.statusCode, err.message);
    next(err);
  }
};

/** Buildings whose staff I can mark as floating: group role (not viewer), else my own building. */
const floatBuildings = async (req) => {
  const m = req.groupMember;
  if (m && m.role !== "group_viewer") return (await buildingsOf(m, "name groupId")).map((b) => b._id);
  if (hasPermission(req.user, "staff.manage")) {
    const t = await Tenant.findById(req.tenantId).select("groupId").lean();
    return t?.groupId ? [t._id] : [];
  }
  return [];
};

/** GET /groups/float/pool — staff in my communities and who'll float. */
exports.floatPool = async (req, res, next) => {
  try {
    const ids = await floatBuildings(req);
    if (!ids.length) return fail(res, 403, "Nothing to show here");
    res.json(await float.floatPool(ids));
  } catch (err) {
    next(err);
  }
};

/** POST /groups/float/willing { staffId, willing } — after asking them. */
exports.floatWilling = async (req, res, next) => {
  try {
    const ids = (await floatBuildings(req)).map(String);
    const staffId = String(req.body?.staffId || "");
    if (!mongoose.isValidObjectId(staffId)) return fail(res, 400, "staffId is required");
    const staff = await User.findOne({ _id: staffId, loginEnabled: false, status: "active" }).select("tenantId");
    if (!staff || !ids.includes(String(staff.tenantId))) return fail(res, 404, "Staff member not found");
    const willing = Boolean(req.body?.willing);
    await User.updateOne({ _id: staff._id }, { $set: { "float.willing": willing, "float.setAt": new Date() } });
    res.json({ _id: staff._id, willing });
  } catch (err) {
    next(err);
  }
};

// ---------- group standards ----------

/** POST /groups/copy-settings { fromTenantId, toTenantIds, parts } */
exports.copySettings = async (req, res, next) => {
  try {
    const m = requireManager(req, res);
    if (!m) return;
    const parts = Array.isArray(req.body?.parts) ? req.body.parts.filter((p) => PARTS.includes(p)) : [];
    const toTenantIds = Array.isArray(req.body?.toTenantIds) ? req.body.toTenantIds.map(String).filter((x) => mongoose.isValidObjectId(x)) : [];
    const fromTenantId = String(req.body?.fromTenantId || "");
    if (!mongoose.isValidObjectId(fromTenantId) || !toTenantIds.length || !parts.length) {
      return fail(res, 400, `fromTenantId, toTenantIds and parts (${PARTS.join(", ")}) are required`);
    }
    res.json(await copySettings({ groupId: m.groupId, fromTenantId, toTenantIds, parts, userId: req.user._id }));
  } catch (err) {
    if (err.statusCode) return fail(res, err.statusCode, err.message);
    next(err);
  }
};

// ---------- billing ----------

/** POST /groups/billing/checkout { plan, interval } — one invoice for the group. */
exports.billingCheckout = async (req, res, next) => {
  try {
    const m = requireManager(req, res);
    if (!m) return;
    const group = await Group.findById(m.groupId).lean();
    const out = await groupBilling.createGroupCheckout(group, {
      interval: req.body?.interval || "month",
      email: req.user.email,
    });
    res.json(out);
  } catch (err) {
    if (err.statusCode) return fail(res, err.statusCode, err.message, err.errorCode);
    next(err);
  }
};

/**
 * GET /groups/billing/move-preview?tenantId=
 * A community that pays on its own: what its subscription becomes as the
 * group's invoice (same card and billing date, every community on its plan).
 */
exports.moveBillingPreview = async (req, res, next) => {
  try {
    const m = requireManager(req, res);
    if (!m) return;
    if (!mongoose.isValidObjectId(req.query.tenantId)) return fail(res, 400, "tenantId is required");
    const group = await Group.findById(m.groupId).lean();
    const p = await groupBilling.previewAdoption(group, req.query.tenantId);
    res.json({ community: p.community, interval: p.interval, current: p.current, next: p.next, nextBillingDate: p.nextBillingDate });
  } catch (err) {
    if (err.statusCode) return fail(res, err.statusCode, err.message, err.errorCode);
    next(err);
  }
};

/** POST /groups/billing/move { tenantId } — move it onto the group's invoice. */
exports.moveBilling = async (req, res, next) => {
  try {
    const m = requireManager(req, res);
    if (!m) return;
    const tenantId = String(req.body?.tenantId || "");
    if (!mongoose.isValidObjectId(tenantId)) return fail(res, 400, "tenantId is required");
    const group = await Group.findById(m.groupId).lean();
    res.json(await groupBilling.adoptSubscription(group, tenantId));
  } catch (err) {
    if (err.statusCode) return fail(res, err.statusCode, err.message, err.errorCode);
    console.error("Moving a community onto the group invoice failed:", err?.message || err);
    return fail(res, 502, "Couldn't move it onto the group invoice. Nothing changed: it still pays on its own. Try again, or contact us.");
  }
};

/** POST /groups/billing/portal — Stripe's page for cards and invoices. */
exports.billingPortal = async (req, res, next) => {
  try {
    const m = requireManager(req, res);
    if (!m) return;
    const group = await Group.findById(m.groupId).lean();
    res.json(await groupBilling.groupPortal(group));
  } catch (err) {
    if (err.statusCode) return fail(res, err.statusCode, err.message);
    next(err);
  }
};
