// controllers/specialAssignmentController.js
const mongoose = require("mongoose");
const SpecialAssignment = require("../models/specialAssignmentModel");
const User = require("../models/userModel");
const FacilityPreferences = require("../models/facilityPreferencesModel");
const { assignmentProblem, startAssignment, endAssignment } = require("../utils/specialAssignments");
const { sendToStaff, escapeHtml, firstName } = require("../utils/notify");
const { getEffectivePlanKey } = require("../config/plans");

const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ""));

const enabled = async (tenantId) =>
  Boolean((await FacilityPreferences.findOne({ tenantId }).select("specialAssignments").lean())?.specialAssignments?.enabled);

const view = (a, person) => ({
  _id: a._id,
  staffId: a.staffId,
  name: a.name,
  note: a.note,
  startDate: a.startDate,
  endDate: a.endDate,
  shiftType: a.shiftType,
  shiftTag: a.shiftTag,
  daysOfWeek: a.daysOfWeek,
  role: a.role,
  status: a.status,
  created: a.created,
  replacedCount: (a.replaced || []).length,
  person: person ? { _id: person._id, name: person.name, roles: person.roles, rank: person.rank || null } : null,
  createdAt: a.createdAt,
  endedAt: a.endedAt,
});

exports.listAssignments = async (req, res, next) => {
  try {
    const filter = { tenantId: req.tenantId };
    if (["active", "ended", "cancelled"].includes(req.query.status)) filter.status = req.query.status;
    const rows = await SpecialAssignment.find(filter).sort({ startDate: -1 }).limit(200).lean();
    const people = await User.find({ _id: { $in: rows.map((r) => r.staffId) } }).select("name roles rank").lean();
    const byId = new Map(people.map((p) => [String(p._id), p]));
    res.json(rows.map((r) => view(r, byId.get(String(r.staffId)))));
  } catch (err) {
    next(err);
  }
};

exports.createAssignment = async (req, res, next) => {
  try {
    if (!(await enabled(req.tenantId))) {
      return res.status(403).json({ message: "Special assignments are off. Turn them on in Facility Preferences → Industry and features.", errorCode: "SPECIAL_ASSIGNMENTS_OFF" });
    }
    const b = req.body || {};
    if (!isId(b.staffId)) return res.status(400).json({ message: "Pick who's going on the assignment" });
    const person = await User.findOne({ _id: b.staffId, tenantId: req.tenantId, loginEnabled: false });
    if (!person) return res.status(404).json({ message: "Staff not found" });
    const input = {
      name: String(b.name || "").trim().slice(0, 80),
      note: String(b.note || "").trim().slice(0, 300),
      startDate: String(b.startDate || ""),
      endDate: String(b.endDate || ""),
      shiftType: String(b.shiftType || ""),
      shiftTag: String(b.shiftTag || ""),
      daysOfWeek: Array.isArray(b.daysOfWeek) ? [...new Set(b.daysOfWeek.map(Number))].sort() : [],
      role: b.role ? String(b.role).trim().toLowerCase().slice(0, 40) : null,
    };
    const problem = assignmentProblem(input);
    if (problem) return res.status(400).json({ message: problem });

    const assignment = new SpecialAssignment({ tenantId: req.tenantId, staffId: person._id, createdBy: req.user._id, ...input });
    const result = await startAssignment({ assignment, person, byUserId: req.user._id });
    await assignment.save();

    try {
      await sendToStaff({
        tenant: req.tenant,
        planKey: getEffectivePlanKey(req.tenant),
        staff: person,
        kind: "special_assignment",
        refId: assignment._id,
        sms: `${req.tenant.name}: you're on special assignment "${input.name}" from ${input.startDate} to ${input.endDate}. Your schedule has been updated.`,
        emailSubject: `Special assignment: ${input.name}`,
        emailHtml: `<p>Hi ${escapeHtml(firstName(person.name))},</p><p>You're on special assignment <strong>${escapeHtml(input.name)}</strong> from ${escapeHtml(input.startDate)} to ${escapeHtml(input.endDate)}. Your regular shifts in that period are replaced; your schedule has been updated.</p>`,
      });
    } catch (err) {
      console.error("Special assignment message failed:", err && err.message ? err.message : err);
    }
    res.status(201).json({ ...view(assignment, person), result });
  } catch (err) {
    next(err);
  }
};

/** End early (endDate = last day kept) or cancel (cancel: true). */
exports.endAssignment = async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ message: "Assignment not found" });
    const assignment = await SpecialAssignment.findOne({ _id: req.params.id, tenantId: req.tenantId });
    if (!assignment) return res.status(404).json({ message: "Assignment not found" });
    if (assignment.status !== "active") return res.status(409).json({ message: `Already ${assignment.status}` });
    const cancel = req.body?.cancel === true;
    let fromKey = assignment.startDate;
    if (!cancel) {
      const last = String(req.body?.endDate || "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(last) || last < assignment.startDate || last > assignment.endDate) {
        return res.status(400).json({ message: `The new last day must be between ${assignment.startDate} and ${assignment.endDate}` });
      }
      const d = new Date(`${last}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 1);
      fromKey = d.toISOString().slice(0, 10);
    }
    const result = await endAssignment({ assignment, fromKey });
    assignment.status = cancel ? "cancelled" : "ended";
    if (!cancel) assignment.endDate = String(req.body.endDate);
    assignment.endedAt = new Date();
    await assignment.save();
    const person = await User.findById(assignment.staffId).select("name roles rank").lean();
    res.json({ ...view(assignment, person), result });
  } catch (err) {
    next(err);
  }
};
