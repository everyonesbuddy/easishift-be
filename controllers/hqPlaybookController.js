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
const focus = require("../utils/hq/playbookFocus");
const blog = require("../utils/hq/blog");
const { lastWeeks } = require("../utils/hq/weeks");

const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));
const FIELDS = ["order", "title", "motion", "cost", "warmth", "reaches", "channel", "audience", "who", "goal", "when", "steps", "scripts", "volume", "weeklyTarget", "targetUnit", "countsFrom", "measure", "active", "followUps"];
const pick = (b) => {
  const out = Object.fromEntries(FIELDS.filter((f) => b?.[f] !== undefined).map((f) => [f, b[f]]));
  // Follow-up days: whole days after the first email, in order ("4, 9" or [4, 9]).
  if (out.followUps !== undefined) {
    const list = Array.isArray(out.followUps) ? out.followUps : String(out.followUps || "").split(/[^\d]+/);
    out.followUps = [...new Set(list.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n <= 60))].sort((x, y) => x - y).slice(0, 5);
  }
  return out;
};

const SEED_VERSION = 38;
// What we say to each buyer (on each buyer in the playbook).
const MESSAGE_FIELDS = ["promise", "pains", "proof", "angles", "cta", "avoid"];

/**
 * Bring the playbook to the current version once (version 36: the focused
 * playbook in utils/hq/playbookFocus.js). Runs one at a time in this server,
 * and one server at a time.
 */
let seeding = null;
async function ensureSeeded() {
  if (!seeding) seeding = runSeed().finally(() => (seeding = null));
  return seeding;
}

async function runSeed() {
  const state = await HqSync.findOne({ key: "playbook-seed" }).lean();
  const version = state?.data?.version || 0;
  if (version >= SEED_VERSION) return;
  if (state) {
    const now = new Date();
    const claim = await HqSync.updateOne(
      { key: "playbook-seed", "data.version": state.data?.version ?? 0, $or: [{ "data.lockUntil": null }, { "data.lockUntil": { $lt: now } }] },
      { $set: { "data.lockUntil": new Date(now.getTime() + 2 * 60 * 1000) } },
    );
    if (claim && claim.matchedCount === 0) return;
  }
  await applyFocus();
  await HqSync.updateOne({ key: "playbook-seed" }, { $set: { data: { version: SEED_VERSION } } }, { upsert: true });
}

/**
 * Version 36 to 38: the focused playbook (37 adds motions, Klaviyo and customer check-ins; 38 tags each play free or paid, cold or warm, new or existing). Plays we keep are updated in place (their
 * call history and follow-ups carry on) or added; every other play is
 * archived (off and out of the menus, history kept). The overview, message,
 * channels and week are replaced; buyers stay as edited.
 */
async function applyFocus() {
  for (const p of focus.PLAYS) {
    const { seedKey, active = true, ...fields } = p;
    await HqPlaybookPlay.updateOne(
      { seedKey },
      { $set: { ...fields, archived: false, startNew: true }, $setOnInsert: { seedKey, active } },
      { upsert: true },
    );
    // A play that's ready but not running starts off; the others are switched on.
    if (active) await HqPlaybookPlay.updateOne({ seedKey }, { $set: { active: true } });
  }
  await HqPlaybookPlay.updateMany({ $or: [{ seedKey: { $nin: [...focus.KEEP] } }, { seedKey: null }] }, { $set: { active: false, archived: true } });
  const meta = await HqSync.findOne({ key: "playbook" }).lean();
  await HqSync.updateOne(
    { key: "playbook" },
    {
      $set: {
        "data.overview": focus.OVERVIEW,
        "data.connect": "",
        "data.message": focus.MESSAGE,
        "data.channels": focus.CHANNELS,
        "data.founders": meta?.data?.founders?.length ? meta.data.founders : focus.FOUNDERS,
        "data.week": focus.WEEK_PLAN,
        "data.note": focus.NOTE,
        "data.tierRules": [],
      },
    },
    { upsert: true },
  );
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
    const [plays, meta] = await Promise.all([HqPlaybookPlay.find({ archived: { $ne: true } }).sort({ order: 1, createdAt: 1 }).lean(), HqSync.findOne({ key: "playbook" }).lean()]);
    const scores = new Map((await scoreboard(plays, weeks)).map((s) => [s.playId, s.weeks]));
    res.json({
      weeks: weeks.map((w) => w.key),
      meta: { overview: focus.OVERVIEW, message: focus.MESSAGE, channels: focus.CHANNELS, founders: focus.FOUNDERS, week: focus.WEEK_PLAN, note: focus.NOTE, ...(meta?.data || {}), motions: focus.MOTIONS, lenses: focus.LENSES, funnel: focus.FUNNEL },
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

/** The message: the line, the text under it, the four ways, words to use and avoid, the offer. */
function cleanMessage(m) {
  const s = (v, n) => String(v || "").slice(0, n);
  if (!m || typeof m !== "object") return focus.MESSAGE;
  return {
    line: s(m.line, 200),
    under: s(m.under, 600),
    ways: (Array.isArray(m.ways) ? m.ways : focus.WAYS).slice(0, 6).map((w) => ({ key: s(w.key, 30), name: s(w.name, 60), what: s(w.what, 400) })),
    use: s(m.use, 600),
    avoid: s(m.avoid, 600),
    offer: s(m.offer, 600),
  };
}

/** The week plan, overview, message, buyers and channels. */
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
      message: cleanMessage(b.message),
    };
    await HqSync.updateOne({ key: "playbook" }, { $set: { data: clean } }, { upsert: true });
    res.json({ meta: clean });
  } catch (err) {
    next(err);
  }
};

module.exports.ensureSeeded = ensureSeeded;
module.exports.scoreboard = scoreboard;
module.exports._applyFocus = applyFocus; // for tests
