/**
 * Group overview loading (database side of utils/groupOverview.js) and the
 * Monday group email to group owners and admins.
 */
const { DateTime } = require("luxon");
const Group = require("../models/groupModel");
const GroupMember = require("../models/groupMemberModel");
const Tenant = require("../models/tenantModel");
const User = require("../models/userModel");
const Coverage = require("../models/coverageModel");
const Schedule = require("../models/scheduleModel");
const ScheduleWeek = require("../models/scheduleWeekModel");
const { getWeekSettings, ensureWeek } = require("./weekService");
const { weekStartFor, addDaysToKey, dateKeyToCoverageDate, coverageDateToKey } = require("./dateUtils");
const { countAssignmentsByCoverage } = require("./scheduleUtils");
const { summarizeBuilding, rollUp } = require("./groupOverview");
const { buildingsFor } = require("../config/groups");
const { sendEmail } = require("./sendEmail");
const { escapeHtml } = require("./notify");

const SEND_HOUR = 7; // local time (the group's first building), Mondays
const appUrl = () => String(process.env.FRONTEND_URL || "").replace(/\/+$/, "");

/** Today's spots, the next two days' open spots, and next week's status for one building. */
async function buildingToday(tenantId, now) {
  const settings = await getWeekSettings(tenantId);
  const zone = settings.timezone || "UTC";
  const local = DateTime.fromJSDate(now, { zone });
  const days = [0, 1, 2].map((i) => local.plus({ days: i }).toISODate());
  const weekKeys = [...new Set(days.map((d) => weekStartFor(DateTime.fromISO(d, { zone }).toJSDate(), zone, settings.weekStartsOn)))];
  // Same as opening Today: makes this week's spots from Weekly Needs if nobody has yet.
  await Promise.all(weekKeys.map((weekStart) => ensureWeek({ tenantId, weekStart, settings })));
  const nextWeekKey = addDaysToKey(weekStartFor(now, zone, settings.weekStartsOn), 7);

  const [coverage, callOuts, nextWeekDoc] = await Promise.all([
    Coverage.find({ tenantId, date: { $in: days.map(dateKeyToCoverageDate) } }).select("date requiredCount endTime").lean(),
    Schedule.countDocuments({
      tenantId,
      status: "call_out",
      startTime: { $gte: local.startOf("day").toJSDate(), $lt: local.plus({ days: 1 }).startOf("day").toJSDate() },
    }),
    ScheduleWeek.findOne({ tenantId, weekStart: dateKeyToCoverageDate(nextWeekKey) }).select("status").lean(),
  ]);
  const assigned = await countAssignmentsByCoverage({ tenantId, coverageIds: coverage.map((c) => c._id) });
  const today = { required: 0, filled: 0, open: 0, callOuts };
  let openNext48 = 0;
  for (const c of coverage) {
    const a = assigned.get(String(c._id)) || 0;
    const open = new Date(c.endTime) > now ? Math.max(0, c.requiredCount - a) : 0;
    if (coverageDateToKey(c.date) === days[0]) {
      today.required += c.requiredCount;
      today.filled += Math.min(c.requiredCount, a);
      today.open += open;
    } else {
      openNext48 += open;
    }
  }
  return { today, openNext48, nextWeek: nextWeekDoc?.status || "not_started" };
}

/**
 * The overview for a list of buildings. includeCosts: dollar amounts
 * (group owners, admins and regionals).
 */
async function loadGroupOverview(buildings, { includeCosts = false, now = new Date() } = {}) {
  // Required here to avoid a circular require with the labor controller.
  const { loadLaborReport } = require("../controllers/laborController");
  const rows = await Promise.all(
    buildings.map(async (b) => {
      const [labor, snap] = await Promise.all([
        loadLaborReport({ tenantId: b._id, includeCosts, now }).catch((err) => {
          console.error(`Group overview: labor for ${b._id} failed:`, err?.message || err);
          return null;
        }),
        buildingToday(b._id, now).catch((err) => {
          console.error(`Group overview: today for ${b._id} failed:`, err?.message || err);
          return { today: null, openNext48: 0, nextWeek: "not_started" };
        }),
      ]);
      return summarizeBuilding({ building: b, labor, ...snap });
    }),
  );
  return rollUp(rows);
}

const money = (n) => (n === null || n === undefined ? "–" : `$${Math.round(n).toLocaleString("en-US")}`);

