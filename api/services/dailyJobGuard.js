const { getPool } = require("../config/db");
const syncJobRepo = require("../repositories/syncJob.repository");
const { INTEGRATIONS } = require("../queue/definitions");
const { enqueueSync } = require("../queue/manager");
const { syncLog } = require("../lib/structuredLogger");
const { todayInTimeZone } = require("../utils/overdueTispDueDate");
const { getOverdueTispJobSettings } = require("./jobSettingsStore");
const {
  nairobiYmd,
  shouldEnqueueDailyRun,
  shouldProceedDailyRun,
  dailyNoticeAlreadySent,
} = require("../utils/dailyJobRun");

const NOTICE_SETTING_KEY = "jobs.overdueTispNotice";
/** Bump when a deploy must re-fix overdue/TISP mismatches after the daily run. */
const REMEDIATION_SETTING_KEY = "jobs.overdueTispRemediation";
const OVERDUE_TISP_REMEDIATION_VERSION = "force-cut-2026-11-26-v7";

const CHECK_INTERVAL_MS = 15 * 60 * 1000;
const ONCE_DAILY = [INTEGRATIONS.OVERDUE_TISP];

let timer = null;
let checking = false;

function normalizeRun(row) {
  const metadata = syncJobRepo.parseJobMetadata(row.metadata);
  return {
    id: row.id,
    status: row.status,
    runDate: metadata.runDate || nairobiYmd(row.completed_at || row.created_at),
    skipped: metadata.skipped === true,
    startedAt: row.started_at,
    createdAt: row.created_at,
  };
}

async function listRunSnapshots(integration) {
  const rows = await syncJobRepo.listRecentSyncJobs({ integration, limit: 40 });
  return rows.map(normalizeRun);
}

