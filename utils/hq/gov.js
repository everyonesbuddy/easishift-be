/**
 * HQ government contracts: what the SAM.gov feed searches for, which
 * listings are worth a look, and the deadlines that become to-dos. Pure.
 */
const DAY = 24 * 60 * 60 * 1000;

const STATUSES = {
  new: "New",
  reviewing: "Reviewing",
  bidding: "Bidding",
  submitted: "Submitted",
  won: "Won",
  lost: "Lost",
  passed: "Not for us",
};
const OPEN = new Set(["reviewing", "bidding"]);

/**
 * What we ask SAM.gov for each day: software publishers, and titles with the
 * words buyers use. Kept short and narrow: SAM.gov limits requests a day and
 * is slow to send big result sets (the general software codes 541511 and
 * 541512 are thousands of listings, nearly all off-topic, so we search by
 * title instead and still catch the scheduling ones under any code).
 */
const SEARCHES = [
  { title: "scheduling", why: "\"scheduling\" in the title" },
  { title: "staffing", why: "\"staffing\" in the title" },
  { title: "workforce", why: "\"workforce\" in the title" },
  { title: "timekeeping", why: "\"timekeeping\" in the title" },
  { ncode: "513210", why: "Software publishers (513210)" },
];

// A listing is worth a look when its title is about scheduling people.
const RELEVANT = [
  /schedul\w*\s+(software|system|solution|tool|application|platform|module|subscription|licen[cs]e|service)/i,
  /(staff|staffing|nurse|nursing|employee|personnel|shift|workforce|crew|physician|provider|caregiver)\s+(schedul|roster)/i,
  /workforce\s+management/i,
  /time\s*(and|&)\s*attendance/i,
  /timekeeping/i,
  /nurse\s+staffing|staffing\s+(software|system|solution)/i,
  /\b(kronos|ukg|qgenda|shiftwizard|smartlinx|api healthcare|when i work|deputy|humanity)\b/i,
];
const isRelevant = (title) => RELEVANT.some((r) => r.test(String(title || "")));

// Notices that aren't something you can respond to.
const SKIP_TYPES = /award notice|justification|sale of surplus|intent to bundle/i;

const date = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** A SAM.gov opportunity as a listing, or null if it isn't one for us. */
function fromSam(o, why = "") {
  if (!o?.noticeId || !o.title) return null;
  if (SKIP_TYPES.test(o.type || "") || SKIP_TYPES.test(o.baseType || "")) return null;
  if (String(o.active || "Yes").toLowerCase() === "no") return null;
  if (!isRelevant(o.title)) return null;
  const agency = String(o.fullParentPathName || o.department || "")
    .split(".")
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    source: "sam",
    noticeId: String(o.noticeId),
    title: String(o.title).slice(0, 400),
    agency: (agency.length > 1 ? `${agency[0]} · ${agency[agency.length - 1]}` : agency[0] || "").slice(0, 300),
    level: "federal",
    state: o.placeOfPerformance?.state?.code || "",
    solicitationNumber: o.solicitationNumber || "",
    noticeType: o.type || o.baseType || "",
    setAside: o.typeOfSetAsideDescription || "",
    naics: o.naicsCode || "",
    url: o.uiLink || `https://sam.gov/opp/${o.noticeId}/view`,
    postedAt: date(o.postedDate),
    dueAt: date(o.responseDeadLine),
    matched: why,
  };
}

/** MM/dd/yyyy, as SAM.gov wants it. */
function samDate(d) {
  const x = new Date(d);
  return `${String(x.getUTCMonth() + 1).padStart(2, "0")}/${String(x.getUTCDate()).padStart(2, "0")}/${x.getUTCFullYear()}`;
}

/** The posted-date window for the next pull: from a day before the last one (or 30 days back), at most a year. */
function window(lastFetchAt, now = new Date()) {
  const from = lastFetchAt ? new Date(new Date(lastFetchAt).getTime() - DAY) : new Date(now.getTime() - 30 * DAY);
  const earliest = new Date(now.getTime() - 364 * DAY);
  return { postedFrom: samDate(from < earliest ? earliest : from), postedTo: samDate(now) };
}

const CHECKLIST = [
  "Read the whole listing and every attachment",
  "Note what they're asking for and how they'll score it",
  "Send questions before the questions deadline",
  "Check the registration they require (SAM.gov entity for federal, the state's vendor registration for state and county)",
  "Work out pricing",
  "Write the response: what we'll do, how, and who we've done it for",
  "Fill in and sign the required forms",
  "Submit, and save the confirmation",
];

const short = (d, tz) => new Date(d).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", ...(tz ? { timeZone: tz } : {}) });

/**
 * Deadline to-dos for the listings you're going after: questions due within
 * a week, responses due within two weeks, a bid-or-pass decision for ones
 * still being reviewed, and responses whose due date has passed.
 */
