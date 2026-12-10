/**
 * Zoho customer payments are stored per local customer.
 * Agency / bank remittances reuse one Zoho payment_id across every customer on
 * that contact, with the full remittance amount on each row. Company-wide
 * collected revenue must count each payment_id once.
 */
function zohoDistinctPaymentsSql(whereSql = "") {
  return `(
    SELECT
      payment_id,
      MIN(payment_date) AS payment_date,
      MAX(amount) AS amount,
      MIN(customer_id) AS customer_id
    FROM zoho_customer_payments
    ${whereSql}
    GROUP BY payment_id
  )`;
}

/** Used in tests to mirror the SQL grouping: keep the largest amount per payment_id. */
function uniqueZohoPaymentRevenue(rows) {
  const byId = new Map();
  for (const row of rows || []) {
    const id = String(row.payment_id || "").trim();
    if (!id) continue;
    const amount = Number(row.amount) || 0;
    const prev = byId.get(id);
    if (prev == null || amount > prev) byId.set(id, amount);
  }
  let total = 0;
  for (const amount of byId.values()) total += amount;
  return total;
}

/**
 * One Zoho payment attributed to a single customer (C2B preferred).
 * `whereSql` is extra AND-predicates on `zp` / `c`, without the AND keyword.
 * Placeholders inside `whereSql` bind first.
 */
function zohoAttributedPaymentsSql(whereSql = "") {
  const extra = whereSql ? `AND ${whereSql}` : "";
  return `(
    SELECT
      zp.payment_id,
      MIN(zp.payment_date) AS payment_date,
      MAX(zp.amount) AS amount,
      COALESCE(
        MIN(CASE WHEN c.customer_type = 'C2B' THEN zp.customer_id END),
        MIN(zp.customer_id)
      ) AS customer_id,
      MAX(NULLIF(TRIM(zp.reference_number), '')) AS reference_number,
      COALESCE(
        NULLIF(MAX(NULLIF(TRIM(JSON_UNQUOTE(JSON_EXTRACT(zp.raw_json, '$.payment_mode'))), '')), ''),
        'Zoho'
      ) AS payment_mode
    FROM zoho_customer_payments zp
    JOIN customers c ON c.id = zp.customer_id
    WHERE zp.payment_id IS NOT NULL
      AND TRIM(zp.payment_id) <> ''
      ${extra}
    GROUP BY zp.payment_id
  )`;
}

/**
 * Cash in a period: each Zoho payment once, plus M-Pesa SUCCESS receipts that
 * are not already stored as a Zoho reference (those would double-count).
 *
 * Placeholders, in order: zoho from (date), zoho to (date),
 * mpesa from, mpesa to (datetime).
 */
function periodCollectionsSql() {
  return `(
    SELECT
      z.payment_date AS paid_on,
      z.amount AS amount,
      z.customer_id AS customer_id,
      z.payment_mode AS channel,
      'zoho' AS source
    FROM ${zohoAttributedPaymentsSql("zp.payment_date >= ? AND zp.payment_date <= ?")} z
    UNION ALL
    SELECT
      DATE(pt.created_at) AS paid_on,
      pt.amount AS amount,
      c.id AS customer_id,
      COALESCE(NULLIF(TRIM(pt.channel), ''), 'M-Pesa') AS channel,
      'mpesa' AS source
    FROM payment_transactions pt
    JOIN customers c ON UPPER(c.customer_number) = UPPER(pt.account_reference)
    WHERE pt.status = 'SUCCESS'
      AND pt.created_at >= ?
      AND pt.created_at <= ?
      AND ${mpesaReceiptNotInZohoSql("pt")}
  )`;
}

function collectionDateParams(from, to) {
  const start = String(from || "").slice(0, 10);
  const end = String(to || "").slice(0, 10);
  return [start, end, start, `${end} 23:59:59`];
}

/** True when this M-Pesa receipt is not already a Zoho payment reference. */
function mpesaReceiptNotInZohoSql(alias = "pt") {
  return `(
    ${alias}.mpesa_receipt IS NULL
    OR TRIM(${alias}.mpesa_receipt) = ''
    OR NOT EXISTS (
      SELECT 1 FROM zoho_customer_payments zref
      WHERE zref.reference_number IS NOT NULL
        AND TRIM(zref.reference_number) <> ''
        AND UPPER(TRIM(zref.reference_number)) = UPPER(TRIM(${alias}.mpesa_receipt))
    )
  )`;
}

/** Real Zoho invoice document: has an id, not a draft, not void. */
function raisedZohoInvoiceSql(alias = "zi") {
  const p = alias ? `${alias}.` : "";
  return `
    ${p}invoice_id IS NOT NULL
    AND TRIM(${p}invoice_id) <> ''
    AND LOWER(TRIM(COALESCE(${p}status, ''))) <> 'draft'
    AND LOWER(TRIM(COALESCE(${p}status, ''))) NOT LIKE '%void%'
  `;
}

/** Open AR: raised invoice with a remaining balance. */
function openZohoInvoiceSql(alias = "zi") {
  const p = alias ? `${alias}.` : "";
  return `
    ${p}balance_due > 0
    AND ${raisedZohoInvoiceSql(alias)}
  `;
}

/**
 * One local row per open Zoho invoice (C2B copy preferred).
 * No placeholders.
 */
function dedupedOpenInvoiceIdsSql() {
  return `
    SELECT zi2.invoice_id,
           COALESCE(
             MIN(CASE WHEN c2.customer_type = 'C2B' THEN zi2.id END),
             MIN(zi2.id)
           ) AS keep_id
    FROM zoho_customer_invoices zi2
    JOIN customers c2 ON c2.id = zi2.customer_id
    WHERE ${openZohoInvoiceSql("zi2")}
    GROUP BY zi2.invoice_id
  `;
}

module.exports = {
  zohoDistinctPaymentsSql,
  uniqueZohoPaymentRevenue,
  zohoAttributedPaymentsSql,
  periodCollectionsSql,
  collectionDateParams,
  mpesaReceiptNotInZohoSql,
  raisedZohoInvoiceSql,
  openZohoInvoiceSql,
  dedupedOpenInvoiceIdsSql,
};
