const { query } = require("../config/db");
const customerRepo = require("./customer.repository");

const DEFAULT_MAX_AGE_HOURS = Number(
  process.env.INTEGRATION_SNAPSHOT_MAX_AGE_HOURS || 168
);

function parseJson(value, fallback = null) {
  if (value == null) return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

/** Pull due date from common TISP payload key variants. */
function extractTispDueDateRaw(payload) {
  if (!payload || typeof payload !== "object") return null;
  const raw =
    payload.dueDate ??
    payload.duedate ??
    payload.DueDate ??
    payload.DUE_DATE ??
    payload.expiryDate ??
    payload.ExpiryDate ??
    payload.due_date ??
    null;
  if (raw == null || String(raw).trim() === "") return null;
  return String(raw).trim();
}

/**
 * Normalize TISP due dates (e.g. "13 Jul 2026 12:00 AM") to YYYY-MM-DD for storage/UI.
 * Falls back to the original string if parsing fails.
 */
function normalizeTispDueDateValue(value) {
  if (value == null || value === "") return null;
  const s = String(value).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);

  try {
    const moment = require("moment-timezone");
    const formats = [
      "DD MMM YYYY hh:mm A",
      "DD MMM YYYY h:mm A",
      "D MMM YYYY hh:mm A",
      "D MMM YYYY h:mm A",
      "DD MMM YYYY",
      "D MMM YYYY",
      "DD-MMM-YYYY",
      "D-MMM-YYYY",
      "DD-MMM-YYYY hh:mm A",
      "D-MMM-YYYY h:mm A",
      "DD/MM/YYYY",
      "D/M/YYYY",
      "YYYY-MM-DD",
      moment.ISO_8601,
    ];
    const strict = moment(s, formats, true);
    if (strict.isValid()) return strict.format("YYYY-MM-DD");
    const loose = moment(s);
    if (loose.isValid()) return loose.format("YYYY-MM-DD");
  } catch {
    /* moment unavailable — fall through */
  }

  const native = new Date(s);
  if (!Number.isNaN(native.getTime())) {
    return native.toISOString().slice(0, 10);
  }
  return s;
}

function extractTispDueDate(payload) {
  return normalizeTispDueDateValue(extractTispDueDateRaw(payload));
}

/** Resolve due date from a stored snapshot row (column or nested raw_json). */
function dueDateFromTispSnapshotRow(row) {
  if (!row) return null;
  const fromColumn = normalizeTispDueDateValue(row.due_date);
  if (fromColumn) return fromColumn;
  const raw = parseJson(row.raw_json, null);
  return extractTispDueDate(raw);
}

function isFresh(syncedAt, maxAgeHours = DEFAULT_MAX_AGE_HOURS) {
  if (!syncedAt) return false;
  const ageMs = Date.now() - new Date(syncedAt).getTime();
  return ageMs >= 0 && ageMs < maxAgeHours * 60 * 60 * 1000;
}

function extractZohoAppliedInvoiceNumbers(payment) {
  if (!payment || typeof payment !== "object") return null;
  const fromInvoices = Array.isArray(payment.invoices)
    ? payment.invoices
        .map((inv) => String(inv?.invoice_number || "").trim())
        .filter(Boolean)
    : [];
  if (fromInvoices.length) {
    return [...new Set(fromInvoices)].join(", ");
  }
  const combined = payment.invoice_numbers || payment.invoice_number;
  if (!combined) return null;
  const parts = String(combined)
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length ? [...new Set(parts)].join(", ") : null;
}

function mapStoredInvoice(row) {
  const raw = parseJson(row.raw_json, {});
  return {
    id: String(row.invoice_id || raw.invoice_id),
    invoiceNumber: row.invoice_number || raw.invoice_number || null,
    invoice_number: row.invoice_number || raw.invoice_number || null,
    reference_number: raw.reference_number || null,
    order_number: raw.order_number || raw.salesorder_number || null,
    date: row.invoice_date || raw.date || null,
    dueDate: row.due_date || raw.due_date || null,
    status: row.status || raw.status || "unknown",
    total: row.total != null ? Number(row.total) : raw.total != null ? Number(raw.total) : null,
    balanceDue:
      row.balance_due != null
        ? Number(row.balance_due)
        : raw.balance != null
          ? Number(raw.balance)
          : null,
  };
}

