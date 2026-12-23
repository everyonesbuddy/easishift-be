// utils/bidding.js
// Pure logic for shift and vacation bidding. Works on a bid document (or a
// plain object of the same shape) and returns events the caller acts on
// (e.g. "text this person: it's your turn"). No database calls here.

const RULE_KEYS = ["seniority", "rank", "badge", "name"];

const idOf = (v) => String(v?._id ?? v);

const time = (d) => {
  if (!d) return null;
  const t = new Date(d).getTime();
  return Number.isNaN(t) ? null : t;
};

// Nulls always sort last, whatever the direction.
const nullsLast = (a, b, cmp) => {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return cmp(a, b);
};

const COMPARE = {
  // Earliest seniority date picks first.
  seniority: (a, b) => nullsLast(time(a.seniorityDate), time(b.seniorityDate), (x, y) => x - y),
  // Highest rank level picks first.
  rank: (a, b) => nullsLast(a.rankLevel, b.rankLevel, (x, y) => y - x),
  // Lowest badge number picks first ("0042" before "105").
  badge: (a, b) =>
    nullsLast(a.badgeNumber || null, b.badgeNumber || null, (x, y) =>
      String(x).localeCompare(String(y), undefined, { numeric: true }),
    ),
  name: (a, b) => String(a.name || "").localeCompare(String(b.name || "")),
};

/** Clean up a rule from user input: known keys, no repeats, at least one. */
function normalizeRule(input = {}) {
  const order = Array.from(
    new Set((Array.isArray(input.order) ? input.order : []).filter((k) => RULE_KEYS.includes(k))),
  );
  return { order: order.length ? order : ["seniority", "badge"], manual: Boolean(input.manual) };
}

/** Sort people by the rule's keys, in order; name is the final tie-break. */
function orderPeople(people, rule) {
  const keys = [...normalizeRule(rule).order];
  if (!keys.includes("name")) keys.push("name");
  return [...people].sort((a, b) => {
    for (const key of keys) {
      const c = COMPARE[key](a, b);
      if (c) return c;
    }
    return 0;
  });
}

function takenCount(bid, slotId) {
  const id = idOf(slotId);
  let n = 0;
  for (const p of bid.participants || []) for (const pick of p.picks || []) if (idOf(pick.slotId) === id) n += 1;
  return n;
}

function remainingBySlot(bid) {
  const out = {};
  for (const s of bid.slots || []) out[idOf(s._id)] = Math.max(0, s.capacity - takenCount(bid, s._id));
  return out;
}

const anyRemaining = (bid) => Object.values(remainingBySlot(bid)).some((n) => n > 0);

const byPosition = (bid) => [...(bid.participants || [])].sort((a, b) => a.position - b.position);

function current(bid) {
  return (bid.participants || []).find((p) => p.status === "picking") || null;
}

function log(bid, action, { staffId = null, byUserId = null, note = "", now = new Date() } = {}) {
  if (!Array.isArray(bid.history)) bid.history = [];
  bid.history.push({ at: now, action, staffId, byUserId, note });
}

/**
 * Hand the turn to the next person waiting. Moves to the next round (vacation)
 * when everyone has had a turn, and closes the bid when no one is left or
 * every slot is full. Returns events.
 */
function startNext(bid, now = new Date()) {
  const events = [];
  if (bid.status !== "open" || current(bid)) return events;
  if (!anyRemaining(bid)) return close(bid, now, "Every slot is full");

  const next = byPosition(bid).find((p) => p.status === "waiting");
  if (next) {
    next.status = "picking";
    next.turnStartedAt = now;
    next.notifiedAt = null;
    events.push({ type: "turn", staffId: idOf(next.staffId) });
    return events;
  }

  const perPerson = bid.picksPerPerson || 1;
  if ((bid.round || 1) < perPerson) {
    bid.round = (bid.round || 1) + 1;
    let any = false;
    for (const p of bid.participants) {
      if ((p.picks || []).length < perPerson) {
        p.status = "waiting";
        any = true;
      }
    }
    log(bid, "round", { note: `Round ${bid.round} started`, now });
    if (any) return events.concat(startNext(bid, now));
  }
  return close(bid, now, "Everyone has had a turn");
}

function close(bid, now = new Date(), note = "") {
  bid.status = "closed";
  bid.closedAt = now;
  for (const p of bid.participants || []) if (p.status === "picking") p.status = "skipped";
  log(bid, "closed", { note, now });
  return [{ type: "closed" }];
}

