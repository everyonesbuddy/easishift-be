/**
 * HQ "This week": each running play's weekly target turned into a specific
 * checklist. Calls and cold emails get the actual facilities or people,
 * spread Monday to Friday; content plays get the actual pieces to publish.
 * Pure: the controller loads the data and stores the list for the week.
 */
const DAY = 24 * 60 * 60 * 1000;
const fbRules = require("./facebook");

// What a play's touches are, by channel.
const TOUCH = { calls: "call", email: "email", linkedin: "linkedin" };
// Don't put someone back on the list this soon after the last touch.
const REST_DAYS = { call: 14, email: 30, linkedin: 30 };
// The roles each buyer covers. Department heads (the DON, staffing
// coordinator, dietary manager) are the champions; the executive director
// or administrator signs off.
const ROLES = { scheduler: require("./roles").CHAMPIONS, director: ["executive_director", "assistant_ed", "administrator"], operator: ["regional", "owner"] };
// Accounts that aren't a building with a front desk: a group of facilities, a company serving many.
const NOT_A_BUILDING = new Set(["company", "group"]);
// Facilities that shouldn't be cold-called any more.
const DONE_STAGE = /won|customer|signed|not interested|do not|dnc|closed|lost|dead/i;
const STATUS_ORDER = ["ready", "scheduled", "drafting", "idea"];

/** How many to-dos a play gets this week (a play every few weeks gets 1 when it's due). */
const weeklyCount = (p) => (p.weeklyTarget >= 1 ? Math.ceil(p.weeklyTarget) : p.weeklyTarget > 0 ? 1 : 0);

/** Does a play get a specific list? Calls, cold emails and LinkedIn touches, and content. */
function listKind(p) {
  if (!p.active || !p.weeklyTarget) return null;
  if (p.countsFrom === "content") return "content";
  if (p.countsFrom === "activities" && p.channel === "facebook") return "facebook";
  if (p.countsFrom === "activities" && TOUCH[p.channel]) return "people";
  return null;
}

/**
 * How many buildings each facility's group has (by group name, or the
 * group record's count), so groups of the size we sell to come first.
 */
function groupSizes(facilities = []) {
  const norm = (x) => String(x || "").trim().toLowerCase();
  const counted = new Map();
  const recorded = new Map();
  for (const f of facilities) {
    const g = norm(f.group || (f.accountType === "group" ? f.name : ""));
    if (!g) continue;
    if (f.accountType === "group") recorded.set(g, Math.max(recorded.get(g) || 0, Number(f.buildingsInGroup) || 0));
    else if (f.accountType !== "company") counted.set(g, (counted.get(g) || 0) + 1);
  }
  return (f) => {
    if (!f) return null;
    const g = norm(f.group || (f.accountType === "group" ? f.name : ""));
    if (!g) return 1;
    return Math.max(recorded.get(g) || 0, counted.get(g) || 0, Number(f.buildingsInGroup) || 0) || 1;
  };
}

/** Lower is better: groups of 3 to 20 first, then 2, then bigger chains, then independents. */
const groupFit = (n) => (n === null || n === undefined ? 3 : n >= 3 && n <= 20 ? 0 : n === 2 ? 1 : n > 20 ? 2 : 4);

/** Spread n to-dos over Monday (0) to Friday (4), front-loaded. */
const dayFor = (i, n) => Math.min(4, Math.floor(i / Math.max(1, Math.ceil(n / 5))));

const phoneOf = (f) => f.frontDeskPhone || f.scheduler?.phone || "";
const place = (f) => [f?.city, f?.state].filter(Boolean).join(", ");

/** A facility as a calls / email row (scheduler plays). */
const facilityTodo = (f, touch) => ({
  kind: "facility",
  stage: "front_desk",
  refId: String(f._id),
  facilityId: String(f._id),
  title: f.name,
  detail: [place(f), f.nextStep ? `Next: ${f.nextStep}` : "", f.tier ? `Tier ${f.tier}` : ""].filter(Boolean).join(" · "),
  phone: touch === "call" ? phoneOf(f) : "",
  email: touch === "email" ? f.scheduler?.email || "" : "",
});

