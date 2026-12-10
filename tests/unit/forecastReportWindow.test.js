const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  listReportDefinitions,
  getReportDefinition,
  resolveForecastWindow,
  includeB2bFromParam,
  stripExcludedB2b,
  sumReportMoney,
} = require("../../api/services/reportStore");
const { isB2bForecastItem } = require("../../api/services/billingForecastStore");
const { columnSums, logoBox, resolveReportLogoPath } = require("../../api/utils/reportExport");

const RETIRED = ["renewals-due", "invoice-generation-forecast", "subscription-renewal-forecast"];

describe("forecasting reports", () => {
  it("drops the duplicate schedule cards and keeps a date window on the projections", () => {
    const forecasting = listReportDefinitions().filter((r) => r.family === "Forecasting");
    const ids = forecasting.map((r) => r.id);

    for (const id of RETIRED) {
      assert.equal(ids.includes(id), false, `${id} should be hidden`);
      const retired = getReportDefinition(id);
      assert.equal(retired.hidden, true);
      assert.equal(retired.forecastWindow, true);
    }

    assert.equal(forecasting.find((r) => r.id === "upcoming-invoices").forecastWindow, true);
    assert.equal(forecasting.find((r) => r.id === "upcoming-invoices").defaultHorizonDays, 7);
    assert.equal(forecasting.find((r) => r.id === "expected-collections").forecastWindow, true);
    assert.equal(forecasting.find((r) => r.id === "expected-collections").defaultHorizonDays, 30);
    assert.equal(forecasting.find((r) => r.id === "revenue-forecast").forecastWindow, true);
    assert.equal(forecasting.find((r) => r.id === "mrr-arr-forecast").forecastWindow, undefined);
    assert.equal(forecasting.find((r) => r.id === "at-risk-revenue").forecastWindow, undefined);

    for (const id of [
      "upcoming-invoices",
      "expected-collections",
      "revenue-forecast",
      "mrr-arr-forecast",
      "at-risk-revenue",
    ]) {
      assert.equal(forecasting.find((r) => r.id === id).b2bChoice, true, id);
    }
    assert.equal(forecasting.find((r) => r.id === "cash-flow-projection").b2bChoice, undefined);
  });

  it("treats anything other than exclude as include B2B", () => {
    assert.equal(includeB2bFromParam(undefined), true);
    assert.equal(includeB2bFromParam("include"), true);
    assert.equal(includeB2bFromParam("EXCLUDE"), false);
  });

  it("resolves the chosen dates and rejects a window longer than a year", () => {
    assert.deepEqual(resolveForecastWindow("2026-11-16", "2026-12-16", 7), {
      from: "2026-11-16",
      to: "2026-12-16",
      days: 30,
    });
    assert.deepEqual(resolveForecastWindow("2026-12-16", "2026-11-16", 30), {
      from: "2026-11-16",
      to: "2026-12-16",
      days: 30,
    });

    const open = resolveForecastWindow("", "", 7);
    assert.equal(open.days, 7);
    assert.equal(open.to > open.from, true);

    assert.throws(
      () => resolveForecastWindow("2026-01-01", "2027-02-01"),
      /at most 366 days/
    );
  });

  it("drops agency-billed rows when B2B is excluded and keeps the total equal to the rows", () => {
    assert.equal(isB2bForecastItem({ customerType: "B2B", source: "b2b_recurring" }), true);
    assert.equal(isB2bForecastItem({ customerType: "C2B", source: "recurring" }), false);

    const report = stripExcludedB2b({
      rows: [
        { customer_type: "C2B", amount: 10.1, source: "Recurring" },
        { customer_type: "B2B", amount: 5, source: "B2B agency recurring" },
        { customer_type: "C2B", amount: 2, source: "B2B last-invoice cadence" },
      ],
      summary: {
        total: 3,
        totalAmount: 99,
        lines: [
          { label: "C2B", value: 2 },
          { label: "B2B", value: 1 },
          { label: "B2B customers", value: "Included" },
          { label: "Expected (KES)", value: 99 },
        ],
      },
    });

    assert.equal(report.rows.length, 1);
    assert.equal(report.rows[0].amount, 10.1);
    assert.equal(report.summary.total, 1);
    assert.equal(report.summary.totalAmount, 10.1);
    assert.equal(report.summary.lines.find((line) => line.label === "B2B").value, 0);
    assert.equal(report.summary.lines.find((line) => line.label === "C2B").value, 1);
    assert.equal(
      report.summary.lines.find((line) => line.label === "B2B customers").value,
      "Excluded"
    );
    assert.equal(report.summary.lines.find((line) => line.label === "Expected (KES)").value, 10.1);
    assert.equal(sumReportMoney(report.rows, "amount"), report.summary.totalAmount);
  });
});

describe("report additions and logo", () => {
  it("sums money columns and ignores account numbers", () => {
    const sums = columnSums(
      [
        { key: "customer_number", label: "Customer" },
        { key: "expected_amount", label: "Expected (KES)" },
      ],
      [
        { customer_number: "SKYB-1", expected_amount: 10.1 },
        { customer_number: "SKY-2", expected_amount: 10.2 },
      ]
    );
    assert.equal(sums.has("customer_number"), false);
    assert.equal(sums.get("expected_amount"), 20.3);
  });

  it("places the report logo using the file's aspect ratio", () => {
    const logo = resolveReportLogoPath();
    assert.equal(Boolean(logo), true);
    const box = logoBox(logo, 200, 64);
    assert.equal(box.height <= 64, true);
    assert.equal(box.width > 0, true);
    assert.equal(box.height > 0, true);
  });
});
