/**
 * Pure helpers for apartment-move identity updates on TISP and Zoho.
 * TISP will not rename AccountNumber, so the old credential must be released
 * before the new account is created. Zoho open invoices keep reference_number
 * until it is rewritten to the new customer number.
 */

const { isOpenReminderInvoice } = require("./zohoContactPersons");

function tispReleaseUsername({
  livePppoe,
  ipSetup,
  previousApartmentNumber,
  previousAccountNumber,
} = {}) {
  const live = String(livePppoe || "").trim();
  if (live) return live;
  const setup = String(ipSetup || "")
    .trim()
    .toUpperCase();
  const isPpoe = setup === "PPOE" || setup === "PPPOE";
  const apartment = String(previousApartmentNumber || "").trim();
  const account = String(previousAccountNumber || "").trim();
  if (isPpoe) return account || apartment;
  return apartment || account;
}

/**
 * Open Zoho invoices whose reference is still the previous customer number.
 * Paid and void invoices stay as historical records.
 * @returns {{ invoiceId: string, referenceNumber: string }[]}
 */
function selectInvoicesToRenumber(
  invoices,
  previousCustomerNumber,
  nextCustomerNumber
) {
  const prev = String(previousCustomerNumber || "")
    .trim()
    .toUpperCase();
  const next = String(nextCustomerNumber || "")
    .trim()
    .toUpperCase();
  if (!prev || !next || prev === next) return [];

  const targets = [];
  for (const inv of invoices || []) {
    if (!isOpenReminderInvoice(inv)) continue;
    const ref = String(inv.reference_number || inv.referenceNumber || "")
      .trim()
      .toUpperCase();
    if (ref !== prev) continue;
    const invoiceId = String(inv.invoice_id || inv.invoiceId || "").trim();
    if (!invoiceId) continue;
    targets.push({ invoiceId, referenceNumber: next });
  }
  return targets;
}

module.exports = {
  tispReleaseUsername,
  selectInvoicesToRenumber,
};
