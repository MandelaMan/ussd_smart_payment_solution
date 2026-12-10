/**
 * Pure helpers for billing-gap fixes. No I/O.
 */

function pickUnmatchedMpesaId(payments) {
  const row = (payments || []).find(
    (payment) => payment && payment.matchedToZoho !== true && payment.id != null
  );
  if (!row) return null;
  const id = Number(row.id);
  return Number.isFinite(id) && id > 0 ? id : null;
}

function usableRecurringId(value) {
  const id = String(value || "").trim();
  if (!id || id === "undefined" || id === "null") return null;
  return id;
}

module.exports = {
  pickUnmatchedMpesaId,
  usableRecurringId,
};
