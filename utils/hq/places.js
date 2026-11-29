/**
 * HQ: where a workspace sits on our list. A WiserShifts workspace is one
 * building (its facility's tenantId); the building may belong to a group of
 * facilities. Money, Customer health and Team activity show both, so a
 * paying building is never confused with its group.
 */
const norm = (s) => String(s || "").trim().toLowerCase();

/** tenantId → { facilityId, facility, group, groupId } for the workspaces we've linked. */
async function placesByTenant(tenantIds = []) {
  const HqFacility = require("../../models/hqFacilityModel");
  const ids = [...new Set(tenantIds.filter(Boolean).map(String))];
  if (!ids.length) return new Map();
  const facilities = await HqFacility.find({ tenantId: { $in: ids } }).select("name group tenantId").lean();
  const names = [...new Set(facilities.map((f) => f.group).filter(Boolean))];
  const groups = names.length ? await HqFacility.find({ accountType: "group", group: { $in: names } }).select("name group").lean() : [];
  const groupId = new Map(groups.map((g) => [norm(g.group || g.name), String(g._id)]));
  return new Map(
    facilities.map((f) => [String(f.tenantId), { facilityId: String(f._id), facility: f.name, group: f.group || "", groupId: f.group ? groupId.get(norm(f.group)) || null : null }]),
  );
}

/** Add `place` to each row that has a tenantId. */
async function withPlaces(rows = [], key = "tenantId") {
  const map = await placesByTenant(rows.map((r) => r[key]));
  return rows.map((r) => ({ ...r, place: map.get(String(r[key])) || null }));
}

module.exports = { placesByTenant, withPlaces };
