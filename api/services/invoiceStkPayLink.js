const { query } = require("../config/db");
const customerStore = require("./customerModuleStore");
const { promptInvoiceStk } = require("./invoiceStkPrompt");
const { fetchZohoRecord } = require("./zoho/zohoListApi");
const {
  updateInvoice_JS,
  getContactFull_JS,
} = require("../controllers/zoho.controller");
const {
  canPromptInvoiceStk,
  invoiceBalanceDue,
  invoiceIdOf,
} = require("../utils/invoiceStkEligibility");
const { resolveCustomerInvoiceStkPhone } = require("../utils/mpesaPhone");
const {
  invoiceStkPayUrl,
  mergeInvoiceStkPayTerms,
  invoiceHasPayUrl,
  invoiceCustomPayUrl,
  invoicePayLinkCustomFields,
  verifyInvoicePayToken,
  invoicePayLinksMayStampZoho,
} = require("../utils/invoiceStkPayLink");

async function getInvoiceDetail(invoiceId) {
  const id = String(invoiceId || "").trim();
  if (!id) return null;
  return fetchZohoRecord("invoices", id);
}

async function findLocalCustomerIdByInvoice(invoiceId) {
  const rows = await query(
    `SELECT customer_id
     FROM zoho_customer_invoices
     WHERE invoice_id = ?
     ORDER BY updated_at DESC
     LIMIT 1`,
    [String(invoiceId)]
  );
  return rows[0]?.customer_id != null ? Number(rows[0].customer_id) : null;
}

async function findAgencyByName(name) {
  const trimmed = String(name || "").trim();
  if (!trimmed) return null;
  const rows = await query(`SELECT id FROM agencies WHERE name = ? LIMIT 1`, [
    trimmed,
  ]);
  if (!rows[0]?.id) return null;
  return customerStore.getAgencyById(rows[0].id);
}

async function resolvePayerForInvoice(invoice) {
  const invoiceId = invoiceIdOf(invoice);
  const localCustomerId = invoiceId
    ? await findLocalCustomerIdByInvoice(invoiceId)
    : null;
  if (localCustomerId) {
    const customer = await customerStore.getCustomerById(localCustomerId);
    if (customer) return { customer, agency: null };
  }

  const refs = [
    invoice?.reference_number,
    invoice?.customer_name,
    invoice?.company_name,
  ]
    .map((value) => String(value || "").trim())
    .filter(Boolean);

  for (const ref of refs) {
    const found = await customerStore.findCustomerByNumber(ref);
    if (found?.id) {
      const customer = await customerStore.getCustomerById(found.id);
      if (customer) return { customer, agency: null };
    }
  }

  for (const ref of refs) {
    const agency = await findAgencyByName(ref);
    if (agency) return { customer: null, agency, zohoContact: null };
  }

  if (invoice?.customer_id) {
    const contact = await getContactFull_JS(invoice.customer_id);
    if (contact?.contact_id) {
      const company = String(contact.company_name || "").trim();
      if (company) {
        const found = await customerStore.findCustomerByNumber(company);
        if (found?.id) {
          const customer = await customerStore.getCustomerById(found.id);
          if (customer) return { customer, agency: null, zohoContact: null };
        }
        const agency = await findAgencyByName(company);
        if (agency) return { customer: null, agency, zohoContact: null };
      }
      return { customer: null, agency: null, zohoContact: contact };
    }
  }

  return { customer: null, agency: null, zohoContact: null };
}

function phoneOnFileForPayer({ customer, agency, zohoContact }) {
  if (customer) {
    return customer.phone || customer.agencyPhone || agency?.phone || null;
  }
  if (agency) return agency.phone || null;
  return zohoContact?.mobile || zohoContact?.phone || null;
}

async function loadPublicInvoicePay(token) {
  const invoiceId = verifyInvoicePayToken(token);
  if (!invoiceId) {
    const err = new Error("This payment link is not valid.");
    err.status = 404;
    throw err;
  }

  const invoice = await getInvoiceDetail(invoiceId);
  if (!invoice?.invoice_id) {
    const err = new Error("Invoice was not found.");
    err.status = 404;
    throw err;
  }

  const payer = await resolvePayerForInvoice(invoice);
  if (!payer.customer && !payer.agency && !payer.zohoContact) {
    const err = new Error("This invoice is not linked to a billing account.");
    err.status = 404;
    throw err;
  }

  const phoneInfo = resolveCustomerInvoiceStkPhone(phoneOnFileForPayer(payer));
  const canPrompt =
    canPromptInvoiceStk(invoice) && payer.customer?.status !== "cancelled";

  let message = null;
  if (!canPromptInvoiceStk(invoice)) {
    message = "This invoice has no unpaid balance to collect.";
  } else if (payer.customer?.status === "cancelled") {
    message = "This account cannot receive an M-Pesa prompt.";
  } else if (!phoneInfo.phone) {
    message = "Enter a Safaricom M-Pesa number to receive the prompt.";
  }

  return {
    invoice,
    payer,
    phoneInfo,
    canPrompt,
    message,
    invoiceNumber: invoice.invoice_number || null,
    balanceDue: invoiceBalanceDue(invoice),
    phone: phoneInfo.localPhone || null,
    testOverride: phoneInfo.testOverride,
  };
}

