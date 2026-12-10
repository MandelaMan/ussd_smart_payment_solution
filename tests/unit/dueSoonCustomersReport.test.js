const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  getReportDefinition,
  isPartnerReport,
  reportBelongsToModule,
} = require("../../api/services/reportStore");
const { allowedCadences, resolveCadenceParams } = require("../../api/services/reportScheduleStore");

const NOW = new Date("2026-11-24T07:00:00.000Z");

describe("coming due customers report", () => {
  it("is a billing/customer report for unpaid invoices due in the next 1–7 days", () => {
    const def = getReportDefinition("due-soon-customers");
    assert.ok(def);
    assert.equal(def.title, "Coming Due (1–7 days)");
    assert.equal(def.family, "Billing");
    assert.equal(def.dateFilter, true);
    assert.equal(def.defaultDateSpan, "dueSoon");
    assert.equal(def.datePresets, "dueSoon");
    assert.equal(def.b2bChoice, true);
    assert.equal(reportBelongsToModule(def, "billing"), true);
    assert.equal(reportBelongsToModule(def, "customers"), true);
    assert.equal(isPartnerReport("due-soon-customers", "investor"), false);
    assert.deepEqual(allowedCadences(def), ["daily", "weekly", "monthly"]);
  });

  it("schedules a forward window, not the past week", () => {
    const def = getReportDefinition("due-soon-customers");
    const weekly = resolveCadenceParams(def, "weekly", NOW);
    assert.equal(weekly.from, "2026-11-25");
    assert.equal(weekly.to, "2026-12-01");

    const daily = resolveCadenceParams(def, "daily", NOW);
    assert.equal(daily.from, "2026-11-25");
    assert.equal(daily.to, "2026-11-25");
  });

  it("does not match the other due-date reports", () => {
    const overdue = getReportDefinition("overdue-customers");
    const upcoming = getReportDefinition("upcoming-invoices");
    const atRisk = getReportDefinition("at-risk-revenue");
    assert.equal(overdue.id, "overdue-customers");
    assert.equal(overdue.description.includes("1–7 days"), false);
    assert.equal(upcoming.forecastWindow, true);
    assert.match(upcoming.description, /scheduled/i);
    assert.match(atRisk.description, /overdue/i);
  });
});