function mapStoredPayment(row) {
  const raw = parseJson(row.raw_json, {});
  return {
    id: String(row.payment_id),
    source: "zoho",
    amount: row.amount != null ? Number(row.amount) : null,
    referenceId: row.reference_number || String(row.payment_id),
    paidAt: row.payment_date || null,
    invoiceNumber:
      row.invoice_number || extractZohoAppliedInvoiceNumbers(raw) || null,
  };
}

function amountFromRecurringPayload(raw) {
  if (!raw || typeof raw !== "object") return null;
  const total = Number(raw.total);
  if (Number.isFinite(total)) return total;
  const bcyTotal = Number(raw.bcy_total);
  if (Number.isFinite(bcyTotal)) return bcyTotal;
  return null;
}

function mapStoredRecurring(row) {
  const raw = parseJson(row.raw_json, {});
  let status = row.status || null;
  if ((!status || status === "unknown") && raw && typeof raw === "object") {
    status = raw.recurrence_status || raw.status || status;
  }
  return {
    id: String(row.recurring_invoice_id),
    status: status || "unknown",
    recurrence_status: status || "unknown",
    nextInvoiceDate: row.next_invoice_date || null,
    lastSentDate: row.last_sent_date || null,
    total: amountFromRecurringPayload(raw),
  };
}

async function getStoredZohoContactId(customerId) {
  if (!customerId) return null;
  const row = await getZohoContact(customerId);
  return row?.zoho_contact_id ? String(row.zoho_contact_id) : null;
}

async function getZohoContact(customerId) {
  const rows = await query(
    `SELECT * FROM zoho_customer_contacts WHERE customer_id = ? LIMIT 1`,
    [customerId]
  );
  return rows[0] || null;
}

async function upsertZohoContact(customerId, contact) {
  if (!customerId || !contact?.contact_id) return;
  const credit =
    contact.outstanding_receivable_amount != null &&
    Number(contact.outstanding_receivable_amount) < 0
      ? Math.abs(Number(contact.outstanding_receivable_amount))
      : 0;

  await query(
    `INSERT INTO zoho_customer_contacts
      (customer_id, zoho_contact_id, company_name, email, credit_balance, raw_json, synced_at)
     VALUES (?, ?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE
      zoho_contact_id = VALUES(zoho_contact_id),
      company_name = VALUES(company_name),
      email = VALUES(email),
      credit_balance = VALUES(credit_balance),
      raw_json = VALUES(raw_json),
      synced_at = NOW()`,
    [
      customerId,
      String(contact.contact_id),
      contact.company_name || contact.customer_name || null,
      contact.email || null,
      credit,
      JSON.stringify(contact),
    ]
  );
}

/** Clear the Zoho contact link for a dashboard customer (e.g. former tenant handoff). */
async function clearZohoContact(customerId) {
  if (!customerId) return;
  await query(`DELETE FROM zoho_customer_contacts WHERE customer_id = ?`, [
    Number(customerId),
  ]);
}

/**
 * Drop the stored Zoho contact, invoices, payments, and recurring rows so a
 * customer is no longer shown billing that belongs to another contact
 * (e.g. leftover agency invoices after B2B → C2B conversion).
 */
async function clearZohoBillingSnapshot(customerId) {
  if (!customerId) return;
  const id = Number(customerId);
  if (!Number.isFinite(id) || id <= 0) return;
  await query(`DELETE FROM zoho_customer_contacts WHERE customer_id = ?`, [id]);
  await query(`DELETE FROM zoho_customer_invoices WHERE customer_id = ?`, [id]);
  await query(`DELETE FROM zoho_customer_payments WHERE customer_id = ?`, [id]);
  await query(`DELETE FROM zoho_recurring_invoices WHERE customer_id = ?`, [id]);
}

/** All dashboard customers currently linked to this Zoho contact id. */
async function listCustomerIdsByZohoContactId(zohoContactId) {
  if (!zohoContactId) return [];
  const rows = await query(
    `SELECT customer_id FROM zoho_customer_contacts WHERE zoho_contact_id = ?`,
    [String(zohoContactId)]
  );
  return (rows || [])
    .map((r) => Number(r.customer_id))
    .filter((id) => Number.isFinite(id) && id > 0);
}

async function listInvoicesForCustomer(customerId, options = {}) {
  const contactRow = options.contactRow || (await getZohoContact(customerId));
  const contactId = contactRow?.zoho_contact_id
    ? String(contactRow.zoho_contact_id)
    : null;

  const rows = await query(
    `SELECT * FROM zoho_customer_invoices
     WHERE customer_id = ?
     ORDER BY invoice_date DESC, updated_at DESC
     LIMIT 100`,
    [customerId]
  );

  const scoped = contactId
    ? rows.filter(
        (row) =>
          !row.zoho_contact_id || String(row.zoho_contact_id) === contactId
      )
    : rows;

  return scoped.map(mapStoredInvoice);
}

