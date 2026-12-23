const customerStore = require("./customerModuleStore");
const invoiceStkPromptStore = require("./invoiceStkPromptStore");
const { logActivity } = require("./activityLogStore");
const zohoController = require("../controllers/zoho.controller");
const getCustomerByCompanyName_JS = zohoController.getCustomerByCompanyName_JS;
const listOpenInvoicesForCustomer_JS =
  zohoController.listOpenInvoicesForCustomer_JS;
const getInvoices_JS = zohoController.getInvoices_JS;
const {
  isB2BCustomer,
  resolveAgencyForCustomer,
} = require("../utils/b2bBilling");
const {
  resolveInvoiceStkPhone,
  resolveCustomerInvoiceStkPhone,
  invoiceStkTestPhone,
  formatLocalMpesaPhone,
} = require("../utils/mpesaPhone");
const {
  canPromptInvoiceStk,
  findInvoiceById,
  invoiceBalanceDue,
  invoiceIdOf,
  stkAmountForInvoice,
} = require("../utils/invoiceStkEligibility");
const { roundMoney } = require("../utils/mpesaInvoiceMatching");

function invoiceStkConfig() {
  const testPhone = invoiceStkTestPhone();
  return {
    testPhone: testPhone ? formatLocalMpesaPhone(testPhone) || testPhone : null,
    testOverride: Boolean(testPhone),
    liveAmount: true,
  };
}

async function loadOpenInvoicesForContact(contactId) {
  if (typeof listOpenInvoicesForCustomer_JS === "function") {
    try {
      const open = await listOpenInvoicesForCustomer_JS(contactId);
      if (Array.isArray(open) && open.length) return open;
    } catch (e) {
      console.warn("invoice STK open-invoice lookup failed:", e.message);
    }
  }
  const rows = await getInvoices_JS({
    customer_id: contactId,
    per_page: 200,
    page: 1,
  });
  return Array.isArray(rows) ? rows : [];
}

async function resolveCustomerInvoiceContext(customer) {
  if (isB2BCustomer(customer)) {
    const agency = await resolveAgencyForCustomer(customer, customerStore);
    const contact = await getCustomerByCompanyName_JS(agency.name);
    if (!contact || typeof contact === "string" || !contact.contact_id) {
      const err = new Error("Agency Zoho contact was not found");
      err.status = 400;
      throw err;
    }
    return {
      agency,
      contactId: contact.contact_id,
      accountReference: customer.customerNumber,
      phoneOnFile: customer.phone || agency.phone || null,
    };
  }

  const contact = await getCustomerByCompanyName_JS(customer.customerNumber);
  if (!contact || typeof contact === "string" || !contact.contact_id) {
    const err = new Error("Customer Zoho contact was not found");
    err.status = 400;
    throw err;
  }
  return {
    agency: null,
    contactId: contact.contact_id,
    accountReference: customer.customerNumber,
    phoneOnFile: customer.phone || null,
  };
}

async function resolveZohoContactInvoiceContext(contact) {
  if (!contact?.contact_id) {
    const err = new Error("Zoho contact was not found");
    err.status = 400;
    throw err;
  }
  return {
    agency: null,
    contactId: contact.contact_id,
    accountReference:
      String(contact.company_name || contact.contact_name || "").trim() ||
      "Starlynx Utility",
    phoneOnFile: contact.mobile || contact.phone || null,
  };
}

async function resolveAgencyInvoiceContext(agency) {
  const contact = await getCustomerByCompanyName_JS(agency.name);
  if (!contact || typeof contact === "string" || !contact.contact_id) {
    const err = new Error("Agency Zoho contact was not found");
    err.status = 400;
    throw err;
  }
  const customers = await customerStore.listCustomersByAgency(agency.id);
  const billedCustomer =
    (customers || []).find((c) => c.status !== "cancelled") || customers?.[0] || null;
  return {
    agency,
    billedCustomer,
    contactId: contact.contact_id,
    accountReference: billedCustomer?.customerNumber || agency.name,
    phoneOnFile: agency.phone || billedCustomer?.phone || null,
  };
}

