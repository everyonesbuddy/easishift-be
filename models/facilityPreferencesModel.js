const mongoose = require("mongoose");

/**
 * FacilityPreferences — one document per tenant.
 *
 * Used by the auto-generate engine to apply facility-level scheduling
 * policy on top of individual staff preferences.
 */
const facilityPreferencesSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Tenant",
      required: true,
      unique: true, // one config per facility
      index: true,
    },

    // ─── SCHEDULING PATTERN ─────────────────────────────────────────────────
    /**
     * Scheduling style used as ranking guidance during auto-generate.
     *
     * Supported values:
     *   "balance"      — default fully fairness-based mode
     *   "4_on_4_off"   — prefers building 4-day work blocks
     *   "2_2_3"        — prefers short 2-3 day blocks
     *   "panama"       — prefers short 2-3 day blocks across a 2-week rhythm
     *   "fixed_5_2"    — prefers weekday-heavy 5-on/2-off scheduling
     *   "rotating_3"   — prefers 3 assigned days per week with spacing
     *   "custom"       — no extra pattern steering beyond fairness
     */
    schedulingPattern: {
      type: String,
      enum: [
        "balance",
        "4_on_4_off",
        "2_2_3",
        "panama",
        "fixed_5_2",
        "rotating_3",
        "custom",
      ],
      default: "balance",
    },

    // ─── WORKLOAD SIGNALS ────────────────────────────────────────────────────
    /**
     * Weekly hour threshold used to start flagging projected overtime
     * in ranking metrics (not a hard assignment blocker).
     */
    weeklyOvertimeThresholdHours: {
      type: Number,
      default: 40,
      min: 1,
    },

    // ─── FAIRNESS & DISTRIBUTION ─────────────────────────────────────────────
    /**
     * How many days back to look when calculating recent workload fairness.
     * Higher = more historical context; lower = more responsive to recent changes.
     */
    fairnessLookbackDays: {
      type: Number,
      default: 28,
      min: 7,
      max: 90,
    },

    // ─── NOTIFICATIONS ───────────────────────────────────────────────────────
    /**
     * How many hours before a shift starts that staff receive a reminder.
     */
    shiftReminderLeadHours: {
      type: Number,
      default: 24,
      min: 1,
    },

    // Which shifts get a reminder text: "smart" = the first shift back after a day off
    // (people working in a row already know), "all" = every shift, "off" = none.
    shiftReminderMode: {
      type: String,
      enum: ["smart", "all", "off"],
      default: "smart",
    },

    /**
     * Whether the facility wants staff notified when a new open coverage
     * slot is posted (opt-in broadcast).
     */
    notifyStaffOnCoveragePost: {
      type: Boolean,
      default: false,
    },

    /**
     * Staff must enter a 4-digit PIN the first time they open their
     * personal link on each phone or computer.
     */
    staffLinkPinRequired: {
      type: Boolean,
      default: false,
    },

    /**
     * IANA timezone for local facility scheduling definitions.
     * Examples: "America/Chicago", "Europe/London".
     */
    facilityTimezone: {
      type: String,
      default: "UTC",
      trim: true,
    },

    /**
     * True only once an admin explicitly saves a timezone. Distinguishes
     * "never configured" from "admin deliberately chose UTC".
     */
    facilityTimezoneConfirmed: {
      type: Boolean,
      default: false,
    },

    /**
     * First day of the scheduling week: 0 = Sunday ... 6 = Saturday.
     */
    weekStartsOn: {
      type: Number,
      min: 0,
      max: 6,
      default: 0,
    },

    /**
     * Roles whose overtime week starts on a different day than the building's,
     * e.g. [{ roles: ["cook", "server"], weekStartsOn: 4 }] for dining
     * Thursday to Wednesday. The schedule still shows the building's week;
     * hours and overtime for these roles follow their own week.
     */
    roleWeekStarts: {
      type: [
        {
          _id: false,
          roles: { type: [String], default: [] },
          weekStartsOn: { type: Number, min: 0, max: 6, required: true },
        },
      ],
      default: [],
    },

    /** Every change to role workweeks: who, when, before and after (newest last; the last 50 are kept). */
    roleWeekStartsHistory: {
      type: [
        {
          _id: false,
          at: { type: Date, default: Date.now },
          byId: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
          byName: { type: String, default: "" },
          from: { type: mongoose.Schema.Types.Mixed, default: [] },
          to: { type: mongoose.Schema.Types.Mixed, default: [] },
        },
      ],
      default: [],
    },

    /**
     * Call-out texts skip people the extra shift would push into overtime.
     */
    excludeOvertimeOnCallout: {
      type: Boolean,
      default: true,
    },

    // ─── FACILITY TAXONOMY ──────────────────────────────────────────────────
    /**
     * Role families the facility uses. Keep these as base roles only
     * (for example, receptionist instead of al_receptionist).
     */
    roleFamilies: {
      type: [String],
      default: [],
    },

    /**
     * Facility areas / units such as al, il, mc, or tenant-defined units.
     * Stored lowercase snake_case.
     */
    unitAreas: {
      type: [String],
      default: [],
    },

    /**
     * Shift types used by the facility. Default day/evening/night, but the
     * admin can add more custom shift buckets.
     */
    shiftTypes: {
      type: [String],
      default: ["day", "evening", "night"],
    },

    /**
     * Shift type definitions with one or more local-time slots per type.
     *
     * Example:
     * [
     *   {
     *     key: "day",
     *     label: "Day",
     *     timeSlots: [
     *       { tag: "day_am", label: "Day AM", startLocalTime: "07:00", endLocalTime: "11:00" }
     *     ]
     *   }
     * ]
     */
    shiftTypeDefinitions: {
      type: [
        {
          key: {
            type: String,
            required: true,
            lowercase: true,
            trim: true,
          },
          label: {
            type: String,
            default: null,
            trim: true,
          },
          timeSlots: {
            type: [
              {
                tag: {
                  type: String,
                  required: true,
                  lowercase: true,
                  trim: true,
                },
                label: {
                  type: String,
                  default: null,
                  trim: true,
                },
                startLocalTime: {
                  type: String,
                  required: true,
                  match: /^([01]\d|2[0-3]):[0-5]\d$/,
                },
                endLocalTime: {
                  type: String,
                  required: true,
                  match: /^([01]\d|2[0-3]):[0-5]\d$/,
                },
                spansOvernight: {
                  type: Boolean,
                  default: false,
                },
              },
            ],
            default: [],
          },
        },
      ],
      default: [],
    },

    /**
     * Certification / skill tags available in this tenant.
     */
    certificationTags: {
      type: [String],
      default: [],
    },

    // ─── INDUSTRY ────────────────────────────────────────────────────────────
    /**
     * care (healthcare, senior living) or public_safety (police, 911, fire).
     * Sets the words and menu in the app and which features start on.
     * Set from the setup facility type; changeable in Facility Preferences.
     */
    industry: {
      type: String,
      enum: ["care", "public_safety"],
      default: "care",
    },

    // ─── OVERTIME ────────────────────────────────────────────────────────────
    overtime: {
      // Tag overtime shifts with a code (Voluntary, Mandatory, ...).
      codesEnabled: { type: Boolean, default: false },
      codes: { type: [String], default: [] },
      // Open-shift pickups by these roles wait for a supervisor's approval;
      // everyone else's are assigned right away.
      approvalRoles: { type: [String], default: [] },
    },

    // ─── SPECIAL ASSIGNMENTS ─────────────────────────────────────────────────
    // A temporary assignment that replaces someone's regular shifts for a period.
    specialAssignments: {
      enabled: { type: Boolean, default: false },
    },

    // ─── BIDDING ─────────────────────────────────────────────────────────────
    /**
     * Shift and vacation bidding (police / public safety). Off by default;
     * the Police / public safety setup type turns it on. When off, the
     * Bidding menu is hidden and the bidding endpoints refuse requests.
     */
    bidding: {
      enabled: { type: Boolean, default: false },
    },

    // ─── TIME TRACKING ───────────────────────────────────────────────────────
    /**
     * Optional tenant-level time tracking configuration.
     * When disabled, clock-in/clock-out endpoints reject requests.
     */
    timeTracking: {
      enabled: {
        type: Boolean,
        default: false,
      },
      mode: {
        type: String,
        enum: ["open", "geofence"],
        default: "open",
      },
      geofence: {
        address: {
          type: String,
          trim: true,
          default: "",
        },
        latitude: {
          type: Number,
          min: -90,
          max: 90,
          default: null,
        },
        longitude: {
          type: Number,
          min: -180,
          max: 180,
          default: null,
        },
        radiusMeters: {
          type: Number,
          min: 1,
          max: 5000,
          default: 150,
        },
        maxAccuracyMeters: {
          type: Number,
          min: 1,
          max: 500,
          default: 50,
        },
      },
      requireScheduleMatch: {
        type: Boolean,
        default: true,
      },
      clockInGraceMinutes: {
        type: Number,
        default: 15,
        min: 0,
      },
      clockOutGraceMinutes: {
        type: Number,
        default: 30,
        min: 0,
      },
      roundingMinutes: {
        type: Number,
        default: 0,
        enum: [0, 5, 6, 10, 15],
      },
      autoCloseOpenBreakOnClockOut: {
        type: Boolean,
        default: true,
      },
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model(
  "FacilityPreferences",
  facilityPreferencesSchema,
);
