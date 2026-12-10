const { getSetting, setSetting } = require("./appSettingsStore");
const { normalizeOverdueTispJobSettings } = require("../utils/jobSettings");

const SETTING_KEY = "jobs.overdueTisp";

async function getOverdueTispJobSettings() {
  const saved = await getSetting(SETTING_KEY);
  return normalizeOverdueTispJobSettings(saved);
}

async function saveOverdueTispJobSettings(patch = {}, updatedBy = null) {
  const current = await getOverdueTispJobSettings();
  const next = normalizeOverdueTispJobSettings({
    enabled: patch.enabled != null ? patch.enabled : current.enabled,
    hour: patch.hour != null ? patch.hour : current.hour,
    minute: patch.minute != null ? patch.minute : current.minute,
    timezone: patch.timezone != null ? patch.timezone : current.timezone,
    concurrency: patch.concurrency != null ? patch.concurrency : current.concurrency,
  });
  await setSetting(
    SETTING_KEY,
    {
      enabled: next.enabled,
      hour: next.hour,
      minute: next.minute,
      timezone: next.timezone,
      concurrency: next.concurrency,
    },
    updatedBy
  );
  return next;
}

module.exports = {
  SETTING_KEY,
  getOverdueTispJobSettings,
  saveOverdueTispJobSettings,
};
