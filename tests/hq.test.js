const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");

const { roleFromTitle } = require("../utils/hq/roles");
const { domainOf } = require("../utils/hq/domain");
const { buildPlays } = require("../utils/hq/plays");
const { normalize } = require("../utils/hq/importCsv");
const { matchFacility } = require("../utils/hq/linkSignups");
const { summarizeWorkspace } = require("../utils/hq/productSignals");
const { isBotClick } = require("../utils/hq/klaviyo");
const { signJwt } = require("../utils/hq/google");

const DAY = 86400000;
const NOW = new Date("2026-10-29T15:00:00Z");
const ago = (d) => new Date(NOW - d * DAY);

// There's no database in tests: unless a test stubs it, no workspace is tagged as a test or demo.
require("../models/hqWorkspaceTagModel").find = () => ({ select: () => ({ lean: async () => [] }), lean: async () => [] });
// …unless a test stubs it, no facility is in a group (playbook v26 sets groups up)…
{
  const HqFacility = require("../models/hqFacilityModel");
  const realFind = HqFacility.find;
  HqFacility.find = function (q, ...rest) {
    if (q && q.name && q.name.$exists) return { select: () => ({ lean: async () => [] }) };
    if (q && q.$or && q.$or.some((x) => x.name instanceof RegExp && /cavalier/.test(x.name.source))) return { lean: async () => [], select: () => ({ lean: async () => [] }) };
    return realFind.call(this, q, ...rest);
  };
}
// …and, unless a test stubs it, no contact needs its role filled in (playbook v24).
{
  const HqContact = require("../models/hqContactModel");
  const realFind = HqContact.find;
  HqContact.find = function (q, ...rest) {
    if (q && q.role === "other" && q.title) return { select: () => ({ lean: async () => [] }) };
    if (q && q.$or && q.$or.some((x) => x.name instanceof RegExp && /ellen/.test(x.name.source))) return { select: () => ({ lean: async () => [] }) };
    return realFind.call(this, q, ...rest);
  };
}
// There's no database in tests: unless a test stubs it, looking up content items finds none
// (later playbook versions, like v23, read them while an older version's test runs).
{
  const HqContentItem = require("../models/hqContentItemModel");
  HqContentItem.find = () => ({ select: () => ({ lean: async () => [] }), lean: async () => [] });
}

/** Later playbook versions run after the one under test; this keeps v10 off the database. */
function stubV10() {
  const HqContentItem = require("../models/hqContentItemModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const orig = [HqContentItem.find, HqPlaybookPlay.find];
  const none = () => ({ select: () => ({ lean: async () => [] }), lean: async () => [] });
  HqContentItem.find = none;
  HqPlaybookPlay.find = none;
  return () => {
    [HqContentItem.find, HqPlaybookPlay.find] = orig;
  };
}

test("job titles sort into buyer roles", () => {
  assert.equal(roleFromTitle("Director of Nursing"), "don");
  assert.equal(roleFromTitle("DON"), "don");
  assert.equal(roleFromTitle("Executive Director"), "executive_director");
  assert.equal(roleFromTitle("Regional Director of Operations"), "regional");
  assert.equal(roleFromTitle("VP of Operations"), "regional");
  assert.equal(roleFromTitle("Licensed Nursing Home Administrator"), "administrator");
  assert.equal(roleFromTitle("Staffing Coordinator"), "scheduler");
  assert.equal(roleFromTitle("Owner"), "owner");
  assert.equal(roleFromTitle("Activities Assistant"), "other");
  assert.equal(roleFromTitle(""), "other");
});

test("company domain from websites and emails, not free mail", () => {
  assert.equal(domainOf("https://www.Edenwald.org/about"), "edenwald.org");
  assert.equal(domainOf('=HYPERLINK("https://kendal.org","kendal.org")'), "kendal.org");
  assert.equal(domainOf("mbeggs@edenwald.org"), "edenwald.org");
  assert.equal(domainOf("someone@gmail.com"), "");
  assert.equal(domainOf("not a url"), "");
});

test("Klaviyo scanner clicks are told apart from real clicks", () => {
  assert.equal(isBotClick({ "Bot Click": true }), true);
  assert.equal(isBotClick({ "Bot Click": false }), false);
  assert.equal(isBotClick({}), false);
});

test("Google service-account JWT is a valid RS256 signature", () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const jwt = signJwt({ email: "sa@x.iam.gserviceaccount.com", key: pem }, "scope-a", 1000);
  const [h, c, sig] = jwt.split(".");
  const ok = crypto.createVerify("RSA-SHA256").update(`${h}.${c}`).verify(publicKey, Buffer.from(sig, "base64url"));
  assert.equal(ok, true);
  const claim = JSON.parse(Buffer.from(c, "base64url").toString());
  assert.equal(claim.iss, "sa@x.iam.gserviceaccount.com");
  assert.equal(claim.exp, 4600);
});

test("call-list CSV (title row, HYPERLINK, US dates) normalizes", () => {
  const csv = [
    "1 Close First,,,,,",
    "Call ID,Score,Building,City,State,Group,Buildings in Group,Group Website,Stage,Next Date,Scheduler Name,Scheduler Email",
    'C-0001,88,Maple Grove,Dayton,OH,Acme Senior,6,"=HYPERLINK(""https://acme.com"",""acme.com"")",Got scheduler name,11/3/2026,Pat Kim,PAT@ACME.COM',
    ",,,,,,,,,,,",
  ].join("\n");
  const { rows, matchedColumns } = normalize("facilities", csv, { defaultTier: 1 });
  assert.ok(matchedColumns.includes("callid"));
  assert.equal(rows.length, 1);
  const r = rows[0];
  assert.equal(r.ref, "C-0001");
  assert.equal(r.tier, 1);
  assert.equal(r.website, "https://acme.com");
  assert.equal(r.domain, "acme.com");
  assert.equal(r.buildingsInGroup, 6);
  assert.equal(r.nextDate.toISOString().slice(0, 10), "2026-11-03");
  assert.equal(r.scheduler.email, "pat@acme.com");
});

test("Lead Bank CSV gets roles from titles", () => {
  const csv = [
    "Lead ID,Ownership Group / Company,Facility (Entry Point),Contact Name,Contact Title,Contact Email,Priority",
    "L-0001,Acme Senior,Maple Grove,Dana Lee,Director of Nursing,dana@acme.com,High",
    "L-0002,Acme Senior,,Sam Roe,Regional VP,bad-email,",
  ].join("\n");
  const { rows } = normalize("contacts", csv);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].role, "don");
  assert.equal(rows[0].facilityName, "Maple Grove");
  assert.equal(rows[1].role, "regional");
  assert.equal(rows[1].email, "");
});

test("Outreach CSV keeps only rows with something that happened", () => {
  const csv = [
    "Lead ID,Contact Email,Call Date,Call Outcome,Email Reply,Notes",
    "L-0001,dana@acme.com,10/20/2026,Voicemail,,",
    "L-0002,sam@acme.com,,,,",
  ].join("\n");
  const { rows } = normalize("activities", csv);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].callOutcome, "Voicemail");
});

test("LinkedIn export: posts with a URL", () => {
  const csv = ["Post URL,Post publish date,Impressions,Engagements", "https://www.linkedin.com/feed/update/1,10/1/2026,1520,44", "Total,,1520,44"].join("\n");
  const { rows } = normalize("linkedin", csv);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].impressions, 1520);
  assert.equal(rows[0].reactions, 44);
});

test("unknown import kind is refused", () => {
  assert.throws(() => normalize("nope", "a,b"), /Unknown import kind/);
});

test("signups match a listed facility by name, else by single-building domain", () => {
  const facilities = [
    { _id: "f1", name: "Maple Grove", domain: "acme.com", tenantId: null },
    { _id: "f2", name: "Oak Hill", domain: "acme.com", tenantId: null },
    { _id: "f3", name: "Kendal at Ithaca", domain: "kendal.org", tenantId: null },
  ];
  assert.equal(matchFacility({ name: "Maple-Grove", ownerEmail: "x@gmail.com" }, facilities)._id, "f1");
  assert.equal(matchFacility({ name: "Some Name", ownerEmail: "x@kendal.org" }, facilities)._id, "f3");
  // Two buildings share acme.com: don't guess.
  assert.equal(matchFacility({ name: "Riverside", ownerEmail: "x@acme.com" }, facilities), null);
});

const tenant = (over = {}) => ({ _id: "t1", name: "Maple Grove", email: "pat@acme.com", createdAt: ago(10), setupCompletedAt: ago(9), plan: "free", subscriptionStatus: "inactive", trialEndsAt: null, ...over });

test("workspace summary: active, leadership reached", () => {
  const w = summarizeWorkspace({
    tenant: tenant({ signupRole: "scheduler" }),
    members: [{ name: "Pat", email: "pat@acme.com", roles: ["owner"], lastSeenAt: ago(1) }],
    now: NOW,
  });
  assert.equal(w.active, true);
  assert.equal(w.leadershipReached, false);
  const w2 = summarizeWorkspace({
    tenant: tenant({ signupRole: "scheduler" }),
    members: [{ name: "Pat", email: "pat@acme.com", roles: ["owner"], lastSeenAt: ago(30) }],
    laborSettings: { mondayReport: { enabled: true, extraRecipients: ["ed@acme.com"] } },
    shifts14: 2,
    now: NOW,
  });
  assert.equal(w2.active, false);
  assert.equal(w2.leadershipReached, true);
  assert.equal(summarizeWorkspace({ tenant: tenant({ signupRole: "don" }), now: NOW }).leadershipReached, true);
});

const ws = (over = {}) => ({
  tenantId: "t1", name: "Maple Grove", ownerName: "Pat", ownerEmail: "pat@acme.com", createdAt: ago(10),
  setupDone: true, active: true, leadershipReached: false, paid: false, trialDaysLeft: null, lastActiveAt: ago(1), signupRole: "scheduler", ...over,
});

