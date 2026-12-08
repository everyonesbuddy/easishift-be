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

test("content numbers are matched by link", () => {
  const { metricsFor, youtubeId } = require("../controllers/hqContentPlanController");
  assert.equal(youtubeId("https://youtu.be/abcdefghijk"), "abcdefghijk");
  assert.equal(youtubeId("https://www.youtube.com/watch?v=abcdefghijk&t=3"), "abcdefghijk");
  const sources = {
    videos: [{ id: "abcdefghijk", views: 120, likes: 4, comments: 1 }],
    pages: [{ pagePath: "/blog/hprd", screenPageViews: 40 }],
    linkedin: [{ url: "https://www.linkedin.com/feed/update/urn:li:activity:1/", impressions: 900, reactions: 20, comments: 3, reposts: 1 }],
  };
  assert.equal(metricsFor({ url: "https://youtu.be/abcdefghijk" }, sources).views, 120);
  assert.equal(metricsFor({ url: "https://wisershifts.com/blog/hprd" }, sources).views, 40);
  assert.equal(metricsFor({ url: "https://www.linkedin.com/feed/update/urn:li:activity:1?utm=x" }, sources).engagement, 24);
  assert.equal(metricsFor({ url: "" }, sources), null);
});

test("signup source label: UTM, then referrer, then what they told us", () => {
  const { sourceLabel } = require("../controllers/hqFunnelController");
  assert.equal(sourceLabel({ signupSource: { utm_source: "LinkedIn" } }), "linkedin");
  assert.equal(sourceLabel({ signupSource: { referrer: "https://www.google.com/" } }), "google.com");
  assert.equal(sourceLabel({ heardAbout: "colleague" }), "a colleague");
  assert.equal(sourceLabel({}), "unknown");
});

test("starting playbook: every content idea points at a real play", () => {
  const { PLAYS, CONTENT } = require("../utils/hq/playbookSeed");
  const keys = new Set(PLAYS.map((p) => p.seedKey));
  assert.equal(keys.size, PLAYS.length);
  for (const c of CONTENT) assert.ok(keys.has(c[5]), c[0]);
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  for (const p of PLAYS) assert.equal(new HqPlaybookPlay(p).validateSync(), undefined, p.seedKey);
});

