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

const DAY = 24 * 60 * 60 * 1000;
const DONE = /won|signed all|not interested|do not|closed|lost|dead/i;
// Who to talk to at the group, best first.
const GROUP_ROLES = ["regional", "owner", "executive_director", "administrator"];
// Who to ask for at one of its facilities: the department heads first (they're who say yes).
const BUILDING_ROLES = ["don", "scheduler", "dietary", "housekeeping", "dept_head", "administrator", "executive_director", "assistant_ed", "other"];
const firstName = (c) => String(c?.name || "").trim().split(/\s+/)[0] || "";

/**
 * Grow inside a group: groups where we already have a facility (one pays,
 * or department heads are in at two or more). For each: what got us in, the
 * facilities still to find (unnamed placeholders, or no count yet), the
 * facilities to call next (mentioning the one that's in), and the talk with
 * the group itself, with its next step. Every open group shows, so none
 * sits forgotten; `kind` says when its group talk is due (late, due, plan
 * when there's no next step, later when it's after this week).
 * paid: Set of tenantIds on a paid plan; inside: facilities with a
 * department head in (talked, booked or replied); fake: tenantIds of
 * workspaces tagged test, demo or app review.
 */
function groupTodos({ facilities: all = [], contacts = [], paid = new Set(), inside = new Map(), fake = new Set(), now = new Date(), weekEnd = new Date(now.getTime() + 7 * DAY) } = {}) {
  const out = [];
  // Test records, and facilities on a workspace tagged test, demo or app review, aren't real: they never count.
  const facilities = all.filter((f) => !f.test && !(f.tenantId && fake.has(String(f.tenantId))));
  for (const g of facilities) {
    if (g.accountType !== "group" || DONE.test(g.stage || "")) continue;
    const key = norm(g.group || g.name);
    const buildings = facilities.filter((f) => f.accountType !== "group" && f.accountType !== "company" && norm(f.group) === key);
    const paying = buildings.filter((f) => f.tenantId && paid.has(String(f.tenantId)));
    // Department heads in at two or more of its facilities is proof too ("your DONs at A and B are using it").
    const dhIn = buildings.filter((f) => !f.placeholder && !paying.includes(f) && (inside.has(String(f._id)) || f.tenantId));
    if (!paying.length && dhIn.length < 2) continue;
    const inIds = new Set([...paying, ...dhIn].map((f) => String(f._id)));
    const placeholders = buildings.filter((f) => f.placeholder);
    const named = buildings.filter((f) => !f.placeholder);
    const expected = Number(g.buildingsInGroup) || null;
    const total = Math.max(buildings.length, expected || 0);
    const others = total - inIds.size;
    // Facilities to call next: named, not in yet, with the best person we know there.
    const reach = named
      .filter((f) => !inIds.has(String(f._id)))
      .map((f) => {
        const here = contacts.filter((c) => String(c.facilityId) === String(f._id)).sort((a, b) => (BUILDING_ROLES.indexOf(a.role) + 1 || 9) - (BUILDING_ROLES.indexOf(b.role) + 1 || 9));
        const c = here[0];
        return {
          id: String(f._id),
          name: f.name,
          place: [f.city, f.state].filter(Boolean).join(", "),
          phone: c?.phone || f.frontDeskPhone || f.scheduler?.phone || "",
          step: buildingStep(f, { paid, inside }),
          contact: c ? { id: String(c._id), name: c.name || "", title: c.title || "", phone: c.phone || "", email: c.email || "", firstName: firstName(c) } : null,
        };
      })
      .sort((a, b) => Number(Boolean(b.phone)) - Number(Boolean(a.phone)) || a.name.localeCompare(b.name));
    const countUnknown = !expected && named.length <= inIds.size;
    // Nothing more to find or call: the group is done for now. (No count yet means: find out how many they have.)
    if (others <= 0 && !reach.length && !placeholders.length && !countUnknown) continue;
    const people = contacts.filter((c) => String(c.facilityId) === String(g._id)).sort((a, b) => (GROUP_ROLES.indexOf(a.role) + 1 || 9) - (GROUP_ROLES.indexOf(b.role) + 1 || 9));
    const who = people[0];
    const list = (fs) => `${fs.map((f) => f.name).slice(0, 3).join(", ")}${fs.length > 3 ? ` and ${fs.length - 3} more` : ""}`;
    const proof = paying.length ? `${list(paying)} ${paying.length === 1 ? "uses" : "use"} WiserShifts` : `Department heads are in at ${list(dhIn)}`;
    const base = {
      refId: String(g._id),
      name: g.name,
      website: g.website || "",
      proof,
      proofKind: paying.length ? "paying" : "department_heads",
      proofNames: (paying.length ? paying : dhIn).map((f) => f.name),
      inFacilities: [...paying.map((f) => ({ id: String(f._id), name: f.name, how: "Paying" })), ...dhIn.map((f) => ({ id: String(f._id), name: f.name, how: f.tenantId ? "Using it" : "Department head in" }))],
      nextStep: g.nextStep || "",
      others: Math.max(0, others),
      total,
      // Still to find: unnamed facilities, or we don't know how many they have.
      find: { placeholders: placeholders.map((f) => ({ id: String(f._id), name: f.name })), countUnknown },
      reach,
      person: who ? [who.name, who.title].filter(Boolean).join(", ") : "",
      contactId: who ? String(who._id) : null,
      firstName: firstName(who),
      phone: who?.phone || "",
      email: who?.email || "",
    };
    if (g.nextDate && new Date(g.nextDate) < weekEnd) {
      const late = new Date(g.nextDate) < new Date(now.getTime() - DAY / 2);
      out.push({ ...base, kind: late ? "late" : "due", at: new Date(g.nextDate), title: late ? "Overdue" : "Due this week", detail: g.nextStep || `Talk about the other ${others} facilities` });
    } else if (g.nextDate) {
      out.push({ ...base, kind: "later", at: new Date(g.nextDate), title: "Next talk", detail: g.nextStep || "" });
    } else {
      out.push({ ...base, kind: "plan", at: null, title: who ? `Talk to ${who.name}` : "Find who runs operations", detail: `${proof}. ${others} other ${others === 1 ? "facility" : "facilities"} in ${g.name}.` });
    }
  }
  const rank = { late: 0, due: 1, plan: 2, later: 3 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind] || (a.at || 0) - (b.at || 0) || a.name.localeCompare(b.name));
}

/** The facilities and people being worked inside a group: kept off the first-facility lists. */
function expandingIds(groups = [], contacts = []) {
  const ids = new Set();
  for (const g of groups) for (const r of g.reach || []) ids.add(r.id);
  for (const c of contacts) if (c.facilityId && ids.has(String(c.facilityId))) ids.add(String(c._id));
  return ids;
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

module.exports = { planGroups, newGroup, MAX_PLACEHOLDERS, norm, groupTodos, expandingIds, buildingStep };
