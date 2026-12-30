const { loadEnv } = require("../config/env");
const { INTEGRATIONS } = require("../queue/definitions");
const { enqueueSync } = require("../queue/manager");
const syncJobRepo = require("../repositories/syncJob.repository");
const { syncLog } = require("../lib/structuredLogger");

const INTEGRATION = INTEGRATIONS.PAID_TISP_RESTORE;
const ACTIVE = new Set(["queued", "running", "retrying"]);

let timer = null;
let inlineTimer = null;
let checking = false;

function restoreIntervalMs() {
  const env = loadEnv();
  const interval = Number(env.PAID_TISP_RESTORE_INTERVAL_MS);
  return Number.isFinite(interval) && interval >= 60 * 1000 ? interval : 5 * 60 * 1000;
}

function jobAgeMs(row) {
  const stamp = row?.completed_at || row?.last_synced_at || row?.started_at || row?.created_at;
  if (!stamp) return Number.POSITIVE_INFINITY;
  const at = new Date(stamp).getTime();
  return Number.isFinite(at) ? Date.now() - at : Number.POSITIVE_INFINITY;
}

/**
 * Keep the paid-customer check moving. If the last run is older than the
 * interval, queue another pass. A run that is already going is left alone.
 */
async function ensurePaidRestoreRuns() {
  if (checking) return { enqueued: false, reason: "busy" };
  checking = true;
  try {
    const latest = await syncJobRepo.getLatestSyncJob(INTEGRATION);
    if (latest && ACTIVE.has(String(latest.status || "").toLowerCase())) {
      return { enqueued: false, reason: "already_running" };
    }
    const interval = restoreIntervalMs();
    if (latest && jobAgeMs(latest) < interval) {
      return { enqueued: false, reason: "recent" };
    }
    const queued = await enqueueSync(
      INTEGRATION,
      { triggeredBy: "catch-up" },
      { dedupeKey: `${INTEGRATION}-watch-${Math.floor(Date.now() / interval)}` }
    );
    const outcome = {
      enqueued: queued.ok === true,
      reason: queued.ok ? "stale" : queued.error || "not_queued",
      jobId: queued.jobId || null,
    };
    syncLog.info("paid_restore_watch", outcome);
    return outcome;
  } finally {
    checking = false;
  }
}

function startPaidRestoreWatch() {
  if (timer) return;
  const tick = () => {
    ensurePaidRestoreRuns().catch((err) => {
      syncLog.warn("paid_restore_watch_failed", { error: err?.message || String(err) });
    });
  };
  tick();
  timer = setInterval(tick, Math.min(restoreIntervalMs(), 60 * 1000));
  if (typeof timer.unref === "function") timer.unref();
}

function stopPaidRestoreWatch() {
  if (timer) clearInterval(timer);
  timer = null;
}

/** Used when Redis is down and BullMQ cannot own the schedule. */
function startInlinePaidRestore() {
  if (inlineTimer) return;
  const run = () => {
    const { restorePaidSuspendedCustomers } = require("./overdueTispEnforcement");
    restorePaidSuspendedCustomers().catch((err) => {
      console.error("[paid-tisp-restore] inline run failed:", err.message);
    });
  };
  setImmediate(run);
  inlineTimer = setInterval(run, restoreIntervalMs());
  if (typeof inlineTimer.unref === "function") inlineTimer.unref();
}

function stopInlinePaidRestore() {
  if (inlineTimer) clearInterval(inlineTimer);
  inlineTimer = null;
}

module.exports = {
  ensurePaidRestoreRuns,
  startPaidRestoreWatch,
  stopPaidRestoreWatch,
  startInlinePaidRestore,
  stopInlinePaidRestore,
};
