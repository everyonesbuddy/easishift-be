const test = require("node:test");
const assert = require("node:assert/strict");
const { estimate, cleanInputs, yearlyPrice } = require("../utils/savings");
const { _test } = require("../controllers/marketingController");

const SAMPLE = { locations: 1, people: 60, hourlyPay: 18, overtimePercent: 8, agencyHoursPerWeek: 120 };

test("the 60-person sample matches the mockups", () => {
  const e = estimate(SAMPLE);
  assert.equal(e.today.agency, 224640);
  assert.equal(e.today.overtime, 246240);
  const x = e.cases.expected;
  assert.equal(x.agencySaved, 67392);
  assert.equal(x.overtimeSaved, 61560);
  assert.equal(x.toTeam, 74736);
  assert.equal(x.net, 54216);
  assert.equal(x.agencyAfter, 224640 - 67392);
  assert.equal(x.overtimeAfter, 246240 - 61560);
  assert.equal(x.fewerOvertimeShifts, 285);
  assert.equal(e.price, 9600); // 60 people at one location: $800 a month
  assert.equal(x.paybackWeeks, 9);
  assert.equal(e.cases.slow.net, 27108);
  assert.equal(e.cases.strong.net, 79272);
});

test("net is savings minus the same hours paid to the team at regular pay", () => {
  const e = estimate({ locations: 3, people: 140, hourlyPay: 21.5, overtimePercent: 11, agencyHoursPerWeek: 300 });
  for (const c of Object.values(e.cases)) {
    assert.equal(Math.abs(c.agencySaved + c.overtimeSaved - c.toTeam - c.net) <= 1, true);
    assert.ok(c.net > 0);
  }
  assert.ok(e.cases.slow.net < e.cases.expected.net && e.cases.expected.net < e.cases.strong.net);
});

test("no agency and no overtime means nothing to save, and no payback", () => {
  const e = estimate({ locations: 1, people: 40, hourlyPay: 18, overtimePercent: 0, agencyHoursPerWeek: 0 });
  assert.equal(e.cases.expected.net, 0);
  assert.equal(e.cases.expected.paybackWeeks, null);
});

test("inputs are cleaned: text, blanks, limits", () => {
  assert.deepEqual(cleanInputs({ locations: "2", people: "1,200", hourlyPay: "$19.50", overtimePercent: "9%", agencyHoursPerWeek: "" }), {
    locations: 2,
    people: 1200,
    hourlyPay: 19.5,
    overtimePercent: 9,
    agencyHoursPerWeek: 120,
  });
  const c = cleanInputs({ locations: 0, people: -5, hourlyPay: 9999, overtimePercent: 80, agencyHoursPerWeek: "abc" });
  assert.equal(c.locations, 1);
  assert.equal(c.people, 1);
  assert.equal(c.hourlyPay, 150);
  assert.equal(c.overtimePercent, 50);
  assert.equal(c.agencyHoursPerWeek, 120);
  assert.equal(cleanInputs({ locations: 4, people: 2 }).people, 4); // at least one person per location
});

test("price follows the pricing page: free, then by people per location", () => {
  assert.equal(yearlyPrice({ locations: 1, people: 15 }), 0);
  assert.equal(yearlyPrice({ locations: 1, people: 16 }), 6000);
  assert.equal(yearlyPrice({ locations: 1, people: 100 }), 9600);
  assert.equal(yearlyPrice({ locations: 1, people: 400 }), 12000);
  assert.equal(yearlyPrice({ locations: 4, people: 250 }), 4 * 800 * 12);
  assert.equal(estimate({ ...SAMPLE, people: 15, agencyHoursPerWeek: 30 }).cases.expected.paybackWeeks, 0);
});

test("the HQ summary line and the email read right, and the public view hides the email", () => {
  const e = estimate(SAMPLE);
  assert.equal(_test.summaryLine(e), "Savings snapshot $54,216 a year · 60 people · 1 location");
  const { html, text } = _test.snapshotEmail({ est: e, company: "Oak <Ridge>", link: _test.linkFor("abc12345") });
  assert.match(html, /Oak &lt;Ridge&gt;/);
  assert.match(html, /https:\/\/wisershifts\.com\/savings\/abc12345/);
  assert.match(text, /pays for itself in about 9 weeks/);
  const view = _test.publicView({ code: "abc12345", company: "Oak", email: "a@b.co", createdAt: new Date(0) }, e);
  assert.equal(view.email, undefined);
  assert.equal(view.link, "https://wisershifts.com/savings/abc12345");
});
