const integrationStateRepo = require("../repositories/integrationState.repository");
const syncJobRepo = require("../repositories/syncJob.repository");
const { INTEGRATIONS } = require("../queue/definitions");
const { emitSyncEvent } = require("../socket");
const { syncLog } = require("../lib/structuredLogger");
const { ensureSyncJobRecord } = require("./base.worker");
const { autoResumeExpiredPauses } = require("../services/autoResumeExpiredPauses");

const INTEGRATION = INTEGRATIONS.AUTO_RESUME_PAUSE;

/**
 * Hourly sweep: dated pauses whose return day has arrived are resumed
 * automatically (TISP due restored, ONU on, Zoho recurring realigned).
 */
async function processAutoResumePauseJob(job) {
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

  const summary = await autoResumeExpiredPauses();
  const now = new Date();
  const metadata = {
    lines: summary.lines.slice(0, 200),
    asOfDate: summary.asOfDate,
    resumed: summary.resumed,
    failed: summary.failed,
    skipped: summary.skipped,
  };

  if (!summary.ok) {
    const error =
      summary.failed > 0
        ? `${summary.failed} expired pause(s) failed to auto-resume`
        : "Auto-resume pause job failed";
    await integrationStateRepo.upsertIntegrationState(INTEGRATION, {
      lastSyncedAt: now,
      lastError: error,
    });
    await syncJobRepo.mergeSyncJobMetadata(syncJobDbId, {
      ...metadata,
      recordsProcessed: summary.scanned,
      recordsUpdated: summary.resumed,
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
    recordsProcessed: summary.scanned,
    recordsUpdated: summary.resumed,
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
    resumed: summary.resumed,
    failed: summary.failed,
    scanned: summary.scanned,
    durationMs,
  });
  return result;
}

module.exports = {
  processAutoResumePauseJob,
};
