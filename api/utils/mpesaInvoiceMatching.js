const { compactCustomerNumber } = require("./customerNumber");

/** Pure helpers for matching M-Pesa payments to open Zoho invoices. */

function roundMoney(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function isUnpaidLikeInvoice(inv) {
  const s = String(inv?.status || "").toLowerCase();
  return ["sent", "overdue", "partially_paid", "unpaid", "draft", "viewed"].includes(s);
}

/** Sent, overdue, or otherwise still open with a balance. Do not create another invoice. */
function isBlockingOpenInvoice(inv) {
  return isUnpaidLikeInvoice(inv) && invoiceOutstandingBalance(inv) > 0;
}

function invoiceOrderRef(inv) {
  return String(
    inv?.order_number ||
      inv?.salesorder_number ||
      inv?.reference_number ||
      ""
  )
    .trim()
    .toUpperCase();
}

function invoiceOutstandingBalance(inv) {
  const balance = Number(inv?.balance);
  if (Number.isFinite(balance) && balance >= 0) return roundMoney(balance);
  const total = Number(inv?.total);
  if (Number.isFinite(total) && total >= 0) return roundMoney(total);
  return 0;
}

function amountsEqual(a, b) {
  return Math.abs(roundMoney(a) - roundMoney(b)) < 0.01;
}

function invoiceBalanceMatchesPayment(inv, paymentAmount) {
  const bal = invoiceOutstandingBalance(inv);
  return bal > 0 && amountsEqual(bal, paymentAmount);
}

function invoiceFieldMatchesRef(field, ref, compactRef) {
  const value = String(field || "").trim().toUpperCase();
  if (!value || !ref) return false;
  if (value === ref || value.includes(ref)) return true;
  const compactField = compactCustomerNumber(value);
  return Boolean(
    compactRef &&
      compactField &&
      (compactField === compactRef || compactField.includes(compactRef))
  );
}

function invoiceMatchesCustomerRef(inv, customerNumber) {
  const ref = String(customerNumber || "").trim().toUpperCase();
  if (!ref) return false;
  const compactRef = compactCustomerNumber(ref);

  if (invoiceFieldMatchesRef(invoiceOrderRef(inv), ref, compactRef)) return true;

  const invoiceNum = String(inv?.invoice_number || "").trim().toUpperCase();
  if (invoiceFieldMatchesRef(invoiceNum, ref, compactRef)) return true;

  const referenceNum = String(inv?.reference_number || "").trim().toUpperCase();
  if (invoiceFieldMatchesRef(referenceNum, ref, compactRef)) return true;

  return false;
}

function sortInvoicesOldestFirst(list) {
  return [...list].sort((a, b) => {
    const da = new Date(a?.date || a?.created_time || 0).getTime();
    const db = new Date(b?.date || b?.created_time || 0).getTime();
    if (da !== db) return da - db;
    const dueA = new Date(a?.due_date || 0).getTime();
    const dueB = new Date(b?.due_date || 0).getTime();
    return dueA - dueB;
  });
}

/**
 * Open invoices this payment may settle. When any invoice cites the customer
 * number, only those are used so an agency contact does not pay another house.
 */
function openInvoicesForAllocation(invoices, customerNumber) {
  const list = (Array.isArray(invoices) ? invoices : []).filter(isBlockingOpenInvoice);
  if (!list.length) return [];
  const ref = String(customerNumber || "").trim();
  if (ref) {
    const matched = list.filter((inv) => invoiceMatchesCustomerRef(inv, ref));
    if (matched.length) return sortInvoicesOldestFirst(matched);
  }
  return sortInvoicesOldestFirst(list);
}

/**
 * Apply a payment to open invoices from the oldest date forward.
 * A new invoice is allowed only when nothing sent, overdue, or otherwise open exists.
 * preferInvoiceId (an invoice this payment was raised for) is settled first;
 * any remainder still continues from the oldest remaining invoice.
 */
function allocatePaymentAcrossInvoices(
  invoices,
  customerNumber,
  paymentAmount,
  options = {}
) {
  const pay = roundMoney(paymentAmount);
  let ordered = openInvoicesForAllocation(invoices, customerNumber);
  const prefer = String(options.preferInvoiceId || "").trim();
  if (prefer) {
    const index = ordered.findIndex(
      (inv) => String(inv.invoice_id) === prefer
    );
    if (index > 0) {
      const [picked] = ordered.splice(index, 1);
      ordered = [picked, ...ordered];
    }
  }

  if (!ordered.length || pay <= 0) {
    return {
      allocations: [],
      remainder: pay,
      createNew: pay > 0 && ordered.length === 0,
    };
  }

  let remaining = pay;
  const allocations = [];
  for (const inv of ordered) {
    if (remaining <= 0) break;
    const balance = invoiceOutstandingBalance(inv);
    const applied = roundMoney(Math.min(remaining, balance));
    if (applied <= 0) continue;
    remaining = roundMoney(remaining - applied);
    allocations.push({
      invoice: inv,
      invoice_id: inv.invoice_id,
      invoice_number: inv.invoice_number || null,
      invoice_balance: balance,
      amount_applied: applied,
      remaining_balance: roundMoney(balance - applied),
    });
  }

  return {
    allocations,
    remainder: remaining,
    createNew: false,
  };
}

/**
 * Oldest open invoice that should receive this payment.
 * Null only when no sent, overdue, or other open invoice exists.
 */
function findTargetOpenInvoice(invoices, customerNumber, paymentAmount, options = {}) {
  const plan = allocatePaymentAcrossInvoices(
    invoices,
    customerNumber,
    paymentAmount,
    options
  );
  return plan.allocations[0]?.invoice || null;
}

module.exports = {
  roundMoney,
  isUnpaidLikeInvoice,
  isBlockingOpenInvoice,
  invoiceOrderRef,
  invoiceOutstandingBalance,
  amountsEqual,
  invoiceBalanceMatchesPayment,
  invoiceMatchesCustomerRef,
  sortInvoicesOldestFirst,
  openInvoicesForAllocation,
  allocatePaymentAcrossInvoices,
  findTargetOpenInvoice,
};
