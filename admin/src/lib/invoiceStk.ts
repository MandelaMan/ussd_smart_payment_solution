import type { ZohoInvoice } from "./api";

export function canPromptZohoInvoiceStk(invoice: ZohoInvoice | null | undefined) {
  if (!invoice) return false;
  const status = String(invoice.status || "")
    .trim()
    .toLowerCase();
  if (
    status === "draft" ||
    status === "paid" ||
    status === "written_off" ||
    status.includes("void")
  ) {
    return false;
  }
  const balance = Number(invoice.balanceDue ?? 0);
  return Number.isFinite(balance) && balance > 0;
}
