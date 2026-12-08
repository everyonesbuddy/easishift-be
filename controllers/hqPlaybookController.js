/**
 * HQ playbook: the plays (by channel and buyer), the week plan, and the
 * scoreboard (this week vs target, counted from what's logged in HQ).
 */
const mongoose = require("mongoose");
const HqPlaybookPlay = require("../models/hqPlaybookPlayModel");
const HqContact = require("../models/hqContactModel");
const HqContentItem = require("../models/hqContentItemModel");
const HqActivity = require("../models/hqActivityModel");
const HqLead = require("../models/hqLeadModel");
const HqSync = require("../models/hqSyncModel");
const Tenant = require("../models/tenantModel");
const seed = require("../utils/hq/playbookSeed");
const blog = require("../utils/hq/blog");
const { lastWeeks } = require("../utils/hq/weeks");

const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));
const FIELDS = ["order", "title", "channel", "audience", "who", "goal", "when", "steps", "scripts", "volume", "weeklyTarget", "targetUnit", "countsFrom", "measure", "active", "followUps"];
const pick = (b) => {
  const out = Object.fromEntries(FIELDS.filter((f) => b?.[f] !== undefined).map((f) => [f, b[f]]));
  // Follow-up days: whole days after the first email, in order ("4, 9" or [4, 9]).
  if (out.followUps !== undefined) {
    const list = Array.isArray(out.followUps) ? out.followUps : String(out.followUps || "").split(/[^\d]+/);
    out.followUps = [...new Set(list.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n <= 60))].sort((x, y) => x - y).slice(0, 5);
  }
  return out;
};

const SEED_VERSION = 35;
// What we say to each buyer (on each buyer in the playbook).
const MESSAGE_FIELDS = ["promise", "pains", "proof", "angles", "cta", "avoid"];

/**
 * Load the starting playbook and content once, in versions: version 1 is the
 * plays and first ideas; version 2 adds the written playbook (buyers,
 * channels), the LinkedIn post plan and more video and Facebook ideas.
 * Each version runs once, so anything you delete stays deleted.
 */
let seeding = null;
async function ensureSeeded() {
  // One update at a time in this server: two requests at once used to both add the same scripts.
  if (!seeding) seeding = runSeed().finally(() => (seeding = null));
  return seeding;
}

async function runSeed() {
  const state = await HqSync.findOne({ key: "playbook-seed" }).lean();
  let version = state?.data?.version || 0;
  if (version >= SEED_VERSION) return;
  // …and one server at a time: whoever claims the update runs it; the others carry on with what's there.
  if (state) {
    const now = new Date();
    const claim = await HqSync.updateOne(
      { key: "playbook-seed", "data.version": state.data?.version ?? 0, $or: [{ "data.lockUntil": null }, { "data.lockUntil": { $lt: now } }] },
      { $set: { "data.lockUntil": new Date(now.getTime() + 2 * 60 * 1000) } },
    );
    if (claim && claim.matchedCount === 0) return;
  }
  if (version < 1) {
    await seedV1();
    version = 1;
  }
  if (version < 2) {
    const plays = new Map((await HqPlaybookPlay.find({ seedKey: { $ne: null } }).select("seedKey").lean()).map((p) => [p.seedKey, p._id]));
    for (const c of seed.CONTENT_V2) {
      const { play, ...item } = c;
      await HqContentItem.updateOne({ seedKey: c.seedKey }, { $setOnInsert: { ...item, playId: plays.get(play) || null } }, { upsert: true });
    }
    const meta = await HqSync.findOne({ key: "playbook" }).lean();
    const add = {};
    for (const k of ["overview", "connect", "buyers", "channels"]) if (!meta?.data?.[k]) add[`data.${k}`] = seed.META_V2[k];
    if (Object.keys(add).length) await HqSync.updateOne({ key: "playbook" }, { $set: add }, { upsert: true });
    // The plan is three LinkedIn posts a week.
    await HqPlaybookPlay.updateOne({ seedKey: "linkedin-posts", weeklyTarget: 2 }, { $set: { weeklyTarget: 3, volume: "3 posts a week: Tuesday 11:30 a.m., Wednesday 4 p.m., Thursday 1:30 p.m. ET." } });
  }
  if (version < 3) {
    // Klaviyo is content; emails from your own inbox are cold outreach. Only text nobody has edited is changed.
    const meta = await HqSync.findOne({ key: "playbook" }).lean();
    if (meta?.data?.channels) {
      const channels = meta.data.channels.map((c) =>
        seed.V3_CHANNELS[c.key] && (c.why === seed.V2_CHANNEL_TEXT[c.key] || !c.why) ? { ...c, name: seed.V3_CHANNELS[c.key].name, why: seed.V3_CHANNELS[c.key].why } : c,
      );
      await HqSync.updateOne({ key: "playbook" }, { $set: { "data.channels": channels } });
    }
    await HqPlaybookPlay.updateOne({ seedKey: "calculator-followup", channel: "email" }, { $set: { channel: "newsletter" } });
    await HqPlaybookPlay.updateOne({ seedKey: "email-hprd", title: "\"Your hours per resident day\" email" }, { $set: { title: "\"Your hours per resident day\" cold email" } });
    await HqPlaybookPlay.updateOne({ seedKey: "email-operator", title: "One-building pilot email" }, { $set: { title: "One-building pilot cold email" } });
  }
  if (version < 4) await migrateV4();
  if (version < 5) {
    // Only the one sentence changes; the rest of the text stays as edited.
    const meta = await HqSync.findOne({ key: "playbook" }).lean();
    const o = meta?.data?.overview;
    if (o && o.includes(seed.V5_OVERVIEW.from)) await HqSync.updateOne({ key: "playbook" }, { $set: { "data.overview": o.replace(seed.V5_OVERVIEW.from, seed.V5_OVERVIEW.to) } });
  }
  if (version < 6) await migrateV6();
  if (version < 7) await migrateV7();
  if (version < 8) await migrateV8();
  if (version < 9) await migrateV9();
  if (version < 10) await migrateV10();
  if (version < 11) await migrateV11();
  if (version < 12) await migrateV12();
  if (version < 13) await migrateV13();
  if (version < 14) await migrateV14();
  if (version < 15) await migrateV15();
  if (version < 16) await migrateV16();
  if (version < 17) await migrateV17();
  if (version < 18) await migrateV18();
  if (version < 19) await migrateV19();
  if (version < 20) await migrateV20();
  if (version < 21) await migrateV21();
  if (version < 22) await migrateV22();
  if (version < 23) await migrateV23();
  if (version < 24) await migrateV24();
  if (version < 25) await migrateV25();
  if (version < 26) await migrateV26();
  if (version < 27) await migrateV27();
  if (version < 28) await migrateV28();
  if (version < 29) await migrateV29();
  if (version < 30) await migrateV30();
  if (version < 31) await migrateV31();
  if (version < 32) await migrateV32();
  if (version < 33) await migrateV33();
  if (version < 34) await migrateV34();
  if (version < 35) await migrateV35();
  await HqSync.updateOne({ key: "playbook-seed" }, { $set: { data: { version: SEED_VERSION } } }, { upsert: true });
}

