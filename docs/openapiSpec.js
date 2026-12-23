/**
 * OpenAPI spec for the WiserShifts API, served at /openapi.json and /api-docs.
 *
 * Built from the ROUTES table below so it stays short and easy to keep in
 * sync: [method, path, tag, summary, options].
 *   options.auth: "jwt" (default) | "link" (staff link token in the path) | "none"
 *   options.plan: the cheapest plan that has the feature (shown in the docs)
 *   options.body: example JSON request body
 *   options.query: query parameter names
 */

const ROUTES = [
  // ── Auth (accounts: owner / schedulers / viewers) ─────────────────────────
  ["post", "/auth/signup", "Auth", "Create a workspace (Free) and its owner. communities: how many they run; 2 or more also starts a group (groupName) with this community first and them as group owner", { auth: "none", body: { name: "Maria Okafor", facilityName: "Sunrise Care", communities: 4, groupName: "Sunrise Senior Living", email: "maria@example.com", password: "at-least-8", timezone: "America/New_York", termsAccepted: true, signupRole: "scheduler", heardAbout: "linkedin", referralCode: "SAFEHANDS", signupSource: { utm_source: "linkedin", landingPage: "/for/schedulers", referrer: "https://www.linkedin.com/" } } }],
  ["post", "/auth/login", "Auth", "Log in (accounts only; staff use their link)", { auth: "none", body: { email: "maria@example.com", password: "..." } }],
  ["post", "/auth/signup/tenant", "Auth", "Old signup path (same as /auth/signup; also accepts the old body)", { auth: "none" }],
  ["get", "/auth/referral-code/{code}", "Auth", "Is this a referral partner's code? Returns the partner's business name and the offer, for the signup form", { auth: "none" }],
  ["post", "/auth/login/staff", "Auth", "Old login path (same as /auth/login)", { auth: "none" }],
  ["get", "/auth/me", "Auth", "Current user, workspace, effective plan, limits and usage"],
  ["patch", "/auth/me", "Auth", "Update my name, phone, profile picture or saved view filters (roles/areas I see on the week view and Weekly Needs; only the kinds sent change)", { body: { name: "Maria Okafor", viewFilters: { schedule: { roles: ["cna"], areas: ["memory_care"] } } } }],
  ["patch", "/auth/change-password", "Auth", "Change password", { body: { currentPassword: "...", newPassword: "..." } }],
  ["post", "/auth/forgot-password", "Auth", "Email a reset link", { auth: "none", body: { email: "maria@example.com" } }],
  ["post", "/auth/reset-password", "Auth", "Set a password from a reset or invite link", { auth: "none", body: { token: "...", newPassword: "..." } }],
  ["post", "/auth/users/{id}/send-password-reset", "Auth", "Owner sends a member a new password link"],

  // ── Onboarding ────────────────────────────────────────────────────────────
  ["get", "/setup/facility-types", "Setup", "Facility types and their default roles"],
  ["post", "/setup/facility-type", "Setup", "Apply a preset: roles, shift times, starting staffing template", { body: { facilityType: "skilled_nursing", overwrite: false } }],
  ["post", "/setup/complete", "Setup", "Mark onboarding done"],

  // ── Staff (contacts, no login) ────────────────────────────────────────────
  ["get", "/staff", "Staff", "List staff", { query: ["status", "q"] }],
  ["get", "/summary/today", "Summary", "Home page: open spots today and the next two days (with who's on them), call-outs, today's shifts and how full they are, who's on now, pending time off and swaps", {}],
  ["get", "/labor/report", "Labor", "One week or one month of labor for this building: hours staffed/needed/worked, hours per resident day vs budget, cost (owners/admins), overtime (per payroll week), call-outs and no-shows, open shifts, credentials expiring, turnover watch. ?weekStart=YYYY-MM-DD (default this week) or ?month=YYYY-MM. Paid plans.", { query: ["weekStart", "month"] }],
  ["get", "/labor/trends", "Labor", "One point per week for trend lines: hours per resident day, overtime hours, call-outs, no-shows, staffed/needed hours, cost (owners/admins)", { query: ["weeks", "endWeek"] }],
  ["get", "/labor/overtime/{staffId}/options", "Labor", "For someone heading into overtime: their shifts that week that haven't started, latest first, each with up to 5 qualified people who'd stay under the limit. Reassign with PUT /schedules/{id} { staffId }. Needs schedule.manage.", { query: ["weekStart"] }],
  ["post", "/labor/report/send", "Labor", "Email the Monday labor report now to owners, admins and extra recipients (owners/admins)", {}],
  ["get", "/labor/settings", "Labor", "Budget (hours per resident day), usual residents, daily resident counts, Monday email settings; pay rates for owners/admins", {}],
  ["put", "/labor/settings", "Labor", "Update pay rates (per role, per person), overtime multiplier, budget, usual residents, Monday email (owners/admins)", { body: { payRates: [{ role: "cna", hourlyRate: 18.5 }], budgetHoursPerResidentDay: 3.2, typicalCensus: 48, mondayReport: { enabled: true, extraRecipients: ["vp@example.com"] } } }],
  ["put", "/labor/census", "Labor", "Residents by day (null removes a day; it falls back to the usual number)", { body: { entries: [{ date: "2026-10-26", residents: 47 }] } }],
  ["post", "/staff", "Staff", "Add a staff contact (name + role; phone and email optional). Sends nothing.", { body: { name: "Kim Tran", phone: "(555) 123-4567", email: "kim@example.com", roles: ["cna"], allowedShiftTypes: [], notes: "" } }],
  ["post", "/staff/bulk", "Staff", "Add many (paste from a list)", { body: { rows: [{ name: "Kim Tran", phone: "5551234567", role: "cna" }] } }],
  ["post", "/staff/import", "Staff", "Import a CSV (multipart field 'file')", { plan: "starter" }],
  ["get", "/staff/{id}", "Staff", "Get one"],
  ["patch", "/staff/{id}", "Staff", "Edit (changing the phone resets SMS consent)"],
  ["post", "/staff/{id}/archive", "Staff", "Archive: keeps history, removes future shifts, revokes link"],
  ["post", "/staff/{id}/restore", "Staff", "Restore (counts toward the plan limit)"],
  ["delete", "/staff/{id}", "Staff", "Delete (only if no history)"],
  ["get", "/staff/{id}/link", "Staff", "Their personal link"],
  ["post", "/staff/{id}/send-link", "Staff", "Text/email their link now"],
  ["post", "/staff/{id}/reset-pin", "Staff", "Forget their link PIN and sign out all their devices"],
  ["post", "/staff/{id}/rotate-link", "Staff", "New link; old one stops working", { body: { send: true } }],

  // ── Members (accounts) ────────────────────────────────────────────────────
  ["get", "/members", "Members", "List owner, schedulers and viewers"],
  ["post", "/members/invite", "Members", "Invite an admin, scheduler or viewer (role: administrator | scheduler | viewer; viewers are free). With a phone, they're emailed how to opt in to texts (never texted first)", { body: { name: "Sam", email: "sam@example.com", role: "scheduler", userPhone: "5551234567", userPhoneCountryCode: "+1" } }],
  ["post", "/members/{id}/resend-invite", "Members", "Resend invite"],
  ["patch", "/members/me", "Members", "Your own name, email and phone (alerts and the morning summary by text). textConsent: true opts you in now (recorded, then a confirmation text); without it nobody texts you", { body: { name: "Sam Lee", email: "sam@example.com", userPhone: "5551234567", userPhoneCountryCode: "+1", textConsent: true } }],
  ["patch", "/members/{id}", "Members", "Change a member's name, email, phone and/or role (owner). A new email on a pending invite resends it; a new phone gets an email on how to opt in to texts (never a text)", { body: { name: "Sam Lee", email: "sam@example.com", userPhone: "5551234567", userPhoneCountryCode: "+1", role: "viewer" } }],
  ["post", "/members/{id}/make-owner", "Members", "Transfer ownership (owner only)"],
  ["post", "/members/{id}/staff-profile", "Members", "Also put this member on the schedule (creates their staff contact)", { body: { role: "lpn", userPhone: "5551234567", userPhoneCountryCode: "+1" } }],
  ["delete", "/members/{id}", "Members", "Remove"],

  // ── Groups (several buildings, one company) ───────────────────────────────
  ["get", "/groups/me", "Groups", "My group, my group role and the communities I can open (group: null when this community isn't in a group; canCreate says whether I can start one)"],
  ["post", "/groups", "Groups", "Make this community the first of a new group, with me as group owner", { body: { name: "Magnolia Senior Living", title: "COO" } }],
  ["patch", "/groups", "Groups", "Rename the group or turn the Monday group email on/off (group owners and admins)", { body: { name: "Magnolia Senior Living", mondayReport: true } }],
  ["post", "/groups/switch", "Groups", "Open another community of my group (new session cookie for that community)", { body: { tenantId: "665f1c2e9b1e8a0012345678" } }],
  ["get", "/groups/overview", "Groups", "Group dashboard: every community's day (spots, call-outs), open spots in the next 2 days, overtime coming, hours per resident day vs target, labor cost (not for group viewers), next week sent or not, certifications; totals and a needs-attention list"],
  ["post", "/groups/report/send", "Groups", "Send the Monday group email now, to me"],
  ["post", "/groups/buildings", "Groups", "Add a new community to the group (starts empty and goes through setup; on the group invoice if the group pays). estimatedStaff suggests its plan (Starter up to 50, Growth up to 100, Premium up to 150); plan picks one", { body: { name: "Oak Hill", facilityType: "skilled_nursing", timezone: "America/New_York", estimatedStaff: 80, plan: "growth" } }],
  ["patch", "/groups/buildings/{id}", "Groups", "Change a community: name, its plan on the group invoice (changes the invoice right away, prorated, and the community's limits), or its estimated staff", { body: { name: "Oak Hill Health & Rehab", plan: "premium", estimatedStaff: 140 } }],
  ["post", "/groups/buildings/{id}/invite", "Groups", "Invite a community's own leader from the group page (role: administrator (default) | scheduler | viewer). They sign in to that community only and can invite its team and add its staff. Admins and schedulers use one of its scheduler seats", { body: { name: "Jordan Lee", email: "jordan@example.com", role: "administrator" } }],
  ["delete", "/groups/buildings/{id}", "Groups", "Take a community out of the group (it stays its own facility with everything in it; its line comes off the group invoice with prorated credit and it's on Free until its admin picks a plan; group people lose access). Not the last community: close the group instead"],
  ["post", "/groups/close", "Groups", "Close the group when one community is left (group owner): it becomes a single facility; a paying group's subscription becomes its own (same card and billing date, normal price); group-only logins are switched off. It needs an owner or administrator of its own"],
  ["get", "/groups/members", "Groups", "Group people (owner, admins, regionals, viewers) and the communities each covers"],
  ["post", "/groups/members", "Groups", "Add someone at the group level (role: group_admin | regional | group_viewer; tenantIds limits a regional or viewer to some communities, empty = all). New people get an email to set their password", { body: { name: "Dana Ortiz", email: "dana@example.com", role: "regional", title: "Regional Director", tenantIds: ["665f1c2e9b1e8a0012345678"] } }],
  ["patch", "/groups/members/{id}", "Groups", "Change a group person's role, title or communities", { body: { role: "group_viewer", tenantIds: [] } }],
  ["delete", "/groups/members/{id}", "Groups", "Remove someone's group role (a group-only account is archived)"],
  ["get", "/groups/float/candidates", "Groups", "Float pool: staff at the group's other communities who said they'll float and could take this open spot (role, certifications, no clash anywhere in the group, hours this week across every community, overtime if assigned)", { query: ["coverageId"] }],
  ["post", "/groups/float/assign", "Groups", "Put a sister community's staff member on an open spot here (uses or makes their contact here; added as not sent yet, like any shift added to a sent week)", { body: { coverageId: "665f1c2e9b1e8a0012345678", staffId: "665f1c2e9b1e8a0012345679" } }],
  ["get", "/groups/float/pool", "Groups", "Staff in my communities and whether each will float"],
  ["post", "/groups/float/willing", "Groups", "Mark a staff member as willing (or not) to pick up shifts at sister communities", { body: { staffId: "665f1c2e9b1e8a0012345679", willing: true } }],
  ["post", "/groups/copy-settings", "Groups", "Copy one community's setup to others: roles_shifts (roles, areas, shift times, certifications, rules), weekly_needs (staffing template), labor (pay rates, overtime multiplier, staffing target)", { body: { fromTenantId: "665f1c2e9b1e8a0012345678", toTenantIds: ["665f1c2e9b1e8a0012345679"], parts: ["roles_shifts", "weekly_needs", "labor"] } }],
  ["post", "/groups/billing/checkout", "Groups", "One invoice for the whole group: Stripe Checkout with a line per plan, each community on its own plan (from PATCH /groups/buildings/{id}, or suggested from its staff), less the volume discount for the group's total (5% from 3, 10% from 6, 15% from 11). First checkout gets the card trial (7 days monthly, 30 yearly)", { body: { interval: "month" } }],
  ["get", "/groups/billing/move-preview", "Groups", "For a community that pays on its own: what its subscription becomes as the group's invoice (same card, same billing date, same monthly or yearly; every community on its plan; difference prorated on the next invoice)", { query: ["tenantId"] }],
  ["post", "/groups/billing/move", "Groups", "Move a community that pays on its own onto the group's invoice: its own Stripe subscription becomes the group's. No new trial. If Stripe fails, nothing changes", { body: { tenantId: "665f1c2e9b1e8a0012345678" } }],
  ["post", "/groups/billing/portal", "Groups", "Stripe's page for the group's card and invoices"],

  // ── Settings ──────────────────────────────────────────────────────────────
  ["get", "/facility-preferences", "Settings", "Facility settings (timezone, roles, shift times, rules)"],
  ["post", "/facility-preferences", "Settings", "Update facility settings", { body: { facilityTimezone: "America/New_York", weekStartsOn: 0, roleFamilies: ["cna", "lpn", "rn"], roleWeekStarts: [{ roles: ["cook", "server"], weekStartsOn: 4 }] } }],
  ["delete", "/facility-preferences/reset", "Settings", "Reset to defaults"],
  ["get", "/staffing-template", "Schedule", "What a normal week needs"],
  ["put", "/staffing-template", "Schedule", "Save the template and re-apply it to upcoming weeks", { body: { applyTo: "unpublished", rules: [{ shiftType: "day", shiftTag: "day_1", role: "cna", unitArea: "memory care", requiredCertificationTags: ["med pass"], countsByWeekday: [5, 6, 6, 6, 6, 6, 5] }] } }],

  // ── Weeks (the schedule screen) ───────────────────────────────────────────
  ["get", "/weeks", "Schedule", "Summaries for every week in a range; opens each week (month/roster views)", { query: ["from", "to"] }],
  ["get", "/weeks/current", "Schedule", "This week's start date, previous and next"],
  ["get", "/weeks/{weekStart}", "Schedule", "Everything for one week: needs, shifts, staff, time off, counts"],
  ["get", "/weeks/{weekStart}/candidates", "Schedule", "Who can take a slot, eligible first, with reasons", { query: ["coverageId"] }],
  ["post", "/weeks/{weekStart}/publish", "Schedule", "Publish or send changes: one text/email per person; returns who wasn't reached. roles/areas publish only that section; the rest stays Not sent yet", { body: { roles: [], areas: [], resendAll: false, includeEveryone: false } }],
  ["post", "/weeks/{weekStart}/auto-fill", "Schedule", "Auto-fill open slots (Not sent yet). roles/areas fill only that section; keepLastWeek (default true) first puts last week's people back on the same Weekly Needs spots", { body: { roles: [], areas: [], keepLastWeek: true, coverageIds: [] } }],
  ["post", "/weeks/{weekStart}/slots", "Schedule", "Add a one-off need on one day (hand-edited, kept through template changes)", { body: { date: "2026-10-23", shiftType: "day", shiftTag: "day_1", role: "caregiver", unitArea: "memory care", requiredCertificationTags: [], count: 1 } }],

  // ── Coverage (needs per day) ──────────────────────────────────────────────
  ["get", "/coverage", "Schedule", "List needs", { query: ["date", "month", "year", "role"] }],
  ["post", "/coverage", "Schedule", "Add one-off needs", { body: { dates: ["2026-10-20"], shifts: [{ role: "cna", shiftType: "day", shiftTag: "day_1", requiredCount: 1 }] } }],
  ["put", "/coverage/{id}", "Schedule", "Change one day's need (pins it against template edits)", { body: { requiredCount: 7 } }],
  ["delete", "/coverage/{id}", "Schedule", "Remove a need"],
  ["delete", "/coverage/bulk", "Schedule", "Remove many", { body: { ids: [] } }],
  ["get", "/coverage/unfilled", "Schedule", "Unfilled needs for a role", { query: ["role"] }],
  ["get", "/coverage/unfilled-auto", "Schedule", "Unfilled needs (for auto-fill)"],
  ["post", "/coverage/{id}/fill-by-text", "Call-outs", "Text eligible staff; first YES gets it", { plan: "starter", body: { staffIds: [] } }],
  ["get", "/coverage/{id}/callout", "Call-outs", "Latest call-out offer and who answered"],

  // ── Shifts ────────────────────────────────────────────────────────────────
  ["get", "/schedules", "Schedule", "List shifts", { query: ["staffId", "from", "to", "status"] }],
  ["post", "/schedules", "Schedule", "Assign a shift (draft until the week is published)", { body: { staffId: "...", coverageId: "...", role: "cna", startTime: "2026-10-19T11:00:00.000Z", endTime: "2026-10-19T19:00:00.000Z", notify: true } }],
  ["get", "/schedules/{id}", "Schedule", "Get a shift"],
  ["put", "/schedules/{id}", "Schedule", "Move / reassign / change status (notifies if published, unless notify:false)"],
  ["delete", "/schedules/{id}", "Schedule", "Remove a shift"],
  ["delete", "/schedules/bulk", "Schedule", "Remove many", { body: { ids: [] } }],
  ["post", "/schedules/{id}/call-out", "Call-outs", "Mark someone out; returns who can cover. After the shift (up to 30 days, from scheduled, no-show or completed with no clock-in) it just records the call-out: afterShift true, nobody to find.", { body: { reason: "sick" } }],
  ["post", "/schedules/{id}/undo-call-out", "Call-outs", "Undo a call-out marked by mistake (before or after the shift): back to how it was. 409 SPOT_FILLED with replacements if someone was added and the spot is full; stops open call-out texts once it's covered again"],
  ["get", "/schedules/swap-requests", "Requests", "Swap requests"],
  ["post", "/schedules/swap-requests/{swapRequestId}/respond", "Requests", "Approve / deny a swap", { body: { decision: "approve" } }],
  ["post", "/schedules/{id}/swap-requests", "Requests", "Request a swap on someone's behalf", { body: { receiverStaffId: "..." } }],
  ["get", "/timeoff", "Requests", "Time-off requests"],
  ["post", "/timeoff", "Requests", "Request time off", { body: { startDate: "2026-10-25", endDate: "2026-10-26", reason: "" } }],
  ["patch", "/timeoff/{id}/review", "Requests", "Approve / deny time off", { body: { status: "approved" } }],

  // ── Bidding (shift and vacation) ─────────────────────────────────────────
  ["get", "/bids", "Bidding", "Shift and vacation bids (query kind=shift|vacation)", { query: ["kind"] }],
  ["post", "/bids", "Bidding", "Create a draft bid: slots, who's in (staffIds, in order), priority rule (seniority, rank, badge, name; manual keeps the saved order), turn time, picks per person (vacation). Shift slots can carry shiftType/shiftTag, daysOfWeek (0 = Sunday) and role, with rosterStart/rosterEnd on the bid: publishing then puts everyone on the roster", { body: { kind: "shift", name: "Patrol: Spring 2027 rotation", rosterStart: "2027-02-07", rosterEnd: "2027-08-07", slots: [{ name: "Watch I · days", detail: "6:00 AM – 4:00 PM, 4x10", capacity: 5, shiftType: "day", shiftTag: "watch_1", daysOfWeek: [1, 2, 3, 4] }], rule: { order: ["seniority", "badge"] }, turnMinutes: 240, closesAt: "2027-01-30T17:00:00-08:00", staffIds: ["..."] } }],
  ["get", "/bids/{id}", "Bidding", "A bid: slots with spots left, pick order, picks, history"],
  ["patch", "/bids/{id}", "Bidding", "Edit a draft bid (once open, only closesAt)", { body: { rule: { order: ["rank", "seniority"] } } }],
  ["delete", "/bids/{id}", "Bidding", "Delete a draft bid"],
  ["post", "/bids/{id}/open", "Bidding", "Open the bid: set the pick order and text the first person"],
  ["post", "/bids/{id}/pick", "Bidding", "Supervisor picks for the person picking now or someone skipped", { body: { staffId: "...", slotId: "..." } }],
  ["post", "/bids/{id}/pass", "Bidding", "Pass for the person picking now", { body: { staffId: "..." } }],
  ["post", "/bids/{id}/close", "Bidding", "Close an open bid early"],
  ["post", "/bids/{id}/publish", "Bidding", "Publish results to everyone; vacation picks become approved time off; shift bids with watches and a period build the roster"],

  // ── Pickup approvals (roles that need a supervisor) ──────────────────────
  ["get", "/pickup-requests", "Pickup approvals", "Open-shift pickups waiting for approval (status=pending|approved|denied)", { query: ["status"] }],
  ["post", "/pickup-requests/{id}/approve", "Pickup approvals", "Approve: the shift is assigned as a normal pickup and the person is told"],
  ["post", "/pickup-requests/{id}/deny", "Pickup approvals", "Decline, with an optional note; the person is told", { body: { note: "" } }],

  // ── Special assignments ──────────────────────────────────────────────────
  ["get", "/special-assignments", "Special assignments", "Special assignments (status=active|ended|cancelled)", { query: ["status"] }],
  ["post", "/special-assignments", "Special assignments", "Put someone on a temporary assignment: their regular shifts in the period come off (spots open up) and the assignment's shifts go on", { body: { staffId: "...", name: "Beach team detail", startDate: "2027-07-01", endDate: "2027-07-07", shiftType: "day", shiftTag: "watch_1", daysOfWeek: [1, 2, 3, 4, 5], role: null } }],
  ["post", "/special-assignments/{id}/end", "Special assignments", "End early (endDate = last day kept) or cancel (cancel: true); the regular shifts it replaced from then go back", { body: { endDate: "2027-07-03" } }],
  ["get", "/preferences/{staffId}", "Staff", "A staff member's preferences"],
  ["post", "/preferences/{staffId}", "Staff", "Set a staff member's preferences"],

  // ── Facility plan ─────────────────────────────────────────────────────────
  ["post", "/schedules/auto-generate", "Auto-fill", "Auto-fill selected needs into a draft", { plan: "starter", body: { coverageIds: [] } }],
  ["get", "/schedules/draft-schedules", "Auto-fill", "Auto-fill drafts", { plan: "starter" }],
  ["get", "/schedules/draft-schedules/{draftId}", "Auto-fill", "One draft", { plan: "starter" }],
  ["patch", "/schedules/draft-schedules/{draftId}/assignments/{assignmentId}", "Auto-fill", "Edit a draft assignment", { plan: "starter" }],
  ["post", "/schedules/draft-schedules/{draftId}/assignments/{assignmentId}/fill-ai", "Auto-fill", "AI-fill one slot", { plan: "starter" }],
  ["post", "/schedules/draft-schedules/{draftId}/publish", "Auto-fill", "Put the draft on the schedule (still draft until the week is published)", { plan: "starter" }],
  ["post", "/schedules/draft-schedules/{draftId}/discard", "Auto-fill", "Discard", { plan: "starter" }],
  ["get", "/time-tracking", "Time clock", "Time entries", { plan: "starter" }],
  ["patch", "/time-tracking/{id}/adjust", "Time clock", "Fix a time entry", { plan: "starter" }],
  ["get", "/exports/payroll/{provider}", "Time clock", "Payroll CSV (gusto | quickbooks | rippling)", { plan: "starter", query: ["from", "to", "source"] }],
  ["get", "/exports/time-entries", "Time clock", "Time entries CSV", { plan: "starter", query: ["from", "to", "provider"] }],
  ["get", "/exports/schedules", "Time clock", "Scheduled hours CSV", { plan: "starter", query: ["from", "to", "provider"] }],
  ["get", "/messages", "Messages", "Messages", { plan: "starter" }],
  ["post", "/messages", "Messages", "Message staff (also delivered by text/email)", { plan: "starter", body: { receiverIds: [], subject: "Staff meeting", body: "Monday 2pm" } }],
  ["get", "/messages/receiver/{receiverId}", "Messages", "Inbox of one person (managers) or your own", { plan: "starter" }],
  ["get", "/messages/sender/{senderId}", "Messages", "Sent by one person (managers) or yourself", { plan: "starter" }],
  ["put", "/messages/{id}/read", "Messages", "Mark read (receiver only)", { plan: "starter" }],
  ["delete", "/messages/{id}", "Messages", "Delete", { plan: "starter" }],
  ["get", "/summary/admin/{adminId}", "Dashboard", "Dashboard numbers", { plan: "starter" }],
  ["get", "/summary/staff/{staffId}", "Dashboard", "One staff member's summary"],

  // ── Workspace & billing ───────────────────────────────────────────────────
  ["get", "/tenants/me", "Workspace", "Your workspace"],
  ["delete", "/tenants/{id}", "Workspace", "Delete your workspace and everything in it (owner)"],
  ["get", "/tenants/me/branding", "Workspace", "Branding"],
  ["patch", "/tenants/me/branding", "Workspace", "Update branding", { plan: "enterprise" }],
  ["put", "/tenants/me/logo", "Workspace", "Upload logo (multipart 'logo')", { plan: "enterprise" }],
  ["delete", "/tenants/me/logo", "Workspace", "Remove logo"],
  ["post", "/billing/start-trial", "Billing", "Start the one-time 14-day Starter trial (no card)"],
  ["post", "/billing/fit-to-plan", "Billing", "After a trial ends over the limits: keep these staff and schedulers, archive the rest / make them viewers", { body: { keepStaffIds: ["..."], keepSchedulerIds: [] } }],
  ["get", "/stripe/plans", "Billing", "Plans, prices, your plan, trial and usage"],
  ["post", "/stripe/create-checkout-session", "Billing", "Stripe Checkout for Starter, Growth or Premium (first checkout gets a 7-day monthly / 30-day yearly card trial)", { body: { plan: "starter", interval: "month" } }],
  ["post", "/stripe/change-plan", "Billing", "Switch plan / interval", { body: { plan: "growth", interval: "year" } }],
  ["post", "/stripe/portal", "Billing", "Stripe customer portal (invoices, card, cancel)"],
  ["post", "/stripe/cancel-subscription", "Billing", "Cancel (at period end by default)", { body: { atPeriodEnd: true } }],
  ["post", "/stripe/webhook", "Billing", "Stripe webhook", { auth: "none" }],

  // ── Staff link (no login) ─────────────────────────────────────────────────
  ["post", "/staff-link/request", "Staff link", "Send me my link: texts/emails the link to the phone or email on file (same answer whether found or not; 5 per 15 min)", { auth: "none", body: { contact: "+15551234567" } }],
  ["get", "/s/{token}/me", "Staff link", "Who I am, my facility, what's turned on", { auth: "link" }],
  ["post", "/s/{token}/text-consent", "Staff link", "Their own yes or no to texts from their schedule page (agree: true|false). Yes is recorded with the wording, time and device, then confirmed by text", { auth: "link", body: { agree: true } }],
  ["post", "/s/{token}/pin/setup", "Staff link", "First time (PIN required): choose a 4-digit PIN; returns a device token", { auth: "link", body: { pin: "1234" } }],
  ["post", "/s/{token}/pin/verify", "Staff link", "New device: enter the PIN; returns a device token (5 tries, then 15-minute lock)", { auth: "link", body: { pin: "1234" } }],
  ["post", "/s/{token}/pin/sign-out", "Staff link", "Forget this device", { auth: "link" }],
  ["get", "/s/{token}/schedule", "Staff link", "My published shifts", { auth: "link", query: ["weekStart", "weeks", "from", "to"] }],
  ["get", "/s/{token}/open-shifts", "Staff link", "Open shifts I can take", { auth: "link", plan: "starter" }],
  ["post", "/s/{token}/open-shifts/pick-up", "Staff link", "Take an open shift", { auth: "link", plan: "starter", body: { coverageId: "..." } }],
  ["get", "/s/{token}/swap-candidates/{scheduleId}", "Staff link", "Who could take my shift", { auth: "link", plan: "starter" }],
  ["post", "/s/{token}/schedules/{id}/swap", "Staff link", "Ask to swap", { auth: "link", plan: "starter", body: { receiverStaffId: "...", note: "" } }],
  ["get", "/s/{token}/swaps", "Staff link", "My swap requests", { auth: "link", plan: "starter", query: ["view"] }],
  ["post", "/s/{token}/swaps/{swapRequestId}/respond", "Staff link", "Accept / decline a swap", { auth: "link", plan: "starter", body: { decision: "accept" } }],
  ["post", "/s/{token}/schedules/{id}/call-out", "Staff link", "I can't make this shift", { auth: "link", body: { reason: "" } }],
  ["get", "/s/{token}/time-off", "Staff link", "My time-off requests", { auth: "link" }],
  ["post", "/s/{token}/time-off", "Staff link", "Request time off (whole days)", { auth: "link", body: { startDate: "2026-10-25", endDate: "2026-10-26", reason: "" } }],
  ["get", "/s/{token}/bids", "Staff link", "Bids I'm in: my place in line, my turn, slots left", { auth: "link" }],
  ["post", "/s/{token}/bids/{id}/pick", "Staff link", "Pick a slot on my turn", { auth: "link", body: { slotId: "..." } }],
  ["post", "/s/{token}/bids/{id}/pass", "Staff link", "Pass on my turn", { auth: "link" }],
  ["get", "/s/{token}/preferences", "Staff link", "My preferences", { auth: "link" }],
  ["post", "/s/{token}/preferences", "Staff link", "Save my preferences", { auth: "link" }],
  ["get", "/s/{token}/messages", "Staff link", "Messages to me", { auth: "link", plan: "starter" }],
  ["get", "/s/{token}/time-entries", "Staff link", "My time entries", { auth: "link", plan: "starter" }],
  ["post", "/s/{token}/clock-in", "Staff link", "Clock in", { auth: "link", plan: "starter" }],
  ["post", "/s/{token}/breaks/start", "Staff link", "Start break", { auth: "link", plan: "starter" }],
  ["post", "/s/{token}/breaks/end", "Staff link", "End break", { auth: "link", plan: "starter" }],
  ["post", "/s/{token}/clock-out", "Staff link", "Clock out", { auth: "link", plan: "starter" }],

  // ── Other ─────────────────────────────────────────────────────────────────
  ["post", "/sms/inbound", "Texting", "Twilio inbound webhook (START / STOP / YES / HELP)", { auth: "none" }],
  ["post", "/nl/parse", "Other", "Parse a natural-language form"],
  ["get", "/public/tenants/{tenantId}/logo", "Other", "Workspace logo image", { auth: "none" }],
  ["get", "/public/blog", "Other", "Published blog posts from Contentful (newest first); ?audience=schedulers|directors|operators", { auth: "none", query: ["audience"] }],
  ["get", "/public/blog/{slug}", "Other", "One blog post with its rich-text body", { auth: "none" }],
  ["post", "/marketing/turnover-roi/email-summary", "Marketing", "Email a calculator summary", { auth: "none" }],
  ["post", "/marketing/cost-leak/email-summary", "Marketing", "Email a calculator summary", { auth: "none" }],
  ["post", "/marketing/call-out-cost/email-summary", "Marketing", "Email a calculator summary", { auth: "none" }],
  ["post", "/marketing/overtime-cost/email-summary", "Marketing", "Email a calculator summary", { auth: "none" }],
  ["post", "/marketing/payroll-accuracy/email-summary", "Marketing", "Email a calculator summary", { auth: "none" }],
  ["post", "/marketing/time-clock-accuracy/email-summary", "Marketing", "Email a calculator summary", { auth: "none" }],
  ["post", "/marketing/lead", "Marketing", "Save an email from a calculator, the blog or newsletter form (HQ + Klaviyo; joins the newsletter list only with newsletter: true)", { auth: "none", body: { email: "maria@example.com", source: "hours-per-resident-day", company: "Sunrise Care", summary: "3.4 hours per resident day", newsletter: true, utm: { utm_source: "linkedin" } } }],

  // ── HQ (WiserShifts' own team; separate HQ accounts and sign-in, Bearer HQ token) ──
  ["post", "/hq/auth/login", "HQ", "Sign in to HQ (HQ accounts only; workspace logins don't work here). Returns an HQ token for the Authorization header.", { auth: "none", body: { email: "joseph@wisershifts.com", password: "..." } }],
  ["get", "/hq/auth/me", "HQ", "The signed-in HQ account"],
  ["post", "/hq/auth/change-password", "HQ", "Change your HQ password (12+ characters)", { body: { currentPassword: "...", newPassword: "..." } }],
  ["get", "/hq/access", "HQ", "Whether you can open HQ"],
  ["get", "/hq/overview", "HQ", "Counts: facilities, people by role, signups, email clicks, leads, top plays, connections"],
  ["get", "/hq/connections", "HQ", "Each outside source: connected or not, which env vars it needs, last sync, last error"],
  ["get", "/hq/plays", "HQ", "Next plays: who to reach and why (signups stuck in setup, leadership not reached, upgrade, real email clicks, groups with 2+ engaged buildings, call-list follow-ups)", { query: ["role", "kind"] }],
  ["post", "/hq/plays/done", "HQ", "Mark a play done (hidden until the facts change)", { body: { key: "clicked:66f…:3", outcome: "Emailed", notes: "" } }],
  ["get", "/hq/facilities", "HQ", "Facilities we market to, with contacts and real email clicks", { query: ["q", "tier", "stage", "state", "group", "customers", "kind", "sort", "page", "limit"] }],
  ["post", "/hq/facilities", "HQ", "Add a facility (accountType building) or a company that serves many buildings (accountType company)", { body: { name: "Sunrise Care", city: "Dayton", state: "OH", group: "Sunrise Senior Living", tier: 2 } }],
  ["get", "/hq/groups", "HQ", "Every group of facilities (owner or operator), for picking one"],
  ["post", "/hq/groups", "HQ", "Add a group with its number of facilities (they start as placeholders to rename)", { body: { name: "Cavalier Senior Living", facilities: 4, state: "GA" } }],
  ["post", "/hq/facilities/setup-groups", "HQ", "Set up groups of facilities: a group record above its buildings, and numbered placeholder buildings for the ones we only have a count for (adds only what's missing)"],
  ["post", "/hq/facilities/starter-companies", "HQ", "Add the contract dining and housekeeping firms from our research as companies (only the ones not there yet)"],
  ["get", "/hq/facilities/{id}", "HQ", "One facility: contacts (with email signals), people at the group, activity, its workspace if it signed up, sister buildings"],
  ["patch", "/hq/facilities/{id}", "HQ", "Update a facility", { body: { stage: "Got scheduler name", nextDate: "2026-11-02" } }],
  ["get", "/hq/contacts", "HQ", "People (executives mostly) with email signals", { query: ["q", "role", "group", "engaged", "page", "limit"] }],
  ["post", "/hq/contacts", "HQ", "Add a person", { body: { name: "Dana Lee", title: "Director of Nursing", email: "dana@example.com", facilityId: "…" } }],
  ["patch", "/hq/contacts/{id}", "HQ", "Update a person"],
  ["get", "/hq/activities", "HQ", "Recent calls, emails and notes (filter by facility, person, plays, since a date)", { query: ["facilityId", "contactId", "playIds", "since", "limit"] }],
  ["post", "/hq/activities", "HQ", "Log a call, email, LinkedIn touch, meeting or note; also updates the facility's attempts, last call, next date and stage", { body: { facilityId: "…", kind: "call", outcome: "Voicemail", nextDate: "2026-11-03", nextStep: "Call back", stage: "Trying (no answer / voicemail)" } }],
  ["post", "/hq/import/{kind}", "HQ", "Import a CSV (multipart field 'file', or { csv }): facilities (call-list tiers), contacts (Lead Bank), activities (Outreach), linkedin (post analytics export). dryRun=1 previews.", { query: ["dryRun", "tier"] }],
  ["get", "/hq/sheets", "HQ", "Google Sheet sync: saved tabs, the service-account email to share sheets with, last results"],
  ["post", "/hq/sheets/tabs", "HQ", "List a spreadsheet's tabs (with a guess of what each holds)", { body: { url: "https://docs.google.com/spreadsheets/d/…/edit" } }],
  ["put", "/hq/sheets", "HQ", "Save which tabs to sync and what each holds", { body: { sources: [{ spreadsheetId: "1btx…", title: "WiserShifts CRM", tab: "Lead Bank", kind: "contacts" }] } }],
  ["post", "/hq/sheets/sync", "HQ", "Bring in from the saved Google Sheet tabs now (HQ is the record; only rows and fields the sheet changed come in). dryRun: true counts without saving.", { body: { dryRun: false } }],
  ["delete", "/hq/facilities/{id}", "HQ", "Remove a facility we no longer market to, with its people and history (not one with a workspace)"],
  ["delete", "/hq/contacts/{id}", "HQ", "Remove a person (their history stays on the facility)"],
  ["patch", "/hq/activities/{id}", "HQ", "Fix a logged touch: kind, outcome, notes, date, person, play", { body: { outcome: "Spoke", notes: "…" } }],
  ["delete", "/hq/activities/{id}", "HQ", "Delete a logged touch"],
  ["get", "/hq/export/{kind}", "HQ", "Download facilities, contacts or activities as CSV (backup)"],
  ["get", "/hq/playbook", "HQ", "The plays (loaded from the starting playbook the first time), the week plan and tier rules, and done-vs-target for the last 4 weeks"],
  ["put", "/hq/playbook/meta", "HQ", "Update the week plan, tier rules, north star and note"],
  ["post", "/hq/playbook/plays", "HQ", "Add a play", { body: { title: "…", channel: "calls", audience: ["director"], weeklyTarget: 10, targetUnit: "calls", countsFrom: "activities" } }],
  ["patch", "/hq/playbook/plays/{id}", "HQ", "Edit a play (steps, scripts, target…)"],
  ["delete", "/hq/playbook/plays/{id}", "HQ", "Remove a play"],
  ["get", "/hq/week", "HQ", "This week's checklist: each running play's target as specific facilities, people and content pieces, with progress; plus payments owed, referral asks due, customer check-ins, groups to grow, companies and government deadlines"],
  ["get", "/hq/pipeline", "HQ", "Every building we're working, by how far it's got (calling, reached someone, setup booked, trial, paying) from what actually happened, with last touch and next step; untouched and set-aside buildings are counted"],
  ["post", "/hq/week/refill", "HQ", "Top this week's checklist up to every play's target"],
  ["post", "/hq/week/tasks", "HQ", "Add your own to-do to this week", { body: { title: "Ask Dana for a referral", day: 2 } }],
  ["get", "/hq/week/history", "HQ", "Look back at a period: per campaign, done against target, call and email outcomes, and the log of every touch and post. Totals for calls, emails, Facebook, published, booked, replies and signups", { query: ["range", "from", "to"] }],
  ["post", "/hq/week/items/{itemId}/check", "HQ", "Tick (or untick with done: false) a to-do: logs the call or email, or marks the piece published. A call takes an outcome (booked, callback, reached, voicemail, no_answer, not_interested, wrong_number, left); left = no longer works there, with an optional replacement { name, title, phone, email }. Use \"new\" as itemId with playId, kind and refId to tick something not on the list yet", { body: { done: true, outcome: "left", replacement: { name: "Dana Lee", title: "DON" } } }],
  ["post", "/hq/week/items/{itemId}/outcome", "HQ", "After an email: mark that they replied, aren't interested, or no longer work there (left, with an optional replacement). Each ends their sequence. Empty clears it", { body: { outcome: "left", replacement: { name: "Dana Lee", title: "DON", email: "dana@example.com" } } }],
  ["delete", "/hq/week/items/{itemId}", "HQ", "Take a to-do off this week's list"],
  ["get", "/hq/success", "HQ", "Customer success: every customer we look after, with health (green/yellow/red and why), stage checklist, next check-in and log; paying workspaces are added by themselves"],
  ["post", "/hq/success", "HQ", "Start looking after a workspace that isn't paying yet (by anyone's email or the workspace name)"],
  ["patch", "/hq/success/{id}", "HQ", "Update a customer: owner, stage, next check-in, renewal date, notes, or tick a checklist item"],
  ["post", "/hq/success/{id}/log", "HQ", "Log a call, visit, meeting, email, text or note; calls, visits and meetings set the next check-in"],
  ["delete", "/hq/success/{id}/log/{entryId}", "HQ", "Remove a log entry"],
  ["get", "/hq/partners", "HQ", "Referral partners: each with their code, whether it's set up in Stripe, the workspaces that signed up with it, months paid and fees due; plus the Referral partners campaign scripts"],
  ["post", "/hq/partners", "HQ", "Add a referral partner (name, contact, type, code, fee)"],
  ["patch", "/hq/partners/{id}", "HQ", "Update a partner: details, code, status, deal (flat fee, or percent for a number of months; every change is recorded), next date, notes"],
  ["delete", "/hq/partners/{id}", "HQ", "Remove a partner (workspaces keep their code)"],
  ["post", "/hq/partners/{id}/log", "HQ", "Log a call, email, meeting, text or note; calls, emails and meetings count toward the Referral partners campaign"],
  ["delete", "/hq/partners/{id}/log/{entryId}", "HQ", "Remove a log entry"],
  ["post", "/hq/partners/{id}/fees", "HQ", "Record a payout to the partner for one workspace (amount defaults to what is owed now), or paid: false to take back the latest"],
  ["get", "/hq/gov", "HQ", "Government contract listings (SAM.gov feed and added by hand), the feed's state, and deadlines coming up"],
  ["post", "/hq/gov", "HQ", "Add a government listing by hand (state, county, city, or federal)"],
  ["post", "/hq/gov/refresh", "HQ", "Start pulling new federal listings from SAM.gov (needs SAM_GOV_API_KEY); answers 202 straight away and the pull runs in the background"],
  ["patch", "/hq/gov/{id}", "HQ", "Update a government listing: status, dates, notes, checklist"],
  ["delete", "/hq/gov/{id}", "HQ", "Remove a listing added by hand (feed listings are marked Not for us instead)"],
  ["post", "/hq/gov/portals", "HQ", "Add a place to check by hand for bids: what to search for, how often, and where the sign-up stands", { body: { name: "City of Atlanta bids", url: "https://…", level: "city", state: "GA", terms: ["staff scheduling"], everyDays: 7, registration: "not_started" } }],
  ["post", "/hq/gov/portals/starters", "HQ", "Add the starter places (Euna, Georgia Procurement Registry, Sourcewell) not there yet"],
  ["patch", "/hq/gov/portals/{id}", "HQ", "Update a place we check by hand"],
  ["delete", "/hq/gov/portals/{id}", "HQ", "Remove a place we check by hand (listings found there keep their details)"],
  ["post", "/hq/gov/portals/{id}/checked", "HQ", "Log a check of a place: how many listings you added and a note; the next check is due everyDays later", { body: { found: 1, note: "One RFQ for timekeeping" } }],
  ["get", "/hq/facebook", "HQ", "Facebook groups (with where we stand and the next step in each) and the people to message, with totals"],
  ["post", "/hq/facebook/groups", "HQ", "Add a Facebook group", { body: { name: "CNA Schedulers of Ohio", url: "https://www.facebook.com/groups/…", members: 4200, audience: ["scheduler"], allowsPages: "yes", promo: "ask" } }],
  ["patch", "/hq/facebook/groups/{id}", "HQ", "Update a Facebook group"],
  ["delete", "/hq/facebook/groups/{id}", "HQ", "Remove a Facebook group (its history stays)"],
  ["get", "/hq/facebook/groups/{id}/history", "HQ", "Everything logged for a group"],
  ["post", "/hq/facebook/groups/{id}/log", "HQ", "Log a group action (join, joined, admin, admin_followup, approved, declined, offer, answer, post); moves the group to its next step", { body: { action: "admin", notes: "" } }],
  ["post", "/hq/facebook/people", "HQ", "Add someone to message (a commenter, someone who reacted)", { body: { name: "Tina R.", groupId: "…", said: "WEEK" } }],
  ["patch", "/hq/facebook/people/{id}", "HQ", "Update someone to message"],
  ["delete", "/hq/facebook/people/{id}", "HQ", "Remove someone to message"],
  ["post", "/hq/facebook/people/{id}/log", "HQ", "Log a person action (message, followup, replied, call_booked, signed_up, not_interested)", { body: { action: "message" } }],
  ["delete", "/hq/facebook/activity/{activityId}", "HQ", "Undo a logged Facebook action (puts the group or person back)"],
  ["get", "/hq/customers/texting", "HQ", "Texts sent this month across every workspace: count, segments, estimated cost, by kind, and the top workspaces"],
  ["get", "/hq/customers/lookup", "HQ", "Find a workspace by anyone's email (or q= its name): its managers, whether they can get texts, today's numbers, and its next setup step", { query: ["email", "q"] }],
  ["post", "/hq/customers/{tenantId}/opt-in", "HQ", "Email the workspace's managers who have a phone but haven't opted in how to do it (or one of them, with userId). Never a text", { body: { userId: "…" } }],
  ["post", "/hq/customers/{tenantId}/test-message", "HQ", "Send that workspace's managers the morning summary, the next-step nudge or a sample call-out alert, for real, now", { body: { which: "summary" } }],
  ["get", "/hq/money", "HQ", "Money: the year's P&L by month (Stripe income less expenses), MRR, paying and trial customers, every subscription and expense. Stripe is read only", { query: ["year", "refresh"] }],
  ["post", "/hq/money/import", "HQ", "Import the expense sheet (a Google Sheets link anyone can view, or CSV): adds or updates each service by name", { body: { url: "https://docs.google.com/spreadsheets/d/…/edit", year: 2026 } }],
  ["post", "/hq/money/hide", "HQ", "Leave a Stripe customer (a test checkout) out of Money, or bring them back with hidden: false", { body: { customerId: "cus_…", hidden: true, label: "Test checkouts" } }],
  ["get", "/hq/money/nudge/{subscriptionId}", "HQ", "A failing subscription's unpaid invoice (amount, pay link, who it goes to) and a draft email asking them to pay. Reads Stripe only"],
  ["post", "/hq/money/nudge/{subscriptionId}", "HQ", "Email the customer the invoice's pay link. test: true (the default) sends it only to you", { body: { subject: "Your WiserShifts payment didn't go through", message: "Hi Melanie, …", test: true } }],
  ["post", "/hq/money/expenses", "HQ", "Add something we pay for", { body: { name: "Heroku", category: "Hosting", cadence: "monthly", amount: 25.67, startMonth: "2026-01" } }],
  ["patch", "/hq/money/expenses/{id}", "HQ", "Change an expense, or one month's actual cost with month and cost (cost null = back to the usual)", { body: { month: "2026-03", cost: 32 } }],
  ["delete", "/hq/money/expenses/{id}", "HQ", "Remove an expense"],
  ["get", "/hq/content-plan", "HQ", "Every content piece, with numbers for published ones (matched by link to YouTube, the website or the LinkedIn export)"],
  ["post", "/hq/content-plan", "HQ", "Add a content piece", { body: { title: "…", format: "video", channel: "youtube", audience: ["scheduler"], status: "idea" } }],
  ["patch", "/hq/content-plan/{id}", "HQ", "Update a content piece (status, dates, link…)"],
  ["delete", "/hq/content-plan/{id}", "HQ", "Remove a content piece"],
  ["get", "/hq/funnel", "HQ", "Numbers: 12 weeks of people coming in, moving through and dropping off; where everyone is now; where signups and leads come from"],
  ["get", "/hq/signups", "HQ", "Every workspace with how it's doing (setup, active, leadership reached, plan, trial, signup answers, test/demo tag) and recent calculator leads"],
  ["put", "/hq/signups/{tenantId}/tag", "HQ", "Tag a workspace as not a real customer (test, app_review, demo, other) or back to real; tagged ones are left out of customer success, check-ins, signup counts and money", { body: { kind: "test", note: "Apple reviewer" } }],
  ["get", "/hq/team", "HQ", "Each workspace with how many people it has, how many opened the app or their link this week, and how many never have (test and demo workspaces with all=1)", { query: ["all"] }],
  ["get", "/hq/team/{tenantId}", "HQ", "Everyone in one workspace and how they use WiserShifts: last seen in the app or on their link, devices, whether texts reach them, shifts, clock-ins, call-outs picked up, swaps and time off, plus a team summary with what to fix"],
  ["get", "/hq/content", "HQ", "Blog posts (Contentful, with GA4 views), YouTube channel and videos, LinkedIn posts", { query: ["refresh"] }],
  ["get", "/hq/web", "HQ", "Website (GA4) and Google search (Search Console), last 28 days", { query: ["refresh"] }],
  ["get", "/hq/email", "HQ", "Klaviyo: totals, how Klaviyo's list lines up with the CRM, and people in one group (real clickers, scanner-only, no clicks, unsubscribed, stopped, only in Klaviyo, only in the CRM)", { query: ["view", "q", "page", "limit"] }],
  ["post", "/hq/email/suppress", "HQ", "Stop emailing these addresses in Klaviyo (suppression, undoable), with a reason", { body: { emails: ["someone@example.com"], reason: "bad_reply" } }],
  ["post", "/hq/email/unsuppress", "HQ", "Start emailing them again in Klaviyo", { body: { emails: ["someone@example.com"] } }],
  ["post", "/hq/email/add-to-crm", "HQ", "Add Klaviyo-only addresses to the CRM as people", { body: { emails: ["someone@example.com"] } }],
  ["post", "/hq/sync/klaviyo", "HQ", "Pull new Klaviyo email events now (also runs hourly)"],
];

