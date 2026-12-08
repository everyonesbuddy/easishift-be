/**
 * Group overview (pure: no database). One row per building, group totals,
 * and the short "needs your attention" list a COO reads on a Monday.
 *
 * Each building's numbers come from its own Labor report for this week
 * (utils/laborReport.js) plus today's spots and next week's status.
 */
const round1 = (n) => Math.round(n * 10) / 10;
const round2 = (n) => Math.round(n * 100) / 100;

// When a building gets flagged.
const UNDER_BUDGET = 0.97; // staffed hours per resident day below 97% of target
const OVER_BUDGET = 1.05; // more than 5% over target
const OVERTIME_HOURS = 8; // overtime coming this week

const SEVERITY = { high: 0, medium: 1, low: 2 };

/**
 * today: { required, filled, open, callOuts } (today's spots, local day)
 * openNext48: spots still open tomorrow and the day after
 * nextWeek: "published" | "draft" | "not_started"
 * labor: this week's Labor report (or null if it couldn't be built)
 */
function summarizeBuilding({ building, labor, today, openNext48 = 0, nextWeek = "not_started" }) {
  const name = building.name;
  const budget = labor?.budget || null;
  const hprd =
    budget && budget.scheduledPPD !== null && budget.scheduledPPD !== undefined
      ? { actual: budget.scheduledPPD, target: budget.targetPPD ?? null }
      : null;
  const overtime = {
    hours: labor?.overtime?.totalOvertimeHours || 0,
    people: labor?.overtime?.people?.length || 0,
    // Extra pay for that overtime (owners/admins/regionals with pay rates set).
    premium: labor?.costs?.overtimePremium ?? null,
    top: (labor?.overtime?.people || []).slice(0, 3).map((p) => ({ name: p.name, role: p.role, hours: p.projectedHours })),
  };
  const credentials = {
    expired: labor?.credentials?.expired?.length || 0,
    expiringSoon: labor?.credentials?.expiringSoon?.length || 0,
  };
  const t = { required: 0, filled: 0, open: 0, callOuts: 0, ...(today || {}) };

  const issues = [];
  if (!building.setupCompletedAt) {
    issues.push({ kind: "setup", severity: "medium", text: `${name} isn't set up yet`, detail: "Weekly needs and staff still to add." });
  }
  if (t.open > 0) {
    issues.push({
      kind: "short_today",
      severity: "high",
      text: `${name} has ${t.open} open spot${t.open === 1 ? "" : "s"} today`,
      detail: t.callOuts ? `${t.callOuts} call-out${t.callOuts === 1 ? "" : "s"} so far today.` : "Not filled yet.",
    });
  }
  if (hprd && hprd.target) {
    if (hprd.actual < hprd.target * UNDER_BUDGET) {
      issues.push({ kind: "under_budget", severity: "high", text: `${name} is under its staffing target`, detail: `${hprd.actual} hours per resident day against ${hprd.target}.` });
    } else if (hprd.actual > hprd.target * OVER_BUDGET) {
      issues.push({ kind: "over_budget", severity: "medium", text: `${name} is over its staffing target`, detail: `${hprd.actual} hours per resident day against ${hprd.target}.` });
    }
  }
  if (overtime.hours >= OVERTIME_HOURS) {
    const who = overtime.top.map((p) => p.name).join(", ");
    issues.push({
      kind: "overtime",
      severity: "medium",
      text: `${name} has ${round1(overtime.hours)} h of overtime coming`,
      detail: `${overtime.people} ${overtime.people === 1 ? "person" : "people"}${who ? `, mostly ${who}` : ""}.`,
    });
  }
  if (openNext48 > 0) {
    issues.push({ kind: "open_soon", severity: "medium", text: `${name} has ${openNext48} open spot${openNext48 === 1 ? "" : "s"} in the next 2 days`, detail: "Fill them before they become call-arounds." });
  }
  if (nextWeek !== "published" && building.setupCompletedAt) {
    issues.push({ kind: "next_week", severity: "low", text: `${name} hasn't sent next week`, detail: nextWeek === "draft" ? "There's a draft, not published yet." : "Not started yet." });
  }
  if (credentials.expired) {
    issues.push({ kind: "credentials", severity: "high", text: `${name}: ${credentials.expired} expired certification${credentials.expired === 1 ? "" : "s"}`, detail: "People on the schedule with an expired certification." });
  } else if (credentials.expiringSoon) {
    issues.push({ kind: "credentials", severity: "low", text: `${name}: ${credentials.expiringSoon} certification${credentials.expiringSoon === 1 ? "" : "s"} expiring in 30 days`, detail: "Renew before they lapse." });
  }

  const worst = issues.reduce((w, i) => Math.min(w, SEVERITY[i.severity]), 3);
  return {
    _id: building._id,
    name,
    facilityType: building.facilityType || null,
    setupDone: Boolean(building.setupCompletedAt),
    status: worst === 0 ? "needs_help" : worst === 1 ? "watch" : "ok",
    today: t,
    openNext48,
    overtime,
    hprd,
    laborCost: labor?.costs?.scheduled ?? null,
    hoursScheduled: labor?.hours?.scheduled ?? 0,
    residentDays: budget?.residentDays ?? null,
    nextWeek,
    credentials,
    issues,
  };
}

