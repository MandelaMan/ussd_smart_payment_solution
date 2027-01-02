const integrationStateRepo = require("../repositories/integrationState.repository");
const syncJobRepo = require("../repositories/syncJob.repository");
const { INTEGRATIONS } = require("../queue/definitions");
const { emitSyncEvent } = require("../socket");
const { syncLog } = require("../lib/structuredLogger");
const { ensureSyncJobRecord } = require("./base.worker");
const { matchPackagesToLastPayments } = require("../services/paymentPackageMatch");

const INTEGRATION = INTEGRATIONS.PAYMENT_PACKAGE_MATCH;

/**
 * Local snapshot sweep: last payment vs the package on file. A quarterly
 * amount on a monthly package moves the customer, then TISP due date and
 * Zoho recurring are aligned. Detection does not call Zoho. Recurring
 * updates are capped per run so the daily Books API budget is left intact.
 */
async function processPaymentPackageMatchJob(job) {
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

  const summary = await matchPackagesToLastPayments();
  const now = new Date();
  const metadata = {
    lines: (summary.lines || []).slice(0, 200),
    linesOmitted: summary.linesOmitted || 0,
    asOfDate: summary.today,
    scanned: summary.scanned,
    matched: summary.matched,
    updated: summary.updated,
    moved: summary.moved,
    deferred: summary.deferred,
    zohoFixes: summary.zohoFixes,
    skipped: summary.skipped,
    failed: summary.failed,
  };

  if (!summary.ok) {
    const error =
      summary.failed > 0
        ? `${summary.failed} customer(s) could not be matched to their last payment`
        : "Payment package match job failed";
    await integrationStateRepo.upsertIntegrationState(INTEGRATION, {
      lastSyncedAt: now,
      lastError: error,
    });
    await syncJobRepo.mergeSyncJobMetadata(syncJobDbId, {
      ...metadata,
      recordsProcessed: summary.scanned,
      recordsUpdated: summary.updated,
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
    recordsUpdated: summary.updated,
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
    updated: summary.updated,
    failed: summary.failed,
    scanned: summary.scanned,
    zohoFixes: summary.zohoFixes,
    deferred: summary.deferred,
    durationMs,
  });
  return result;
}

module.exports = {
  processPaymentPackageMatchJob,
};
