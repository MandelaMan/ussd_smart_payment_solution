const { loadEnv } = require("../config/env");
const { INTEGRATIONS } = require("./definitions");
const { enqueueSync, getQueue, markQueuesInitialized, clearAllRepeatableJobs } = require("./manager");
const { syncLog } = require("../lib/structuredLogger");
const { getZohoSyncPolicy, isScheduledZohoModule } = require("../lib/zohoSyncPolicy");

const env = loadEnv();
const policy = getZohoSyncPolicy();

const ZOHO_SYNC_INTERVAL_MS = policy.syncIntervalMs;

const ALL_SCHEDULES = [
  {
    integration: INTEGRATIONS.CUSTOMER,
    jobId: "repeat-customers",
    intervalMs: env.CUSTOMER_SYNC_INTERVAL_MS,
    // Full TISP ClientStatus scan — no Zoho; TISP has no incremental cursor.
    payload: { triggeredBy: "scheduled", incremental: false },
    enabled: true,
  },
  {
    integration: INTEGRATIONS.ZOHO_CONTACTS,
    jobId: "repeat-zoho-contacts",
    intervalMs: ZOHO_SYNC_INTERVAL_MS,
    payload: { triggeredBy: "scheduled", incremental: true },
    enabled: policy.backgroundSyncEnabled && isScheduledZohoModule(INTEGRATIONS.ZOHO_CONTACTS),
  },
  {
    integration: INTEGRATIONS.INVOICE,
    jobId: "repeat-invoices",
    intervalMs: ZOHO_SYNC_INTERVAL_MS,
    payload: { triggeredBy: "scheduled", incremental: true },
    enabled: policy.backgroundSyncEnabled && isScheduledZohoModule(INTEGRATIONS.INVOICE),
  },
  {
    integration: INTEGRATIONS.ZOHO_RECURRING,
    jobId: "repeat-zoho-recurring",
    intervalMs: ZOHO_SYNC_INTERVAL_MS,
    payload: { triggeredBy: "scheduled", incremental: true },
    enabled: policy.backgroundSyncEnabled && isScheduledZohoModule(INTEGRATIONS.ZOHO_RECURRING),
  },
  {
    integration: INTEGRATIONS.ZOHO_PAYMENTS,
    jobId: "repeat-zoho-payments",
    intervalMs: ZOHO_SYNC_INTERVAL_MS,
    payload: { triggeredBy: "scheduled", incremental: true },
    enabled: policy.backgroundSyncEnabled && isScheduledZohoModule(INTEGRATIONS.ZOHO_PAYMENTS),
  },
  {
    integration: INTEGRATIONS.PAYMENT,
    jobId: "repeat-payments",
    intervalMs: env.PAYMENT_SYNC_INTERVAL_MS,
    payload: { triggeredBy: "scheduled", incremental: true },
    enabled: true,
  },
  {
    integration: INTEGRATIONS.ZOHO_ESTIMATES,
    jobId: "repeat-zoho-estimates",
    intervalMs: ZOHO_SYNC_INTERVAL_MS,
    payload: { triggeredBy: "scheduled", incremental: true },
    enabled: policy.backgroundSyncEnabled && isScheduledZohoModule(INTEGRATIONS.ZOHO_ESTIMATES),
  },
  {
    integration: INTEGRATIONS.ZOHO_CREDIT_NOTES,
    jobId: "repeat-zoho-credit-notes",
    intervalMs: ZOHO_SYNC_INTERVAL_MS,
    payload: { triggeredBy: "scheduled", incremental: true },
    enabled: policy.backgroundSyncEnabled && isScheduledZohoModule(INTEGRATIONS.ZOHO_CREDIT_NOTES),
  },
  {
    integration: INTEGRATIONS.RECONCILIATION,
    jobId: "repeat-reconciliation-quick",
    intervalMs: env.RECONCILIATION_SYNC_INTERVAL_MS,
    payload: { triggeredBy: "scheduled", fullZoho: false, browseOnly: true },
    enabled: true,
  },
  {
    integration: INTEGRATIONS.RECONCILIATION,
    jobId: "repeat-reconciliation-full",
    intervalMs: env.RECONCILIATION_FULL_ZOHO_INTERVAL_MS,
    payload: { triggeredBy: "scheduled", fullZoho: true, browseOnly: false },
    enabled: policy.fullReconciliationScheduled && policy.backgroundSyncEnabled,
  },
  {
    integration: INTEGRATIONS.PRODUCTS,
    jobId: "repeat-products",
    intervalMs: env.PRODUCTS_SYNC_INTERVAL_MS,
    payload: { triggeredBy: "scheduled" },
    enabled: true,
  },
  {
    integration: INTEGRATIONS.OVERDUE_TISP,
    jobId: "repeat-overdue-tisp",
    intervalMs: 24 * 60 * 60 * 1000,
    pattern: "15 6 * * *",
    tz: "Africa/Nairobi",
    payload: { triggeredBy: "scheduled" },
    enabled: true,
  },
  {
    integration: INTEGRATIONS.PAID_TISP_RESTORE,
    jobId: "repeat-paid-tisp-restore",
    intervalMs: env.PAID_TISP_RESTORE_INTERVAL_MS,
    payload: { triggeredBy: "scheduled" },
    enabled: true,
  },
  {
    integration: INTEGRATIONS.AUTO_RESUME_PAUSE,
    jobId: "repeat-auto-resume-pause",
    intervalMs: 60 * 60 * 1000,
    payload: { triggeredBy: "scheduled" },
    enabled: true,
  },
  {
    integration: INTEGRATIONS.PAYMENT_PACKAGE_MATCH,
    jobId: "repeat-payment-package-match",
    intervalMs: env.PAYMENT_PACKAGE_MATCH_INTERVAL_MS,
    payload: { triggeredBy: "scheduled" },
    enabled: true,
  },
];