test("plays: stuck in setup → help call", () => {
  const plays = buildPlays({ workspaces: [ws({ setupDone: false, createdAt: ago(3) })], now: NOW });
  assert.equal(plays.length, 1);
  assert.equal(plays[0].kind, "help");
  assert.equal(plays[0].priority, 1);
});

test("plays: scheduler active, no leadership → reach the DON at that building", () => {
  const facilities = [{ _id: "f1", name: "Maple Grove", tenantId: "t1" }];
  const contacts = [
    { _id: "c1", name: "Ed Wu", title: "Executive Director", role: "executive_director", facilityId: "f1", email: "ed@acme.com" },
    { _id: "c2", name: "Dana Lee", title: "DON", role: "don", facilityId: "f1", email: "dana@acme.com" },
  ];
  const plays = buildPlays({ workspaces: [ws()], facilities, contacts, now: NOW });
  const p = plays.find((x) => x.kind === "expand");
  assert.ok(p);
  assert.equal(p.contactId, "c2");
  assert.equal(p.role, "don");
});

test("plays: leadership reached and active on Free → upgrade ask; trial ending → today", () => {
  let plays = buildPlays({ workspaces: [ws({ leadershipReached: true })], now: NOW });
  assert.equal(plays[0].kind, "upgrade");
  assert.equal(plays[0].priority, 2);
  plays = buildPlays({ workspaces: [ws({ leadershipReached: true, trialDaysLeft: 3, trialEndsAt: "2026-11-01" })], now: NOW });
  assert.equal(plays[0].priority, 1);
});

test("plays: real clicks → personal note; scanner clicks don't count; recent touch hides it", () => {
  const contacts = [
    { _id: "c1", name: "Mia", email: "mia@kendal.org", role: "executive_director" },
    { _id: "c2", name: "Bo", email: "bo@x.org", role: "don" },
  ];
  const signals = {
    "mia@kendal.org": { humanClicks: 3, botClicks: 0, lastHumanClickAt: ago(10) },
    "bo@x.org": { humanClicks: 0, botClicks: 12 },
  };
  let plays = buildPlays({ contacts, signals, now: NOW });
  assert.equal(plays.length, 1);
  assert.equal(plays[0].contactId, "c1");
  plays = buildPlays({ contacts, signals, lastTouch: { c1: ago(2) }, now: NOW });
  assert.equal(plays.length, 0);
});

test("plays: two engaged buildings in one group → operator pitch", () => {
  const contacts = [
    { _id: "c1", email: "a@acme.com", group: "Acme Senior", facilityId: "f1", role: "don" },
    { _id: "c2", email: "b@acme.com", group: "Acme Senior", facilityId: "f2", role: "executive_director" },
    { _id: "c3", name: "Vic", email: "vp@acme.com", group: "Acme Senior", role: "regional" },
  ];
  const signals = { "a@acme.com": { humanClicks: 1 }, "b@acme.com": { humanClicks: 1 } };
  const plays = buildPlays({ contacts, signals, now: NOW });
  const op = plays.find((p) => p.kind === "operator");
  assert.ok(op);
  assert.equal(op.contactId, "c3");
});

test("plays: due call-list follow-ups, not dead ones; done plays stay hidden", () => {
  const facilities = [
    { _id: "f1", name: "Maple", tier: 1, stage: "Got scheduler name", nextDate: ago(1), nextStep: "Call back" },
    { _id: "f2", name: "Oak", tier: 1, stage: "Not interested", nextDate: ago(1) },
    { _id: "f3", name: "Elm", tier: 3, stage: "Trying", nextDate: new Date(NOW.getTime() + 3 * DAY) },
  ];
  const plays = buildPlays({ facilities, now: NOW });
  assert.deepEqual(plays.map((p) => p.facilityId), ["f1"]);
  assert.equal(buildPlays({ facilities, doneKeys: new Set([plays[0].key]), now: NOW }).length, 0);
});

test("import: typo dates are dropped; RVP is regional; merged title rows are skipped", () => {
  const { toDate } = require("../utils/hq/importCsv");
  assert.equal(toDate("90/25/2026"), null);
  assert.equal(toDate("09/28/2026").toISOString().slice(0, 10), "2026-09-28");
  assert.equal(roleFromTitle("RVP of Operations"), "regional");
  assert.equal(roleFromTitle("Director of Business Operations"), "regional");
  const csv = ['"TIER 1: call first","TIER 1: call first","TIER 1: call first","TIER 1: call first"', "Call ID,Building,City,State,Old Lead ID", "C-0001,Annandale,Suwanee,GA,L-0052"].join("\n");
  const { rows } = normalize("facilities", csv);
  assert.equal(rows[0].name, "Annandale");
  assert.equal(rows[0].leadRef, "L-0052");
});

test("HQ and workspace sessions never open each other", async () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";
  const jwt = require("jsonwebtoken");
  const { hqAuth, signHqToken } = require("../middleware/hqAuthMiddleware");
  const run = async (mw, token) => {
    let status = null;
    let passed = false;
    const res = { status: (s) => ((status = s), { json: () => {} }) };
    await mw({ headers: { authorization: `Bearer ${token}` }, cookies: {} }, res, () => (passed = true));
    return { status, passed };
  };
  // A workspace token is refused by HQ (no HQ marker/audience).
  const workspaceToken = jwt.sign({ id: "66f000000000000000000001", tenantId: "t" }, process.env.JWT_SECRET);
  assert.deepEqual(await run(hqAuth, workspaceToken), { status: 401, passed: false });
  // An HQ token is refused by workspace auth before any lookup.
  const workspaceAuth = require("../middleware/authMiddleware");
  const hqToken = signHqToken({ _id: "66f000000000000000000002" });
  assert.deepEqual(await run(workspaceAuth, hqToken), { status: 401, passed: false });
});

test("re-import only writes what the sheet changed, so HQ edits survive", () => {
  const { changedFields } = require("../utils/hq/importCsv");
  const sheetBefore = { name: "Maple", stage: "Trying", nextDate: "2026-11-01" };
  // First import: everything.
  assert.deepEqual(changedFields(sheetBefore, null), sheetBefore);
  // Sheet unchanged (HQ moved the stage meanwhile): nothing written.
  assert.deepEqual(changedFields({ ...sheetBefore }, sheetBefore), {});
  // Sheet changed the next date only: only that is written.
  assert.deepEqual(changedFields({ ...sheetBefore, nextDate: "2026-11-05" }, sheetBefore), { nextDate: "2026-11-05" });
});

test("Google Sheet tabs: kind guessed from the tab name; links and rows become CSV", () => {
  const { guessTab, cleanSources } = require("../utils/hq/sheetSync");
  const { rowsToCsv } = require("../utils/hq/importCsv");
  const { spreadsheetIdFrom } = require("../utils/hq/google");
  assert.deepEqual(guessTab("2 Next Up"), { kind: "facilities", tier: 2 });
  assert.equal(guessTab("Lead Bank").kind, "contacts");
  assert.equal(guessTab("Outreach").kind, "activities");
  assert.equal(guessTab("Dashboard").kind, "");
  assert.equal(spreadsheetIdFrom("https://docs.google.com/spreadsheets/d/1btxuNDMsvSXnBuYc2qM_tP8HOq3bLr_tL5Qe7c147v0/edit?usp=sharing"), "1btxuNDMsvSXnBuYc2qM_tP8HOq3bLr_tL5Qe7c147v0");
  assert.equal(spreadsheetIdFrom("not a sheet"), "");
  assert.deepEqual(
    cleanSources([{ url: "https://docs.google.com/spreadsheets/d/1btxuNDMsvSXnBuYc2qM_tP8HOq3bLr_tL5Qe7c147v0/edit", tab: "Lead Bank", kind: "contacts" }, { spreadsheetId: "x", tab: "A", kind: "nope" }]).length,
    1,
  );
  assert.equal(rowsToCsv([["Lead ID", "Notes"], ["L-1", 'said "hi", call back']]), 'Lead ID,Notes\nL-1,"said ""hi"", call back"');
});

test("weeks: Monday buckets in the team's time zone", () => {
  const { lastWeeks, bucket } = require("../utils/hq/weeks");
  const weeks = lastWeeks(2, new Date("2026-10-29T15:00:00Z"));
  assert.deepEqual(weeks.map((w) => w.key), ["2026-10-19", "2026-10-26"]);
  // Sunday 11 p.m. New York is still the earlier week.
  const counts = bucket(weeks, [new Date("2026-10-26T03:30:00Z"), new Date("2026-10-27T15:00:00Z"), null, new Date("2025-01-01")]);
  assert.deepEqual(counts, { "2026-10-19": 1, "2026-10-26": 1 });
});

test("signup source label: UTM, then referrer, then what they told us", () => {
  const { sourceLabel } = require("../controllers/hqFunnelController");
  assert.equal(sourceLabel({ signupSource: { utm_source: "LinkedIn" } }), "linkedin");
  assert.equal(sourceLabel({ signupSource: { referrer: "https://www.google.com/" } }), "google.com");
  assert.equal(sourceLabel({ heardAbout: "colleague" }), "a colleague");
  assert.equal(sourceLabel({}), "unknown");
});