async function replaceZohoInvoices(customerId, zohoContactId, invoices = []) {
  await query(`DELETE FROM zoho_customer_invoices WHERE customer_id = ?`, [
    customerId,
  ]);
  for (const inv of invoices) {
    await customerRepo.upsertZohoInvoice(customerId, inv, zohoContactId);
  }
}

async function replaceZohoPayments(customerId, payments = []) {
  await query(`DELETE FROM zoho_customer_payments WHERE customer_id = ?`, [customerId]);
  const seen = new Set();
  for (const p of payments) {
    const paymentId = p.payment_id || p.id;
    if (!paymentId || seen.has(String(paymentId))) continue;
    seen.add(String(paymentId));
    const invoiceNumber = extractZohoAppliedInvoiceNumbers(p);
    await query(
      `INSERT INTO zoho_customer_payments
        (customer_id, payment_id, payment_date, amount, reference_number, invoice_number, raw_json, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
       ON DUPLICATE KEY UPDATE
        payment_date = VALUES(payment_date),
        amount = VALUES(amount),
        reference_number = VALUES(reference_number),
        invoice_number = VALUES(invoice_number),
        raw_json = VALUES(raw_json),
        synced_at = NOW()`,
      [
        customerId,
        String(paymentId),
        p.date || p.payment_date || p.created_time || null,
        p.amount != null ? Number(p.amount) : null,
        p.reference_number || p.payment_number || null,
        invoiceNumber,
        JSON.stringify(p),
      ]
    );
  }
}

async function listZohoPayments(customerId) {
  const contactRow = await getZohoContact(customerId);
  const contactId = contactRow?.zoho_contact_id
    ? String(contactRow.zoho_contact_id)
    : null;

  const rows = await query(
    `SELECT * FROM zoho_customer_payments
     WHERE customer_id = ?
     ORDER BY payment_date DESC, synced_at DESC
     LIMIT 100`,
    [customerId]
  );

  if (!contactId) return rows.map(mapStoredPayment);

  const scoped = rows.filter((row) => {
    const raw = parseJson(row.raw_json, null);
    const paymentContactId = raw?.customer_id ?? raw?.contact_id ?? null;
    return !paymentContactId || String(paymentContactId) === contactId;
  });

  return scoped.map(mapStoredPayment);
}

async function recurringSnapshotIsFresh(customerId, maxAgeSeconds) {
  const maxAge = Number(maxAgeSeconds);
  if (!customerId || !Number.isFinite(maxAge) || maxAge <= 0) return false;
  const rows = await query(
    `SELECT MAX(synced_at) AS synced_at FROM zoho_recurring_invoices WHERE customer_id = ?`,
    [customerId]
  );
  const syncedAt = rows[0]?.synced_at;
  if (!syncedAt) return false;
  const ageMs = Date.now() - new Date(syncedAt).getTime();
  return Number.isFinite(ageMs) && ageMs >= 0 && ageMs <= maxAge * 1000;
}

async function replaceRecurringInvoices(customerId, recurring = []) {
  await query(`DELETE FROM zoho_recurring_invoices WHERE customer_id = ?`, [customerId]);
  const seen = new Set();
  for (const inv of recurring) {
    const id = inv.recurring_invoice_id || inv.recurringinvoice_id || inv.id;
    if (!id || seen.has(String(id))) continue;
    seen.add(String(id));
    await query(
      `INSERT INTO zoho_recurring_invoices
        (customer_id, recurring_invoice_id, status, next_invoice_date, last_sent_date, raw_json, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, NOW())
       ON DUPLICATE KEY UPDATE
        status = VALUES(status),
        next_invoice_date = VALUES(next_invoice_date),
        last_sent_date = VALUES(last_sent_date),
        raw_json = VALUES(raw_json),
        synced_at = NOW()`,
      [
        customerId,
        String(id),
        inv.recurrence_status || inv.status || null,
        inv.next_invoice_date || null,
        inv.last_sent_date || null,
        JSON.stringify(inv),
      ]
    );
  }
}

async function listRecurringInvoices(customerId) {
  const rows = await query(
    `SELECT * FROM zoho_recurring_invoices WHERE customer_id = ? ORDER BY synced_at DESC`,
    [customerId]
  );
  return rows.map(mapStoredRecurring);
}