function deadlineTodos(listings, { now = new Date(), tz } = {}) {
  const out = [];
  for (const l of listings) {
    if (!OPEN.has(l.status)) continue;
    const id = String(l._id);
    const due = l.dueAt ? new Date(l.dueAt) : null;
    const q = l.questionsDueAt ? new Date(l.questionsDueAt) : null;
    const base = { refId: id, url: l.url || "", listing: l.title, agency: l.agency || "" };
    if (q && q >= now && q - now <= 7 * DAY) out.push({ ...base, kind: "questions", at: q, title: `Questions due ${short(q, tz)}`, detail: "Send any questions before this, or you can't ask later." });
    if (due && due < now) {
      out.push({ ...base, kind: "overdue", at: due, title: `Due date passed (${short(due, tz)})`, detail: l.status === "bidding" ? "Mark it submitted, or not for us." : "Mark it not for us, or fix the date." });
    } else if (due && due - now <= 14 * DAY) {
      out.push(
        l.status === "reviewing"
          ? { ...base, kind: "decide", at: due, title: `Bid or pass? Due ${short(due, tz)}`, detail: "Decide now, so there's time to write a good response." }
          : { ...base, kind: "due", at: due, title: `Response due ${short(due, tz)}`, detail: `${(l.checklist || []).filter((c) => c.done).length} of ${(l.checklist || []).length} steps done.` },
      );
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

// Where listings turn up, to pick from when adding one (any other name works too).
const SOURCES = ["SAM.gov", "Euna Supplier Network", "Georgia Procurement Registry", "Sourcewell", "BidNet Direct", "DemandStar", "Periscope / BidSync", "A city or county website", "A state agency's website", "An email from the agency"];

// ── Places we check by hand ────────────────────────────────────────────────

const REGISTRATION = {
  not_started: "Not signed up",
  pending: "Waiting on them",
  registered: "Signed up",
  blocked: "Stuck",
};

// What to type into a portal's search box. Buyers rarely say "scheduling
// software", so the list covers the other ways they describe it.
const TERMS = ["scheduling software", "staff scheduling", "workforce management", "time and attendance", "timekeeping", "nurse staffing"];

/** The places worth checking from the start; added once, edited freely after. */
const PORTAL_STARTERS = [
  {
    name: "Euna Supplier Network",
    level: "other",
    terms: TERMS,
    how: "Open each agency you follow and look at its open bids. Agencies marked Incomplete need more paperwork (insurance, W-9) before you can bid there.",
  },
  {
    name: "Georgia Procurement Registry",
    url: "https://ssl.doas.state.ga.us/gpr/",
    level: "state",
    state: "GA",
    terms: TERMS,
    how: "Search open bids by keyword, then by NIGP code (208 software, 920 software services, 958 management services). Turn on the GA@WORK email alerts for those codes so new ones come to you.",
  },
  {
    name: "Sourcewell",
    url: "https://www.sourcewell-mn.gov/",
    level: "cooperative",
    terms: ["scheduling", "workforce management", "public safety software"],
    how: "Check upcoming solicitations. A Sourcewell contract lets any member agency buy without its own bid, so one win reaches many buyers.",
    everyDays: 30,
  },
];

/** Is a check due? Never checked, or the last one was everyDays ago or more. */
function portalDueAt(p) {
  if (!p.lastCheckedAt) return null; // due now
  return new Date(new Date(p.lastCheckedAt).getTime() + (p.everyDays || 7) * DAY);
}

/**
 * To-dos for the places we check by hand: a check when one is due, and
 * finishing the sign-up where it hasn't started. Stuck ones wait for the
 * thing they're stuck on, so they show on the Government page, not here.
 */
function portalTodos(portals, { now = new Date(), tz } = {}) {
  const out = [];
  for (const p of portals) {
    if (p.active === false) continue;
    const base = { refId: String(p._id), url: p.url || "", listing: p.name, agency: "" };
    const due = portalDueAt(p);
    if (!due || due <= now) {
      const terms = (p.terms || []).filter(Boolean);
      out.push({
        ...base,
        kind: "portal",
        at: due || now,
        title: p.lastCheckedAt ? `Check for bids (last ${short(p.lastCheckedAt, tz)})` : "Check for bids (never checked)",
        detail: terms.length ? `Search: ${terms.join(", ")}` : "Look through the open bids.",
      });
    }
    if (p.registration === "not_started") out.push({ ...base, kind: "register", at: now, title: "Sign up as a supplier", detail: "Most places won't send you bids, or let you respond, until you're registered." });
  }
  return out.sort((a, b) => a.at - b.at);
}

module.exports = { SOURCES, STATUSES, SEARCHES, RELEVANT, isRelevant, fromSam, samDate, window, CHECKLIST, deadlineTodos, REGISTRATION, TERMS, PORTAL_STARTERS, portalDueAt, portalTodos };