test("to-do reasons say what they clicked, what they replied, which calculator they used", () => {
  const { pageName } = require("../utils/hq/plays");
  assert.equal(pageName("https://wisershifts.com/calculators/hours-per-resident-day-calculator?utm_source=klaviyo"), "the hours per resident day calculator");
  assert.equal(pageName("https://wisershifts.com/for/directors"), "the page for directors");
  assert.equal(pageName("not a url"), "");
  const contacts = [
    { _id: "c1", name: "Mia", email: "mia@kendal.org", role: "executive_director", emailReply: "" },
    { _id: "c2", name: "Bo", email: "bo@x.org", role: "don", emailReply: "Send me the snapshot" },
  ];
  const signals = { "mia@kendal.org": { humanClicks: 2, botClicks: 4, lastHumanClickAt: ago(1), lastClickCampaign: "What could 12 minutes per shift be costing your facility?", lastClickUrl: "https://wisershifts.com/calculators/overtime-cost-calculator" } };
  const leads = [{ email: "new@pines.org", company: "Pines", source: "calculator:hours-per-resident-day", summary: "3.41 hours per resident day", createdAt: ago(1), newsletter: true }];
  const plays = buildPlays({ contacts, signals, leads, now: NOW });
  const click = plays.find((p) => p.kind === "personal");
  assert.match(click.why, /Clicked "What could 12 minutes per shift be costing your facility\?" in our weekly Klaviyo email and opened the overtime cost calculator yesterday/);
  assert.match(click.why, /4 scanner clicks we ignore/);
  assert.deepEqual(click.audiences, ["director"]);
  const reply = plays.find((p) => p.kind === "reply");
  assert.match(reply.why, /Send me the snapshot/);
  const lead = plays.find((p) => p.kind === "lead");
  assert.match(lead.why, /hours per resident day calculator yesterday: 3.41/);
  assert.deepEqual(lead.audiences, ["director"]);
});

test("content to-dos: overdue, behind pace with what's next, every-two-weeks due, did well", () => {
  const { buildContentPlays } = require("../utils/hq/contentPlays");
  const plays = [
    { _id: "li", title: "LinkedIn posts", active: true, weeklyTarget: 3, targetUnit: "posts", countsFrom: "content", channel: "linkedin", audience: ["director"], done: 0 },
    { _id: "nl", title: "The newsletter", active: true, weeklyTarget: 0.5, countsFrom: "content", channel: "newsletter", audience: ["director"], done: 0 },
    { _id: "calls", title: "Front desk calls", active: true, weeklyTarget: 60, targetUnit: "calls", countsFrom: "activities", channel: "calls", audience: ["scheduler"], done: 10 },
  ];
  const items = [
    { _id: "i1", title: "Post 2", status: "ready", playId: "li", channel: "linkedin", audience: ["scheduler"], dueDate: ago(2) },
    { _id: "i2", title: "Post 3", status: "drafting", playId: "li", channel: "linkedin", audience: ["scheduler"] },
    ...[100, 120, 900].map((v, k) => ({ _id: `p${k}`, title: `Pub ${k}`, status: "published", publishedAt: ago(5), channel: "linkedin", audience: ["director"], metrics: { source: "LinkedIn", impressions: v } })),
  ];
  const out = buildContentPlays({ items, plays, now: NOW, dayOfWeek: 3, weekKey: "2026-10-26" });
  assert.ok(out.find((p) => p.kind === "overdue" && p.contentId === "i1"));
  const li = out.find((p) => p.playId === "li");
  assert.match(li.title, /0 of 3 posts this week/);
  assert.match(li.action, /3 to go/);
  // The pieces to publish, one at a time: ready first, at most what's left.
  assert.deepEqual(li.queue.map((i) => i.title), ["Post 2", "Post 3"]);
  assert.deepEqual(li.published, []);
  const nl = out.find((p) => p.playId === "nl" && /is due/.test(p.title));
  assert.ok(nl);
  assert.equal(nl.countsFrom, "content");
  assert.match(out.find((p) => p.playId === "calls").action, /50 to go/);
  const well = out.filter((p) => p.kind === "didwell");
  assert.equal(well.length, 1);
  assert.match(well[0].title, /Pub 2/);
});

test("content to-dos pick the next post in order when nothing has a date", () => {
  const { buildContentPlays } = require("../utils/hq/contentPlays");
  const plays = [{ _id: "li", title: "Posts", active: true, weeklyTarget: 3, targetUnit: "posts", countsFrom: "content", channel: "linkedin", audience: ["director"], done: 0 }];
  const items = ["Post 15: x", "Post 4: y", "Post 10: z"].map((title, k) => ({ _id: `i${k}`, title, status: "ready", playId: "li", channel: "linkedin", audience: [] }));
  const out = buildContentPlays({ items, plays, now: NOW, dayOfWeek: 3, weekKey: "w" });
  assert.deepEqual(out[0].queue.map((i) => i.title), ["Post 4: y", "Post 10: z", "Post 15: x"]);
});

test("content target lists what went out this week, and asks only for what's left", () => {
  const { buildContentPlays } = require("../utils/hq/contentPlays");
  const plays = [{ _id: "li", title: "Posts", active: true, weeklyTarget: 3, targetUnit: "posts", countsFrom: "content", channel: "linkedin", audience: [], done: 1 }];
  const items = [
    { _id: "a", title: "Post 1", status: "published", publishedAt: "2026-10-27T15:00:00Z", playId: "li", channel: "linkedin" },
    { _id: "old", title: "Post 0", status: "published", publishedAt: "2026-10-20T15:00:00Z", playId: "li", channel: "linkedin" },
    ...["Post 2", "Post 3", "Post 4"].map((title, k) => ({ _id: `n${k}`, title, status: "ready", playId: "li", channel: "linkedin" })),
  ];
  const out = buildContentPlays({ items, plays, now: new Date("2026-10-29T15:00:00Z"), dayOfWeek: 3, weekKey: "2026-10-26", weekStart: new Date("2026-10-26T04:00:00Z") });
  assert.deepEqual(out[0].published.map((i) => i.title), ["Post 1"]);
  assert.deepEqual(out[0].queue.map((i) => i.title), ["Post 2", "Post 3"]);
  assert.match(out[0].action, /2 to go/);
});

test("LinkedIn page export: title row above the headers, posts read with their numbers", () => {
  const csv = [
    "Engagement metrics for individual posts. Created date indicates when your post was created. All dates and times are in UTC.",
    "Post title,Post link,Post type,Campaign name,Posted by,Created date,Campaign start date,Campaign end date,Audience,Impressions,Views,Offsite Views,Clicks,Click through rate (CTR),Likes,Comments,Reposts,Follows,Engagement rate,Content Type",
    '"Sunday nights shouldn\'t be spent fixing next week\'s schedule.",https://www.linkedin.com/feed/update/urn:li:activity:7520484666647379969,Organic,,Mannie Charles,10/26/2026,,,All followers,9,,,0,0,1,0,0,,0.11,',
  ].join("\n");
  const { rows } = normalize("linkedin", csv);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].author, "Mannie Charles");
  assert.equal(rows[0].impressions, 9);
  assert.equal(rows[0].reactions, 1);
  assert.match(rows[0].url, /activity:7520484666647379969/);
});

test("week plan: calls go to specific facilities, best first, spread Monday to Friday", () => {
  const plan = require("../utils/hq/weekPlan");
  const now = new Date("2026-11-03T15:00:00Z");
  const play = { _id: "p1", active: true, channel: "calls", audience: ["scheduler"], weeklyTarget: 10, countsFrom: "activities" };
  const facilities = [
    { _id: "f1", name: "Tier 2", tier: 2, frontDeskPhone: "555-1" },
    { _id: "f2", name: "Tier 1", tier: 1, frontDeskPhone: "555-2" },
    { _id: "f3", name: "No phone", tier: 1 },
    { _id: "f4", name: "Customer", tier: 1, frontDeskPhone: "555-4", tenantId: "t1" },
    { _id: "f5", name: "Called last week", tier: 1, frontDeskPhone: "555-5" },
    { _id: "f6", name: "Call-back due", tier: 3, frontDeskPhone: "555-6", nextDate: new Date("2026-11-04") },
    { _id: "f7", name: "Not interested", tier: 1, frontDeskPhone: "555-7", stage: "Not interested" },
  ];
  const lastTouch = new Map([["f5", new Date("2026-10-28")]]);
  const out = plan.todosFor(play, { facilities, lastTouch, now, weekEnd: new Date("2026-11-09T05:00:00Z") });
  // A building with no number is still listed (after numbered ones in its tier), marked to look the number up.
  assert.deepEqual(out.map((t) => t.title), ["Call-back due", "Tier 1", "No phone", "Tier 2"]);
  assert.equal(out[0].phone, "555-6");
  assert.equal(out[2].needsPhone, true);
  assert.equal(out[1].needsPhone, undefined);
  assert.deepEqual(out.map((t) => t.day), [0, 0, 1, 1]); // 10 a week = 2 a day
  // A refill only adds what's missing, and never repeats someone.
  const more = plan.todosFor(play, { facilities, lastTouch, now, have: out.map((t) => ({ refId: t.refId })) });
  assert.equal(more.length, 0);
  assert.equal(plan.dayFor(59, 60), 4);
});

