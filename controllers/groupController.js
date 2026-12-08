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
const { GROUP_ROLES, GROUP_ROLE_KEYS, canManageGroup, groupPrice, VOLUME_TIERS } = require("../config/groups");
const { hasPermission } = require("../config/authorization");
const { FACILITY_TYPES } = require("../config/facilityPresets");
const { PAID_PLAN_KEYS } = require("../config/plans");
const { accessTo, buildingsOf } = require("../utils/groupAccess");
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

const billingView = (group, count) => ({
  plan: group.billing?.plan || null,
  interval: group.billing?.interval || null,
  status: group.billing?.status || "inactive",
  hasAccount: Boolean(group.billing?.stripeCustomerId),
  quantity: group.billing?.quantity || 0,
  // What each plan would cost for this many buildings.
  quotes: PAID_PLAN_KEYS.map((plan) => ({
    plan,
    month: groupPrice({ plan, interval: "month", buildings: count }),
    year: groupPrice({ plan, interval: "year", buildings: count }),
  })),
  tiers: VOLUME_TIERS,
});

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
      return res.json({
        group: null,
        canCreate: !tenant?.groupId && hasPermission(req.user, "tenant.settings"),
        currentTenantId: req.tenantId,
      });
    }
    const [group, buildings, all] = await Promise.all([
      Group.findById(m.groupId).lean(),
      buildingsOf(m),
      Tenant.countDocuments({ groupId: m.groupId }),
    ]);
    res.json({
      group: { _id: group._id, name: group.name, mondayReport: group.mondayReport?.enabled !== false },
      role: m.role,
      roleLabel: GROUP_ROLES[m.role]?.label || m.role,
      title: m.title || "",
      canManage: canManageGroup(m),
      buildings: buildings.map((b) => ({ _id: b._id, name: b.name, facilityType: b.facilityType, setupDone: Boolean(b.setupCompletedAt) })),
      totalBuildings: all,
      currentTenantId: req.tenantId,
      billing: canManageGroup(m) ? billingView(group, all) : null,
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
    if (tenant.groupId) return fail(res, 409, "This community is already in a group", "ALREADY_IN_GROUP");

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
    const plan = groupBilling.buildingPlanFields(group.billing);
    const tenant = await Tenant.create({
      name,
      email: req.user.email || current?.email,
      facilityType,
      groupId: m.groupId,
      termsAccepted: true,
      termsVersion: current?.termsVersion || "1.0",
      termsAcceptedAt: new Date(),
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
    res.status(201).json({ building: { _id: tenant._id, name: tenant.name, facilityType: tenant.facilityType, setupDone: false }, billing: sync });
  } catch (err) {
    next(err);
  }
};

/** PATCH /groups/buildings/:id { name } */
exports.renameBuilding = async (req, res, next) => {
  try {
    const m = requireManager(req, res);
    if (!m) return;
    const name = clean(req.body?.name);
    if (!name) return fail(res, 400, "Community name is required");
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, "Community not found");
    const tenant = await Tenant.findOneAndUpdate({ _id: req.params.id, groupId: m.groupId }, { $set: { name } }, { new: true }).lean();
    if (!tenant) return fail(res, 404, "Community not found");
    res.json({ building: { _id: tenant._id, name: tenant.name } });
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
      plan: req.body?.plan,
      interval: req.body?.interval || "month",
      email: req.user.email,
    });
    res.json(out);
  } catch (err) {
    if (err.statusCode) return fail(res, err.statusCode, err.message, err.errorCode);
    next(err);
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
