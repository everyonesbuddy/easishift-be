/**
 * The playbook (version 36): one message, a few plays that make money.
 *
 * Message: cut agency and overtime spend, happier staff. Every play ends in
 * the same next step: a savings snapshot (wisershifts.com/savings), built
 * with the prospect or for them. Four ways to show the message, rotated:
 * the calculator (could), the customer story (did), the 30-second clip
 * (how), the free 15-minute check (your turn).
 *
 * Plays that already exist keep their records (so call history and
 * follow-ups carry on); their text is replaced. Everything else is archived:
 * off, out of the menus, history kept.
 */
const LINE = "Cut agency and overtime spend. Happier staff.";
const SAVINGS = "wisershifts.com/savings";
const DEMO = "calendly.com/wisershifts-info/30min";

const OPENER_GROUP = `Hi {First name}, this is {Your name} with WiserShifts. Quick question: roughly what do your buildings spend on staffing agencies and overtime in a month? [Listen.] We help groups move those shifts to their own staff first, so you spend less and your people get the hours. Can I put together a one-page savings estimate for {Group}? It takes me 10 minutes.`;
const OPENER_BUILDING = `Hi {First name}, this is {Your name} with WiserShifts. Quick question: when someone calls out, how often does that shift end up with an agency or on overtime? [Listen.] We text open shifts to your own staff first, the ones who are free and won't hit overtime. Can I send you a one-page estimate of what that saves {Facility}?`;

