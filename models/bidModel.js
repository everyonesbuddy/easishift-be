// models/bidModel.js
const mongoose = require("mongoose");

/**
 * A bid: staff pick from a set of slots one at a time, in a priority order
 * the administrator sets (seniority date, rank, badge number, or by hand).
 *
 *  - kind "shift": slots are watches / lines / assignments (e.g. "Watch I ·
 *    days, 4x10"). Each person picks one.
 *  - kind "vacation": slots are vacation periods (e.g. "Week of Jul 6") with
 *    how many people can be off. Each person picks up to picksPerPerson,
 *    one per turn (round by round). Publishing makes approved time off.
 */
const slotSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    detail: { type: String, default: "", trim: true },
    capacity: { type: Number, required: true, min: 1 },
    // Vacation slots: the days off this slot covers (facility dates, YYYY-MM-DD).
    startDate: { type: String, default: null },
    endDate: { type: String, default: null },
    color: { type: String, default: null },
    // Shift slots: what goes on the roster when results are published.
    // The watch (a shift from Facility Preferences), the days it works
    // (0 = Sunday) and the role (blank = each person's own role).
    shiftType: { type: String, default: null },
    shiftTag: { type: String, default: null },
    daysOfWeek: { type: [Number], default: [] },
    role: { type: String, default: null },
  },
  { _id: true },
);

const participantSchema = new mongoose.Schema(
  {
    staffId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    position: { type: Number, required: true },
    // waiting -> picking -> picked (or skipped when their time runs out / they pass)
    status: {
      type: String,
      enum: ["waiting", "picking", "picked", "skipped", "done"],
      default: "waiting",
    },
    picks: {
      type: [
        new mongoose.Schema(
          {
            slotId: { type: mongoose.Schema.Types.ObjectId, required: true },
            round: { type: Number, default: 1 },
            at: { type: Date, default: Date.now },
            // Who made the pick: null = the person themselves.
            byUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    turnStartedAt: { type: Date, default: null },
    notifiedAt: { type: Date, default: null },
  },
  { _id: false },
);

const bidSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: "Tenant", required: true, index: true },
    kind: { type: String, enum: ["shift", "vacation"], required: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: "", trim: true },
    status: {
      type: String,
      enum: ["draft", "open", "closed", "published"],
      default: "draft",
      index: true,
    },
    // Priority rule: keys applied in order. "manual" keeps the order as saved.
    rule: {
      order: {
        type: [String],
        enum: ["seniority", "rank", "badge", "name"],
        default: ["seniority", "badge"],
      },
      manual: { type: Boolean, default: false },
    },
    // Minutes each person has on their turn before they're skipped.
    turnMinutes: { type: Number, default: 240, min: 5 },
    // Vacation: how many slots each person may take (one per round).
    picksPerPerson: { type: Number, default: 1, min: 1 },
    round: { type: Number, default: 1 },
    slots: { type: [slotSchema], default: [] },
    participants: { type: [participantSchema], default: [] },
    closesAt: { type: Date, default: null },
    // Shift bids: the period the roster covers (YYYY-MM-DD, facility dates).
    rosterStart: { type: String, default: null },
    rosterEnd: { type: String, default: null },
    roster: {
      builtAt: { type: Date, default: null },
      created: { type: Number, default: 0 },
      skipped: { type: Number, default: 0 },
      // Who was left off the roster, which day and why (first 500).
      skippedList: {
        type: [
          {
            _id: false,
            staffId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
            dateKey: String,
            reason: { type: String, enum: ["time_off", "already_working", "no_shift_time"] },
          },
        ],
        default: [],
      },
    },
    // Vacation bids: shifts the person came off because they won that time
    // off (first 500).
    removedShifts: {
      type: [
        {
          _id: false,
          staffId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
          role: String,
          shiftType: String,
          startTime: Date,
          endTime: Date,
        },
      ],
      default: [],
    },
    openedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },
    publishedAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    // Audit trail: every change to picks and order.
    history: {
      type: [
        new mongoose.Schema(
          {
            at: { type: Date, default: Date.now },
            byUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
            staffId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
            action: { type: String, required: true },
            note: { type: String, default: "" },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("Bid", bidSchema);