/**
 * Open a draft bid. people = staff records (with seniorityDate, rankLevel,
 * badgeNumber, name). In manual mode the participants keep the order saved
 * on the bid; otherwise they're ordered by the rule.
 */
function openBid(bid, people, { now = new Date(), byUserId = null } = {}) {
  if (bid.status !== "draft") throw new Error("Only a draft bid can be opened");
  if (!(bid.slots || []).length) throw new Error("Add at least one slot first");
  if (!bid.rule?.manual) {
    const ordered = orderPeople(people, bid.rule);
    bid.participants = ordered.map((person, i) => ({
      staffId: person._id,
      position: i + 1,
      status: "waiting",
      picks: [],
    }));
  } else {
    bid.participants = byPosition(bid).map((p, i) => ({ ...(p.toObject ? p.toObject() : p), position: i + 1, status: "waiting", picks: [] }));
  }
  if (!bid.participants.length) throw new Error("Add at least one person first");
  bid.status = "open";
  bid.round = 1;
  bid.openedAt = now;
  log(bid, "opened", { byUserId, now });
  return startNext(bid, now);
}

/** Skip whoever is picking if their time ran out. */
function expireTurn(bid, now = new Date()) {
  const p = current(bid);
  if (!p || bid.status !== "open") return [];
  const limit = (bid.turnMinutes || 240) * 60 * 1000;
  if (now.getTime() - new Date(p.turnStartedAt).getTime() < limit) return [];
  p.status = "skipped";
  log(bid, "skipped", { staffId: p.staffId, note: "Time ran out", now });
  return [{ type: "skipped", staffId: idOf(p.staffId) }].concat(startNext(bid, now));
}

/** Close a bid whose closing time has passed. */
function closeIfDue(bid, now = new Date()) {
  if (bid.status === "open" && bid.closesAt && now >= new Date(bid.closesAt)) {
    return close(bid, now, "Closing time reached");
  }
  return [];
}

/**
 * Record a pick. byUserId null = the person picking for themselves (only on
 * their turn). A supervisor (byUserId set) can pick for the person whose turn
 * it is, or for someone skipped this round.
 */
function pick(bid, { staffId, slotId, byUserId = null, now = new Date() }) {
  if (bid.status !== "open") throw new Error("This bid isn't open");
  const p = (bid.participants || []).find((x) => idOf(x.staffId) === idOf(staffId));
  if (!p) throw new Error("This person isn't in the bid");
  const onTurn = p.status === "picking";
  if (!byUserId && !onTurn) throw new Error("It isn't your turn yet");
  if (byUserId && !onTurn && p.status !== "skipped") {
    throw new Error("A supervisor can pick for the person picking now or someone who was skipped");
  }
  const perPerson = bid.picksPerPerson || 1;
  if ((p.picks || []).length >= perPerson) throw new Error("No picks left");
  const slot = (bid.slots || []).find((s) => idOf(s._id) === idOf(slotId));
  if (!slot) throw new Error("That slot isn't in this bid");
  if ((p.picks || []).some((x) => idOf(x.slotId) === idOf(slotId))) throw new Error("Already picked that slot");
  if (takenCount(bid, slotId) >= slot.capacity) throw new Error("That slot is full");

  p.picks = [...(p.picks || []), { slotId: slot._id, round: bid.round || 1, at: now, byUserId }];
  p.status = p.picks.length >= perPerson ? "done" : "picked";
  log(bid, "picked", { staffId: p.staffId, byUserId, note: slot.name, now });
  const events = [{ type: "picked", staffId: idOf(p.staffId), slotId: idOf(slot._id) }];
  return onTurn ? events.concat(startNext(bid, now)) : events;
}

/** The person whose turn it is passes (keeps any earlier picks). */
function pass(bid, { staffId, byUserId = null, now = new Date() }) {
  const p = current(bid);
  if (!p || idOf(p.staffId) !== idOf(staffId)) throw new Error("It isn't this person's turn");
  p.status = "skipped";
  log(bid, "passed", { staffId: p.staffId, byUserId, now });
  return startNext(bid, now);
}

/** Who got what: [{ staffId, slotIds[] }] in pick order. */
function results(bid) {
  return byPosition(bid).map((p) => ({ staffId: idOf(p.staffId), slotIds: (p.picks || []).map((x) => idOf(x.slotId)) }));
}

module.exports = {
  RULE_KEYS,
  normalizeRule,
  orderPeople,
  remainingBySlot,
  current,
  startNext,
  openBid,
  expireTurn,
  closeIfDue,
  pick,
  pass,
  close,
  results,
};
