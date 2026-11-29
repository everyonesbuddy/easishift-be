/**
 * HQ groups of facilities. Every facility sits in a group: the top level
 * (an owner or operator), then its facilities, then people at either. A
 * group is a record with accountType "group"; its facilities share its
 * `group` name. An independent building is a group of one, named like it.
 * Where the lead bank only gave a count ("12 buildings"), the facilities we
 * don't know yet are placeholders, "<group> · Facility 3", to rename. Pure:
 * the controller loads the facilities and writes what this plans.
 */
const MAX_PLACEHOLDERS = 20; // a 200-building chain doesn't get 200 blank rows

const norm = (s) => String(s || "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").replace(/\b(inc|llc|corp|corporation|co|company|the)\b/g, "").replace(/\s+/g, " ").trim();

const isBuilding = (f) => f.accountType !== "group" && f.accountType !== "company";

/**
 * facilities: every HQ facility (name, group, buildingsInGroup, accountType,
 * tier, website, city, state). Returns:
 *  - groups: group records to create (one per group name we don't have a record for)
 *  - assign: facilities with no group, put in a group of their own ({ id, group })
 *  - placeholders: facilities to create, numbered after the ones we have
 */
function planGroups(facilities = []) {
  const out = { groups: [], assign: [], placeholders: [] };
  const records = new Set(facilities.filter((f) => f.accountType === "group").map((f) => norm(f.group || f.name)));
  const companies = new Set(facilities.filter((f) => f.accountType === "company").map((f) => norm(f.group || f.name)));

  // A building with no group is a group of one. Two with the same name in different places stay apart.
  const loose = facilities.filter((f) => isBuilding(f) && !String(f.group || "").trim());
  const sameName = new Map();
  for (const f of loose) sameName.set(norm(f.name), (sameName.get(norm(f.name)) || 0) + 1);
  const taken = new Set([...records, ...facilities.filter((f) => isBuilding(f) && f.group).map((f) => norm(f.group))]);
  for (const f of loose) {
    let name = String(f.name || "").trim();
    if (sameName.get(norm(name)) > 1 || (taken.has(norm(name)) && !records.has(norm(name)))) {
      const where = [f.city, f.state].filter(Boolean).join(", ");
      if (where) name = `${name} (${where})`;
    }
    out.assign.push({ id: String(f._id), group: name });
    f.group = name; // planned below like any other
  }

  const byGroup = new Map();
  for (const f of facilities) {
    if (!isBuilding(f) && f.accountType !== "group") continue;
    const g = String(f.group || (f.accountType === "group" ? f.name : "")).trim();
    const k = norm(g);
    if (!k || companies.has(k)) continue;
    if (!byGroup.has(k)) byGroup.set(k, { name: g, members: [] });
    byGroup.get(k).members.push(f);
  }
  for (const [k, { name, members }] of byGroup) {
    const buildings = members.filter(isBuilding);
    const count = Math.max(0, ...members.map((m) => Number(m.buildingsInGroup) || 0));
    const tiers = members.map((m) => m.tier).filter(Boolean);
    const tier = tiers.length ? Math.min(...tiers) : null;
    const pick = (field) => members.map((m) => m[field]).find(Boolean) || "";
    if (!records.has(k)) {
      const one = buildings.length === 1 && count <= 1;
      out.groups.push({ name, group: name, accountType: "group", buildingsInGroup: Math.max(count, buildings.length) || null, tier, website: pick("website"), city: one ? pick("city") : "", state: pick("state"), source: "manual" });
      records.add(k);
    }
    const have = buildings.length;
    const want = Math.min(count, have + MAX_PLACEHOLDERS);
    for (let i = have + 1; i <= want; i += 1) {
      out.placeholders.push({ name: `${name} · Facility ${i}`, group: name, buildingsInGroup: count, accountType: "building", placeholder: true, tier, website: pick("website"), state: pick("state"), source: "manual" });
    }
  }
  return out;
}

/** A new group with its count of facilities, as placeholders to rename. */
function newGroup({ name, facilities = 0, city = "", state = "", website = "", tier = null }) {
  const n = Math.max(0, Math.min(200, Math.round(Number(facilities) || 0)));
  const group = { name, group: name, accountType: "group", buildingsInGroup: n || null, city, state, website, tier, source: "manual" };
  const placeholders = Array.from({ length: Math.min(n, MAX_PLACEHOLDERS) }, (_, i) => ({ name: `${name} · Facility ${i + 1}`, group: name, buildingsInGroup: n, accountType: "building", placeholder: true, state, website, tier, source: "manual" }));
  return { group, placeholders };
}

module.exports = { planGroups, newGroup, MAX_PLACEHOLDERS, norm };