test("week plan: leadership emails go to the leaders, content plays to the next pieces", () => {
  const plan = require("../utils/hq/weekPlan");
  const now = new Date("2026-11-03T15:00:00Z");
  const email = { _id: "e1", active: true, channel: "email", audience: ["director"], weeklyTarget: 2, countsFrom: "activities" };
  // Since v24 the DON is a champion (department head), so leadership emails skip them.
  const contacts = [
    { _id: "c1", name: "Pat", title: "Administrator", role: "administrator", email: "pat@x.org", facilityId: "f1" },
    { _id: "c0", name: "Dee", title: "DON", role: "don", email: "dee@x.org", facilityId: "f1" },
    { _id: "c2", name: "Sam", role: "scheduler", email: "sam@x.org" },
    { _id: "c3", name: "Lee", role: "administrator", email: "", facilityId: "f1" },
    { _id: "c4", name: "Ana", role: "executive_director", email: "ana@y.org" },
  ];
  // Executive directors and administrators are only listed where a department head is in (v24): Oak Manor booked a setup; Ana has no building.
  const plays = [email, { _id: "fd", audience: ["scheduler"], channel: "calls" }];
  const acts = [{ playId: "fd", facilityId: "f1", outcome: "booked", at: new Date("2026-10-30T15:00:00Z") }];
  const out = plan.todosFor(email, { contacts, facilities: [{ _id: "f1", name: "Oak Manor", tier: 1 }], now, acts, plays });
  assert.deepEqual(out.map((t) => t.refId), ["c1"]);
  assert.equal(out[0].detail, "Oak Manor · Department head: Booked the setup Oct 30");
  assert.equal(plan.todosFor(email, { contacts, facilities: [{ _id: "f1", name: "Oak Manor", tier: 1 }], now, acts: [], plays }).length, 0, "no department head in, no executive emails");
  assert.equal(out[0].email, "pat@x.org");

  const posts = { _id: "lp", active: true, channel: "facebook", audience: ["scheduler"], weeklyTarget: 3, countsFrom: "content" };
  const weekStart = new Date("2026-11-02T05:00:00Z");
  const items = [
    { _id: "i1", playId: "lp", title: "Idea A", status: "idea" },
    { _id: "i2", playId: "lp", title: "Ready B", status: "ready" },
    { _id: "i3", playId: "lp", title: "Out Monday", status: "published", publishedAt: new Date("2026-11-02T17:00:00Z") },
    { _id: "i4", playId: "lp", title: "Idea C", status: "idea" },
    { _id: "i5", playId: "other", title: "Not this play", status: "ready" },
  ];
  const c = plan.todosFor(posts, { items, now, weekStart });
  assert.deepEqual(c.map((t) => t.title), ["Out Monday", "Ready B", "Idea A"]);
  assert.deepEqual(plan.moreFor(posts, { items, have: c }).map((t) => t.title), ["Idea C"]);

  // Every two weeks: not on the list when one went out last week.
  const blog = { _id: "b", active: true, channel: "blog", weeklyTarget: 0.5, countsFrom: "content" };
  const blogItems = [
    { _id: "b1", playId: "b", title: "Last", status: "published", publishedAt: new Date("2026-10-28T12:00:00Z") },
    { _id: "b2", playId: "b", title: "Next", status: "idea" },
  ];
  assert.equal(plan.todosFor(blog, { items: blogItems, now, weekStart }).length, 0);
  assert.equal(plan.todosFor(blog, { items: blogItems, now: new Date("2026-11-12T12:00:00Z"), weekStart: new Date("2026-11-09T05:00:00Z") }).length, 1);
  // Plays without a list: leads, signups, nothing to count.
  assert.equal(plan.listKind({ active: true, weeklyTarget: 1, countsFrom: "leads", channel: "newsletter" }), null);
});

test("a date picked in a form counts in the right week (Monday posts aren't last week's)", () => {
  const { dayToDate, lastWeeks } = require("../utils/hq/weeks");
  const now = new Date("2026-11-03T15:00:00Z"); // Tuesday, New York
  const week = lastWeeks(1, now)[0];
  const monday = dayToDate("2026-11-02", now);
  assert.ok(monday >= week.start && monday < week.end, "Monday is this week");
  assert.equal(dayToDate("2026-11-03", now).getTime(), now.getTime(), "today means now");
  assert.equal(dayToDate("", now), null);
});

test("week checklist: ticking a call logs it with the play, unticking removes it", async () => {
  const mongoose = require("mongoose");
  const HqWeekPlan = require("../models/hqWeekPlanModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const HqActivity = require("../models/hqActivityModel");
  const HqContentItem = require("../models/hqContentItemModel");
  const HqFacility = require("../models/hqFacilityModel");
  const HqContact = require("../models/hqContactModel");
  const HqSync = require("../models/hqSyncModel");
  const pb = require("../controllers/hqPlaybookController");
  const hq = require("../controllers/hqController");
  const playId = new mongoose.Types.ObjectId();
  const fid = new mongoose.Types.ObjectId();
  const play = { _id: playId, active: true, title: "Front desk calls", channel: "calls", audience: ["scheduler"], weeklyTarget: 5, targetUnit: "calls", countsFrom: "activities" };
  const q = (v) => { const o = { sort: () => o, select: () => o, lean: async () => v, then: (r, j) => Promise.resolve(v).then(r, j) }; return o; };
  let doc = null;
  const activities = [];
  const facilityUpdates = [];
  const saved = { stubs: [] };
  const stub = (obj, name, fn) => { saved.stubs.push([obj, name, obj[name]]); obj[name] = fn; };
  stub(HqSync, "findOne", () => q({ data: { version: 99 } }));
  stub(HqPlaybookPlay, "find", () => q([play]));
  stub(HqPlaybookPlay, "findById", () => q(play));
  stub(HqContentItem, "find", () => q([]));
  stub(HqFacility, "find", () => q([{ _id: fid, name: "Oak Manor", tier: 1, frontDeskPhone: "555-0100" }]));
  stub(HqFacility, "findById", () => q({ lastCallDate: null }));
  stub(HqFacility, "updateOne", async (f, u) => facilityUpdates.push(u));
  stub(HqContact, "find", () => q([]));
  stub(HqActivity, "aggregate", async () => []);
  stub(HqActivity, "find", (f) => q(f._id ? activities.filter((a) => f._id.$in.map(String).includes(String(a._id))) : activities.filter((a) => String(a.playId) === String(playId))));
  stub(HqActivity, "create", async (a) => { const x = { ...a, _id: new mongoose.Types.ObjectId() }; activities.push(x); return x; });
  stub(HqActivity, "findByIdAndDelete", (id) => q(activities.splice(activities.findIndex((a) => String(a._id) === String(id)), 1)[0]));
  stub(HqWeekPlan, "findOne", async () => doc);
  stub(HqWeekPlan.prototype, "save", async function save() { doc = this; return this; });
  stub(pb, "scoreboard", async () => [{ playId: String(playId), weeks: [activities.length] }]);
  const call = async (fn, req) => { let out; const res = { status: () => res, json: (b) => { out = b; return res; } }; await fn({ hqUser: { name: "Tolu" }, body: {}, params: {}, ...req }, res, (e) => { throw e; }); return out; };
  try {
    const week = await call(require("../controllers/hqWeekController").getWeek, {});
    const p = week.plays[0];
    assert.equal(p.todos.length, 1);
    assert.equal(p.todos[0].title, "Oak Manor");
    assert.equal(p.todos[0].done, false);
    const ticked = await call(require("../controllers/hqWeekController").check, { params: { itemId: p.todos[0]._id }, body: { done: true } });
    assert.equal(ticked.plays[0].todos[0].done, true);
    assert.equal(ticked.plays[0].count, 1);
    assert.equal(activities.length, 1);
    assert.equal(activities[0].kind, "call");
    assert.equal(String(activities[0].playId), String(playId));
    assert.equal(String(activities[0].facilityId), String(fid));
    assert.equal(facilityUpdates[0].$inc.attempts, 1);
    const unticked = await call(require("../controllers/hqWeekController").check, { params: { itemId: p.todos[0]._id }, body: { done: false } });
    assert.equal(unticked.plays[0].todos[0].done, false);
    assert.equal(unticked.plays[0].count, 0);
    assert.equal(activities.length, 0);
    assert.equal(facilityUpdates[1].$inc.attempts, -1);
    // A call outcome: "call back Thursday" sets the facility's next call; unticking puts it back.
    await call(require("../controllers/hqWeekController").check, { params: { itemId: p.todos[0]._id }, body: { done: true, outcome: "callback", nextDate: "2026-11-12" } });
    assert.equal(activities[0].outcome, "callback");
    assert.ok(activities[0].nextDate instanceof Date);
    assert.equal(facilityUpdates[2].$set.nextStep, "Call back");
    assert.ok(facilityUpdates[2].$set.nextDate instanceof Date);
    await call(require("../controllers/hqWeekController").check, { params: { itemId: p.todos[0]._id }, body: { done: false } });
    assert.equal(facilityUpdates[3].$set.nextStep, "", "back to what it was");
    assert.equal(facilityUpdates[3].$set.nextDate, null);
    // Your own to-do.
    const withTask = await call(require("../controllers/hqWeekController").addTask, { body: { title: "Ask Dana for a referral" } });
    assert.equal(withTask.tasks[0].title, "Ask Dana for a referral");
    const removed = await call(require("../controllers/hqWeekController").removeItem, { params: { itemId: withTask.tasks[0]._id } });
    assert.equal(removed.tasks.length, 0);
  } finally {
    for (const [obj, name, orig] of saved.stubs.reverse()) obj[name] = orig;
    void hq;
  }
});

test("week plan: a short list says why, and content is spread over the weekdays", () => {
  const plan = require("../utils/hq/weekPlan");
  const now = new Date("2026-11-04T15:00:00Z");
  const calls = { _id: "p", active: true, channel: "calls", audience: ["scheduler"], weeklyTarget: 60, countsFrom: "activities" };
  const facilities = [
    { _id: "a", name: "No phone" },
    { _id: "b", name: "No phone 2" },
    { _id: "c", name: "Customer", frontDeskPhone: "1", tenantId: "t" },
    { _id: "d", name: "Called Monday", frontDeskPhone: "1" },
  ];
  const why = plan.whyShort(calls, { facilities, lastTouch: new Map([["d", new Date("2026-11-02")]]), now });
  assert.equal(why.total, 4);
  assert.deepEqual(why.reasons, [[1, "are customers, closed, groups or companies"], [1, "were called in the last 14 days"]], "no number isn't a reason any more: those are listed to look up");
  assert.equal(why.page, "facilities");

  const emails = { _id: "e", active: true, channel: "email", audience: ["director"], weeklyTarget: 35, countsFrom: "activities" };
  const w2 = plan.whyShort(emails, { contacts: [{ _id: "x", role: "administrator" }, { _id: "y", role: "executive_director", email: "y@z.org" }, { _id: "s", role: "scheduler" }, { _id: "d", role: "don" }], now });
  assert.equal(w2.total, 2, "only the leaders the play is for");
  assert.deepEqual(w2.reasons, [[2, "are at buildings where no department head is in yet (talked, booked or replied)"], [1, "have no email"]]);
  assert.match(w2.fix, /after a department head is in/);

  assert.deepEqual([0, 1, 2].map((i) => plan.contentDay(i, 3)), [0, 2, 4]);
  assert.equal(plan.contentDay(0, 1), 1);
  assert.equal(plan.contentDay(6, 7), 1);
});

test("follow-ups: email 2 and 3 on their days, call-backs, retries after a voicemail, and stopping", () => {
  const plan = require("../utils/hq/weekPlan");
  const weekStart = new Date("2026-11-09T05:00:00Z"); // Monday
  const weekEnd = new Date("2026-11-16T05:00:00Z");
  const now = new Date("2026-11-10T15:00:00Z");
  const email = { _id: "e", active: true, channel: "email", audience: ["director"], weeklyTarget: 35, countsFrom: "activities", followUps: [4, 9] };
  const contacts = [
    { _id: "c1", name: "Dana Price", title: "ED", role: "executive_director", email: "d@x.org" },
    { _id: "c2", name: "Ann Lee", role: "don", email: "a@x.org" },
    { _id: "c3", name: "Rae Kim", role: "don", email: "r@x.org" },
    { _id: "c4", name: "Lou Bay", role: "don", email: "l@x.org" },
  ];
  const acts = [
    { playId: "e", kind: "email", contactId: "c1", at: new Date("2026-11-06T15:00:00Z"), step: 1 }, // Fri → email 2 on day 4 = Tue
    { playId: "e", kind: "email", contactId: "c2", at: new Date("2026-11-02T15:00:00Z"), step: 1 }, // email 2 due Fri 6 (sent?) no → overdue
    { playId: "e", kind: "email", contactId: "c3", at: new Date("2026-11-02T15:00:00Z"), step: 1, outcome: "replied" }, // replied: done
    { playId: "e", kind: "email", contactId: "c4", at: new Date("2026-10-26T15:00:00Z"), step: 1 },
    { playId: "e", kind: "email", contactId: "c4", at: new Date("2026-10-30T15:00:00Z"), step: 2 },
    { playId: "e", kind: "email", contactId: "c4", at: new Date("2026-11-04T15:00:00Z"), step: 3 }, // all three sent
  ];
  const ups = plan.followUpTodos(email, { acts, contacts, now, weekStart, weekEnd });
  assert.deepEqual(ups.map((t) => [t.refId, t.step, t.reason, t.day]), [["c2", 2, "Email 2 · day 4", 0], ["c1", 2, "Email 2 · day 4", 1]]);
  assert.equal(plan.followUpTodos(email, { acts, contacts, now, weekStart, weekEnd, have: ups }).length, 0, "added once");
  assert.ok(plan.stoppedIds(acts, now).has("c3"));

  const calls = { _id: "k", active: true, channel: "calls", audience: ["scheduler"], weeklyTarget: 60, countsFrom: "activities" };
  const facilities = [{ _id: "f1", name: "Oak", frontDeskPhone: "1" }, { _id: "f2", name: "Elm", frontDeskPhone: "2" }, { _id: "f3", name: "Ash", frontDeskPhone: "3" }, { _id: "f4", name: "Fir", frontDeskPhone: "4" }];
  const callActs = [
    { playId: "k", kind: "call", facilityId: "f1", at: new Date("2026-11-09T15:00:00Z"), outcome: "callback", nextDate: new Date("2026-11-12T17:00:00Z"), notes: "Ask for Kim after 2" },
    { playId: "k", kind: "call", facilityId: "f2", at: new Date("2026-11-09T15:00:00Z"), outcome: "voicemail" },
    { playId: "k", kind: "call", facilityId: "f3", at: new Date("2026-11-03T15:00:00Z"), outcome: "no_answer" },
    { playId: "k", kind: "call", facilityId: "f3", at: new Date("2026-11-05T15:00:00Z"), outcome: "voicemail" },
    { playId: "k", kind: "call", facilityId: "f3", at: new Date("2026-11-09T15:00:00Z"), outcome: "no_answer" }, // three tries: stop
    { playId: "k", kind: "call", facilityId: "f4", at: new Date("2026-11-09T15:00:00Z"), outcome: "booked" },
  ];
  const c = plan.followUpTodos(calls, { acts: callActs, facilities, now, weekStart, weekEnd });
  assert.deepEqual(c.map((t) => [t.refId, t.reason, t.day]), [["f2", "Try again (2 of 3)", 2], ["f1", "Call back: Ask for Kim after 2", 3]]);
  // A booked or not-interested facility is off the cold list too.
  assert.ok(plan.stoppedIds(callActs, now).has("f4"));
});

test("playbook update: another server holding the update means this one skips it", async () => {
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find];
  let ran = false;
  HqSync.findOne = () => ({ lean: async () => ({ data: { version: 11, lockUntil: new Date(Date.now() + 60000) } }) });
  HqSync.updateOne = async () => ({ matchedCount: 0 }); // the claim fails
  HqPlaybookPlay.find = () => {
    ran = true;
    return { select: () => ({ lean: async () => [] }) };
  };
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find] = orig;
  }
  assert.equal(ran, false);
});