/** HTML for the Monday group email. */
function buildGroupEmail({ groupName, overview }) {
  const t = overview.totals;
  const cell = (v, style = "") => `<td style="padding:6px 10px;border-bottom:1px solid #EAECF0;${style}">${v}</td>`;
  const head = ["Community", "Open today", "Open next 2 days", "Overtime coming", "Hours / resident day", "Next week"]
    .map((h) => `<th style="text-align:left;padding:6px 10px;font-size:12px;color:#667085;border-bottom:1px solid #EAECF0">${h}</th>`)
    .join("");
  const rows = overview.buildings
    .map((b) =>
      `<tr>${[
        cell(`<strong>${escapeHtml(b.name)}</strong>`),
        cell(b.today.open || "0", b.today.open ? "color:#B42318;font-weight:700" : ""),
        cell(b.openNext48 || "0"),
        cell(`${b.overtime.hours} h`),
        cell(b.hprd ? `${b.hprd.actual}${b.hprd.target ? ` / ${b.hprd.target}` : ""}` : "–"),
        cell(b.nextWeek === "published" ? "Sent" : b.nextWeek === "draft" ? "Draft" : "Not started", b.nextWeek === "published" ? "" : "color:#B54708"),
      ].join("")}</tr>`,
    )
    .join("");
  const attention = overview.attention.slice(0, 10)
    .map((i) => `<li style="margin:6px 0"><strong>${escapeHtml(i.text)}.</strong> ${escapeHtml(i.detail || "")}</li>`)
    .join("");
  const link = appUrl() ? `<p style="margin:24px 0 0"><a href="${appUrl()}/group" style="color:#2563EB;font-weight:600">Open the group overview</a></p>` : "";
  return `
    <div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;color:#101828;max-width:680px">
      <h2 style="margin:0 0 4px;font-size:20px">${escapeHtml(groupName)}: your week across ${t.buildings} communit${t.buildings === 1 ? "y" : "ies"}</h2>
      <p style="margin:0 0 16px;color:#667085">Your Monday group report from WiserShifts.</p>
      <p style="margin:0 0 4px"><strong>${t.today.filled} of ${t.today.required}</strong> spots filled today · <strong>${t.overtime.hours} h</strong> overtime coming${t.overtime.premium !== null ? ` (about ${money(t.overtime.premium)} extra)` : ""}${t.hprd ? ` · <strong>${t.hprd.actual}</strong> hours per resident day${t.hprd.target ? ` (target ${t.hprd.target})` : ""}` : ""}${t.laborCost !== null ? ` · ${money(t.laborCost)} labor this week` : ""}</p>
      <h3 style="margin:24px 0 8px;font-size:16px">Needs your attention</h3>
      ${attention ? `<ul style="margin:0;padding-left:18px">${attention}</ul>` : `<p style="margin:0;color:#667085">Nothing urgent. Every community looks on track.</p>`}
      <h3 style="margin:24px 0 8px;font-size:16px">Every community</h3>
      <table style="border-collapse:collapse;font-size:14px">${`<tr>${head}</tr>`}${rows}</table>
      ${link}
    </div>`;
}

/** Group owners' and admins' emails. */
async function groupRecipients(groupId) {
  const members = await GroupMember.find({ groupId, role: { $in: ["group_owner", "group_admin"] } }).select("userId").lean();
  const users = await User.find({ _id: { $in: members.map((m) => m.userId) }, loginEnabled: true, status: { $ne: "archived" } })
    .select("email")
    .lean();
  return [...new Set(users.map((u) => u.email).filter(Boolean).map((e) => e.toLowerCase()))];
}

/** Builds and sends this week's group email. force: the "Send it now" button. */
async function sendGroupReport(group, { force = false, now = new Date(), to = null } = {}) {
  const buildings = await Tenant.find({ groupId: group._id }).select("name facilityType setupCompletedAt groupId").sort({ name: 1 }).lean();
  if (!buildings.length) return { sent: false, reason: "no_buildings" };
  if (!force) {
    const settings = await getWeekSettings(buildings[0]._id);
    const week = weekStartFor(now, settings.timezone, 1);
    if (group.mondayReport?.enabled === false) return { sent: false, reason: "turned_off" };
    const claimed = await Group.findOneAndUpdate(
      { _id: group._id, "mondayReport.lastSentWeek": { $ne: week } },
      { $set: { "mondayReport.lastSentWeek": week } },
      { new: true },
    ).lean();
    if (!claimed) return { sent: false, reason: "already_sent" };
  }
  const recipients = to ? [to] : await groupRecipients(group._id);
  if (!recipients.length) return { sent: false, reason: "no_recipients" };
  const overview = await loadGroupOverview(buildings, { includeCosts: true, now });
  const html = buildGroupEmail({ groupName: group.name, overview });
  const subject = `${group.name}: your week across ${buildings.length} communit${buildings.length === 1 ? "y" : "ies"}`;
  for (const email of recipients) {
    await sendEmail(email, subject, html, null, { tenantId: buildings[0]._id });
  }
  return { sent: true, sentTo: recipients };
}

/** Hourly: every group where it's Monday ~7 a.m. at its first building. */
async function sendWeeklyGroupReports(now = new Date()) {
  let sent = 0;
  const groups = await Group.find({ "mondayReport.enabled": { $ne: false } }).lean();
  for (const group of groups) {
    try {
      const first = await Tenant.findOne({ groupId: group._id }).sort({ createdAt: 1 }).select("_id").lean();
      if (!first) continue;
      const { timezone } = await getWeekSettings(first._id);
      const local = DateTime.fromJSDate(now, { zone: timezone || "UTC" });
      if (local.weekday !== 1 || local.hour !== SEND_HOUR) continue;
      const result = await sendGroupReport(group, { now });
      if (result.sent) sent += 1;
    } catch (err) {
      console.error(`🚫 Group email failed for ${group._id}:`, err?.message || err);
    }
  }
  return { sent };
}

module.exports = { loadGroupOverview, buildGroupEmail, sendGroupReport, sendWeeklyGroupReports, groupRecipients, buildingsFor };
