const express = require("express");
const rateLimit = require("express-rate-limit");
const router = express.Router();

const { createSavingsSnapshot, getSavingsSnapshot } = require("../controllers/marketingController");
const { captureLead, isEmail } = require("../utils/hq/leads");

// Opening a shared snapshot link: read-only, so a looser limit.
const openLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 300, standardHeaders: "draft-7", legacyHeaders: false });
router.get("/savings/:code", openLimiter, getSavingsSnapshot);

// Public, so limited per visitor (each one can send an email).
const limiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many requests from here. Try again in an hour." },
});
router.use(limiter);

// The savings calculator: saves the snapshot for a shareable link, and with
// an email also records the lead (HQ + Klaviyo) and emails the snapshot.
router.post("/savings", createSavingsSnapshot);

/**
 * Email capture on its own (the blog, newsletter sign-up). { email, source, company?, summary?, newsletter?, utm?, website? }
 */
router.post("/lead", async (req, res, next) => {
  try {
    const b = req.body || {};
    if (b.website) return res.status(202).json({ ok: true }); // honeypot
    if (!isEmail(b.email)) return res.status(400).json({ message: "Enter a valid email address" });
    await captureLead(b);
    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
