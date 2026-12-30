/**
 * Pure helpers for rewriting the current unpaid invoice after a package change.
 * Paid invoices stay as history; unused downgrade value is still settled with a credit note.
 */

const { isOpenReminderInvoice } = require("./zohoContactPersons");
const {
  isB2BCustomer,
  applyAgencyUnitDiscount,
  buildManagedHouseLineItemName,
  buildManagedHouseLineItemDescription,
} = require("./b2bBilling");
const { invoiceMatchesCustomerRef } = require("./mpesaInvoiceMatching");
const {
  buildSubscriptionLineItems,
  buildDstvDecoderFeeLineItem,
  buildExtraTvLineItem,
  isExtraTvLineItem,
  isExtraDecoderLineItem,
  mergeRecurringLineItems,
} = require("./zohoInvoiceLineItems");
const { computeBillingPeriod } = require("./billingPeriod");

const MONEY_TOLERANCE = 0.5;
const DECODER_CHARGE_LINE_RE = /^decoder charge\b/i;
const ZOHO_VAT_TAX_ID = process.env.ZOHO_VAT_TAX_ID || null;

function withTax(lineItem) {
  if (ZOHO_VAT_TAX_ID) {
    lineItem.tax_id = ZOHO_VAT_TAX_ID;
  }
  return lineItem;
}

function roundMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function invoiceIdOf(invoice) {
  return String(invoice?.invoice_id || invoice?.invoiceId || invoice?.id || "").trim();
}

function invoiceNumberOf(invoice) {
  return String(
    invoice?.invoice_number || invoice?.invoiceNumber || ""
  ).trim();
}

function invoiceTotalOf(invoice) {
  const total = Number(invoice?.total);
  return Number.isFinite(total) ? roundMoney(total) : 0;
}

function invoiceBalanceOf(invoice) {
  const balance = Number(
    invoice?.balance ?? invoice?.balance_due ?? invoice?.balanceDue
  );
  return Number.isFinite(balance) ? roundMoney(balance) : 0;
}

function invoiceAmountPaid(invoice) {
  const explicit = Number(invoice?.payment_made ?? invoice?.paymentMade);
  if (Number.isFinite(explicit) && explicit > 0) return roundMoney(explicit);
  return Math.max(0, roundMoney(invoiceTotalOf(invoice) - invoiceBalanceOf(invoice)));
}