const PLAYS = [
  {
    seedKey: "calls-group-leaders",
    order: 0,
    title: "Calls: group leaders (COO, VP ops, regional, owner)",
    channel: "calls",
    audience: ["operator"],
    who: "The COO, VP of operations, regional director or owner of a group of 3 to 20 communities.",
    goal: "Send their savings snapshot the same day, then a 30-minute demo with their numbers.",
    when: "Tuesday to Thursday, 8 to 10 a.m. or 4 to 5:30 p.m. their time.",
    steps: [
      "Groups of 3 to 20 come first. No direct line? Call one of their buildings and ask who's over operations for all of them.",
      "Ask the money question, then offer the one-page estimate. Don't pitch features.",
      "Yes: get 3 numbers (buildings, rough staff count, agency hours a week). Build their snapshot at wisershifts.com/savings with their company name, copy the link, send it today.",
      "They'd rather do it live: offer the free 15-minute agency and overtime check. Book it before you hang up.",
      "Not now: get their email, send the snapshot anyway, set a call-back date.",
      "It's someone else: get the name and title, add them on the group, call them next.",
      "Say once: we're software for your own team, not an agency. We don't promise zero agency, just less.",
    ],
    scripts: [
      { label: "1. Opener (the money question)", body: OPENER_GROUP },
      { label: "2. The free check", body: "Easiest is 15 minutes with last month's agency invoice and your overtime report. I'll put your real numbers in and you'll see what moves to your own staff. Does Thursday or Friday work?" },
      { label: "3. \"We already have scheduling software\"", body: "Most groups do. The question is how many open shifts still end up with an agency. If it's more than a handful a week, the estimate is worth 10 minutes. Want me to send it?" },
      { label: "4. \"Send me something\"", body: "Happy to. I'll send a one-page savings estimate for {Group}, not a brochure. What's the best email? And roughly how many agency hours a week across your buildings, so the numbers are close?" },
      { label: "Voicemail", body: "Hi {First name}, {Your name} with WiserShifts. I put together a quick estimate of what groups like {Group} save on agency and overtime by filling shifts with their own staff first. I'll email it over. {Your number}." },
    ],
    weeklyTarget: 15,
    targetUnit: "calls",
    countsFrom: "activities",
    measure: "Calls logged on this play.",
    volume: "15 calls a week, groups of 3 to 20 first.",
    followUps: [],
  },
  {
    seedKey: "calls-front-desk",
    order: 1,
    title: "Calls: buildings (front desk → department head → executive director)",
    channel: "calls",
    audience: ["scheduler"],
    who: "Communities in groups of 3 to 20 first, then independents. The person who schedules (DON, staffing coordinator), then the executive director.",
    goal: "Their savings snapshot sent the same day. A building that's in is our way into its group.",
    when: "Monday to Friday, 9 to 11 a.m. or 2 to 4 p.m. their time.",
    steps: [
      "Front desk: ask who does the schedule. Get their name and direct number, and save them.",
      "Department head: ask the call-out question, then offer the estimate.",
      "Yes: staff count, hourly pay, agency hours a week. Build the snapshot at wisershifts.com/savings, send it today.",
      "Ask who else should see it (usually the executive director), and whether the building is part of a group.",
      "Part of a group? Save the group name and how many buildings on the facility. HQ moves it up the list.",
    ],
    scripts: [
      { label: "1. Front desk", body: "Hi, this is {Your name} with WiserShifts. Who does the staff schedule there? [Name.] Could you put me through, or give me their direct line?" },
      { label: "2. Department head (the call-out question)", body: OPENER_BUILDING },
      { label: "3. Executive director (after the department head)", body: "Hi {First name}, {Your name} with WiserShifts. I've been talking with {Department head} about call-outs. I put together what {Facility} could save on agency and overtime by filling shifts with your own staff first. Can I walk you through it in 15 minutes?" },
      { label: "Voicemail", body: "Hi {First name}, {Your name} with WiserShifts. I'm sending a one-page estimate of what {Facility} could save on agency and overtime. Take a look when you have a minute. {Your number}." },
    ],
    weeklyTarget: 24,
    targetUnit: "calls",
    countsFrom: "activities",
    measure: "Calls logged on this play.",
    volume: "24 calls a week, buildings in groups first.",
    followUps: [],
  },
  {
    seedKey: "email-recaps",
    order: 2,
    title: "Email: their savings snapshot after each conversation, then day 3, 7 and 14",
    channel: "email",
    audience: ["scheduler", "director", "operator"],
    who: "Everyone you talked with on a call (logged as Talked or Booked).",
    goal: "They open the snapshot and book 30 minutes (or the free 15-minute check).",
    when: "The same day as the call. Follow-ups on day 3, 7 and 14 after the first email.",
    steps: [
      "Build their snapshot at wisershifts.com/savings (company name in, ballpark numbers are fine) and copy the link.",
      "Send email 1 from your own inbox the same day. Log it here.",
      "HQ puts emails 2, 3 and 4 on This week on day 3, 7 and 14. A reply or a booking stops them.",
      "If the snapshot gets opened, HQ shows it on This week: call within a day.",
    ],
    scripts: [
      { label: "Email 1 · same day", subject: "{Company}'s agency and overtime, on one page", body: `Hi {First name},\n\nThanks for the time today. As promised, here's a quick estimate for {Company}: roughly {savings} a year less on agency and overtime, with {paychecks} going to your own staff instead.\n\n{snapshot link}\n\nThe numbers are ballpark. Worth 15 minutes to check them against last month's agency invoice?\n\n{Your name}` },
      { label: "Email 2 · day 3", subject: "Re: {Company}'s agency and overtime", body: "Hi {First name}, did the estimate look close? If agency hours are higher or lower than I guessed, tell me and I'll redo it. {Your name}" },
      { label: "Email 3 · day 7", subject: "How it works in 30 seconds", body: "Hi {First name}, here's what changes day to day: someone calls out, the open shift is texted to your own staff who are free and won't hit overtime, and the first yes gets it. The agency is the last call, not the first. Want to see it with your schedule? {demo link}" },
      { label: "Email 4 · day 14", subject: "Close the loop?", body: "Hi {First name}, I don't want to crowd your inbox. Should I check back next quarter, or is there someone else who looks at agency spend? {Your name}" },
    ],
    weeklyTarget: null,
    countsFrom: "activities",
    measure: "Snapshot emails sent.",
    followUps: [3, 7, 14],
  },
  {
    seedKey: "calls-champion-referrals",
    order: 3,
    title: "Customers: ask for the sister buildings and referrals",
    channel: "calls",
    audience: ["scheduler", "director"],
    who: "Schedulers and directors at buildings using WiserShifts for a few weeks.",
    goal: "An intro to the group's operations lead, or a name at another building.",
    when: "After their first few good weeks; HQ shows who's due.",
    steps: [
      "Ask how the last few weeks went. Listen for a number (fewer agency shifts, less overtime).",
      "Part of a group: ask for an intro to whoever runs operations for all the buildings.",
      "Not part of a group: ask who else they know who schedules shifts.",
      "Save any number they give you. It's proof for the next call.",
    ],
    scripts: [
      { label: "Sister buildings", body: "Hi {First name}, how have the last few weeks been with open shifts? [Listen.] Glad to hear it. Who looks after operations for all of {Group}'s buildings? I'd like to show them what you're seeing." },
      { label: "Referral", body: "Who else do you know who schedules shifts and fights the same agency bills? I'll mention you sent me." },
    ],
    weeklyTarget: null,
    countsFrom: "activities",
    measure: "Asks logged.",
    followUps: [],
  },
  {
    seedKey: "linkedin-rotation",
    order: 4,
    title: "LinkedIn: one post a week",
    channel: "linkedin",
    audience: ["operator", "director"],
    who: "Group leaders and directors who follow you.",
    goal: "People open the calculator, or reply asking for their numbers.",
    when: "Tuesday, Wednesday or Thursday morning, from your own profile.",
    steps: [
      "Post this week's way (HQ shows which). Same message every week, a different way to show it.",
      "End with wisershifts.com/savings.",
      "Answer every comment the same day.",
    ],
    scripts: [
      { label: "Week 1 · The number (calculator)", body: `A 60-person shift team can spend about $225,000 a year on staffing agencies. Move 3 in 10 of those shifts to its own people and about $74,700 lands in their own paychecks, and the business still keeps about $54,000.\n\n${LINE}\n\nTry your numbers: ${SAVINGS}` },
      { label: "Week 2 · The proof (customer story)", body: "What changed at {Customer} after a few months: [their real number: fewer agency shifts, less overtime]. And from their scheduler: \"[a short quote]\".\n\nSame hours, worked by their own people at regular pay.\n\nWhat would it look like for you? " + SAVINGS },
      { label: "Week 3 · How it works (30-second clip)", body: `Someone calls out at 5 a.m. Here's what happens next. [30-second clip: the open shift goes out by text to your own staff who are free and won't hit overtime, and someone takes it.]\n\nThe agency is the last call, not the first.\n\n${LINE}` },
      { label: "Week 4 · The offer (free check)", body: `Send me last month's agency invoice and your overtime report, and in 15 minutes I'll show you what could move to your own staff. Free, no software to install.\n\nComment "numbers" or message me. Or do it yourself: ${SAVINGS}` },
    ],
    weeklyTarget: 1,
    targetUnit: "post",
    countsFrom: "none",
    measure: "Ticked on This week.",
    followUps: [],
  },
  {
    seedKey: "ads-brand",
    order: 5,
    title: "Google Ads: your name (brand search)",
    channel: "search",
    audience: ["operator", "director", "scheduler"],
    who: "People who heard about WiserShifts (a call, a post, a snapshot) and search the name.",
    goal: "They land on the calculator or the demo page, not a competitor's ad.",
    when: "Running now. Check once a week.",
    volume: "About $2 a day of the $5.",
    steps: [
      "Setup (once): Search campaign, keywords \"wisershifts\", \"wiser shifts\" and \"wisershifts scheduling\" (phrase and exact), United States, $2 a day, Maximize clicks with a $3 max.",
      "Ad goes to wisershifts.com/savings. Headlines: WiserShifts · Cut Agency and Overtime Spend · See Your Savings in a Minute. Description: Scheduling for shift-based teams. Open shifts go to your own staff first.",
      "Conversions: count \"savings_snapshot\" (email, link or print) and booked demos.",
      "Weekly check: spend, clicks, conversions. Brand clicks should cost under $2. If a competitor shows up on your name, raise the max a little.",
    ],
    scripts: [],
    weeklyTarget: 1,
    targetUnit: "check",
    countsFrom: "none",
    measure: "Weekly check ticked on This week.",
    followUps: [],
  },
  {
    seedKey: "ads-retargeting",
    order: 6,
    title: "Google Ads: retargeting site and calculator visitors",
    channel: "search",
    audience: ["operator", "director", "scheduler"],
    who: "People who visited the site or the calculator in the last 30 days and didn't book.",
    goal: "They come back to the calculator or book the free check.",
    when: "Running now. Check once a week.",
    volume: "About $3 a day of the $5.",
    steps: [
      "Setup (once): link Google Ads to Google Analytics, and turn on the Google Ads tag on the site (VITE_GOOGLE_ADS_ID). Make two audiences: site visitors (30 days) and calculator visitors (30 days).",
      "Display campaign, those audiences only, $3 a day, frequency cap 3 a day.",
      "Images: the savings card (\"A 60-person team could save $54,200\") and the line. Exports are on the savings snapshot canvas.",
      "Ad text: Cut agency and overtime spend. Happier staff. / See what your team could save in a minute. Goes to wisershifts.com/savings.",
      "Weekly check: spend, clicks, conversions, and which audience brings people back. Retargeting clicks usually cost well under a dollar.",
    ],
    scripts: [],
    weeklyTarget: 1,
    targetUnit: "check",
    countsFrom: "none",
    measure: "Weekly check ticked on This week.",
    followUps: [],
  },
  {
    seedKey: "ads-new-customers",
    order: 7,
    title: "Google Ads: new customers (searches about agency and overtime costs)",
    channel: "search",
    audience: ["operator", "director"],
    who: "People searching for ways to cut agency and overtime costs. Not \"scheduling software\" shoppers: those clicks run $40 to $70.",
    goal: "A savings snapshot with an email, or a booked free check, for under $300 each.",
    when: "Ready, not running. Turn on when 2 or 3 customers are paying. Test for 6 to 8 weeks.",
    volume: "$15 to $20 a day, Georgia, Alabama, Florida, Tennessee, the Carolinas.",
    steps: [
      "Turn on when: 2 or 3 paying customers, and brand + retargeting have run for a month so the conversion counts work.",
      "Campaign: Search, phrase and exact match only, the Southeast states, $15 to $20 a day, Maximize conversions once 15+ conversions are in.",
      "Ad group 1, agency costs: \"reduce agency staffing costs\", \"agency staffing costs\", \"how to reduce agency use\", \"cut agency spend\". Ad group 2, overtime costs: \"reduce overtime costs\", \"overtime cost calculator\", \"how to reduce overtime\". Check volumes and prices in Keyword Planner before turning on.",
      "Negative keywords: jobs, hiring, salary, nurse jobs, agency jobs, free schedule template, staffing agency near me.",
      "Every ad goes to wisershifts.com/savings. Headlines: Cut Agency and Overtime Spend · See Your Savings in a Minute · Fill Shifts With Your Own Team.",
      "Count: snapshots with an email, and booked demos. Not clicks.",
      "Stop rule: by week 6, under $300 per lead keeps it on; over that, stop and put the money back into calls.",
    ],
    scripts: [],
    weeklyTarget: 1,
    targetUnit: "check",
    countsFrom: "none",
    measure: "Weekly check ticked on This week (when on).",
    followUps: [],
    active: false,
  },
];