test("playbook v2: written playbook, 15 LinkedIn posts with their text, and valid content items", () => {
  const { META_V2, CONTENT_V2, PLAYS } = require("../utils/hq/playbookSeed");
  const HqContentItem = require("../models/hqContentItemModel");
  assert.equal(META_V2.buyers.length, 3);
  const posts = CONTENT_V2.filter((c) => c.seedKey.startsWith("li-plan-"));
  assert.equal(posts.length, 15);
  assert.match(posts[0].notes, /^When: Week 1 · Tuesday 11:30 AM ET/);
  assert.match(posts[0].notes, /I didn't know I was on/);
  assert.ok(!posts[0].notes.includes("*"), "markdown stripped");
  const keys = new Set(PLAYS.map((p) => p.seedKey));
  for (const c of CONTENT_V2) {
    assert.ok(keys.has(c.play), c.seedKey);
    const { play, ...item } = c;
    assert.equal(new HqContentItem(item).validateSync(), undefined, c.seedKey);
  }
});

test("playbook v4: a message for each buyer, and no Labor Math newsletter", () => {
  const seed = require("../utils/hq/playbookSeed");
  for (const b of seed.META_V2.buyers) {
    const m = seed.MESSAGING[b.key];
    for (const f of ["promise", "pains", "proof", "angles", "cta", "avoid"]) assert.ok(m?.[f], `${b.key}.${f}`);
  }
  assert.notEqual(seed.MESSAGING.scheduler.promise, seed.MESSAGING.director.promise);
  const all = JSON.stringify([seed.PLAYS, seed.META, seed.CONTENT, seed.V4, seed.MESSAGING]);
  assert.ok(!/Labor Math/.test(all), "no Labor Math left in what we seed");
  const nl = seed.PLAYS.find((p) => p.seedKey === "newsletter");
  assert.equal(nl.weeklyTarget, 1);
  assert.deepEqual(nl.audience, ["scheduler", "director", "operator"]);
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  assert.equal(new HqPlaybookPlay(nl).validateSync(), undefined);
  // Version 4 only replaces text nobody edited.
  assert.equal(seed.PRE_V4.newsletterTitle, "\"The Labor Math\" newsletter");
  assert.ok(seed.META.week.find((w) => w.day === "Tuesday").b.includes("Klaviyo"));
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

test("playbook v6: LinkedIn is content only (no connection play, no connections or messages in the plan)", async () => {
  const unV10 = stubV10();
  const seed = require("../utils/hq/playbookSeed");
  assert.ok(!seed.PLAYS.some((p) => p.seedKey === "linkedin-connect"));
  const fresh = JSON.stringify([seed.PLAYS, seed.META, seed.META_V2, seed.V4, seed.MESSAGING]);
  assert.ok(!/connection request|LinkedIn connection|LinkedIn posts and messages|connections and messages/i.test(fresh.replace(/no connection requests/gi, "")), "nothing seeds LinkedIn outreach");

  // Updating an existing playbook at version 5.
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const HqActivity = require("../models/hqActivityModel");
  const HqContentItem = require("../models/hqContentItemModel");
  const V6 = seed.V6_LINKEDIN;
  const meta = {
    connect: "The channels feed each other. Calls collect leaders' names for email and LinkedIn. Emails, posts and videos send people to the calculators.",
    tierRules: [{ tier: "Tier 1 (Close First)", plays: "Everything: front-desk call, leadership email the same week, LinkedIn connection with the DON or administrator, Monday email turned on at setup." }],
    week: [{ day: "Thursday", a: "15 front-desk calls", b: V6.oldThursday }],
    buyers: [{ key: "director", how: "Cold email from your own inbox, the follow-up call, LinkedIn posts and messages, the leaders' Klaviyo email." }],
    channels: [{ key: "linkedin", name: "LinkedIn", why: V6.oldWhy }, { key: "calls", name: "Calls", why: "keep" }],
  };
  const saved = {};
  const orig = { syncFind: HqSync.findOne, syncUpd: HqSync.updateOne, playFind: HqPlaybookPlay.findOne, playDel: HqPlaybookPlay.deleteOne, playUpd: HqPlaybookPlay.updateOne, actUpd: HqActivity.updateMany, itemUpd: HqContentItem.updateMany };
  const lean = (v) => ({ lean: async () => v, select: () => ({ lean: async () => v }) });
  HqSync.findOne = (q) => lean(q.key === "playbook-seed" ? { data: { version: 5 } } : { data: meta });
  HqSync.updateOne = async (q, u) => {
    if (q.key === "playbook") Object.assign(saved, u.$set);
    if (u.$set?.["data.channels"]) meta.channels = u.$set["data.channels"]; // later versions read what earlier ones saved
    if (u.$set?.["data.buyers"]) meta.buyers = u.$set["data.buyers"];
    return {};
  };
  const deleted = [];
  const unlinked = [];
  let postsSteps = null;
  HqPlaybookPlay.findOne = (q) => lean(q.seedKey === "linkedin-connect" ? { _id: "c1" } : q.seedKey === "linkedin-posts" ? { _id: "p1", steps: V6.oldPostSteps } : null);
  HqPlaybookPlay.deleteOne = async (q) => deleted.push(q._id);
  HqPlaybookPlay.updateOne = async (q, u) => { if (q._id === "p1") postsSteps = u.$set.steps; };
  HqActivity.updateMany = async (q) => unlinked.push(["activity", q.playId]);
  HqContentItem.updateMany = async (q) => unlinked.push(["content", q.playId]);
  const origFOU = HqPlaybookPlay.findOneAndUpdate;
  const origItemOne = HqContentItem.updateOne;
  HqPlaybookPlay.findOneAndUpdate = async () => ({ _id: "fp1" }); // v7 runs too
  HqContentItem.updateOne = async () => ({});
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    unV10();
    Object.assign(HqSync, { findOne: orig.syncFind, updateOne: orig.syncUpd });
    Object.assign(HqPlaybookPlay, { findOne: orig.playFind, deleteOne: orig.playDel, updateOne: orig.playUpd });
    HqActivity.updateMany = orig.actUpd;
    HqContentItem.updateMany = orig.itemUpd;
    HqPlaybookPlay.findOneAndUpdate = origFOU;
    HqContentItem.updateOne = origItemOne;
  }
  assert.deepEqual(deleted, ["c1"]);
  assert.deepEqual(unlinked.sort(), [["activity", "c1"], ["content", "c1"]]);
  assert.ok(postsSteps.some((s) => /no connection requests/.test(s)));
  assert.equal(saved["data.connect"], "The channels feed each other. Calls collect leaders' names for email. Emails, posts and videos send people to the calculators.");
  assert.ok(!saved["data.tierRules"][0].plays.includes("LinkedIn"));
  assert.equal(saved["data.week"][0].b, V6.thursday);
  // v6 drops "and messages"; v24 then rewrites the untouched text to reach leaders through their department heads.
  assert.ok(!/messages/.test(saved["data.buyers"][0].how));
  assert.equal(saved["data.buyers"][0].how, require("../utils/hq/playbookChampionsV24").BUYERS.director.how);
  assert.equal(saved["data.channels"][0].why, V6.why);
  assert.equal(saved["data.channels"][1].why, "keep");
});

test("playbook v7: a WiserShifts Facebook Page play next to the groups one", async () => {
  const unV10 = stubV10();
  const seed = require("../utils/hq/playbookSeed");
  const def = seed.PLAYS.find((p) => p.seedKey === "facebook-page");
  assert.ok(def && def.channel === "facebook" && def.countsFrom === "content" && def.weeklyTarget === 3);
  assert.equal(seed.CONTENT_V2.filter((c) => c.play === "facebook-page").length, seed.FB_PAGE_IDEAS.length);

  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const HqContentItem = require("../models/hqContentItemModel");
  const channels = [{ key: "facebook", name: seed.FB_CHANNEL.oldName, why: seed.FB_CHANNEL.oldWhy }, { key: "youtube", name: "YouTube", why: "keep" }];
  const saved = {};
  const upserts = [];
  const items = [];
  const orig = { syncFind: HqSync.findOne, syncUpd: HqSync.updateOne, playFind: HqPlaybookPlay.findOne, playFOU: HqPlaybookPlay.findOneAndUpdate, itemUpd: HqContentItem.updateOne };
  const lean = (v) => ({ lean: async () => v, select: () => ({ lean: async () => v }) });
  HqSync.findOne = (q) => lean(q.key === "playbook-seed" ? { data: { version: 6 } } : { data: { channels } });
  HqSync.updateOne = async (q, u) => { if (q.key === "playbook") Object.assign(saved, u.$set); return {}; };
  HqPlaybookPlay.findOne = (q) => lean(q.seedKey === "facebook-groups" ? { _id: "g1", order: 9 } : null);
  HqPlaybookPlay.findOneAndUpdate = async (q, u) => { upserts.push([q.seedKey, u.$setOnInsert]); return { _id: "fp1" }; };
  const origPlayUpd = HqPlaybookPlay.updateOne;
  HqPlaybookPlay.updateOne = async () => ({}); // v8 runs too
  HqContentItem.updateOne = async (q, u) => { items.push(u.$setOnInsert); return {}; };
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    unV10();
    Object.assign(HqSync, { findOne: orig.syncFind, updateOne: orig.syncUpd });
    Object.assign(HqPlaybookPlay, { findOne: orig.playFind, findOneAndUpdate: orig.playFOU });
    HqPlaybookPlay.updateOne = origPlayUpd;
    HqContentItem.updateOne = orig.itemUpd;
  }
  assert.equal(upserts.length, 1);
  assert.equal(upserts[0][0], "facebook-page");
  assert.equal(upserts[0][1].order, 9.5);
  assert.equal(items.length, seed.FB_PAGE_IDEAS.length);
  assert.ok(items.every((i) => i.playId === "fp1" && i.channel === "facebook" && !("play" in i)));
  assert.equal(saved["data.channels"][0].name, seed.FB_CHANNEL.name);
  assert.equal(saved["data.channels"][0].why, seed.FB_CHANNEL.why);
  assert.equal(saved["data.channels"][1].why, "keep");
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
  stub(require("../models/hqFbGroupModel"), "find", () => q([]));
  stub(require("../models/hqFbPersonModel"), "find", () => q([]));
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

test("facebook: each group moves one step at a time (join, admin, offer, then answers)", () => {
  const fb = require("../utils/hq/facebook");
  const now = new Date("2026-11-03T15:00:00Z");
  const g = { _id: "g1", name: "CNA Schedulers", status: "found", promo: "ask" };
  assert.equal(fb.nextGroupStep(g, now).action, "join");
  assert.equal(fb.nextGroupStep({ ...g, status: "requested" }, now).action, "joined");
  assert.equal(fb.nextGroupStep({ ...g, status: "joined" }, now).action, "admin", "admin message before any offer");
  assert.equal(fb.nextGroupStep({ ...g, status: "asked", askedAt: new Date("2026-11-01") }, now).action, "answer", "keep answering while waiting");
  assert.equal(fb.nextGroupStep({ ...g, status: "asked", askedAt: new Date("2026-10-27") }, now).action, "admin_followup", "one nudge after 5 days");
  assert.equal(fb.nextGroupStep({ ...g, status: "asked", askedAt: new Date("2026-10-27"), adminFollowedUpAt: new Date("2026-11-01") }, now).action, "answer");
  assert.equal(fb.nextGroupStep({ ...g, status: "approved" }, now).action, "offer");
  assert.equal(fb.nextGroupStep({ ...g, status: "approved", offerAt: now }, now).action, "answer");
  assert.equal(fb.nextGroupStep({ ...g, status: "joined", promo: "allowed" }, now).action, "offer", "no need to ask when promotion is allowed");
  assert.equal(fb.nextGroupStep({ ...g, status: "joined", promo: "none" }, now).action, "answer");
  assert.equal(fb.nextGroupStep({ ...g, status: "left" }, now), null);
  assert.deepEqual(fb.groupChange("admin", now), { status: "asked", askedAt: now });

  const p = { _id: "p1", name: "Tina", status: "to_message", said: "WEEK" };
  assert.equal(fb.nextPersonStep(p, now).action, "message");
  assert.equal(fb.nextPersonStep({ ...p, status: "messaged", messagedAt: new Date("2026-11-02") }, now), null, "too soon to follow up");
  assert.equal(fb.nextPersonStep({ ...p, status: "messaged", messagedAt: new Date("2026-10-30") }, now).action, "followup");
  assert.equal(fb.nextPersonStep({ ...p, status: "replied" }, now).action, "call_booked");
  assert.equal(fb.nextPersonStep({ ...p, status: "signed_up" }, now), null);
});

test("week plan: Facebook groups get their next step, everyone to message is added", () => {
  const plan = require("../utils/hq/weekPlan");
  const now = new Date("2026-11-03T15:00:00Z");
  const play = { _id: "fbg", active: true, channel: "facebook", audience: ["scheduler"], weeklyTarget: 2, countsFrom: "activities" };
  assert.equal(plan.listKind(play), "facebook");
  const groups = [
    { _id: "a", name: "Answers only", status: "joined", promo: "none", priority: 1, lastAnswerAt: new Date("2026-10-20") },
    { _id: "b", name: "Needs admin", status: "joined", promo: "ask", priority: 2 },
    { _id: "c", name: "To join", status: "found", priority: 1, members: 9000 },
    { _id: "d", name: "Gone", status: "left" },
  ];
  const people = [
    { _id: "p1", name: "Tina", status: "to_message", groupId: "b" },
    { _id: "p2", name: "Rae", status: "to_message" },
    { _id: "p3", name: "Done", status: "signed_up" },
  ];
  const out = plan.todosFor(play, { groups, people, now });
  // Steps that move a group forward first (join, admin), capped at the target; people aren't capped.
  assert.deepEqual(out.map((t) => [t.kind, t.refId, t.action]), [["fbgroup", "c", "join"], ["fbgroup", "b", "admin"], ["fbperson", "p1", "message"], ["fbperson", "p2", "message"]]);
  assert.equal(out[2].title, "Message Tina (from Needs admin)");
  // Once the admin was messaged (logged anywhere), refills don't repeat it; the group still counts against the cap.
  const after = plan.todosFor(play, { groups: groups.map((g) => (g._id === "b" ? { ...g, status: "asked", askedAt: now } : g)), people, now, have: out });
  assert.deepEqual(after, []);
  // More: answers in other groups.
  assert.deepEqual(plan.moreFor(play, { groups, now, have: out }).map((t) => t.refId), ["a"]);
});

test("facebook: logging an action moves the group forward and counts; undo puts it back", async () => {
  const mongoose = require("mongoose");
  const HqFbGroup = require("../models/hqFbGroupModel");
  const HqActivity = require("../models/hqActivityModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const fbc = require("../controllers/hqFacebookController");
  const gid = new mongoose.Types.ObjectId();
  const playId = new mongoose.Types.ObjectId();
  let group = { _id: gid, name: "CNA Schedulers", status: "joined", askedAt: null };
  const acts = [];
  const orig = [HqFbGroup.findById, HqFbGroup.updateOne, HqActivity.create, HqActivity.findById, HqActivity.deleteOne, HqPlaybookPlay.findOne];
  const lean = (v) => ({ lean: async () => v, select: () => ({ lean: async () => v }) });
  HqFbGroup.findById = () => lean(group);
  HqFbGroup.updateOne = async (q, u) => { group = { ...group, ...u.$set }; };
  HqActivity.create = async (a) => { const x = { ...a, _id: new mongoose.Types.ObjectId() }; acts.push(x); return x; };
  HqActivity.findById = (id) => lean(acts.find((a) => String(a._id) === String(id)));
  HqActivity.deleteOne = async (q) => acts.splice(acts.findIndex((a) => String(a._id) === String(q._id)), 1);
  HqPlaybookPlay.findOne = () => lean({ _id: playId });
  try {
    const r = await fbc.logAction("group", gid, "admin", { notes: "Asked Jen" });
    assert.equal(group.status, "asked");
    assert.ok(group.askedAt);
    assert.equal(acts.length, 1);
    assert.equal(acts[0].kind, "facebook");
    assert.equal(acts[0].fbAction, "admin");
    assert.equal(String(acts[0].playId), String(playId), "counts toward the Facebook groups play");
    assert.equal((await fbc.logAction("group", gid, "nonsense")).error, "Which action?");
    assert.ok(await fbc.undoAction(r.activity._id));
    assert.equal(group.status, "joined");
    assert.equal(group.askedAt, null);
    assert.equal(acts.length, 0);
  } finally {
    [HqFbGroup.findById, HqFbGroup.updateOne, HqActivity.create, HqActivity.findById, HqActivity.deleteOne, HqPlaybookPlay.findOne] = orig;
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

test("facebook: links typed without https:// still open Facebook; 'asked today' reads right", () => {
  const fb = require("../utils/hq/facebook");
  assert.equal(fb.fullUrl("facebook.com/groups/alconnect"), "https://facebook.com/groups/alconnect");
  assert.equal(fb.fullUrl("www.facebook.com/groups/1"), "https://www.facebook.com/groups/1");
  assert.equal(fb.fullUrl("https://www.facebook.com/groups/1"), "https://www.facebook.com/groups/1");
  assert.equal(fb.fullUrl(""), "");
  const now = new Date("2026-11-04T18:00:00Z");
  assert.match(fb.nextGroupStep({ name: "G", status: "requested", requestedAt: new Date("2026-11-04T15:00:00Z") }, now).why, /^Asked today\./);
  assert.equal(fb.groupTodos([{ _id: "g", name: "G", status: "found", url: "facebook.com/groups/g" }], { n: 1, now })[0].url, "https://facebook.com/groups/g");
});

test("playbook v9: the cold email gets the overtime and one-building versions, once", async () => {
  const unV10 = stubV10();
  const seed = require("../utils/hq/playbookSeed");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const pushes = [];
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.findOne, HqPlaybookPlay.updateOne];
  const lean = (v) => ({ lean: async () => v, select: () => ({ lean: async () => v }) });
  HqSync.findOne = (q) => lean(q.key === "playbook-seed" ? { data: { version: 8 } } : null);
  HqSync.updateOne = async () => ({});
  HqPlaybookPlay.findOne = (q) => lean(q.seedKey === "email-hprd" ? { _id: "e1", scripts: [{ label: "Email 1" }, { label: seed.EMAIL_HPRD_V9[0].label }] } : null);
  HqPlaybookPlay.updateOne = async (q, u) => u.$push && pushes.push(u.$push.scripts.$each.map((x) => x.label));
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    unV10();
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.findOne, HqPlaybookPlay.updateOne] = orig;
  }
  assert.deepEqual(pushes, [seed.EMAIL_HPRD_V9.slice(1).map((x) => x.label)], "only the ones it doesn't have");
  assert.ok(seed.PLAYS.find((p) => p.seedKey === "email-hprd").scripts.length >= 6, "new installs get them too");
});

test("playbook v10: drafts fill only untouched notes; scripts and newsletters are added once", async () => {
  const v10 = require("../utils/hq/playbookDraftsV10");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const HqContentItem = require("../models/hqContentItemModel");
  const notesSet = {};
  const upserts = [];
  const pushes = {};
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne, HqContentItem.find, HqContentItem.updateOne];
  const q = (v) => ({ select: () => ({ lean: async () => v }), lean: async () => v });
  HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 9 } } : null);
  HqSync.updateOne = async () => ({});
  HqContentItem.find = () =>
    q([
      { _id: "a", seedKey: "yt-callout", notes: "" },
      { _id: "b", seedKey: "yt-staff-link", notes: "Turns Post 4 into a 2-minute screen recording." },
      { _id: "c", seedKey: "li-tenth", notes: "My own draft" },
    ]);
  HqContentItem.updateOne = async (f, u) => {
    if (u.$set) notesSet[f._id] = u.$set.notes;
    if (u.$setOnInsert) upserts.push(f.seedKey);
  };
  HqPlaybookPlay.find = () => q([{ _id: "n", seedKey: "newsletter", scripts: [] }, { _id: "c1", seedKey: "calls-front-desk", scripts: [{ label: "Voicemail (scheduler)" }] }]);
  // v11 runs after v10, so keep each update separately; [0] is v10's.
  HqPlaybookPlay.updateOne = async (f, u) => (pushes[f._id] ||= []).push(u.$push ? u.$push.scripts.$each.map((x) => x.label) : []);
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne, HqContentItem.find, HqContentItem.updateOne] = orig;
  }
  assert.equal(notesSet.a, v10.DRAFTS["yt-callout"], "empty notes get the draft");
  assert.equal(notesSet.b, v10.DRAFTS["yt-staff-link"], "the original one-liner counts as untouched");
  assert.equal(notesSet.c, undefined, "your own notes stay");
  assert.match(notesSet.a, /https:\/\/wisershifts\.com\/calculators\/call-out-cost-calculator/, "real links in content");
  assert.deepEqual(upserts, ["nl-sched-callout", "nl-leaders-overtime"]);
  assert.deepEqual(pushes.n[0], v10.SCRIPTS.newsletter.map((x) => x.label));
  assert.ok(!pushes.c1[0].includes("Voicemail (scheduler)"), "a script you already have isn't added twice");
  assert.ok(pushes.c1[0].length === v10.SCRIPTS["calls-front-desk"].length - 1);
  assert.match(v10.NEW_ITEMS[0].notes, /\{\{ first_name\|default:"there" \}\}/, "newsletters use Klaviyo's first-name tag");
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

