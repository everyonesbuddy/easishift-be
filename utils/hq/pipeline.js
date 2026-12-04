/**
 * The pipeline: every building we're working, by how far it's got, from
 * what actually happened (calls, emails and their outcomes) and whether it
 * uses WiserShifts. Not the free-text stage on the record, which drifts.
 *
 *   calling   called or emailed, nobody reached yet
 *   reached   talked with someone, or they replied
 *   booked    a setup is booked
 *   trial     has a workspace, not paying yet
 *   paying    paying
 *
 * Buildings never touched are only counted (that's the call list, not the
 * pipeline). A building whose last word was "not interested" or a wrong
 * number is set aside and counted, unless it's since moved further.
 * Pure; tested.
 */
const COLUMNS = [
  { key: "calling", label: "Calling", note: "Called or emailed, nobody reached yet" },
  { key: "reached", label: "Reached someone", note: "Talked with someone, or they replied" },
  { key: "booked", label: "Setup booked", note: "A setup is on the calendar" },
  { key: "trial", label: "Trial", note: "Using WiserShifts, not paying yet" },
  { key: "paying", label: "Paying", note: "Paying customers" },
];

const REACHED = new Set(["reached", "replied", "callback"]);
const DEAD = new Set(["not_interested", "wrong_number"]);
const OUTCOME_LABEL = { booked: "Booked the setup", callback: "Call back", reached: "Talked", voicemail: "Left a voicemail", no_answer: "No answer", not_interested: "Not interested", wrong_number: "Wrong number", left: "No longer works there", replied: "They replied" };

function pipeline({ facilities = [], acts = [], workspaces = [], now = new Date() } = {}) {
  const wsById = new Map(workspaces.map((w) => [String(w.tenantId), w]));
  const actsBy = new Map();
  for (const a of acts) {
    if (!a.facilityId) continue;
    const k = String(a.facilityId);
    if (!actsBy.has(k)) actsBy.set(k, []);
    actsBy.get(k).push(a);
  }
  const cards = [];
  let untouched = 0;
  let setAside = 0;
  for (const f of facilities) {
    if (f.accountType === "group" || f.test) continue;
    const list = (actsBy.get(String(f._id)) || []).sort((a, b) => new Date(b.at) - new Date(a.at));
    const w = f.tenantId ? wsById.get(String(f.tenantId)) : null;
    let col = null;
    if (w) col = w.paid ? "paying" : "trial";
    else if (list.some((a) => a.outcome === "booked")) col = "booked";
    else if (list.some((a) => REACHED.has(a.outcome))) col = "reached";
    else if (list.length) col = "calling";
    if (!col) {
      untouched += 1;
      continue;
    }
    const last = list[0] || null;
    // Not interested / wrong number as the last word puts it aside, unless it's already using WiserShifts.
    if (!w && last && DEAD.has(last.outcome)) {
      setAside += 1;
      continue;
    }
    const nextDate = f.nextDate ? new Date(f.nextDate) : null;
    cards.push({
      _id: String(f._id),
      name: f.name,
      group: f.group || "",
      place: [f.city, f.state].filter(Boolean).join(", "),
      column: col,
      lastAt: last ? last.at : null,
      lastWhat: last ? OUTCOME_LABEL[last.outcome] || (last.kind === "email" ? "Emailed" : last.kind === "call" ? "Called" : "Note") : "",
      touches: list.length,
      nextStep: f.nextStep || "",
      nextDate,
      late: Boolean(nextDate && nextDate < now),
      noNext: !nextDate && !f.nextStep && col !== "paying",
      trialDaysLeft: w && !w.paid ? w.trialDaysLeft ?? null : null,
    });
  }
  // In each column: what's late first, then the next due, then the most recently touched.
  const order = (a, b) =>
    Number(b.late) - Number(a.late) ||
    (a.nextDate && b.nextDate ? a.nextDate - b.nextDate : a.nextDate ? -1 : b.nextDate ? 1 : 0) ||
    new Date(b.lastAt || 0) - new Date(a.lastAt || 0);
  return {
    columns: COLUMNS.map((c) => {
      const list = cards.filter((x) => x.column === c.key).sort(order);
      return { ...c, count: list.length, cards: list };
    }),
    untouched,
    setAside,
  };
}

module.exports = { pipeline, COLUMNS };
