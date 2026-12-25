const mongoose = require("mongoose");

/**
 * A saved savings snapshot: the five inputs behind a shareable link
 * (wisershifts.com/savings/<code>). The numbers are worked out again from
 * the inputs each time it's opened, so the page and the link always agree.
 */
const savingsSnapshotSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true },
    inputs: {
      locations: Number,
      people: Number,
      hourlyPay: Number,
      overtimePercent: Number,
      agencyHoursPerWeek: Number,
    },
    company: { type: String, trim: true, default: "" },
    email: { type: String, trim: true, lowercase: true, default: "" }, // never sent back on the public link
    utm: { type: Object, default: null },
    views: { type: Number, default: 0 },
    lastViewedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

module.exports = mongoose.model("SavingsSnapshot", savingsSnapshotSchema);
