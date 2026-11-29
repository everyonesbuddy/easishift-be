/**
 * Playbook version 24: champions first.
 *
 * The people who use WiserShifts, and want it, are the department heads who
 * build the schedule every week: the director of nursing, the staffing
 * coordinator, the dietary manager, the housekeeping supervisor. The
 * executive director or administrator signs off, mostly on the bottom line,
 * and says yes faster when one of their own department heads is asking.
 *
 * So every call aims at a department head first. An executive director
 * reached cold is asked to pass us to that person; an executive director
 * reached through a department head hears their name first. And department
 * heads who like it are asked for their peers at other buildings.
 */
const { NOT_AGENCY } = require("./playbookScriptsV13");

const DEPT = "director of nursing, staffing coordinator or dietary manager";

// ── The front-desk call: find the department head ──────────────────────────

const FRONT_DESK = [
  {
    label: "1. Front desk: find the department heads",
    body: [
      "Hi, this is {Your name} with WiserShifts. Who builds the weekly schedule for your nurses and aides?",
      "[They tell you.] Thanks. And who does the kitchen schedule, your dietary manager?",
      "Is [name] around right now?",
      "[If not:] No problem. When's a good time to catch them? Do they have a direct line or an email?",
      "[Write down every name and title. The DON, staffing coordinator and dietary manager are who you want. Tick it as: Call back, with the time they gave.]",
    ].join("\n\n"),
  },
  {
    label: "2. You got the executive director or administrator",
    body: [
      "[On a first call, don't pitch them. Ask to be passed to the person who'll use it.]",
      `Hi {First name}, this is {Your name} with WiserShifts. We make scheduling software for nursing homes and assisted living. The person I'd really like to talk with is whoever builds your weekly schedule: your ${DEPT}. They'd know in two minutes whether this helps. Could you transfer me, or who should I ask for?`,
      "[If they ask what it is:] Your staff get the schedule on their phones, and when someone calls out, the open shift goes to everyone who can take it, without the overtime. I'd like to set up next week with your team for free.",
      "[If they want to hear more themselves, that's great: go to \"Executive director call\". But still get the department head's name.]",
    ].join("\n\n"),
  },
  {
    label: "3. Department head: open with a question",
    body: [
      "Hi [name], this is {Your name}. I make a scheduling app for nursing homes and assisted living. Can I ask you one quick thing?",
      "How long does next week's schedule take you?",
      "[Listen. Then:] What's the hardest part: call-outs, people asking for days off, or filling the weekends?",
      "[Listen. Repeat back what they said in a few words, so they know you heard it.]",
    ].join("\n\n"),
  },
  {
    label: "4. Department head: the offer",
    body: [
      "Here's what I'd like to do. Send me your current schedule. A photo of the paper one is fine.",
      "I'll set up next week for your team in WiserShifts, free. Then we go over it together for 30 minutes.",
      "Your staff get their schedule on their phones. When someone calls out, you send the open shift to everyone who can take it, and you see who'd go into overtime before you pick.",
      "You'd be the one using it, so you'd know fast if it's worth keeping. Want to try it for next week?",
    ].join("\n\n"),
  },
  {
    label: "5. They say yes: book it",
    body: [
      "Great. Two quick things:",
      "1. What's the best email for you? I'll send a calendar invite.\n2. What day this week or next works for 30 minutes?",
      "Before then, send me whatever you use now. I'll have it set up so we're just checking it together.",
      "[Tick it as: Booked the setup. Send \"After the call\" right away.]",
    ].join("\n\n"),
  },
  {
    label: "6. They're busy",
    body: "No problem at all. When's better, later today or tomorrow? I'll call back then. It's two minutes.\n\n[Tick it as: Call back, with that time.]",
  },
  {
    label: "7. They're not sure",
    body: "Makes sense. Can I email you our free weekly schedule template and a short page on how the setup works? I'll check in Thursday and you can tell me if it's worth 30 minutes.\n\n[Get their email. Tick it as: Call back, Thursday.]",
  },
  {
    label: "If they say \"it's not my decision\"",
    body: [
      "That's normal. Your administrator signs off, but you're the one who'd use it every day, so your opinion is the one they'll ask for.",
      "Try it free with your team first. If it helps, I'll put together one page you can show them: the hours you saved and the call-outs you covered. Who would that go to?",
      "[Get the name. Add them on Leaders & contacts with \"Referred by [department head]\" in the notes.]",
    ].join("\n\n"),
  },
  {
    label: "If they say \"we already have a system\"",
    body: "That makes sense, most places do. Can I ask: when someone calls out at 5 in the morning, how do you find a replacement?\n\n[Listen. If it's phone calls and texts one by one:] That's the part we make faster. If it ever gets painful, the free setup is there. What's the best email for a one-page overview?",
  },
  {
    label: "If they say \"we use an agency\"",
    body: `Got it. ${NOT_AGENCY} When a shift opens up, it goes to your own staff first, so the agency becomes the backup instead of the plan. Would that be worth a look?`,
  },
  {
    label: "Voicemail (for the department head)",
    body: `Hi [name], this is {Your name} from WiserShifts. I'm calling for whoever builds the weekly schedule. I'd like to set up next week with you, free, so your staff get it on their phones and call-outs are easier to cover. My number is [your number]. Again, {Your name}, WiserShifts. Thanks!`,
  },
  {
    label: "After the call: email them",
    subject: "Next week's schedule at {Building}",
    body: "Hi [name],\n\nThanks for your time today. As promised: [the template / the invite for (day and time)].\n\nIf it's easier, just reply with this week's schedule (a photo is fine) and I'll have it set up before we talk.\n\n{Your name}\nWiserShifts",
  },
  {
    label: "At the setup: who signs off",
    body: [
      "Before we finish: if this works for your team, who approves something like this? Your administrator, or someone at a regional office?",
      "What do they care about most: overtime, agency costs, being ready for inspections?",
      "When it's time, is it OK if I tell them you sent me? Or would you rather show them yourself first?",
      "[Add the decider on Leaders & contacts, with \"Referred by [department head]\" in the notes. Call them with \"Executive director call\", script 1, once the department head has used it for two weeks.]",
    ].join("\n\n"),
  },
];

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