test("playbook v11: follow-up days and call scripts by situation, added once", async () => {
  const v11 = require("../utils/hq/playbookCallsV11");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const updates = {};
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
  const q = (v) => ({ select: () => ({ lean: async () => v }), lean: async () => v });
  HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 10 } } : null);
  HqSync.updateOne = async () => ({});
  HqPlaybookPlay.find = () =>
    q([
      { _id: "e1", seedKey: "email-hprd", scripts: [], followUps: [] },
      { _id: "e2", seedKey: "email-operator", scripts: [], followUps: [3] },
      { _id: "c1", seedKey: "calls-front-desk", scripts: [{ label: v11.CALL_SCRIPTS["calls-front-desk"][0].label }] },
    ]);
  HqPlaybookPlay.updateOne = async (f, u) => (updates[f._id] ??= u) // v11's own update; v13 runs after it;
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = orig;
  }
  assert.deepEqual(updates.e1.$set.followUps, [4, 9]);
  assert.equal(updates.e2?.$set?.followUps, undefined, "follow-up days you set are kept");
  assert.equal(updates.c1.$push.scripts.$each.length, v11.CALL_SCRIPTS["calls-front-desk"].length - 1);
});

test("playbook v12: exact duplicate scripts are removed; one update at a time", async () => {
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const v = { label: "Voicemail (DON or administrator)", body: "Hi {First name}…" };
  const set = {};
  let finds = 0;
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x });
  HqSync.findOne = (x) => {
    if (x.key === "playbook-seed") finds += 1;
    return q(x.key === "playbook-seed" ? { data: { version: 11 } } : null);
  };
  HqSync.updateOne = async () => ({});
  HqPlaybookPlay.find = () => q([{ _id: "p1", scripts: [{ label: "With a setup", body: "a" }, v, { label: "No budget", body: "b" }, { ...v }, { label: "With a setup", body: "edited" }] }]);
  HqPlaybookPlay.updateOne = async (f, u) => u.$set && (set[f._id] = u.$set.scripts);
  try {
    const pb = require("../controllers/hqPlaybookController");
    await Promise.all([pb.ensureSeeded(), pb.ensureSeeded(), pb.ensureSeeded()]);
  } finally {
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = orig;
  }
  assert.equal(finds, 1, "three requests at once run the update once");
  assert.deepEqual(set.p1.map((x) => x.label), ["With a setup", "Voicemail (DON or administrator)", "No budget", "With a setup"], "only the exact copy goes; an edited one with the same name stays");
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