const SCHEDULES = ALL_SCHEDULES.filter((s) => s.enabled);

let appliedOverdueSignature = null;

async function resolveSchedules() {
  let overdue = null;
  try {
    overdue = await require("../services/jobSettingsStore").getOverdueTispJobSettings();
  } catch (err) {
    syncLog.warn("overdue_tisp_settings_unavailable", { error: err?.message || String(err) });
  }
  return ALL_SCHEDULES.map((schedule) => {
    if (schedule.integration !== INTEGRATIONS.OVERDUE_TISP || !overdue) return schedule;
    return {
      ...schedule,
      pattern: overdue.cron,
      tz: overdue.timezone,
      enabled: overdue.enabled,
    };
  }).filter((schedule) => schedule.enabled);
}

async function registerRepeatableJobs() {
  if (!env.SYNC_ENABLED || !env.SYNC_SCHEDULER_ENABLED) {
    syncLog.info("sync_scheduler_disabled");
    return;
  }

  const activeSchedules = await resolveSchedules();
  const overdue = activeSchedules.find((schedule) => schedule.integration === INTEGRATIONS.OVERDUE_TISP);
  appliedOverdueSignature = overdue
    ? `${overdue.enabled}|${overdue.pattern}|${overdue.tz}`
    : "disabled";

  syncLog.info("sync_scheduler_policy", {
    mode: policy.mode,
    zohoModules: [...policy.scheduledModules],
    zohoIntervalMs: ZOHO_SYNC_INTERVAL_MS,
    fullReconciliationScheduled: policy.fullReconciliationScheduled,
  });

  // Remove stale repeatable jobs (e.g. recurring/payments left from before minimal mode).
  await clearAllRepeatableJobs();

  for (const schedule of activeSchedules) {
    const queue = getQueue(schedule.integration);
    const jobId = schedule.jobId || `repeat-${schedule.integration}`;

    await queue.add(
      `scheduled-${schedule.integration}`,
      {
        ...schedule.payload,
        integration: schedule.integration,
      },
      {
        jobId,
        repeat: schedule.pattern
          ? { pattern: schedule.pattern, tz: schedule.tz || "Africa/Nairobi" }
          : { every: schedule.intervalMs },
        removeOnComplete: true,
        removeOnFail: false,
        ...(schedule.integration === INTEGRATIONS.OVERDUE_TISP ||
        schedule.integration === INTEGRATIONS.PAID_TISP_RESTORE ||
        schedule.integration === INTEGRATIONS.PAYMENT_PACKAGE_MATCH
          ? { attempts: 1 }
          : {}),
      }
    );

    syncLog.info("sync_schedule_registered", {
      integration: schedule.integration,
      jobId,
      intervalMs: schedule.intervalMs,
      pattern: schedule.pattern || null,
      tz: schedule.tz || null,
      fullZoho: schedule.payload.fullZoho,
    });
  }

  markQueuesInitialized();
}

async function refreshOverdueTispSchedule() {
  const settings = await require("../services/jobSettingsStore").getOverdueTispJobSettings();
  const signature = settings.enabled
    ? `true|${settings.cron}|${settings.timezone}`
    : "disabled";
  if (signature === appliedOverdueSignature) return settings;
  if (!env.SYNC_ENABLED || !env.SYNC_SCHEDULER_ENABLED) {
    appliedOverdueSignature = signature;
    return settings;
  }

  const queue = getQueue(INTEGRATIONS.OVERDUE_TISP);
  const repeatable = await queue.getRepeatableJobs();
  for (const job of repeatable) {
    await queue.removeRepeatableByKey(job.key);
  }
  if (settings.enabled) {
    await queue.add(
      `scheduled-${INTEGRATIONS.OVERDUE_TISP}`,
      { triggeredBy: "scheduled", integration: INTEGRATIONS.OVERDUE_TISP },
      {
        jobId: "repeat-overdue-tisp",
        repeat: { pattern: settings.cron, tz: settings.timezone },
        removeOnComplete: true,
        removeOnFail: false,
        attempts: 1,
      }
    );
  }
  appliedOverdueSignature = signature;
  syncLog.info("overdue_tisp_schedule_updated", {
    enabled: settings.enabled,
    pattern: settings.cron,
    tz: settings.timezone,
  });
  return settings;
}

async function triggerInitialSync() {
  if (!env.SYNC_ENABLED) return;

  // Boot: local-only jobs — never enqueue Zoho API work on startup.
  const quickJobs = [
    { integration: INTEGRATIONS.PAYMENT, payload: { triggeredBy: "boot", incremental: true } },
    {
      integration: INTEGRATIONS.RECONCILIATION,
      payload: { triggeredBy: "boot", fullZoho: false, browseOnly: true },
    },
    {
      integration: INTEGRATIONS.PAID_TISP_RESTORE,
      payload: { triggeredBy: "boot" },
    },
  ];

  for (const job of quickJobs) {
    try {
      await enqueueSync(job.integration, job.payload, {
        dedupeKey: `${job.integration}-boot`,
      });
    } catch (err) {
      syncLog.warn("initial_sync_enqueue_failed", {
        integration: job.integration,
        error: err.message,
      });
    }
  }
}

module.exports = {
  registerRepeatableJobs,
  refreshOverdueTispSchedule,
  triggerInitialSync,
  SCHEDULES,
  ALL_SCHEDULES,
};
