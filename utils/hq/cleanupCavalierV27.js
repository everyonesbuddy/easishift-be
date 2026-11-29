/**
 * Playbook version 27: one-time cleanup of Cavalier Senior Living, our
 * first customer's group. The group setup made Silver Comet a group of its
 * own; it's a facility under Cavalier. So:
 *  - Cavalier Senior Living is the group (one record; extra ones merge in).
 *  - Silver Comet is one facility in it (duplicates merge into the one with
 *    the workspace); a "Silver Comet" group record goes away.
 *  - A record that was just Cavalier's name as a building (the corporate
 *    entry point) folds into the group.
 *  - Ellen Fry works at the group level; Melanie Hendricks and Amanda work
 *    at Silver Comet.
 * Pure: plans the changes from the records; the controller applies them.
 */
const NAME = "Cavalier Senior Living";
const isCav = (s) => /cavalier/i.test(String(s || ""));
const isSilver = (s) => /silver\s*comet/i.test(String(s || ""));
const placeholderName = (s) => / · Facility \d+$/.test(String(s || ""));

// Fields a kept record takes from a duplicate when its own is empty.
const FILL = ["city", "state", "frontDeskPhone", "website", "domain", "timeZone", "facilityType", "tier", "stage", "nextStep", "nextDate", "notes", "currentTool", "biggestPain"];

function planCavalier({ facilities = [], contacts = [] }) {
  const plan = { createGroup: null, keepGroupId: null, groupName: NAME, merge: [], update: [], remove: [], moveContacts: [], log: [] };
  const id = (x) => String(x._id);
  const groups = facilities.filter((f) => f.accountType === "group");
  const buildings = facilities.filter((f) => f.accountType !== "group" && f.accountType !== "company");

  // 1. The Cavalier group: one record.
  const cavGroups = groups.filter((g) => isCav(g.name) || isCav(g.group));
  const G = cavGroups.find((g) => /^cavalier senior living$/i.test(String(g.name).trim())) || cavGroups[0] || null;
  if (G) {
    plan.keepGroupId = id(G);
    plan.groupName = String(G.group || G.name).trim() || NAME;
    if (String(G.group || "") !== plan.groupName || G.name !== plan.groupName) plan.update.push({ id: id(G), set: { name: plan.groupName, group: plan.groupName } });
  } else {
    plan.createGroup = { name: NAME, group: NAME, accountType: "group", state: (buildings.find((b) => isSilver(b.name)) || {}).state || "", source: "manual" };
    plan.log.push(`Created the group ${NAME}`);
  }
  const into = (fromId, toKey) => plan.merge.push({ from: fromId, to: toKey });
  for (const g of cavGroups) if (G && id(g) !== id(G)) {
    into(id(g), "group");
    plan.remove.push(id(g));
    plan.log.push(`Merged a duplicate group "${g.name}" into ${plan.groupName}`);
  }
  // The corporate entry point: a building record named just "Cavalier…" (not a placeholder, no workspace).
  for (const b of buildings) if (isCav(b.name) && !isSilver(b.name) && !placeholderName(b.name) && !b.tenantId) {
    into(id(b), "group");
    plan.remove.push(id(b));
    plan.log.push(`Folded "${b.name}" (Cavalier's own name as a building) into the group`);
  }

  // 2. Silver Comet: one facility, in the group.
  const silver = buildings.filter((b) => isSilver(b.name));
  const silverGroups = groups.filter((g) => isSilver(g.name));
  const peopleAt = (f) => contacts.filter((c) => String(c.facilityId) === id(f)).length;
  let K = silver.find((b) => b.tenantId) || [...silver].sort((a, b) => peopleAt(b) - peopleAt(a))[0] || null;
  if (!K && silverGroups.length) {
    // Only a group record by that name: it becomes the facility.
    K = silverGroups.shift();
    plan.update.push({ id: id(K), set: { accountType: "building" } });
    plan.log.push("Turned the Silver Comet group record into the Silver Comet facility");
  }
  if (K) {
    const fill = {};
    for (const d of silver.filter((b) => id(b) !== id(K))) {
      for (const k of FILL) if ((K[k] === undefined || K[k] === null || K[k] === "") && d[k] !== undefined && d[k] !== null && d[k] !== "" && fill[k] === undefined) fill[k] = d[k];
      into(id(d), "silver");
      plan.remove.push(id(d));
      plan.log.push(`Merged a duplicate Silver Comet record into the one${K.tenantId ? " with the workspace" : ""}`);
    }
    for (const g of silverGroups) {
      into(id(g), "silver");
      plan.remove.push(id(g));
      plan.log.push("Removed the Silver Comet group (Silver Comet is a facility in Cavalier)");
    }
    plan.update.push({ id: id(K), set: { ...fill, group: plan.groupName, placeholder: false, accountType: "building" } });
    plan.silverId = id(K);
  } else plan.log.push("No Silver Comet record found");

  // 3. People: Ellen Fry at the group; Melanie Hendricks and Amanda at Silver Comet.
  const touched = new Set([...plan.remove, ...silver.map(id), ...cavGroups.map(id), ...(K ? [id(K)] : [])]);
  const ours = (c) => touched.has(String(c.facilityId)) || isCav(c.group) || isSilver(c.group) || isCav(c.facilityName) || isSilver(c.facilityName);
  for (const c of contacts) {
    const name = String(c.name || "");
    if (/\bellen\b.*\bfry\b/i.test(name)) plan.moveContacts.push({ id: id(c), to: "group", who: name });
    else if (K && ours(c) && (/\bmelanie\b.*\bhendricks\b/i.test(name) || /^amanda\b/i.test(name.trim()))) plan.moveContacts.push({ id: id(c), to: "silver", who: name });
  }
  for (const m of plan.moveContacts) plan.log.push(`${m.who}: ${m.to === "group" ? `group level (${plan.groupName})` : "Silver Comet"}`);
  return plan;
}

module.exports = { planCavalier, NAME };
