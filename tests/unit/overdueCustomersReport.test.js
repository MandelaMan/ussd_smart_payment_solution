const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  getReportDefinition,
  isPartnerReport,
  describeDueDateCheck,
  reportBelongsToModule,
} = require("../../api/services/reportStore");
const { subscriptionStatusForDisplay } = require("../../api/utils/subscriptionStatus");
const { allowedCadences, resolveCadenceParams } = require("../../api/services/reportScheduleStore");

const NOW = new Date("2026-11-03T07:00:00.000Z");
const TODAY = "2026-11-27";

describe("overdue customers report", () => {
  it("is a billing and customer report with a date range or month", () => {
    const def = getReportDefinition("overdue-customers");
    assert.ok(def);
    assert.equal(def.title, "Overdue Customers");
    assert.equal(def.family, "Billing");
    assert.equal(def.periodChoice, true);
    assert.equal(def.dateFilter, false);
    assert.equal(def.available, undefined);
    assert.equal(reportBelongsToModule(def, "billing"), true);
    assert.equal(reportBelongsToModule(def, "customers"), true);
    assert.equal(isPartnerReport("overdue-customers", "investor"), false);
    assert.equal(isPartnerReport("overdue-customers", "dstv"), false);
    assert.equal(isPartnerReport("overdue-customers", "internet"), false);
    assert.deepEqual(allowedCadences(def), ["daily", "weekly", "monthly"]);
  });

  it("schedules the previous date span", () => {
    const monthly = resolveCadenceParams(getReportDefinition("overdue-customers"), "monthly", NOW);
    assert.equal(monthly.from, "2026-10-01");
    assert.equal(monthly.to, "2026-10-31");
  });

  it("compares the invoice due date with the service due date", () => {
    assert.equal(describeDueDateCheck("2026-10-01", "2026-10-01", "2026-11-16"), "Matches invoice");
    assert.equal(
      describeDueDateCheck("2026-10-01", "2026-12-01", "2026-11-16"),
      "Service still on"
    );
    assert.equal(describeDueDateCheck("2026-10-01", null, "2026-11-16"), "No service due date");
    assert.equal(describeDueDateCheck(null, "2026-10-01", "2026-11-16"), "No invoice due date");
    assert.equal(
      describeDueDateCheck("2026-10-15", "2026-10-01", "2026-11-16"),
      "Service due is earlier"
    );
    assert.equal(
      describeDueDateCheck("2026-10-01", "2026-10-20", "2026-11-16"),
      "Service due is later"
    );
    assert.equal(
      describeDueDateCheck("2026-10-01", "2026-11-16", "2026-11-16"),
      "Service due is later"
    );
  });

  it("shows service status from TISP due date, not a stale Active local status", () => {
    assert.equal(
      subscriptionStatusForDisplay("Active", "2026-11-16", { today: TODAY }),
      "Suspended"
    );
    assert.equal(
      subscriptionStatusForDisplay("Active", "2026-12-05", { today: TODAY }),
      "Active"
    );
    assert.equal(
      subscriptionStatusForDisplay("Paused", "2026-11-16", { today: TODAY }),
      "Paused"
    );
    assert.equal(
      subscriptionStatusForDisplay("Suspended", "2026-12-05", { today: TODAY }),
      "Suspended"
    );
  });
});
