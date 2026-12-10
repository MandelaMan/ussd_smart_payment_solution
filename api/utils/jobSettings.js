/**
 * Overdue-invoice TISP job options. Stored in Settings, not in .env.
 */

const DEFAULT_OVERDUE_TISP_JOB = {
  enabled: true,
  hour: 6,
  minute: 15,
  timezone: "Africa/Nairobi",
  concurrency: 2,
};

function asBool(value, fallback) {
  if (value == null || value === "") return fallback;
  if (value === true || value === 1 || value === "1" || value === "true") return true;
  if (value === false || value === 0 || value === "0" || value === "false") return false;
  return fallback;
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const rounded = Math.round(n);
  if (rounded < min || rounded > max) return fallback;
  return rounded;
}

function validTimeZone(value) {
  const zone = String(value || "").trim();
  if (!zone) return DEFAULT_OVERDUE_TISP_JOB.timezone;
  try {
    Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return DEFAULT_OVERDUE_TISP_JOB.timezone;
  }
}

function normalizeOverdueTispJobSettings(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const hour = clampInt(source.hour, 0, 23, DEFAULT_OVERDUE_TISP_JOB.hour);
  const minute = clampInt(source.minute, 0, 59, DEFAULT_OVERDUE_TISP_JOB.minute);
  const timezone = validTimeZone(source.timezone);
  const hourText = String(hour).padStart(2, "0");
  const minuteText = String(minute).padStart(2, "0");
  return {
    enabled: asBool(source.enabled, DEFAULT_OVERDUE_TISP_JOB.enabled),
    hour,
    minute,
    timezone,
    concurrency: clampInt(
      source.concurrency,
      1,
      10,
      DEFAULT_OVERDUE_TISP_JOB.concurrency
    ),
    cron: `${minute} ${hour} * * *`,
    timeLabel: `${hourText}:${minuteText}`,
  };
}

module.exports = {
  DEFAULT_OVERDUE_TISP_JOB,
  normalizeOverdueTispJobSettings,
};
