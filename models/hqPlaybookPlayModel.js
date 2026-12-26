const mongoose = require("mongoose");

/**
 * HQ playbook: one play (who it's for, the channel, the steps and scripts, a
 * weekly target). The scoreboard counts what's been done against the target:
 * touches logged with this play, content published for it, or calculator
 * emails / signups (countsFrom).
 */
const scriptSchema = new mongoose.Schema(
  {
    label: { type: String, trim: true, default: "" },
    subject: { type: String, trim: true, default: "" },
    body: { type: String, default: "" },
  },
  { _id: false },
);

const hqPlaybookPlaySchema = new mongoose.Schema(
  {
    order: { type: Number, default: 0 },
    seedKey: { type: String, default: null },
    title: { type: String, required: true, trim: true },
    // Which motion it belongs to: we reach out, they come to us, or customers.
    motion: { type: String, enum: ["outbound", "inbound", "customers", ""], default: "" },
    // The other ways to sort it: free or paid, cold or warm, new prospects or existing customers.
    cost: { type: String, enum: ["free", "paid", ""], default: "" },
    warmth: { type: String, enum: ["cold", "warm", ""], default: "" },
    reaches: { type: String, enum: ["new", "existing", ""], default: "" },
    channel: { type: String, enum: ["calls", "email", "linkedin", "newsletter", "youtube", "blog", "facebook", "search", "other"], default: "other" },
    audience: { type: [String], default: [] }, // scheduler | director | operator
    who: { type: String, default: "" },
    goal: { type: String, default: "" },
    when: { type: String, default: "" },
    steps: { type: [String], default: [] },
    scripts: { type: [scriptSchema], default: [] },
    // Cold email: days after the first email to send each follow-up ([4, 9] = email 2 on day 4, email 3 on day 9).
    followUps: { type: [Number], default: [] },
    volume: { type: String, default: "" },
    weeklyTarget: { type: Number, default: null },
    targetUnit: { type: String, default: "" },
    countsFrom: { type: String, enum: ["activities", "content", "leads", "signups", "none"], default: "activities" },
    measure: { type: String, default: "" },
    active: { type: Boolean, default: true },
    // Retired plays: off and out of the menus; their history stays.
    archived: { type: Boolean, default: false },
    // false: no new people are put on its list; sequences already started still get their follow-ups.
    startNew: { type: Boolean, default: true },
  },
  { timestamps: true },
);

hqPlaybookPlaySchema.index({ order: 1 });
hqPlaybookPlaySchema.index({ seedKey: 1 }, { unique: true, partialFilterExpression: { seedKey: { $type: "string" } } });

module.exports = mongoose.model("HqPlaybookPlay", hqPlaybookPlaySchema);