// ── The executive director call: through the department head ───────────────

const EXECUTIVE = [
  {
    label: "1. Their department head sent you",
    body: [
      "[Use this when HQ shows a department head at this building who's using WiserShifts or said you could call. Check the notes for their name.]",
      "Hi {First name}, it's {Your name} from WiserShifts. [Department head's name] has been building the [nursing / kitchen] schedule with us and suggested I call you.",
      "[Name] has been [covering call-outs from their phone / cutting the time on the schedule / catching overtime before it happens]. I put the numbers on one page. Can I send it over?",
      "[If yes:] It's free to keep trying. When it's time to decide, it's [price] a month for the building. What would you want to see before then?",
      "[Tick it as: Booked or Call back. Send the page the same day.]",
    ].join("\n\n"),
  },
  {
    label: "2. First call, nobody sent you: ask for the department head",
    body: [
      `Hi {First name}, it's {Your name} from WiserShifts. We make scheduling software for nursing homes and assisted living. I'm actually trying to reach whoever builds your weekly schedule: your ${DEPT}. Who would that be?`,
      "[They tell you.] Thanks. Could you transfer me, or is there a better time to catch them?",
      "[If they want to know what it is: give one line (staff get the schedule on their phones, call-outs covered without overtime), then ask again who builds the schedule.]",
      "[Add the department head on Leaders & contacts and call them with \"Front desk to department head\", script 3.]",
    ].join("\n\n"),
  },
  {
    label: "3. They want it for themselves: the one-page summary",
    body: [
      "How do you find out about overtime today: before payroll, or after?",
      "[Listen. Then:] If your team sends me one week of the schedule, I'll send back one page: the overtime that was building up, and how many staff hours you scheduled for each resident each day. It's free. Who should I get the schedule from?",
      "[The answer is your department head. Call them next, and say the executive director asked.]",
    ].join("\n\n"),
  },
  {
    label: "If they say \"there's no budget\"",
    body: "Understood. Trying it is free, and your team keeps using it while you decide. If it shows overtime you can cut, that pays for it. Can I set it up with [department head]?",
  },
  {
    label: "If they say \"call me next quarter\"",
    body: "Will do. Which week is best? In the meantime, would you mind if I set up a free week with [department head], so you have real numbers when we talk?\n\n[Tick it as: Call back, with that date.]",
  },
  {
    label: "Voicemail (for the executive director)",
    body: "Hi {First name}, this is {Your name} from WiserShifts. [If a department head sent you: (Name) suggested I call.] We help your team build the schedule and cover call-outs without overtime. My number is [your number]. Thanks!",
  },
];

