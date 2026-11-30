/**
 * Playbook version 32: growing inside a group. Calling another facility in a
 * group we're already in (Silver Comet is in; now Oak Hall): the front desk,
 * then its department head, leading with the facility that's in. On the
 * calls campaign, opened from This week's "Grow inside a group".
 */
const SISTER_SCRIPTS = [
  {
    label: "Next facility · 1. Front desk",
    body: [
      "Hi, this is {Your name} with WiserShifts. We work with [Facility], your sister community, on their staff schedule.",
      "Who builds the schedule there: your DON, or a staffing coordinator? Could you put me through, or give me their name and the best time to reach them?",
      "[Get the name and title. Save them on the facility. Tick it with what happened.]",
    ].join("\n\n"),
  },
  {
    label: "Next facility · 2. Department head",
    body: [
      "Hi {First name}, it's {Your name} from WiserShifts. [Department head] at [Facility] uses us to build their schedule: [what it's done for them, in their words].",
      "Since you're part of the same group, I wanted to offer you the same thing: I'll set your schedule up with you, free, in about 20 minutes. Would this week or next work better?",
      "[Book the setup, or get a call-back day. Tick it with what happened.]",
    ].join("\n\n"),
  },
  {
    label: "Next facility · Voicemail",
    body: "Hi {First name}, this is {Your name} from WiserShifts. We build the staff schedule with [Facility], your sister community, and I'd love to set yours up the same way, free. My number is [your number]. Thanks!",
  },
];

module.exports = { SISTER_SCRIPTS };
