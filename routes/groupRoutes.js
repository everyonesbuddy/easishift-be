/**
 * Group routes: several buildings under one company (controllers/groupController.js).
 */
const express = require("express");
const router = express.Router();
const g = require("../controllers/groupController");
const auth = require("../middleware/authMiddleware");

router.use(auth);

router.get("/me", g.getMine);
router.post("/", g.createGroup);
router.patch("/", g.updateGroup);
router.post("/switch", g.switchBuilding);
router.get("/overview", g.getOverview);
router.post("/report/send", g.sendReportNow);
router.post("/buildings", g.addBuilding);
router.patch("/buildings/:id", g.renameBuilding);
router.post("/buildings/:id/invite", g.inviteToBuilding);
router.delete("/buildings/:id", g.removeBuilding);
router.post("/close", g.closeGroup);
router.get("/members", g.listMembers);
router.post("/members", g.addMember);
router.patch("/members/:id", g.updateMember);
router.delete("/members/:id", g.removeMember);
router.get("/float/candidates", g.floatCandidates);
router.post("/float/assign", g.floatAssign);
router.get("/float/pool", g.floatPool);
router.post("/float/willing", g.floatWilling);
router.post("/copy-settings", g.copySettings);
router.post("/billing/checkout", g.billingCheckout);
router.post("/billing/portal", g.billingPortal);
router.get("/billing/move-preview", g.moveBillingPreview);
router.post("/billing/move", g.moveBilling);

module.exports = router;