/** Every script text we've ever seeded, so we can tell ours (never edited) from yours. */
function seededScriptKeys() {
  const keys = new Set();
  const labels = new Set(); // every label we ever seeded, to replace a seeded script even after it was edited
  const key = (x) => JSON.stringify([(x.label || "").trim(), (x.subject || "").trim(), (x.body || "").trim()]);
  const walk = (v, depth = 0) => {
    if (!v || typeof v !== "object" || depth > 6) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    if (typeof v.label === "string" && typeof v.body === "string") {
      keys.add(key(v));
      labels.add(v.label.trim());
    }
    for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(seed);
  walk(require("../utils/hq/playbookDraftsV10").SCRIPTS);
  walk(require("../utils/hq/playbookCallsV11").CALL_SCRIPTS);
  walk(require("../utils/hq/playbookScriptsV13").SCRIPTS);
  walk(require("../utils/hq/playbookScriptsV14").LEADERSHIP);
  walk(require("../utils/hq/playbookFacebookV19").SCRIPTS);
  walk(require("../utils/hq/playbookReferralsV20").SCRIPTS);
  walk(require("../utils/hq/playbookReferralsV21").SCRIPTS);
  walk(require("../utils/hq/playbookReferralsV22"));
  walk(require("../utils/hq/playbookNoPollsV23").OLD);
  walk(require("../utils/hq/playbookOneListV26").EXECUTIVE_SCRIPTS);
  walk(require("../utils/hq/playbookRecapsV28").PLAY.scripts);
  walk(require("../utils/hq/playbookGroupScriptsV30").GROUP_SCRIPTS);
  walk(require("../utils/hq/playbookSisterScriptsV32").SISTER_SCRIPTS);
  walk(require("../utils/hq/playbookChampionsV24").PLAY_TEXT);
  walk(require("../utils/hq/playbookChampionsV24").REFERRAL_PLAY);
  walk(require("../utils/hq/playbookDirectV33").PLAYS);
  return { keys, key, labels };
}

/**
 * Version 27: Cavalier Senior Living cleanup (see utils/hq/cleanupCavalierV27).
 * Silver Comet becomes one facility under the Cavalier group; duplicates
 * merge (their people and history move to the record kept); Ellen Fry sits
 * at the group level; Melanie Hendricks and Amanda at Silver Comet. What it
 * did is saved under the "cleanup-cavalier" sync record.
 */
async function migrateV27() {
  try {
    const HqFacility = require("../models/hqFacilityModel");
    const { planCavalier } = require("../utils/hq/cleanupCavalierV27");
    const near = { $or: [{ name: /cavalier|silver\s*comet/i }, { group: /cavalier|silver\s*comet/i }] };
    const facilities = await HqFacility.find(near).lean();
    const ids = facilities.map((f) => f._id);
    const contacts = await HqContact.find({ $or: [{ facilityId: { $in: ids } }, { name: /ellen\s+fry|melanie\s+hendricks|^amanda/i }, { group: /cavalier|silver\s*comet/i }] }).select("name facilityId facilityName group").lean();
    if (!facilities.length) return; // nothing by those names: nothing to clean up
    const plan = planCavalier({ facilities, contacts });
    let groupId = plan.keepGroupId;
    if (plan.createGroup) groupId = String((await HqFacility.create(plan.createGroup))._id);
    const target = { group: groupId, silver: plan.silverId };
    const nameOf = { group: plan.groupName, silver: (facilities.find((f) => String(f._id) === plan.silverId) || {}).name || "Silver Comet" };
    for (const u of plan.update) await HqFacility.updateOne({ _id: u.id }, { $set: u.set });
    for (const m of plan.merge) {
      const to = target[m.to];
      if (!to) continue;
      await HqContact.updateMany({ facilityId: m.from }, { $set: { facilityId: to, facilityName: nameOf[m.to], group: plan.groupName } });
      await HqActivity.updateMany({ facilityId: m.from }, { $set: { facilityId: to } });
    }
    for (const c of plan.moveContacts) {
      const to = target[c.to];
      if (to) await HqContact.updateOne({ _id: c.id }, { $set: { facilityId: to, facilityName: nameOf[c.to], group: plan.groupName } });
    }
    const keep = new Set([groupId, plan.silverId].filter(Boolean).map(String));
    const remove = plan.remove.filter((x) => !keep.has(String(x)));
    if (remove.length) await HqFacility.deleteMany({ _id: { $in: remove }, tenantId: null });
    await HqSync.updateOne({ key: "cleanup-cavalier" }, { $set: { data: { at: new Date(), log: plan.log } } }, { upsert: true });
    console.log("[hq] Cavalier cleanup:", plan.log.join(" | "));
  } catch (err) {
    console.error("[hq] Cavalier cleanup failed:", err.message);
  }
}

/**
 * Version 31: the calls campaign is named for the three steps it carries,
 * and the recap campaign for what it sends. Only names we gave them change.
 */
async function migrateV31() {
  const v26 = require("../utils/hq/playbookOneListV26");
  const names = [...v26.FROM.title, v26.TITLE];
  const plays = await HqPlaybookPlay.find({}).select("seedKey title").lean();
  const recap = require("../utils/hq/playbookRecapsV28").PLAY.title;
  for (const p of plays || []) {
    if (p.seedKey === "calls-front-desk" && names.includes(p.title)) await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: { title: CALLS_TITLE } });
    if (p.seedKey === "email-recaps" && p.title === recap) await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: { title: RECAP_TITLE } });
  }
}
const CALLS_TITLE = "Calls: front desk → department head → executive director";
const RECAP_TITLE = "Email: recap after each call → reminder before the setup";

/**
 * Version 33: direct scripts (who you are, why you're calling, one question;
 * a 30-day free trial). On the calls campaign, the recap emails and the
 * referral ask, every script we seeded is replaced, even one you edited;
 * scripts you added yourself stay, after the new ones. The calls steps
 * change if you never edited them.
 */
async function migrateV33() {
  const v33 = require("../utils/hq/playbookDirectV33");
  const v26 = require("../utils/hq/playbookOneListV26");
  const { keys, key, labels } = seededScriptKeys();
  const plays = await HqPlaybookPlay.find({ seedKey: { $in: Object.keys(v33.PLAYS) } }).select("seedKey steps scripts").lean();
  for (const p of plays || []) {
    const fresh = v33.PLAYS[p.seedKey];
    if (!fresh) continue;
    const yours = (p.scripts || []).filter((x) => !keys.has(key(x)) && !labels.has(String(x.label || "").trim()));
    const set = { scripts: [...fresh, ...yours] };
    if (p.seedKey === "calls-front-desk" && JSON.stringify(p.steps) === JSON.stringify(v26.STEPS)) set.steps = v33.CALL_STEPS;
    await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: set });
  }
}

/**
 * Version 35: the Facebook page keeps posting, aimed at leadership (version
 * 34 paused it with Facebook groups). Only turns it back on if version 34 was
 * what turned it off, i.e. it's still off; groups stay off.
 */
async function migrateV35() {
  await HqPlaybookPlay.updateOne(
    { seedKey: "facebook-page" },
    { $set: { active: true, audience: ["operator", "director"] } },
  );
}

/**
 * Version 34: groups first. A calls campaign for group leaders (COO, VP of
 * operations, regional, owner) leads the week; the building calls campaign
 * goes to 24 a week; cold email to group leaders is back with group copy;
 * Facebook stops; LinkedIn and the newsletter speak to leadership. The
 * overview and the group-leader buyer are rewritten for the new direction.
 */