test("playbook v13: plain-word scripts replace the seeded ones; yours and your edits stay", async () => {
  const v13 = require("../utils/hq/playbookScriptsV13");
  const v11 = require("../utils/hq/playbookCallsV11");
  const seed = require("../utils/hq/playbookSeed");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const lead = seed.PLAYS.find((p) => p.seedKey === "calls-leadership");
  const old = lead.scripts[0]; // "With a setup", never edited
  const edited = { ...v11.CALL_SCRIPTS["calls-leadership"][1], body: "My own words" };
  const mine = { label: "My opener", body: "Hello there" };
  const set = {};
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x });
  HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 12 } } : null);
  HqSync.updateOne = async () => ({});
  HqPlaybookPlay.find = () =>
    q([
      { _id: "l", seedKey: "calls-leadership", steps: lead.steps, scripts: [old, edited, v11.CALL_SCRIPTS["calls-leadership"][0], mine] },
      { _id: "f", seedKey: "calls-front-desk", steps: ["my steps"], scripts: [] },
      { _id: "n", seedKey: "linkedin-posts", scripts: [{ label: "Post formula", body: "x" }] },
    ]);
  HqPlaybookPlay.updateOne = async (f, u) => (set[f._id] ??= u.$set) // v13's own update; v14 runs after it;
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = orig;
  }
  const labels = set.l.scripts.map((x) => x.label);
  assert.deepEqual(labels.slice(0, v13.SCRIPTS["calls-leadership"].length), v13.SCRIPTS["calls-leadership"].map((x) => x.label));
  assert.deepEqual(set.l.scripts.slice(-2), [edited, mine], "edited and your own scripts stay, after the new ones");
  assert.ok(!labels.includes("With a setup"));
  assert.deepEqual(set.l.steps, v13.STEPS["calls-leadership"]);
  assert.equal(set.f.steps, undefined, "steps you changed stay");
  assert.equal(set.n?.scripts, undefined, "campaigns without new scripts keep their scripts");
});

test("playbook v13 scripts: names This week relies on, and no unexplained shorthand", () => {
  const { SCRIPTS } = require("../utils/hq/playbookScriptsV13");
  for (const key of ["email-hprd", "email-operator"]) {
    const list = SCRIPTS[key];
    assert.match(list.find((x) => x.subject).label, /^Email 1/);
    for (const n of [2, 3]) assert.ok(list.find((x) => new RegExp(`^Email ${n}\\b`).test(x.label)), `${key} Email ${n}`);
  }
  for (const key of ["calls-front-desk", "calls-leadership"]) assert.ok(SCRIPTS[key].some((x) => /voicemail/i.test(x.label)));
  const all = Object.values(SCRIPTS).flat();
  for (const x of all) {
    assert.doesNotMatch(x.body, /\bcensus\b|\bHPRD\b|snapshot|most (administrators|EDs|leaders) I talk to|nearby building/i, x.label);
  }
});

