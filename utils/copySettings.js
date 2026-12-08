/**
 * Group standards: copy one community's setup to others in the group, so a
 * new building starts from how the group already runs instead of from zero.
 *
 * parts:
 *  - "roles_shifts": roles, unit areas, shift times, certifications and
 *    scheduling rules (not the time zone or time clock location)
 *  - "weekly_needs": the staffing template (what a normal week needs)
 *  - "labor": pay rates by role, overtime multiplier, staffing target
 *    (not census or per-person rates)
 */
const Tenant = require("../models/tenantModel");
const FacilityPreferences = require("../models/facilityPreferencesModel");
const StaffingTemplate = require("../models/staffingTemplateModel");
const LaborSettings = require("../models/laborSettingsModel");
const { syncTemplateToWeeks } = require("./weekService");

const PARTS = ["roles_shifts", "weekly_needs", "labor"];

const PREF_FIELDS = [
  "schedulingPattern",
  "weeklyOvertimeThresholdHours",
  "fairnessLookbackDays",
  "shiftReminderLeadHours",
  "shiftReminderMode",
  "notifyStaffOnCoveragePost",
  "staffLinkPinRequired",
  "weekStartsOn",
  "roleWeekStarts",
  "excludeOvertimeOnCallout",
  "roleFamilies",
  "unitAreas",
  "shiftTypes",
  "shiftTypeDefinitions",
  "certificationTags",
];

/** The fields to copy for each part (pure). */
function pick(source, fields) {
  const out = {};
  for (const f of fields) if (source && source[f] !== undefined) out[f] = source[f];
  return out;
}

const stripIds = (rows = []) =>
  rows.map((r) => {
    // eslint-disable-next-line no-unused-vars
    const { _id, ...rest } = r;
    return rest;
  });

/**
 * Copies `parts` from one building to others (all in `groupId`).
 * A building that wasn't set up yet is marked set up when its roles,
 * shifts and weekly needs all come over (it goes straight to adding staff).
 */
async function copySettings({ groupId, fromTenantId, toTenantIds, parts, userId }) {
  const wanted = parts.filter((p) => PARTS.includes(p));
  const all = await Tenant.find({ groupId, _id: { $in: [fromTenantId, ...toTenantIds] } }).select("name facilityType setupCompletedAt").lean();
  const source = all.find((t) => String(t._id) === String(fromTenantId));
  const targets = all.filter((t) => String(t._id) !== String(fromTenantId) && toTenantIds.map(String).includes(String(t._id)));
  if (!source || targets.length !== new Set(toTenantIds.map(String)).size) {
    throw Object.assign(new Error("Those communities aren't all in this group"), { statusCode: 400 });
  }
  const [prefs, template, labor] = await Promise.all([
    wanted.includes("roles_shifts") ? FacilityPreferences.findOne({ tenantId: source._id }).lean() : null,
    wanted.includes("weekly_needs") ? StaffingTemplate.findOne({ tenantId: source._id }).lean() : null,
    wanted.includes("labor") ? LaborSettings.findOne({ tenantId: source._id }).lean() : null,
  ]);

  const done = [];
  for (const t of targets) {
    if (prefs) {
      await FacilityPreferences.updateOne({ tenantId: t._id }, { $set: pick(prefs, PREF_FIELDS) }, { upsert: true });
    }
    if (template) {
      await StaffingTemplate.updateOne(
        { tenantId: t._id },
        { $set: { rules: stripIds(template.rules), updatedBy: userId } },
        { upsert: true },
      );
      // Draft weeks already made pick up the new needs (published ones are left alone).
      await syncTemplateToWeeks({ tenantId: t._id, applyTo: "unpublished" }).catch((err) =>
        console.error(`Copy settings: syncing weeks for ${t._id} failed:`, err?.message || err),
      );
    }
    if (labor) {
      await LaborSettings.updateOne(
        { tenantId: t._id },
        {
          $set: {
            payRates: stripIds(labor.payRates),
            overtimeMultiplier: labor.overtimeMultiplier,
            budgetHoursPerResidentDay: labor.budgetHoursPerResidentDay,
            updatedBy: userId,
          },
        },
        { upsert: true },
      );
    }
    const finishesSetup = !t.setupCompletedAt && prefs && template;
    if (finishesSetup) {
      await Tenant.updateOne(
        { _id: t._id, setupCompletedAt: null },
        { $set: { setupCompletedAt: new Date(), ...(t.facilityType ? {} : { facilityType: source.facilityType }) } },
      );
    }
    done.push({ _id: t._id, name: t.name, setupFinished: Boolean(finishesSetup) });
  }
  return { from: { _id: source._id, name: source.name }, parts: wanted, updated: done };
}

module.exports = { copySettings, PARTS, PREF_FIELDS, pick };