const KEEP = new Set(PLAYS.map((p) => p.seedKey));

// LinkedIn: which way this week (week 1 to 4, then again), from the week's start date.
const WAYS = [
  { key: "number", name: "The number", what: "A number from the calculator. Shows what a team could save." },
  { key: "proof", name: "The proof", what: "The customer story: their real numbers and a short staff quote. Shows it happened." },
  { key: "clip", name: "How it works", what: "A 30-second clip of one open shift filled by the team's own staff. Shows how." },
  { key: "offer", name: "The offer", what: "The free 15-minute agency and overtime check. Their turn." },
];
const WEEK = 7 * 24 * 60 * 60 * 1000;
const wayFor = (weekStart) => WAYS[Math.floor(new Date(weekStart).getTime() / WEEK) % WAYS.length];

/** The title a weekly check gets on This week. */
function checkTitle(play, weekStart) {
  if (play.seedKey === "linkedin-rotation") {
    const w = wayFor(weekStart);
    return `Post on LinkedIn: ${w.name.toLowerCase()} (week ${WAYS.indexOf(w) + 1} of 4)`;
  }
  if (play.channel === "search") return `Check ${play.title.replace(/^Google Ads: /, "Google Ads, ")}: spend, clicks, conversions`;
  return play.title;
}

const OVERVIEW = `${LINE} One message everywhere. Groups of 3 to 20 communities first, buildings inside groups next, police one day a week. Every call, email and post ends in the same next step: their savings snapshot at ${SAVINGS}, built with them or for them, sent the same day. When it gets opened, call within a day.`;