async function migrateV34() {
  const v34 = require("../utils/hq/playbookGroupsFirstV34");
  const plays = await HqPlaybookPlay.find({}).select("seedKey active startNew audience who").lean();
  const bySeed = new Map(plays.filter((p) => p.seedKey).map((p) => [p.seedKey, p]));
  if (!bySeed.has(v34.GROUP_PLAY.seedKey)) {
    await HqPlaybookPlay.updateOne({ seedKey: v34.GROUP_PLAY.seedKey }, { $setOnInsert: v34.GROUP_PLAY }, { upsert: true });
  }
  for (const p of plays) {
    const set = {};
    if (p.seedKey === "calls-front-desk") Object.assign(set, v34.BUILDING_CALLS);
    if (p.seedKey === "email-operator") {
      Object.assign(set, {
        active: true,
        startNew: true,
        title: "Group leaders cold email",
        who: v34.GROUP_PLAY.who,
        goal: "A 30-minute demo of the group overview.",
        scripts: v34.OPERATOR_EMAILS,
        followUps: [4, 10],
        weeklyTarget: 10,
        volume: "10 new group leaders a week.",
      });
    }
    if (v34.PAUSE.includes(p.seedKey) && p.active !== false) set.active = false;
    if (p.seedKey === "linkedin-posts") set.audience = ["operator", "director"];
    if (p.seedKey === "newsletter") set.audience = ["operator", "director"];
    if (Object.keys(set).length) await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: set });
  }
  const meta = await HqSync.findOne({ key: "playbook" }).lean();
  const d = meta?.data;
  if (!d) return;
  const set = { "data.overview": v34.OVERVIEW };
  if (Array.isArray(d.buyers)) {
    set["data.buyers"] = d.buyers.map((b) => (b.key === "operator" ? { ...b, ...v34.OPERATOR_BUYER } : b));
  }
  await HqSync.updateOne({ key: "playbook" }, { $set: set });
}

/**
 * Version 32: scripts for calling the next facility in a group we're in,
 * on the calls campaign after what's there. Added once; yours stay.
 */
async function migrateV32() {
  const { SISTER_SCRIPTS } = require("../utils/hq/playbookSisterScriptsV32");
  const { key } = seededScriptKeys();
  const plays = await HqPlaybookPlay.find({}).select("seedKey scripts").lean();
  for (const p of plays || []) {
    if (p.seedKey !== "calls-front-desk") continue;
    const have = new Set((p.scripts || []).map(key));
    const add = SISTER_SCRIPTS.filter((x) => !have.has(key(x)));
    if (add.length) await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: { scripts: [...(p.scripts || []), ...add] } });
  }
}

/**
 * Version 30: the group scripts (step 4) go on the calls campaign, after
 * what's there. Added once; yours stay.
 */
async function migrateV30() {
  const { GROUP_SCRIPTS } = require("../utils/hq/playbookGroupScriptsV30");
  const { key } = seededScriptKeys();
  const plays = await HqPlaybookPlay.find({}).select("seedKey scripts").lean();
  for (const p of plays || []) {
    if (p.seedKey !== "calls-front-desk") continue;
    const have = new Set((p.scripts || []).map(key));
    const add = GROUP_SCRIPTS.filter((x) => !have.has(key(x)));
    if (add.length) await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: { scripts: [...(p.scripts || []), ...add] } });
  }
}

/**
 * Version 29: cold email to companies with several buildings is off. Groups
 * are reached through their facilities, and the group conversation comes
 * from This week's Groups block once facilities in the group are in.
 */
async function migrateV29() {
  const plays = await HqPlaybookPlay.find({}).select("seedKey active").lean();
  for (const p of plays || []) if (p.seedKey === "email-operator" && p.active !== false) await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: { active: false } });
}

/**
 * Version 28: the recap email after a real conversation on a call, as its
 * own campaign (added once, at the end). It lists recaps owed; it never
 * reaches anyone new.
 */
async function migrateV28() {
  const v28 = require("../utils/hq/playbookRecapsV28");
  const plays = await HqPlaybookPlay.find({}).select("order seedKey").lean();
  if ((plays || []).some((p) => p.seedKey === v28.PLAY.seedKey)) return;
  const last = Math.max(-1, ...(plays || []).map((p) => (Number.isFinite(p.order) ? p.order : -1)));
  await HqPlaybookPlay.updateOne({ seedKey: v28.PLAY.seedKey }, { $setOnInsert: { ...v28.PLAY, order: last + 1 } }, { upsert: true });
}

/**
 * Version 26: one calls list. The calls campaign carries every step (front
 * desk, department head, executive director), so it takes the executive
 * director scripts and the executive director campaign turns off. Cold
 * email to companies with several buildings stops taking new people. Groups
 * of facilities are set up once (a group record, and placeholders for the
 * buildings we only have a count for). Only text you never edited changes.
 */
async function migrateV26() {
  const v26 = require("../utils/hq/playbookOneListV26");
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const { key } = seededScriptKeys();
  const plays = await HqPlaybookPlay.find({}).select("seedKey title steps scripts active startNew").lean();
  for (const p of plays || []) {
    const set = {};
    if (p.seedKey === "calls-front-desk") {
      if (v26.FROM.title.includes(p.title)) set.title = v26.TITLE;
      if (v26.FROM.steps.some((x) => same(x, p.steps))) set.steps = v26.STEPS;
      const have = new Set((p.scripts || []).map(key));
      const add = v26.EXECUTIVE_SCRIPTS.filter((x) => !have.has(key(x)));
      if (add.length) set.scripts = [...(p.scripts || []), ...add];
    }
    if (v26.TURN_OFF.includes(p.seedKey) && p.active !== false) set.active = false;
    if (v26.STOP_NEW.includes(p.seedKey) && p.startNew !== false) set.startNew = false;
    if (Object.keys(set).length) await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: set });
  }
  try {
    await require("./hqController").setupGroups();
  } catch (err) {
    console.error("[hq] setting up groups failed:", err.message); // the button on Facilities does it again
  }
}

/**
 * Version 25: front desk first. The call campaigns are named for the order
 * they run in, their steps say so, and cold email to executive directors
 * pauses. Only text you never edited changes.
 */
async function migrateV25() {
  const v25 = require("../utils/hq/playbookFrontDeskV25");
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const plays = await HqPlaybookPlay.find({}).select("seedKey title when steps active").lean();
  for (const p of plays || []) {
    const t = v25.PLAY_TEXT[p.seedKey];
    const set = {};
    if (t) for (const [f, { from, to }] of Object.entries(t)) if (from.some((x) => same(x, p[f]))) set[f] = to;
    if (v25.PAUSE.includes(p.seedKey) && p.active !== false) set.active = false;
    if (Object.keys(set).length) await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: set });
  }
}

/**
 * Version 24: champions first. The front-desk call aims at the department
 * head who builds the schedule (DON, staffing coordinator, dietary manager);
 * the leadership call becomes the executive director call, leading with the
 * department head's name, or asking to be passed to them when cold. A new
 * play asks department heads for their peers at other buildings. The buyers
 * and the overview say so. Only what you never edited changes.
 */
