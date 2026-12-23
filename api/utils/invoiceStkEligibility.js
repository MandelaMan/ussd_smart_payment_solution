const matching = require("./mpesaInvoiceMatching");

function normalizeInvoiceStatus(status) {
  if (typeof matching.normalizeInvoiceStatus === "function") {
    return matching.normalizeInvoiceStatus(status);
  }
  return String(status || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function isClosedInvoiceStatus(status) {
  if (typeof matching.isClosedInvoiceStatus === "function") {
    return matching.isClosedInvoiceStatus(status);
  }
  const normalized = normalizeInvoiceStatus(status);
  if (!normalized) return false;
  return (
    normalized === "paid" ||
    normalized === "written_off" ||
    normalized.includes("void")
  );
}

function isDraftInvoice(inv) {
  if (typeof matching.isDraftInvoice === "function") {
    return matching.isDraftInvoice(inv);
  }
  return normalizeInvoiceStatus(inv?.status) === "draft";
}

function invoiceOutstandingBalance(inv) {
  if (typeof matching.invoiceOutstandingBalance === "function") {
    return matching.invoiceOutstandingBalance(inv);
  }
  const balance = Number(inv?.balance);
  if (Number.isFinite(balance) && balance >= 0) return balance;
  const total = Number(inv?.total);
  if (Number.isFinite(total) && total >= 0) return total;
  return 0;
}

function invoiceBalanceDue(inv) {
  if (inv?.balanceDue != null) return Number(inv.balanceDue);
  return invoiceOutstandingBalance(inv);
}

function invoiceIdOf(inv) {
  return String(inv?.invoice_id || inv?.id || "").trim();
}

/** Unpaid invoices that can receive an M-Pesa STK prompt. Drafts stay out. */
function canPromptInvoiceStk(inv) {
  if (!inv) return false;
  if (isDraftInvoice(inv) || isClosedInvoiceStatus(inv.status)) return false;
  const status = normalizeInvoiceStatus(inv.status);
  if (status.includes("void") || status === "written_off") return false;
  const balance = invoiceBalanceDue(inv);
  return Number.isFinite(balance) && balance > 0;
}

function findInvoiceById(invoices, invoiceId) {
  const id = String(invoiceId || "").trim();
  if (!id) return null;
  return (
    (invoices || []).find((inv) => invoiceIdOf(inv) === id) || null
  );
}

function liveStkAmountEnabled() {
  return String(process.env.MPESA_STK_USE_LIVE_AMOUNT || "").toLowerCase() === "true";
}

function stkAmountForInvoice(balance) {
  const live = Number(balance);
  const rounded = Number.isFinite(live) ? Math.round(live) : 1;
  return Math.max(1, rounded);
}

module.exports = {
  invoiceBalanceDue,
  invoiceIdOf,
  canPromptInvoiceStk,
  findInvoiceById,
  liveStkAmountEnabled,
  stkAmountForInvoice,
};
