const { getJobBoard, getJobRun, getIntegrationRuns } = require("../services/jobBoard");
const { ALL_INTEGRATIONS } = require("../queue/definitions");
const { saveOverdueTispJobSettings } = require("../services/jobSettingsStore");
const { refreshOverdueTispSchedule } = require("../queue/schedulers");

async function listJobBoard(_req, res, next) {
  try {
    const board = await getJobBoard();
    res.json(board);
  } catch (err) {
    next(err);
  }
}

async function readIntegrationRuns(req, res, next) {
  try {
    const integration = String(req.params.integration || "");
    if (!ALL_INTEGRATIONS.includes(integration)) {
      return res.status(404).json({ error: "Job not found" });
    }
    const runs = await getIntegrationRuns(integration);
    res.json({ runs });
  } catch (err) {
    next(err);
  }
}

async function readJobRun(req, res, next) {
  try {
    const run = await getJobRun(req.params.id);
    if (!run) return res.status(404).json({ error: "Job run not found" });
    res.json({ run });
  } catch (err) {
    next(err);
  }
}

async function updateJobSettings(req, res, next) {
  try {
    const body = req.body || {};
    const [hour, minute] = String(body.time || "").split(":");
    const settings = await saveOverdueTispJobSettings(
      {
        enabled: body.enabled,
        hour: body.hour != null ? body.hour : hour,
        minute: body.minute != null ? body.minute : minute,
        timezone: body.timezone,
        concurrency: body.concurrency,
      },
      req.user?.id || null
    );
    let applied = true;
    try {
      await refreshOverdueTispSchedule();
    } catch (err) {
      applied = false;
      console.warn("overdue TISP schedule refresh failed:", err.message);
    }
    res.json({ settings, applied });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listJobBoard,
  readIntegrationRuns,
  readJobRun,
  updateJobSettings,
};