async function migrateV24() {
  const v24 = require("../utils/hq/playbookChampionsV24");
  const v13 = require("../utils/hq/playbookScriptsV13");
  const v14 = require("../utils/hq/playbookScriptsV14");
  const { keys, key } = seededScriptKeys();
  const plays = await HqPlaybookPlay.find({ seedKey: { $in: Object.keys(v24.PLAY_TEXT) } }).select("seedKey title who goal when steps scripts").lean();
  for (const p of plays) {
    const t = v24.PLAY_TEXT[p.seedKey];
    if (!t) continue;
    const orig = seed.PLAYS.find((x) => x.seedKey === p.seedKey) || {};
    const freshKeys = new Set(t.scripts.map(key));
    const yours = (p.scripts || []).filter((x) => !keys.has(key(x)) && !freshKeys.has(key(x)));
    const set = { scripts: [...t.scripts, ...yours] };
    for (const f of ["title", "who", "goal", "when"]) if (t[f] && (!p[f] || t[f].from.includes(p[f]))) set[f] = t[f].to;
    const oldSteps = [orig.steps, v13.STEPS[p.seedKey], p.seedKey === "calls-leadership" ? v14.STEPS : null].filter(Boolean).map((x) => JSON.stringify(x));
    if (!(p.steps || []).length || oldSteps.includes(JSON.stringify(p.steps))) set.steps = t.steps;
    await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: set });
  }

  const all = await HqPlaybookPlay.find({}).select("order seedKey").lean();
  if (!(all || []).some((p) => p.seedKey === v24.REFERRAL_KEY)) {
    const last = Math.max(-1, ...(all || []).map((p) => (Number.isFinite(p.order) ? p.order : -1)));
    await HqPlaybookPlay.updateOne({ seedKey: v24.REFERRAL_KEY }, { $setOnInsert: { ...v24.REFERRAL_PLAY, order: last + 1 } }, { upsert: true });
  }

  // Dietary managers, chefs and housekeeping heads filed as "Other" before there were roles for them.
  const { roleFromTitle, CHAMPIONS } = require("../utils/hq/roles");
  const others = await HqContact.find({ role: "other", title: { $ne: "" } }).select("title").lean();
  const byRole = new Map();
  for (const c of others || []) {
    const r = roleFromTitle(c.title);
    if (r !== "other" && CHAMPIONS.includes(r)) byRole.set(r, [...(byRole.get(r) || []), c._id]);
  }
  for (const [role, ids] of byRole) await HqContact.updateMany({ _id: { $in: ids } }, { $set: { role } });

  const meta = await HqSync.findOne({ key: "playbook" }).lean();
  const d = meta?.data;
  if (!d) return;
  const set = {};
  if (typeof d.overview === "string" && !d.overview.includes("Champions first")) set["data.overview"] = `${v24.OVERVIEW_ADD}\n\n${d.overview}`.trim();
  if (Array.isArray(d.buyers)) {
    set["data.buyers"] = d.buyers.map((b) => {
      const fresh = v24.BUYERS[b.key];
      if (!fresh) return b;
      const old = v24.OLD_BUYER[b.key] || {};
      const out = { ...b };
      for (const [f, v] of Object.entries(fresh)) if (!out[f] || (old[f] || []).includes(out[f])) out[f] = v;
      return out;
    });
  }
  if (Object.keys(set).length) await HqSync.updateOne({ key: "playbook" }, { $set: set });
}

/**
 * Version 23: no polls. LinkedIn Posts 3, 9 and 14 and the two Facebook
 * questions become how-to posts, the "Poll formula" becomes a "Tip formula",
 * and the Post formula no longer ends on a question. Only what you never
 * edited changes; anything you wrote or already posted stays.
 */
async function migrateV23() {
  const v23 = require("../utils/hq/playbookNoPollsV23");
  const { OLD } = v23;
  const oldLinkedin = (p) => `When: ${p.when}\n\n${p.body}${p.visual ? `\n\nVisual: ${p.visual}` : ""}`;
  const keys = [...Object.keys(v23.LINKEDIN).map((n) => `li-plan-${n}`), ...Object.keys(v23.FACEBOOK)];
  const items = (await HqContentItem.find({ seedKey: { $in: keys } }).select("seedKey title notes status").lean()) || [];
  for (const i of items) {
    if (i.status === "published") continue; // already out there
    const n = /^li-plan-(\d+)$/.exec(i.seedKey || "")?.[1];
    if (n && OLD.linkedin[n]) {
      const old = OLD.linkedin[n];
      const fresh = v23.LINKEDIN[n];
      if (i.title === `Post ${n}: ${old.title}` && (!i.notes || i.notes === oldLinkedin(old))) {
        await HqContentItem.updateOne({ _id: i._id }, { $set: { title: `Post ${n}: ${fresh.title}`, notes: oldLinkedin(fresh) } });
      }
    } else if (v23.FACEBOOK[i.seedKey]) {
      const untouchedTitle = i.title === OLD.facebookTitles[i.seedKey];
      const untouchedNotes = !i.notes || [OLD.facebook[i.seedKey], OLD.facebookNotes[i.seedKey]].includes(i.notes);
      if (untouchedTitle && untouchedNotes) await HqContentItem.updateOne({ _id: i._id }, { $set: { title: v23.FACEBOOK[i.seedKey].title, notes: v23.FACEBOOK[i.seedKey].notes } });
    }
  }

  const plays = (await HqPlaybookPlay.find({ seedKey: { $in: ["linkedin-posts", "facebook-page"] } }).select("seedKey scripts steps").lean()) || [];
  const li = plays.find((p) => p.seedKey === "linkedin-posts");
  if (li) {
    const scripts = (li.scripts || []).map((x) => {
      if (x.label === OLD.pollFormula.label && String(x.body || "").trim() === OLD.pollFormula.body) return v23.TIP_FORMULA;
      if (x.label === v23.POST_FORMULA.label && String(x.body || "").trim() === OLD.postFormula) return v23.POST_FORMULA;
      return x;
    });
    if (JSON.stringify(scripts) !== JSON.stringify(li.scripts || [])) await HqPlaybookPlay.updateOne({ _id: li._id }, { $set: { scripts } });
  }
  const page = plays.find((p) => p.seedKey === "facebook-page");
  if (page && (page.steps || []).includes(v23.PAGE_STEP.from)) {
    await HqPlaybookPlay.updateOne({ _id: page._id }, { $set: { steps: page.steps.map((x) => (x === v23.PAGE_STEP.from ? v23.PAGE_STEP.to : x)) } });
  }
}

/**
 * Version 22: the one-page deal says "monthly or yearly", and a percentage
 * version is added after it. The flat one is replaced only if you never
 * edited it; the percentage one is added once.
 */
async function migrateV22() {
  const v20 = require("../utils/hq/playbookReferralsV20");
  const v21 = require("../utils/hq/playbookReferralsV21");
  const v22 = require("../utils/hq/playbookReferralsV22");
  const p = (await HqPlaybookPlay.find({ seedKey: v20.SEED_KEY }).select("seedKey scripts").lean()).find((x) => x.seedKey === v20.SEED_KEY);
  if (!p) return;
  const oldDeals = new Set([...v20.SCRIPTS, ...v21.SCRIPTS].filter((x) => x.label.startsWith("The deal")).map((x) => x.body.trim()));
  const scripts = [...(p.scripts || [])];
  const at = scripts.findIndex((x) => oldDeals.has(String(x.body || "").trim()));
  if (at >= 0) scripts[at] = v22.FLAT;
  if (!scripts.some((x) => x.label === v22.PERCENT.label)) {
    const flatAt = scripts.findIndex((x) => x.label === v22.FLAT.label);
    scripts.splice(flatAt >= 0 ? flatAt + 1 : scripts.length, 0, v22.PERCENT);
  }
  await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: { scripts } });
}

/**
 * Version 21: referral partners for anyone owners trust (customers,
 * coaches, training schools, payroll firms, software vendors…), with one
 * generic first email. Scripts we seeded and you never edited are replaced;
 * yours stay after them. Title, who, goal and steps change only if still ours.
 */
