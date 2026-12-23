// utils/bidJobs.js
// Messages for bidding, and the every-5-minutes job that moves bids along
// (skips people whose time ran out, closes bids at their closing time).
const Bid = require("../models/bidModel");
const User = require("../models/userModel");
const Tenant = require("../models/tenantModel");
const bidding = require("./bidding");
const staffLinks = require("./staffLinks");
const { sendToStaff, notifySchedulers, escapeHtml, firstName } = require("./notify");
const { getEffectivePlanKey } = require("../config/plans");

const hoursText = (minutes) => {
  if (minutes % 60 === 0) {
    const h = minutes / 60;
    return `${h} hour${h === 1 ? "" : "s"}`;
  }
  return `${minutes} minutes`;
};

async function tellTurn({ bid, tenant, staffId }) {
  const person = await User.findById(staffId).select("name email phoneE164 smsConsent tenantId").lean();
  if (!person) return;
  const link = await staffLinks.getStaffLinkUrl(person);
  const limit = hoursText(bid.turnMinutes || 240);
  const what = bid.kind === "vacation" ? "vacation" : "shift";
  await sendToStaff({
    tenant,
    planKey: getEffectivePlanKey(tenant),
    staff: person,
    kind: "bid_turn",
    refId: bid._id,
    sms: `${tenant.name}: it's your turn to pick in the ${what} bid "${bid.name}". You have ${limit}: ${link}`,
    emailSubject: `Your turn to pick: ${bid.name}`,
    emailHtml: `
      <p>Hi ${escapeHtml(firstName(person.name))},</p>
      <p>It's your turn to pick in the ${what} bid <strong>${escapeHtml(bid.name)}</strong>. You have ${escapeHtml(limit)} before the next person goes.</p>
      <p><a href="${link}">Make your pick</a></p>`,
  });
  await Bid.updateOne(
    { _id: bid._id, "participants.staffId": person._id },
    { $set: { "participants.$.notifiedAt": new Date() } },
  );
}

async function tellSkipped({ bid, tenant, staffId }) {
  const person = await User.findById(staffId).select("name email phoneE164 smsConsent tenantId").lean();
  if (!person) return;
  await sendToStaff({
    tenant,
    planKey: getEffectivePlanKey(tenant),
    staff: person,
    kind: "bid_skipped",
    refId: bid._id,
    sms: `${tenant.name}: your time to pick in "${bid.name}" ran out, so the next person is up. Ask a supervisor if you still want to pick.`,
    emailSubject: `Your pick time ran out: ${bid.name}`,
    emailHtml: `
      <p>Hi ${escapeHtml(firstName(person.name))},</p>
      <p>Your time to pick in <strong>${escapeHtml(bid.name)}</strong> ran out, so the next person is up. A supervisor can still pick for you while slots remain.</p>`,
  });
}

/** Act on events from utils/bidding (best-effort: never fails the request). */
async function notifyBidEvents({ bid, tenant, events }) {
  for (const event of events || []) {
    try {
      if (event.type === "turn") await tellTurn({ bid, tenant, staffId: event.staffId });
      else if (event.type === "skipped") await tellSkipped({ bid, tenant, staffId: event.staffId });
      else if (event.type === "closed") {
        await notifySchedulers({
          tenantId: tenant._id,
          subject: `Bid closed: ${bid.name}`,
          html: (person) => `
            <p>Hi ${escapeHtml(firstName(person.name))},</p>
            <p>The bid <strong>${escapeHtml(bid.name)}</strong> has closed. Review the picks and publish the results in WiserShifts.</p>`,
        });
      }
    } catch (err) {
      console.error("Bid notification failed:", err && err.message ? err.message : err);
    }
  }
}

/** After publishing: tell each person what they got. */
async function notifyResults({ bid, tenant }) {
  const slotName = new Map(bid.slots.map((s) => [String(s._id), s.name]));
  for (const p of bid.participants) {
    try {
      const person = await User.findById(p.staffId).select("name email phoneE164 smsConsent tenantId").lean();
      if (!person) continue;
      const got = p.picks.map((x) => slotName.get(String(x.slotId))).filter(Boolean);
      const text = got.length ? got.join(", ") : "no slot (see your supervisor)";
      await sendToStaff({
        tenant,
        planKey: getEffectivePlanKey(tenant),
        staff: person,
        kind: "bid_result",
        refId: bid._id,
        sms: `${tenant.name}: results for "${bid.name}" are out. You got: ${text}.`,
        emailSubject: `Results: ${bid.name}`,
        emailHtml: `
          <p>Hi ${escapeHtml(firstName(person.name))},</p>
          <p>Results for <strong>${escapeHtml(bid.name)}</strong> are out. You got: <strong>${escapeHtml(text)}</strong>.</p>`,
      });
    } catch (err) {
      console.error("Bid result notification failed:", err && err.message ? err.message : err);
    }
  }
}

/** Every 5 minutes: skip expired turns, close due bids, retry unsent turn messages. */
async function advanceBids(now = new Date()) {
  const bids = await Bid.find({ status: "open" });
  let moved = 0;
  for (const bid of bids) {
    try {
      const events = [...bidding.closeIfDue(bid, now), ...bidding.expireTurn(bid, now)];
      const cur = bidding.current(bid);
      if (events.length) {
        await bid.save();
        moved += 1;
      }
      const tenant = await Tenant.findById(bid.tenantId);
      if (!tenant) continue;
      if (events.length) await notifyBidEvents({ bid, tenant, events });
      else if (cur && !cur.notifiedAt) await tellTurn({ bid, tenant, staffId: cur.staffId });
    } catch (err) {
      console.error("advanceBids failed for", String(bid._id), err && err.message ? err.message : err);
    }
  }
  return { moved };
}

module.exports = { notifyBidEvents, notifyResults, advanceBids };
