/**
 * Float pool and overtime across a group's communities.
 *
 * The same person can be a staff contact at more than one community of a
 * group (they float, or simply work at two). They're matched by phone, then
 * email, so hours add up across buildings: the group sees overtime no
 * single building can, and a float offer never quietly pushes someone over.
 *
 * Pure helpers first, then the database side.
 */
const mongoose = require("mongoose");
const Tenant = require("../models/tenantModel");
const User = require("../models/userModel");
const Coverage = require("../models/coverageModel");
const Schedule = require("../models/scheduleModel");
const TimeOff = require("../models/timeOffModel");
const FacilityPreferences = require("../models/facilityPreferencesModel");
const { getWeekSettings, stateForNewSchedule } = require("./weekService");
const { weekStartFor, weekBounds } = require("./dateUtils");
const { countAssignmentsByCoverage } = require("./scheduleUtils");

const HOUR = 60 * 60 * 1000;
const NOT_WORKING = ["call_out", "no_show", "cancelled"];
const round1 = (n) => Math.round(n * 10) / 10;
const id = (v) => String(v?._id || v || "");
const lower = (v) => String(v || "").trim().toLowerCase();

/** Who someone is across buildings: phone, else email, else just this contact. */
const personKey = (u) => (u?.phoneE164 ? `p:${u.phoneE164}` : u?.email ? `e:${lower(u.email)}` : `id:${id(u)}`);

const hoursOf = (s) => Math.max(0, (new Date(s.endTime) - new Date(s.startTime)) / HOUR);

/**
 * People whose hours across the group's buildings go over the limit this
 * week while working at more than one (each building alone may look fine).
 * schedules: this week's shifts in every building; staff: their contacts.
 */
