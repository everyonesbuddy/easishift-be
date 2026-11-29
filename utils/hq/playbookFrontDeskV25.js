/**
 * Playbook version 25: front desk first. The two call campaigns are named
 * for the order they run in: every building starts with "Call the front
 * desk", and the executive director campaign only lists people at buildings
 * where a department head is in (talked, booked a setup or replied). Cold
 * email to executive directors pauses; they come through the department head.
 */
const v24 = require("./playbookChampionsV24");
const { NOT_AGENCY } = require("./playbookScriptsV13");

const FRONT_DESK_STEPS = [
  "No number on file? Look up the front desk on their website or Google, save it on the to-do, then call.",
  "Call the main line and ask who builds the schedule for the nurses and aides, and for the kitchen.",
  "Ask for the director of nursing, the staffing coordinator or the dietary manager by name. Get direct lines and emails.",
  "If the executive director or administrator picks up, ask them to pass you to that person (script 2). Don't pitch them on a first call.",
  "Offer the department head a free setup of next week's schedule, and book it before you hang up.",
  "Add every department head you reach on Leaders & contacts with their email, and keep in touch: their setup, their first weeks.",
  "At the setup, ask who signs off and whether you can say they sent you. Their executive director then shows up on the executive director list.",
  `Say once on every call: "${NOT_AGENCY}"`,
];

const EXECUTIVE_STEPS = [
  "The list only has executive directors at buildings where a department head is in (talked, booked a setup or replied). Lead with that department head's name (script 1).",
  "If an executive director picks up on a front-desk call: don't pitch. Ask who builds the schedule and to be transferred (script 2).",
  "If they want it for themselves, offer the one-page summary, then get the schedule from the department head (script 3).",
  "They care about the bottom line: overtime, agency hours, inspections. Bring numbers from their own building.",
  `Say once on every call: "${NOT_AGENCY}"`,
];

// Each field changes only while it still says what we seeded before (yours stays).
const PLAY_TEXT = {
  "calls-front-desk": {
    title: { from: ["Front desk to scheduler, free setup", v24.PLAY_TEXT["calls-front-desk"].title.to], to: "Call the front desk: reach a department head (DON, dietary manager, staffing coordinator)" },
    steps: { from: [v24.FRONT_DESK_STEPS], to: FRONT_DESK_STEPS },
  },
  "calls-leadership": {
    title: { from: ["The leadership follow-up call", v24.PLAY_TEXT["calls-leadership"].title.to], to: "Executive director: after a department head is in" },
    when: { from: [v24.PLAY_TEXT["calls-leadership"].when.to], to: "Only after a department head at the building talked with you, booked a setup or replied. This week lists them then, with what the department head did." },
    steps: { from: [v24.EXECUTIVE_STEPS], to: EXECUTIVE_STEPS },
  },
};

// Cold email to executive directors pauses (turn it back on any time on its campaign).
const PAUSE = ["email-hprd"];

module.exports = { PLAY_TEXT, PAUSE, FRONT_DESK_STEPS, EXECUTIVE_STEPS };
