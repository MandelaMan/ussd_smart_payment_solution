const { loadEnv } = require("../config/env");
const { buildRedisOptions } = require("../config/redis");
const { INTEGRATIONS } = require("./definitions");

function getBullConnection() {
  const opts = buildRedisOptions();
  return {
    host: opts.host,
    port: opts.port,
    ...(opts.password ? { password: opts.password } : {}),
    db: opts.db,
    maxRetriesPerRequest: null,
  };
}

function defaultJobOptions(integration) {
  const env = loadEnv();
  // A failed overdue check used to replay the whole job, and each replay
  // sent the same IT notice again. One attempt; the daily catch-up may
  // try the unfinished customers once later the same day.
  // Paid restore runs every few minutes, so a failed customer is picked
  // up on the next pass instead of replaying the whole sweep.
  const attempts =
    integration === INTEGRATIONS.OVERDUE_TISP ||
    integration === INTEGRATIONS.PAID_TISP_RESTORE ||
    integration === INTEGRATIONS.PAYMENT_PACKAGE_MATCH
      ? 1
      : env.MAX_RETRIES + 1;
  return {
    attempts,
    backoff: {
      type: "exponential",
      delay: env.RETRY_BASE_DELAY_MS,
    },
    removeOnComplete: { age: 86400, count: 500 },
    removeOnFail: false,
    jobId: undefined,
  };
}

function workerOptions(concurrency) {
  const env = loadEnv();
  return {
    connection: getBullConnection(),
    concurrency: concurrency || env.WORKER_CONCURRENCY,
  };
}

module.exports = {
  getBullConnection,
  defaultJobOptions,
  workerOptions,
};
