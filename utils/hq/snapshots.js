/**
 * Savings snapshots that were opened, matched to who we know: by the email
 * left on it (a contact, or their company's domain), else by the company
 * name against our facilities and groups. Pure.
 */
const FREE_MAIL = new Set(["gmail.com", "yahoo.com", "hotmail.com", "outlook.com", "aol.com", "icloud.com", "live.com", "msn.com", "comcast.net", "att.net"]);
const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(inc|llc|corp|co|company|the|group|senior|living|communities|community)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const domainOf = (email) => String(email || "").toLowerCase().split("@")[1] || "";
const hostOf = (url) => {
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

function matchSnapshots(snapshots = [], { facilities = [], contacts = [] } = {}) {
  const fById = new Map(facilities.map((f) => [String(f._id), f]));
  const byEmail = new Map(contacts.filter((c) => c.email).map((c) => [String(c.email).toLowerCase(), c]));
  const byDomain = new Map();
  for (const f of facilities) {
    const d = f.domain || hostOf(f.website);
    if (d && !byDomain.has(d)) byDomain.set(d, f);
  }
  const byName = new Map();
  for (const f of facilities) {
    for (const n of [f.name, f.group]) {
      const k = norm(n);
      if (k && !byName.has(k)) byName.set(k, f);
    }
  }
  return snapshots.map((s) => {
    const email = String(s.email || "").toLowerCase();
    const contact = email ? byEmail.get(email) || null : null;
    const d = domainOf(email);
    const facility =
      (contact?.facilityId && fById.get(String(contact.facilityId))) ||
      (d && !FREE_MAIL.has(d) && byDomain.get(d)) ||
      (s.company && byName.get(norm(s.company))) ||
      null;
    return {
      // A lead: they saved it with their email on the calculator. Opened: someone opened the link.
      kind: s.views > 0 ? "opened" : "lead",
      code: s.code,
      link: `https://wisershifts.com/savings/${s.code}`,
      company: s.company || "",
      email: s.email || "",
      opens: s.views || 0,
      lastOpenedAt: s.lastViewedAt || null,
      createdAt: s.createdAt || null,
      people: s.inputs?.people || null,
      facilityId: facility ? String(facility._id) : null,
      facilityName: facility?.name || "",
      contactId: contact ? String(contact._id) : null,
      contactName: contact ? [contact.name, contact.title].filter(Boolean).join(", ") : "",
      phone: contact?.phone || facility?.frontDeskPhone || facility?.scheduler?.phone || "",
    };
  });
}

module.exports = { matchSnapshots };
