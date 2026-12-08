/**
 * Playbook version 34: groups first. WiserShifts is now sold at the group
 * level (the product has a group overview, a float pool across buildings,
 * overtime across buildings and one invoice), so outreach starts with the
 * people who decide for several buildings: the COO, VP of operations,
 * regional director or owner of a group of 3 to 20 communities.
 *
 * - A new calls campaign for group leaders, first in the week.
 * - The building calls campaign keeps going, smaller, and works buildings
 *   that belong to groups of the right size first (a way in from below).
 * - Cold email to group leaders is back on, with group copy.
 * - Facebook groups stop. LinkedIn, the newsletter and the Facebook page
 *   speak to leadership.
 * Direct, like version 33: who you are, why you're calling, one question.
 */
const WHAT = "scheduling and labor software for senior living groups";
const SHOW = "every building's coverage, overtime and staffing against target on one screen";

const GROUP_PLAY = {
  seedKey: "calls-group-leaders",
  order: -1,
  title: "Calls: group leaders (COO, VP ops, regional, owner)",
  channel: "calls",
  audience: ["operator"],
  who: "The COO, VP of operations, regional director of operations or owner of a group of 3 to 20 senior living or skilled nursing communities.",
  goal: "A 30-minute demo of the group overview, with their buildings in mind.",
  when: "Tuesday to Thursday, 8 to 10 a.m. or 4 to 5:30 p.m. their time (before and after their day of meetings).",
  steps: [
    "Groups of 3 to 20 communities come first, then 2, then bigger ones. Independents are on the building list, not here.",
    "No direct line? Call the group's office or one of its communities and ask for the person over operations for all the buildings. Save the name, title and number on the group.",
    "Open with who you are and the one-line offer, then ask the question. Don't pitch features.",
    "Yes: book the demo before you hang up, and ask which building has the most overtime or call-outs. Use that building in the demo.",
    "Not now: get their email, send the recap today, and set a call-back date.",
    "It's someone else: get the name and title, add them on the group, and call them next.",
    "Say once: we're software for your own team, not an agency. The float pool shares your own staff between your own buildings.",
  ],
  scripts: [
    {
      label: "Group leader · 1. Opener",
      body: [
        `Hi {First name}, this is {Your name} with WiserShifts. We make ${WHAT}: ${SHOW}, with open shifts offered to your own staff at sister buildings before an agency.`,
        "I'm calling to ask: how do you see each building's overtime and staffing today, before payroll?",
        "[Listen. Then:] Would it be worth 30 minutes to see it with your buildings? What day works this week or next?",
        "[Book it. Ask which building is hardest to staff right now. Tick it as Booked.]",
      ].join("\n\n"),
    },
    {
      label: "Group leader · 2. Gatekeeper at the group office",
      body: [
        "Hi, this is {Your name} with WiserShifts. Who oversees operations for all of your communities, the COO or VP of operations?",
        "[If they ask why:] It's scheduling and labor software that shows every building's staffing on one screen. I'd like two minutes with them.",
        "[Get the name, title, direct line and email. Save them on the group.]",
      ].join("\n\n"),
    },
    {
      label: "Group leader · Voicemail",
      body: `Hi {First name}, this is {Your name} with WiserShifts. We make ${WHAT}: ${SHOW}, and one invoice for the group. I'd like 30 minutes to show you with your buildings. My number is [your number]. Again, {Your name}, WiserShifts, [your number].`,
    },
    {
      label: "Group leader · \"We already have a system\"",
      body: "Understood. Most groups we talk to have scheduling at each building but no single view across them, and find overtime on payroll. Does yours show you every building's overtime before it's worked? [If not:] That's the 30 minutes I'd like to show you.",
    },
    {
      label: "Group leader · \"Each building chooses its own\"",
      body: "That works with us too: each administrator runs their own schedule. You'd get the view across all of them and one invoice. Would you be open to starting with the building that's hardest to staff, and you decide after a month?",
    },
    {
      label: "Group leader · \"Send me something\"",
      body: "Happy to. What's the best email? I'll send a two-minute look at the group overview. And so it's useful: how many communities do you run, and which one has the most overtime right now?\n\n[Send the recap today. Set a call-back in 3 days.]",
    },
    {
      label: "Group leader · Recap email",
      subject: "Every building at {Group} on one screen",
      body: "Hi {First name},\n\nThanks for your time today. As promised, here's what we talked about: WiserShifts shows every building's coverage, overtime coming and staffing against target on one screen, offers open shifts to your own staff at sister buildings before an agency, and bills the group on one invoice. Each administrator still runs their own schedule.\n\nHere's a 30-minute slot to see it with your buildings: {demo link}\n\nWe'd start with [building], the one you said is hardest to staff.\n\n{Your name}\nWiserShifts",
    },
  ],
  volume: "36 calls a week (about 7 a day).",
  weeklyTarget: 36,
  targetUnit: "calls",
  countsFrom: "activities",
  measure: "Leaders reached, demos booked, groups in trial, communities paying.",
  followUps: [],
};

