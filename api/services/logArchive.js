/**
 * Move operational logs older than the previous calendar month out of MySQL.
 * Rows are written as gzip JSONL under logs/archive (or ERROR_LOG_DIR/archive)
 * and then deleted. The live tables keep this month and the previous month
 * so the Logs screen still has recent calls.
 *
 * Activity history and integration events stay in MySQL. Billing and payment
 * matching still read those tables.
 */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { getPool, query } = require("../config/db");
const { getLogDir } = require("../utils/errorLogger");
const {
  DEFAULT_TIME_ZONE,
  calendarYmd,
  retentionCutoffUtc,
  formatUtcSql,
  monthKeyInTimeZone,
  serializeLogRow,
  shouldRunScheduledArchive,
  retainPreviousMonthsFromEnv,
} = require("./logRetention");

const SETTING_KEY = "jobs.logArchive";
const LOCK_NAME = "log-archive";

/** Append-only logs. Not used to decide whether a payment was allocated. */
const LOG_TABLES = ["api_call_logs", "auth_login_logs", "zoho_webhook_events"];

let timer = null;
let ticking = false;

function archiveEnabled(env = process.env) {
  const flag = String(env.LOG_ARCHIVE_ENABLED ?? "true").trim().toLowerCase();
  return flag !== "0" && flag !== "false" && flag !== "off";
}

function batchSize(env = process.env) {
  const n = Number(env.LOG_ARCHIVE_BATCH || 200);
  if (!Number.isInteger(n) || n < 1 || n > 2000) return 200;
  return n;
}

function optimizeEnabled(env = process.env) {
  const flag = String(env.LOG_ARCHIVE_OPTIMIZE ?? "true").trim().toLowerCase();
  return flag !== "0" && flag !== "false" && flag !== "off";
}

function archiveRoot() {
  return path.join(getLogDir(), "archive");
}

function assertTableName(name) {
  if (!LOG_TABLES.includes(name) || !/^[a-z_]+$/.test(name)) {
    throw new Error(`Refusing to archive unknown table: ${name}`);
  }
  return name;
}

