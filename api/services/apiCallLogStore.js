const { query } = require("../config/db");

function parseJson(value, fallback = null) {
  if (value == null) return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

/**
 * API call logs must keep clock time (not a calendar date).
 * mysql2 timezone "Z" means naive MySQL DATETIME strings are UTC.
 */
function toIsoDateTime(value) {
  if (value == null || value === "") return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  const s = String(value).trim();
  if (!s) return null;
  const naive = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?$/.exec(s);
  if (naive) {
    const ms = naive[3] || ".000";
    const parsed = new Date(`${naive[1]}T${naive[2]}${ms}Z`);
    return Number.isNaN(parsed.getTime()) ? s : parsed.toISOString();
  }
  const parsed = new Date(s);
  return Number.isNaN(parsed.getTime()) ? s : parsed.toISOString();
}

const LOG_LIST_COLUMNS = `id, service, operation, method, endpoint, status, http_status,
  error_message, customer_id, customer_number, reference_id, retryable, retry_count,
  parent_log_id, created_at`;

function formatLog(row, { includePayloads = true } = {}) {
  const log = {
    id: row.id,
    service: row.service,
    operation: row.operation,
    method: row.method,
    endpoint: row.endpoint,
    status: row.status,
    httpStatus: row.http_status,
    errorMessage: row.error_message,
    customerId: row.customer_id,
    customerNumber: row.customer_number,
    referenceId: row.reference_id,
    retryable: Boolean(row.retryable),
    retryCount: row.retry_count,
    parentLogId: row.parent_log_id,
    createdAt: toIsoDateTime(row.created_at),
  };
  if (includePayloads) {
    log.requestPayload = parseJson(row.request_payload, {});
    log.responsePayload = parseJson(row.response_payload, null);
  }
  return log;
}

async function insertApiCallLog({
  service,
  operation,
  method = "POST",
  endpoint,
  status,
  httpStatus = null,
  requestPayload = {},
  responsePayload = null,
  errorMessage = null,
  customerId = null,
  customerNumber = null,
  referenceId = null,
  retryable = true,
  parentLogId = null,
}) {
  const result = await query(
    `INSERT INTO api_call_logs
      (service, operation, method, endpoint, status, http_status,
       request_payload, response_payload, error_message,
       customer_id, customer_number, reference_id, retryable, parent_log_id,
       created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())`,
    [
      service,
      operation,
      method,
      endpoint,
      status,
      httpStatus,
      JSON.stringify(requestPayload ?? {}),
      responsePayload != null ? JSON.stringify(responsePayload) : null,
      errorMessage,
      customerId,
      customerNumber,
      referenceId,
      retryable ? 1 : 0,
      parentLogId,
    ]
  );
  return result.insertId;
}

async function incrementRetryCount(id) {
  await query(`UPDATE api_call_logs SET retry_count = retry_count + 1 WHERE id = ?`, [
    id,
  ]);
}

async function getApiCallLogById(id) {
  const rows = await query(`SELECT * FROM api_call_logs WHERE id = ? LIMIT 1`, [id]);
  return rows[0] ? formatLog(rows[0]) : null;
}

async function listApiCallLogs({
  service,
  status,
  operation,
  search,
  from,
  to,
  page = 1,
  limit = 20,
  sortBy,
  sortDir,
}) {
  const conditions = [];
  const params = [];

  if (service) {
    conditions.push("service = ?");
    params.push(service);
  }
  if (status) {
    conditions.push("status = ?");
    params.push(status);
  }
  if (operation) {
    conditions.push("operation = ?");
    params.push(operation);
  }
  if (from) {
    conditions.push("created_at >= ?");
    params.push(from);
  }
  if (to) {
    conditions.push("created_at <= ?");
    params.push(to);
  }
  if (search) {
    conditions.push(
      "(endpoint LIKE ? OR operation LIKE ? OR customer_number LIKE ? OR reference_id LIKE ? OR error_message LIKE ?)"
    );
    const like = `%${search}%`;
    params.push(like, like, like, like, like);
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const offset = (Math.max(1, page) - 1) * limit;
  const indexName = apiCallLogListIndexName({ service, status });

  const { resolveListSort } = require("../utils/listSort");
  const sort = resolveListSort(
    { sortBy, sortDir },
    {
      allowed: [
        { key: "operation", sql: "operation" },
        { key: "endpoint", sql: "endpoint" },
        { key: "service", sql: "service" },
        { key: "createdAt", sql: "created_at" },
        { key: "customerNumber", sql: "customer_number" },
        { key: "status", sql: "status" },
      ],
      defaultSort: { sortBy: "createdAt", sortDir: "desc" },
    }
  );

  // Recent rows are almost all one service (Zoho polling). Sorting the whole
  // table by created_at and then filtering walks those blobs and stalls the
  // logs screen. Read matching ids from the service/status index first, then
  // load only the page of rows.
  const [countRows, idRows] = await Promise.all([
    queryPreferIndex(
      indexName,
      `SELECT COUNT(*) AS total FROM api_call_logs ${indexHint(indexName)} ${where}`,
      `SELECT COUNT(*) AS total FROM api_call_logs ${where}`,
      params
    ),
    queryPreferIndex(
      indexName,
      `SELECT id FROM api_call_logs ${indexHint(indexName)} ${where} ORDER BY ${sort.orderClause} LIMIT ? OFFSET ?`,
      `SELECT id FROM api_call_logs ${where} ORDER BY ${sort.orderClause} LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    ),
  ]);
  const total = Number(countRows[0]?.total || 0);
  const ids = idRows.map((row) => row.id);
  let rows = [];
  if (ids.length) {
    const fetched = await query(
      `SELECT ${LOG_LIST_COLUMNS} FROM api_call_logs WHERE id IN (${ids.map(() => "?").join(",")})`,
      ids
    );
    const byId = new Map(fetched.map((row) => [row.id, row]));
    rows = ids.map((id) => byId.get(id)).filter(Boolean);
  }

  return {
    data: rows.map((row) => formatLog(row, { includePayloads: false })),
    pagination: { page, limit, total, pages: Math.ceil(total / limit) || 1 },
  };
}

/** Index that can satisfy a service/status filter without scanning by time. */
function apiCallLogListIndexName({ service, status } = {}) {
  if (service && status) return "idx_api_logs_service_status_created";
  if (service) return "idx_api_logs_service_created";
  if (status) return "idx_api_logs_status_created";
  return "";
}

function indexHint(indexName) {
  if (!indexName || missingListIndexes.has(indexName)) return "";
  return `USE INDEX (\`${indexName}\`)`;
}

function isMissingIndexError(err) {
  const message = String(err?.sqlMessage || err?.message || "");
  return (
    err?.errno === 1176 ||
    err?.code === "ER_KEY_DOES_NOT_EXIST" ||
    /doesn't exist in table/i.test(message)
  );
}

const missingListIndexes = new Set();

async function queryPreferIndex(indexName, hintedSql, plainSql, params) {
  if (!indexName || missingListIndexes.has(indexName)) {
    return query(plainSql, params);
  }
  try {
    return await query(hintedSql, params);
  } catch (err) {
    if (!isMissingIndexError(err)) throw err;
    missingListIndexes.add(indexName);
    return query(plainSql, params);
  }
}

module.exports = {
  insertApiCallLog,
  incrementRetryCount,
  getApiCallLogById,
  listApiCallLogs,
  apiCallLogListIndexName,
  formatLog,
  toIsoDateTime,
};
