/**
 * "Ask for a referral" to-dos for This week. The department-head referral
 * play has no weekly target (you ask when someone's had a good run with
 * WiserShifts), so it never made to-dos and was easy to forget. This
 * works out who's due:
 *
 * - department heads (our champions) at a building that uses WiserShifts:
 *   paying, or set up two weeks or more;
 * - not asked on the referral play in the last 30 days;
 * - a building in use with no department head on file gets one to-do to
 *   add them, since that's who you'd ask.
 *
 * Pure; tested.
 */
const { CHAMPIONS, LABELS } = require("./roles");

const DAY = 24 * 60 * 60 * 1000;
const GAP_DAYS = 30; // ask again after this long
const MIN_DAYS = 14; // using it this long before the first ask

const shortDay = (d) => new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });

/**
 * facilities, contacts: HQ records (tests already left out).
 * workspaces: [{ tenantId, paid, createdAt }] for the facilities' tenants.
 * asks: activities on the referral play ({ contactId, facilityId, at }).
 */
function referralAsks({ facilities = [], contacts = [], workspaces = [], asks = [], now = new Date() } = {}) {
  const wsById = new Map(workspaces.map((w) => [String(w.tenantId), w]));
  const live = new Map();
  for (const f of facilities) {
    if (!f.tenantId) continue;
    const w = wsById.get(String(f.tenantId));
    if (!w) continue;
    const days = w.createdAt ? Math.floor((now - new Date(w.createdAt)) / DAY) : 0;
    if (w.paid || days >= MIN_DAYS) live.set(String(f._id), { f, since: w.createdAt || null });
  }
  const lastAsk = new Map();
  for (const a of asks) {
    if (!a.contactId) continue;
    const k = String(a.contactId);
    if (!lastAsk.has(k) || new Date(a.at) > lastAsk.get(k)) lastAsk.set(k, new Date(a.at));
  }
  const champs = new Set(CHAMPIONS);
  const out = [];
  const covered = new Set();
  for (const c of contacts) {
    if (!champs.has(c.role) || !c.facilityId) continue;
    const place = live.get(String(c.facilityId));
    if (!place) continue;
    covered.add(String(c.facilityId));
    const last = lastAsk.get(String(c._id)) || null;
    if (last && now - last < GAP_DAYS * DAY) continue;
    const name = String(c.name || c.email || "the department head").trim();
    const first = name.split(/\s+/)[0];
    const job = c.title || LABELS[c.role] || "Department head";
    out.push({
      kind: "ask",
      refId: String(c._id),
      facilityId: String(c.facilityId),
      phone: c.phone || "",
      email: c.email || "",
      title: `Ask ${first} for a referral`,
      detail: [`${job} at ${place.f.name}`, last ? `last asked ${shortDay(last)}` : "never asked"].join(" · "),
      lastAsked: last,
    });
  }
  for (const [id, { f }] of live) {
    if (covered.has(id)) continue;
    out.push({
      kind: "add",
      refId: id,
      facilityId: id,
      title: `Add the department head at ${f.name}`,
      detail: "They use WiserShifts. Add who builds the schedule so you can ask them for referrals.",
    });
  }
  // Never asked first, then the longest since.
  return out.sort((a, b) => (a.kind === "add") - (b.kind === "add") || (a.lastAsked ? a.lastAsked.getTime() : 0) - (b.lastAsked ? b.lastAsked.getTime() : 0));
}

module.exports = { referralAsks, GAP_DAYS, MIN_DAYS, REFERRAL_KEY: "calls-champion-referrals" };