test("playbook v14: the leadership call opens with a question; nothing assumes they're a customer", async () => {
  const v13 = require("../utils/hq/playbookScriptsV13");
  const v14 = require("../utils/hq/playbookScriptsV14");
  const seed = require("../utils/hq/playbookSeed");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const lead = seed.PLAYS.find((p) => p.seedKey === "calls-leadership");
  const mine = { label: "My opener", body: "Hello" };
  let set = null;
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x });
  HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 13 } } : null);
  HqSync.updateOne = async () => ({});
  HqPlaybookPlay.find = () => q([{ _id: "l", seedKey: "calls-leadership", steps: v13.STEPS["calls-leadership"], who: lead.who, when: "My own timing", scripts: [...v13.SCRIPTS["calls-leadership"], mine] }]);
  HqPlaybookPlay.updateOne = async (f, u) => (set ??= u.$set); // v14's own update; v16 runs after it
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = orig;
  }
  assert.equal(set.scripts[0].label, "1. First call: open with a question");
  assert.deepEqual(set.scripts.at(-1), mine);
  assert.equal(set.scripts.length, v14.LEADERSHIP.length + 1, "the v13 versions are gone");
  assert.deepEqual(set.steps, v14.STEPS);
  assert.equal(set.who, v14.WHO);
  assert.equal(set.when, undefined, "your own wording stays");
  for (const x of v14.LEADERSHIP) assert.doesNotMatch(x.body, /has been building your schedules|already builds|already uses WiserShifts/i, x.label);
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

test("playbook v15: cold email names say which, when and what; seeded ones replaced, yours kept", async () => {
  const v13 = require("../utils/hq/playbookScriptsV13");
  const v15 = require("../utils/hq/playbookEmailsV15");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const mine = { label: "My subject test", subject: "Hi", body: "Mine" };
  const set = {};
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x });
  HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 14 } } : null);
  HqSync.updateOne = async () => ({});
  HqPlaybookPlay.find = () => q([{ _id: "h", seedKey: "email-hprd", scripts: [...v13.SCRIPTS["email-hprd"], mine] }]);
  HqPlaybookPlay.updateOne = async (f, u) => (set[f._id] ??= u.$set) // v15's own update; v16 runs after it;
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = orig;
  }
  assert.equal(set.h.scripts.length, v15.SCRIPTS["email-hprd"].length + 1);
  assert.deepEqual(set.h.scripts.at(-1), mine);
  assert.ok(!set.h.scripts.some((x) => /several buildings/i.test(x.label)), "the operator email lives in its own campaign");

  for (const [k, list] of Object.entries(v15.SCRIPTS)) {
    for (const x of list) {
      assert.match(x.label, /^(Email \d|Reply|Assisted living) · /, `${k}: ${x.label}`);
      assert.ok(x.subject, `${k}: ${x.label} has a subject`);
      assert.doesNotMatch(x.body, /\{(?!First name\}|Building\}|Your name\}|calculator link\}|call-out calculator\}|operators link\}|signup link\})[^}]*\}/, `${k}: ${x.label} only uses placeholders This week fills`);
    }
    const first = list.find((x) => x.subject);
    assert.match(first.label, /^Email 1 /, `${k}: the first script is the first email`);
  }
  for (const k of ["email-hprd", "email-operator"]) assert.match(v15.SCRIPTS[k][0].body, /I'm \{Your name\}/, `${k}: the first email says who you are`);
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

test("playbook v16: campaign names say where they happen; your own wording stays", async () => {
  const seed = require("../utils/hq/playbookSeed");
  const v13 = require("../utils/hq/playbookScriptsV13");
  const v16 = require("../utils/hq/playbookNamesV16");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const op = seed.PLAYS.find((p) => p.seedKey === "email-operator");
  const fd = seed.PLAYS.find((p) => p.seedKey === "calls-front-desk");
  const set = {};
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x });
  HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 15 } } : null);
  HqSync.updateOne = async () => ({});
  HqPlaybookPlay.find = () =>
    q([
      { _id: "o", seedKey: "email-operator", title: op.title, who: op.who, goal: op.goal, when: op.when, steps: op.steps, scripts: [] },
      { _id: "f", seedKey: "calls-front-desk", title: "My call campaign", steps: fd.steps, scripts: v13.SCRIPTS["calls-front-desk"] },
    ]);
  HqPlaybookPlay.updateOne = async (f, u) => (set[f._id] ??= u.$set); // v16's own update; v17 runs after it
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = orig;
  }
  assert.equal(set.o.title, "Email: companies with several buildings");
  assert.equal(set.o.goal, "Try WiserShifts free in one of their buildings for a month.");
  assert.ok(!JSON.stringify(set.o).includes("demo"), "no demo link that doesn't exist");
  assert.equal(set.f.title, undefined, "a name you changed stays");
  assert.deepEqual(set.f.steps, v16.CAMPAIGNS["calls-front-desk"].steps);
  assert.ok(set.f.scripts.some((x) => x.body.includes("Calls: DONs and administrators")));
  for (const c of Object.values(v16.CAMPAIGNS)) assert.match(c.title, /^(Calls|Email|LinkedIn|YouTube|Google|Facebook): /);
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

test("playbook v17: the search campaign is called the blog", async () => {
  const seed = require("../utils/hq/playbookSeed");
  const v16 = require("../utils/hq/playbookNamesV16");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const st = seed.PLAYS.find((p) => p.seedKey === "search-templates");
  let set = null;
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x });
  HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 16 } } : null);
  HqSync.updateOne = async () => ({});
  HqPlaybookPlay.find = () => q([{ _id: "s", seedKey: "search-templates", title: v16.CAMPAIGNS["search-templates"].title, steps: st.steps }]);
  HqPlaybookPlay.updateOne = async (f, u) => (set ??= u.$set); // v17's own update; v18 runs after it
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = orig;
  }
  assert.equal(set.title, "Blog (for Google and SEO)");
  assert.ok(set.steps.some((x) => /Contentful/.test(x)));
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

test("playbook v18: the blog is one post a week", async () => {
  const seed = require("../utils/hq/playbookSeed");
  const v16 = require("../utils/hq/playbookNamesV16");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const st = seed.PLAYS.find((p) => p.seedKey === "search-templates");
  let set = null;
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x });
  HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 17 } } : null);
  HqSync.updateOne = async () => ({});
  HqPlaybookPlay.find = () => q([{ _id: "s", seedKey: "search-templates", weeklyTarget: 0.5, volume: st.volume, steps: v16.BLOG_V17.steps }]);
  // Later versions update the same play again (v34 pauses Facebook): keep every change.
  HqPlaybookPlay.updateOne = async (f, u) => u.$set && (set = { ...(set || {}), ...u.$set }); // v20 adds a play with $setOnInsert
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = orig;
  }
  assert.equal(set.weeklyTarget, 1);
  assert.equal(set.volume, "1 post a week.");
  assert.match(set.steps[0], /a week/);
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

test("playbook v19: Facebook groups is one play that fits every group's rules", async () => {
  const seed = require("../utils/hq/playbookSeed");
  const v19 = require("../utils/hq/playbookFacebookV19");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const fbPlay = seed.FB_GROUPS_PLAY;
  const mine = { label: "My own script", body: "Something I wrote." };
  let set = null;
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x });
  HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 18 } } : null);
  HqSync.updateOne = async () => ({});
  HqPlaybookPlay.find = () => q([{ _id: "f", seedKey: "facebook-groups", ...fbPlay, scripts: [...fbPlay.scripts, mine] }]);
  // Later versions update the same play again (v34 pauses Facebook): keep every change.
  HqPlaybookPlay.updateOne = async (f, u) => u.$set && (set = { ...(set || {}), ...u.$set }); // v20 adds a play with $setOnInsert
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = orig;
  }
  assert.equal(set.weeklyTarget, 2);
  assert.deepEqual(set.steps, v19.STEPS);
  assert.deepEqual(set.scripts.at(-1), mine, "your own script stays, after ours");
  assert.equal(set.scripts.length, v19.SCRIPTS.length + 1, "the old seeded scripts are gone");
  const all = set.scripts.map((s) => s.body).join("\n");
  assert.doesNotMatch(all, /message us|DM me|contact (me|us) directly/i, "nothing that gets a Page banned");
});