test("call context: what HQ knows, and whether you really spoke with their scheduler", () => {
  const { knownFor } = require("../utils/hq/callContext");
  const plays = new Map([["fd", { title: "Front desk to scheduler", audience: ["scheduler"] }], ["ld", { title: "Leadership call", audience: ["director"] }]]);
  const f = { _id: "f1", stage: "Contacted", scheduler: { name: "Sarah" } };
  const none = knownFor({ kind: "contact" }, { facility: f, acts: [], plays });
  assert.equal(none.firstContact, true);
  assert.equal(none.spokeWithScheduler, false);
  assert.ok(none.facts.some((x) => /first contact/.test(x)));
  assert.ok(none.facts.includes("Stage: Contacted") && none.facts.includes("Scheduler: Sarah"));
  const vm = [{ facilityId: "f1", playId: "fd", kind: "call", outcome: "voicemail", at: new Date("2026-10-28T15:00:00Z") }];
  assert.equal(knownFor({ kind: "contact" }, { facility: f, acts: [], buildingActs: vm, plays }).spokeWithScheduler, false, "a voicemail isn't talking");
  const talked = [{ facilityId: "f1", playId: "fd", kind: "call", outcome: "booked", notes: "Setup Thursday 2pm", at: new Date("2026-10-28T15:00:00Z") }, ...vm];
  const k = knownFor({ kind: "facility" }, { facility: f, acts: talked, plays });
  assert.equal(k.spokeWithScheduler, true);
  assert.equal(k.setupBooked, true);
  assert.equal(k.history[0], "Oct 28 · Call (Front desk to scheduler) · Booked the setup: Setup Thursday 2pm");
  assert.equal(knownFor({ kind: "contact" }, { facility: f, acts: [], buildingActs: [{ ...talked[0], playId: "ld" }], plays }).spokeWithScheduler, false, "a leadership call isn't the scheduler");
  const leader = knownFor({ kind: "contact" }, { facility: f, acts: [], buildingActs: talked, plays });
  assert.ok(leader.facts.some((x) => /haven't reached out to them yet/.test(x)), "not called 'first contact' when the building has history");
  assert.equal(leader.history.length, 2);
  assert.equal(leader.schedulerName, "Sarah");
  assert.equal(leader.spokeOn, "Oct 28");
});

test("call context: building type, and assisted living is spotted", () => {
  const { knownFor } = require("../utils/hq/callContext");
  const al = knownFor({ kind: "contact" }, { facility: { _id: "f", facilityType: "Assisted Living" }, acts: [] });
  assert.equal(al.assisted, true);
  assert.ok(al.facts.includes("Type: Assisted Living"));
  assert.equal(knownFor({ kind: "contact" }, { facility: { _id: "f", facilityType: "Skilled Nursing Facility" }, acts: [] }).assisted, false);
});

test("no longer works there: the person stops for good, the building doesn't", () => {
  const plan = require("../utils/hq/weekPlan");
  assert.equal(plan.OUTCOMES.left, "No longer works there");
  const now = new Date("2026-11-06T15:00:00Z");
  const stopped = plan.stoppedIds([{ outcome: "left", contactId: "c1", facilityId: "f1", at: now }, { outcome: "left", facilityId: "f2", at: now }], now);
  assert.ok(stopped.has("c1"));
  assert.ok(!stopped.has("f1") && !stopped.has("f2"), "the building stays on the list to find who replaced them");
});

test("no longer works there: a contact is marked left and their replacement added; undo brings them back", async () => {
  const { personLeft, undoLeft, replacementFrom } = require("../controllers/hqWeekController")._test;
  const HqContact = require("../models/hqContactModel");
  const HqFacility = require("../models/hqFacilityModel");
  const orig = [HqContact.findById, HqContact.create, HqContact.updateOne, HqFacility.findById, HqFacility.updateOne];
  const created = [];
  const updates = [];
  HqContact.findById = () => ({ lean: async () => ({ _id: "c1", name: "Aaron Old", title: "Administrator", phone: "555-0100", role: "director", facilityId: "f1", facilityName: "Elm House", group: "", leftAt: null }) });
  HqContact.create = async (x) => (created.push(x), { _id: "c2", ...x });
  HqContact.updateOne = async (f, u) => updates.push([f, u]);
  const fUpdates = [];
  HqFacility.findById = () => ({ select: () => ({ lean: async () => ({ _id: "f1", scheduler: { name: "Pat", title: "Staffing coordinator" } }) }) });
  HqFacility.updateOne = async (f, u) => fUpdates.push([f, u]);
  try {
    assert.equal(replacementFrom({ replacement: { name: "  " }, keepCalling: false }), null);
    assert.equal(replacementFrom({}).unnamed, true, "with no name, whoever has the job now is still added");
    const now = new Date("2026-11-06T15:00:00Z");
    const t = { kind: "contact", refId: "c1" };
    const note = await personLeft(t, replacementFrom({ replacement: { name: "Dana Lee", title: "DON", email: "Dana@Example.com" } }), now);
    assert.equal(note, "Replaced by Dana Lee, DON.");
    assert.equal(created[0].email, "dana@example.com");
    assert.equal(created[0].phone, "555-0100", "the number you called carries over");
    assert.equal(created[0].facilityId, "f1");
    assert.equal(created[0].role, "director");
    assert.match(created[0].notes, /Replaced Aaron Old, who no longer works there \(logged Nov 6, 2026\)/);
    assert.deepEqual(updates[0][1].$set, { leftAt: now, replacedBy: "c2" });
    await undoLeft(t);
    assert.deepEqual(updates[1][1].$set, { leftAt: null, replacedBy: null });
    assert.equal(t.prevLeft, null);

    const unnamed = await personLeft({ kind: "contact", refId: "c1" }, replacementFrom({}), now);
    assert.match(unnamed, /still calling for the Administrator/);
    assert.equal(created[1].name, "");
    assert.equal(created[1].title, "Administrator");
    assert.equal(created[1].phone, "555-0100");
    assert.match(created[1].notes, /ask the front desk for the Administrator/);

    const ft = { kind: "facility", refId: "f1" };
    assert.equal(await personLeft(ft, replacementFrom({}), now), "Pat no longer works there.", "an unnamed scheduler just clears the old name");
    assert.equal(fUpdates[0][1].$set.scheduler.name, "");
    await undoLeft(ft);
    assert.equal(fUpdates[1][1].$set.scheduler.name, "Pat");
  } finally {
    [HqContact.findById, HqContact.create, HqContact.updateOne, HqFacility.findById, HqFacility.updateOne] = orig;
  }
});

test("blog: titles match give or take a few words; posts count once toward the blog campaign", async () => {
  const blog = require("../utils/hq/blog");
  assert.ok(blog.sameTitle("Printable weekly CNA schedule template", "Free Weekly CNA Schedule Template (Printable PDF and Excel)"));
  assert.ok(!blog.sameTitle("How to calculate hours per resident day (with a worked example)", "Free Weekly CNA Schedule Template (Printable PDF and Excel)"));
  const posts = [{ title: "Free Weekly CNA Schedule Template (Printable PDF and Excel)", slug: "free-weekly-cna-schedule-template-printable-pdf-and-excel", publishDate: "2026-10-30T12:00:00Z" }];
  const inWindow = blog.postsIn(posts, new Date("2026-10-26T04:00:00Z"), new Date("2026-11-09T05:00:00Z"));
  assert.equal(inWindow[0].url, "https://wisershifts.com/blog/free-weekly-cna-schedule-template-printable-pdf-and-excel");
  assert.equal(blog.uncounted(inWindow, [{ title: "Printable weekly CNA schedule template" }]).length, 0, "ticked in HQ too: counted once");

  const { scoreboard } = require("../controllers/hqPlaybookController");
  const HqActivity = require("../models/hqActivityModel");
  const HqContentItem = require("../models/hqContentItemModel");
  const HqLead = require("../models/hqLeadModel");
  const Tenant = require("../models/tenantModel");
  const orig = [HqActivity.find, HqContentItem.find, HqLead.find, Tenant.find];
  const none = () => ({ select: () => ({ lean: async () => [] }) });
  HqActivity.find = none;
  HqContentItem.find = none;
  HqLead.find = none;
  Tenant.find = none;
  try {
    const weeks = [
      { start: new Date("2026-10-26T04:00:00Z"), end: new Date("2026-11-02T05:00:00Z") },
      { start: new Date("2026-11-02T05:00:00Z"), end: new Date("2026-11-09T05:00:00Z") },
    ];
    const [b, other] = await scoreboard([{ _id: "b", seedKey: "search-templates", countsFrom: "content" }, { _id: "y", seedKey: "youtube-howto", countsFrom: "content" }], weeks, { blogPosts: posts });
    assert.deepEqual(b.weeks, [1, 0], "the Oct 30 post counts in its week");
    assert.deepEqual(other.weeks, [0, 0], "only the blog campaign counts blog posts");
  } finally {
    [HqActivity.find, HqContentItem.find, HqLead.find, Tenant.find] = orig;
  }
});

test("week view: a blog campaign piece renders, and one already on the blog shows as done", async () => {
  const { view } = require("../controllers/hqWeekController")._test;
  const HqActivity = require("../models/hqActivityModel");
  const orig = HqActivity.find;
  HqActivity.find = () => ({ select: () => ({ lean: async () => [] }), lean: async () => [] });
  try {
    const week = { key: "2026-11-02", start: new Date("2026-11-02T05:00:00Z"), end: new Date("2026-11-09T05:00:00Z") };
    const play = { _id: "pb", seedKey: "search-templates", title: "Blog (for Google and SEO)", channel: "blog", countsFrom: "content", weeklyTarget: 0.5, targetUnit: "post", active: true };
    const items = [
      { _id: "i1", title: "Printable weekly CNA schedule template", status: "idea", playId: "pb" },
      { _id: "i2", title: "How to calculate hours per resident day", status: "idea", playId: "pb" },
    ];
    const doc = { items: [{ _id: "t1", kind: "content", refId: "i1", playId: "pb", day: 1 }, { _id: "t2", kind: "content", refId: "i2", playId: "pb", day: 2 }], removed: [] };
    const posts = [{ title: "Free Weekly CNA Schedule Template (Printable PDF and Excel)", slug: "cna", publishDate: "2026-10-30T12:00:00Z" }];
    const ctx = { week, now: new Date("2026-11-06T19:00:00Z"), plays: [play], items, facilities: [], contacts: [], lastTouch: new Map(), groups: [], people: [], counts: new Map([["pb", 1]]), acts: [], stopped: new Set(), posts, spanOf: () => 2, recent: [{ start: new Date("2026-10-26T04:00:00Z") }, { start: week.start }] };
    const out = await view(doc, ctx);
    const p = out.plays.find((x) => x._id === "pb");
    const [t1, t2] = p.todos;
    assert.equal(t1.done, true, "already on the blog");
    assert.equal(t1.onBlog, "https://wisershifts.com/blog/cna");
    assert.equal(t2.done, false);
    assert.equal(p.published.length, 0, "the post is already shown as the done piece, not listed twice");
    assert.equal(p.span, 2);
  } finally {
    HqActivity.find = orig;
  }
});

test("week plan: a weekly blog gets the next idea, skipping one that's already on the blog", () => {
  const plan = require("../utils/hq/weekPlan");
  const play = { _id: "pb", seedKey: "search-templates", channel: "blog", countsFrom: "content", weeklyTarget: 1, active: true };
  const items = [
    { _id: "i1", title: "Printable weekly CNA schedule template", status: "idea", playId: "pb" },
    { _id: "i2", title: "How to calculate hours per resident day", status: "idea", playId: "pb" },
  ];
  const posts = [{ title: "Free Weekly CNA Schedule Template (Printable PDF and Excel)", publishDate: "2026-10-30T12:00:00Z" }];
  const out = plan.todosFor(play, { items, posts, now: new Date("2026-11-09T15:00:00Z"), weekStart: new Date("2026-11-09T05:00:00Z") });
  assert.deepEqual(out.map((t) => t.refId), ["i2"]);
});

test("workspace tags: tagged workspaces drop out of HQ's lists and counts; real is the default", async () => {
  const tags = require("../utils/hq/workspaceTags");
  const HqWorkspaceTag = require("../models/hqWorkspaceTagModel");
  const Tenant = require("../models/tenantModel");
  const User = require("../models/userModel");
  const Schedule = require("../models/scheduleModel");
  const LaborSettings = require("../models/laborSettingsModel");
  const { loadWorkspaces } = require("../utils/hq/productSignals");
  const q = (v) => ({ select: () => ({ lean: async () => v, sort: () => ({ lean: async () => v }) }), lean: async () => v });
  const orig = [HqWorkspaceTag.find, Tenant.find, User.find, User.aggregate, Schedule.aggregate, LaborSettings.find];
  HqWorkspaceTag.find = () => q([{ tenantId: "t2", kind: "app_review", note: "Apple reviewer" }]);
  Tenant.find = (query) => q([{ _id: "t1", name: "Silver Comet", createdAt: new Date() }, { _id: "t2", name: "Apple review", createdAt: new Date() }].filter((t) => !query?._id?.$in || query._id.$in.includes(t._id)));
  User.find = () => q([]);
  User.aggregate = async () => [];
  Schedule.aggregate = async () => [];
  LaborSettings.find = () => q([]);
  try {
    assert.deepEqual(await tags.realOnly({ plan: "x" }), { plan: "x", _id: { $nin: ["t2"] } });
    assert.deepEqual(await tags.realOnly({ _id: "t1" }), { $and: [{ _id: "t1" }, { _id: { $nin: ["t2"] } }] }, "an _id already in the query is kept");
    const real = await loadWorkspaces();
    assert.deepEqual(real.map((w) => w.name), ["Silver Comet"], "tagged ones are left out by default");
    const all = await loadWorkspaces({ includeTagged: true });
    assert.deepEqual(all.map((w) => [w.name, w.tag?.kind || "real"]), [["Silver Comet", "real"], ["Apple review", "app_review"]]);
    const one = await loadWorkspaces({ tenantIds: ["t2"] });
    assert.equal(one[0].tag.note, "Apple reviewer", "asking for a workspace by id always finds it");
    HqWorkspaceTag.find = () => q([]);
    assert.deepEqual(await tags.realOnly({ plan: "x" }), { plan: "x" }, "nothing tagged: the query is unchanged");
  } finally {
    [HqWorkspaceTag.find, Tenant.find, User.find, User.aggregate, Schedule.aggregate, LaborSettings.find] = orig;
  }
  assert.ok(tags.KINDS.real && tags.KINDS.test && tags.KINDS.app_review && tags.KINDS.demo);
});

test("groups: every facility sits in a group; placeholders for the ones we only count", () => {
  const { planGroups, newGroup, MAX_PLACEHOLDERS } = require("../utils/hq/groups");
  const plan = planGroups([
    { _id: "a", name: "Prestige Healthcare Administrative Services", group: "Prestige Healthcare Administrative Services, Inc.", buildingsInGroup: 3, tier: 1 },
    { _id: "b", name: "Oak Manor", group: "Sunrise", buildingsInGroup: 3, tier: 2 },
    { _id: "c", name: "Elm Court", group: "sunrise", tier: 3 },
    { _id: "d", name: "Silver Comet", city: "Atlanta", state: "GA" },
    { _id: "e", name: "Maple House", city: "Dayton", state: "OH" },
    { _id: "e2", name: "Maple House", city: "Macon", state: "GA" },
    { _id: "g", name: "Big Chain", group: "Big Chain", buildingsInGroup: 300, accountType: "group" },
    { _id: "h", name: "HSG", group: "HSG", accountType: "company", buildingsInGroup: 40 },
  ]);
  assert.deepEqual(plan.assign, [{ id: "d", group: "Silver Comet" }, { id: "e", group: "Maple House (Dayton, OH)" }, { id: "e2", group: "Maple House (Macon, GA)" }], "a building on its own is a group of one");
  assert.deepEqual(plan.groups.map((g) => [g.name, g.buildingsInGroup]), [["Prestige Healthcare Administrative Services, Inc.", 3], ["Sunrise", 3], ["Silver Comet", 1], ["Maple House (Dayton, OH)", 1], ["Maple House (Macon, GA)", 1]]);
  const names = plan.placeholders.map((p) => p.name);
  assert.deepEqual(names.filter((n) => n.startsWith("Prestige")), [2, 3].map((i) => `Prestige Healthcare Administrative Services, Inc. · Facility ${i}`), "the record we have is facility 1");
  assert.deepEqual(names.filter((n) => n.startsWith("Sunrise")), ["Sunrise · Facility 3"]);
  assert.equal(names.filter((n) => n.startsWith("Big Chain")).length, MAX_PLACEHOLDERS);
  assert.ok(!names.some((n) => n.startsWith("HSG")), "a contract-services company isn't a group");
  const ng = newGroup({ name: "Cavalier Senior Living", facilities: 4, state: "GA" });
  assert.equal(ng.group.buildingsInGroup, 4);
  assert.deepEqual(ng.placeholders.map((p) => p.name), [1, 2, 3, 4].map((i) => `Cavalier Senior Living · Facility ${i}`));
});

test("groups: a paying building opens the group conversation, with who to talk to", () => {
  const { groupTodos, buildingStep } = require("../utils/hq/groups");
  const now = new Date("2026-11-30T15:00:00Z");
  const facilities = [
    { _id: "g", name: "Cavalier Senior Living", group: "Cavalier Senior Living", accountType: "group", buildingsInGroup: 4 },
    { _id: "s", name: "Silver Comet", group: "Cavalier Senior Living", tenantId: "t1" },
    { _id: "b", name: "Cavalier · Facility 2", group: "cavalier senior living", placeholder: true },
    { _id: "g2", name: "Quiet Group", group: "Quiet Group", accountType: "group", buildingsInGroup: 3 },
    { _id: "q", name: "Quiet One", group: "Quiet Group" },
  ];
  const contacts = [
    { _id: "e", name: "Ellen Fry", title: "Manager of Operations", role: "regional", facilityId: "g" },
    { _id: "w", name: "Mr. Williams", title: "Dietary Manager", role: "dietary", facilityId: "s" },
  ];
  const todos = groupTodos({ facilities, contacts, paid: new Set(["t1"]), now });
  assert.equal(todos.length, 1, "a group with no paying building isn't worked yet");
  assert.equal(todos[0].title, "Talk to Ellen Fry");
  assert.equal(todos[0].detail, "Silver Comet uses WiserShifts. 3 other facilities in Cavalier Senior Living.");
  assert.equal(groupTodos({ facilities, contacts, paid: new Set(), now }).length, 0, "trial only: not yet");
  // Department heads in at two facilities opens it too.
  const two = [...facilities, { _id: "s3", name: "Oak Hall", group: "Cavalier Senior Living" }];
  const t2 = groupTodos({ facilities: two, contacts, paid: new Set(), inside: new Map([["s", {}], ["s3", {}]]), now });
  assert.equal(t2.length, 1);
  assert.match(t2[0].detail, /^Department heads are in at Silver Comet, Oak Hall\. 2 other facilities/);
  const later = groupTodos({ facilities: facilities.map((f) => (f._id === "g" ? { ...f, nextDate: new Date("2026-12-20") } : f)), contacts, paid: new Set(["t1"]), now });
  assert.equal(later[0].kind, "later", "a talk planned later still shows the group, marked later");
  assert.equal(buildingStep(facilities[1], { paid: new Set(["t1"]) }).label, "Paying");
  assert.equal(buildingStep(facilities[2], {}).key, "placeholder");
  assert.equal(buildingStep({ _id: "x" }, { inside: new Map([["x", {}]]) }).key, "department_head");
});

test("grow inside a group: facilities to find, facilities to call, tests left out", () => {
  const { groupTodos, expandingIds } = require("../utils/hq/groups");
  const now = new Date("2026-11-30T15:00:00Z");
  const facilities = [
    { _id: "g", name: "Cavalier Senior Living", group: "Cavalier Senior Living", accountType: "group", buildingsInGroup: 4 },
    { _id: "s", name: "Silver Comet", group: "Cavalier Senior Living", tenantId: "t1" },
    { _id: "o", name: "Oak Hall", group: "Cavalier Senior Living", frontDeskPhone: "404-555-0101" },
    { _id: "p", name: "Cavalier Senior Living · Facility 3", group: "Cavalier Senior Living", placeholder: true },
    { _id: "x", name: "Demo Building", group: "Cavalier Senior Living", test: true },
  ];
  const contacts = [
    { _id: "d", name: "Dana Reed", title: "DON", role: "don", phone: "404-555-0199", facilityId: "o" },
    { _id: "a", name: "Al Admin", role: "administrator", facilityId: "o" },
  ];
  const [g] = groupTodos({ facilities, contacts, paid: new Set(["t1"]), now });
  assert.deepEqual(g.reach.map((r) => r.name), ["Oak Hall"], "the test facility and the placeholder aren't called");
  assert.equal(g.reach[0].contact.name, "Dana Reed", "the department head first");
  assert.equal(g.reach[0].phone, "404-555-0199");
  assert.deepEqual(g.find.placeholders.map((f) => f.id), ["p"]);
  assert.equal(g.find.countUnknown, false);
  assert.equal(g.others, 3);
  assert.deepEqual([...expandingIds([g], contacts)].sort(), ["a", "d", "o"], "Oak Hall and its people stay off the first-facility lists");
  // No count yet and every named facility is in: the group still shows, to find out how many they have.
  const [u] = groupTodos({ facilities: [{ ...facilities[0], buildingsInGroup: null }, facilities[1]], contacts: [], paid: new Set(["t1"]), now });
  assert.equal(u.find.countUnknown, true);
  assert.equal(u.reach.length, 0);
});

test("groups: a facility on a test workspace never counts, and placeholders aren't proof", () => {
  const { groupTodos } = require("../utils/hq/groups");
  const now = new Date("2026-11-30T15:00:00Z");
  const facilities = [
    { _id: "g", name: "Demo Group", group: "Demo Group", accountType: "group", buildingsInGroup: 3 },
    { _id: "t", name: "My Test Facility", group: "Demo Group", tenantId: "test1" },
    { _id: "p", name: "Demo Group · Facility 2", group: "Demo Group", placeholder: true },
    { _id: "r", name: "Real One", group: "Demo Group" },
  ];
  assert.equal(groupTodos({ facilities, paid: new Set(["test1"]), fake: new Set(["test1"]), now }).length, 0, "a paying test workspace isn't proof");
  assert.equal(groupTodos({ facilities, inside: new Map([["p", {}], ["r", {}]]), fake: new Set(["test1"]), now }).length, 0, "one real department head in plus a placeholder isn't two");
  const real = groupTodos({ facilities, paid: new Set(["test1"]), now });
  assert.deepEqual(real[0].inFacilities, [{ id: "t", name: "My Test Facility", how: "Paying" }]);
});

test("renaming a group moves its facilities and people to the new name", async () => {
  const HqFacility = require("../models/hqFacilityModel");
  const HqContact = require("../models/hqContactModel");
  const orig = [HqFacility.findById, HqFacility.findByIdAndUpdate, HqFacility.updateMany, HqFacility.exists, HqContact.updateMany];
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x });
  const id = "6650f0a1b2c3d4e5f6a7b8c9";
  let set;
  const moved = [];
  HqFacility.findById = () => q({ _id: id, name: "Newaldaya", group: "Newaldaya", accountType: "group" });
  HqFacility.findByIdAndUpdate = (_, u) => ((set = u.$set), q({ _id: id, accountType: "group", ...u.$set }));
  HqFacility.updateMany = async (f, u) => moved.push(["facility", f.group, u.$set.group]);
  HqFacility.exists = async () => true;
  HqContact.updateMany = async (f, u) => moved.push(["contact", f.group, u.$set.group]);
  let out;
  const res = { status: () => res, json: (b) => ((out = b), res) };
  try {
    await require("../controllers/hqController").updateFacility({ params: { id }, body: { name: "Newaldaya Lifescape" }, hqUser: { name: "x" } }, res, (e) => { throw e; });
  } finally {
    [HqFacility.findById, HqFacility.findByIdAndUpdate, HqFacility.updateMany, HqFacility.exists, HqContact.updateMany] = orig;
  }
  assert.equal(set.group, "Newaldaya Lifescape", "a group's group is its name");
  assert.deepEqual(moved, [["facility", "Newaldaya", "Newaldaya Lifescape"], ["contact", "Newaldaya", "Newaldaya Lifescape"]]);
  assert.equal(out.facility.name, "Newaldaya Lifescape");
});

