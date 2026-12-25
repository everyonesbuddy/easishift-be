/**
 * Savings snapshot: what a shift team could save on staffing agency and
 * overtime spend. Five inputs, everything else assumed (and shown).
 *
 * The math is net, not gross: every agency or overtime hour we take away is
 * still worked, by the team's own people at regular pay. So savings are
 *   (agency hours moved × agency premium) + (overtime hours moved × OT premium)
 * and "toTeam" is what those moved hours pay the team at their regular rate.
 *
 * Kept in step with the website's copy (easishift-fe src/utils/savings.js):
 * the same inputs give the same numbers in both, and both have tests.
 */

const HOURS_PER_PERSON = 1900; // paid hours a year for one person on the team
const OVERTIME_RATE = 1.5; // overtime is paid at 1.5× the regular rate
const AGENCY_RATE = 2; // agency staff cost about 2× the team's regular rate
const WEEKS = 52;

// How much of each a team moves to its own people. "expected" is the headline.
const CASES = {
  slow: { overtime: 0.125, agency: 0.15 },
  expected: { overtime: 0.25, agency: 0.3 },
  strong: { overtime: 0.35, agency: 0.45 },
};

// Monthly list price per location by people at that location (pricing page).
// Over 150 is custom; we use the top price so payback is never flattering.
const PRICE_BY_SIZE = [
  [50, 500],
  [100, 800],
  [Infinity, 1000],
];
const FREE_PEOPLE = 15; // one location with up to 15 people is free

// [min, max, default] for each input.
const LIMITS = {
  locations: [1, 500, 1],
  people: [1, 50000, 60],
  hourlyPay: [7, 150, 18],
  overtimePercent: [0, 50, 8],
  agencyHoursPerWeek: [0, 200000, 120],
};

const num = (v, [min, max, fallback]) => {
  const n = typeof v === "string" ? Number(v.replace(/[$,%\s]/g, "")) : Number(v);
  if (!Number.isFinite(n) || v === "" || v === null || v === undefined) return fallback;
  return Math.min(max, Math.max(min, n));
};

/** The five inputs, cleaned: numbers, inside their limits, defaults for blanks. */
function cleanInputs(raw = {}) {
  const out = {};
  for (const [k, lim] of Object.entries(LIMITS)) out[k] = num(raw[k], lim);
  out.locations = Math.round(out.locations);
  out.people = Math.max(out.locations, Math.round(out.people));
  return out;
}

/** WiserShifts list price a year for this team. */
function yearlyPrice({ locations, people }) {
  if (locations === 1 && people <= FREE_PEOPLE) return 0;
  const perLocation = people / locations;
  const monthly = PRICE_BY_SIZE.find(([max]) => perLocation <= max)[1];
  return monthly * locations * 12;
}

const round = (n) => Math.round(n);

function caseFor(today, pay, rates, price) {
  const agencyHours = today.agencyHours * rates.agency;
  const overtimeHours = today.overtimeHours * rates.overtime;
  const agencySaved = agencyHours * pay * AGENCY_RATE;
  const overtimeSaved = overtimeHours * pay * OVERTIME_RATE;
  const toTeam = (agencyHours + overtimeHours) * pay;
  const net = agencySaved + overtimeSaved - toTeam;
  return {
    agencySaved: round(agencySaved),
    overtimeSaved: round(overtimeSaved),
    toTeam: round(toTeam),
    net: round(net),
    agencyAfter: round(today.agency - agencySaved),
    overtimeAfter: round(today.overtime - overtimeSaved),
    fewerOvertimeShifts: round(overtimeHours / 8),
    // Weeks of savings to cover a year of WiserShifts; 0 when it's free.
    paybackWeeks: price === 0 ? 0 : net > 0 ? Math.max(1, round(price / (net / WEEKS))) : null,
  };
}

/** The whole snapshot for a set of inputs. */
function estimate(raw = {}) {
  const inputs = cleanInputs(raw);
  const pay = inputs.hourlyPay;
  const overtimeHours = inputs.people * HOURS_PER_PERSON * (inputs.overtimePercent / 100);
  const agencyHours = inputs.agencyHoursPerWeek * WEEKS;
  const today = {
    overtimeHours,
    agencyHours,
    overtime: overtimeHours * pay * OVERTIME_RATE,
    agency: agencyHours * pay * AGENCY_RATE,
  };
  const price = yearlyPrice(inputs);
  const cases = Object.fromEntries(Object.entries(CASES).map(([k, r]) => [k, caseFor(today, pay, r, price)]));
  return {
    inputs,
    today: { agency: round(today.agency), overtime: round(today.overtime) },
    price,
    cases,
    assumptions: {
      hoursPerPerson: HOURS_PER_PERSON,
      overtimeRate: OVERTIME_RATE,
      agencyRate: AGENCY_RATE,
      cases: CASES,
    },
  };
}

module.exports = { estimate, cleanInputs, yearlyPrice, LIMITS, CASES };
