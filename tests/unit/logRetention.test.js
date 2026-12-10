/**
 * Log retention keeps the current Nairobi month and the previous month.
 */
const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  retentionCutoffUtc,
  formatUtcSql,
  monthKeyInTimeZone,
  serializeLogRow,
  shouldRunScheduledArchive,
  retainPreviousMonthsFromEnv,
} = require("../../api/services/logRetention");

describe("log retention cutoff", () => {
  it("keeps the current month and the previous month", () => {
    const cutoff = retentionCutoffUtc(new Date("2026-11-17T12:00:00+03:00"), 1);
    assert.equal(cutoff.toISOString(), "2026-09-30T21:00:00.000Z");
    assert.equal(formatUtcSql(cutoff), "2026-09-30 21:00:00");
  });

  it("still starts at the previous month on the first morning of a new month", () => {
    const cutoff = retentionCutoffUtc(new Date("2026-11-01T00:30:00+03:00"), 1);
    assert.equal(formatUtcSql(cutoff), "2026-09-30 21:00:00");
  });

  it("rolls the previous month into the prior year", () => {
    const cutoff = retentionCutoffUtc(new Date("2026-01-15T10:00:00+03:00"), 1);
    assert.equal(cutoff.toISOString(), "2025-11-30T21:00:00.000Z");
  });

  it("keeps two previous months when asked", () => {
    const cutoff = retentionCutoffUtc(new Date("2026-03-10T08:00:00+03:00"), 2);
    assert.equal(formatUtcSql(cutoff), "2025-12-31 21:00:00");
  });
});

describe("log archive month files", () => {
  it("names a UTC timestamp by the Nairobi month", () => {
    assert.equal(monthKeyInTimeZone("2026-09-30T21:00:00.000Z"), "2026-10");
    assert.equal(monthKeyInTimeZone("2026-09-30T20:59:59.000Z"), "2026-09");
    assert.equal(monthKeyInTimeZone("2026-08-01 10:15:00"), "2026-08");
  });

  it("serializes dates and bigints for the archive file", () => {
    const row = serializeLogRow({
      id: 15n,
      created_at: new Date("2026-08-02T06:07:36.000Z"),
      request_payload: { account: "ET-H302" },
    });
    assert.equal(row.id, "15");
    assert.equal(row.created_at, "2026-08-02T06:07:36.000Z");
    assert.deepEqual(row.request_payload, { account: "ET-H302" });
  });
});

describe("log archive schedule", () => {
  it("runs immediately when nothing has been archived yet", () => {
    assert.equal(
      shouldRunScheduledArchive(new Date("2026-11-17T15:00:00+03:00"), null),
      true
    );
  });

  it("waits until 02:00 Nairobi on a new day after a success", () => {
    const last = { date: "2026-11-16", status: "ok" };
    assert.equal(
      shouldRunScheduledArchive(new Date("2026-11-17T01:30:00+03:00"), last),
      false
    );
    assert.equal(
      shouldRunScheduledArchive(new Date("2026-11-17T02:05:00+03:00"), last),
      true
    );
  });

  it("does not repeat a successful run the same day", () => {
    const now = new Date("2026-11-17T18:00:00+03:00");
    assert.equal(shouldRunScheduledArchive(now, { date: "2026-11-17", status: "ok" }), false);
  });

  it("retries a failed run later the same day", () => {
    const now = new Date("2026-11-17T18:00:00+03:00");
    assert.equal(
      shouldRunScheduledArchive(now, { date: "2026-11-17", status: "failed" }),
      true
    );
  });

  it("defaults to one previous month", () => {
    assert.equal(retainPreviousMonthsFromEnv({}), 1);
    assert.equal(retainPreviousMonthsFromEnv({ LOG_ARCHIVE_RETAIN_MONTHS: "3" }), 3);
    assert.equal(retainPreviousMonthsFromEnv({ LOG_ARCHIVE_RETAIN_MONTHS: "0" }), 1);
  });
});