/**
 * Buildings where a department head is in: someone on a department-head
 * play talked with us, booked a setup or replied. Executive directors are
 * only worked at these buildings (the department head takes us to them).
 * Returns facility id → the latest of those touches.
 */
const CHAMPION_IN = new Set(["booked", "reached", "replied"]);
function championBuildings(acts = [], plays = []) {
  const forChampions = new Set(plays.filter((p) => (p.audience || []).includes("scheduler")).map((p) => String(p._id)));
  const out = new Map();
  for (const a of acts) {
    if (!a.facilityId || !CHAMPION_IN.has(a.outcome) || !forChampions.has(String(a.playId))) continue;
    const k = String(a.facilityId);
    if (!out.has(k) || new Date(a.at) > new Date(out.get(k).at)) out.set(k, a);
  }
  return out;
}
const shortDay = (d) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });

/** A leader as a calls / email / LinkedIn row. */
function contactTodo(c, fById, touch) {
  const f = fById.get(String(c.facilityId));
  return {
    kind: "contact",
    refId: String(c._id),
    facilityId: c.facilityId ? String(c.facilityId) : null,
    title: [c.name || c.email, c.title].filter(Boolean).join(", "),
    detail: [f?.name || c.facilityName || c.group, place(f)].filter(Boolean).join(" · "),
    phone: touch === "call" ? c.phone || phoneOf(f || {}) : "",
    email: touch === "email" ? c.email : "",
  };
}

/**
 * Who a calls / email / LinkedIn play should reach next, best first.
 * Plays for schedulers go to facilities (the front desk or the scheduler);
 * plays for leaders go to the leaders themselves.
 */
