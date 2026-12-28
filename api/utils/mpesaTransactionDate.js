/**
 * Safaricom TransTime is YYYYMMDDHHmmss in Africa/Nairobi.
 * payment_transactions.transaction_date stores that compact value.
 */

const COMPACT_TRANS_TIME = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/;

function parseMpesaTransactionDate(value) {
  if (value == null || value === "") return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  const raw = String(value).trim();
  if (!raw) return null;

  const compact = COMPACT_TRANS_TIME.exec(raw);
  if (compact) {
    const parsed = new Date(
      `${compact[1]}-${compact[2]}-${compact[3]}T${compact[4]}:${compact[5]}:${compact[6]}+03:00`
    );
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function toIsoDateTime(value) {
  const parsed = parseMpesaTransactionDate(value);
  return parsed ? parsed.toISOString() : null;
}

/** Prefer the M-Pesa transaction time, then the row created time. */
function mpesaPaidAt(transactionDate, createdAt) {
  return toIsoDateTime(transactionDate) || toIsoDateTime(createdAt) || null;
}

module.exports = {
  parseMpesaTransactionDate,
  toIsoDateTime,
  mpesaPaidAt,
};
