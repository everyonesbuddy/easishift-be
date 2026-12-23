// routes/pickupRequestRoutes.js — /api/v1/pickup-requests
const express = require("express");
const router = express.Router();
const c = require("../controllers/pickupRequestController");
const auth = require("../middleware/authMiddleware");
const tenant = require("../middleware/tenantMiddleware");
const { requirePermission } = require("../middleware/roleMiddleware");

router.use(auth, tenant);
router.get("/", requirePermission("schedule.view"), c.listPickupRequests);
router.post("/:id/approve", requirePermission("schedule.manage"), c.approvePickupRequest);
router.post("/:id/deny", requirePermission("schedule.manage"), c.denyPickupRequest);

module.exports = router;
