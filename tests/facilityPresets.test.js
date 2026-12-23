const test = require("node:test");
const assert = require("node:assert/strict");

const {
  FACILITY_TYPES,
  getPresetPreferences,
  getPresetTemplateRules,
  weekdaysWeekends,
} = require("../config/facilityPresets");

test("weekday/weekend counts are Sunday-first", () => {
  assert.deepEqual(weekdaysWeekends(3, 2), [2, 3, 3, 3, 3, 3, 2]);
});

test("every template rule points at a real shift slot and role", () => {
  for (const type of FACILITY_TYPES) {
    const prefs = getPresetPreferences(type);
    const slots = new Set(
      prefs.shiftTypeDefinitions.flatMap((def) =>
        def.timeSlots.map((slot) => `${def.key}:${slot.tag}`),
      ),
    );
    for (const rule of getPresetTemplateRules(type)) {
      assert.ok(slots.has(`${rule.shiftType}:${rule.shiftTag}`), `${type} ${rule.shiftTag}`);
      assert.ok(prefs.roleFamilies.includes(rule.role), `${type} ${rule.role}`);
      assert.equal(rule.countsByWeekday.length, 7);
    }
  }
});

test("overnight slots are flagged", () => {
  const night = getPresetPreferences("skilled_nursing").shiftTypeDefinitions.find(
    (def) => def.key === "night",
  );
  assert.equal(night.timeSlots[0].spansOvernight, true);
  assert.equal(getPresetTemplateRules("skilled_nursing").length, 9);
});

test("presets are copies, not shared objects", () => {
  const a = getPresetTemplateRules("assisted_living");
  a[0].countsByWeekday[0] = 99;
  assert.notEqual(getPresetTemplateRules("assisted_living")[0].countsByWeekday[0], 99);
});

test("presets: other 24/7 care teams (group homes, behavioral health, hospice houses)", () => {
  for (const type of ["group_home", "behavioral_health", "hospice_house"]) {
    assert.ok(FACILITY_TYPES.includes(type), type);
    const prefs = getPresetPreferences(type);
    assert.ok(prefs.roleFamilies.length >= 2, `${type} has roles`);
    // Every rule's role is one of the preset's roles, and every shift it uses exists.
    const shifts = new Set(prefs.shiftTypeDefinitions.map((d) => d.key));
    for (const r of getPresetTemplateRules(type)) {
      assert.ok(prefs.roleFamilies.includes(r.role), `${type}: ${r.role}`);
      assert.ok(shifts.has(r.shiftType), `${type}: ${r.shiftType}`);
    }
  }
  const Tenant = require("../models/tenantModel");
  const allowed = Tenant.schema.path("facilityType").enumValues;
  for (const type of FACILITY_TYPES) assert.ok(allowed.includes(type), `tenant accepts ${type}`);
});

test("police / public safety: police roles, 10-hour watches", () => {
  const prefs = getPresetPreferences("police_public_safety");
  assert.deepEqual(prefs.roleFamilies, ["officer", "sergeant", "lieutenant", "dispatcher"]);
  const swing = prefs.shiftTypeDefinitions.find((d) => d.key === "evening").timeSlots[0];
  assert.equal(swing.spansOvernight, true, "Watch II runs past midnight");
});

test("industry: police setup turns on bidding, overtime codes and special assignments; care leaves them off", () => {
  const { industryDefaults, industryForFacilityType, featureOn } = require("../config/industries");
  assert.equal(industryForFacilityType("police_public_safety"), "public_safety");
  assert.equal(industryForFacilityType("skilled_nursing"), "care");
  const police = industryDefaults("public_safety", ["officer", "sergeant", "dispatcher"]);
  assert.equal(police.industry, "public_safety");
  assert.equal(police["bidding.enabled"], true);
  assert.deepEqual(police["overtime.codes"], ["voluntary", "mandatory", "dedicated", "comp"]);
  assert.deepEqual(police["overtime.approvalRoles"], ["dispatcher"], "dispatch pickups need approval; patrol's don't");
  const care = industryDefaults("care", ["cna"]);
  assert.equal(care["bidding.enabled"], false);
  assert.equal(care["specialAssignments.enabled"], false);
  assert.equal(featureOn({ overtime: { approvalRoles: ["dispatcher"] } }, "pickupApproval"), true);
  assert.equal(featureOn(null, "bidding"), false);
});

test("pickup approval: only the listed roles wait for a supervisor", () => {
  const { needsApproval } = require("../utils/pickupApproval");
  const prefs = { overtime: { approvalRoles: ["dispatcher"] } };
  assert.equal(needsApproval(prefs, "dispatcher"), true);
  assert.equal(needsApproval(prefs, "Dispatcher"), true);
  assert.equal(needsApproval(prefs, "officer"), false, "patrol pickups are assigned right away");
  assert.equal(needsApproval({}, "dispatcher"), false);
});
