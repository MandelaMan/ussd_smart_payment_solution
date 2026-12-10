/**
 * How long operational logs stay in MySQL.
 * The live tables keep the current calendar month and the previous
 * `retainPreviousMonths` months (default 1). Older rows are archived.
 * Month boundaries follow Africa/Nairobi (UTC+3, no daylight saving).
 */

const DEFAULT_TIME_ZONE = "Africa/Nairobi";
const ARCHIVE_FROM_HOUR = 2;

function zonedParts(date, timeZone = DEFAULT_TIME_ZONE) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value])
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

function calendarYmd(date, timeZone = DEFAULT_TIME_ZONE) {
  const parts = zonedParts(date, timeZone);
  const month = String(parts.month).padStart(2, "0");
  const day = String(parts.day).padStart(2, "0");
  return `${parts.year}-${month}-${day}`;
}

/** Minutes to add to UTC to get the wall clock in `timeZone`. */
function timeZoneOffsetMinutes(date, timeZone) {
  const parts = zonedParts(date, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second
  );
  return Math.round((asUtc - date.getTime()) / 60000);
}

/** Midnight at the start of a calendar day in `timeZone`, as a UTC Date. */
function zonedMidnightAsUtc(year, month, day, timeZone = DEFAULT_TIME_ZONE) {
  const wallAsUtc = Date.UTC(year, month - 1, day, 0, 0, 0);
  let offset = timeZoneOffsetMinutes(new Date(wallAsUtc), timeZone);
  let utc = new Date(wallAsUtc - offset * 60 * 1000);
  const corrected = timeZoneOffsetMinutes(utc, timeZone);
  if (corrected !== offset) {
    offset = corrected;
    utc = new Date(wallAsUtc - offset * 60 * 1000);
  }
  return utc;
}

/**
 * First instant that must stay in MySQL.
 * retainPreviousMonths = 1 on 17 Nov keeps 1 Oct onward (October + November).
 */
function retentionCutoffUtc(
  now = new Date(),
  retainPreviousMonths = 1,
  timeZone = DEFAULT_TIME_ZONE
) {
  const monthsBack = Math.max(1, Math.floor(Number(retainPreviousMonths) || 1));
  const parts = zonedParts(now, timeZone);
  let year = parts.year;
  let month = parts.month - monthsBack;
  while (month <= 0) {
    month += 12;
    year -= 1;
  }
  return zonedMidnightAsUtc(year, month, 1, timeZone);
}

function formatUtcSql(date) {
  const d = date instanceof Date ? date : new Date(date);
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  );
}

/** Treat naive MySQL datetimes as UTC, matching the pool timezone "Z". */
function toUtcDate(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (value == null || value === "") return null;
  const text = String(value).trim();
  const naive = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(text);
  if (naive) {
    const parsed = new Date(`${naive[1]}T${naive[2]}Z`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function monthKeyInTimeZone(value, timeZone = DEFAULT_TIME_ZONE) {
  const date = toUtcDate(value);
  if (!date) return null;
  const parts = zonedParts(date, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}`;
}

function serializeLogRow(row) {
  const out = {};
  for (const [key, value] of Object.entries(row || {})) {
    if (typeof value === "bigint") out[key] = value.toString();
    else if (value instanceof Date) out[key] = value.toISOString();
    else if (typeof Buffer !== "undefined" && Buffer.isBuffer(value)) {
      out[key] = value.toString("utf8");
    } else out[key] = value;
  }
  return out;
}

/**
 * Scheduled runs clear a backlog immediately, then once a day after 02:00.
 * A successful run today does not repeat. A failed run today may try again.
 */
function shouldRunScheduledArchive(now, last, timeZone = DEFAULT_TIME_ZONE) {
  const today = calendarYmd(now, timeZone);
  if (last && last.date === today && last.status === "ok") return false;
  if (!last || !last.date) return true;
  if (last.date === today) return true;
  return zonedParts(now, timeZone).hour >= ARCHIVE_FROM_HOUR;
}

function retainPreviousMonthsFromEnv(env = process.env) {
  const raw = env.LOG_ARCHIVE_RETAIN_MONTHS;
  if (raw == null || raw === "") return 1;
  const n = Number(raw);
  if (!Number.isFinite(n)) return 1;
  return Math.min(24, Math.max(1, Math.floor(n)));
}

module.exports = {
  DEFAULT_TIME_ZONE,
  ARCHIVE_FROM_HOUR,
  calendarYmd,
  retentionCutoffUtc,
  formatUtcSql,
  toUtcDate,
  monthKeyInTimeZone,
  serializeLogRow,
  shouldRunScheduledArchive,
  retainPreviousMonthsFromEnv,
};
