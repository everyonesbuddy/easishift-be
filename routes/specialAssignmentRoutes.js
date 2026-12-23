// routes/specialAssignmentRoutes.js — /api/v1/special-assignments
const express = require("express");
const router = express.Router();
const c = require("../controllers/specialAssignmentController");
const auth = require("../middleware/authMiddleware");
const tenant = require("../middleware/tenantMiddleware");
const { requirePermission } = require("../middleware/roleMiddleware");

router.use(auth, tenant);
router.get("/", requirePermission("schedule.view"), c.listAssignments);
router.post("/", requirePermission("schedule.manage"), c.createAssignment);
router.post("/:id/end", requirePermission("schedule.manage"), c.endAssignment);

module.exports = router;