function crossBuildingOvertime({ schedules, staff, buildingNames = {}, thresholdHours = 40 }) {
  const byId = new Map(staff.map((p) => [id(p), p]));
  const people = new Map();
  for (const s of schedules) {
    if (NOT_WORKING.includes(s.status)) continue;
    const p = byId.get(id(s.staffId));
    if (!p) continue;
    const key = personKey(p);
    if (!people.has(key)) people.set(key, { key, name: p.name, total: 0, byBuilding: new Map() });
    const row = people.get(key);
    const h = hoursOf(s);
    row.total += h;
    const b = id(s.tenantId || p.tenantId);
    row.byBuilding.set(b, (row.byBuilding.get(b) || 0) + h);
  }
  return [...people.values()]
    .filter((r) => r.byBuilding.size > 1 && r.total > thresholdHours)
    .map((r) => ({
      name: r.name,
      totalHours: round1(r.total),
      overtimeHours: round1(r.total - thresholdHours),
      buildings: [...r.byBuilding.entries()].map(([b, h]) => ({ _id: b, name: buildingNames[b] || "", hours: round1(h) })).sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => b.totalHours - a.totalHours);
}

const hasAll = (have = [], need = []) => {
  const set = new Set(have.map(lower));
  return need.every((t) => set.has(lower(t)));
};

/**
 * Float candidates for one open spot, best first.
 * candidates: willing staff at the other buildings.
 * schedules: every group shift this person-week could touch (all buildings).
 * contacts: every staff contact in the group (to match people across buildings).
 */
function rankFloatCandidates({ coverage, candidates, schedules, contacts, timeOff = [], weekStart, weekEnd, thresholdHours = 40, buildingNames = {} }) {
  const keyOf = new Map(contacts.map((c) => [id(c), personKey(c)]));
  const shiftHours = hoursOf(coverage);
  const week = new Map();
  const busy = new Set();
  for (const s of schedules) {
    if (NOT_WORKING.includes(s.status)) continue;
    const key = keyOf.get(id(s.staffId));
    if (!key) continue;
    if (new Date(s.startTime) < new Date(coverage.endTime) && new Date(s.endTime) > new Date(coverage.startTime)) busy.add(key);
    if (new Date(s.startTime) >= weekStart && new Date(s.startTime) < weekEnd) week.set(key, (week.get(key) || 0) + hoursOf(s));
  }
  const away = new Set(timeOff.map((t) => keyOf.get(id(t.staffId))).filter(Boolean));
  const seen = new Set();
  const rows = [];
  for (const c of candidates) {
    const key = personKey(c);
    if (seen.has(key)) continue; // same person listed at two buildings
    seen.add(key);
    const reasons = [];
    if (!(c.roles || []).map(lower).includes(lower(coverage.role))) reasons.push("role");
    if (!hasAll(c.certificationTags, coverage.requiredCertificationTags || coverage.certificationTags || [])) reasons.push("certification");
    if (busy.has(key)) reasons.push("conflict");
    if (away.has(key)) reasons.push("time_off");
    const weekHours = round1(week.get(key) || 0);
    rows.push({
      staffId: c._id,
      name: c.name,
      roles: c.roles || [],
      homeTenantId: c.tenantId,
      home: buildingNames[id(c.tenantId)] || "",
      phone: c.phoneE164 || null,
      email: c.email || null,
      eligible: reasons.length === 0,
      reasons,
      weekHours,
      hoursIfAssigned: round1(weekHours + shiftHours),
      overtimeIfAssigned: weekHours + shiftHours > thresholdHours,
    });
  }
  return rows.sort(
    (a, b) =>
      Number(b.eligible) - Number(a.eligible) ||
      Number(a.overtimeIfAssigned) - Number(b.overtimeIfAssigned) ||
      a.weekHours - b.weekHours ||
      a.name.localeCompare(b.name),
  );
}

// ---------- database ----------

const groupBuildings = (groupId) => Tenant.find({ groupId }).select("name").sort({ name: 1 }).lean();

const httpError = (status, message) => Object.assign(new Error(message), { statusCode: status });

const CONTACT_FIELDS = "tenantId name email phoneE164 userPhone userPhoneCountryCode roles certificationTags credentials float floatOf status";

/** Willing people at the other buildings, ranked for one open spot here. */
async function floatCandidates({ tenantId, groupId, coverageId }) {
  if (!mongoose.isValidObjectId(coverageId)) throw httpError(400, "coverageId is required");
  const coverage = await Coverage.findOne({ _id: coverageId, tenantId }).lean();
  if (!coverage) throw httpError(404, "Open spot not found");
  const buildings = await groupBuildings(groupId);
  const ids = buildings.map((b) => b._id);
  const names = Object.fromEntries(buildings.map((b) => [id(b._id), b.name]));
  const settings = await getWeekSettings(tenantId);
  const weekKey = weekStartFor(coverage.startTime, settings.timezone, settings.weekStartsOn);
  const { start: weekStart, end: weekEnd } = weekBounds(weekKey, settings.timezone);
  const prefs = await FacilityPreferences.findOne({ tenantId }).select("weeklyOvertimeThresholdHours").lean();
  const thresholdHours = Number(prefs?.weeklyOvertimeThresholdHours) || 40;

  const [contacts, assigned] = await Promise.all([
    User.find({ tenantId: { $in: ids }, loginEnabled: false, status: "active" }).select(CONTACT_FIELDS).lean(),
    countAssignmentsByCoverage({ tenantId, coverageIds: [coverage._id] }),
  ]);
  const candidates = contacts.filter((c) => c.float?.willing && id(c.tenantId) !== id(tenantId) && !c.floatOf);
  const from = new Date(Math.min(weekStart.getTime(), new Date(coverage.startTime).getTime()));
  const to = new Date(Math.max(weekEnd.getTime(), new Date(coverage.endTime).getTime()));
  const contactIds = contacts.map((c) => c._id);
  const [schedules, timeOff] = await Promise.all([
    Schedule.find({ tenantId: { $in: ids }, staffId: { $in: contactIds }, startTime: { $lt: to }, endTime: { $gt: from } })
      .select("tenantId staffId startTime endTime status")
      .lean(),
    TimeOff.find({ tenantId: { $in: ids }, staffId: { $in: contactIds }, status: "approved", startTime: { $lt: coverage.endTime }, endTime: { $gt: coverage.startTime } })
      .select("staffId")
      .lean(),
  ]);
  const rows = rankFloatCandidates({ coverage, candidates, schedules, contacts, timeOff, weekStart, weekEnd, thresholdHours, buildingNames: names });
  return {
    coverage: { _id: coverage._id, role: coverage.role, startTime: coverage.startTime, endTime: coverage.endTime, open: Math.max(0, coverage.requiredCount - (assigned.get(id(coverage._id)) || 0)) },
    thresholdHours,
    candidates: rows,
    willingAtOtherBuildings: candidates.length,
  };
}

/**
 * Puts a sister community's staff member on an open spot here. Uses their
 * contact here if they have one (same phone or email), or makes one linked
 * to their home contact. Texts consent isn't copied: they hear about it the
 * usual way when the week is sent (email, or texts once they opt in here).
 */
async function assignFloat({ tenantId, groupId, coverageId, staffId, userId }) {
  const result = await floatCandidates({ tenantId, groupId, coverageId });
  const pick = result.candidates.find((c) => id(c.staffId) === id(staffId));
  if (!pick) throw httpError(404, "That person isn't in the float pool for this spot");
  if (!pick.eligible) throw httpError(409, `Can't float ${pick.name} here: ${pick.reasons.join(", ").replace(/_/g, " ")}`);
  if (result.coverage.open < 1) throw httpError(409, "This spot is already filled");

  const home = await User.findById(staffId).select(CONTACT_FIELDS).lean();
  const coverage = await Coverage.findById(coverageId).lean();
  const or = [home.phoneE164 ? { phoneE164: home.phoneE164 } : null, home.email ? { email: lower(home.email) } : null].filter(Boolean);
  let contact = or.length ? await User.findOne({ tenantId, loginEnabled: false, $or: or }) : null;
  if (contact && contact.status !== "active") {
    contact.status = "active";
  }
  if (!contact) {
    contact = new User({
      tenantId,
      name: home.name,
      email: home.email || null,
      userPhone: home.userPhone || null,
      userPhoneCountryCode: home.userPhoneCountryCode || null,
      roles: home.roles || [],
      certificationTags: home.certificationTags || [],
      credentials: home.credentials || [],
      loginEnabled: false,
      status: "active",
      floatOf: home._id,
      floatHomeTenantId: home.tenantId,
      notes: "Floats from a sister community.",
    });
  }
  const roles = new Set((contact.roles || []).map(lower));
  if (!roles.has(lower(coverage.role))) contact.roles = [...(contact.roles || []), lower(coverage.role)];
  await contact.save();

  let state = await stateForNewSchedule({ tenantId, startTime: coverage.startTime });
  // Like an added shift in a published week: "Not sent yet" until Send.
  if (state === "published") state = "draft";
  const settings = await getWeekSettings(tenantId);
  const schedule = await Schedule.create({
    tenantId,
    staffId: contact._id,
    coverageId: coverage._id,
    role: lower(coverage.role),
    unitArea: coverage.unitArea || null,
    shiftType: coverage.shiftType,
    shiftTag: coverage.shiftTag || null,
    certificationTags: coverage.requiredCertificationTags || [],
    startTime: coverage.startTime,
    endTime: coverage.endTime,
    timezone: settings.timezone || "UTC",
    status: "scheduled",
    state,
    notes: `Float from ${pick.home || "a sister community"}`,
    meta: { createdBy: userId, source: "float" },
  });
  try {
    await require("./callouts").markOfferFilledIfAny({ tenantId, coverageId: coverage._id, staffId: contact._id });
  } catch (err) {
    console.error("Float: closing the call-out offer failed:", err?.message || err);
  }
  return { schedule, contact: { _id: contact._id, name: contact.name }, from: pick.home, overtime: pick.overtimeIfAssigned, hoursIfAssigned: pick.hoursIfAssigned };
}

/** Everyone on staff in these buildings and whether they'll float. */
async function floatPool(buildingIds) {
  const [buildings, staff] = await Promise.all([
    Tenant.find({ _id: { $in: buildingIds } }).select("name").lean(),
    User.find({ tenantId: { $in: buildingIds }, loginEnabled: false, status: "active", floatOf: null }).select("tenantId name roles phoneE164 email float").sort({ name: 1 }).lean(),
  ]);
  const names = Object.fromEntries(buildings.map((b) => [id(b._id), b.name]));
  return staff.map((s) => ({
    _id: s._id,
    name: s.name,
    roles: s.roles || [],
    tenantId: s.tenantId,
    building: names[id(s.tenantId)] || "",
    willing: Boolean(s.float?.willing),
    reachable: Boolean(s.phoneE164 || s.email),
  }));
}

/** This week across the group: who's in the pool, float shifts, cross-building overtime. */
async function groupWeekStats(groupId, now = new Date()) {
  const buildings = await groupBuildings(groupId);
  if (!buildings.length) return { willing: 0, floatShifts: 0, floatHours: 0, crossOvertime: [] };
  const ids = buildings.map((b) => b._id);
  const settings = await getWeekSettings(ids[0]);
  const weekKey = weekStartFor(now, settings.timezone, settings.weekStartsOn);
  const { start, end } = weekBounds(weekKey, settings.timezone);
  const prefs = await FacilityPreferences.findOne({ tenantId: ids[0] }).select("weeklyOvertimeThresholdHours").lean();
  const [willing, schedules, staff] = await Promise.all([
    User.countDocuments({ tenantId: { $in: ids }, loginEnabled: false, status: "active", "float.willing": true }),
    Schedule.find({ tenantId: { $in: ids }, startTime: { $gte: start, $lt: end } }).select("tenantId staffId startTime endTime status meta.source").lean(),
    User.find({ tenantId: { $in: ids }, loginEnabled: false }).select("tenantId name phoneE164 email").lean(),
  ]);
  const floats = schedules.filter((s) => s.meta?.source === "float" && !NOT_WORKING.includes(s.status));
  return {
    weekStart: weekKey,
    willing,
    floatShifts: floats.length,
    floatHours: round1(floats.reduce((a, s) => a + hoursOf(s), 0)),
    crossOvertime: crossBuildingOvertime({
      schedules,
      staff,
      buildingNames: Object.fromEntries(buildings.map((b) => [id(b._id), b.name])),
      thresholdHours: Number(prefs?.weeklyOvertimeThresholdHours) || 40,
    }),
  };
}

module.exports = { personKey, crossBuildingOvertime, rankFloatCandidates, floatCandidates, assignFloat, floatPool, groupWeekStats };