const OPERATOR_EMAILS = [
  {
    label: "Email 1",
    subject: "Every building at {Group}, one screen",
    body: "Hi {First name},\n\nHow do you see each of {Group}'s buildings' overtime and staffing today: a spreadsheet from each administrator, or payroll?\n\nWiserShifts puts every building's coverage, overtime coming and hours per resident day against target on one screen, offers open shifts to your own staff at sister buildings before an agency, and bills the group on one invoice. Each administrator still runs their own schedule.\n\nWorth 30 minutes to see it with your buildings? {demo link}\n\n{Your name}, WiserShifts (software for your own team, not an agency)",
  },
  {
    label: "Email 2 (day 4)",
    subject: "Re: Every building at {Group}, one screen",
    body: "One thing groups tell us they can't see today: someone working 32 hours at one building and 16 at another. Each building's report looks fine; payroll pays the overtime. We flag it before the shift. Want me to show you?",
  },
  {
    label: "Email 3 (day 10)",
    subject: "Re: Every building at {Group}, one screen",
    body: "Last note from me. If someone else owns staffing across your buildings, who should I talk to?",
  },
];

/** The group leader as a buyer, rewritten for the new direction. */
const OPERATOR_BUYER = {
  key: "operator",
  name: "Group leaders (COO, VP ops, regional, owner)",
  who: "COO, VP of operations, regional director of operations or owner of a group of 3 to 20 senior living or skilled nursing communities. Decides for every building.",
  cares: "Seeing every building's staffing and overtime before payroll, agency spend, the same standards everywhere, and fewer systems and invoices.",
  where: "The phone (early or late in the day), email, LinkedIn.",
  offer: "A 30-minute demo of the group overview with their buildings, then a group trial starting with the hardest building to staff.",
  how: "Group leader calls first, the group cold email, LinkedIn posts for leaders, the newsletter to leadership. Proof from a building or group already using it.",
  promise: "Every building's staffing on one screen, your own staff shared across buildings, one invoice.",
  pains: "Overtime found on payroll; a spreadsheet and a call to each administrator to see the week; agencies called while a sister building had someone free; a different system and invoice per building.",
  proof: "The group overview with real numbers (from a demo group or a customer who said yes to sharing).",
  angles: "Overtime across buildings no single report shows. Float pool before agency. Opening a new building with the same setup in an afternoon.",
  cta: "30 minutes with your buildings: wisershifts.com/pricing or the demo link.",
  avoid: "Feature lists, 'AI', and anything that sounds like a staffing agency.",
};

const OVERVIEW =
  "WiserShifts sells at the group level now. Top-down first: the COO, VP of operations, regional director or owner of a group of 3 to 20 communities sees every building's coverage, overtime and staffing against target in the group overview, shares staff across buildings with the float pool, and pays one invoice. Bottom-up still helps: a department head who loves it at one building is our way into their group. Every play aims at a 30-minute demo with their buildings, or a free setup at the building that's hardest to staff.";

const BUILDING_CALLS = {
  weeklyTarget: 24,
  volume: "24 calls a week, buildings in groups of 3 to 20 first.",
};

// Facebook groups stop; the Facebook page keeps posting (aimed at leadership).
const PAUSE = ["facebook-groups"];

module.exports = { GROUP_PLAY, OPERATOR_EMAILS, OPERATOR_BUYER, OVERVIEW, BUILDING_CALLS, PAUSE };