const MESSAGE = {
  line: LINE,
  under: "WiserShifts offers open shifts to your own team first, fairly and by text. You spend less on staffing agencies and overtime, and your people get schedules they can live with.",
  ways: WAYS,
  use: "your own team first · agency as the last call · fair · fewer doubles · paid right · pays for itself in weeks",
  avoid: "cut staff · zero agency · guaranteed savings · do more with less · industry labels on anything public",
  offer: `The free 15-minute agency and overtime check, or their snapshot at ${SAVINGS}. Demo: ${DEMO}.`,
};

const CHANNELS = [
  { key: "calls", name: "Calls (number one)", why: "Group leaders first, then buildings in groups. The money question, then the snapshot." },
  { key: "email", name: "Email (follow-up only)", why: "Their snapshot the same day, then day 3, 7 and 14 from your own inbox. No blasts." },
  { key: "linkedin", name: "LinkedIn", why: "One post a week from your profile, rotating the four ways to show the message." },
  { key: "search", name: "Google Ads", why: "$5 a day now: your name and retargeting. The new-customer search play is ready for when 2 or 3 customers are paying." },
];

// Who does what, day by day (editable on the playbook page).
const FOUNDERS = ["Joseph", "Mannie"];
const WEEK_PLAN = [
  { day: "Monday", a: "Building calls. Snapshots for last week's talks.", b: "Follow-ups due. Check snapshots opened." },
  { day: "Tuesday", a: "Group leader calls (8 to 10 a.m., 4 to 5:30 p.m.).", b: "Building calls. LinkedIn post." },
  { day: "Wednesday", a: "Group leader calls. Demos.", b: "Building calls. Follow-ups due." },
  { day: "Thursday", a: "Group leader calls. Demos.", b: "Customer check-ins and referral asks." },
  { day: "Friday", a: "Police calls and real bids.", b: "Google Ads check. Scoreboard for the week." },
];
const NOTE = "Calls every weekday. Snapshot links out the same day. Opened snapshots get a call within a day.";

module.exports = { PLAYS, KEEP, WAYS, wayFor, checkTitle, OVERVIEW, MESSAGE, CHANNELS, LINE, FOUNDERS, WEEK_PLAN, NOTE };