async function migrateV21() {
  const v20 = require("../utils/hq/playbookReferralsV20");
  const v21 = require("../utils/hq/playbookReferralsV21");
  const { keys, key } = seededScriptKeys();
  const p = (await HqPlaybookPlay.find({ seedKey: v20.SEED_KEY }).select("seedKey title who goal steps scripts").lean()).find((x) => x.seedKey === v20.SEED_KEY);
  if (!p) return; // deleted plays stay deleted
  const freshKeys = new Set(v21.SCRIPTS.map(key));
  const yours = (p.scripts || []).filter((x) => !keys.has(key(x)) && !freshKeys.has(key(x)));
  const set = { scripts: [...v21.SCRIPTS, ...yours] };
  if (!p.title || p.title === v20.PLAY.title) set.title = v21.TITLE;
  if (!p.who || p.who === v20.PLAY.who) set.who = v21.WHO;
  if (!p.goal || p.goal === v20.PLAY.goal) set.goal = v21.GOAL;
  if (!(p.steps || []).length || JSON.stringify(p.steps) === JSON.stringify(v20.PLAY.steps)) set.steps = v21.STEPS;
  await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: set });
}

/**
 * Version 20: a "Referral partners" play (delegating nurses and other
 * consultants who are already inside the homes we sell to), with its
 * emails, call questions and one-page deal. Added once, at the end; if you
 * delete it, it stays deleted.
 */
async function migrateV20() {
  const v20 = require("../utils/hq/playbookReferralsV20");
  const plays = await HqPlaybookPlay.find({}).select("order seedKey").lean();
  if ((plays || []).some((p) => p.seedKey === v20.SEED_KEY)) return;
  const last = Math.max(-1, ...(plays || []).map((p) => (Number.isFinite(p.order) ? p.order : -1)));
  await HqPlaybookPlay.updateOne({ seedKey: v20.SEED_KEY }, { $setOnInsert: { ...v20.PLAY, scripts: v20.SCRIPTS, order: last + 1 } }, { upsert: true });
}

/**
 * Version 19: Facebook groups as one play that fits every group's rules
 * (give, don't pitch; never DM first; offer only with the admin's yes), at
 * 2 touches a week. Scripts we seeded and you never edited are replaced;
 * yours stay after them. Other fields change only if they're still ours.
 */
async function migrateV19() {
  const v19 = require("../utils/hq/playbookFacebookV19");
  const { keys, key } = seededScriptKeys();
  const orig = seed.PLAYS.find((p) => p.seedKey === "facebook-groups") || {};
  const p = (await HqPlaybookPlay.find({ seedKey: "facebook-groups" }).select("seedKey scripts steps goal who volume weeklyTarget").lean()).find((x) => x.seedKey === "facebook-groups");
  if (!p) return; // deleted plays stay deleted
  const freshKeys = new Set(v19.SCRIPTS.map(key));
  const yours = (p.scripts || []).filter((x) => !keys.has(key(x)) && !freshKeys.has(key(x)));
  const set = { scripts: [...v19.SCRIPTS, ...yours] };
  if (!(p.steps || []).length || JSON.stringify(p.steps) === JSON.stringify(orig.steps || [])) set.steps = v19.STEPS;
  if (!p.goal || p.goal === orig.goal) set.goal = v19.GOAL;
  if (!p.who || p.who === orig.who) set.who = v19.WHO;
  if (!p.volume || p.volume === orig.volume) set.volume = v19.VOLUME;
  if (p.weeklyTarget == null || p.weeklyTarget === orig.weeklyTarget) set.weeklyTarget = v19.WEEKLY_TARGET;
  await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: set });
}

/** Version 18: the blog is one post a week. Target, volume and steps change only if they're still ours. */
async function migrateV18() {
  const v16 = require("../utils/hq/playbookNamesV16");
  const orig = seed.PLAYS.find((p) => p.seedKey === blog.BLOG_KEY) || {};
  const p = (await HqPlaybookPlay.find({ seedKey: blog.BLOG_KEY }).select("seedKey weeklyTarget volume steps").lean()).find((x) => x.seedKey === blog.BLOG_KEY);
  if (!p) return;
  const set = {};
  if (p.weeklyTarget === 0.5) set.weeklyTarget = v16.BLOG_V18.weeklyTarget;
  if (!p.volume || p.volume === orig.volume) set.volume = v16.BLOG_V18.volume;
  const steps = JSON.stringify(p.steps || []);
  if (steps === JSON.stringify(v16.BLOG_V17.steps) || steps === JSON.stringify(orig.steps || [])) set.steps = v16.BLOG_V18.steps;
  if (Object.keys(set).length) await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: set });
}

/** Version 17: the search campaign is called the blog; its steps say Contentful posts count. Only if still ours. */
async function migrateV17() {
  const v16 = require("../utils/hq/playbookNamesV16");
  const orig = seed.PLAYS.find((p) => p.seedKey === blog.BLOG_KEY) || {};
  const p = (await HqPlaybookPlay.find({ seedKey: blog.BLOG_KEY }).select("seedKey title steps").lean()).find((x) => x.seedKey === blog.BLOG_KEY);
  if (!p) return;
  const set = {};
  if (!p.title || [orig.title, v16.CAMPAIGNS[blog.BLOG_KEY].title].includes(p.title)) set.title = v16.BLOG_V17.title;
  if (!(p.steps || []).length || JSON.stringify(p.steps) === JSON.stringify(orig.steps || [])) set.steps = v16.BLOG_V17.steps;
  if (Object.keys(set).length) await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: set });
}

/**
 * Version 16: campaign names and descriptions in plain words, each name
 * starting with where it happens. A field changes only if it's still one we
 * wrote (any version); one you edited stays. The setup script that named the
 * old leadership campaign gets the new name, if you never edited it.
 */
async function migrateV16() {
  const v16 = require("../utils/hq/playbookNamesV16");
  const v14 = require("../utils/hq/playbookScriptsV14");
  const v13 = require("../utils/hq/playbookScriptsV13");
  const FIELDS = ["title", "who", "goal", "when", "steps"];
  // Everything we've ever seeded for each field, per campaign.
  const ours = {};
  const add = (k, f, v) => {
    if (v === undefined) return;
    ((ours[k] ||= {})[f] ||= new Set()).add(JSON.stringify(v));
  };
  const walk = (v, depth = 0) => {
    if (!v || typeof v !== "object" || depth > 4) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    if (typeof v.seedKey === "string") for (const f of FIELDS) add(v.seedKey, f, v[f]);
    for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(seed);
  add("email-hprd", "title", "\"Your hours per resident day\" email");
  add("email-operator", "title", "One-building pilot email");
  add("calls-leadership", "steps", v13.STEPS["calls-leadership"]);
  add("calls-leadership", "steps", v14.STEPS);
  add("calls-leadership", "who", v14.WHO);
  add("calls-leadership", "when", v14.WHEN);

  const plays = await HqPlaybookPlay.find({ seedKey: { $in: Object.keys(v16.CAMPAIGNS) } }).select("seedKey title who goal when steps scripts").lean();
  for (const p of plays) {
    const next = v16.CAMPAIGNS[p.seedKey];
    if (!next) continue;
    const set = {};
    for (const [f, v] of Object.entries(next)) {
      const cur = p[f] === undefined || p[f] === "" ? undefined : JSON.stringify(p[f]);
      if (cur === undefined || ours[p.seedKey]?.[f]?.has(cur)) set[f] = v;
    }
    if (p.seedKey === "calls-front-desk") {
      const setup = v13.SCRIPTS["calls-front-desk"].find((x) => x.body.includes(v16.SETUP_SCRIPT_FROM));
      const scripts = (p.scripts || []).map((x) => (setup && x.label === setup.label && x.body === setup.body ? { ...x, body: x.body.replace(v16.SETUP_SCRIPT_FROM, v16.SETUP_SCRIPT_TO) } : x));
      if (JSON.stringify(scripts) !== JSON.stringify(p.scripts || [])) set.scripts = scripts;
    }
    if (Object.keys(set).length) await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: set });
  }
}