test("assistant executive directors: their own role, worked like an executive director", () => {
  const { roleFromTitle, LEADERSHIP } = require("../utils/hq/roles");
  assert.equal(roleFromTitle("Assistant Executive Director"), "assistant_ed");
  assert.equal(roleFromTitle("AED"), "assistant_ed");
  assert.equal(roleFromTitle("Executive Director"), "executive_director");
  assert.equal(roleFromTitle("Assistant Director of Nursing"), "don");
  assert.ok(LEADERSHIP.includes("assistant_ed"));
});

test("deleting a group deletes its facilities, people and to-dos; a facility with a workspace stays on its own", async () => {
  const HqFacility = require("../models/hqFacilityModel");
  const HqContact = require("../models/hqContactModel");
  const HqActivity = require("../models/hqActivityModel");
  const HqWeekPlan = require("../models/hqWeekPlanModel");
  const keep = [HqFacility.findById, HqFacility.find, HqFacility.deleteMany, HqFacility.updateMany, HqContact.find, HqContact.deleteMany, HqActivity.deleteMany, HqWeekPlan.updateMany];
  const gid = "6650f0a1b2c3d4e5f6a7b8c9";
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x, distinct: async () => x });
  const calls = {};
  HqFacility.findById = () => q({ _id: gid, accountType: "group", group: "Newaldaya", name: "Newaldaya" });
  HqFacility.find = () => q([{ _id: "a", name: "Bryhl" }, { _id: "b", name: "Silver Comet", tenantId: "t1" }]);
  HqFacility.deleteMany = async (f) => (calls.facilities = f._id.$in.map(String));
  HqFacility.updateMany = async (f, u) => (calls.kept = [f._id.$in.map(String), u.$set]);
  HqContact.find = () => q(["p1", "p2"]);
  HqContact.deleteMany = async (f) => (calls.people = f._id.$in);
  HqActivity.deleteMany = async () => (calls.activities = true);
  HqWeekPlan.updateMany = async (_, u) => (calls.todos = u.$pull.items.$or[0].refId.$in.map(String));
  let out;
  const res = { status: () => res, json: (b) => ((out = b), res) };
  try {
    await require("../controllers/hqController").deleteFacility({ params: { id: gid } }, res, (e) => { throw e; });
  } finally {
    [HqFacility.findById, HqFacility.find, HqFacility.deleteMany, HqFacility.updateMany, HqContact.find, HqContact.deleteMany, HqActivity.deleteMany, HqWeekPlan.updateMany] = keep;
  }
  assert.deepEqual(calls.facilities, [gid, "a"]);
  assert.deepEqual(calls.people, ["p1", "p2"]);
  assert.deepEqual(calls.todos, [gid, "a", "p1", "p2"], "their to-dos come off the list");
  assert.deepEqual(calls.kept, [["b"], { group: "" }], "Silver Comet has a workspace: it stays, on its own");
  assert.deepEqual(out.kept, ["Silver Comet"]);
});

