const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  listReportDefinitions,
  getReportDefinition,
  invoicePaymentStatus,
  withPaymentColumns,
  buildInvoiceCollectionSummary,
  classifyCollectionWindow,
  formatReportKes,
} = require("../../api/services/reportStore");

describe("invoice collection reports", () => {
  it("hides the duplicate Financial cards and keeps filters on the invoice reports", () => {
    const financial = listReportDefinitions().filter((r) => r.family === "Financial");
    const ids = financial.map((r) => r.id);

    assert.equal(ids.includes("collections-summary"), false);
    assert.equal(ids.includes("revenue-by-customer"), false);
    assert.equal(getReportDefinition("collections-summary").hidden, true);
    assert.equal(getReportDefinition("revenue-by-customer").hidden, true);

    const sent = financial.find((r) => r.id === "forecast-vs-actual-revenue");
    assert.equal(sent.title, "Invoices Sent");
    assert.equal(sent.dateFilter, true);
    assert.equal(sent.datePresets, "collection");
    assert.equal(sent.defaultDateSpan, "month");
    assert.equal(sent.b2bChoice, true);

    const outstanding = financial.find((r) => r.id === "outstanding-invoices");
    assert.equal(outstanding.dateFilter, true);
    assert.equal(outstanding.datePresets, "open");
    assert.equal(outstanding.defaultDateSpan, "all");
    assert.equal(outstanding.b2bChoice, true);

    const aging = financial.find((r) => r.id === "ar-aging");
    assert.equal(aging.dateFilter, true);
    assert.equal(aging.datePresets, "open");
    assert.equal(aging.b2bChoice, true);

    assert.equal(getReportDefinition("invoices-vs-payments").b2bChoice, true);
  });

  it("marks invoices paid, partial, or unpaid from the remaining balance", () => {
    assert.equal(invoicePaymentStatus(1000, 0), "Paid");
    assert.equal(invoicePaymentStatus(1000, 400), "Partial");
    assert.equal(invoicePaymentStatus(1000, 1000), "Unpaid");
    assert.equal(withPaymentColumns({ amount: 1000, balance_due: 250 }).payment_status, "Partial");
    assert.equal(withPaymentColumns({ amount: 1000, balance_due: 250 }).amount_paid, 750);
  });

  it("classifies the chosen dates as past, future, or mixed", () => {
    assert.equal(classifyCollectionWindow("2026-01-01", "2026-01-31", "2026-11-19"), "past");
    assert.equal(classifyCollectionWindow("2026-12-01", "2026-12-31", "2026-11-19"), "future");
    assert.equal(classifyCollectionWindow("2026-11-01", "2026-11-30", "2026-11-19"), "mixed");
  });

  it("says how much failed to collect for a past period", () => {
    const summary = buildInvoiceCollectionSummary({
      from: "2026-01-01",
      to: "2026-01-31",
      today: "2026-11-19",
      rows: [
        withPaymentColumns({ invoice_date: "2026-01-05", amount: 1000, balance_due: 0 }),
        withPaymentColumns({ invoice_date: "2026-01-10", amount: 2000, balance_due: 2000 }),
        withPaymentColumns({ invoice_date: "2026-01-15", amount: 1500, balance_due: 500 }),
      ],
    });
    assert.match(summary.headline, /1 of 3 invoices was paid/i);
    assert.match(summary.headline, /failed to collect/i);
    assert.match(summary.headline, /2,500 KES/);
    assert.equal(summary.window, "past");
    assert.equal(summary.totalOutstanding, undefined);
    assert.deepEqual(
      summary.lines.map((line) => line.label),
      ["Invoiced (KES)", "Collected (KES)"]
    );
    assert.equal(summary.lines.find((line) => line.label === "Invoiced (KES)").value, 4500);
    assert.equal(summary.lines.find((line) => line.label === "Collected (KES)").value, 2000);
  });

  it("says how much is still hoped for when dates are ahead", () => {
    const summary = buildInvoiceCollectionSummary({
      from: "2026-12-01",
      to: "2026-12-31",
      today: "2026-11-19",
      rows: [
        withPaymentColumns({ invoice_date: "2026-12-05", amount: 3000, balance_due: 0 }),
        withPaymentColumns({ invoice_date: "2026-12-10", amount: 4000, balance_due: 4000 }),
      ],
    });
    assert.match(summary.headline, /1 of 2 invoices is already paid/i);
    assert.match(summary.headline, /hope to collect/i);
    assert.match(summary.headline, /4,000 KES/);
    assert.equal(summary.window, "future");
    assert.equal(summary.lines.find((line) => line.label === "Collected (KES)").value, 3000);
    assert.equal(
      summary.lines.some((line) => /hope|failed|paid|unpaid/i.test(line.label)),
      false
    );
  });

  it("formats money the way the headline reads it", () => {
    assert.equal(formatReportKes(2500), "2,500 KES");
    assert.equal(formatReportKes(12.5), "12.50 KES");
  });
});
