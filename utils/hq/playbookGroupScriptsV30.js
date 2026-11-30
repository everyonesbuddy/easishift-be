/**
 * Playbook version 30: step 4, the group. The calls campaign carries a
 * script for the group conversation (opened from This week's Groups block):
 * one for when a facility in the group pays, one for when department heads
 * are in at two or more of its facilities, a voicemail and the recap email.
 */
const GROUP_SCRIPTS = [
  {
    label: "Group · 1. A facility already uses it",
    body: [
      "Hi {First name}, it's {Your name} from WiserShifts. [Facility] has been building their schedule with us since [month]: [what it's done for them, in their words: call-outs covered, time saved on the schedule].",
      "I wanted to ask how you'd feel about the same for {Building}'s other buildings.",
      "Who builds the schedule at each of them? I'd set up the next one free with that person, the same way we did at [Facility].",
      "[Get names and buildings. Add them on the group's facilities. Tick it as Talked or Booked.]",
    ].join("\n\n"),
  },
  {
    label: "Group · 2. Department heads are in at two facilities",
    body: [
      "Hi {First name}, it's {Your name} from WiserShifts. I've been working with [department head] at [Facility] and [department head] at [Facility] on their schedules.",
      "Rather than go building by building, would it help to look at it for the group? I can show you what they're seeing, and set up the others free with whoever builds their schedules.",
      "[Listen. Get the next building and its scheduler. Tick it as Talked or Booked.]",
    ].join("\n\n"),
  },
  {
    label: "Group · Voicemail",
    body: "Hi {First name}, this is {Your name} from WiserShifts. [Facility] has been using us for their schedule, and I'd love two minutes about {Building}'s other buildings. My number is [your number]. Thanks!",
  },
  {
    label: "Group · Recap email",
    subject: "{Building}: WiserShifts at [Facility], and the next building",
    body: "Hi {First name},\n\nThanks for your time today. As we talked about, [Facility] has been [what it's done for them].\n\nNext: [the building and the person], set up free the same way. I'll reach out to them this week and keep you posted.\n\n{Your name}\nWiserShifts",
  },
];

module.exports = { GROUP_SCRIPTS };