test("this week's to-dos show a facility's and a person's current name", () => {
  const { _liveNames } = require("../controllers/hqWeekController");
  const f = { _id: "f2", name: "A.G. Rhodes Cobb Senior Rehabilitation Services Marietta", city: "Marietta", state: "GA" };
  const facById = new Map([["f2", f]]);
  const contactById = new Map([["c1", { _id: "c1", name: "Dana Reed", title: "DON", facilityId: "f2" }]]);
  assert.deepEqual(_liveNames({ kind: "facility", refId: "f2", title: "A.G. Rhodes · Facility 2" }, facById, contactById), { title: f.name, detail: "Marietta, GA" });
  assert.deepEqual(_liveNames({ kind: "contact", refId: "c1", title: "old" }, facById, contactById), { title: "Dana Reed, DON", detail: `${f.name} · Marietta, GA` });
  assert.deepEqual(_liveNames({ kind: "facility", refId: "gone", title: "Kept" }, facById, contactById), {}, "a record that's gone keeps the saved name");
});

test("referral asks: department heads at buildings using WiserShifts, every 30 days", () => {
  const { referralAsks } = require("../utils/hq/referralAsks");
  const now = new Date("2026-12-04T15:00:00Z");
  const days = (n) => new Date(now - n * 86400000);
  const facilities = [
    { _id: "f1", name: "Silver Comet", tenantId: "t1" }, // paying
    { _id: "f2", name: "New Trial", tenantId: "t2" }, // 5 days in: too soon
    { _id: "f3", name: "Old Trial", tenantId: "t3" }, // 20 days in, no department head on file
    { _id: "f4", name: "Just a lead" }, // not using it
  ];
  const workspaces = [
    { tenantId: "t1", paid: true, createdAt: days(60) },
    { tenantId: "t2", paid: false, createdAt: days(5) },
    { tenantId: "t3", paid: false, createdAt: days(20) },
  ];
  const contacts = [
    { _id: "c1", name: "James Williams", role: "dietary", title: "Dietary manager", facilityId: "f1" },
    { _id: "c2", name: "Ann Lee", role: "don", facilityId: "f1" },
    { _id: "c3", name: "Pat ED", role: "executive_director", facilityId: "f1" }, // not a champion
    { _id: "c4", name: "Kim New", role: "scheduler", facilityId: "f2" },
    { _id: "c5", name: "Lee Lead", role: "don", facilityId: "f4" },
  ];
  const asks = [{ contactId: "c2", at: days(10) }]; // asked recently
  const out = referralAsks({ facilities, contacts, workspaces, asks, now });
  assert.deepEqual(out.map((t) => [t.kind, t.refId]), [["ask", "c1"], ["add", "f3"]]);
  assert.equal(out[0].title, "Ask James for a referral");
  assert.match(out[0].detail, /Dietary manager at Silver Comet · never asked/);
  assert.match(out[1].title, /Old Trial/);

  // Asked 31 days ago: due again, and shows when.
  const again = referralAsks({ facilities, contacts, workspaces, asks: [{ contactId: "c2", at: days(31) }, { contactId: "c1", at: days(2) }], now });
  assert.deepEqual(again.map((t) => t.refId), ["c2", "f3"]);
  assert.match(again[0].detail, /last asked/);
});