const EXECUTIVE_STEPS = [
  "The list only has executive directors at buildings where a department head is in (talked, booked a setup or replied). Lead with that department head's name (script 1).",
  "If an executive director picks up on a front-desk call: don't pitch. Ask who builds the schedule and to be transferred (script 2).",
  "If they want it for themselves, offer the one-page summary, then get the schedule from the department head (script 3).",
  "They care about the bottom line: overtime, agency hours, inspections. Bring numbers from their own building.",
  `Say once on every call: "${NOT_AGENCY}"`,
];

// ── New: department heads refer their peers ────────────────────────────────

const REFERRAL_KEY = "calls-champion-referrals";

const REFERRAL_PLAY = {
  seedKey: REFERRAL_KEY,
  title: "Department head referrals: peers at other buildings",
  channel: "calls",
  audience: ["scheduler"],
  who: "Department heads who've used WiserShifts for two weeks or more and like it.",
  goal: "Two names of peers at other buildings (DONs, dietary managers, staffing coordinators), and a yes to say they sent you.",
  when: "After their second week, and again whenever they say something good about it.",
  steps: [
    "Ask after they've had a good week with it, not on the first day.",
    "Ask for people who do the same job at other buildings: former coworkers, people from their association or classes.",
    "Ask if you can say they sent you. Offer them a text to forward.",
    "Add each name on Leaders & contacts with \"Referred by [name]\" in the notes, and call them within a week.",
    "Tell the department head when one of their referrals signs up.",
  ],
  scripts: [
    {
      label: "The ask",
      body: [
        "I'm glad it's been helping. Can I ask you something? Who else do you know who builds schedules at another building: another DON, a dietary manager, someone you used to work with?",
        "[Listen. Get names and buildings.]",
        "Would it be OK if I told them you suggested I call? Or I can send you a short text to forward to them, whichever's easier.",
        "[Add each name on Leaders & contacts with \"Referred by (name)\" in the notes.]",
      ].join("\n\n"),
    },
    {
      label: "A text they can forward",
      body: "Hey, I've been using WiserShifts for our schedule. Staff get it on their phones and call-outs are a lot easier to cover. The founder will set up your first week for free if you want to try it: {Your name}, [your number].",
    },
    {
      label: "Calling the person they referred",
      body: [
        "Hi [name], this is {Your name} with WiserShifts. [Referrer's name] at [their building] suggested I call you. They've been building their [nursing / kitchen] schedule with us.",
        "How long does next week's schedule take you?",
        "[Then go to \"Front desk to department head\", scripts 3 and 4.]",
      ].join("\n\n"),
    },
  ],
  volume: "Ask every department head who's past their second week; call every name you get within a week.",
  weeklyTarget: null,
  targetUnit: "referrals",
  countsFrom: "none",
  measure: "Names asked for, names given, referred calls, setups from referrals.",
  active: true,
};

// ── Buyers and the overview ────────────────────────────────────────────────

const BUYERS = {
  scheduler: {
    name: "Department heads (our champions)",
    who: "Whoever builds the schedule for their team: the director of nursing, staffing coordinator, dietary manager or food service director, housekeeping supervisor. They use WiserShifts every week, and the administrator asks them before saying yes.",
    cares: "Sunday nights on the schedule, the 5 a.m. call-out, chasing replies, \"I didn't know I was on\", time off on sticky notes, being the one who comes in when nobody covers.",
    where: "The phone at the front desk, Facebook groups for their job (DONs, dietary managers, staffing coordinators), their professional associations, Google and YouTube when stuck. Rarely cold email.",
    offer: "A free setup of next week's schedule, built with them.",
    how: "Front-desk calls asking for them by title, referrals from other department heads, content they find while solving a problem.",
    cta: "Start free, and I'll build your first week with you.",
  },
  director: {
    name: "Executive directors and administrators (sign off)",
    who: "Executive director, administrator or owner of the building. Signs off on the purchase, mostly on the bottom line. Says yes fastest when their own department head is asking for it.",
    where: "Reached through their department head. Cold, they're asked to pass you to the person who builds the schedule.",
    offer: "One page of their own building's numbers from their team's free trial: hours saved, call-outs covered, overtime caught.",
    how: "The executive director call, leading with their department head's name; cold email and LinkedIn only as background.",
  },
};