function peopleFor(play, { facilities = [], contacts = [], lastTouch = new Map(), now = new Date(), weekEnd = null, skip = new Set(), acts = [], plays = [] }) {
  const touch = TOUCH[play.channel];
  const rest = (REST_DAYS[touch] || 14) * DAY;
  const fresh = (id) => {
    const t = lastTouch.get(String(id));
    return !t || now - new Date(t) > rest;
  };
  const fById = new Map(facilities.map((f) => [String(f._id), f]));
  const open = (f) => f && !f.tenantId && !NOT_A_BUILDING.has(f.accountType) && !DONE_STAGE.test(f.stage || "");
  const tierOf = (f) => f?.tier || 9;
  const sizeOf = groupSizes(facilities);

  if ((play.audience || []).includes("scheduler")) {
    // Department heads we already have a name for come first, called or
    // emailed directly; then the front desk of buildings where we don't.
    const champions = new Set(ROLES.scheduler);
    const reachC = (c) => (touch === "call" ? c.phone || phoneOf(fById.get(String(c.facilityId)) || {}) : touch === "email" ? c.email : c.linkedin);
    const named = contacts
      .filter((c) => champions.has(c.role) && c.facilityId && open(fById.get(String(c.facilityId))) && reachC(c) && !skip.has(String(c._id)) && fresh(c._id) && fresh(c.facilityId))
      .sort((a, b) => tierOf(fById.get(String(a.facilityId))) - tierOf(fById.get(String(b.facilityId))) || String(a.name).localeCompare(String(b.name)));
    const covered = new Set(contacts.filter((c) => champions.has(c.role) && c.facilityId).map((c) => String(c.facilityId)));
    // Calls list every building to work, number or not: one without a number
    // says to look it up first (website, Google), so the list never runs dry.
    const reach = (f) => (touch === "call" ? true : touch === "email" ? f.scheduler?.email : "");
    const due = (f) => (f.nextDate && (!weekEnd || new Date(f.nextDate) < weekEnd) ? 0 : 1);
    const noPhone = (f) => (touch === "call" && !phoneOf(f) ? 1 : 0);
    const desks = facilities
      // A building where we already know a department head is worked through them, not the front desk.
      .filter((f) => open(f) && reach(f) && !skip.has(String(f._id)) && fresh(f._id) && !covered.has(String(f._id)))
      .sort((a, b) => due(a) - due(b) || groupFit(sizeOf(a)) - groupFit(sizeOf(b)) || tierOf(a) - tierOf(b) || noPhone(a) - noPhone(b) || new Date(a.lastCallDate || 0) - new Date(b.lastCallDate || 0) || String(a.name).localeCompare(String(b.name)))
      .map((f) => ({ ...facilityTodo(f, touch), ...(noPhone(f) ? { needsPhone: true } : {}) }));
    const one = new Set();
    const firstPerBuilding = named.filter((c) => (one.has(String(c.facilityId)) ? false : one.add(String(c.facilityId))));
    // The calls list is one list: executive directors where a department head is in come first
    // (step 3), then department heads we have a name for (step 2), then front desks (step 1).
    const inside = championBuildings(acts, plays);
    const executives = touch === "call"
      ? contacts
          .filter((c) => ROLES.director.includes(c.role) && c.facilityId && inside.has(String(c.facilityId)) && open(fById.get(String(c.facilityId))) && reachC(c) && !skip.has(String(c._id)) && fresh(c._id))
          .sort((a, b) => tierOf(fById.get(String(a.facilityId))) - tierOf(fById.get(String(b.facilityId))) || String(a.name).localeCompare(String(b.name)))
          .map((c) => {
            const a = inside.get(String(c.facilityId));
            const t = { ...contactTodo(c, fById, touch), phone: reachC(c), stage: "executive" };
            t.detail = [t.detail, `Department head: ${OUTCOMES[a.outcome] || "talked"} ${shortDay(a.at)}`].filter(Boolean).join(" · ");
            return t;
          })
      : [];
    return [...executives, ...firstPerBuilding.map((c) => ({ ...contactTodo(c, fById, touch), phone: touch === "call" ? reachC(c) : "", stage: "department_head" })), ...desks];
  }

  const roles = new Set((play.audience || []).flatMap((a) => ROLES[a] || []));
  const reach = (c) => (touch === "call" ? c.phone || phoneOf(fById.get(String(c.facilityId)) || {}) : touch === "email" ? c.email : c.linkedin);
  // Executive directors and administrators come after a department head is in at their building.
  const inside = championBuildings(acts, plays);
  const gated = (c) => ROLES.director.includes(c.role);
  const ready = (c) => !gated(c) || (c.facilityId && inside.has(String(c.facilityId)));
  // Group leaders sit on the group's record (or one of its buildings): both count as open.
  const forGroups = (play.audience || []).includes("operator");
  const openFor = (f) => (forGroups ? f && f.accountType !== "company" && !f.tenantId && !DONE_STAGE.test(f.stage || "") : open(f));
  const fit = (c) => (forGroups ? groupFit(sizeOf(fById.get(String(c.facilityId)))) : 0);
  return contacts
    .filter((c) => roles.has(c.role) && ready(c) && reach(c) && !skip.has(String(c._id)) && fresh(c._id) && (!c.facilityId || openFor(fById.get(String(c.facilityId))) || !fById.has(String(c.facilityId))))
    .sort((a, b) => fit(a) - fit(b) || tierOf(fById.get(String(a.facilityId))) - tierOf(fById.get(String(b.facilityId))) || String(a.name).localeCompare(String(b.name)))
    .map((c) => {
      const t = { ...contactTodo(c, fById, touch), phone: touch === "call" ? reach(c) : "" };
      const a = gated(c) && inside.get(String(c.facilityId));
      if (a) t.detail = [t.detail, `Department head: ${OUTCOMES[a.outcome] || "talked"} ${shortDay(a.at)}`].filter(Boolean).join(" · ");
      return t;
    });
}

/**
 * Why a calls / email play's list is shorter than its target, in plain
 * words: how many are on file, and how many were left out for each reason.
 */
