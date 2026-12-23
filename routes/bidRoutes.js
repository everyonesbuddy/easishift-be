// routes/bidRoutes.js — shift and vacation bidding (administrators)
const express = require("express");
const router = express.Router();
const bids = require("../controllers/bidController");
const auth = require("../middleware/authMiddleware");
const tenant = require("../middleware/tenantMiddleware");
const { requirePermission } = require("../middleware/roleMiddleware");
const { requireBidding } = require("../middleware/biddingMiddleware");

router.use(auth, tenant, requireBidding);

router.get("/", requirePermission("schedule.view"), bids.listBids);
router.post("/", requirePermission("schedule.manage"), bids.createBid);
router.get("/:id", requirePermission("schedule.view"), bids.getBid);
router.patch("/:id", requirePermission("schedule.manage"), bids.updateBid);
router.delete("/:id", requirePermission("schedule.manage"), bids.deleteBid);
router.post("/:id/open", requirePermission("schedule.manage"), bids.openBid);
router.post("/:id/pick", requirePermission("schedule.manage"), bids.pickFor);
router.post("/:id/pass", requirePermission("schedule.manage"), bids.passFor);
router.post("/:id/close", requirePermission("schedule.manage"), bids.closeBid);
router.post("/:id/publish", requirePermission("schedule.manage"), bids.publishBid);

module.exports = router;