async function getTispSnapshot(customerId) {
  const rows = await query(
    `SELECT * FROM tisp_customer_snapshots WHERE customer_id = ? LIMIT 1`,
    [customerId]
  );
  return rows[0] || null;
}

async function upsertTispSnapshot(customerId, tispPayload) {
  if (!customerId || !tispPayload) return;
  const status =
    tispPayload.status ??
    tispPayload.Status ??
    tispPayload.subscriptionStatus ??
    null;
  const dueDate = extractTispDueDate(tispPayload);
  const packageLabel =
    tispPayload.package ?? tispPayload.Package ?? tispPayload.package_label ?? null;
  const amount =
    tispPayload.amount ?? tispPayload.Amount ?? tispPayload.monthlyAmount ?? null;

  await query(
    `INSERT INTO tisp_customer_snapshots
      (customer_id, subscription_status, due_date, package_label, monthly_amount, raw_json, synced_at)
     VALUES (?, ?, ?, ?, ?, ?, NOW())
     ON DUPLICATE KEY UPDATE
      subscription_status = COALESCE(VALUES(subscription_status), subscription_status),
      due_date = COALESCE(VALUES(due_date), due_date),
      package_label = COALESCE(VALUES(package_label), package_label),
      monthly_amount = COALESCE(VALUES(monthly_amount), monthly_amount),
      raw_json = VALUES(raw_json),
      synced_at = NOW()`,
    [
      customerId,
      status ? String(status) : null,
      dueDate,
      packageLabel ? String(packageLabel) : null,
      amount != null ? Number(amount) : null,
      JSON.stringify(tispPayload),
    ]
  );
}

/**
 * Load persisted Zoho + TISP billing data for a customer (no API calls).
 */
async function loadCustomerBillingSnapshot(customerId, options = {}) {
  const maxAgeHours = options.maxAgeHours ?? DEFAULT_MAX_AGE_HOURS;
  const requireFresh = options.requireFresh === true;

  const [contactRow, tispRow] = await Promise.all([
    getZohoContact(customerId),
    getTispSnapshot(customerId),
  ]);

  const contactFresh = contactRow && isFresh(contactRow.synced_at, maxAgeHours);
  const tispFresh = tispRow && isFresh(tispRow.synced_at, maxAgeHours);

  if (requireFresh && contactRow && !contactFresh) {
    return { hasData: false, stale: true };
  }

  const invoices = await listInvoicesForCustomer(customerId);
  const payments = await listZohoPayments(customerId);
  const recurring = await listRecurringInvoices(customerId);

  const hasZoho =
    Boolean(contactRow?.zoho_contact_id) ||
    invoices.length > 0 ||
    payments.length > 0;

  const hasData = hasZoho || Boolean(tispRow);
  let zohoContactStatus = null;
  if (contactRow?.raw_json) {
    try {
      const raw =
        typeof contactRow.raw_json === "string"
          ? JSON.parse(contactRow.raw_json)
          : contactRow.raw_json;
      zohoContactStatus = raw?.status || null;
    } catch {
      zohoContactStatus = null;
    }
  }

  return {
    hasData,
    stale: Boolean(contactRow && !contactFresh),
    zohoContactId: contactRow?.zoho_contact_id || null,
    zohoContactStatus,
    creditBalance:
      contactRow?.credit_balance != null ? Number(contactRow.credit_balance) : 0,
    invoices,
    zohoPayments: payments,
    recurringInvoices: recurring,
    tisp: tispRow
      ? {
          subscriptionStatus: tispRow.subscription_status,
          dueDate: dueDateFromTispSnapshotRow(tispRow),
          packageLabel: tispRow.package_label,
          amount: tispRow.monthly_amount,
          fresh: tispFresh,
        }
      : null,
    syncedAt: contactRow?.synced_at || tispRow?.synced_at || null,
  };
}

/**
 * Persist Zoho billing data after a successful API fetch.
 */
