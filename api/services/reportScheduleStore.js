/**
 * Scheduled report email. Cadence picks the period at send time
 * (previous day, week, month, quarter, or year) and mail goes out at 07:00 Nairobi.
 */
const { query } = require("../config/db");
const { getReportDefinition, runReport } = require("./reportStore");
const { toExcel, toPdf, toCsv } = require("../utils/reportExport");
const { sendZohoMail, isZohoMailConfigured } = require("../utils/zohoMail");
const { wrapEmailDocument, escapeHtml: escapeMailHtml } = require("../utils/emailLayout");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Delivery clock is 07:00 Africa/Nairobi (UTC+3, no daylight saving). */
const CADENCE_META = {
  daily: { cron: "0 7 * * *", label: "Daily", detail: "Previous day" },
  weekly: { cron: "0 7 * * 1", label: "Weekly", detail: "Previous 7 days, every Monday" },
  monthly: { cron: "0 7 1 * *", label: "Monthly", detail: "Previous calendar month" },
  quarterly: { cron: "0 7 1 1,4,7,10 *", label: "Quarterly", detail: "Previous quarter" },
  yearly: { cron: "0 7 1 1 *", label: "Yearly", detail: "Previous calendar year" },
};

function nairobiYmd(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function nairobiWeekday(date = new Date()) {
  const name = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Nairobi",
    weekday: "short",
  }).format(date);
  return { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[name] ?? 0;
}

function nairobiHour(date = new Date()) {
  const hour = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(date);
  return Number(hour);
}

function addDaysYmd(ymd, days) {
  const [y, m, d] = String(ymd).split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function nairobiMorningUtc(ymd) {
  const [y, m, d] = String(ymd).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 4, 0, 0));
}