function parseSettingValue(raw) {
  if (raw == null || raw === "") return null;
  if (typeof raw === "object") return raw;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * GET_LOCK belongs to the connection that acquired it. Holding that
 * connection until release keeps a second worker from taking the same lock
 * off a pooled connection that was checked back in.
 */
async function withNamedLock(lockName, work) {
  const name = String(lockName).slice(0, 64);
  const connection = await getPool().getConnection();
  try {
    const [locked] = await connection.query(`SELECT GET_LOCK(?, 20) AS ok`, [name]);
    if (Number(locked[0]?.ok) !== 1) {
      return { ok: false, reason: "lock_timeout" };
    }
    try {
      return await work(connection);
    } finally {
      try {
        await connection.query(`SELECT RELEASE_LOCK(?)`, [name]);
      } catch {
        /* lock expires when this connection closes */
      }
    }
  } finally {
    connection.release();
  }
}

async function withDailyLock(integration, runDate, work) {
  return withNamedLock(`${integration}-${runDate}`, () => work());
}

async function readNotice(connection) {
  const [rows] = await connection.query(
    `SELECT setting_value FROM app_settings WHERE setting_key = ? LIMIT 1`,
    [NOTICE_SETTING_KEY]
  );
  return parseSettingValue(rows[0]?.setting_value);
}

async function writeNotice(connection, value) {
  await connection.query(
    `INSERT INTO app_settings (setting_key, setting_value, updated_by)
     VALUES (?, ?, NULL)
     ON DUPLICATE KEY UPDATE
       setting_value = VALUES(setting_value),
       updated_by = VALUES(updated_by)`,
    [NOTICE_SETTING_KEY, JSON.stringify(value)]
  );
}

/**
 * Reserve today's overdue notice before it is sent. A retry that would
 * produce the same email loses the claim and must not send again.
 */
async function claimDailyNotice(runDate, fingerprint) {
  return withNamedLock(`overdue-notice-${runDate}`, async (connection) => {
    const saved = await readNotice(connection);
    if (dailyNoticeAlreadySent(saved, runDate, fingerprint)) {
      return { claimed: false, reason: "already_sent" };
    }
    await writeNotice(connection, {
      date: runDate,
      fingerprint: fingerprint || "",
      sentAt: new Date().toISOString(),
    });
    return { claimed: true, reason: "ok" };
  });
}

/** Give the notice back when mail delivery failed, so a later run can send it. */
async function releaseDailyNotice(runDate, fingerprint) {
  return withNamedLock(`overdue-notice-${runDate}`, async (connection) => {
    const saved = await readNotice(connection);
    if (!dailyNoticeAlreadySent(saved, runDate, fingerprint)) {
      return { released: false };
    }
    await writeNotice(connection, {});
    return { released: true };
  });
}

/**
 * Called at the start of a once-a-day job. A second start on the same
 * Nairobi day records a check and does not repeat the work.
 * Deploy remediations pass force=true so they still fix customers after
 * today's 06:15 run already completed.
 */
async function beginOnceDailyRun(syncJobDbId, integration, { force = false } = {}) {
  const settings = await getOverdueTispJobSettings();
  const runDate = todayInTimeZone(settings.timezone);
  return withDailyLock(integration, runDate, async () => {
    await syncJobRepo.mergeSyncJobMetadata(syncJobDbId, {
      runDate,
      ...(force ? { force: true, remediationVersion: OVERDUE_TISP_REMEDIATION_VERSION } : {}),
    });
    if (force) {
      return {
        proceed: true,
        reason: "forced_remediation",
        runDate,
        forced: true,
      };
    }
    const runs = await listRunSnapshots(integration);
    const decision = shouldProceedDailyRun(runs, runDate, syncJobDbId);
    if (!decision.proceed) {
      await syncJobRepo.mergeSyncJobMetadata(syncJobDbId, {
        runDate,
        skipped: true,
        lines: ["Already ran today. This start did nothing."],
      });
      await syncJobRepo.completeSyncJob(syncJobDbId, {
        recordsProcessed: 0,
        recordsUpdated: 0,
        recordsFailed: 0,
        lastSyncedAt: new Date(),
      });
    }
    return { ...decision, runDate };
  });
}

async function readRemediation(connection) {
  const [rows] = await connection.query(
    `SELECT setting_value FROM app_settings WHERE setting_key = ? LIMIT 1`,
    [REMEDIATION_SETTING_KEY]
  );
  return parseSettingValue(rows[0]?.setting_value);
}

async function writeRemediation(connection, value) {
  await connection.query(
    `INSERT INTO app_settings (setting_key, setting_value, updated_by)
     VALUES (?, ?, NULL)
     ON DUPLICATE KEY UPDATE
       setting_value = VALUES(setting_value),
       updated_by = VALUES(updated_by)`,
    [REMEDIATION_SETTING_KEY, JSON.stringify(value)]
  );
}

function remediationAlreadyDone(saved, version) {
  if (!saved || typeof saved !== "object") return false;
  return (
    String(saved.version || "") === String(version || "") &&
    saved.completedAt != null &&
    String(saved.completedAt).trim() !== ""
  );
}

async function markOverdueTispRemediationDone(
  version = OVERDUE_TISP_REMEDIATION_VERSION,
  extra = {}
) {
  return withNamedLock(`overdue-remediation-${version}`, async (connection) => {
    await writeRemediation(connection, {
      version,
      completedAt: new Date().toISOString(),
      ...extra,
    });
    return { ok: true };
  });
}

/**
 * After deploy: queue one forced overdue/TISP pass if this remediation
 * version has not completed yet. Survives "already ran today".
 */
async function enqueueOverdueTispRemediationIfNeeded(
  version = OVERDUE_TISP_REMEDIATION_VERSION
) {
  const settings = await getOverdueTispJobSettings();
  if (!settings.enabled) {
    return { enqueued: false, reason: "disabled", version };
  }

  return withNamedLock(`overdue-remediation-${version}`, async (connection) => {
    const saved = await readRemediation(connection);
    if (remediationAlreadyDone(saved, version)) {
      return { enqueued: false, reason: "already_completed", version };
    }

    const runDate = todayInTimeZone(settings.timezone);
    const queued = await enqueueSync(
      INTEGRATIONS.OVERDUE_TISP,
      {
        triggeredBy: "deploy-remediation",
        force: true,
        metadata: {
          runDate,
          catchUp: true,
          force: true,
          remediationVersion: version,
        },
      },
      { dedupeKey: `overdue-tisp-remediation-${version}` }
    );

    if (queued.ok) {
      await writeRemediation(connection, {
        version,
        queuedAt: new Date().toISOString(),
        jobId: queued.jobId || null,
      });
    }

    return {
      enqueued: queued.ok === true,
      reason: queued.ok ? "queued" : queued.error || "not_queued",
      version,
      jobId: queued.jobId || null,
    };
  });
}

async function saveDailyJobResult(syncJobDbId, patch) {
  await syncJobRepo.mergeSyncJobMetadata(syncJobDbId, patch);
}

/**
 * If today's once-a-day job never started, queue it one time.
 */
async function ensureOnceDailyJobs() {
  if (checking) return [];
  checking = true;
  const outcomes = [];
  try {
    const { refreshOverdueTispSchedule } = require("../queue/schedulers");
    for (const integration of ONCE_DAILY) {
      const settings = await getOverdueTispJobSettings();
      try {
        await refreshOverdueTispSchedule();
      } catch (err) {
        syncLog.warn("overdue_tisp_schedule_refresh_failed", {
          error: err?.message || String(err),
        });
      }
      const runDate = todayInTimeZone(settings.timezone);
      if (!settings.enabled) {
        const skipped = { integration, runDate, enqueued: false, reason: "disabled" };
        outcomes.push(skipped);
        syncLog.info("daily_job_check", skipped);
        continue;
      }
      const outcome = await withDailyLock(integration, runDate, async () => {
        const runs = await listRunSnapshots(integration);
        const decision = shouldEnqueueDailyRun(runs, runDate);
        if (!decision.enqueue) {
          return { integration, runDate, enqueued: false, reason: decision.reason };
        }
        const queued = await enqueueSync(
          integration,
          {
            triggeredBy: "catch-up",
            metadata: { runDate, catchUp: true },
          },
          { dedupeKey: `${integration}-${runDate}` }
        );
        return {
          integration,
          runDate,
          enqueued: queued.ok === true,
          reason: queued.ok ? "not_run_today" : queued.error || "not_queued",
          jobId: queued.jobId || null,
        };
      });
      outcomes.push(outcome);
      syncLog.info("daily_job_check", outcome);
    }
    return outcomes;
  } finally {
    checking = false;
  }
}

function startDailyJobWatch() {
  if (timer) return;
  const tick = () => {
    ensureOnceDailyJobs().catch((err) => {
      syncLog.warn("daily_job_check_failed", { error: err?.message || String(err) });
    });
  };
  tick();
  timer = setInterval(tick, CHECK_INTERVAL_MS);
  if (typeof timer.unref === "function") timer.unref();
}

function stopDailyJobWatch() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = {
  beginOnceDailyRun,
  saveDailyJobResult,
  claimDailyNotice,
  releaseDailyNotice,
  ensureOnceDailyJobs,
  enqueueOverdueTispRemediationIfNeeded,
  markOverdueTispRemediationDone,
  remediationAlreadyDone,
  OVERDUE_TISP_REMEDIATION_VERSION,
  startDailyJobWatch,
  stopDailyJobWatch,
  CHECK_INTERVAL_MS,
};