/**
 * Version 15: the cold emails and calculator follow-ups, with names that say
 * which email, when and what it does ("Email 2 · Day 4, if no reply · …"),
 * a one-line intro in every first email, and replies for "not now" and "ask
 * someone else". The several-buildings email moves to the operator campaign
 * only. Same rule: seeded scripts you never edited are replaced; yours stay.
 */
async function migrateV15() {
  const v15 = require("../utils/hq/playbookEmailsV15");
  const { keys, key } = seededScriptKeys();
  const plays = await HqPlaybookPlay.find({ seedKey: { $in: Object.keys(v15.SCRIPTS) } }).select("seedKey scripts").lean();
  for (const p of plays) {
    const fresh = v15.SCRIPTS[p.seedKey];
    if (!fresh) continue;
    const freshKeys = new Set(fresh.map(key));
    const yours = (p.scripts || []).filter((x) => !keys.has(key(x)) && !freshKeys.has(key(x)));
    await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: { scripts: [...fresh, ...yours] } });
  }
}

/**
 * Version 14: the leadership call assumes nothing. Its first script opens
 * with a question; "you spoke with their scheduler" is a separate version
 * for when HQ shows that call. Same rule as v13: scripts we seeded and you
 * never edited are replaced, yours stay after them. Steps, who and when
 * change only if they're still ours.
 */
async function migrateV14() {
  const v14 = require("../utils/hq/playbookScriptsV14");
  const v13 = require("../utils/hq/playbookScriptsV13");
  const { keys, key } = seededScriptKeys();
  const orig = seed.PLAYS.find((p) => p.seedKey === "calls-leadership") || {};
  const p = (await HqPlaybookPlay.find({ seedKey: "calls-leadership" }).select("seedKey scripts steps who when").lean()).find((x) => x.seedKey === "calls-leadership");
  if (!p) return; // deleted plays stay deleted
  const freshKeys = new Set(v14.LEADERSHIP.map(key));
  const yours = (p.scripts || []).filter((x) => !keys.has(key(x)) && !freshKeys.has(key(x)));
  const set = { scripts: [...v14.LEADERSHIP, ...yours] };
  const steps = JSON.stringify(p.steps || []);
  if (steps === JSON.stringify(orig.steps || []) || steps === JSON.stringify(v13.STEPS["calls-leadership"])) set.steps = v14.STEPS;
  if (!p.who || p.who === orig.who) set.who = v14.WHO;
  if (!p.when || p.when === orig.when) set.when = v14.WHEN;
  await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: set });
}

/**
 * Version 13: the outreach scripts, rewritten in plain words. On each
 * campaign, scripts we seeded that you never edited are replaced by the new
 * set; anything you wrote or edited stays, after the new ones. The leadership
 * call's steps change only if they're still the original ones.
 */
async function migrateV13() {
  const v13 = require("../utils/hq/playbookScriptsV13");
  const { keys, key } = seededScriptKeys();
  const originalSteps = new Map(seed.PLAYS.map((p) => [p.seedKey, JSON.stringify(p.steps || [])]));
  const plays = await HqPlaybookPlay.find({ seedKey: { $in: Object.keys(v13.SCRIPTS) } }).select("seedKey scripts steps").lean();
  for (const p of plays) {
    const fresh = v13.SCRIPTS[p.seedKey];
    if (!fresh) continue;
    const freshKeys = new Set(fresh.map(key));
    const yours = (p.scripts || []).filter((x) => !keys.has(key(x)) && !freshKeys.has(key(x)));
    const set = { scripts: [...fresh, ...yours] };
    const steps = v13.STEPS[p.seedKey];
    if (steps && JSON.stringify(p.steps || []) === originalSteps.get(p.seedKey)) set.steps = steps;
    await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: set });
  }
}

/**
 * Version 12: remove scripts added twice (two updates ran at the same
 * moment). Only exact copies go: same name, subject and text.
 */
async function migrateV12() {
  const plays = await HqPlaybookPlay.find({ "scripts.1": { $exists: true } }).select("scripts").lean();
  for (const p of plays) {
    const seen = new Set();
    const keep = [];
    for (const x of p.scripts || []) {
      const k = JSON.stringify([x.label || "", x.subject || "", x.body || ""]);
      if (seen.has(k)) continue;
      seen.add(k);
      keep.push(x);
    }
    if (keep.length < (p.scripts || []).length) await HqPlaybookPlay.updateOne({ _id: p._id }, { $set: { scripts: keep } });
  }
}

/**
 * Version 11: calls and cold emails follow what happens. The two cold email
 * plays get their follow-up days (email 2 and 3), and the call plays get a
 * script for each situation on a call. Scripts are added after yours,
 * skipping any with the same name; follow-up days only if none are set.
 */
async function migrateV11() {
  const v11 = require("../utils/hq/playbookCallsV11");
  const keys = [...new Set([...Object.keys(v11.FOLLOW_UPS), ...Object.keys(v11.CALL_SCRIPTS)])];
  const plays = await HqPlaybookPlay.find({ seedKey: { $in: keys } }).select("seedKey scripts followUps").lean();
  for (const p of plays) {
    const set = {};
    if (v11.FOLLOW_UPS[p.seedKey] && !(p.followUps || []).length) set.followUps = v11.FOLLOW_UPS[p.seedKey];
    const have = new Set((p.scripts || []).map((x) => x.label));
    const add = (v11.CALL_SCRIPTS[p.seedKey] || []).filter((x) => !have.has(x.label));
    const update = {};
    if (Object.keys(set).length) update.$set = set;
    if (add.length) update.$push = { scripts: { $each: add } };
    if (Object.keys(update).length) await HqPlaybookPlay.updateOne({ _id: p._id }, update);
  }
}

/**
 * Version 10: reference drafts for every play. Seeded content pieces that
 * only had a title get a working draft in their notes (only if you never
 * edited the notes), two more newsletters are added, and plays get
 * scripts: post and video templates, the calculator follow-ups,
 * voicemails, push-back answers and reply emails.
 */
async function migrateV10() {
  const v10 = require("../utils/hq/playbookDraftsV10");
  const original = new Map(seed.CONTENT_V2.map((c) => [c.seedKey, c.notes || ""]));
  const items = await HqContentItem.find({ seedKey: { $in: Object.keys(v10.DRAFTS) } }).select("seedKey notes").lean();
  for (const i of items) {
    const untouched = !i.notes || i.notes === original.get(i.seedKey);
    if (untouched) await HqContentItem.updateOne({ _id: i._id }, { $set: { notes: v10.DRAFTS[i.seedKey] } });
  }
  const plays = await HqPlaybookPlay.find({ seedKey: { $in: [...Object.keys(v10.SCRIPTS), "newsletter"] } }).select("seedKey scripts").lean();
  const playBy = new Map(plays.map((p) => [p.seedKey, p]));
  for (const it of v10.NEW_ITEMS) {
    const { play, ...item } = it;
    if (!playBy.get(play)) continue; // its play was deleted
    await HqContentItem.updateOne({ seedKey: it.seedKey }, { $setOnInsert: { ...item, playId: playBy.get(play)?._id || null } }, { upsert: true });
  }
  for (const [key, scripts] of Object.entries(v10.SCRIPTS)) {
    const p = playBy.get(key);
    if (!p) continue; // deleted plays stay deleted
    const have = new Set((p.scripts || []).map((x) => x.label));
    const add = scripts.filter((x) => !have.has(x.label));
    if (add.length) await HqPlaybookPlay.updateOne({ _id: p._id }, { $push: { scripts: { $each: add } } });
  }
}

