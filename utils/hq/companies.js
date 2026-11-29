/**
 * HQ companies: firms that serve many senior care buildings at once
 * (contract dining and housekeeping, multi-building operators). One deal
 * with them reaches every building they run, so they're worked as
 * relationships with a next step, not called off the building lists. Pure.
 */
const DAY = 24 * 60 * 60 * 1000;

/** The contract-services firms from our research; added once, edited freely after. */
const STARTERS = [
  { name: "Healthcare Services Group", facilityType: "Contract housekeeping, laundry & dining", notes: "Runs housekeeping and dining in thousands of senior care buildings; its managers schedule large hourly crews." },
  { name: "Zest Culinary Services", facilityType: "Contract dining", notes: "Contract dining in senior living (formerly MMI Dining Systems)." },
  { name: "Culinary Services Group", facilityType: "Contract dining", notes: "Contract dining for senior living and healthcare." },
  { name: "Thomas Cuisine", facilityType: "Contract dining", notes: "Contract dining for senior living, healthcare and schools." },
  { name: "Glendale Senior Dining", facilityType: "Contract dining", notes: "Senior living dining contractor." },
  { name: "Restaura", facilityType: "Contract dining", notes: "Senior living dining and hospitality contractor." },
  { name: "Cura Hospitality", facilityType: "Contract dining", notes: "Senior living dining contractor." },
];

const DONE = /won|customer|signed|not interested|do not|closed|lost|dead/i;

/**
 * This week's company to-dos: each open company whose next step is due by
 * the end of the week, and each one with no next step yet (so none sits
 * forgotten). Overdue first, then by date, then the ones to plan.
 */
function companyTodos(facilities, { now = new Date(), weekEnd = new Date(now.getTime() + 7 * DAY) } = {}) {
  const out = [];
  for (const f of facilities) {
    if (f.accountType !== "company" || f.tenantId || DONE.test(f.stage || "")) continue;
    const base = { refId: String(f._id), name: f.name, stage: f.stage || "" };
    if (!f.nextDate) out.push({ ...base, kind: "plan", at: null, title: "Pick the next step", detail: f.nextStep || "Find the right person (operations, regional or HR lead) and how to reach them." });
    else if (new Date(f.nextDate) < weekEnd) {
      const late = new Date(f.nextDate) < new Date(now.getTime() - DAY / 2);
      out.push({ ...base, kind: late ? "late" : "due", at: new Date(f.nextDate), title: late ? "Overdue" : "Due this week", detail: f.nextStep || "Next step" });
    }
  }
  const rank = { late: 0, due: 1, plan: 2 };
  return out.sort((a, b) => rank[a.kind] - rank[b.kind] || (a.at || 0) - (b.at || 0) || a.name.localeCompare(b.name));
}

module.exports = { STARTERS, companyTodos };