async function promptInvoiceStk({
  invoiceId,
  customer = null,
  agency = null,
  zohoContact = null,
  createdBy = null,
  useCustomerPhone = false,
  overridePhone = null,
}) {
  if (!invoiceId) {
    const err = new Error("invoiceId is required");
    err.status = 400;
    throw err;
  }

  let context;
  if (customer) {
    if (customer.status === "cancelled") {
      const err = new Error("Cannot prompt payment for a cancelled customer");
      err.status = 400;
      throw err;
    }
    context = await resolveCustomerInvoiceContext(customer);
  } else if (agency) {
    context = await resolveAgencyInvoiceContext(agency);
  } else if (zohoContact) {
    context = await resolveZohoContactInvoiceContext(zohoContact);
  } else {
    const err = new Error("Customer or agency is required");
    err.status = 400;
    throw err;
  }

  const invoices = await loadOpenInvoicesForContact(context.contactId);
  const invoice = findInvoiceById(invoices, invoiceId);
  if (!invoice) {
    const err = new Error("Invoice was not found or is no longer open");
    err.status = 404;
    throw err;
  }
  if (!canPromptInvoiceStk(invoice)) {
    const err = new Error("This invoice has no unpaid balance to collect");
    err.status = 400;
    throw err;
  }

  const pending = await invoiceStkPromptStore.findActivePendingByInvoiceId(
    invoiceIdOf(invoice)
  );
  if (pending) {
    const err = new Error(
      "An M-Pesa prompt is already waiting on this invoice. Try again after it expires."
    );
    err.status = 409;
    throw err;
  }

  const requestedPhone = String(overridePhone || "").trim();
  const phoneInfo = requestedPhone
    ? resolveCustomerInvoiceStkPhone(requestedPhone)
    : useCustomerPhone
      ? resolveCustomerInvoiceStkPhone(context.phoneOnFile)
      : resolveInvoiceStkPhone(context.phoneOnFile);
  if (!phoneInfo.phone) {
    const err = new Error(
      requestedPhone
        ? "Enter a valid Safaricom M-Pesa number"
        : phoneInfo.testOverride
          ? "Test STK phone is not a valid Safaricom number"
          : "A Safaricom phone number is required to send the M-Pesa prompt"
    );
    err.status = 400;
    throw err;
  }

  const balance = roundMoney(invoiceBalanceDue(invoice));
  const stkAmount = stkAmountForInvoice(balance);
  const prompt = await invoiceStkPromptStore.createPendingPrompt({
    customerId: customer?.id || context.billedCustomer?.id || null,
    agencyId: context.agency?.id || agency?.id || null,
    zohoInvoiceId: invoiceIdOf(invoice),
    invoiceNumber: invoice.invoice_number || invoice.invoiceNumber || null,
    amount: balance,
    stkAmount,
    phone: phoneInfo.phone,
    accountReference: context.accountReference,
    createdBy,
  });

  const { initiateSTKPush } = require("../controllers/mpesa.controller");
  const stk = await initiateSTKPush(
    context.accountReference,
    phoneInfo.phone,
    stkAmount,
    { liveAmount: true }
  );

  if (stk?.error || !stk?.CheckoutRequestID) {
    await invoiceStkPromptStore.cancelPendingPrompt(
      prompt.id,
      stk?.error || "STK push was not accepted"
    );
    const err = new Error(stk?.error || "Failed to initiate STK push");
    err.status = 502;
    throw err;
  }

  const saved = await invoiceStkPromptStore.attachCheckout(prompt.id, {
    checkoutRequestId: stk.CheckoutRequestID,
    merchantRequestId: stk.MerchantRequestID,
  });

  try {
    await logActivity({
      eventType: "invoice_stk_prompted",
      title: "M-Pesa invoice prompt sent",
      message: `${context.accountReference}: ${invoice.invoice_number || invoiceId} · KES ${stkAmount} to ${phoneInfo.localPhone}`,
      source: "mpesa",
      status: "pending",
      customerRef: context.accountReference,
      amount: stkAmount,
      referenceId: stk.CheckoutRequestID,
      metadata: {
        invoiceId: invoiceIdOf(invoice),
        invoiceNumber: invoice.invoice_number || null,
        testOverride: phoneInfo.testOverride,
        balanceDue: balance,
      },
    });
  } catch (e) {
    console.error("activity log (invoice STK) failed:", e.message);
  }

  return {
    ok: true,
    prompt: saved,
    payment: {
      checkoutRequestId: stk.CheckoutRequestID,
      merchantRequestId: stk.MerchantRequestID || null,
      phone: phoneInfo.localPhone,
      amount: stkAmount,
      invoiceBalance: balance,
      invoiceNumber: invoice.invoice_number || invoice.invoiceNumber || null,
      testOverride: phoneInfo.testOverride,
      liveAmount: true,
    },
  };
}

async function completeInvoiceStkFromCallback({
  checkoutRequestId,
  success,
  resultDesc,
}) {
  const prompt = await invoiceStkPromptStore.findByCheckoutRequestId(
    checkoutRequestId
  );
  if (!prompt) return null;
  if (prompt.status !== "pending") return prompt;
  return invoiceStkPromptStore.markPromptResult(prompt.id, {
    status: success ? "success" : "failed",
    resultDesc: resultDesc || (success ? "Paid" : "STK push was not completed"),
  });
}

module.exports = {
  invoiceStkConfig,
  promptInvoiceStk,
  completeInvoiceStkFromCallback,
  stkAmountForInvoice,
};
