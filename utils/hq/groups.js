/**
 * HQ groups of facilities. A group (an operator or management company) is
 * a level above its buildings: one record with accountType "group", and its
 * buildings share its `group` name. Where the lead bank only gave a count
 * ("12 buildings"), we make the buildings we don't know yet as placeholders,
 * "<group> · Facility 3", for you to rename and give a number. Pure: the
 * controller loads the facilities and writes what this plans.
 */
const MAX_PLACEHOLDERS = 20; // a 200-building chain doesn't get 200 blank rows

const norm = (s) => String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").replace(/\b(inc|llc|corp|corporation|co|company|the)\b/g, "").replace(/\s+/g, " ").trim();

/**
 * facilities: every HQ facility (name, group, buildingsInGroup, accountType,
 * tier, website, city, state). Returns { groups: [...], toGroup: [ids],
 * placeholders: [...] }:
 *  - groups: group records to create (the group's name, its count, its best tier)
 *  - toGroup: existing records that ARE the group (named like it), turned into the group record
 *  - placeholders: buildings to create, numbered after the ones we have
 */
function planGroups(facilities = []) {
  const byGroup = new Map();
  for (const f of facilities) {
    const g = String(f.group || "").trim();
    if (!g) continue;
    const k = norm(g);
    if (!k) continue;
    if (!byGroup.has(k)) byGroup.set(k, { name: g, members: [] });
    byGroup.get(k).members.push(f);
  }
  const out = { groups: [], toGroup: [], placeholders: [] };
  for (const [k, { name, members }] of byGroup) {
    // A company that serves buildings it doesn't own (contract dining, housekeeping) isn't a group.
    if (members.some((m) => m.accountType === "company")) continue;
    const count = Math.max(0, ...members.map((m) => Number(m.buildingsInGroup) || 0));
    const record = members.find((m) => m.accountType === "group");
    const sameName = members.filter((m) => m.accountType !== "group" && m.accountType !== "company" && norm(m.name) === k);
    const buildings = members.filter((m) => m.accountType !== "group" && m.accountType !== "company" && !sameName.includes(m));
    // Only real groups: two or more buildings, by its count or by what we have.
    if (Math.max(count, buildings.length) < 2 && !record) continue;
    const tier = Math.min(...members.map((m) => m.tier || 9));
    const pick = (field) => members.map((m) => m[field]).find(Boolean) || "";
    if (!record) {
      if (sameName.length) out.toGroup.push(String(sameName[0]._id));
      else out.groups.push({ name, group: name, accountType: "group", buildingsInGroup: count || buildings.length, tier: tier < 9 ? tier : null, website: pick("website"), city: pick("city"), state: pick("state"), source: "manual" });
    }
    const have = buildings.length;
    const want = Math.min(count, have + MAX_PLACEHOLDERS);
    for (let i = have + 1; i <= want; i += 1) {
      out.placeholders.push({ name: `${name} · Facility ${i}`, group: name, buildingsInGroup: count, accountType: "building", placeholder: true, tier: tier < 9 ? tier : null, website: pick("website"), state: pick("state"), source: "manual" });
    }
  }
  return out;
}

module.exports = { planGroups, MAX_PLACEHOLDERS, norm };
