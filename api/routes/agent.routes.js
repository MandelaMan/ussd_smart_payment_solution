const express = require("express");
const { authenticateApiKey, requireScope } = require("../middleware/apiKeyAuth");
const {
  getIndex,
  getMe,
  listCustomers,
  getCustomer,
  listTransactions,
  listPackages,
  listBuildings,
  getLeads,
  postLead,
} = require("../controllers/agent.controller");

const router = express.Router();

router.use(authenticateApiKey);

router.get("/", getIndex);
router.get("/me", getMe);
router.get("/customers", requireScope("customers.view"), listCustomers);
router.get("/customers/:id", requireScope("customers.view"), getCustomer);
router.get("/transactions", requireScope("transactions.view"), listTransactions);
router.get("/packages", requireScope("packages.view"), listPackages);
router.get("/buildings", requireScope("buildings.view"), listBuildings);
router.get("/leads", requireScope("leads.view"), getLeads);
router.post("/leads", requireScope("leads.create"), postLead);

module.exports = router;
