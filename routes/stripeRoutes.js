const express = require("express");
const router = express.Router();
const bodyParser = require("body-parser");
const {
  createCheckoutSession,
  handleWebhook,
  cancelSubscription,
  getPlans,
  changePlan,
  createPortalSession,
} = require("../controllers/stripeController");
const auth = require("../middleware/authMiddleware");
const tenant = require("../middleware/tenantMiddleware");
const { requirePermission } = require("../middleware/roleMiddleware");

// Stripe webhook (signature verified in the controller)
router.post(
  "/webhook",
  bodyParser.raw({ type: "application/json" }),
  handleWebhook,
);

// A building on its group's invoice is billed from the group overview.
const notGroupBilled = (req, res, next) =>
  req.tenant?.billedByGroup
    ? res.status(409).json({ message: "This community is on your group's invoice. Manage billing from the group overview.", errorCode: "BILLED_BY_GROUP" })
    : next();

// A community in a group buys its plan on the group's invoice, not on its own
// (one that already pays on its own can still manage that, and can be moved
// onto the group invoice from group billing).
const notNewInGroup = (req, res, next) =>
  req.tenant?.groupId && !req.tenant?.stripeSubscriptionId
    ? res.status(409).json({ message: "This community is part of a group. Plans are bought for the whole group from group billing.", errorCode: "IN_GROUP" })
    : next();

const billing = [auth, tenant, requirePermission("billing.manage"), notGroupBilled];

router.get("/plans", auth, tenant, requirePermission("billing.view"), getPlans);
router.post("/create-checkout-session", ...billing, notNewInGroup, createCheckoutSession);
router.post("/change-plan", ...billing, changePlan);
router.post("/portal", ...billing, createPortalSession);
router.post("/cancel-subscription", ...billing, cancelSubscription);

module.exports = router;