function parseSetting(raw) {
  if (raw == null || raw === "") return null;
  if (typeof raw === "object") return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

async function readLastRun() {
  try {
    const rows = await query(
      `SELECT setting_value FROM app_settings WHERE setting_key = ? LIMIT 1`,
      [SETTING_KEY]
    );
    return parseSetting(rows[0]?.setting_value);
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") return null;
    throw err;
  }
}

async function writeLastRun(value) {
  try {
    await query(
      `INSERT INTO app_settings (setting_key, setting_value, updated_by)
       VALUES (?, ?, NULL)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      [SETTING_KEY, JSON.stringify(value)]
    );
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") return;
    console.warn("[log-archive] could not save last run:", err?.message || err);
  }
}

async function recordRun({ table, cutoffSql, rowsArchived, files, errorMessage }) {
  try {
    await query(
      `INSERT INTO log_archive_runs
        (table_name, cutoff_at, rows_archived, files_json, finished_at, error_message)
       VALUES (?, ?, ?, ?, UTC_TIMESTAMP(), ?)`,
      [
        table,
        cutoffSql,
        rowsArchived,
        JSON.stringify(files || []),
        errorMessage || null,
      ]
    );
  } catch (err) {
    if (err?.code === "ER_NO_SUCH_TABLE") return;
    console.warn("[log-archive] could not record run:", err?.message || err);
  }
}

async function withArchiveLock(work) {
  const connection = await getPool().getConnection();
  try {
    const [locked] = await connection.query(`SELECT GET_LOCK(?, 0) AS ok`, [LOCK_NAME]);
    if (Number(locked[0]?.ok) !== 1) {
      return { skipped: true, reason: "already_running" };
    }
    // TIMESTAMP comparisons use the session clock. Pin it so the cutoff
    // string (UTC) matches how api_call_logs stores UTC_TIMESTAMP().
    await connection.query(`SET time_zone = '+00:00'`);
    try {
      return await work(connection);
    } finally {
      try {
        await connection.query(`SELECT RELEASE_LOCK(?)`, [LOCK_NAME]);
      } catch {
        /* lock drops when this connection closes */
      }
    }
  } finally {
    connection.release();
  }
}

function safeId(id) {
  const text = typeof id === "bigint" ? id.toString() : String(id);
  if (!/^\d+$/.test(text)) throw new Error("Log row is missing a numeric id");
  return text;
}

async function writeMonthFile(table, monthKey, rows) {
  const ordered = rows.slice().sort((a, b) => {
    const left = BigInt(a.id);
    const right = BigInt(b.id);
    if (left < right) return -1;
    if (left > right) return 1;
    return 0;
  });
  const first = safeId(ordered[0].id);
  const last = safeId(ordered[ordered.length - 1].id);
  const dir = path.join(archiveRoot(), table, monthKey);
  await fs.promises.mkdir(dir, { recursive: true });
  const filePath = path.join(dir, `${first}-${last}.jsonl.gz`);
  const body = ordered.map((row) => JSON.stringify(serializeLogRow(row))).join("\n") + "\n";
  const gz = zlib.gzipSync(Buffer.from(body, "utf8"));
  const tmp = `${filePath}.${process.pid}.tmp`;
  await fs.promises.writeFile(tmp, gz);
  await fs.promises.rename(tmp, filePath);
  return filePath;
}

async function optimizeTable(connection, table) {
  if (!optimizeEnabled()) return false;
  try {
    await connection.query(`OPTIMIZE TABLE \`${table}\``);
    return true;
  } catch (err) {
    console.warn(`[log-archive] OPTIMIZE ${table} failed:`, err?.message || err);
    return false;
  }
}

async function archiveTable(connection, table, cutoffSql) {
  const name = assertTableName(table);
  const size = batchSize();
  const files = [];
  let rowsArchived = 0;

  for (;;) {
    let rows;
    try {
      const [selected] = await connection.query(
        `SELECT * FROM \`${name}\` WHERE created_at < ? ORDER BY id ASC LIMIT ${size}`,
        [cutoffSql]
      );
      rows = selected;
    } catch (err) {
      if (err?.code === "ER_NO_SUCH_TABLE") {
        return { table: name, skipped: true, reason: "missing_table", rowsArchived: 0, files: [] };
      }
      throw err;
    }
    if (!rows.length) break;

    const byMonth = new Map();
    for (const row of rows) {
      const key = monthKeyInTimeZone(row.created_at) || "unknown";
      if (!byMonth.has(key)) byMonth.set(key, []);
      byMonth.get(key).push(row);
    }

    const written = [];
    for (const [monthKey, monthRows] of byMonth) {
      written.push(await writeMonthFile(name, monthKey, monthRows));
    }

    const ids = rows.map((row) => row.id);
    await connection.query(`DELETE FROM \`${name}\` WHERE id IN (?)`, [ids]);
    files.push(...written);
    rowsArchived += ids.length;
  }

  const optimized = rowsArchived > 0 ? await optimizeTable(connection, name) : false;
  return { table: name, rowsArchived, files, optimized };
}

async function archiveExpiredLogs({ force = false, now = new Date() } = {}) {
  return withArchiveLock(async (connection) => {
    if (!force) {
      const last = await readLastRun();
      if (!shouldRunScheduledArchive(now, last)) {
        return { skipped: true, reason: "already_ran", last };
      }
    }

    const retainPreviousMonths = retainPreviousMonthsFromEnv();
    const cutoff = retentionCutoffUtc(now, retainPreviousMonths);
    const cutoffSql = formatUtcSql(cutoff);
    const tables = [];
    let failed = false;

    for (const table of LOG_TABLES) {
      try {
        const result = await archiveTable(connection, table, cutoffSql);
        tables.push(result);
        if (!result.skipped) {
          await recordRun({
            table,
            cutoffSql,
            rowsArchived: result.rowsArchived,
            files: (result.files || []).slice(0, 30),
          });
        }
      } catch (err) {
        failed = true;
        const message = err?.message || String(err);
        tables.push({ table, rowsArchived: 0, files: [], error: message });
        await recordRun({
          table,
          cutoffSql,
          rowsArchived: 0,
          files: [],
          errorMessage: message,
        });
        console.warn(`[log-archive] ${table} failed:`, message);
      }
    }

    const summary = {
      skipped: false,
      cutoff: cutoffSql,
      timeZone: DEFAULT_TIME_ZONE,
      retainPreviousMonths,
      archiveDir: archiveRoot(),
      tables,
    };

    await writeLastRun({
      date: calendarYmd(now),
      status: failed ? "failed" : "ok",
      cutoff: cutoffSql,
      finishedAt: new Date().toISOString(),
      tables: tables.map((row) => ({
        table: row.table,
        rowsArchived: row.rowsArchived || 0,
        skipped: Boolean(row.skipped),
        error: row.error || null,
      })),
    });

    const archived = tables.reduce((sum, row) => sum + (row.rowsArchived || 0), 0);
    if (archived > 0) {
      console.log(
        `[log-archive] moved ${archived} rows older than ${cutoffSql} UTC out of MySQL into ${archiveRoot()}`
      );
    }
    return summary;
  });
}

function startLogArchiveScheduler() {
  if (!archiveEnabled()) return;
  if (timer) return;
  const tick = async () => {
    if (ticking) return;
    ticking = true;
    try {
      await archiveExpiredLogs();
    } catch (err) {
      console.warn("[log-archive] run failed:", err?.message || err);
    } finally {
      ticking = false;
    }
  };
  setTimeout(tick, 60 * 1000).unref?.();
  timer = setInterval(tick, 60 * 60 * 1000);
  timer.unref?.();
}

function stopLogArchiveScheduler() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = {
  LOG_TABLES,
  archiveExpiredLogs,
  startLogArchiveScheduler,
  stopLogArchiveScheduler,
};
