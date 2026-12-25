const crypto = require("crypto");
const SavingsSnapshot = require("../models/savingsSnapshotModel");
const { estimate } = require("../utils/savings");
const { captureLead, isEmail } = require("../utils/hq/leads");
const { sendEmail } = require("../utils/sendEmail");

const SITE = "https://wisershifts.com";
const LINE = "Cut agency and overtime spend. Happier staff.";
const CODE_RE = /^[A-Za-z0-9_-]{6,16}$/;

const str = (v, n) => (typeof v === "string" ? v.trim().slice(0, n) : "");
// Estimates, so to the nearest $100.
const usd = (n) => `$${(Math.round((Number(n) || 0) / 100) * 100).toLocaleString("en-US")}`;
const escapeHtml = (value = "") =>
  String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const newCode = () => crypto.randomBytes(6).toString("base64url"); // 8 characters

const linkFor = (code) => `${SITE}/savings/${code}`;

/** One line for HQ: "$54,200 a year · 60 people · 1 location". */
const summaryLine = (est) => {
  const { people, locations } = est.inputs;
  return `Savings snapshot ${usd(est.cases.expected.net)} a year · ${people} people · ${locations} location${locations === 1 ? "" : "s"}`;
};

/** What the public link and the calculator page both get back. */
const publicView = (doc, est) => ({
  code: doc.code,
  company: doc.company || "",
  createdAt: doc.createdAt,
  link: linkFor(doc.code),
  ...est,
});

function snapshotEmail({ est, company, link }) {
  const e = est.cases.expected;
  const rows = [
    ["Staffing agency spend", `${usd(est.today.agency)} → ${usd(e.agencyAfter)}`, `−${usd(e.agencySaved)}`],
    ["Overtime spend", `${usd(est.today.overtime)} → ${usd(e.overtimeAfter)}`, `−${usd(e.overtimeSaved)}`],
    ["Paid to your own team instead", "", `+${usd(e.toTeam)}`],
  ]
    .map(
      ([a, b, c]) => `<tr>
        <td style="padding:10px 0;border-bottom:1px solid #e2e8f0;color:#334155;font-size:14px;">${escapeHtml(a)}${b ? `<br><span style="color:#64748b;font-size:12px;">${escapeHtml(b)}</span>` : ""}</td>
        <td style="padding:10px 0;border-bottom:1px solid #e2e8f0;color:#067647;font-size:14px;font-weight:700;text-align:right;">${escapeHtml(c)}</td>
      </tr>`,
    )
    .join("");
  const payback = e.paybackWeeks === 0 ? "Your size is on the free plan." : e.paybackWeeks ? `WiserShifts pays for itself in about ${e.paybackWeeks} weeks.` : "";
  const html = `<!doctype html><html lang="en"><body style="margin:0;padding:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f1f5f9;padding:28px 12px;"><tr><td align="center">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#ffffff;border:1px solid #e2e8f0;">
    <tr><td style="padding:28px 32px;background:#0f172a;">
      <a href="${SITE}" style="color:#ffffff;font-size:22px;font-weight:800;text-decoration:none;">Wiser<span style="color:#60a5fa;">Shifts</span></a>
      <p style="margin:18px 0 6px;color:#93c5fd;font-size:12px;font-weight:700;letter-spacing:1.4px;text-transform:uppercase;">Savings snapshot${company ? ` for ${escapeHtml(company)}` : ""}</p>
      <h1 style="margin:0;color:#ffffff;font-size:28px;line-height:1.2;">About ${usd(e.net)} a year back in your budget.</h1>
      <p style="margin:10px 0 0;color:#cbd5e1;font-size:15px;line-height:1.6;">${escapeHtml(payback)} ${usd(e.toTeam)} a year goes to your own team instead of agencies and overtime.</p>
    </td></tr>
    <tr><td style="padding:22px 32px 0;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0">${rows}</table></td></tr>
    <tr><td align="center" style="padding:26px 32px;">
      <a href="${escapeHtml(link)}" style="display:inline-block;padding:13px 22px;background:#2563eb;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;">Open your snapshot &rarr;</a>
      <p style="margin:14px 0 0;font-size:13px;"><a href="https://calendly.com/wisershifts-info/30min" style="color:#1d4ed8;font-weight:700;">Or check it against your real schedule in 30 minutes</a></p>
      <p style="margin:18px 0 0;color:#64748b;font-size:12px;line-height:1.55;">An estimate from the numbers you gave. Overtime at 1.5× pay, agency staff at about 2× pay, and every hour moved is still worked by your own team at regular pay. Your results depend on how you use it.</p>
    </td></tr>
    <tr><td style="padding:16px 32px;background:#0f172a;color:#94a3b8;font-size:12px;text-align:center;">WiserShifts &middot; ${LINE}</td></tr>
  </table></td></tr></table></body></html>`;
  const text = [
    `Savings snapshot${company ? ` for ${company}` : ""}`,
    `About ${usd(e.net)} a year back in your budget. ${payback}`,
    `Staffing agency spend: −${usd(e.agencySaved)}`,
    `Overtime spend: −${usd(e.overtimeSaved)}`,
    `Paid to your own team instead: +${usd(e.toTeam)}`,
    `Open it: ${link}`,
  ].join("\n");
  return { html, text };
}

