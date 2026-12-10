/**
 * Once-a-day decisions for a job queue. A Nairobi calendar day gets one real
 * run. A later start the same day is a check, not a second run.
 */

const QUEUED_FRESH_MS = 2 * 60 * 60 * 1000;
const RUNNING_FRESH_MS = 6 * 60 * 60 * 1000;

function nairobiYmd(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function stampMs(row) {
  const raw = row?.startedAt || row?.started_at || row?.createdAt || row?.created_at;
  const ms = new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * True when this row still counts as today's run, so another start must wait.
 * A queued or running row that has been stuck for hours does not block a
 * catch-up after a restart.
 */
function dailyRunStillOpen(row, nowMs = Date.now()) {
  if (!row || row.skipped === true) return false;
  const status = String(row.status || "");
  // A failed run did not finish the work, so a later check the same day may try again.
  if (status === "failed") return false;
  if (status === "completed" || status === "retrying") return true;
  const at = stampMs(row);
  if (at == null) return true;
  if (status === "queued") return nowMs - at < QUEUED_FRESH_MS;
  if (status === "running") return nowMs - at < RUNNING_FRESH_MS;
  return true;
}

function runsOnDate(runs, runDate) {
  return (runs || []).filter((row) => row && row.runDate === runDate);
}

function shouldEnqueueDailyRun(runs, runDate, nowMs = Date.now()) {
  const todays = runsOnDate(runs, runDate);
  const open = todays.some((row) => dailyRunStillOpen(row, nowMs));
  if (open) return { enqueue: false, reason: "already_ran" };
  // One automatic retry after a failure. A second failure waits until the next day.
  const failedCount = todays.filter((row) => String(row.status) === "failed").length;
  if (failedCount >= 2) return { enqueue: false, reason: "already_ran" };
  return { enqueue: true, reason: failedCount ? "retry_after_failure" : "not_run_today" };
}

function shouldProceedDailyRun(runs, runDate, currentId, nowMs = Date.now()) {
  const other = runsOnDate(runs, runDate).find(
    (row) => Number(row.id) !== Number(currentId) && dailyRunStillOpen(row, nowMs)
  );
  if (other) return { proceed: false, reason: "already_ran", otherId: other.id };
  return { proceed: true, reason: "ok" };
}

const NOTICE_KINDS = new Set(["disconnected", "failed", "b2b", "extended"]);

/** Stable identity of the IT notice body. Same rows mean the same email. */
function overdueNoticeFingerprint(outcomes) {
  return (outcomes || [])
    .filter((row) => row && NOTICE_KINDS.has(row.kind))
    .map((row) =>
      [
        row.kind,
        row.customerNumber || "",
        row.invoiceNumber || "",
        row.invoiceDueDate || "",
        row.detail || "",
      ].join("|")
    )
    .sort()
    .join("\n");
}

/**
 * True when this calendar day already produced this exact notice.
 * A later run with a different result may still send.
 */
function dailyNoticeAlreadySent(saved, runDate, fingerprint) {
  if (!saved || typeof saved !== "object") return false;
  if (String(saved.date || "") !== String(runDate || "")) return false;
  if (!fingerprint) return true;
  return String(saved.fingerprint || "") === String(fingerprint);
}

function formatScheduleLabel(schedule) {
  if (!schedule) return "Manual only";
  if (schedule.pattern) {
    const parts = String(schedule.pattern).trim().split(/\s+/);
    const minute = parts[0] || "0";
    const hour = parts[1] || "0";
    const hh = String(hour).padStart(2, "0");
    const mm = String(minute).padStart(2, "0");
    const tz = schedule.tz || "Africa/Nairobi";
    return `Once a day at ${hh}:${mm} (${tz}). If that time was missed, it runs once later the same day.`;
  }
  const ms = Number(schedule.intervalMs) || 0;
  if (!ms) return "Scheduled";
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `Every ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `Every ${hours} hr`;
  return `Every ${Math.round(hours / 24)} days`;
}

module.exports = {
  nairobiYmd,
  dailyRunStillOpen,
  shouldEnqueueDailyRun,
  shouldProceedDailyRun,
  overdueNoticeFingerprint,
  dailyNoticeAlreadySent,
  formatScheduleLabel,
};
