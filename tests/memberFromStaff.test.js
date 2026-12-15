const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");

// Stub the modules memberController pulls in, before it loads.
const stub = (rel, exports) => {
  const file = require.resolve(path.join("..", rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
const sent = [];
const archived = [];
stub("utils/sendEmail", { sendEmail: async (to, subject, html) => (sent.push({ to, subject, html }), { success: true }) });
stub("utils/passwordLinks", { createPasswordSetupLink: async () => "https://app.test/set-password?t=abc", getPasswordSetupValidityText: () => "link works for 7 days" });
stub("utils/planLimits", { assertLimit: async () => {} });
stub("controllers/staffController", {
  createStaffContact: async () => ({ status: 201, body: {} }),
  archiveStaffMember: async (tenantId, staff) => (archived.push(String(staff._id)), { removedFutureShifts: 2, cancelledSwaps: 0 }),
});

const User = require("../models/userModel");
const { inviteMember } = require("../controllers/memberController");

const TENANT = "64b000000000000000000001";
const STAFF_ID = "64b000000000000000000002";
let staffDoc;
let created;
User.findOne = (q) => {
  // Staff lookup (awaited directly) vs. the "email already has a login" check (.select().lean()).
  if (q.loginEnabled === false) return Promise.resolve(staffDoc && String(q._id) === STAFF_ID && String(q.tenantId) === TENANT ? staffDoc : null);
  return { select: () => ({ lean: async () => null }) };
};
User.create = async (doc) => (created = { _id: "64b000000000000000000003", ...doc });

const call = async (body) => {
  const out = {};
  const res = { status(c) { out.status = c; return res; }, json(b) { out.body = b; return res; } };
  await inviteMember({ body, tenantId: TENANT, tenant: { name: "Maple Grove" }, user: { name: "Dana" } }, res, (e) => { throw e; });
  return out;
};

test("an owner gives a staff member a scheduler login: name and email come from the staff record, and the set-password email goes out", async () => {
  staffDoc = { _id: STAFF_ID, name: "Rosa Diaz", email: "rosa@example.test" };
  sent.length = 0; archived.length = 0;
  const out = await call({ staffId: STAFF_ID, role: "scheduler", name: "ignored", email: "ignored@x.test" });
  assert.equal(out.status, 201);
  assert.equal(created.email, "rosa@example.test");
  assert.equal(created.name, "Rosa Diaz");
  assert.deepEqual(created.roles, ["scheduler"]);
  assert.equal(created.loginEnabled, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "rosa@example.test");
  assert.match(sent[0].html, /set-password/);
  assert.equal(out.body.staffProfileId, STAFF_ID, "still on the schedule by default");
  assert.deepEqual(archived, []);
});

test("keepOnSchedule false also takes them off the schedule", async () => {
  staffDoc = { _id: STAFF_ID, name: "Rosa Diaz", email: "rosa@example.test" };
  sent.length = 0; archived.length = 0;
  const out = await call({ staffId: STAFF_ID, role: "scheduler", keepOnSchedule: false });
  assert.equal(out.status, 201);
  assert.deepEqual(archived, [STAFF_ID]);
  assert.equal(out.body.removedFromSchedule, true);
  assert.equal(out.body.staffProfileId, null);
});

test("a staff member with no email can't get a login yet", async () => {
  staffDoc = { _id: STAFF_ID, name: "Rosa Diaz", email: null };
  sent.length = 0;
  const out = await call({ staffId: STAFF_ID, role: "scheduler" });
  assert.equal(out.status, 400);
  assert.equal(out.body.errorCode, "STAFF_NO_EMAIL");
  assert.equal(sent.length, 0);
});

test("another facility's staff member is not found", async () => {
  staffDoc = null;
  const out = await call({ staffId: STAFF_ID, role: "scheduler" });
  assert.equal(out.status, 404);
});
