/**
 * After a package change, rewrite the current unpaid Zoho invoice to the
 * new package amount. Recurring refresh only affects the next generated invoice.
 */

const customerStore = require("./customerModuleStore");
const {
  isB2BCustomer,
  resolveAgencyForCustomer,
  getZohoContactLookupKeys,
} = require("../utils/b2bBilling");
const {
  listOpenInvoicesForCustomer_JS,
  updateInvoice_JS,
  findContactByLookupKeys_JS,
} = require("../controllers/zoho.controller");
const { fetchZohoRecord } = require("./zoho/zohoListApi");
const zohoEntityRepo = require("../repositories/zohoEntity.repository");
const {
  invoiceIdOf,
  invoiceNumberOf,
  invoiceTotalOf,
  pickCurrentOpenInvoice,
  sortInvoicesNewestFirst,
  invoiceIncludesCustomer,
  buildDowngradedInvoiceLineItems,
  lineItemsTotal,
  canRewriteInvoiceToAmount,
  invoiceAlreadyAtDowngradedAmount,
  isOpenInvoiceForDowngrade,
} = require("../utils/downgradeInvoiceUpdate");

const ZOHO_INVOICE_TAX_INCLUSIVE =
  String(process.env.ZOHO_INVOICE_TAX_INCLUSIVE || "true").toLowerCase() !==
  "false";

async function resolveZohoContactForPackageChange(customer) {
  if (isB2BCustomer(customer)) {
    const agency = await resolveAgencyForCustomer(customer, customerStore);
    if (!agency) return { contact: null, agency: null };
    const { ensureZohoContactForAgency } = require("../controllers/agencies.controller");
    let contact = await findContactByLookupKeys_JS(
      getZohoContactLookupKeys({
        ...customer,
        agencyName: agency.name,
      }),
      { customer: { ...customer, agencyName: agency.name } }
    );
    if (!contact?.contact_id) {
      contact = await ensureZohoContactForAgency(agency);
    }
    return { contact, agency };
  }

  const contact = await findContactByLookupKeys_JS(
    getZohoContactLookupKeys(customer),
    { customer }
  );
  return { contact, agency: null };
}

async function loadFullInvoice(invoiceId) {
  const id = String(invoiceId || "").trim();
  if (!id) return null;
  return fetchZohoRecord("invoices", id);
}

async function findCurrentOpenInvoiceForCustomer(contactId, customer) {
  const open = await listOpenInvoicesForCustomer_JS(contactId);
  const candidates = sortInvoicesNewestFirst(
    (open || []).filter(isOpenInvoiceForDowngrade)
  );
  if (!candidates.length) return null;

  if (!isB2BCustomer(customer)) {
    const current = pickCurrentOpenInvoice(candidates);
    if (!current) return null;
    return (await loadFullInvoice(invoiceIdOf(current))) || current;
  }

  for (const row of candidates.slice(0, 12)) {
    const full = (await loadFullInvoice(invoiceIdOf(row))) || row;
    if (invoiceIncludesCustomer(full, customer)) return full;
  }
  return null;
}

async function lookupCurrentOpenInvoice(customer) {
  if (!customer?.id) return null;
  const { contact } = await resolveZohoContactForPackageChange(customer);
  if (!contact?.contact_id) return null;
  return findCurrentOpenInvoiceForCustomer(contact.contact_id, customer);
}

/**
 * Rewrite the current unpaid invoice to the new package amount.
 * Returns { updated: false } when there is no open invoice to change.
 */
async function updateCurrentInvoiceForPackageChange(customer, options = {}) {
  if (!customer?.id) {
    return { updated: false, reason: "no_customer" };
  }

  const { contact, agency } = await resolveZohoContactForPackageChange(customer);
  if (!contact?.contact_id) {
    return { updated: false, reason: "no_zoho_contact" };
  }

  const invoice = await findCurrentOpenInvoiceForCustomer(
    contact.contact_id,
    customer
  );
  if (!invoice?.invoice_id && !invoiceIdOf(invoice)) {
    return { updated: false, reason: "no_open_invoice" };
  }

  const invoiceId = invoiceIdOf(invoice);
  const previousTotal = invoiceTotalOf(invoice);
  if (!Array.isArray(invoice.line_items) || !invoice.line_items.length) {
    throw new Error(
      `Zoho invoice ${invoiceNumberOf(invoice) || invoiceId} has no line items to update`
    );
  }
  const discountPercent = agency?.discountPercent ?? agency?.discount_percent ?? null;
  const lineItems = buildDowngradedInvoiceLineItems(customer, invoice, {
    discountPercent,
    includeOneTimeDstvFee: options.includeOneTimeDstvFee === true,
  });
  if (!lineItems.length) {
    return {
      updated: false,
      reason: "no_line_items",
      invoiceId,
      invoiceNumber: invoiceNumberOf(invoice) || null,
    };
  }

  if (invoiceAlreadyAtDowngradedAmount(invoice, customer, lineItems)) {
    return {
      updated: false,
      skipped: true,
      reason: "already_package_amount",
      invoiceId,
      invoiceNumber: invoiceNumberOf(invoice) || null,
      previousTotal,
      total: previousTotal,
    };
  }

  const nextTotal = lineItemsTotal(lineItems);
  if (!canRewriteInvoiceToAmount(invoice, nextTotal)) {
    return {
      updated: false,
      skipped: true,
      reason: "paid_amount_exceeds_new_total",
      invoiceId,
      invoiceNumber: invoiceNumberOf(invoice) || null,
      previousTotal,
      total: nextTotal,
    };
  }

  const updated = await updateInvoice_JS(invoiceId, {
    customer_id: contact.contact_id,
    line_items: lineItems,
    is_inclusive_tax: ZOHO_INVOICE_TAX_INCLUSIVE,
  });

  const saved = updated?.invoice_id ? updated : { ...invoice, ...updated, line_items: lineItems };
  try {
    await zohoEntityRepo.upsertInvoiceRecord({
      ...saved,
      invoice_id: invoiceId,
      customer_id: saved.customer_id || contact.contact_id,
    });
  } catch (persistErr) {
    console.error(
      "zoho invoice local upsert after package change failed:",
      persistErr.message
    );
  }

  return {
    updated: true,
    invoiceId,
    invoiceNumber:
      invoiceNumberOf(saved) || invoiceNumberOf(invoice) || null,
    previousTotal,
    total: invoiceTotalOf(saved) || nextTotal,
  };
}

async function updateCurrentInvoiceForDowngrade(customer, options = {}) {
  return updateCurrentInvoiceForPackageChange(customer, options);
}

module.exports = {
  updateCurrentInvoiceForDowngrade,
  updateCurrentInvoiceForPackageChange,
  findCurrentOpenInvoiceForCustomer,
  lookupCurrentOpenInvoice,
};