function whyShort(play, { facilities = [], contacts = [], lastTouch = new Map(), now = new Date(), acts = [], plays = [] }) {
  const touch = TOUCH[play.channel];
  if (!touch) return null;
  const restDays = REST_DAYS[touch] || 14;
  const fresh = (id) => {
    const t = lastTouch.get(String(id));
    return !t || now - new Date(t) > restDays * DAY;
  };
  const fById = new Map(facilities.map((f) => [String(f._id), f]));
  const open = (f) => f && !f.tenantId && !NOT_A_BUILDING.has(f.accountType) && !DONE_STAGE.test(f.stage || "");
  const done = touch === "call" ? "called" : touch === "email" ? "emailed" : "messaged";
  const count = (list, test) => list.filter(test).length;
  if ((play.audience || []).includes("scheduler")) {
    const reach = (f) => (touch === "call" ? true : touch === "email" ? f.scheduler?.email : "");
    const live = facilities.filter(open);
    return {
      total: facilities.length,
      of: "facilities",
      reasons: [
        [facilities.length - live.length, "are customers, closed, groups or companies"],
        [count(live, (f) => !reach(f)), "have no scheduler email"],
        [count(live, (f) => reach(f) && !fresh(f._id)), `were ${done} in the last ${restDays} days`],
      ].filter(([n]) => n > 0),
      fix: touch === "call" ? "Import more facilities on Connections, or add them on Facilities." : "Add scheduler emails on Facilities.",
      page: "facilities",
    };
  }
  const roles = new Set((play.audience || []).flatMap((a) => ROLES[a] || []));
  const leaders = contacts.filter((c) => roles.has(c.role));
  const inside = championBuildings(acts, plays);
  const waiting = (c) => ROLES.director.includes(c.role) && !(c.facilityId && inside.has(String(c.facilityId)));
  const reach = (c) => (touch === "call" ? c.phone || phoneOf(fById.get(String(c.facilityId)) || {}) : touch === "email" ? c.email : c.linkedin);
  const live = leaders.filter((c) => !c.facilityId || !fById.has(String(c.facilityId)) || open(fById.get(String(c.facilityId))));
  const who = (play.audience || []).includes("operator") && !(play.audience || []).includes("director") ? "regional leaders and owners" : "executive directors and administrators";
  return {
    total: leaders.length,
    of: who,
    reasons: [
      [leaders.length - live.length, "work at customers or closed facilities"],
      [count(live, waiting), "are at buildings where no department head is in yet (talked, booked or replied)"],
      [count(live, (c) => !reach(c)), touch === "call" ? "have no phone" : touch === "email" ? "have no email" : "have no LinkedIn"],
      [count(live, (c) => reach(c) && !fresh(c._id)), `were ${done} in the last ${restDays} days`],
    ].filter(([n]) => n > 0),
    fix: (play.audience || []).includes("director")
      ? "Executive directors come after a department head is in at their building. Work \"Call the front desk\" first; when a department head talks with you or books a setup, their executive director shows up here."
      : `Add more ${who} on Leaders & contacts${touch === "call" ? ", with phone numbers" : touch === "email" ? ", with emails" : ""}.`,
    page: "people",
  };
}

/** Which weekday (0 = Monday) each of a play's n pieces goes out: spread out, never the weekend. */
const CONTENT_DAYS = { 1: [1], 2: [1, 3], 3: [0, 2, 4], 4: [0, 1, 3, 4], 5: [0, 1, 2, 3, 4] };
const contentDay = (i, n) => (CONTENT_DAYS[n] ? CONTENT_DAYS[n][i] : i % 5);

/** A content play's open pieces, next first: ready before drafts before ideas, then by due date, then by name. */
function queueFor(play, items) {
  return items
    .filter((i) => String(i.playId) === String(play._id) && i.status !== "published")
    .sort(
      (a, b) =>
        STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
        new Date(a.dueDate || 8.64e15) - new Date(b.dueDate || 8.64e15) ||
        String(a.title).localeCompare(String(b.title), "en", { numeric: true }),
    );
}

const contentTodo = (i) => ({ kind: "content", refId: String(i._id), title: i.title, detail: "", day: null });

/**
 * The to-dos to add for one play so its list reaches the weekly target.
 * `have` = to-dos already on this week's list for the play (refills only add).
 */