function invoiceSortTime(invoice) {
  const raw = invoice?.date || invoice?.invoice_date || invoice?.created_time || 0;
  const ms = new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function isOpenInvoiceForDowngrade(invoice) {
  if (!invoiceIdOf(invoice)) return false;
  return isOpenReminderInvoice({
    ...invoice,
    invoice_id: invoiceIdOf(invoice),
    balance: invoice?.balance ?? invoice?.balance_due ?? invoice?.balanceDue,
  });
}

function sortInvoicesNewestFirst(invoices) {
  return [...(invoices || [])].sort((a, b) => {
    const delta = invoiceSortTime(b) - invoiceSortTime(a);
    if (delta !== 0) return delta;
    return invoiceNumberOf(b).localeCompare(invoiceNumberOf(a));
  });
}

/** Latest unpaid invoice. That is the current invoice to rewrite. */
function pickCurrentOpenInvoice(invoices) {
  return (
    sortInvoicesNewestFirst(
      (invoices || []).filter(isOpenInvoiceForDowngrade)
    )[0] || null
  );
}

function isOneTimeDecoderLine(item) {
  return DECODER_CHARGE_LINE_RE.test(String(item?.name || "").trim());
}

function lineItemsTotal(items) {
  return roundMoney(
    (items || []).reduce((sum, item) => {
      if (item?.delete) return sum;
      return sum + Number(item.rate || 0) * Number(item.quantity || 1);
    }, 0)
  );
}

function customerNumberOf(customer) {
  return String(customer?.customerNumber || customer?.customer_number || "")
    .trim()
    .toUpperCase();
}

function lineMentionsCustomer(item, customerNumber) {
  const ref = String(customerNumber || "").trim().toUpperCase();
  if (!ref) return false;
  const hay = `${item?.name || ""} ${item?.description || ""}`.toUpperCase();
  return hay.includes(ref);
}

function invoiceLooksLikeHouseSignup(invoice, customer) {
  return invoiceMatchesCustomerRef(
    {
      ...invoice,
      invoice_number: invoice?.invoice_number || invoice?.invoiceNumber,
      reference_number: invoice?.reference_number || invoice?.referenceNumber,
      order_number:
        invoice?.order_number ||
        invoice?.orderNumber ||
        invoice?.salesorder_number,
    },
    customerNumberOf(customer)
  );
}

function buildB2bHouseLineItems(customer, discountPercent, period) {
  const gross = Number(customer?.packagePrice || customer?.package_price || 0);
  const items = [
    withTax({
      name: buildManagedHouseLineItemName(customer),
      rate: applyAgencyUnitDiscount(gross, discountPercent),
      quantity: 1,
      description: buildManagedHouseLineItemDescription(customer, period),
    }),
  ];
  const extra = buildExtraTvLineItem(customer, { includeCustomerNumber: true });
  if (extra) items.push(extra);
  return items;
}

/**
 * Lines on this invoice that belong to the downgraded customer.
 * C2B invoices are personal. B2B agency invoices can cover many houses.
 */
function selectCustomerInvoiceLines(invoice, customer) {
  const items = Array.isArray(invoice?.line_items) ? invoice.line_items : [];
  if (!isB2BCustomer(customer)) return items;
  if (invoiceLooksLikeHouseSignup(invoice, customer)) return items;
  const number = customerNumberOf(customer);
  return items.filter((item) => lineMentionsCustomer(item, number));
}

function invoiceIncludesCustomer(invoice, customer) {
  if (!isB2BCustomer(customer)) return true;
  if (invoiceLooksLikeHouseSignup(invoice, customer)) return true;
  const items = Array.isArray(invoice?.line_items) ? invoice.line_items : [];
  if (!items.length) return false;
  return selectCustomerInvoiceLines(invoice, customer).length > 0;
}

function billingPeriodForInvoice(customer, invoice) {
  return computeBillingPeriod({
    anchorDate: invoice?.date || invoice?.invoice_date || new Date(),
    paymentFrequency:
      customer?.paymentFrequency || customer?.payment_frequency || "monthly",
    customPeriodDays:
      customer?.customPeriodDays ?? customer?.custom_period_days ?? null,
  });
}

function keepExistingLine(item) {
  return {
    line_item_id: item.line_item_id,
    name: item.name,
    rate: item.rate,
    quantity: item.quantity,
    description: item.description,
    tax_id: item.tax_id,
    discount: item.discount,
  };
}

function preservedDecoderLines(existingItems) {
  return (existingItems || [])
    .filter(isOneTimeDecoderLine)
    .map((item) => keepExistingLine(item));
}

function mergeInvoiceLinesPreservingDecoder(existingItems, nextItems) {
  const existing = Array.isArray(existingItems) ? existingItems : [];
  const next = Array.isArray(nextItems) ? nextItems : [];
  const decoderExisting = existing.filter(isOneTimeDecoderLine);
  const restExisting = existing.filter((item) => !isOneTimeDecoderLine(item));
  const decoderNext = next.filter(isOneTimeDecoderLine);
  const restNext = next.filter((item) => !isOneTimeDecoderLine(item));

  const mergedRest = mergeRecurringLineItems(restExisting, restNext);
  const usedDecoderIds = new Set();
  const mergedDecoder = decoderNext.map((item) => {
    const prev = decoderExisting.find(
      (row) =>
        row?.line_item_id && !usedDecoderIds.has(String(row.line_item_id))
    );
    if (prev?.line_item_id) {
      usedDecoderIds.add(String(prev.line_item_id));
      return { ...item, line_item_id: prev.line_item_id };
    }
    return item;
  });
  for (const leftover of decoderExisting) {
    if (
      leftover?.line_item_id &&
      !usedDecoderIds.has(String(leftover.line_item_id))
    ) {
      mergedDecoder.push(keepExistingLine(leftover));
    }
  }
  return [...mergedRest, ...mergedDecoder];
}

function decoderLinesForRewrite(customer, existingItems, includeOneTimeDstvFee) {
  const preserved = preservedDecoderLines(existingItems);
  if (preserved.length || !includeOneTimeDstvFee) return preserved;
  const decoder = buildDstvDecoderFeeLineItem(customer, {
    name: isB2BCustomer(customer) ? undefined : "Decoder charge",
  });
  return decoder ? [decoder] : [];
}

function buildC2bDowngradeLineItems(
  customer,
  invoice,
  { includeOneTimeDstvFee = false } = {}
) {
  const period = billingPeriodForInvoice(customer, invoice);
  const next = buildSubscriptionLineItems(customer, period, {
    includeOneTimeDstvFee: false,
  });
  return mergeInvoiceLinesPreservingDecoder(invoice?.line_items, [
    ...next,
    ...decoderLinesForRewrite(
      customer,
      invoice?.line_items,
      includeOneTimeDstvFee
    ),
  ]);
}

function buildB2bHouseDowngradeLineItems(
  customer,
  invoice,
  discountPercent,
  { includeOneTimeDstvFee = false } = {}
) {
  const period = billingPeriodForInvoice(customer, invoice);
  const nextHouse = buildB2bHouseLineItems(customer, discountPercent, period);
  const houseLines = selectCustomerInvoiceLines(invoice, customer);
  return mergeInvoiceLinesPreservingDecoder(houseLines, [
    ...nextHouse,
    ...decoderLinesForRewrite(customer, houseLines, includeOneTimeDstvFee),
  ]);
}

/**
 * Rebuild invoice lines at the new package amount.
 * Other houses on a B2B agency invoice stay unchanged.
 */
function buildDowngradedInvoiceLineItems(
  customer,
  invoice,
  { discountPercent = null, includeOneTimeDstvFee = false } = {}
) {
  if (!isB2BCustomer(customer)) {
    return buildC2bDowngradeLineItems(customer, invoice, {
      includeOneTimeDstvFee,
    });
  }

  const existing = Array.isArray(invoice?.line_items) ? invoice.line_items : [];
  const houseLines = selectCustomerInvoiceLines(invoice, customer);
  const houseIds = new Set(
    houseLines.map((item) => String(item?.line_item_id || "")).filter(Boolean)
  );
  const others = existing
    .filter((item) => {
      const id = String(item?.line_item_id || "");
      if (id && houseIds.has(id)) return false;
      if (!id && houseLines.includes(item)) return false;
      return true;
    })
    .map((item) => keepExistingLine(item));

  return [
    ...others,
    ...buildB2bHouseDowngradeLineItems(customer, invoice, discountPercent, {
      includeOneTimeDstvFee,
    }),
  ];
}

function expectedDowngradedHouseAmount(customer, discountPercent = null) {
  if (isB2BCustomer(customer)) {
    return lineItemsTotal(buildB2bHouseLineItems(customer, discountPercent, {}));
  }
  return lineItemsTotal(
    buildSubscriptionLineItems(customer, {}, { includeOneTimeDstvFee: false })
  );
}

function canRewriteInvoiceToAmount(invoice, nextTotal) {
  const paid = invoiceAmountPaid(invoice);
  return roundMoney(nextTotal) + MONEY_TOLERANCE >= paid;
}

function houseLineTotal(customer, invoice, items) {
  return lineItemsTotal(
    (items || []).filter((item) => {
      if (item?.delete) return false;
      if (!isB2BCustomer(customer)) return true;
      if (invoiceLooksLikeHouseSignup(invoice, customer)) return true;
      return (
        lineMentionsCustomer(item, customerNumberOf(customer)) ||
        isExtraTvLineItem(item) ||
        isExtraDecoderLineItem(item) ||
        isOneTimeDecoderLine(item)
      );
    })
  );
}

function invoiceAlreadyAtDowngradedAmount(invoice, customer, nextItems) {
  const houseLines = selectCustomerInvoiceLines(invoice, customer);
  if (!houseLines.length) return false;
  const currentHouseTotal = houseLineTotal(customer, invoice, houseLines);
  const nextHouseTotal = houseLineTotal(customer, invoice, nextItems);
  return Math.abs(currentHouseTotal - nextHouseTotal) <= MONEY_TOLERANCE;
}

module.exports = {
  MONEY_TOLERANCE,
  invoiceIdOf,
  invoiceNumberOf,
  invoiceTotalOf,
  invoiceBalanceOf,
  invoiceAmountPaid,
  isOpenInvoiceForDowngrade,
  pickCurrentOpenInvoice,
  sortInvoicesNewestFirst,
  isOneTimeDecoderLine,
  lineItemsTotal,
  selectCustomerInvoiceLines,
  invoiceIncludesCustomer,
  buildDowngradedInvoiceLineItems,
  buildPackageChangeInvoiceLineItems: buildDowngradedInvoiceLineItems,
  expectedDowngradedHouseAmount,
  canRewriteInvoiceToAmount,
  invoiceAlreadyAtDowngradedAmount,
  invoiceAlreadyAtPackageAmount: invoiceAlreadyAtDowngradedAmount,
  mergeInvoiceLinesPreservingDecoder,
};
