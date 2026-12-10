const { query } = require("../config/db");

const DEFAULT_LOOKBACK_HOURS = 72;
const AMOUNT_TOLERANCE = 1;

/**
 * Durable SetISPPayment dedupe — survives process restarts (unlike the
 * in-memory TransID set in the M-Pesa controller).
 */
async function findSuccessfulSetIspPayment({
  referenceId = null,
  customerNumber = null,
  amount = null,
  withinHours = DEFAULT_LOOKBACK_HOURS,
  excludeReferenceId = null,
} = {}) {
  const hours = Number(withinHours);
  const lookback = Number.isFinite(hours) && hours > 0 ? hours : DEFAULT_LOOKBACK_HOURS;
  const conditions = [
    "source = 'tisp'",
    "status = 'success'",
    "LOWER(COALESCE(outcome, '')) = 'success'",
    "created_at >= DATE_SUB(NOW(), INTERVAL ? HOUR)",
  ];
  const params = [lookback];

  const ref = referenceId != null ? String(referenceId).trim() : "";
  const customer = customerNumber != null ? String(customerNumber).trim() : "";
  const exclude = excludeReferenceId != null ? String(excludeReferenceId).trim() : "";

  if (ref) {
    conditions.push("reference_id = ?");
    params.push(ref);
  } else if (customer) {
    conditions.push("customer_no = ?");
    params.push(customer);
    if (exclude) {
      conditions.push("(reference_id IS NULL OR reference_id <> ?)");
      params.push(exclude);
    }
    if (amount != null && Number.isFinite(Number(amount))) {
      conditions.push("amount IS NOT NULL");
      conditions.push("ABS(amount - ?) <= ?");
      params.push(Number(amount), AMOUNT_TOLERANCE);
    }
  } else {
    return null;
  }

  const rows = await query(
    `SELECT id, customer_no, amount, reference_id, channel, outcome, created_at
     FROM integration_events
     WHERE ${conditions.join(" AND ")}
     ORDER BY created_at DESC
     LIMIT 1`,
    params
  );
  return rows[0] || null;
}

function isZohoPaymentSource(source, referenceId) {
  return (
    /zoho/i.test(String(source || "")) || /^ZOHO-/i.test(String(referenceId || ""))
  );
}

/**
 * Pure decision used by shouldSkipSetIspPayment (unit-tested).
 */
function decideSkipSetIspPayment({
  sameRef = null,
  prior = null,
  fromZoho = false,
} = {}) {
  if (sameRef) {
    return {
      skip: true,
      reason: "duplicate_trans_id",
      existing: sameRef,
    };
  }
  if (!prior) {
    return { skip: false, reason: null, existing: null };
  }
  if (fromZoho) {
    return {
      skip: true,
      reason: "already_notified",
      existing: prior,
    };
  }
  const priorFromZoho = isZohoPaymentSource(
    prior.channel,
    prior.reference_id || prior.referenceId
  );
  if (priorFromZoho) {
    return {
      skip: true,
      reason: "already_notified_by_zoho",
      existing: prior,
    };
  }
  return { skip: false, reason: null, existing: null };
}

async function shouldSkipSetIspPayment({
  referenceId = null,
  customerNumber = null,
  amount = null,
  source = null,
} = {}) {
  const ref = referenceId != null ? String(referenceId).trim() : "";
  const sameRef = ref
    ? await findSuccessfulSetIspPayment({ referenceId: ref })
    : null;

  const fromZoho = isZohoPaymentSource(source, ref);
  let prior = null;
  if (customerNumber) {
    prior = await findSuccessfulSetIspPayment({
      customerNumber,
      amount,
      excludeReferenceId: ref || null,
      // Short window for M-Pesa↔Zoho races; Zoho can look further back.
      withinHours: fromZoho ? DEFAULT_LOOKBACK_HOURS : 2,
    });
  }

  return decideSkipSetIspPayment({ sameRef, prior, fromZoho });
}

module.exports = {
  DEFAULT_LOOKBACK_HOURS,
  findSuccessfulSetIspPayment,
  isZohoPaymentSource,
  decideSkipSetIspPayment,
  shouldSkipSetIspPayment,
};