function todosFor(play, { items = [], facilities = [], contacts = [], groups = [], people = [], posts = [], acts = [], plays = [], lastTouch, now = new Date(), weekStart = null, weekEnd = null, have = [], removed = new Set(), taken = new Set() }) {
  const kind = listKind(play);
  if (!kind) return [];
  const n = weeklyCount(play);
  const onList = new Set(have.map((t) => String(t.refId)));
  const skip = new Set([...onList, ...removed, ...taken]);

  if (kind === "facebook") return facebookTodos(play, { groups, people, now, have, removed, cap: n });

  if (kind === "content") {
    const mine = items.filter((i) => String(i.playId) === String(play._id));
    const since = weekStart ? new Date(weekStart) : null;
    const publishedThisWeek = mine.filter((i) => i.status === "published" && i.publishedAt && since && new Date(i.publishedAt) >= since);
    if (play.weeklyTarget < 1) {
      // Every few weeks: on the list only when nothing went out in that time.
      const last = mine.filter((i) => i.status === "published" && i.publishedAt).sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt))[0];
      const every = Math.round(1 / play.weeklyTarget) * 7 * DAY;
      if (last && !publishedThisWeek.includes(last) && now - new Date(last.publishedAt) < every) return [];
    }
    const out = publishedThisWeek.filter((i) => !skip.has(String(i._id))).map(contentTodo);
    const left = n - have.length - out.length;
    // An idea that's already on the blog (same title) isn't a to-do.
    const onBlog = (i) => require("./blog").isBlogPlay(play) && (posts || []).some((x) => require("./blog").sameTitle(x.title, i.title));
    if (left > 0) out.push(...queueFor(play, items).filter((i) => !skip.has(String(i._id)) && !onBlog(i)).slice(0, left).map(contentTodo));
    return out.slice(0, Math.max(0, n - have.length));
  }

  const left = n - have.length;
  if (left <= 0 || play.startNew === false) return [];
  return peopleFor(play, { facilities, contacts, lastTouch, now, weekEnd, skip, acts, plays })
    .slice(0, left)
    .map((t, i) => ({ ...t, day: dayFor(have.length + i, n) }));
}

/**
 * Facebook groups: each group's next step (join, admin, offer, then
 * answers) up to the target, plus everyone waiting on a message, which
 * isn't capped. A group can get its next step the same week once the
 * first is done (keyed by group and step).
 */
function facebookTodos(play, { groups = [], people = [], now = new Date(), have = [], removed = new Set(), cap = 0 }) {
  const onList = new Set(have.map((t) => `${t.refId}:${t.action}`));
  const open = (t) => !onList.has(`${t.refId}:${t.action}`) && !removed.has(String(t.refId));
  const byId = new Map(groups.map((x) => [String(x._id), x]));
  const pById = new Map(people.map((x) => [String(x._id), x]));
  // A to-do is still open while its step is still the group's or person's next step; until then it doesn't get another.
  const stillNext = (t) => {
    const step = t.kind === "fbgroup" ? (byId.get(String(t.refId)) ? fbRules.nextGroupStep(byId.get(String(t.refId)), now) : null) : pById.get(String(t.refId)) ? fbRules.nextPersonStep(pById.get(String(t.refId)), now) : null;
    return step?.action === t.action;
  };
  const pending = new Set(have.filter(stillNext).map((t) => String(t.refId)));
  const groupSlots = cap - have.filter((t) => t.kind === "fbgroup").length;
  const g = fbRules.groupTodos(groups, { n: 1000, now }).filter((t) => open(t) && !pending.has(t.refId)).slice(0, Math.max(0, groupSlots));
  const p = fbRules.personTodos(people, byId, { now }).filter((t) => open(t) && !pending.has(t.refId));
  return [...g, ...p].map((t) => ({ ...t, day: null }));
}

// ── Follow-ups: what happened on a call or email decides what comes next ──
/** Call and email outcomes you can log. */
const OUTCOMES = {
  booked: "Booked the setup",
  callback: "Call back",
  reached: "Talked",
  voicemail: "Left a voicemail",
  no_answer: "No answer",
  not_interested: "Not interested",
  wrong_number: "Wrong number",
  left: "No longer works there",
  replied: "They replied",
};
// Any of these, on any play, takes the person off cold lists and ends their sequences.
// "left" stops the person, not the building: someone else works there now.
const STOP = new Set(["booked", "not_interested", "wrong_number", "replied", "left"]);
const RETRY = new Set(["voicemail", "no_answer"]);
const MAX_TRIES = 3; // a voicemail or no answer gets tried up to 3 times, two days apart
const RETRY_DAYS = 2;
const STOP_DAYS = 180;