async function promptPublicInvoicePay(token, requestedPhone = null) {
  const loaded = await loadPublicInvoicePay(token);
  if (!loaded.canPrompt) {
    const err = new Error(loaded.message || "This invoice cannot receive an M-Pesa prompt.");
    err.status = 400;
    throw err;
  }

  const overridePhone = String(requestedPhone || "").trim();
  if (overridePhone) {
    const phoneInfo = resolveCustomerInvoiceStkPhone(overridePhone);
    if (!phoneInfo.phone) {
      const err = new Error("Enter a valid Safaricom M-Pesa number.");
      err.status = 400;
      throw err;
    }
  } else if (!loaded.phoneInfo.phone) {
    const err = new Error("Enter a Safaricom M-Pesa number to receive the prompt.");
    err.status = 400;
    throw err;
  }

  return promptInvoiceStk({
    invoiceId: invoiceIdOf(loaded.invoice),
    customer: loaded.payer.customer,
    agency: loaded.payer.agency,
    zohoContact: loaded.payer.zohoContact,
    createdBy: null,
    useCustomerPhone: true,
    overridePhone: overridePhone || null,
  });
}

async function rememberStampedPayLink(invoiceId, payUrl) {
  await query(
    `INSERT INTO invoice_stk_pay_links (zoho_invoice_id, pay_url)
     VALUES (?, ?)
     ON DUPLICATE KEY UPDATE pay_url = VALUES(pay_url), stamped_at = CURRENT_TIMESTAMP`,
    [String(invoiceId), String(payUrl)]
  );
}

async function stampInvoiceStkPayLink(invoiceOrId) {
  const invoiceId =
    typeof invoiceOrId === "string" || typeof invoiceOrId === "number"
      ? String(invoiceOrId).trim()
      : invoiceIdOf(invoiceOrId);
  if (!invoiceId) return { stamped: false, reason: "missing_invoice" };
  if (!invoicePayLinksMayStampZoho()) {
    return { stamped: false, reason: "not_production" };
  }

  const payUrl = invoiceStkPayUrl(invoiceId);
  if (!payUrl) return { stamped: false, reason: "missing_url" };

  let invoice =
    invoiceOrId && typeof invoiceOrId === "object" ? invoiceOrId : null;
  if (
    !invoice ||
    invoice.terms == null ||
    invoice.customer_id == null ||
    invoice.custom_field_hash == null
  ) {
    invoice = (await getInvoiceDetail(invoiceId)) || invoice;
  }
  if (!invoice) return { stamped: false, reason: "invoice_missing" };

  const status = String(invoice.status || "").toLowerCase();
  const closed =
    status.includes("paid") ||
    status.includes("void") ||
    status === "draft" ||
    status === "written_off";
  if (closed) return { stamped: false, reason: "not_collectable" };
  if (
    (invoice.balance != null || invoice.balanceDue != null || invoice.balance_due != null) &&
    !canPromptInvoiceStk(invoice)
  ) {
    return { stamped: false, reason: "not_collectable" };
  }

  if (
    invoiceHasPayUrl(invoice, invoiceId) &&
    invoiceCustomPayUrl(invoice) === payUrl
  ) {
    await rememberStampedPayLink(invoiceId, payUrl);
    return { stamped: false, reason: "already_on_invoice", payUrl };
  }

  const terms = mergeInvoiceStkPayTerms(invoice.terms, invoiceId);
  const payload = {
    terms,
    custom_fields: invoicePayLinkCustomFields(invoiceId),
  };
  if (invoice.customer_id) payload.customer_id = invoice.customer_id;
  await updateInvoice_JS(invoiceId, payload);
  await rememberStampedPayLink(invoiceId, payUrl);
  return { stamped: true, payUrl };
}

async function stampInvoiceStkPayLinkSafe(invoiceOrId) {
  try {
    return await stampInvoiceStkPayLink(invoiceOrId);
  } catch (err) {
    console.warn(
      "invoice STK pay link stamp failed:",
      invoiceIdOf(invoiceOrId) || invoiceOrId,
      err.response?.data || err.message || err
    );
    return { stamped: false, reason: "error", error: err.message };
  }
}

async function repairOpenInvoiceStkPayLinks(options = {}) {
  const limit = Math.max(1, Math.min(Number(options.limit || 12), 40));
  const payUrlSample = invoiceStkPayUrl("sample");
  const origin = payUrlSample ? new URL(payUrlSample).origin : "";
  const rows = await query(
    `SELECT zi.invoice_id AS invoiceId, zi.status, zi.balance_due AS balanceDue
     FROM zoho_customer_invoices zi
     LEFT JOIN invoice_stk_pay_links stamped
       ON stamped.zoho_invoice_id = zi.invoice_id
     WHERE zi.balance_due > 0
       AND LOWER(COALESCE(zi.status, '')) NOT IN ('paid', 'void', 'draft', 'written_off')
       AND (
         stamped.zoho_invoice_id IS NULL
         OR stamped.pay_url NOT LIKE ?
       )
     ORDER BY zi.updated_at DESC
     LIMIT ${limit}`,
    [`${origin}%`]
  );

  let stamped = 0;
  let skipped = 0;
  let failed = 0;
  for (const row of rows || []) {
    const result = await stampInvoiceStkPayLinkSafe(row.invoiceId);
    if (result.stamped) stamped += 1;
    else if (result.reason === "error") failed += 1;
    else skipped += 1;
  }
  return { attempted: (rows || []).length, stamped, skipped, failed };
}

module.exports = {
  loadPublicInvoicePay,
  promptPublicInvoicePay,
  stampInvoiceStkPayLink,
  stampInvoiceStkPayLinkSafe,
  repairOpenInvoiceStkPayLinks,
  resolvePayerForInvoice,
};