test("Facebook hints: never DM someone who just commented", () => {
  const fb = require("../utils/hq/facebook");
  const step = fb.nextPersonStep({ name: "Ann", status: "to_message" });
  assert.match(step.why, /Only if they asked/);
  assert.match(fb.nextGroupStep({ name: "G", status: "joined", promo: "none" }).why, /no links/);
});

test("playbook v20: a Referral partners play is added once, at the end", async () => {
  const v20 = require("../utils/hq/playbookReferralsV20");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x });
  const run = async (plays) => {
    const inserts = [];
    const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
    HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 19 } } : null);
    HqSync.updateOne = async () => ({});
    HqPlaybookPlay.find = () => q(plays);
    HqPlaybookPlay.updateOne = async (f, u) => u.$setOnInsert && inserts.push({ f, doc: u.$setOnInsert });
    try {
      await require("../controllers/hqPlaybookController").ensureSeeded();
    } finally {
      [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = orig;
    }
    return inserts;
  };
  const added = (await run([{ _id: "a", seedKey: "calls-front-desk", order: 3 }, { _id: "b", seedKey: null, order: 7 }])).filter((x) => x.f.seedKey === "referral-partners");
  assert.equal(added.length, 1);
  assert.equal(added[0].f.seedKey, "referral-partners");
  assert.equal(added[0].doc.order, 8, "after the last play");
  assert.equal(added[0].doc.scripts.length, v20.SCRIPTS.length);
  assert.match(added[0].doc.scripts.map((s) => s.body).join(" "), /\$250/);
  assert.equal((await run([{ _id: "r", seedKey: "referral-partners", order: 2 }])).filter((x) => x.f.seedKey === "referral-partners").length, 0, "not added twice");
});

test("playbook v21: referral partners for anyone, one generic first email; your scripts stay", async () => {
  const v20 = require("../utils/hq/playbookReferralsV20");
  const v21 = require("../utils/hq/playbookReferralsV21");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x });
  const mine = { label: "My Silver Comet ask", body: "Written by me." };
  let set = null;
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
  HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 20 } } : null);
  HqSync.updateOne = async () => ({});
  HqPlaybookPlay.find = () => q([{ _id: "r", seedKey: "referral-partners", ...v20.PLAY, scripts: [...v20.SCRIPTS, mine] }]);
  HqPlaybookPlay.updateOne = async (f, u) => u.$set && (set ??= u.$set); // v21's own update; v22 runs after it
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = orig;
  }
  assert.equal(set.title, "Referral partners");
  assert.deepEqual(set.steps, v21.STEPS);
  assert.equal(set.scripts.length, v21.SCRIPTS.length + 1);
  assert.deepEqual(set.scripts.at(-1), mine, "your own script stays, after ours");
  assert.equal(set.scripts.filter((s) => /^First email · Any partner/.test(s.label)).length, 1);
  assert.ok(!set.scripts.some((s) => s.label === "First email · Short version"), "the nurse-only versions are gone");
});

test("playbook v22: the flat deal says monthly or yearly; a percentage deal is added once", async () => {
  const v21 = require("../utils/hq/playbookReferralsV21");
  const v22 = require("../utils/hq/playbookReferralsV22");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x });
  const run = async (scripts) => {
    let set = null;
    const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
    HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 21 } } : null);
    HqSync.updateOne = async () => ({});
    HqPlaybookPlay.find = () => q([{ _id: "r", seedKey: "referral-partners", scripts }]);
    // Only this play's changes (v35 also turns the Facebook page back on).
    HqPlaybookPlay.updateOne = async (f, u) => u.$set && f._id === "r" && (set = u.$set);
    try {
      await require("../controllers/hqPlaybookController").ensureSeeded();
    } finally {
      [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = orig;
    }
    return set.scripts;
  };
  const out = await run(v21.SCRIPTS);
  const labels = out.map((s) => s.label);
  assert.equal(labels.filter((l) => l.startsWith("The deal")).length, 2);
  assert.equal(labels.indexOf(v22.PERCENT.label), labels.indexOf(v22.FLAT.label) + 1, "percentage right after flat");
  assert.match(out.find((s) => s.label === v22.FLAT.label).body, /monthly or yearly/);
  const edited = v21.SCRIPTS.map((s) => (s.label.startsWith("The deal") ? { ...s, body: "My own deal terms." } : s));
  const kept = await run(edited);
  assert.ok(kept.some((s) => s.body === "My own deal terms."), "an edited deal stays");
  assert.ok(kept.some((s) => s.label === v22.PERCENT.label));
});

test("playbook v23: polls become tips, only where untouched", async () => {
  const v23 = require("../utils/hq/playbookNoPollsV23");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const HqContentItem = require("../models/hqContentItemModel");
  const old = (p) => `When: ${p.when}\n\n${p.body}${p.visual ? `\n\nVisual: ${p.visual}` : ""}`;
  const sets = {};
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne, HqContentItem.find, HqContentItem.updateOne];
  const q = (v) => ({ select: () => ({ lean: async () => v }), lean: async () => v });
  HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 22 } } : null);
  HqSync.updateOne = async () => ({});
  HqContentItem.find = () =>
    q([
      { _id: "p3", seedKey: "li-plan-3", title: `Post 3: ${v23.OLD.linkedin[3].title}`, notes: old(v23.OLD.linkedin[3]), status: "ready" },
      { _id: "p9", seedKey: "li-plan-9", title: `Post 9: ${v23.OLD.linkedin[9].title}`, notes: "My own version", status: "ready" },
      { _id: "p14", seedKey: "li-plan-14", title: `Post 14: ${v23.OLD.linkedin[14].title}`, notes: old(v23.OLD.linkedin[14]), status: "published" },
      { _id: "fb", seedKey: "fb-poll-longest", title: v23.OLD.facebookTitles["fb-poll-longest"], notes: v23.OLD.facebook["fb-poll-longest"], status: "idea" },
      { _id: "fbp", seedKey: "fbp-question", title: v23.OLD.facebookTitles["fbp-question"], notes: v23.OLD.facebookNotes["fbp-question"], status: "idea" },
    ]);
  HqContentItem.updateOne = async (f, u) => (sets[f._id] = u.$set);
  HqPlaybookPlay.find = () =>
    q([
      { _id: "li", seedKey: "linkedin-posts", scripts: [{ label: "Post formula", body: v23.OLD.postFormula }, v23.OLD.pollFormula, { label: "Mine", body: "x" }] },
      { _id: "page", seedKey: "facebook-page", steps: ["Set it up once.", v23.PAGE_STEP.from] },
    ]);
  // Later versions update the same play again (v34: audience, pausing Facebook): keep every change.
  HqPlaybookPlay.updateOne = async (f, u) => (sets[f._id] = { ...(sets[f._id] || {}), ...(u.$set || {}) });
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne, HqContentItem.find, HqContentItem.updateOne] = orig;
  }
  assert.equal(sets.p3.title, "Post 3: Three checks before you publish");
  assert.doesNotMatch(sets.p3.notes, /poll/i);
  assert.match(sets.p3.notes, /^When: Week 1/);
  assert.equal(sets.p9, undefined, "your own draft stays");
  assert.equal(sets.p14, undefined, "a published post stays");
  assert.equal(sets.fb.title, v23.FACEBOOK["fb-poll-longest"].title);
  assert.equal(sets.fbp.notes, v23.FACEBOOK["fbp-question"].notes);
  assert.deepEqual(sets.li.scripts.map((x) => x.label), ["Post formula", "Tip formula", "Mine"]);
  assert.doesNotMatch(sets.li.scripts[0].body, /question people can answer/);
  assert.deepEqual(sets.page.steps, ["Set it up once.", v23.PAGE_STEP.to]);
  const seedText = JSON.stringify(require("../utils/hq/linkedinPosts.json")) + JSON.stringify(require("../utils/hq/playbookDraftsV10")).replaceAll("fb-poll-longest", "");
  assert.doesNotMatch(seedText, /\bpoll\b/i, "new setups get no polls either");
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

