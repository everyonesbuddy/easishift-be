/**
 * Playbook version 26: one calls list. Every building moves through the
 * same calls: the front desk (step 1), a department head (step 2), then the
 * executive director once a department head is in (step 3). Call-backs and
 * retries for any of them are mixed in on the day they're due. So the
 * executive director campaign stops being its own list: its scripts move
 * onto the calls campaign, and the campaign itself is turned off. Cold
 * email to companies with several buildings stops taking new people (the
 * emails already started still get their follow-ups); groups are worked
 * building by building instead.
 */
const v16 = require("./playbookNamesV16");
const v24 = require("./playbookChampionsV24");
const v25 = require("./playbookFrontDeskV25");
const { NOT_AGENCY } = require("./playbookScriptsV13");

const TITLE = "Calls (reach a department head)";

const STEPS = [
  "One list, every building at its own step: executive directors where a department head is in come first, then department heads we have a name for, then front desks. Call-backs and retries are mixed in on the day they're due.",
  "Step 1, the front desk: no number on file? Look it up on their website or Google, save it on the to-do, then call. Ask who builds the schedule for the nurses and aides, and for the kitchen.",
  "If the executive director or administrator picks up first: don't pitch. Ask to be transferred to the department head.",
  "Step 2, the department head (DON, staffing coordinator, dietary manager): offer a free setup of next week's schedule and book it before you hang up. Add them on Leaders & contacts with their email.",
  "At the setup, ask who signs off and whether you can say they sent you.",
  "Step 3, the executive director: they show up here once a department head talked with you, booked a setup or replied. Lead with that department head's name.",
  "Buildings in a group are called one by one, each at its own step. A placeholder (\"… · Facility 2\") means find the building first: rename it and add its number.",
  `Say once on every call: "${NOT_AGENCY}"`,
];

// The executive director scripts, renamed so the calls list can pick them for a step-3 row.
const EXECUTIVE_SCRIPTS = v24.EXECUTIVE.map((s) => ({ ...s, label: `Executive director · ${s.label}` }));

const FROM = {
  title: ["Front desk to scheduler, free setup", v16.CAMPAIGNS["calls-front-desk"].title, v24.PLAY_TEXT["calls-front-desk"].title.to, v25.PLAY_TEXT["calls-front-desk"].title.to],
  steps: [v16.CAMPAIGNS["calls-front-desk"].steps, v24.FRONT_DESK_STEPS, v25.FRONT_DESK_STEPS],
};

const TURN_OFF = ["calls-leadership"];
const STOP_NEW = ["email-operator"];

module.exports = { TITLE, STEPS, EXECUTIVE_SCRIPTS, FROM, TURN_OFF, STOP_NEW };
