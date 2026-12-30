require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });

const { loadEnv } = require("../api/config/env");
const { connectRedis, pingRedis } = require("../api/config/redis");
const { startAllWorkers, closeAllWorkers } = require("../api/workers/registry");
const { registerRepeatableJobs, triggerInitialSync } = require("../api/queue/schedulers");
const { closeQueues } = require("../api/queue/manager");
const { syncLog } = require("../api/lib/structuredLogger");
const { ALL_INTEGRATIONS } = require("../api/queue/definitions");

async function main() {
  const env = loadEnv();
  syncLog.info("worker_process_starting", { pid: process.pid });

  try {
    await connectRedis();
    const ok = await pingRedis();
    if (!ok) {
      throw new Error("Redis is not reachable");
    }
  } catch (err) {
    syncLog.error("worker_redis_connection_failed", {
      error: err?.message || String(err),
      code: err?.code,
      host: env.REDIS_HOST,
      port: env.REDIS_PORT,
      hint: "Is Redis running? Try: yarn docker:up  (or docker compose up -d redis)",
    });
    process.exit(1);
  }

  startAllWorkers();
  require("../api/services/reportScheduleStore").startReportScheduleRunner();
  await registerRepeatableJobs();
  await triggerInitialSync();
  const {
    startDailyJobWatch,
    stopDailyJobWatch,
    enqueueOverdueTispRemediationIfNeeded,
  } = require("../api/services/dailyJobGuard");
  startDailyJobWatch();
  const {
    startPaidRestoreWatch,
    stopPaidRestoreWatch,
  } = require("../api/services/paidRestoreWatch");
  startPaidRestoreWatch();
  try {
    const remediation = await enqueueOverdueTispRemediationIfNeeded();
    syncLog.info("overdue_tisp_deploy_remediation", remediation);
  } catch (err) {
    syncLog.warn("overdue_tisp_deploy_remediation_failed", {
      error: err?.message || String(err),
    });
  }
  const { startLogArchiveScheduler, stopLogArchiveScheduler } = require("../api/services/logArchive");
  startLogArchiveScheduler();

  syncLog.info("worker_process_ready", {
    concurrency: env.WORKER_CONCURRENCY,
    integrations: ALL_INTEGRATIONS.length,
  });

  const shutdown = async (signal) => {
    syncLog.info("worker_shutdown", { signal });
    stopDailyJobWatch();
    stopPaidRestoreWatch();
    stopLogArchiveScheduler();
    await closeAllWorkers();
    await closeQueues();
    process.exit(0);
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("Worker process failed to start:", err);
  process.exit(1);
});