test("playbook v24: champions first; your scripts and edits stay", async () => {
  const v24 = require("../utils/hq/playbookChampionsV24");
  const v13 = require("../utils/hq/playbookScriptsV13");
  const seed = require("../utils/hq/playbookSeed");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x });
  const mine = { label: "My own opener", body: "Hey, it's me." };
  const plays = [
    { _id: "fd", seedKey: "calls-front-desk", order: 0, title: "Front desk to scheduler, free setup", who: "The scheduler or staffing coordinator.", steps: seed.PLAYS[0].steps, scripts: [...v13.SCRIPTS["calls-front-desk"], mine] },
    { _id: "ld", seedKey: "calls-leadership", order: 1, title: "My renamed call", who: "", steps: ["my step"], scripts: [] },
    { _id: "hp", seedKey: "email-hprd", order: 2, active: true },
  ];
  const meta = {
    overview: "WiserShifts sells two ways at once.",
    buyers: [
      { key: "scheduler", name: "Schedulers", who: "My own words about schedulers.", promise: "keep" },
      { key: "director", name: "DONs, EDs and administrators", how: "Cold email from your own inbox, the follow-up call, LinkedIn posts, the leaders' Klaviyo email." },
      { key: "operator", name: "Regional operators and owners" },
    ],
  };
  const sets = [];
  const inserts = [];
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
  HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 23 } } : { data: meta });
  HqSync.updateOne = async (f, u) => f.key === "playbook" && u.$set && sets.push(u.$set);
  HqPlaybookPlay.find = (f) => q(f?.seedKey?.$in ? plays.filter((p) => f.seedKey.$in.includes(p.seedKey)) : plays);
  HqPlaybookPlay.updateOne = async (f, u) => (u.$setOnInsert ? inserts.push(u.$setOnInsert) : sets.push({ id: f._id, ...u.$set }));
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = orig;
  }
  const fd = sets.find((s) => s.id === "fd");
  assert.equal(fd.title, v24.PLAY_TEXT["calls-front-desk"].title.to);
  assert.deepEqual(fd.scripts.map((s) => s.label), [...v24.FRONT_DESK.map((s) => s.label), "My own opener"], "ours replaced, yours kept after");
  assert.deepEqual(fd.steps, v24.FRONT_DESK_STEPS);
  // v25 runs next (on what v24 saved, in a real database).
  const ld = sets.find((s) => s.id === "ld");
  assert.equal(ld.title, undefined, "your title stays");
  assert.equal(ld.steps, undefined, "your steps stay");
  assert.equal(ld.who, v24.PLAY_TEXT["calls-leadership"].who.to);
  assert.equal(ld.scripts.length, v24.EXECUTIVE.length);
  assert.equal(inserts.filter((p) => p.seedKey === v24.REFERRAL_KEY).length, 1);
  assert.equal(sets.find((s) => s.id === "hp")?.active, false, "cold email to executive directors is paused");
  const m = sets.find((s) => s["data.buyers"]);
  const [sch, dir, op] = m["data.buyers"];
  assert.equal(sch.name, v24.BUYERS.scheduler.name);
  assert.equal(sch.who, "My own words about schedulers.", "your words stay");
  assert.equal(sch.promise, "keep");
  assert.equal(dir.how, v24.BUYERS.director.how);
  assert.deepEqual(op, meta.buyers[2]);
  assert.match(m["data.overview"], /^Champions first/);
  assert.match(m["data.overview"], /WiserShifts sells two ways at once\.$/);
});

test("playbook v25: front desk first; renamed only where untouched, cold ED email paused", async () => {
  const v24 = require("../utils/hq/playbookChampionsV24");
  const v25 = require("../utils/hq/playbookFrontDeskV25");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x });
  const plays = [
    { _id: "fd", seedKey: "calls-front-desk", title: v24.PLAY_TEXT["calls-front-desk"].title.to, steps: v24.FRONT_DESK_STEPS },
    { _id: "ld", seedKey: "calls-leadership", title: "My own name", when: v24.PLAY_TEXT["calls-leadership"].when.to, steps: ["mine"] },
    { _id: "hp", seedKey: "email-hprd", active: true },
    { _id: "op", seedKey: "email-operator", active: true },
  ];
  const sets = new Map();
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
  HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 24 } } : null);
  HqSync.updateOne = async () => ({});
  HqPlaybookPlay.find = () => q(plays);
  HqPlaybookPlay.updateOne = async (f, u) => u.$set && !sets.has(f._id) && sets.set(f._id, u.$set); // v25's change (v26 runs after it)
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = orig;
  }
  assert.match(sets.get("fd").title, /^Call the front desk: reach a department head/);
  assert.deepEqual(sets.get("fd").steps, v25.FRONT_DESK_STEPS);
  assert.equal(sets.get("ld").title, undefined, "your name stays");
  assert.equal(sets.get("ld").steps, undefined, "your steps stay");
  assert.match(sets.get("ld").when, /^Only after a department head/);
  assert.equal(sets.get("hp").active, false);
  assert.notEqual(sets.get("op")?.active, false, "operator emails keep running");
});

test("playbook v26: one calls list; the executive director campaign turns off; no new operator emails", async () => {
  const v16 = require("../utils/hq/playbookNamesV16");
  const v26 = require("../utils/hq/playbookOneListV26");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x });
  const mine = { label: "My opener", body: "Hi" };
  const plays = [
    { _id: "fd", seedKey: "calls-front-desk", title: v16.CAMPAIGNS["calls-front-desk"].title, steps: v16.CAMPAIGNS["calls-front-desk"].steps, scripts: [mine] },
    { _id: "ld", seedKey: "calls-leadership", active: true },
    { _id: "op", seedKey: "email-operator", active: true },
    { _id: "mine", seedKey: null, title: "Calls: my own list", active: true },
  ];
  const sets = new Map();
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
  HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 25 } } : null);
  HqSync.updateOne = async () => ({});
  HqPlaybookPlay.find = () => q(plays);
  HqPlaybookPlay.updateOne = async (f, u) => u.$set && sets.set(f._id, { ...u.$set, ...(sets.get(f._id) || {}) }); // v26's change wins (later versions run on what it saved, in a real database)
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = orig;
  }
  const fd = sets.get("fd");
  assert.equal(fd.title, "Calls (reach a department head)", "the v16 name is ours too, so it changes (v31 renames it again after)");
  assert.deepEqual(fd.steps, v26.STEPS);
  assert.equal(fd.scripts[0].label, "My opener", "yours stay first");
  assert.ok(fd.scripts.some((x) => /^Executive director · 1\. Their department head sent you/.test(x.label)));
  assert.equal(sets.get("ld").active, false);
  assert.equal(sets.get("op").startNew, false);
  assert.equal(sets.get("op").active, false, "v29 then turns it off altogether");
  assert.equal(sets.has("mine"), false);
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