const PLAN_LABELS = { starter: "Starter (or the free trial)", enterprise: "Enterprise" };

const pathParams = (path) =>
  [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
    name,
    in: "path",
    required: true,
    schema: { type: "string" },
  }));

const buildOperation = ([method, path, tag, summary, options = {}]) => {
  const auth = options.auth || "jwt";
  const notes = [];
  if (options.plan) notes.push(`Requires the ${PLAN_LABELS[options.plan]} plan (402 PLAN_FEATURE_REQUIRED otherwise).`);
  if (auth === "link") notes.push("No login: `token` is the staff member's personal link token.");

  const operation = {
    tags: [tag],
    summary,
    ...(notes.length ? { description: notes.join(" ") } : {}),
    parameters: [
      ...pathParams(path),
      ...(options.query || []).map((name) => ({ name, in: "query", schema: { type: "string" } })),
    ],
    responses: {
      200: { description: "OK" },
      400: { $ref: "#/components/responses/Error" },
      402: { $ref: "#/components/responses/Error" },
      404: { $ref: "#/components/responses/Error" },
    },
    ...(auth === "jwt" ? { security: [{ bearerAuth: [] }] } : { security: [] }),
  };
  if (options.body) {
    operation.requestBody = {
      required: true,
      content: { "application/json": { schema: { type: "object" }, example: options.body } },
    };
  }
  return operation;
};

