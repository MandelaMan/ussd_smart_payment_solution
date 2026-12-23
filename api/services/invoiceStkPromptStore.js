const { query } = require("../config/db");

const PENDING_TTL_MS = 2 * 60 * 1000;

function mapRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    customerId: row.customer_id != null ? Number(row.customer_id) : null,
    agencyId: row.agency_id != null ? Number(row.agency_id) : null,
    zohoInvoiceId: row.zoho_invoice_id,
    invoiceNumber: row.invoice_number,
    amount: row.amount != null ? Number(row.amount) : null,
    stkAmount: row.stk_amount != null ? Number(row.stk_amount) : null,
    phone: row.phone,
    accountReference: row.account_reference,
    checkoutRequestId: row.checkout_request_id,
    merchantRequestId: row.merchant_request_id,
    status: row.status,
    resultDesc: row.result_desc,
    createdBy: row.created_by != null ? Number(row.created_by) : null,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

async function expireStalePending() {
  await query(
    `UPDATE invoice_stk_prompts
     SET status = 'failed',
         result_desc = COALESCE(result_desc, 'STK prompt expired'),
         completed_at = COALESCE(completed_at, NOW())
     WHERE status = 'pending'
       AND created_at < (NOW() - INTERVAL 2 MINUTE)`
  );
}

async function findActivePendingByInvoiceId(invoiceId) {
  if (!invoiceId) return null;
  await expireStalePending();
  const rows = await query(
    `SELECT * FROM invoice_stk_prompts
     WHERE zoho_invoice_id = ? AND status = 'pending'
     ORDER BY created_at DESC
     LIMIT 1`,
    [String(invoiceId)]
  );
  return mapRow(rows[0]);
}

async function findByCheckoutRequestId(checkoutRequestId) {
  if (!checkoutRequestId) return null;
  const rows = await query(
    `SELECT * FROM invoice_stk_prompts
     WHERE checkout_request_id = ?
     ORDER BY id DESC
     LIMIT 1`,
    [String(checkoutRequestId)]
  );
  return mapRow(rows[0]);
}

async function createPendingPrompt(data) {
  const result = await query(
    `INSERT INTO invoice_stk_prompts (
       customer_id, agency_id, zoho_invoice_id, invoice_number,
       amount, stk_amount, phone, account_reference, created_by, status
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
    [
      data.customerId || null,
      data.agencyId || null,
      String(data.zohoInvoiceId),
      data.invoiceNumber || null,
      data.amount,
      data.stkAmount,
      data.phone,
      data.accountReference,
      data.createdBy || null,
    ]
  );
  const rows = await query(
    `SELECT * FROM invoice_stk_prompts WHERE id = ? LIMIT 1`,
    [result.insertId]
  );
  return mapRow(rows[0]);
}

async function attachCheckout(id, { checkoutRequestId, merchantRequestId }) {
  await query(
    `UPDATE invoice_stk_prompts
     SET checkout_request_id = ?, merchant_request_id = ?
     WHERE id = ?`,
    [checkoutRequestId || null, merchantRequestId || null, id]
  );
  const rows = await query(
    `SELECT * FROM invoice_stk_prompts WHERE id = ? LIMIT 1`,
    [id]
  );
  return mapRow(rows[0]);
}

async function markPromptResult(id, { status, resultDesc }) {
  await query(
    `UPDATE invoice_stk_prompts
     SET status = ?, result_desc = ?, completed_at = NOW()
     WHERE id = ? AND status = 'pending'`,
    [status, resultDesc || null, id]
  );
  const rows = await query(
    `SELECT * FROM invoice_stk_prompts WHERE id = ? LIMIT 1`,
    [id]
  );
  return mapRow(rows[0]);
}

async function cancelPendingPrompt(id, resultDesc) {
  return markPromptResult(id, {
    status: "cancelled",
    resultDesc: resultDesc || "STK prompt cancelled",
  });
}

module.exports = {
  PENDING_TTL_MS,
  findActivePendingByInvoiceId,
  findByCheckoutRequestId,
  createPendingPrompt,
  attachCheckout,
  markPromptResult,
  cancelPendingPrompt,
};