// What these fields said before, so only text nobody edited changes.
const OLD_BUYER = {
  scheduler: {
    name: ["Schedulers"],
    who: ["The scheduler or staffing coordinator (sometimes the DON in a small building). Builds the schedule, covers call-outs, chases replies."],
    cares: ["Sunday nights spent on the schedule, 5 a.m. call-outs, \"I didn't know I was on\", time off on sticky notes."],
    where: ["Google and YouTube when stuck, Facebook groups, the phone at the front desk. Rarely LinkedIn or cold email."],
    offer: ["Free account, and \"I'll build your first week with you\"."],
    how: ["Content they find while solving a problem (videos, templates, search), front-desk calls, a few LinkedIn posts."],
    cta: ["Start free, and I'll build your first week with you."],
  },
  director: {
    name: ["DONs, EDs and administrators"],
    who: ["Director of nursing, executive director, administrator. Owns the labor budget and signs off."],
    where: ["Email and LinkedIn. They answer the phone after they've heard of you."],
    offer: ["A free one-page labor snapshot, then the Monday labor email."],
    how: ["Leadership email, the follow-up call, LinkedIn posts, the newsletter.", "Cold email from your own inbox, the follow-up call, LinkedIn posts, the leaders' Klaviyo email."],
  },
};

const OVERVIEW_ADD =
  "Champions first: the department heads who build the schedule (director of nursing, staffing coordinator, dietary manager) use WiserShifts and want it; the executive director or administrator signs off, and says yes fastest when one of their own department heads is asking. So calls aim at the department head, an executive director reached cold is asked to pass us to them, and department heads who like it are asked for their peers at other buildings.";

const PLAY_TEXT = {
  "calls-front-desk": {
    title: { from: ["Front desk to scheduler, free setup"], to: "Call the front desk: reach a department head (DON, dietary manager, staffing coordinator)" },
    who: { from: ["The scheduler or staffing coordinator."], to: "The department head who builds the schedule: director of nursing, staffing coordinator or dietary manager." },
    goal: { from: ["A free setup of next week's schedule, booked on the call."], to: "A free setup of next week's schedule with a department head, booked on the call." },
    scripts: FRONT_DESK,
    steps: FRONT_DESK_STEPS,
  },
  "calls-leadership": {
    title: { from: ["The leadership follow-up call"], to: "Executive director: after a department head is in" },
    who: {
      from: ["The DON or administrator, at a building where you already know a name.", "The DON or administrator at a building that isn't a customer yet."],
      to: "The executive director or administrator. Best after one of their department heads has used WiserShifts; cold, ask to be passed to the department head.",
    },
    when: {
      from: [
        "After a setup (the scheduler is using WiserShifts), after a signal (they clicked an email or used a calculator), or after their first Monday email.",
        "Any time. It lands best after you've talked with their scheduler, or after they clicked an email or used a calculator. HQ shows which on each call.",
      ],
      to: "Only after a department head at the building talked with you, booked a setup or replied. This week lists them then, with what the department head did.",
    },
    scripts: EXECUTIVE,
    steps: EXECUTIVE_STEPS,
  },
};

// Cold email to executive directors is paused: they're reached through their department heads now.
const PAUSE = ["email-hprd"];

module.exports = { PAUSE, FRONT_DESK, EXECUTIVE, FRONT_DESK_STEPS, EXECUTIVE_STEPS, REFERRAL_KEY, REFERRAL_PLAY, BUYERS, OLD_BUYER, OVERVIEW_ADD, PLAY_TEXT };