const buildOpenApiSpec = () => {
  const serverUrl = process.env.API_BASE_URL || "http://localhost:5000";
  const paths = {};
  for (const route of ROUTES) {
    const [method, path] = route;
    const fullPath = `/api/v1${path}`;
    paths[fullPath] = paths[fullPath] || {};
    paths[fullPath][method] = buildOperation(route);
  }

  return {
    openapi: "3.0.3",
    info: {
      title: "WiserShifts API",
      version: "2.0.0",
      description:
        "Scheduler-first scheduling for care facilities. Accounts (owner, schedulers, viewers) use a JWT; staff never log in and use their personal link (/s/{token}). Plan limits return 402 with errorCode PLAN_FEATURE_REQUIRED, PLAN_LIMIT_REACHED or OVER_PLAN_LIMIT and a trialAvailable flag.",
    },
    servers: [{ url: serverUrl }],
    tags: [...new Set(ROUTES.map((route) => route[2]))].map((name) => ({ name })),
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      },
      schemas: {
        ErrorResponse: {
          type: "object",
          properties: {
            message: { type: "string" },
            errorCode: { type: "string" },
            trialAvailable: { type: "boolean" },
          },
        },
      },
      responses: {
        Error: {
          description: "Error",
          content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } },
        },
      },
    },
    paths,
  };
};

module.exports = buildOpenApiSpec;
module.exports.ROUTES = ROUTES;