test("payment to-dos: failed payments and overdue invoices, worst first, tests left out", () => {
  const { paymentTodos } = require("../utils/hq/money");
  const now = new Date("2026-12-04T15:00:00Z");
  const list = [
    { id: "s1", tenantId: "t1", customer: "Silver Comet LLC", status: "active", monthly: 199 },
    { id: "s2", tenantId: "", customer: "Oak Manor", status: "past_due", monthly: 149 },
    { id: "s3", tenantId: "", customer: "Paid Up", status: "active", monthly: 99 },
    { id: "s4", tenantId: "", customer: "Test", status: "past_due", monthly: 0.5, test: true },
    { id: "s5", tenantId: "", customer: "Gone", status: "canceled", monthly: 99 },
  ];
  const timing = { s1: { open: { amount: 199, daysOverdue: 18 } }, s3: { open: { amount: 99, daysOverdue: 0 } } };
  const places = new Map([["t1", { facility: "Silver Comet" }]]);
  const out = paymentTodos({ list, timing, places, lastNudge: { s1: { at: new Date("2026-11-20T15:00:00Z") } }, now });
  assert.deepEqual(out.map((t) => t.refId), ["s2", "s1"], "a failed payment first, then the overdue invoice; paid-up, test and canceled left out");
  assert.equal(out[1].title, "Payment owed: Silver Comet");
  assert.equal(out[1].detail, "$199.00 · 18 days overdue · last nudged Nov 20");
  assert.match(out[0].detail, /payment failed · not nudged yet/);
});

test("pipeline: each building by what actually happened, not touched and dead ones counted", () => {
  const { pipeline } = require("../utils/hq/pipeline");
  const now = new Date("2026-12-04T15:00:00Z");
  const d = (n) => new Date(now - n * 86400000);
  const facilities = [
    { _id: "a", name: "Called Twice" },
    { _id: "b", name: "Talked", nextDate: d(2), nextStep: "Call the DON" }, // late
    { _id: "c", name: "Booked" },
    { _id: "e", name: "Trialing", tenantId: "t1" },
    { _id: "f", name: "Silver Comet", tenantId: "t2" },
    { _id: "g", name: "Never Touched" },
    { _id: "h", name: "Said No" },
    { _id: "i", name: "The Group", accountType: "group" },
  ];
  const acts = [
    { facilityId: "a", kind: "call", outcome: "voicemail", at: d(3) },
    { facilityId: "a", kind: "call", outcome: "no_answer", at: d(5) },
    { facilityId: "b", kind: "call", outcome: "reached", at: d(4) },
    { facilityId: "c", kind: "call", outcome: "booked", at: d(1) },
    { facilityId: "h", kind: "call", outcome: "reached", at: d(9) },
    { facilityId: "h", kind: "call", outcome: "not_interested", at: d(2) },
  ];
  const workspaces = [
    { tenantId: "t1", paid: false, trialDaysLeft: 6 },
    { tenantId: "t2", paid: true },
  ];
  const out = pipeline({ facilities, acts, workspaces, now });
  const by = Object.fromEntries(out.columns.map((c) => [c.key, c.cards.map((x) => x.name)]));
  assert.deepEqual(by, { calling: ["Called Twice"], reached: ["Talked"], booked: ["Booked"], trial: ["Trialing"], paying: ["Silver Comet"] });
  assert.equal(out.untouched, 1);
  assert.equal(out.setAside, 1);
  const talked = out.columns[1].cards[0];
  assert.equal(talked.late, true);
  assert.equal(talked.lastWhat, "Talked");
  assert.equal(out.columns[0].cards[0].noNext, true, "no next step set");
  assert.equal(out.columns[3].cards[0].trialDaysLeft, 6);
});