/** Group totals and the attention list from the building rows. */
function rollUp(rows) {
  const sum = (f) => rows.reduce((a, r) => a + (f(r) || 0), 0);
  const withBudget = rows.filter((r) => r.hprd && r.residentDays);
  const residentDays = withBudget.reduce((a, r) => a + r.residentDays, 0);
  const hours = withBudget.reduce((a, r) => a + r.hoursScheduled, 0);
  const targetHours = withBudget.filter((r) => r.hprd.target).reduce((a, r) => a + r.hprd.target * r.residentDays, 0);
  const targetDays = withBudget.filter((r) => r.hprd.target).reduce((a, r) => a + r.residentDays, 0);
  const costs = rows.filter((r) => r.laborCost !== null);
  const premiums = rows.filter((r) => r.overtime.premium !== null);

  const order = { needs_help: 0, watch: 1, ok: 2 };
  const buildings = [...rows].sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name));
  const attention = rows
    .flatMap((r) => r.issues.map((i) => ({ ...i, buildingId: r._id, building: r.name })))
    .sort((a, b) => SEVERITY[a.severity] - SEVERITY[b.severity] || a.building.localeCompare(b.building));

  return {
    totals: {
      buildings: rows.length,
      today: {
        required: sum((r) => r.today.required),
        filled: sum((r) => r.today.filled),
        open: sum((r) => r.today.open),
        callOuts: sum((r) => r.today.callOuts),
      },
      openNext48: sum((r) => r.openNext48),
      overtime: {
        hours: round1(sum((r) => r.overtime.hours)),
        people: sum((r) => r.overtime.people),
        premium: premiums.length ? Math.round(premiums.reduce((a, r) => a + r.overtime.premium, 0)) : null,
      },
      // Weighted by resident days, so a big building counts for more.
      hprd: residentDays ? { actual: round2(hours / residentDays), target: targetDays ? round2(targetHours / targetDays) : null, buildings: withBudget.length } : null,
      laborCost: costs.length ? Math.round(costs.reduce((a, r) => a + r.laborCost, 0)) : null,
      nextWeekNotSent: rows.filter((r) => r.setupDone && r.nextWeek !== "published").length,
      credentials: { expired: sum((r) => r.credentials.expired), expiringSoon: sum((r) => r.credentials.expiringSoon) },
    },
    buildings,
    attention,
  };
}

module.exports = { summarizeBuilding, rollUp, UNDER_BUDGET, OVER_BUDGET, OVERTIME_HOURS };