/**
 * POST /marketing/savings
 * { inputs: { locations, people, hourlyPay, overtimePercent, agencyHoursPerWeek },
 *   company?, email?, newsletter?, utm?, website? (honeypot) }
 * Saves the snapshot and returns its link. With an email, it's also an HQ
 * lead and the snapshot is emailed to them.
 */
exports.createSavingsSnapshot = async (req, res, next) => {
  try {
    const b = req.body || {};
    if (b.website) return res.status(202).json({ ok: true }); // honeypot
    const email = str(b.email, 254);
    if (email && !isEmail(email)) return res.status(400).json({ message: "Enter a valid email address" });

    const est = estimate(b.inputs || {});
    const company = str(b.company, 120);
    let doc = null;
    for (let i = 0; i < 3 && !doc; i++) {
      try {
        doc = await SavingsSnapshot.create({ code: newCode(), inputs: est.inputs, company, email: email.toLowerCase(), utm: b.utm && typeof b.utm === "object" ? b.utm : null });
      } catch (err) {
        if (err?.code !== 11000) throw err; // a clash on the code: try another
      }
    }
    if (!doc) throw new Error("Could not save the snapshot");

    let emailed = false;
    if (email) {
      const link = linkFor(doc.code);
      captureLead({ email, source: "savings", company, summary: `${summaryLine(est)} · ${link}`, newsletter: b.newsletter, utm: b.utm }).catch((err) =>
        console.error("HQ lead capture failed:", err?.message),
      );
      const { html, text } = snapshotEmail({ est, company, link });
      const sent = await sendEmail(email, `Your savings snapshot: about ${usd(est.cases.expected.net)} a year`, html, text);
      emailed = Boolean(sent?.success);
    }

    res.status(201).json({ ...publicView(doc, est), emailed });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /marketing/savings/:code: the shared snapshot. Counts an open unless
 * ?preview=1 (so we can look at a link we sent without counting it).
 */
exports.getSavingsSnapshot = async (req, res, next) => {
  try {
    const { code } = req.params;
    if (!CODE_RE.test(code || "")) return res.status(404).json({ message: "Snapshot not found" });
    const preview = req.query.preview === "1";
    const doc = preview
      ? await SavingsSnapshot.findOne({ code }).lean()
      : await SavingsSnapshot.findOneAndUpdate({ code }, { $inc: { views: 1 }, $set: { lastViewedAt: new Date() } }, { new: true }).lean();
    if (!doc) return res.status(404).json({ message: "Snapshot not found" });
    res.json(publicView(doc, estimate(doc.inputs)));
  } catch (err) {
    next(err);
  }
};

exports._test = { summaryLine, snapshotEmail, publicView, linkFor };
