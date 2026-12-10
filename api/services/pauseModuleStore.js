const { query } = require("../config/db");
const { formatDateOnly } = require("../utils/lastPaymentDate");
const { resolvePauseBalance, billingToday } = require("../utils/pauseCredit");
const { normalizeSubscriptionStatus } = require("../utils/subscriptionStatus");
const { listActivityAudit } = require("./activityLogStore");

function escapeLike(term) {
  return String(term || "").replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function isMissingColumnError(err) {
  return err && err.code === "ER_BAD_FIELD_ERROR";
}

function mapCurrentPauseRow(row) {
  const subscriptionStatus = normalizeSubscriptionStatus(row.subscription_status);
  const indefinite =
    Number(row.pause_indefinite) === 1 ||
    subscriptionStatus === "Paused Indefinitely";
  const balance = resolvePauseBalance({
    paymentFrequency: row.payment_frequency,
    customPeriodDays: row.custom_period_days,
    lastPaymentDate: row.last_payment_date,
    pauseCreditDays: row.pause_credit_days,
    pauseCreditAppliedAt: row.pause_credit_applied_at,
  });
  const end = formatDateOnly(row.pause_end_date);
  const today = billingToday();
  const overdueReturn = Boolean(end && !indefinite && end < today);

  return {
    id: Number(row.id),
    customerNumber: row.customer_number || "",
    firstName: row.first_name || "",
    middleName: row.middle_name || null,
    lastName: row.last_name || "",
    businessName: row.business_name || null,
    customerType: row.customer_type || "b2c",
    apartmentNumber: row.apartment_number || null,
    buildingId: row.building_id != null ? Number(row.building_id) : null,
    buildingName: row.building_name || null,
    subscriptionStatus,
    pauseIndefinite: indefinite,
    pauseStartDate: formatDateOnly(row.pause_start_date),
    pauseEndDate: end,
    pauseReason: row.pause_reason || null,
    pauseCreditDays:
      row.pause_credit_days != null ? Number(row.pause_credit_days) : null,
    pauseOriginalDueDate: formatDateOnly(row.pause_original_due_date),
    pauseCreditedDueDate: formatDateOnly(row.pause_credited_due_date),
    pauseCreditAppliedAt: row.pause_credit_applied_at
      ? String(row.pause_credit_applied_at)
      : null,
    pauseAllowanceDays: balance.allowance,
    pauseDaysUsed: balance.used,
    pauseDaysRemaining: balance.remaining,
    overdueReturn,
    tispDueDate: formatDateOnly(row.tisp_due_date),
    phone: row.phone || null,
  };
}

function buildPauseWhere(filters = {}, { supportIndefinite = true, supportCredit = true } = {}) {
  const clauses = ["c.status = 'active'"];
  const params = [];

  if (supportIndefinite) {
    clauses.push(`(
      LOWER(TRIM(COALESCE(c.subscription_status, ''))) = 'paused'
      OR LOWER(TRIM(COALESCE(c.subscription_status, ''))) LIKE '%indefinite%'
      OR COALESCE(c.pause_indefinite, 0) = 1
    )`);
  } else {
    clauses.push(`LOWER(TRIM(COALESCE(c.subscription_status, ''))) LIKE '%pause%'`);
  }

  const kind = String(filters.kind || filters.pauseKind || "").trim().toLowerCase();
  if (kind === "dated") {
    if (supportIndefinite) {
      clauses.push(
        "COALESCE(c.pause_indefinite, 0) = 0",
        "LOWER(TRIM(COALESCE(c.subscription_status, ''))) NOT LIKE '%indefinite%'"
      );
    } else {
      clauses.push(
        "LOWER(TRIM(COALESCE(c.subscription_status, ''))) NOT LIKE '%indefinite%'"
      );
    }
  } else if (kind === "indefinite") {
    if (supportIndefinite) {
      clauses.push(
        `(COALESCE(c.pause_indefinite, 0) = 1 OR LOWER(TRIM(COALESCE(c.subscription_status, ''))) LIKE '%indefinite%')`
      );
    } else {
      clauses.push(
        `LOWER(TRIM(COALESCE(c.subscription_status, ''))) LIKE '%indefinite%'`
      );
    }
  }

  if (filters.buildingId) {
    clauses.push("c.building_id = ?");
    params.push(Number(filters.buildingId));
  }

  if (filters.overdueReturn === true || filters.overdueReturn === "1") {
    if (supportIndefinite) {
      clauses.push("COALESCE(c.pause_indefinite, 0) = 0");
    } else {
      clauses.push(
        "LOWER(TRIM(COALESCE(c.subscription_status, ''))) NOT LIKE '%indefinite%'"
      );
    }
    clauses.push("c.pause_end_date IS NOT NULL", "c.pause_end_date < ?");
    params.push(billingToday());
  }

  if (
    supportCredit &&
    (filters.creditPending === true || filters.creditPending === "1")
  ) {
    clauses.push(
      "c.pause_credit_applied_at IS NULL",
      "COALESCE(c.pause_credit_days, 0) > 0"
    );
  }

  const raw = String(filters.search || filters.q || "").trim();
  if (raw) {
    const like = `%${escapeLike(raw)}%`;
    clauses.push(`(
      c.first_name LIKE ?
      OR c.middle_name LIKE ?
      OR c.last_name LIKE ?
      OR CONCAT_WS(' ', c.first_name, c.middle_name, c.last_name) LIKE ?
      OR c.customer_number LIKE ?
      OR c.apartment_number LIKE ?
      OR c.business_name LIKE ?
      OR b.name LIKE ?
      OR c.pause_reason LIKE ?
      OR c.phone LIKE ?
    )`);
    params.push(like, like, like, like, like, like, like, like, like, like);
  }

  return { where: clauses.join(" AND "), params };
}

const FULL_SELECT = `SELECT c.id,
              c.customer_number,
              c.first_name,
              c.middle_name,
              c.last_name,
              c.business_name,
              c.customer_type,
              c.apartment_number,
              c.building_id,
              b.name AS building_name,
              c.subscription_status,
              c.pause_indefinite,
              c.pause_start_date,
              c.pause_end_date,
              c.pause_reason,
              c.pause_credit_days,
              c.pause_original_due_date,
              c.pause_credited_due_date,
              c.pause_credit_applied_at,
              c.payment_frequency,
              c.custom_period_days,
              c.last_payment_date,
              ts.due_date AS tisp_due_date,
              c.phone
       FROM customers c
       JOIN buildings b ON b.id = c.building_id
       LEFT JOIN tisp_customer_snapshots ts ON ts.customer_id = c.id`;

const LEGACY_SELECT = `SELECT c.id,
              c.customer_number,
              c.first_name,
              c.middle_name,
              c.last_name,
              c.business_name,
              c.customer_type,
              c.apartment_number,
              c.building_id,
              b.name AS building_name,
              c.subscription_status,
              c.pause_start_date,
              c.pause_end_date,
              c.pause_reason,
              c.payment_frequency,
              c.custom_period_days,
              c.last_payment_date,
              ts.due_date AS tisp_due_date,
              c.phone
       FROM customers c
       JOIN buildings b ON b.id = c.building_id
       LEFT JOIN tisp_customer_snapshots ts ON ts.customer_id = c.id`;

const FULL_ORDER = `ORDER BY
         CASE
           WHEN COALESCE(c.pause_indefinite, 0) = 1 THEN 2
           WHEN c.pause_end_date IS NOT NULL AND c.pause_end_date < CURDATE() THEN 0
           ELSE 1
         END ASC,
         c.pause_end_date IS NULL ASC,
         c.pause_end_date ASC,
         c.id ASC`;

const LEGACY_ORDER = `ORDER BY
         CASE
           WHEN LOWER(TRIM(COALESCE(c.subscription_status, ''))) LIKE '%indefinite%' THEN 2
           WHEN c.pause_end_date IS NOT NULL AND c.pause_end_date < CURDATE() THEN 0
           ELSE 1
         END ASC,
         c.pause_end_date IS NULL ASC,
         c.pause_end_date ASC,
         c.id ASC`;

async function runPauseList(filters, options) {
  const page = Math.max(1, Number(filters.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(filters.limit) || 40));
  const offset = (page - 1) * limit;
  const { where, params } = buildPauseWhere(filters, options);
  const selectSql = options.supportIndefinite && options.supportCredit
    ? FULL_SELECT
    : LEGACY_SELECT;
  const orderSql = options.supportIndefinite ? FULL_ORDER : LEGACY_ORDER;

  const [countRow] = await query(
    `SELECT COUNT(*) AS total
     FROM customers c
     JOIN buildings b ON b.id = c.building_id
     WHERE ${where}`,
    params
  );
  const total = Number(countRow?.total || 0);
  const rows = await query(
    `${selectSql}
     WHERE ${where}
     ${orderSql}
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  return {
    data: (Array.isArray(rows) ? rows : []).map(mapCurrentPauseRow),
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit) || 1,
    },
  };
}

/**
 * Customers currently on a dated or indefinite pause.
 * Tolerates DBs that have not yet applied indefinite/credit pause migrations.
 */
async function listCurrentPauses(filters = {}) {
  try {
    return await runPauseList(filters, {
      supportIndefinite: true,
      supportCredit: true,
    });
  } catch (err) {
    if (!isMissingColumnError(err)) throw err;
  }

  try {
    return await runPauseList(filters, {
      supportIndefinite: false,
      supportCredit: true,
    });
  } catch (err) {
    if (!isMissingColumnError(err)) throw err;
  }

  return runPauseList(filters, {
    supportIndefinite: false,
    supportCredit: false,
  });
}

const PAUSE_HISTORY_EVENTS = [
  "customer_paused",
  "customer_resumed",
];

/**
 * Pause / resume activity across all customers.
 */
async function listPauseHistory(filters = {}) {
  const action = String(filters.action || "").trim().toLowerCase();
  let eventTypes = PAUSE_HISTORY_EVENTS;
  if (action === "paused" || action === "pause") {
    eventTypes = ["customer_paused"];
  } else if (action === "resumed" || action === "resume") {
    eventTypes = ["customer_resumed"];
  }

  return listActivityAudit({
    page: filters.page,
    limit: filters.limit,
    search: filters.search || filters.q || "",
    eventTypes,
    dateFrom: filters.from || filters.dateFrom || "",
    dateTo: filters.to || filters.dateTo || "",
    actorUserId: filters.actorUserId || null,
  });
}

module.exports = {
  listCurrentPauses,
  listPauseHistory,
  PAUSE_HISTORY_EVENTS,
  mapCurrentPauseRow,
  buildPauseWhere,
};
