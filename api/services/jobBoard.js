const syncJobRepo = require("../repositories/syncJob.repository");
const { ALL_INTEGRATIONS, INTEGRATIONS } = require("../queue/definitions");
const { ALL_SCHEDULES } = require("../queue/schedulers");
const { formatScheduleLabel, nairobiYmd } = require("../utils/dailyJobRun");
const { parseOverdueTispLine } = require("../utils/overdueTispDueDate");
const { todayInTimeZone } = require("../utils/overdueTispDueDate");
const { getOverdueTispJobSettings } = require("./jobSettingsStore");

const LABELS = {
  [INTEGRATIONS.CUSTOMER]: "Customers (TISP)",
  [INTEGRATIONS.ZOHO_CONTACTS]: "Contacts (Zoho)",
  [INTEGRATIONS.INVOICE]: "Invoices (Zoho)",
  [INTEGRATIONS.ZOHO_RECURRING]: "Recurring invoices (Zoho)",
  [INTEGRATIONS.ZOHO_PAYMENTS]: "Payments (Zoho)",
  [INTEGRATIONS.PAYMENT]: "Unmatched M-Pesa",
  [INTEGRATIONS.ZOHO_ESTIMATES]: "Estimates (Zoho)",
  [INTEGRATIONS.ZOHO_CREDIT_NOTES]: "Credit notes (Zoho)",
  [INTEGRATIONS.RECONCILIATION]: "Billing reconciliation",
  [INTEGRATIONS.PRODUCTS]: "Products / packages",
  [INTEGRATIONS.OVERDUE_TISP]: "Paid and overdue invoices on TISP",
  [INTEGRATIONS.PAID_TISP_RESTORE]: "Restore paid suspended customers",
  [INTEGRATIONS.AUTO_RESUME_PAUSE]: "Auto-resume expired pauses",
  [INTEGRATIONS.PAYMENT_PACKAGE_MATCH]: "Match package to last payment",
};

function linesFromMetadata(metadata, row) {
  const stored = Array.isArray(metadata.lines) ? metadata.lines.map((line) => String(line)) : [];
  if (stored.length) return stored.slice(0, 200);
  if (metadata.skipped === true) return ["Already ran today. This start did nothing."];
  const bits = [];
  const processed = Number(row.records_processed || 0);
  const created = Number(row.records_created || 0);
  const updated = Number(row.records_updated || 0);
  const failed = Number(row.records_failed || 0);
  if (processed || created || updated || failed) {
    bits.push(
      `Processed ${processed}, created ${created}, updated ${updated}, failed ${failed}.`
    );
  }
  if (row.last_error) bits.push(String(row.last_error));
  if (!bits.length && row.status === "completed") bits.push("Finished with nothing to change.");
  if (!bits.length && row.status === "running") bits.push("Running now.");
  if (!bits.length && row.status === "queued") bits.push("Waiting to start.");
  return bits;
}

function outcomesFromMetadata(metadata, row, lines) {
  const stored = Array.isArray(metadata.outcomes) ? metadata.outcomes : [];
  if (stored.length) return stored;
  if (row.integration !== INTEGRATIONS.OVERDUE_TISP) return [];
  return lines
    .map((line) => parseOverdueTispLine(line))
    .filter((item) => item.customerNumber);
}

function jsonScalar(value) {
  if (value == null) return null;
  if (Buffer.isBuffer(value)) return value.toString("utf8");
  return value;
}

