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

const DAY = 24 * 60 * 60 * 1000;
const DONE = /won|signed all|not interested|do not|closed|lost|dead/i;
// Who to talk to at the group, best first.
const GROUP_ROLES = ["regional", "owner", "executive_director", "administrator"];

/**
 * This week's group conversations: a group with a building that pays is the
 * moment to talk about its other buildings ("Silver Comet uses it"). Each
 * group's next step when it's due, else a nudge to plan one. Groups with no
 * paying building aren't worked yet: their buildings are, one by one.
 * paid: Set of tenantIds on a paid plan.
 */
function groupTodos({ facilities = [], contacts = [], paid = new Set(), now = new Date(), weekEnd = new Date(now.getTime() + 7 * DAY) } = {}) {
  const out = [];
  for (const g of facilities) {
    if (g.accountType !== "group" || DONE.test(g.stage || "")) continue;
    const key = norm(g.group || g.name);
    const buildings = facilities.filter((f) => f.accountType !== "group" && f.accountType !== "company" && norm(f.group) === key);
    const paying = buildings.filter((f) => f.tenantId && paid.has(String(f.tenantId)));
    if (!paying.length) continue;
    const others = Math.max(buildings.filter((f) => !f.tenantId).length, (Number(g.buildingsInGroup) || 0) - buildings.filter((f) => f.tenantId).length);
    if (others <= 0) continue;
    const people = contacts.filter((c) => String(c.facilityId) === String(g._id)).sort((a, b) => (GROUP_ROLES.indexOf(a.role) + 1 || 9) - (GROUP_ROLES.indexOf(b.role) + 1 || 9));
    const who = people[0];
    const proof = `${paying.map((f) => f.name).slice(0, 3).join(", ")}${paying.length > 3 ? ` and ${paying.length - 3} more` : ""} ${paying.length === 1 ? "uses" : "use"} WiserShifts`;
    const base = { refId: String(g._id), name: g.name, proof, others, person: who ? [who.name, who.title].filter(Boolean).join(", ") : "" };
    if (g.nextDate && new Date(g.nextDate) < weekEnd) {
      const late = new Date(g.nextDate) < new Date(now.getTime() - DAY / 2);
      out.push({ ...base, kind: late ? "late" : "due", at: new Date(g.nextDate), title: late ? "Overdue" : "Due this week", detail: g.nextStep || `Talk about the other ${others} buildings` });
    } else if (!g.nextDate) {
      out.push({ ...base, kind: "plan", at: null, title: who ? `Talk to ${who.name}` : "Find who runs operations", detail: `${proof}. ${others} other ${others === 1 ? "building" : "buildings"} in ${g.name}.` });
    }
  }
  const rank = { late: 0, due: 1, plan: 2 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind] || (a.at || 0) - (b.at || 0) || a.name.localeCompare(b.name));
}

/** Where each building in a group is, for the group's page. */
function buildingStep(f, { paid = new Set(), inside = new Map() } = {}) {
  if (f.tenantId && paid.has(String(f.tenantId))) return { key: "paying", label: "Paying" };
  if (f.tenantId) return { key: "trial", label: "Using it (not paying yet)" };
  if (inside.has(String(f._id))) return { key: "department_head", label: "Department head in" };
  if (f.placeholder) return { key: "placeholder", label: "Find this building" };
  if (f.lastCallDate) return { key: "called", label: "Front desk called" };
  return { key: "new", label: "Not called yet" };
}

module.exports = { planGroups, MAX_PLACEHOLDERS, norm, groupTodos, buildingStep };
