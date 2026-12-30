const integrationStateRepo = require("../repositories/integrationState.repository");
const syncJobRepo = require("../repositories/syncJob.repository");
const { INTEGRATIONS } = require("../queue/definitions");
const { emitSyncEvent } = require("../socket");
const { syncLog } = require("../lib/structuredLogger");
const { ensureSyncJobRecord } = require("./base.worker");
const { restorePaidSuspendedCustomers } = require("../services/overdueTispEnforcement");

const INTEGRATION = INTEGRATIONS.PAID_TISP_RESTORE;

/**
 * Frequent sweep of every suspended customer. Paid-up status is read from
 * the local Zoho invoice and payment snapshot. A paid-up account with no
 * overdue balance is turned back on if TISP is still suspended or the due
 * date is not after today. The daily overdue job still disconnects unpaid
 * accounts and emails IT. This run does not email anyone and does not call
 * Zoho.
 */
async function processPaidTispRestoreJob(job) {
  const started = Date.now();
  const { correlationId } = job.data || {};
  const syncJobDbId = await ensureSyncJobRecord(job, INTEGRATION);
  await syncJobRepo.markSyncJobRunning(syncJobDbId, job.id);

  emitSyncEvent("sync:started", {
    integration: INTEGRATION,
    correlationId,
    syncJobDbId,
    jobId: job.id,
  });

  const summary = await restorePaidSuspendedCustomers();
  const now = new Date();
  const metadata = {
    lines: (summary.lines || []).slice(0, 200),
    asOfDate: summary.today,
    restored: summary.restored,
    checked: summary.checked,
    liveRefreshes: summary.liveRefreshes,
    skipped: summary.skipped,
    failed: summary.failed,
  };

  if (!summary.ok) {
    const error =
      summary.failed > 0
        ? `${summary.failed} paid customer(s) are still suspended on TISP`
        : "Paid customer restore job failed";
    await integrationStateRepo.upsertIntegrationState(INTEGRATION, {
      lastSyncedAt: now,
      lastError: error,
    });
    await syncJobRepo.mergeSyncJobMetadata(syncJobDbId, {
      ...metadata,
      recordsProcessed: summary.checked,
      recordsUpdated: summary.restored,
      recordsFailed: summary.failed,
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

  await syncJobRepo.mergeSyncJobMetadata(syncJobDbId, metadata);
  await syncJobRepo.completeSyncJob(syncJobDbId, {
    recordsProcessed: summary.checked,
    recordsUpdated: summary.restored,
    recordsFailed: summary.failed,
    lastSyncedAt: now,
  });

  const durationMs = Date.now() - started;
  const result = {
    ok: true,
    integration: INTEGRATION,
    ...summary,
    durationMs,
  };
  emitSyncEvent("sync:completed", { ...result, correlationId, syncJobDbId });
  syncLog.job({
    integration: INTEGRATION,
    jobId: job.id,
    event: "completed",
    correlationId,
    restored: summary.restored,
    failed: summary.failed,
    scanned: summary.checked,
    durationMs,
  });
  return result;
}

module.exports = {
  processPaidTispRestoreJob,
};