test("Cavalier cleanup: one group, Silver Comet one facility in it, people at the right level", () => {
  const { planCavalier } = require("../utils/hq/cleanupCavalierV27");
  const plan = planCavalier({
    facilities: [
      { _id: "sg", name: "Silver Comet", group: "Silver Comet", accountType: "group" },
      { _id: "s1", name: "Silver Comet", group: "Silver Comet", tenantId: "t1", city: "" },
      { _id: "s2", name: "Silver Comet Assisted Living", group: "Cavalier Senior Living", city: "Atlanta", frontDeskPhone: "404-555-0100" },
      { _id: "cg", name: "Cavalier Senior Living", group: "Cavalier Senior Living", accountType: "group" },
      { _id: "ce", name: "Cavalier Senior Living", group: "Cavalier Senior Living" },
      { _id: "cp", name: "Cavalier Senior Living · Facility 2", group: "Cavalier Senior Living", placeholder: true },
    ],
    contacts: [
      { _id: "e", name: "Ellen Fry", facilityId: "ce" },
      { _id: "m", name: "Melanie Hendricks", facilityId: "s2" },
      { _id: "a", name: "Amanda Cole", facilityId: "sg" },
      { _id: "x", name: "Amanda Elsewhere", facilityId: "zz", group: "Other Group" },
    ],
  });
  assert.equal(plan.keepGroupId, "cg");
  assert.equal(plan.silverId, "s1", "the one with the workspace is kept");
  assert.deepEqual(plan.remove.sort(), ["ce", "s2", "sg"], "placeholders stay");
  assert.deepEqual(plan.update.find((u) => u.id === "s1").set, { city: "Atlanta", frontDeskPhone: "404-555-0100", group: "Cavalier Senior Living", placeholder: false, accountType: "building" });
  assert.deepEqual(plan.moveContacts.map((m) => `${m.id}:${m.to}`), ["e:group", "m:silver", "a:silver"], "an Amanda elsewhere isn't touched");

  // Nothing but a Silver Comet group record: it becomes the facility, and the Cavalier group is made.
  const p2 = planCavalier({ facilities: [{ _id: "sg", name: "Silver Comet", group: "Silver Comet", accountType: "group", tenantId: "t1" }], contacts: [] });
  assert.ok(p2.createGroup && p2.createGroup.name === "Cavalier Senior Living");
  assert.equal(p2.silverId, "sg");
  assert.deepEqual(p2.remove, []);
  assert.equal(p2.update.find((u) => u.id === "sg").set.accountType, "building");
});

test("playbook v30: the group scripts (step 4) join the calls campaign once", async () => {
  const { GROUP_SCRIPTS } = require("../utils/hq/playbookGroupScriptsV30");
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x });
  const mine = { label: "Mine", body: "Hi" };
  const sets = new Map();
  const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
  HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 29 } } : null);
  HqSync.updateOne = async () => ({});
  HqPlaybookPlay.find = () => q([{ _id: "fd", seedKey: "calls-front-desk", scripts: [mine, GROUP_SCRIPTS[0]] }]);
  HqPlaybookPlay.updateOne = async (f, u) => u.$set && sets.set(f._id, { ...(sets.get(f._id) || {}), ...u.$set });
  try {
    await require("../controllers/hqPlaybookController").ensureSeeded();
  } finally {
    [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = orig;
  }
  // Run from the start, the last version (v33) leaves the direct scripts, then yours.
  const { PLAYS } = require("../utils/hq/playbookDirectV33");
  assert.deepEqual(sets.get("fd").scripts.map((x) => x.label), [...PLAYS["calls-front-desk"].map((x) => x.label), "Mine"], "every seeded script once, yours kept");
});

test("playbook v31: the calls campaign is named for its three steps, unless you renamed it", async () => {
  const HqSync = require("../models/hqSyncModel");
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const q = (x) => ({ select: () => ({ lean: async () => x }), lean: async () => x });
  const run = async (title) => {
    const sets = new Map();
    const orig = [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
    HqSync.findOne = (x) => q(x.key === "playbook-seed" ? { data: { version: 30 } } : null);
    HqSync.updateOne = async () => ({});
    HqPlaybookPlay.find = () => q([{ _id: "fd", seedKey: "calls-front-desk", title }, { _id: "rc", seedKey: "email-recaps", title: "Email: the recap after a call" }]);
    HqPlaybookPlay.updateOne = async (f, u) => u.$set && sets.set(f._id, { ...(sets.get(f._id) || {}), ...u.$set });
    try {
      await require("../controllers/hqPlaybookController").ensureSeeded();
    } finally {
      [HqSync.findOne, HqSync.updateOne, HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = orig;
    }
    assert.equal(sets.get("rc")?.title, "Email: recap after each call → reminder before the setup");
    return sets.get("fd")?.title;
  };
  assert.equal(await run("Calls (reach a department head)"), "Calls: front desk → department head → executive director");
  assert.equal(await run("My calls"), undefined);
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

test("playbook v33: direct scripts replace every seeded one (edited too); yours stay", async () => {
  const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
  const v33 = require("../utils/hq/playbookDirectV33");
  const v24 = require("../utils/hq/playbookChampionsV24");
  const v26 = require("../utils/hq/playbookOneListV26");
  const keep = [HqPlaybookPlay.find, HqPlaybookPlay.updateOne];
  const sets = new Map();
  HqPlaybookPlay.find = () => ({ select: () => ({ lean: async () => [
    { _id: "fd", seedKey: "calls-front-desk", steps: v26.STEPS, scripts: [{ ...v24.PLAY_TEXT["calls-front-desk"].scripts[0], body: "edited" }, { label: "My own opener", body: "mine" }] },
    { _id: "rc", seedKey: "email-recaps", steps: ["mine"], scripts: [] },
  ] }) });
  HqPlaybookPlay.updateOne = async (f, u) => sets.set(f._id, u.$set);
  try {
    await require("../controllers/hqPlaybookController")._migrateV33();
  } finally {
    [HqPlaybookPlay.find, HqPlaybookPlay.updateOne] = keep;
  }
  const fd = sets.get("fd").scripts.map((x) => x.label);
  assert.deepEqual(fd, [...v33.PLAYS["calls-front-desk"].map((x) => x.label), "My own opener"], "the edited seeded opener is replaced; yours stays last");
  assert.deepEqual(sets.get("fd").steps, v33.CALL_STEPS);
  assert.equal(sets.get("rc").steps, undefined, "edited steps stay");
  assert.ok(fd.some((l) => /^\d+\. Department head: open/.test(l)) && fd.some((l) => /^Executive director · .*department head sent you/i.test(l)) && fd.some((l) => /^Group · .*already uses it/.test(l)), "labels This week picks by");
  assert.match(v33.CALLS[0].body, /transfer me to the person in charge of building the weekly schedules for your nurses and aides/);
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
