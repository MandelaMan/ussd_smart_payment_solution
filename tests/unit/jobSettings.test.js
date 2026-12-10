const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { normalizeOverdueTispJobSettings } = require("../../api/utils/jobSettings");

describe("overdue TISP job settings", () => {
  it("defaults to 06:15 in Nairobi with two customers at a time", () => {
    const settings = normalizeOverdueTispJobSettings(null);
    assert.equal(settings.enabled, true);
    assert.equal(settings.timeLabel, "06:15");
    assert.equal(settings.timezone, "Africa/Nairobi");
    assert.equal(settings.concurrency, 2);
    assert.equal(settings.cron, "15 6 * * *");
  });

  it("keeps a saved time and rejects a bad timezone", () => {
    const settings = normalizeOverdueTispJobSettings({
      enabled: false,
      hour: 21,
      minute: 5,
      timezone: "Not/AZone",
      concurrency: 4,
    });
    assert.equal(settings.enabled, false);
    assert.equal(settings.timeLabel, "21:05");
    assert.equal(settings.timezone, "Africa/Nairobi");
    assert.equal(settings.concurrency, 4);
    assert.equal(settings.cron, "5 21 * * *");
  });
});