/** A Saturday or Sunday moves to Monday. */
function weekday(d) {
  const x = new Date(d);
  const wd = x.getUTCDay();
  if (wd === 6) x.setTime(x.getTime() + 2 * DAY);
  if (wd === 0) x.setTime(x.getTime() + DAY);
  return x;
}

/** People (facility or contact ids) with a stopping outcome in the last six months. */
function stoppedIds(acts, now = new Date()) {
  const out = new Set();
  for (const a of acts) {
    if (!STOP.has(a.outcome) || now - new Date(a.at) > STOP_DAYS * DAY) continue;
    if (a.outcome === "left" && !a.contactId) continue; // the scheduler left; the building stays on the list to find the new one
    if (a.contactId) out.add(String(a.contactId));
    if (a.facilityId && !a.contactId) out.add(String(a.facilityId));
  }
  return out;
}

/**
 * What a calls or email play owes this week because of what already
 * happened: email 2 and 3 on their days after email 1, a call-back on the
 * day they asked for, another try two days after a voicemail or no answer
 * (up to 3 tries). Anyone who replied, booked, said no, or was a wrong
 * number is done. Not capped by the weekly target.
 */
function followUpTodos(play, { acts = [], facilities = [], contacts = [], plays = [], now = new Date(), weekStart, weekEnd, have = [] }) {
  const touch = TOUCH[play.channel];
  if (!touch || touch === "linkedin") return [];
  if (play.seedKey === "email-recaps") return recapTodos(play, { acts, facilities, contacts, plays, now, weekStart, weekEnd, have });
  const forSchedulers = (play.audience || []).includes("scheduler");
  const fById = new Map(facilities.map((f) => [String(f._id), f]));
  const cById = new Map(contacts.map((c) => [String(c._id), c]));
  const start = new Date(weekStart);
  const end = new Date(weekEnd);
  // On the calls list a touch with a person (a department head, an executive director) follows up
  // with that person; a front-desk touch follows up with the building.
  const keyOf = (a) => (a.contactId && (!forSchedulers || cById.has(String(a.contactId))) ? `c:${a.contactId}` : forSchedulers && a.facilityId ? `f:${a.facilityId}` : "");
  const groups = new Map();
  for (const a of acts) {
    if (String(a.playId) !== String(play._id) || a.kind !== touch) continue;
    const k = keyOf(a);
    if (!k) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(a);
  }
  const onList = new Set(have.map((t) => `${t.refId}:${t.fkey || ""}`));
  const stopped = stoppedIds(acts, now);
  const out = [];
  for (const [id, list] of groups) {
    list.sort((a, b) => new Date(a.at) - new Date(b.at));
    const last = list[list.length - 1];
    let due = null;
    let fkey = "";
    let reason = "";
    let step = null;
    if (touch === "email") {
      const sent = Math.max(...list.map((a) => a.step || 1));
      const gaps = play.followUps || [];
      if (sent - 1 >= gaps.length) continue;
      due = weekday(new Date(new Date(list[0].at).getTime() + gaps[sent - 1] * DAY));
      step = sent + 1;
      fkey = `email:${step}`;
      reason = `Email ${step} · day ${gaps[sent - 1]}`;
    } else if (last.outcome === "callback") {
      due = weekday(last.nextDate ? new Date(last.nextDate) : new Date(new Date(last.at).getTime() + RETRY_DAYS * DAY));
      fkey = `callback:${new Date(last.at).toISOString().slice(0, 10)}`;
      reason = "Call back";
    } else if (RETRY.has(last.outcome)) {
      let tries = 0;
      for (let i = list.length - 1; i >= 0 && RETRY.has(list[i].outcome); i -= 1) tries += 1;
      if (tries >= MAX_TRIES) continue;
      due = weekday(new Date(new Date(last.at).getTime() + RETRY_DAYS * DAY));
      fkey = `retry:${tries + 1}:${new Date(last.at).toISOString().slice(0, 10)}`;
      reason = `Try again (${tries + 1} of ${MAX_TRIES})`;
    } else continue;
    const [kindKey, rawId] = [id.slice(0, 1), id.slice(2)];
    if (stopped.has(rawId) || due >= end || onList.has(`${rawId}:${fkey}`)) continue;
    const c = kindKey === "c" ? cById.get(rawId) : null;
    const row = c ? { ...contactTodo(c, fById, touch), ...(forSchedulers ? { stage: ROLES.director.includes(c.role) ? "executive" : "department_head" } : {}) } : kindKey === "f" && fById.get(rawId) ? facilityTodo(fById.get(rawId), touch) : null;
    if (!row) continue;
    const day = due < start ? 0 : Math.min(6, Math.floor((due - start) / DAY));
    out.push({ ...row, day, step, fkey, reason: last.notes && touch === "call" ? `${reason}: ${String(last.notes).slice(0, 80)}` : reason });
  }
  return out.sort((a, b) => a.day - b.day);
}

