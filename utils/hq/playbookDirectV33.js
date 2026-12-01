/**
 * Playbook version 33: direct scripts. Say who you are, why you're calling,
 * and ask one clear question. No small talk, no flattery, no pretending to
 * be curious. The offer is the same everywhere: workforce scheduling
 * software that handles call-outs, PTO and time tracking, and sends the
 * schedule to staff, with a 30-day free trial.
 *
 * Every seeded script on the calls campaign, the recap emails and the
 * referral ask is replaced, edited or not; scripts you added yourself stay.
 * Labels keep the words This week looks for (Department head: open,
 * Executive director ·, Group ·, Next facility ·, Recap ·, Voicemail).
 */
const WHAT = "workforce scheduling software that handles call-outs, PTO, time tracking, and sends the schedule to your staff";
const TRIAL = "We're offering a 30-day free trial";

// ── Steps 1 and 2: the front desk, then the department head ────────────────

const CALLS = [
  {
    label: "1. Front desk: ask to be transferred",
    body: [
      "Hi, my name is {Your name} with WiserShifts. Can you please transfer me to the person in charge of building the weekly schedules for your nurses and aides?",
      "[If they ask what it's about:] Scheduling software for your staff.",
      "[If that person isn't in:] What's their name, and is there a direct line or a better time to call?",
      "[Then:] And who builds the schedule for the kitchen?",
      "[Save every name and number on the facility. Tick it with what happened.]",
    ].join("\n\n"),
  },
  {
    label: "2. Department head: open with the offer",
    body: [
      `Hello, my name is {Your name} with WiserShifts. I'm calling to find out if you're in the market for ${WHAT}. ${TRIAL}. Is that something you're interested in?`,
      "[Yes:] Great. What's the best email for you, and what day works for 30 minutes to set it up together?",
      "[Not right now:] Understood. Can I email you the details so you have them?",
      "[No:] Thanks for your time.",
      "[Tick it with what happened. Talked or booked: send the recap today.]",
    ].join("\n\n"),
  },
  {
    label: "3. They say yes: book the setup",
    body: [
      "What's the best email for you? I'll send a calendar invite.",
      "What day this week or next works for 30 minutes?",
      "Before then, send me your current schedule. A photo is fine. I'll have it loaded so we only have to check it.",
      "[Tick it as: Booked the setup.]",
    ].join("\n\n"),
  },
  {
    label: "Voicemail (department head)",
    body: `Hi, my name is {Your name} with WiserShifts. I'm calling to see if you're in the market for ${WHAT}. ${TRIAL}. If you're interested, please call me at [your number]. Again, {Your name} with WiserShifts, [your number].`,
  },
  {
    label: "You got the executive director or administrator",
    body: [
      "Hi, my name is {Your name} with WiserShifts. Can you please transfer me to the person who builds the weekly schedules for your nurses and aides?",
      `[If they ask what it is:] It's ${WHAT}. ${TRIAL}. The person who builds the schedule would be the one using it.`,
      "[Get the department head's name either way.]",
    ].join("\n\n"),
  },
  {
    label: "If they're busy",
    body: "No problem. When's a better time to call back?\n\n[Tick it as: Call back, with that time.]",
  },
  {
    label: "If they say \"we already have a system\"",
    body: "Understood. If it ever stops working for you, we offer a 30-day free trial. Can I email you the details?\n\n[Get the email. Tick it with what happened.]",
  },
  {
    label: "If they say \"we use an agency\"",
    body: `We're not an agency. It's ${WHAT}, so open shifts go to your own staff first. ${TRIAL}. Is that something you're interested in?`,
  },
  {
    label: "If they say \"it's not my decision\"",
    body: "Who makes that decision? [Get the name.] You'd be the one using it, so try it free for 30 days first. If it helps, I'll send them what it did for you.\n\n[Add the decider on the facility.]",
  },
  {
    label: "At the setup: who signs off",
    body: "Who approves software like this at your building? Is it OK if I tell them you're using it?\n\n[Add the decider on the facility.]",
  },
];

// ── Step 3: the executive director, once a department head is in ───────────

const EXECUTIVE = [
  {
    label: "Executive director · 1. Their department head sent you",
    body: [
      "Hi, my name is {Your name} with WiserShifts. [Department head] has been using WiserShifts to build the [nursing / kitchen] schedule here.",
      "I'm calling to see if you'd like to keep it for the building. It's [price] a month. Can I send you a summary of what it's done for them?",
      "[Tick it with what happened. Talked: send the recap today.]",
    ].join("\n\n"),
  },
  {
    label: "Executive director · 2. Nobody sent you: ask for the department head",
    body: "Hi, my name is {Your name} with WiserShifts. Can you please transfer me to the person who builds the weekly schedules for your nurses and aides?\n\n[Get their name. Call them with script 2.]",
  },
  {
    label: "Executive director · If they say \"there's no budget\"",
    body: "Understood. The trial is free for 30 days. If it doesn't save you more than it costs, don't keep it.",
  },
  {
    label: "Executive director · If they say \"call me later\"",
    body: "Sure. When should I call back?\n\n[Tick it as: Call back, with that date.]",
  },
  {
    label: "Executive director · Voicemail",
    body: "Hi, my name is {Your name} with WiserShifts. [Department head] has been using our scheduling software, and I'm calling about keeping it for the building. Please call me at [your number]. Again, {Your name}, [your number].",
  },
];

// ── Growing inside a group ──────────────────────────────────────────────────

