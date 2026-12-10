const { isBlockingOpenInvoice } = require("./mpesaInvoiceMatching");
const { computeInvoiceDueDate } = require("./billingPeriod");

function invoiceDueDate(invoice, customer) {
  const due = invoice?.due_date || invoice?.dueDate;
  if (due && /^\d{4}-\d{2}-\d{2}/.test(String(due))) return String(due).slice(0, 10);
  const date = invoice?.date || invoice?.invoiceDate;
  if (date && customer) return computeInvoiceDueDate(customer, date);
  return null;
}

/**
 * An open Zoho invoice sets the service due date. When nothing is open, a new
 * invoice is required and the due date is that invoice's payment terms.
 */
function selectReinstateInvoice(invoices, customer) {
  const open = (invoices || []).filter((inv) => isBlockingOpenInvoice(inv));
  open.sort((a, b) =>
    String(invoiceDueDate(b, customer) || "").localeCompare(
      String(invoiceDueDate(a, customer) || "")
    )
  );
  const chosen = open[0] || null;
  if (!chosen) {
    return {
      needsNewInvoice: true,
      dueDate: customer ? computeInvoiceDueDate(customer) : null,
      invoice: null,
      openInvoiceCount: 0,
    };
  }
  return {
    needsNewInvoice: false,
    dueDate: invoiceDueDate(chosen, customer),
    invoice: chosen,
    openInvoiceCount: open.length,
  };
}

function reinstateBillingNote(selection) {
  if (!selection || selection.needsNewInvoice) {
    return "No open invoice was found in Zoho Books.";
  }
  const number =
    selection.invoice?.invoice_number ||
    selection.invoice?.invoiceNumber ||
    "on file";
  const extra =
    selection.openInvoiceCount > 1
      ? ` ${selection.openInvoiceCount} open invoices; service follows the latest due date.`
      : "";
  return `Zoho invoice ${number} is still open.${extra}`;
}

module.exports = {
  invoiceDueDate,
  selectReinstateInvoice,
  reinstateBillingNote,
};