async function saveZohoBillingSnapshot(customerId, {
  contact,
  invoices = [],
  payments = [],
  recurring,
}) {
  const contactId = contact?.contact_id ? String(contact.contact_id) : null;
  const scopedInvoices = contactId
    ? require("../utils/zohoCustomerScope").filterZohoInvoicesForContact(
        invoices,
        contactId
      )
    : invoices;
  const scopedPayments = contactId
    ? require("../utils/zohoCustomerScope").filterZohoPaymentsForContact(
        payments,
        contactId
      )
    : payments;

  if (contact?.contact_id) {
    const existing = await getZohoContact(customerId);
    if (
      existing?.zoho_contact_id &&
      String(existing.zoho_contact_id) !== String(contact.contact_id)
    ) {
      await query(`DELETE FROM zoho_customer_invoices WHERE customer_id = ?`, [
        customerId,
      ]);
      await query(`DELETE FROM zoho_customer_payments WHERE customer_id = ?`, [
        customerId,
      ]);
      await query(`DELETE FROM zoho_recurring_invoices WHERE customer_id = ?`, [
        customerId,
      ]);
    }
    await upsertZohoContact(customerId, contact);
  }
  await replaceZohoInvoices(customerId, contactId, scopedInvoices);
  await replaceZohoPayments(customerId, scopedPayments);
  if (recurring !== undefined) {
    await replaceRecurringInvoices(customerId, recurring);
  }
}

/**
 * Column order and bind values for the local invoice row after a Zoho payment.
 * status and balance_due must stay aligned: swapping them writes "paid" into
 * the decimal balance column and the snapshot update fails.
 */
function invoicePaymentSnapshotUpdate(remainingBalance) {
  const balance =
    remainingBalance != null && remainingBalance !== ""
      ? Number(remainingBalance)
      : null;
  const hasBalance = balance != null && Number.isFinite(balance);
  const status = !hasBalance
    ? null
    : balance <= 0
      ? "paid"
      : "partially_paid";
  const sets = [];
  const params = [];
  if (status) {
    sets.push("status = ?");
    params.push(status);
  }
  if (hasBalance) {
    sets.push("balance_due = ?");
    params.push(balance);
  }
  sets.push("synced_at = NOW()");
  return { sets, params };
}

/**
 * Update stored invoice/payment rows after a Zoho payment (no API fetch).
 */
async function recordZohoPaymentSnapshot(customerId, {
  invoiceId,
  invoiceNumber,
  paymentId,
  amount,
  referenceId,
  paidAt,
  remainingBalance,
}) {
  if (!customerId) return;

  if (invoiceId) {
    const update = invoicePaymentSnapshotUpdate(remainingBalance);
    await query(
      `UPDATE zoho_customer_invoices SET ${update.sets.join(", ")}
       WHERE customer_id = ? AND invoice_id = ?`,
      [...update.params, customerId, String(invoiceId)]
    );
  }

  if (paymentId) {
    await query(
      `INSERT INTO zoho_customer_payments
        (customer_id, payment_id, payment_date, amount, reference_number, invoice_number, raw_json, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
       ON DUPLICATE KEY UPDATE
        payment_date = VALUES(payment_date),
        amount = VALUES(amount),
        reference_number = VALUES(reference_number),
        invoice_number = VALUES(invoice_number),
        raw_json = VALUES(raw_json),
        synced_at = NOW()`,
      [
        customerId,
        String(paymentId),
        paidAt || null,
        amount != null ? Number(amount) : null,
        referenceId || null,
        invoiceNumber || null,
        JSON.stringify({
          payment_id: paymentId,
          amount,
          reference_number: referenceId,
          invoice_number: invoiceNumber,
        }),
      ]
    );
  }
}

async function recordZohoPaymentByCustomerNumber(customerNumber, paymentData) {
  const customerStore = require("../services/customerModuleStore");
  const customer = await customerStore.findCustomerByNumber(customerNumber);
  if (!customer?.id) return;
  await recordZohoPaymentSnapshot(customer.id, paymentData);
  try {
    const { invalidateCustomerZoho } = require("../utils/zohoInvoiceCache");
    invalidateCustomerZoho(customer.id);
  } catch {
    /* best-effort */
  }
}

module.exports = {
  DEFAULT_MAX_AGE_HOURS,
  isFresh,
  getZohoContact,
  getStoredZohoContactId,
  upsertZohoContact,
  clearZohoContact,
  clearZohoBillingSnapshot,
  listCustomerIdsByZohoContactId,
  listInvoicesForCustomer,
  replaceZohoInvoices,
  replaceZohoPayments,
  listZohoPayments,
  replaceRecurringInvoices,
  recurringSnapshotIsFresh,
  listRecurringInvoices,
  getTispSnapshot,
  upsertTispSnapshot,
  extractTispDueDate,
  normalizeTispDueDateValue,
  dueDateFromTispSnapshotRow,
  loadCustomerBillingSnapshot,
  saveZohoBillingSnapshot,
  recordZohoPaymentSnapshot,
  invoicePaymentSnapshotUpdate,
  recordZohoPaymentByCustomerNumber,
  mapStoredInvoice,
  extractZohoAppliedInvoiceNumbers,
};
