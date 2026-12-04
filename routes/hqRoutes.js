/**
 * HQ command center: WiserShifts' own team only. HQ has its own accounts and
 * sign-in (HqUser), separate from every workspace; workspace logins can't
 * open anything here.
 */
const express = require("express");
const multer = require("multer");
const router = express.Router();
const rateLimit = require("express-rate-limit");
const { hqAuth } = require("../middleware/hqAuthMiddleware");
const hq = require("../controllers/hqController");
const hqAuthController = require("../controllers/hqAuthController");
const team = require("../controllers/hqTeamController");
const sheets = require("../controllers/hqSheetsController");
const playbook = require("../controllers/hqPlaybookController");
const contentPlan = require("../controllers/hqContentPlanController");
const funnel = require("../controllers/hqFunnelController");
const email = require("../controllers/hqEmailController");
const week = require("../controllers/hqWeekController");
const facebook = require("../controllers/hqFacebookController");
const govContracts = require("../controllers/hqGovController");
const success = require("../controllers/hqSuccessController");
const moneyPage = require("../controllers/hqMoneyController");
const partners = require("../controllers/hqPartnersController");

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });

// Sign-in (public, limited per visitor; accounts also lock after 8 wrong tries).
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { message: "Too many tries. Wait a few minutes and try again." },
});
router.post("/auth/login", loginLimiter, hqAuthController.login);

router.use(hqAuth);
router.get("/auth/me", hqAuthController.me);
router.post("/auth/change-password", hqAuthController.changePassword);

router.get("/access", hq.getAccess);
router.get("/overview", hq.getOverview);
router.get("/connections", hq.getConnections);

router.get("/plays", hq.getPlays);
router.post("/plays/done", hq.completePlay);

router.get("/facilities", hq.listFacilities);
router.post("/facilities", hq.createFacility);
router.post("/facilities/starter-companies", hq.addStarterCompanies);
router.post("/facilities/setup-groups", hq.setupGroupsRoute);
router.get("/groups", hq.listGroups);
router.post("/groups", hq.createGroup);
router.get("/facilities/:id", hq.getFacility);
router.patch("/facilities/:id", hq.updateFacility);
router.delete("/facilities/:id", hq.deleteFacility);

router.get("/contacts", hq.listContacts);
router.post("/contacts", hq.createContact);
router.patch("/contacts/:id", hq.updateContact);
router.delete("/contacts/:id", hq.deleteContact);

router.get("/activities", hq.listActivities);
router.post("/activities", hq.createActivity);
router.patch("/activities/:id", hq.updateActivity);
router.delete("/activities/:id", hq.deleteActivity);

router.get("/export/:kind", hq.exportCsv);

router.post("/import/:kind", upload.single("file"), hq.importCsv);

router.get("/sheets", sheets.getSheets);
router.post("/sheets/tabs", sheets.listTabs);
router.put("/sheets", sheets.saveSheets);
router.post("/sheets/sync", sheets.syncSheets);

router.get("/playbook", playbook.getPlaybook);
router.put("/playbook/meta", playbook.updateMeta);
router.post("/playbook/plays", playbook.createPlay);
router.patch("/playbook/plays/:id", playbook.updatePlay);
router.delete("/playbook/plays/:id", playbook.deletePlay);

router.get("/week", week.getWeek);
router.get("/pipeline", week.getPipeline);
router.get("/week/history", require("../controllers/hqHistoryController").getHistory);
router.post("/week/refill", week.refill);
router.post("/week/tasks", week.addTask);
router.post("/week/items/:itemId/check", week.check);
router.post("/week/items/:itemId/outcome", week.setOutcome);
router.delete("/week/items/:itemId", week.removeItem);

router.get("/success", success.list);
router.post("/success", success.add);
router.patch("/success/:id", success.update);
router.post("/success/:id/log", success.log);
router.delete("/success/:id/log/:entryId", success.removeLog);
router.get("/partners", partners.list);
router.post("/partners", partners.create);
router.patch("/partners/:id", partners.update);
router.delete("/partners/:id", partners.remove);
router.post("/partners/:id/log", partners.log);
router.delete("/partners/:id/log/:entryId", partners.removeLog);
router.post("/partners/:id/fees", partners.fee);
router.get("/gov", govContracts.list);
router.post("/gov", govContracts.create);
router.post("/gov/refresh", govContracts.refresh);
router.post("/gov/portals", govContracts.createPortal);
router.post("/gov/portals/starters", govContracts.addStarterPortals);
router.patch("/gov/portals/:id", govContracts.updatePortal);
router.delete("/gov/portals/:id", govContracts.removePortal);
router.post("/gov/portals/:id/checked", govContracts.checkedPortal);
router.patch("/gov/:id", govContracts.update);
router.delete("/gov/:id", govContracts.remove);
router.get("/facebook", facebook.getAll);
router.post("/facebook/groups", facebook.createGroup);
router.patch("/facebook/groups/:id", facebook.updateGroup);
router.delete("/facebook/groups/:id", facebook.deleteGroup);
router.get("/facebook/groups/:id/history", facebook.groupHistory);
router.post("/facebook/groups/:id/log", facebook.logGroup);
router.post("/facebook/people", facebook.createPerson);
router.patch("/facebook/people/:id", facebook.updatePerson);
router.delete("/facebook/people/:id", facebook.deletePerson);
router.post("/facebook/people/:id/log", facebook.logPerson);
router.delete("/facebook/activity/:activityId", facebook.undo);

router.get("/customers/texting", require("../controllers/hqCustomerTestController").texting);
router.get("/customers/lookup", require("../controllers/hqCustomerTestController").lookup);
router.post("/customers/:tenantId/test-message", require("../controllers/hqCustomerTestController").sendTest);
router.post("/customers/:tenantId/opt-in", require("../controllers/hqCustomerTestController").sendOptIn);
router.get("/money", moneyPage.getMoney);
router.post("/money/import", moneyPage.importSheet);
router.post("/money/hide", moneyPage.hideCustomer);
router.get("/money/nudge/:subscriptionId", moneyPage.previewNudge);
router.post("/money/nudge/:subscriptionId", moneyPage.sendNudge);
router.post("/money/expenses", moneyPage.createExpense);
router.patch("/money/expenses/:id", moneyPage.updateExpense);
router.delete("/money/expenses/:id", moneyPage.deleteExpense);

router.get("/content-plan", contentPlan.listItems);
router.post("/content-plan", contentPlan.createItem);
router.patch("/content-plan/:id", contentPlan.updateItem);
router.delete("/content-plan/:id", contentPlan.deleteItem);

router.get("/funnel", funnel.getFunnel);

router.get("/signups", hq.getSignups);
router.put("/signups/:tenantId/tag", hq.tagWorkspace);
router.get("/team", team.list);
router.get("/team/:tenantId", team.get);
router.get("/content", hq.getContent);
router.get("/web", hq.getWeb);
router.get("/email", email.getEmail);
router.post("/email/suppress", email.suppress);
router.post("/email/unsuppress", email.unsuppress);
router.post("/email/add-to-crm", email.addToCrm);
router.post("/sync/klaviyo", hq.syncKlaviyo);

module.exports = router;
