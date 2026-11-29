/**
 * Playbook version 28: email is the follow-up, not the cold open. After a
 * real conversation on a call (they talked with you, or booked a setup), a
 * recap email is owed the same day: what you talked about, the setup time,
 * what they need to send. This campaign lists those recaps on This week by
 * itself; it never reaches anyone new.
 */
const PLAY = {
  seedKey: "email-recaps",
  title: "Email: the recap after a call",
  channel: "email",
  audience: ["scheduler", "director"],
  who: "Anyone you just had a real conversation with on a call: a department head, or an executive director.",
  goal: "A short recap the same day, so they remember the setup and what to send, and have your email to reply to.",
  when: "The day of the call. This week lists one for every call logged as Talked or Booked the setup, until you send it.",
  steps: [
    "Send it the same day, from your own inbox. Three to five lines.",
    "Say what you talked about in their words, the setup day and time if booked, and the one thing they need to send (this week's schedule, a photo is fine).",
    "No pitch and no attachments. The setup is where they see it.",
    "Booked a setup? Send the reminder the day before too.",
    "No email for them yet? Ask for it on the next call, or get it from the front desk, and add it on Leaders & contacts.",
  ],
  scripts: [
    {
      label: "Recap · after you talk with a department head",
      subject: "Next week's schedule at {Building}",
      body: "Hi {First name},\n\nThanks for talking with me today. You mentioned [the hardest part, in their words: call-outs, weekends, time off].\n\nIf you send me this week's schedule (a photo is fine), I'll set up next week in WiserShifts for you, free, and we go over it together in 30 minutes.\n\n{Your name}\nWiserShifts",
    },
    {
      label: "Recap · the setup is booked",
      subject: "Your WiserShifts setup on [day]",
      body: "Hi {First name},\n\nGreat talking today. We're set for [day and time].\n\nBefore then, just reply with this week's schedule (a photo or spreadsheet is fine) and who works which shifts. I'll have next week built so we're only checking it together.\n\n{Your name}\nWiserShifts",
    },
    {
      label: "Recap · after you talk with the executive director",
      subject: "{Building}: what [department head] has been doing in WiserShifts",
      body: "Hi {First name},\n\nThanks for your time today. As promised, here's what [department head] has been doing with WiserShifts at {Building}: [hours saved on the schedule / call-outs covered / overtime caught].\n\nIt's free while you decide. When you're ready, it's [price] a month for the building. What would you want to see before then?\n\n{Your name}\nWiserShifts",
    },
    {
      label: "Reminder · the day before the setup",
      subject: "Tomorrow: your WiserShifts setup",
      body: "Hi {First name},\n\nQuick reminder: we're setting up next week's schedule tomorrow at [time]. If you haven't yet, reply with this week's schedule (a photo is fine) and I'll have it ready.\n\n{Your name}\nWiserShifts",
    },
  ],
  volume: "One for every real conversation.",
  weeklyTarget: 5,
  targetUnit: "recaps",
  countsFrom: "activities",
  startNew: false,
  followUps: [],
  measure: "Recaps sent, replies, setups that happen as booked.",
  active: true,
};

module.exports = { PLAY };