function mysqlUtc(date) {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

function allowedCadences(def) {
  if (!def) return [];
  if (def.monthRangeFilter) return ["quarterly", "yearly"];
  if (def.forecastWindow) return ["daily", "weekly", "monthly"];
  if (def.periodChoice) return ["daily", "weekly", "monthly"];
  if (def.monthFilter) return ["monthly"];
  if (def.yearFilter) return ["yearly"];
  if (def.dateFilter) return ["daily", "weekly", "monthly"];
  return ["weekly", "monthly"];
}

/**
 * Period the report should cover when a cadence fires.
 * Dates are Nairobi calendar days, not the dates that happened to be on screen.
 */
function resolveCadenceParams(def, cadence, now = new Date()) {
  const today = nairobiYmd(now);
  const [year, month] = today.split("-").map(Number);
  const params = { cadence };

  if (def?.forecastWindow) {
    const horizon = cadence === "daily" ? 0 : cadence === "weekly" ? 7 : 30;
    params.from = today;
    params.to = addDaysYmd(today, horizon);
    return params;
  }

  // Coming-due reports look forward (tomorrow → +7), not at the past week.
  if (def?.defaultDateSpan === "dueSoon" || def?.datePresets === "dueSoon") {
    const horizon = cadence === "daily" ? 1 : cadence === "weekly" ? 7 : 30;
    params.from = addDaysYmd(today, 1);
    params.to = addDaysYmd(today, horizon);
    return params;
  }

  if (def?.dateFilter || def?.periodChoice) {
    if (cadence === "daily") {
      const day = addDaysYmd(today, -1);
      params.from = day;
      params.to = day;
    } else if (cadence === "weekly") {
      params.to = addDaysYmd(today, -1);
      params.from = addDaysYmd(params.to, -6);
    } else if (cadence === "monthly") {
      const first = new Date(Date.UTC(year, month - 2, 1));
      const last = new Date(Date.UTC(year, month - 1, 0));
      params.from = first.toISOString().slice(0, 10);
      params.to = last.toISOString().slice(0, 10);
    }
    return params;
  }

  if (def?.monthFilter && cadence === "monthly") {
    const prev = new Date(Date.UTC(year, month - 2, 1));
    params.month = prev.toISOString().slice(0, 7);
    return params;
  }

  if (def?.monthRangeFilter && cadence === "quarterly") {
    const currentQuarter = Math.floor((month - 1) / 3);
    const prevQuarter = currentQuarter === 0 ? 3 : currentQuarter - 1;
    const qYear = currentQuarter === 0 ? year - 1 : year;
    params.year = String(qYear);
    params.monthFrom = String(prevQuarter * 3 + 1);
    params.monthTo = String(prevQuarter * 3 + 3);
    return params;
  }

  if (def?.yearFilter || def?.monthRangeFilter) {
    params.year = String(year - 1);
    if (def?.monthRangeFilter) {
      params.monthFrom = "1";
      params.monthTo = "12";
    }
  }

  return params;
}

function nextRunDate(cadence, now = new Date()) {
  const today = nairobiYmd(now);
  const [year, month, day] = today.split("-").map(Number);
  const beforeMorning = nairobiHour(now) < 7;

  if (cadence === "daily") {
    return nairobiMorningUtc(beforeMorning ? today : addDaysYmd(today, 1));
  }

  if (cadence === "weekly") {
    const weekday = nairobiWeekday(now);
    let delta = (1 - weekday + 7) % 7;
    if (delta === 0 && !beforeMorning) delta = 7;
    return nairobiMorningUtc(addDaysYmd(today, delta));
  }

  if (cadence === "yearly") {
    const thisYear = nairobiMorningUtc(`${year}-01-01`);
    if (beforeMorning && month === 1 && day === 1) return thisYear;
    return nairobiMorningUtc(`${year + 1}-01-01`);
  }

  if (cadence === "quarterly") {
    const starts = [1, 4, 7, 10];
    for (const startMonth of starts) {
      const stamp = nairobiMorningUtc(`${year}-${String(startMonth).padStart(2, "0")}-01`);
      if (stamp > now) return stamp;
    }
    return nairobiMorningUtc(`${year + 1}-01-01`);
  }

  const thisMonth = nairobiMorningUtc(`${year}-${String(month).padStart(2, "0")}-01`);
  if (day === 1 && beforeMorning) return thisMonth;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;
  return nairobiMorningUtc(`${nextYear}-${String(nextMonth).padStart(2, "0")}-01`);
}

function normalizeRecipients(recipients) {
  const emails = (Array.isArray(recipients) ? recipients : [])
    .map((email) => String(email || "").trim().toLowerCase())
    .filter(Boolean);
  const unique = [...new Set(emails)];
  const invalid = unique.filter((email) => !EMAIL_RE.test(email));
  if (!unique.length) throw new Error("Select at least one email.");
  if (invalid.length) throw new Error(`Invalid email: ${invalid[0]}`);
  return unique;
}

let ensured = false;

async function ensureScheduleTables() {
  if (ensured) return;
  await query(`
    CREATE TABLE IF NOT EXISTS report_schedules (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      report_id VARCHAR(128) NOT NULL,
      title VARCHAR(255) NOT NULL,
      format ENUM('xlsx','pdf','csv') NOT NULL DEFAULT 'xlsx',
      cron_expr VARCHAR(64) NOT NULL DEFAULT '0 7 1 * *',
      timezone VARCHAR(64) NOT NULL DEFAULT 'Africa/Nairobi',
      recipients_json JSON NOT NULL,
      params_json JSON NULL,
      created_by INT NULL,
      active TINYINT(1) NOT NULL DEFAULT 1,
      last_run_at DATETIME NULL,
      next_run_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_report_schedules_active (active, next_run_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS report_schedule_runs (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      schedule_id BIGINT UNSIGNED NOT NULL,
      status ENUM('queued','sent','failed','skipped') NOT NULL DEFAULT 'queued',
      detail VARCHAR(512) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_schedule_runs_schedule (schedule_id),
      CONSTRAINT fk_schedule_runs_schedule
        FOREIGN KEY (schedule_id) REFERENCES report_schedules(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `);
  ensured = true;
}

function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

async function listSchedules({ activeOnly = false } = {}) {
  await ensureScheduleTables();
  const rows = await query(
    `SELECT * FROM report_schedules
     ${activeOnly ? "WHERE active = 1" : ""}
     ORDER BY updated_at DESC
     LIMIT 200`
  );
  return rows.map((r) => ({
    id: r.id,
    reportId: r.report_id,
    title: r.title,
    format: r.format,
    cronExpr: r.cron_expr,
    timezone: r.timezone,
    recipients: parseJson(r.recipients_json, []),
    params: parseJson(r.params_json, {}),
    createdBy: r.created_by,
    active: Boolean(r.active),
    lastRunAt: r.last_run_at,
    nextRunAt: r.next_run_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

async function createSchedule(input, userId) {
  await ensureScheduleTables();
  const def = getReportDefinition(input.reportId);
  if (!def || def.available === false) {
    throw new Error("Report is not available for scheduling.");
  }
  const recipients = normalizeRecipients(input.recipients);
  const format = ["xlsx", "pdf", "csv"].includes(input.format) ? input.format : "xlsx";
  const title = input.title || def.title;
  const cadence = String(input.cadence || input.params?.cadence || "").trim();
  const allowed = allowedCadences(def);
  if (cadence && !allowed.includes(cadence)) {
    throw new Error("That send frequency does not fit this report.");
  }
  const cronExpr = cadence
    ? CADENCE_META[cadence].cron
    : input.cronExpr || "0 7 1 * *";
  const timezone = "Africa/Nairobi";
  const params = {
    ...(input.params || {}),
    ...(cadence ? { cadence } : {}),
  };
  const nextAt = cadence
    ? mysqlUtc(nextRunDate(cadence))
    : mysqlUtc(new Date(Date.now() + 24 * 60 * 60 * 1000));

  const result = await query(
    `INSERT INTO report_schedules
      (report_id, title, format, cron_expr, timezone, recipients_json, params_json, created_by, active, next_run_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    [
      input.reportId,
      title,
      format,
      cronExpr,
      timezone,
      JSON.stringify(recipients),
      JSON.stringify(params),
      userId || null,
      nextAt,
    ]
  );

  const insertId = result?.insertId;
  if (!insertId) {
    const [row] = await query(
      `SELECT id FROM report_schedules WHERE report_id = ? ORDER BY id DESC LIMIT 1`,
      [input.reportId]
    );
    return getSchedule(row.id);
  }
  return getSchedule(insertId);
}

async function getSchedule(id) {
  await ensureScheduleTables();
  const [row] = await query(`SELECT * FROM report_schedules WHERE id = ?`, [id]);
  if (!row) return null;
  return {
    id: row.id,
    reportId: row.report_id,
    title: row.title,
    format: row.format,
    cronExpr: row.cron_expr,
    timezone: row.timezone,
    recipients: parseJson(row.recipients_json, []),
    params: parseJson(row.params_json, {}),
    createdBy: row.created_by,
    active: Boolean(row.active),
    lastRunAt: row.last_run_at,
    nextRunAt: row.next_run_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function setScheduleActive(id, active) {
  await ensureScheduleTables();
  await query(`UPDATE report_schedules SET active = ? WHERE id = ?`, [active ? 1 : 0, id]);
  return getSchedule(id);
}

async function deleteSchedule(id) {
  await ensureScheduleTables();
  await query(`DELETE FROM report_schedules WHERE id = ?`, [id]);
  return { ok: true };
}

function fileForFormat(format, report) {
  if (format === "pdf") {
    return {
      buffer: null,
      build: () => toPdf(report),
      ext: "pdf",
      contentType: "application/pdf",
    };
  }
  if (format === "csv") {
    return {
      buffer: null,
      build: () => Buffer.from(toCsv(report)),
      ext: "csv",
      contentType: "text/csv",
    };
  }
  return {
    buffer: null,
    build: () => toExcel(report),
    ext: "xlsx",
    contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  };
}

function periodLabel(params, report) {
  if (report?.period?.from && report?.period?.to) {
    return `${report.period.from} to ${report.period.to}`;
  }
  if (params.month) return params.month;
  if (params.year && params.monthFrom) {
    return `${params.year} months ${params.monthFrom}–${params.monthTo}`;
  }
  if (params.year) return String(params.year);
  return "current snapshot";
}

async function deliverSchedule(schedule) {
  const def = getReportDefinition(schedule.reportId);
  if (!def) throw new Error("Report not found.");
  const cadence = schedule.params?.cadence;
  const runParams = { ...(schedule.params || {}) };
  if (cadence && CADENCE_META[cadence]) {
    Object.assign(runParams, resolveCadenceParams(def, cadence));
  }
  delete runParams.cadence;

  const report = await runReport(schedule.reportId, runParams);
  if (!report) throw new Error("Report runner returned empty.");

  const file = fileForFormat(schedule.format, report);
  const bytes = Buffer.from(await file.build());
  const safeTitle = String(def.title || "report").replace(/[^\w.-]+/g, "_");
  const fileName = `${safeTitle}.${file.ext}`;
  const covered = periodLabel(runParams, report);
  const subject = `${def.title} — ${covered}`;
  const html = wrapEmailDocument({
    eyebrow: "SUL Bix",
    title: "Scheduled report",
    tone: "brand",
    preheader: `${def.title} is attached.`,
    bodyHtml: `<p><strong>${escapeMailHtml(def.title)}</strong> is attached.</p><p>Period: ${escapeMailHtml(covered)}</p>`,
  });

  if (!isZohoMailConfigured()) {
    await query(
      `INSERT INTO report_schedule_runs (schedule_id, status, detail) VALUES (?, 'queued', ?)`,
      [
        schedule.id,
        `Generated ${fileName} (${bytes.length} bytes) for ${schedule.recipients.join(", ")}. Zoho Mail is not configured, so it was not sent.`,
      ]
    );
    return {
      delivery: "queued",
      byteLength: bytes.length,
      message: "Report is ready, but Zoho Mail is not configured so it was not emailed.",
    };
  }

  const sent = [];
  const failed = [];
  for (const email of schedule.recipients) {
    try {
      await sendZohoMail({
        toAddress: email,
        subject,
        content: html,
        mailFormat: "html",
        attachments: [{ buffer: bytes, fileName, contentType: file.contentType }],
      });
      sent.push(email);
    } catch (err) {
      failed.push(`${email}: ${err.message || err}`);
    }
  }

  const status = sent.length ? (failed.length ? "sent" : "sent") : "failed";
  const detail = [
    sent.length ? `Sent ${fileName} to ${sent.join(", ")}` : "",
    failed.length ? `Failed: ${failed.join("; ")}` : "",
    `Period ${covered}.`,
  ]
    .filter(Boolean)
    .join(". ")
    .slice(0, 500);
  await query(
    `INSERT INTO report_schedule_runs (schedule_id, status, detail) VALUES (?, ?, ?)`,
    [schedule.id, sent.length ? "sent" : "failed", detail]
  );
  if (!sent.length) {
    const error = new Error(failed[0] || "Email delivery failed.");
    error.logged = true;
    throw error;
  }
  return {
    delivery: status,
    byteLength: bytes.length,
    message: detail,
    recipients: sent,
  };
}

async function stampNextRun(schedule) {
  const cadence = schedule.params?.cadence;
  const next = cadence && CADENCE_META[cadence]
    ? mysqlUtc(nextRunDate(cadence, new Date(Date.now() + 60 * 1000)))
    : mysqlUtc(new Date(Date.now() + 24 * 60 * 60 * 1000));
  await query(
    `UPDATE report_schedules SET last_run_at = NOW(), next_run_at = ? WHERE id = ?`,
    [next, schedule.id]
  );
}

/**
 * Generate the report for its cadence window and email it.
 */
async function runScheduleNow(id) {
  await ensureScheduleTables();
  const schedule = await getSchedule(id);
  if (!schedule) throw new Error("Schedule not found.");
  const result = await deliverSchedule(schedule);
  await stampNextRun(schedule);
  return {
    ok: true,
    scheduleId: id,
    format: schedule.format,
    byteLength: result.byteLength,
    recipients: result.recipients || schedule.recipients,
    delivery: result.delivery,
    message: result.message,
  };
}

async function listRecipientChoices() {
  const rows = await query(
    `SELECT id, name, email
     FROM admin_users
     WHERE is_active = 1 AND email IS NOT NULL AND TRIM(email) <> ''
     ORDER BY name ASC, email ASC
     LIMIT 300`
  );
  return rows.map((row) => ({
    id: row.id,
    name: row.name || row.email,
    email: String(row.email).trim(),
  }));
}

async function runDueSchedules() {
  await ensureScheduleTables();
  const due = await query(
    `SELECT id FROM report_schedules
     WHERE active = 1 AND (next_run_at IS NULL OR next_run_at <= NOW())
     ORDER BY next_run_at ASC
     LIMIT 20`
  );
  let sent = 0;
  for (const row of due) {
    const claim = await query(
      `UPDATE report_schedules
       SET next_run_at = DATE_ADD(NOW(), INTERVAL 10 MINUTE)
       WHERE id = ? AND active = 1 AND (next_run_at IS NULL OR next_run_at <= NOW())`,
      [row.id]
    );
    if (!claim?.affectedRows) continue;
    try {
      const schedule = await getSchedule(row.id);
      if (!schedule) continue;
      await deliverSchedule(schedule);
      await stampNextRun(schedule);
      sent += 1;
    } catch (err) {
      if (!err.logged) {
        await query(
          `INSERT INTO report_schedule_runs (schedule_id, status, detail) VALUES (?, 'failed', ?)`,
          [row.id, String(err.message || err).slice(0, 500)]
        );
      }
      const schedule = await getSchedule(row.id);
      if (schedule) await stampNextRun(schedule);
    }
  }
  return { checked: due.length, sent };
}

let dueTimer = null;
let dueRunning = false;

function startReportScheduleRunner() {
  if (dueTimer) return;
  const tick = async () => {
    if (dueRunning) return;
    dueRunning = true;
    try {
      await runDueSchedules();
    } catch (err) {
      console.warn("[report-schedules] run failed:", err?.message || err);
    } finally {
      dueRunning = false;
    }
  };
  setTimeout(tick, 45 * 1000).unref?.();
  dueTimer = setInterval(tick, 5 * 60 * 1000);
  dueTimer.unref?.();
}

async function listRecentRunsForSchedules(scheduleIds, perSchedule = 8) {
  const ids = [...new Set(scheduleIds.map((id) => Number(id)).filter((id) => Number.isFinite(id)))];
  if (!ids.length) return new Map();
  await ensureScheduleTables();
  const placeholders = ids.map(() => "?").join(",");
  const limit = Math.min(20, Math.max(1, Number(perSchedule) || 8));
  const rows = await query(
    `SELECT id, scheduleId, status, detail, createdAt
     FROM (
       SELECT id,
              schedule_id AS scheduleId,
              status,
              detail,
              created_at AS createdAt,
              ROW_NUMBER() OVER (PARTITION BY schedule_id ORDER BY id DESC) AS rn
       FROM report_schedule_runs
       WHERE schedule_id IN (${placeholders})
     ) ranked
     WHERE rn <= ?
     ORDER BY id DESC`,
    [...ids, limit]
  );
  const bySchedule = new Map();
  for (const row of rows) {
    const key = Number(row.scheduleId);
    const list = bySchedule.get(key) || [];
    list.push(row);
    bySchedule.set(key, list);
  }
  return bySchedule;
}

async function listScheduleRuns(scheduleId, limit = 20) {
  await ensureScheduleTables();
  return query(
    `SELECT id, schedule_id AS scheduleId, status, detail, created_at AS createdAt
     FROM report_schedule_runs
     WHERE schedule_id = ?
     ORDER BY id DESC
     LIMIT ?`,
    [scheduleId, limit]
  );
}

module.exports = {
  ensureScheduleTables,
  listSchedules,
  createSchedule,
  getSchedule,
  setScheduleActive,
  deleteSchedule,
  runScheduleNow,
  listScheduleRuns,
  listRecentRunsForSchedules,
  listRecipientChoices,
  runDueSchedules,
  startReportScheduleRunner,
  allowedCadences,
  resolveCadenceParams,
  nextRunDate,
  CADENCE_META,
};
