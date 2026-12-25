const mongoose = require("mongoose");

/**
 * HQ: this week's checklist, one per week (Monday's date). Made the first
 * time the week is opened so it stays put all week; refills only add.
 */
const todoSchema = new mongoose.Schema({
  playId: { type: mongoose.Schema.Types.ObjectId, ref: "HqPlaybookPlay", default: null },
  kind: { type: String, enum: ["facility", "contact", "content", "task", "check", "fbgroup", "fbperson"] /* fb*: old weeks only */, required: true },
  stage: { type: String, default: "" }, // the calls list: front_desk, department_head or executive
  action: { type: String, default: "" }, // Facebook: the step (join, admin, offer, answer, message…)
  // Follow-ups: which email in the sequence, why it is on the list ("Email 2 · day 4", "Call back"), and a key so it is added once.
  step: { type: Number, default: null },
  reason: { type: String, default: "" },
  fkey: { type: String, default: "" },
  url: { type: String, default: "" },
  refId: { type: mongoose.Schema.Types.ObjectId, default: null }, // the facility, person or content piece (a weekly check: its play)
  facilityId: { type: mongoose.Schema.Types.ObjectId, ref: "HqFacility", default: null },
  title: { type: String, default: "" },
  detail: { type: String, default: "" },
  phone: { type: String, default: "" },
  email: { type: String, default: "" },
  day: { type: Number, min: 0, max: 6, default: null }, // 0 = Monday; null = any day this week
  done: { type: Boolean, default: false }, // tasks; other kinds are read from what was logged or published
  doneAt: { type: Date, default: null },
  activityId: { type: mongoose.Schema.Types.ObjectId, ref: "HqActivity", default: null }, // the touch a tick logged
  prevStatus: { type: String, default: "" }, // a content piece's status before the tick, for undo
  prevLastCall: { type: Date, default: null },
  prevFacility: { type: Object, default: null },
  prevLeft: { type: Object, default: null }, // before "no longer works there": the contact's leftAt or the building's scheduler, for undo // the facility's next date, next step and stage before a call outcome changed them
  added: { type: Boolean, default: false }, // added by hand or ticked from "more"
});

const hqWeekPlanSchema = new mongoose.Schema(
  {
    weekKey: { type: String, required: true, unique: true },
    items: { type: [todoSchema], default: [] },
    removed: { type: [String], default: [] }, // refIds taken off the list (refills don't bring them back)
  },
  { timestamps: true },
);

module.exports = mongoose.model("HqWeekPlan", hqWeekPlanSchema);