/**
 * Version 9: the hours per resident day email gets an overtime version for
 * assisted and senior living and a one-building pilot. Added after your
 * scripts, skipping any you already have with the same name.
 */
async function migrateV9() {
  const play = await HqPlaybookPlay.findOne({ seedKey: "email-hprd" }).lean();
  if (!play) return;
  const have = new Set((play.scripts || []).map((x) => x.label));
  const add = seed.EMAIL_HPRD_V9.filter((x) => !have.has(x.label));
  if (add.length) await HqPlaybookPlay.updateOne({ _id: play._id }, { $push: { scripts: { $each: add } } });
}

/**
 * Version 8: Facebook groups are tracked one by one on HQ's Facebook page,
 * and the play counts group touches (joins, admin messages, the offer,
 * answers) instead of content posts. Fields you edited are kept; scripts are
 * added only if the play has none.
 */
async function migrateV8() {
  const play = await HqPlaybookPlay.findOne({ seedKey: "facebook-groups" }).lean();
  if (!play) return; // deleted: stays deleted
  const old = seed.FB_GROUPS_V7;
  const next = seed.FB_GROUPS_PLAY;
  const set = {};
  for (const k of Object.keys(old)) {
    const same = JSON.stringify(play[k] ?? null) === JSON.stringify(old[k]);
    if (same) set[k] = next[k];
  }
  if (!play.scripts?.length) set.scripts = next.scripts;
  if (Object.keys(set).length) await HqPlaybookPlay.updateOne({ _id: play._id }, { $set: set });
}

/**
 * Version 7: a "WiserShifts Facebook Page" play next to the groups one, with
 * its content ideas, and the Facebook channel covers the Page too (only if
 * you hadn't rewritten it).
 */
async function migrateV7() {
  const def = seed.PLAYS.find((p) => p.seedKey === "facebook-page");
  const groups = await HqPlaybookPlay.findOne({ seedKey: "facebook-groups" }).select("order").lean();
  const page = await HqPlaybookPlay.findOneAndUpdate({ seedKey: "facebook-page" }, { $setOnInsert: { ...def, order: (groups?.order ?? 99) + 0.5 } }, { upsert: true, new: true });
  for (const c of seed.CONTENT_V2.filter((x) => x.play === "facebook-page")) {
    const { play, ...item } = c;
    await HqContentItem.updateOne({ seedKey: c.seedKey }, { $setOnInsert: { ...item, playId: page?._id || null } }, { upsert: true });
  }
  const meta = await HqSync.findOne({ key: "playbook" }).lean();
  const channels = meta?.data?.channels;
  if (!Array.isArray(channels)) return;
  const FB = seed.FB_CHANNEL;
  const next = channels.map((ch) => (ch.key === "facebook" && (ch.why === FB.oldWhy || !ch.why) ? { ...ch, name: ch.name === FB.oldName || !ch.name ? FB.name : ch.name, why: FB.why } : ch));
  await HqSync.updateOne({ key: "playbook" }, { $set: { "data.channels": next } });
}

/**
 * Version 6: LinkedIn is content only (free accounts, no connection requests
 * or cold messages). Removes the "Connect, then a useful message" play
 * (its logged messages and content stay, unlinked, as when you delete a
 * play), takes connections and messages out of the tiers, the week and the
 * buyers, and says so on the LinkedIn channel and posts play. Text you
 * rewrote yourself is left alone; the phrases are swapped wherever they appear.
 */
async function migrateV6() {
  const V6 = seed.V6_LINKEDIN;
  const connect = await HqPlaybookPlay.findOne({ seedKey: "linkedin-connect" }).select("_id").lean();
  if (connect) {
    await HqPlaybookPlay.deleteOne({ _id: connect._id });
    await Promise.all([
      HqActivity.updateMany({ playId: connect._id }, { $set: { playId: null } }),
      HqContentItem.updateMany({ playId: connect._id }, { $set: { playId: null } }),
    ]);
  }
  const posts = await HqPlaybookPlay.findOne({ seedKey: "linkedin-posts" }).lean();
  if (posts && JSON.stringify(posts.steps || []) === JSON.stringify(V6.oldPostSteps)) {
    await HqPlaybookPlay.updateOne({ _id: posts._id }, { $set: { steps: V6.postSteps } });
  }

  const meta = await HqSync.findOne({ key: "playbook" }).lean();
  const d = meta?.data;
  if (!d) return;
  const swap = (text) => (typeof text === "string" ? V6.replace.reduce((t, [from, to]) => t.split(from).join(to), text) : text);
  const set = {};
  if (typeof d.connect === "string") set["data.connect"] = swap(d.connect);
  if (Array.isArray(d.tierRules)) set["data.tierRules"] = d.tierRules.map((r) => ({ ...r, plays: swap(r.plays) }));
  if (Array.isArray(d.week)) set["data.week"] = d.week.map((r) => ({ ...r, a: swap(r.a), b: r.b === V6.oldThursday ? V6.thursday : swap(r.b) }));
  if (Array.isArray(d.buyers)) set["data.buyers"] = d.buyers.map((b) => ({ ...b, how: swap(b.how) }));
  if (Array.isArray(d.channels)) set["data.channels"] = d.channels.map((c) => (c.key === "linkedin" && (c.why === V6.oldWhy || !c.why) ? { ...c, why: V6.why } : c));
  if (Object.keys(set).length) await HqSync.updateOne({ key: "playbook" }, { $set: set });
}

/**
 * Version 4: messaging by buyer, and the "Labor Math" newsletter (never sent)
 * becomes one Klaviyo content email a week. Only text nobody edited changes;
 * messaging is added to buyers that don't have it yet.
 */
async function migrateV4() {
  const { V4, PRE_V4, MESSAGING, META_V2, NEWSLETTER_V4, NL1_TITLE } = seed;
  await HqPlaybookPlay.updateOne({ seedKey: "newsletter", title: PRE_V4.newsletterTitle }, { $set: { title: NEWSLETTER_V4.title, ...NEWSLETTER_V4.fields } });
  await HqContentItem.updateOne({ seedKey: "nl-1", title: PRE_V4.nl1Title }, { $set: { title: NL1_TITLE } });

  const meta = await HqSync.findOne({ key: "playbook" }).lean();
  const d = meta?.data;
  if (!d) return;
  const set = {};
  if (d.overview === META_V2.overview) set["data.overview"] = V4.overview;
  if (d.connect === META_V2.connect) set["data.connect"] = V4.connect;
  if (Array.isArray(d.week)) set["data.week"] = d.week.map((r) => (r.b === PRE_V4.tuesday ? { ...r, b: seed.META.week.find((w) => w.day === "Tuesday").b } : r));
  if (Array.isArray(d.tierRules)) set["data.tierRules"] = d.tierRules.map((r) => (r.plays === PRE_V4.tiers34 ? { ...r, plays: seed.META.tierRules[2].plays } : r));
  if (Array.isArray(d.buyers)) {
    const oldHow = Object.fromEntries(META_V2.buyers.map((b) => [b.key, b.how]));
    set["data.buyers"] = d.buyers.map((b) => ({
      ...(MESSAGING[b.key] || {}),
      ...b,
      ...(V4.how[b.key] && b.how === oldHow[b.key] ? { how: V4.how[b.key] } : {}),
    }));
  }
  if (Array.isArray(d.channels)) {
    const old = META_V2.channels.find((c) => c.key === "newsletter");
    set["data.channels"] = d.channels.map((c) => (c.key === "newsletter" && c.why === old.why ? { ...c, ...V4.newsletterChannel } : c));
  }
  await HqSync.updateOne({ key: "playbook" }, { $set: set });
}

