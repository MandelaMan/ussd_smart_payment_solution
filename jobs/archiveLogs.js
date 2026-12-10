#!/usr/bin/env node
/**
 * Archive operational logs older than the previous calendar month.
 * Keeps the current month and the previous month in MySQL.
 *
 *   node jobs/archiveLogs.js
 *   yarn logs:archive
 */
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });

const { getPool } = require("../api/config/db");
const { archiveExpiredLogs } = require("../api/services/logArchive");

archiveExpiredLogs({ force: true })
  .then((result) => {
    console.log(JSON.stringify(result, null, 2));
    if (result?.skipped) process.exitCode = 0;
  })
  .catch((err) => {
    console.error("[log-archive]", err?.stack || err);
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      await getPool().end();
    } catch {
      /* pool may not have opened */
    }
  });
