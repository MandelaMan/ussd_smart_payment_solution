const customerStore = require("../services/customerModuleStore");
const {
  invoiceStkConfig,
  promptInvoiceStk,
} = require("../services/invoiceStkPrompt");

async function getInvoiceStkConfig(_req, res) {
  return res.json(invoiceStkConfig());
}

async function promptCustomerInvoiceStk(req, res, next) {
  try {
    const customer = await customerStore.getCustomerById(Number(req.params.id));
    if (!customer) {
      return res.status(404).json({ error: "Customer not found" });
    }
    const result = await promptInvoiceStk({
      invoiceId: req.params.invoiceId,
      customer,
      createdBy: req.user?.id || null,
    });
    return res.json(result);
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
}

async function promptAgencyInvoiceStk(req, res, next) {
  try {
    const agency = await customerStore.getAgencyById(Number(req.params.id));
    if (!agency) {
      return res.status(404).json({ error: "Agency not found" });
    }
    const result = await promptInvoiceStk({
      invoiceId: req.params.invoiceId,
      agency,
      createdBy: req.user?.id || null,
    });
    return res.json(result);
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ error: err.message });
    }
    return next(err);
  }
}

module.exports = {
  getInvoiceStkConfig,
  promptCustomerInvoiceStk,
  promptAgencyInvoiceStk,
};