async function seedV1() {
  if (await HqPlaybookPlay.exists({})) return;
  const created = new Map();
  for (const [i, p] of seed.PLAYS.entries()) {
    const doc = await HqPlaybookPlay.findOneAndUpdate({ seedKey: p.seedKey }, { $setOnInsert: { ...p, order: i } }, { upsert: true, new: true });
    created.set(p.seedKey, doc._id);
  }
  await HqSync.updateOne({ key: "playbook" }, { $setOnInsert: { data: seed.META } }, { upsert: true });
  if (!(await HqContentItem.exists({}))) {
    for (const [seedKey, title, format, channel, audience, play] of seed.CONTENT) {
      await HqContentItem.updateOne({ seedKey }, { $setOnInsert: { seedKey, title, format, channel, audience, status: "idea", playId: created.get(play) || null } }, { upsert: true });
    }
  }
}

/** Done per play per week, from activities / published content / leads / signups. */
/**
 * Done per play per week. The blog campaign also counts posts published on
 * the blog (Contentful), once each, even if no piece was ticked in HQ.
 */
async function scoreboard(plays, weeks, { blogPosts = null } = {}) {
  const from = weeks[0].start;
  const to = weeks[weeks.length - 1].end;
  const ids = plays.map((p) => p._id);
  const blogPlay = plays.find(blog.isBlogPlay);
  const posts = blogPlay ? blogPosts || (await require("./hqController").blogPosts().catch(() => [])) : [];
  const [acts, content, leads, signups] = await Promise.all([
    HqActivity.find({ playId: { $in: ids }, at: { $gte: from, $lt: to } }).select("playId at count").lean(),
    HqContentItem.find({ playId: { $in: ids }, status: "published", publishedAt: { $gte: from, $lt: to } }).select("playId publishedAt title").lean(),
    HqLead.find({ createdAt: { $gte: from, $lt: to } }).select("createdAt").lean(),
    require("../utils/hq/workspaceTags")
      .realOnly({ createdAt: { $gte: from, $lt: to } })
      .then((q) => Tenant.find(q).select("createdAt").lean()),
  ]);
  const weekOf = (d) => weeks.findIndex((w) => d >= w.start && d < w.end);
  return plays.map((p) => {
    const counts = weeks.map(() => 0);
    const add = (d, n = 1) => {
      const i = weekOf(new Date(d));
      if (i >= 0) counts[i] += n;
    };
    const id = String(p._id);
    if (p.countsFrom === "activities") acts.filter((a) => String(a.playId) === id).forEach((a) => add(a.at, a.count || 1));
    else if (p.countsFrom === "content") {
      const mine = content.filter((c) => String(c.playId) === id);
      mine.forEach((c) => add(c.publishedAt));
      if (blog.isBlogPlay(p)) blog.uncounted(blog.postsIn(posts, from, to), mine).forEach((x) => add(x.date));
    }
    else if (p.countsFrom === "leads") leads.forEach((l) => add(l.createdAt));
    else if (p.countsFrom === "signups") signups.forEach((t) => add(t.createdAt));
    return { playId: id, weeks: counts };
  });
}

exports.getPlaybook = async (req, res, next) => {
  try {
    await ensureSeeded();
    const weeks = lastWeeks(4);
    const [plays, meta] = await Promise.all([HqPlaybookPlay.find({}).sort({ order: 1, createdAt: 1 }).lean(), HqSync.findOne({ key: "playbook" }).lean()]);
    const scores = new Map((await scoreboard(plays, weeks)).map((s) => [s.playId, s.weeks]));
    res.json({
      weeks: weeks.map((w) => w.key),
      meta: { ...seed.META, ...seed.META_V2, ...(meta?.data || {}) },
      plays: plays.map((p) => ({ ...p, done: scores.get(String(p._id)) || [0, 0, 0, 0] })),
    });
  } catch (err) {
    next(err);
  }
};

exports.createPlay = async (req, res, next) => {
  try {
    const body = pick(req.body);
    if (!String(body.title || "").trim()) return res.status(400).json({ message: "Give the play a name" });
    const last = await HqPlaybookPlay.findOne({}).sort({ order: -1 }).select("order").lean();
    const play = await HqPlaybookPlay.create({ ...body, order: (last?.order ?? -1) + 1 });
    res.status(201).json({ play });
  } catch (err) {
    next(err);
  }
};

exports.updatePlay = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: "Not found" });
    const play = await HqPlaybookPlay.findByIdAndUpdate(req.params.id, { $set: pick(req.body) }, { new: true, runValidators: true }).lean();
    if (!play) return res.status(404).json({ message: "Not found" });
    res.json({ play });
  } catch (err) {
    next(err);
  }
};

exports.deletePlay = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: "Not found" });
    await HqPlaybookPlay.deleteOne({ _id: req.params.id });
    await Promise.all([
      HqActivity.updateMany({ playId: req.params.id }, { $set: { playId: null } }),
      HqContentItem.updateMany({ playId: req.params.id }, { $set: { playId: null } }),
    ]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
};

/** The week plan, tier rules, north star and note. */
exports.updateMeta = async (req, res, next) => {
  try {
    const b = req.body || {};
    const clean = {
      note: String(b.note || "").slice(0, 500),
      founders: (Array.isArray(b.founders) ? b.founders : []).slice(0, 4).map((x) => String(x).slice(0, 40)),
      week: (Array.isArray(b.week) ? b.week : []).slice(0, 7).map((r) => ({ day: String(r.day || "").slice(0, 20), a: String(r.a || "").slice(0, 300), b: String(r.b || "").slice(0, 300) })),
      tierRules: (Array.isArray(b.tierRules) ? b.tierRules : []).slice(0, 8).map((r) => ({ tier: String(r.tier || "").slice(0, 60), plays: String(r.plays || "").slice(0, 400) })),
      overview: String(b.overview || "").slice(0, 3000),
      connect: String(b.connect || "").slice(0, 3000),
      buyers: (Array.isArray(b.buyers) ? b.buyers : []).slice(0, 6).map((x) => ({
        key: String(x.key || "").slice(0, 30),
        name: String(x.name || "").slice(0, 80),
        who: String(x.who || "").slice(0, 600),
        cares: String(x.cares || "").slice(0, 600),
        where: String(x.where || "").slice(0, 600),
        offer: String(x.offer || "").slice(0, 600),
        how: String(x.how || "").slice(0, 600),
        ...Object.fromEntries(MESSAGE_FIELDS.map((f) => [f, String(x[f] || "").slice(0, 800)])),
      })),
      channels: (Array.isArray(b.channels) ? b.channels : []).slice(0, 12).map((x) => ({ key: String(x.key || "").slice(0, 30), name: String(x.name || "").slice(0, 60), why: String(x.why || "").slice(0, 800) })),
    };
    await HqSync.updateOne({ key: "playbook" }, { $set: { data: clean } }, { upsert: true });
    res.json({ meta: clean });
  } catch (err) {
    next(err);
  }
};

module.exports.ensureSeeded = ensureSeeded;
module.exports.scoreboard = scoreboard;
module.exports._migrateV33 = migrateV33; // for tests