/**
 * The recap email owed after each real conversation on a call: the latest
 * call with a person logged as Talked or Booked the setup, in the last week,
 * with no recap sent since. One per person.
 */
const RECAP = new Set(["reached", "booked"]);
function recapTodos(play, { acts = [], facilities = [], contacts = [], plays = [], now = new Date(), weekStart, weekEnd, have = [] }) {
  const calls = new Set(plays.filter((p) => p.channel === "calls").map((p) => String(p._id)));
  const fById = new Map(facilities.map((f) => [String(f._id), f]));
  const cById = new Map(contacts.map((c) => [String(c._id), c]));
  const start = new Date(weekStart || now);
  const end = new Date(weekEnd || now.getTime() + 7 * DAY);
  const since = new Date(start.getTime() - 7 * DAY);
  const latest = new Map();
  for (const a of acts) {
    if (!calls.has(String(a.playId)) || a.kind !== "call" || !RECAP.has(a.outcome) || !a.contactId || new Date(a.at) < since || new Date(a.at) >= end) continue;
    const k = String(a.contactId);
    if (!latest.has(k) || new Date(a.at) > new Date(latest.get(k).at)) latest.set(k, a);
  }
  const onList = new Set(have.map((t) => `${t.refId}:${t.fkey || ""}`));
  const out = [];
  for (const [cid, a] of latest) {
    const c = cById.get(cid);
    if (!c) continue;
    const sent = acts.some((x) => String(x.playId) === String(play._id) && x.kind === "email" && String(x.contactId) === cid && new Date(x.at) >= new Date(a.at));
    const fkey = `recap:${String(a._id || new Date(a.at).toISOString())}`;
    if (sent || onList.has(`${cid}:${fkey}`)) continue;
    const at = new Date(a.at);
    const day = at < start ? 0 : Math.min(6, Math.floor((at - start) / DAY));
    out.push({
      ...contactTodo(c, fById, "email"),
      stage: ROLES.director.includes(c.role) ? "executive" : "department_head",
      day,
      fkey,
      reason: `Recap: ${OUTCOMES[a.outcome]} ${shortDay(a.at)}${c.email ? "" : " (add their email)"}`,
    });
  }
  return out.sort((x, y) => x.day - y.day);
}

/** What else you could do for a play beyond the list: the next people, or later content. */
function moreFor(play, ctx, limit = 8) {
  const kind = listKind(play);
  if (!kind) return [];
  const skip = new Set([...(ctx.have || []).map((t) => String(t.refId)), ...(ctx.removed || []), ...(ctx.taken || [])]);
  if (kind === "content") return queueFor(play, ctx.items || []).filter((i) => !skip.has(String(i._id))).slice(0, limit).map(contentTodo);
  if (kind === "facebook") {
    const keys = new Set((ctx.have || []).map((t) => `${t.refId}:${t.action}`));
    return fbRules.groupTodos(ctx.groups || [], { n: 1000, now: ctx.now }).filter((t) => !keys.has(`${t.refId}:${t.action}`) && !(ctx.removed || new Set()).has(t.refId)).slice(0, limit);
  }
  if (play.startNew === false) return [];
  return peopleFor(play, { ...ctx, skip }).slice(0, limit);
}

module.exports = { groupSizes, groupFit, recapTodos, championBuildings, OUTCOMES, STOP, stoppedIds, followUpTodos, facilityTodo, contactTodo, listKind, weeklyCount, dayFor, peopleFor, queueFor, todosFor, moreFor, facebookTodos, whyShort, contentDay, TOUCH };