function jsonText(value) {
  const scalar = jsonScalar(value);
  if (scalar == null || scalar === "") return null;
  if (typeof scalar !== "string") return String(scalar);
  const trimmed = scalar.trim();
  if (!trimmed || trimmed === "null") return null;
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed = JSON.parse(trimmed);
      return parsed == null ? null : String(parsed);
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function jsonFlag(value) {
  const scalar = jsonScalar(value);
  if (scalar === true || scalar === 1) return true;
  if (typeof scalar === "string") {
    const text = scalar.trim().toLowerCase();
    return text === "true" || text === "1";
  }
  return false;
}

function jsonNumber(value) {
  const text = jsonText(value);
  if (text == null) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

function mapSummaryRun(row, meta = {}) {
  const skipped = jsonFlag(meta.meta_skipped);
  const runDate =
    jsonText(meta.meta_run_date) ||
    nairobiYmd(row.completed_at || row.started_at || row.created_at);
  return {
    id: Number(row.id),
    integration: row.integration,
    status: skipped ? "checked" : row.status,
    rawStatus: row.status,
    skipped,
    triggeredBy: jsonText(meta.meta_triggered_by),
    catchUp: jsonFlag(meta.meta_catch_up),
    runDate,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    durationMs: row.duration_ms,
    recordsProcessed: Number(row.records_processed || 0),
    recordsCreated: Number(row.records_created || 0),
    recordsUpdated: Number(row.records_updated || 0),
    recordsFailed: Number(row.records_failed || 0),
    lastError: row.last_error || null,
    lines: [],
    linesOmitted: jsonNumber(meta.meta_lines_omitted) || 0,
    outcomes: [],
    outcomesOmitted: jsonNumber(meta.meta_outcomes_omitted) || 0,
    summary: {
      scanned: jsonNumber(meta.meta_scanned),
      aligned: jsonNumber(meta.meta_aligned),
      disconnected: jsonNumber(meta.meta_disconnected),
      skipped: jsonNumber(meta.meta_skipped_count ?? meta.meta_skipped_customers),
      failed: jsonNumber(meta.meta_failed),
    },
  };
}

function mapRun(row) {
  const metadata = syncJobRepo.parseJobMetadata(row.metadata);
  const runDate = metadata.runDate || nairobiYmd(row.completed_at || row.started_at || row.created_at);
  const lines = linesFromMetadata(metadata, row);
  return {
    id: Number(row.id),
    integration: row.integration,
    status: metadata.skipped === true ? "checked" : row.status,
    rawStatus: row.status,
    skipped: metadata.skipped === true,
    triggeredBy: metadata.triggeredBy || null,
    catchUp: metadata.catchUp === true,
    runDate,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    durationMs: row.duration_ms,
    recordsProcessed: Number(row.records_processed || 0),
    recordsCreated: Number(row.records_created || 0),
    recordsUpdated: Number(row.records_updated || 0),
    recordsFailed: Number(row.records_failed || 0),
    lastError: row.last_error || null,
    lines,
    linesOmitted: Number(metadata.linesOmitted || 0),
    outcomes: outcomesFromMetadata(metadata, row, lines),
    outcomesOmitted: Number(metadata.outcomesOmitted || 0),
    summary: {
      scanned: metadata.scanned ?? null,
      aligned: metadata.aligned ?? null,
      disconnected: metadata.disconnected ?? null,
      skipped: metadata.skippedCount ?? metadata.skippedCustomers ?? null,
      failed: metadata.failed ?? null,
    },
  };
}

function todayState(runs, today, onceDaily) {
  if (!onceDaily) return null;
  const todayRuns = runs.filter((run) => run.runDate === today && !run.skipped);
  if (
    todayRuns.some(
      (run) =>
        run.rawStatus === "running" ||
        run.rawStatus === "queued" ||
        run.rawStatus === "retrying"
    )
  ) {
    return "running";
  }
  if (todayRuns.some((run) => run.rawStatus === "completed" || run.status === "sent")) {
    return "done";
  }
  if (todayRuns.some((run) => run.rawStatus === "failed")) return "failed";
  return "missed";
}

function scheduleFor(integration, overdueSettings) {
  const matches = ALL_SCHEDULES.filter(
    (schedule) => schedule.integration === integration && schedule.enabled !== false
  );
  const daily = matches.find((schedule) => schedule.pattern) || matches[0] || null;
  if (!daily || integration !== INTEGRATIONS.OVERDUE_TISP || !overdueSettings) return daily;
  return {
    ...daily,
    pattern: overdueSettings.cron,
    tz: overdueSettings.timezone,
    enabled: overdueSettings.enabled,
  };
}

async function listQueueJobs(today, overdueSettings) {
  const rows = await syncJobRepo.listRecentSyncJobHeaders(500);
  const byIntegration = new Map();
  const keptIds = [];
  for (const row of rows) {
    const list = byIntegration.get(row.integration) || [];
    if (list.length >= 8) continue;
    list.push(row);
    byIntegration.set(row.integration, list);
    keptIds.push(row.id);
  }
  const metaRows = await syncJobRepo.listSyncJobBoardMeta(keptIds);
  const metaById = new Map(metaRows.map((row) => [Number(row.id), row]));

  return ALL_INTEGRATIONS.map((integration) => {
    const schedule = scheduleFor(integration, overdueSettings);
    const onceDaily = Boolean(schedule?.pattern);
    const turnedOff = integration === INTEGRATIONS.OVERDUE_TISP && overdueSettings && !overdueSettings.enabled;
    const runs = (byIntegration.get(integration) || []).map((row) =>
      mapSummaryRun(row, metaById.get(Number(row.id)) || {})
    );
    const latest = runs[0] || null;
    return {
      kind: "queue",
      id: integration,
      integration,
      label: LABELS[integration] || integration,
      scheduleLabel: turnedOff ? "Turned off in Settings" : formatScheduleLabel(schedule),
      onceDaily,
      enabled: turnedOff ? false : true,
      todayState: turnedOff ? null : todayState(runs, today, onceDaily),
      latest,
      runs,
    };
  }).sort((a, b) => {
    if (a.onceDaily !== b.onceDaily) return a.onceDaily ? -1 : 1;
    return a.label.localeCompare(b.label);
  });
}

async function listReportJobs(today) {
  let schedules = [];
  try {
    schedules = await require("./reportScheduleStore").listSchedules({ activeOnly: false });
  } catch (err) {
    return [
      {
        kind: "report",
        id: "report-schedules",
        label: "Report emails",
        scheduleLabel: "Could not load report schedules",
        onceDaily: false,
        todayState: null,
        latest: null,
        runs: [],
        error: err.message || "Report schedules did not load",
      },
    ];
  }

  const selected = schedules.slice(0, 40);
  let runsBySchedule = new Map();
  try {
    runsBySchedule = await require("./reportScheduleStore").listRecentRunsForSchedules(
      selected.map((schedule) => schedule.id),
      8
    );
  } catch {
    runsBySchedule = new Map();
  }

  const jobs = [];
  for (const schedule of selected) {
    const runRows = runsBySchedule.get(Number(schedule.id)) || [];
    const runs = runRows.map((row) => ({
      id: Number(row.id),
      integration: `report-${schedule.id}`,
      status: row.status,
      rawStatus: row.status,
      skipped: row.status === "skipped",
      triggeredBy: "schedule",
      catchUp: false,
      runDate: nairobiYmd(row.createdAt),
      startedAt: row.createdAt,
      completedAt: row.createdAt,
      durationMs: null,
      recordsProcessed: 0,
      recordsCreated: 0,
      recordsUpdated: 0,
      recordsFailed: row.status === "failed" ? 1 : 0,
      lastError: row.status === "failed" ? row.detail || null : null,
      lines: [row.detail || (row.status === "sent" ? "Report email sent." : "No detail recorded.")],
      linesOmitted: 0,
      outcomes: [],
      outcomesOmitted: 0,
      summary: {},
    }));
    const cadence = schedule.params?.cadence || schedule.cronExpr;
    jobs.push({
      kind: "report",
      id: `report-${schedule.id}`,
      integration: `report-${schedule.id}`,
      label: schedule.title || "Report email",
      scheduleLabel: schedule.active
        ? `Report email · ${cadence} · ${schedule.timezone || "Africa/Nairobi"}`
        : "Paused",
      onceDaily: String(cadence).toLowerCase() === "daily",
      todayState: todayState(runs, today, String(cadence).toLowerCase() === "daily"),
      latest: runs[0] || null,
      runs,
    });
  }
  return jobs;
}

async function getJobBoard() {
  const overdueTisp = await getOverdueTispJobSettings();
  const today = todayInTimeZone(overdueTisp.timezone);
  const [queueJobs, reportJobs] = await Promise.all([
    listQueueJobs(today, overdueTisp),
    listReportJobs(today),
  ]);
  return {
    today,
    timezone: overdueTisp.timezone,
    overdueTisp,
    jobs: [...queueJobs, ...reportJobs],
  };
}

async function getJobRun(id) {
  const row = await syncJobRepo.getSyncJobById(Number(id));
  if (!row) return null;
  return mapRun(row);
}

async function getIntegrationRuns(integration) {
  const rows = await syncJobRepo.listRecentSyncJobs({ integration, limit: 8 });
  return rows.slice(0, 8).map(mapRun);
}

module.exports = {
  getJobBoard,
  getJobRun,
  getIntegrationRuns,
  LABELS,
};
