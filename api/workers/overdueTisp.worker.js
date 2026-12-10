const integrationStateRepo = require("../repositories/integrationState.repository");
const syncJobRepo = require("../repositories/syncJob.repository");
const { INTEGRATIONS } = require("../queue/definitions");
const { emitSyncEvent } = require("../socket");
const { syncLog } = require("../lib/structuredLogger");
const { ensureSyncJobRecord } = require("./base.worker");
const { enforceOverdueInvoicesOnTisp } = require("../services/overdueTispEnforcement");
const {
  beginOnceDailyRun,
  saveDailyJobResult,
  markOverdueTispRemediationDone,
  OVERDUE_TISP_REMEDIATION_VERSION,
} = require("../services/dailyJobGuard");

const INTEGRATION = INTEGRATIONS.OVERDUE_TISP;

function resultPatch(summary, runDate) {
  return {
    runDate,
    lines: summary.lines || [],
    linesOmitted: summary.linesOmitted || 0,
    scanned: summary.scanned,
    aligned: summary.aligned,
    disconnected: summary.disconnected,
    extended: summary.extended,
    reconnected: summary.reconnected,
    paidChecked: summary.paidChecked,
    skippedCount: summary.skipped,
    failed: summary.failed,
    outcomes: summary.outcomes || [],
    outcomesOmitted: summary.outcomesOmitted || 0,
  };
}

/**
 * Daily enforcement. Unpaid overdue invoices are disconnected. After that,
 * customers with a paid current invoice — including quarterly and yearly
 * package payments — get their TISP due date corrected to the full paid
 * period (a yearly amount covers a year, quarterly covers three months). A
 * future open invoice does not block that correction. A suspended customer
 * with no overdue invoice and a paid current invoice is turned back on for
 * their billing period. Customers are not emailed. Findings go to IT and
 * digital marketing. A Nairobi day gets one real run. If the 06:15 start was
 * missed, the worker catch-up queues that single run. A second start the same
 * day only records that the job already ran. Bull does not replay this job:
 * a replay was sending the same IT notice again.
 */
async function processOverdueTispJob(job) {
  const started = Date.now();
  const data = job.data || {};
  const { correlationId } = data;
  const force =
    data.force === true ||
    data.triggeredBy === "deploy-remediation" ||
    data.metadata?.force === true;
  const remediationVersion =
    data.metadata?.remediationVersion ||
    data.remediationVersion ||
    OVERDUE_TISP_REMEDIATION_VERSION;
  const syncJobDbId = await ensureSyncJobRecord(job, INTEGRATION);
  await syncJobRepo.markSyncJobRunning(syncJobDbId, job.id);

  emitSyncEvent("sync:started", {
    integration: INTEGRATION,
    correlationId,
    syncJobDbId,
    jobId: job.id,
  });

  const gate = await beginOnceDailyRun(syncJobDbId, INTEGRATION, { force });
  if (gate.ok === false) {
    throw new Error("Could not check whether today's overdue TISP job already ran");
  }
  if (!gate.proceed) {
    const result = {
      ok: true,
      skipped: true,
      integration: INTEGRATION,
      reason: gate.reason,
      durationMs: Date.now() - started,
    };
    emitSyncEvent("sync:completed", { ...result, correlationId, syncJobDbId });
    syncLog.job({
      integration: INTEGRATION,
      jobId: job.id,
      event: "already_ran_today",
      correlationId,
      ...result,
    });
    return result;
  }

  const summary = await enforceOverdueInvoicesOnTisp();
  const now = new Date();
  await saveDailyJobResult(syncJobDbId, {
    ...resultPatch(summary, gate.runDate),
    ...(force
      ? { force: true, remediationVersion, triggeredBy: data.triggeredBy || null }
      : {}),
  });

  // Mark deploy remediation attempted so boot does not loop forever when a
  // single customer keeps failing. Failures remain on the job board.
  if (force) {
    try {
      await markOverdueTispRemediationDone(remediationVersion, {
        runDate: gate.runDate,
        aligned: summary.aligned,
        disconnected: summary.disconnected,
        extended: summary.extended,
        failed: summary.failed,
        ok: summary.ok === true,
      });
    } catch (err) {
      syncLog.warn("overdue_tisp_remediation_mark_failed", {
        error: err?.message || String(err),
        remediationVersion,
      });
    }
  }

  if (!summary.ok) {
    const parts = [];
    if (summary.overdueFailed) {
      parts.push(
        `${summary.overdueFailed} customer(s) with an overdue invoice are still connected on TISP`
      );
    }
    if (summary.paidFailed) {
      parts.push(
        `${summary.paidFailed} customer(s) with a paid invoice did not get a new due date`
      );
    }
    const error =
      parts.join("; ") ||
      `${summary.failed} customer(s) were not updated on TISP`;
    await integrationStateRepo.upsertIntegrationState(INTEGRATION, {
      lastSyncedAt: now,
      lastError: error,
    });
    const err = new Error(error);
    err.summary = summary;
    throw err;
  }

  await integrationStateRepo.upsertIntegrationState(INTEGRATION, {
    lastSyncedAt: now,
    lastSuccessAt: now,
    lastError: null,
  });

  await syncJobRepo.completeSyncJob(syncJobDbId, {
    recordsProcessed: summary.scanned,
    recordsUpdated: Number(summary.aligned || 0) + Number(summary.extended || 0),
    recordsFailed: summary.failed,
    lastSyncedAt: now,
  });

  const durationMs = Date.now() - started;
  const result = {
    ok: true,
    integration: INTEGRATION,
    ...summary,
    forced: force === true,
    durationMs,
  };

  emitSyncEvent("sync:completed", { ...result, correlationId, syncJobDbId });
  syncLog.job({
    integration: INTEGRATION,
    jobId: job.id,
    event: "completed",
    durationMs,
    correlationId,
    ...result,
  });

  return result;
}

module.exports = { processOverdueTispJob, INTEGRATION };
