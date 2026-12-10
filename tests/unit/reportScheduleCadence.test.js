const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  allowedCadences,
  resolveCadenceParams,
  nextRunDate,
} = require("../../api/services/reportScheduleStore");

const NOW = new Date("2026-11-03T07:00:00.000Z");

describe("report schedule cadence", () => {
  it("offers frequencies that match the report filters", () => {
    assert.deepEqual(allowedCadences({ dateFilter: true }), ["daily", "weekly", "monthly"]);
    assert.deepEqual(allowedCadences({ periodChoice: true }), ["daily", "weekly", "monthly"]);
    assert.deepEqual(allowedCadences({ monthFilter: true }), ["monthly"]);
    assert.deepEqual(allowedCadences({ yearFilter: true }), ["yearly"]);
    assert.deepEqual(allowedCadences({ monthRangeFilter: true, yearFilter: true }), [
      "quarterly",
      "yearly",
    ]);
    assert.deepEqual(allowedCadences({}), ["weekly", "monthly"]);
  });

  it("covers the previous Nairobi period when a send fires", () => {
    const daily = resolveCadenceParams({ dateFilter: true }, "daily", NOW);
    assert.equal(daily.from, "2026-11-02");
    assert.equal(daily.to, "2026-11-02");

    const weekly = resolveCadenceParams({ dateFilter: true }, "weekly", NOW);
    assert.equal(weekly.to, "2026-11-02");
    assert.equal(weekly.from, "2026-10-27");

    const monthly = resolveCadenceParams({ dateFilter: true }, "monthly", NOW);
    assert.equal(monthly.from, "2026-10-01");
    assert.equal(monthly.to, "2026-10-31");

    const month = resolveCadenceParams({ monthFilter: true }, "monthly", NOW);
    assert.equal(month.month, "2026-10");

    const quarter = resolveCadenceParams({ monthRangeFilter: true }, "quarterly", NOW);
    assert.equal(quarter.year, "2026");
    assert.equal(quarter.monthFrom, "7");
    assert.equal(quarter.monthTo, "9");

    const year = resolveCadenceParams({ yearFilter: true }, "yearly", NOW);
    assert.equal(year.year, "2025");
  });

  it("looks ahead for forecast reports instead of the previous period", () => {
    assert.deepEqual(allowedCadences({ forecastWindow: true }), ["daily", "weekly", "monthly"]);

    const daily = resolveCadenceParams({ forecastWindow: true }, "daily", NOW);
    assert.equal(daily.from, "2026-11-03");
    assert.equal(daily.to, "2026-11-03");

    const weekly = resolveCadenceParams({ forecastWindow: true }, "weekly", NOW);
    assert.equal(weekly.from, "2026-11-03");
    assert.equal(weekly.to, "2026-11-10");

    const monthly = resolveCadenceParams({ forecastWindow: true }, "monthly", NOW);
    assert.equal(monthly.from, "2026-11-03");
    assert.equal(monthly.to, "2026-12-03");
  });

  it("schedules the next 07:00 Nairobi slot", () => {
    assert.equal(nextRunDate("daily", NOW).toISOString(), "2026-11-04T04:00:00.000Z");
    assert.equal(nextRunDate("weekly", NOW).toISOString(), "2026-11-09T04:00:00.000Z");
    assert.equal(nextRunDate("monthly", NOW).toISOString(), "2026-12-01T04:00:00.000Z");
  });
});