const GROUP = [
  {
    label: "Group · 1. A facility already uses it",
    body: [
      "Hi, my name is {Your name} with WiserShifts. [Facility] uses WiserShifts to build their staff schedule.",
      `I'm calling to see if you'd like it at your other facilities. ${TRIAL} for each one. Who builds the schedule at each of them?`,
      "[Get names and facilities. Add them on the group. Tick it with what happened.]",
    ].join("\n\n"),
  },
  {
    label: "Group · 2. Department heads are in at two facilities",
    body: [
      "Hi, my name is {Your name} with WiserShifts. The department heads at [Facility] and [Facility] are using WiserShifts for their schedules.",
      `I'm calling to see if you'd like it across the group. ${TRIAL}. Who builds the schedule at your other facilities?`,
      "[Get names and facilities. Add them on the group. Tick it with what happened.]",
    ].join("\n\n"),
  },
  {
    label: "Group · Voicemail",
    body: "Hi, my name is {Your name} with WiserShifts. [Facility] uses our scheduling software, and I'm calling about your other facilities. Please call me at [your number]. Again, {Your name}, [your number].",
  },
  {
    label: "Group · Recap email",
    subject: "WiserShifts for your other facilities",
    body: "Hi {First name},\n\nThanks for talking today. Next step: I'll call [the person] at [the facility] this week about the 30-day free trial.\n\n{Your name}\nWiserShifts\n[your number]",
  },
];

const NEXT_FACILITY = [
  {
    label: "Next facility · 1. Front desk",
    body: "Hi, my name is {Your name} with WiserShifts. Can you please transfer me to the person in charge of building the weekly schedules for your nurses and aides?\n\n[Not in: get their name and a direct line. Then ask who does the kitchen schedule.]",
  },
  {
    label: "Next facility · 2. Department head",
    body: `Hello, my name is {Your name} with WiserShifts. [Facility] in your group uses our scheduling software. I'm calling to find out if you're in the market for ${WHAT}. ${TRIAL}. Is that something you're interested in?\n\n[Yes: get their email and book 30 minutes to set it up.]`,
  },
  {
    label: "Next facility · Voicemail",
    body: `Hi, my name is {Your name} with WiserShifts. [Facility] in your group uses our scheduling software. I'm calling to see if you're interested in it too. ${TRIAL}. Please call me at [your number]. Again, {Your name}, [your number].`,
  },
];

// ── The recap after a call ──────────────────────────────────────────────────

const RECAPS = [
  {
    label: "Recap · after you talk with a department head",
    subject: "WiserShifts: 30-day free trial",
    body: "Hi {First name},\n\nThanks for talking today. As I mentioned, WiserShifts handles call-outs, PTO, time tracking, and sends the schedule to your staff. The first 30 days are free.\n\nIf you want to start, reply with this week's schedule (a photo is fine) and a time that works for a 30-minute setup.\n\n{Your name}\nWiserShifts\n[your number]",
  },
  {
    label: "Recap · the setup is booked",
    subject: "Your WiserShifts setup on [day]",
    body: "Hi {First name},\n\nWe're set for [day and time]. Before then, send me this week's schedule (a photo or spreadsheet is fine).\n\n{Your name}\nWiserShifts\n[your number]",
  },
  {
    label: "Recap · after you talk with the executive director",
    subject: "WiserShifts at {Building}",
    body: "Hi {First name},\n\nThanks for talking today. Here's what [department head] has been doing with WiserShifts: [hours saved / call-outs covered / overtime caught].\n\nIt's [price] a month for the building. Let me know if you'd like to keep it.\n\n{Your name}\nWiserShifts\n[your number]",
  },
  {
    label: "Reminder · the day before the setup",
    subject: "Tomorrow: your WiserShifts setup",
    body: "Hi {First name},\n\nReminder: your setup is tomorrow at [time]. If you haven't yet, send me this week's schedule.\n\n{Your name}\nWiserShifts\n[your number]",
  },
];

// ── Department heads who use it: ask for referrals ─────────────────────────

const REFERRALS = [
  {
    label: "The ask",
    body: [
      "We have a referral program. If you know department heads at other facilities who could use WiserShifts, they get a free month and you get paid for each one that signs up. Do you want me to set you up?",
      "[Yes: add them as a partner on Partners and send their code. Add any names they give you on the facility with \"Referred by (name)\" in the notes.]",
    ].join("\n\n"),
  },
  {
    label: "A text they can forward",
    body: "I use WiserShifts for our staff schedule. It handles call-outs, PTO and time tracking. Use my code [CODE] for an extra free month: [signup link].",
  },
  {
    label: "Calling the person they referred",
    body: `Hello, my name is {Your name} with WiserShifts. [Referrer] at [their facility] gave me your name. I'm calling to find out if you're in the market for ${WHAT}. ${TRIAL}. Is that something you're interested in?`,
  },
];

const CALL_STEPS = [
  "One list, every facility at its own step. Call-backs and retries are mixed in on the day they're due.",
  "Step 1, the front desk: ask to be transferred to whoever builds the weekly schedules for the nurses and aides. Get their name and direct line, and who does the kitchen schedule.",
  "Step 2, the department head (DON, staffing coordinator, dietary manager): say who you are, what it is, the 30-day free trial, and ask if they're interested. Yes: book a 30-minute setup.",
  "Step 3, the executive director: they show up once a department head is in. Say which department head is using it and ask if they want to keep it.",
  "Talked or booked: send the recap the same day.",
  "No number on file? Look it up on their website or Google and save it first.",
];

const PLAYS = {
  "calls-front-desk": [...CALLS, ...EXECUTIVE, ...GROUP, ...NEXT_FACILITY],
  "email-recaps": RECAPS,
  "calls-champion-referrals": REFERRALS,
};

module.exports = { PLAYS, CALL_STEPS, CALLS, EXECUTIVE, GROUP, NEXT_FACILITY, RECAPS, REFERRALS };
