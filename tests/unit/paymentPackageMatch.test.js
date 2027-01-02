const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  pickLastSettlement,
  planPaymentPackageMatch,
  nextInvoiceMatchesDue,
} = require("../../api/utils/paymentPackageMatch");
const { defaultJobOptions } = require("../../api/queue/connection");
const { INTEGRATIONS } = require("../../api/queue/definitions");

const TODAY = "2027-01-02";

const CATALOG = [
  { frequency: "monthly", price: 3900 },
  { frequency: "quarterly", price: 10500 },
  { frequency: "yearly", price: 39000 },
];

function payment(amount, paymentDate, extra = {}) {
  return {
    amount,
    paymentDate,
    paymentId: extra.paymentId || "PAY-1",
    referenceNumber: extra.reference || "MPESA1",
    invoiceNumber: extra.invoiceNumber || "INV-1",
  };
}

function monthlyOnQuarterlyPay(overrides = {}) {
  return {
    customerType: "C2B",
    accountStatus: "active",
    subscriptionStatus: "Active",
    paymentFrequency: "monthly",
    packagePrice: 3900,
    catalogPrices: CATALOG,
    tispDueDate: "2027-01-20",
    payments: [payment(10500, "2026-12-15")],
    invoices: [
      {
        invoiceNumber: "INV-1",
        invoiceDate: "2026-12-10",
        total: 10500,
        balanceDue: 0,
      },
    ],
    recurringRows: [
      {
        status: "active",
        next_invoice_date: "2027-01-13",
        raw_json: { recurrence_name: "ET-401A - Monthly Invoice" },
      },
    ],
    today: TODAY,
    ...overrides,
  };
}

describe("payment package match", () => {
  it("sums same-day payments into the last settlement", () => {
    const settlement = pickLastSettlement({
      payments: [
        payment(5000, "2026-12-15", { paymentId: "A" }),
        payment(5500, "2026-12-15", { paymentId: "B" }),
        payment(3900, "2026-11-15", { paymentId: "C" }),
      ],
    });
    assert.equal(settlement.amount, 10500);
    assert.equal(settlement.paymentDate, "2026-12-15");
    assert.equal(settlement.payments.length, 2);
  });

  it("moves a 3900 monthly customer who paid 10500 onto quarterly", () => {
    const plan = planPaymentPackageMatch(monthlyOnQuarterlyPay());
    assert.equal(plan.action, "realign");
    assert.equal(plan.movePackage, true);
    assert.equal(plan.targetFrequency, "quarterly");
    assert.equal(plan.currentFrequency, "monthly");
    assert.equal(plan.paidAmount, 10500);
    assert.equal(plan.paidPeriodEnd, "2027-03-15");
    assert.equal(plan.dueDate, "2027-03-15");
    assert.equal(plan.fixDueDate, true);
    assert.equal(plan.fixRecurring, true);
    assert.equal(plan.nextInvoiceDate, "2027-03-08");
  });

  it("keeps a later TISP due date and still aligns the next invoice to it", () => {
    const plan = planPaymentPackageMatch(
      monthlyOnQuarterlyPay({ tispDueDate: "2027-03-20" })
    );
    assert.equal(plan.action, "realign");
    assert.equal(plan.dueDate, "2027-03-20");
    assert.equal(plan.fixDueDate, false);
    assert.equal(plan.nextInvoiceDate, "2027-03-13");
  });

  it("leaves a monthly payment on a monthly package when due date and recurring already match", () => {
    const plan = planPaymentPackageMatch({
      customerType: "C2B",
      accountStatus: "active",
      subscriptionStatus: "Active",
      paymentFrequency: "monthly",
      packagePrice: 3900,
      catalogPrices: CATALOG,
      tispDueDate: "2027-01-15",
      payments: [payment(3900, "2026-12-15")],
      invoices: [
        {
          invoiceNumber: "INV-1",
          invoiceDate: "2026-12-10",
          total: 3900,
          balanceDue: 0,
        },
      ],
      recurringRows: [
        {
          status: "active",
          next_invoice_date: "2027-01-08",
          raw_json: { recurrence_name: "ET-401A - Monthly Invoice" },
        },
      ],
      today: TODAY,
    });
    assert.equal(plan.action, "skip");
    assert.equal(plan.reason, "already_aligned");
  });

  it("does not move a quarterly customer down after a monthly-sized payment", () => {
    const plan = planPaymentPackageMatch({
      customerType: "C2B",
      accountStatus: "active",
      subscriptionStatus: "Active",
      paymentFrequency: "quarterly",
      packagePrice: 10500,
      catalogPrices: CATALOG,
      tispDueDate: "2027-03-15",
      payments: [payment(3900, "2026-12-15")],
      invoices: [
        {
          invoiceNumber: "INV-1",
          invoiceDate: "2026-12-10",
          total: 3900,
          balanceDue: 0,
        },
      ],
      today: TODAY,
    });
    assert.equal(plan.action, "skip");
    assert.equal(plan.reason, "shorter_payment");
  });

  it("still fixes recurring when the package already matches a quarterly payment", () => {
    const plan = planPaymentPackageMatch({
      customerType: "C2B",
      accountStatus: "active",
      subscriptionStatus: "Active",
      paymentFrequency: "quarterly",
      packagePrice: 10500,
      catalogPrices: CATALOG,
      tispDueDate: "2027-03-15",
      payments: [payment(10500, "2026-12-15")],
      invoices: [
        {
          invoiceNumber: "INV-1",
          invoiceDate: "2026-12-10",
          total: 10500,
          balanceDue: 0,
        },
      ],
      recurringRows: [
        {
          status: "active",
          next_invoice_date: "2027-01-13",
          raw_json: { recurrence_name: "ET-401A - Monthly Invoice" },
        },
      ],
      today: TODAY,
    });
    assert.equal(plan.action, "realign");
    assert.equal(plan.movePackage, false);
    assert.equal(plan.fixRecurring, true);
    assert.equal(plan.reason, "package_follow_up");
  });

  it("treats a next invoice seven days before the due date as aligned", () => {
    assert.equal(nextInvoiceMatchesDue("2027-03-08", "2027-03-15", "quarterly", TODAY), true);
    assert.equal(nextInvoiceMatchesDue("2027-03-15", "2027-03-15", "quarterly", TODAY), true);
    assert.equal(nextInvoiceMatchesDue("2027-01-13", "2027-03-15", "quarterly", TODAY), false);
  });

  it("skips B2B, paused, overdue, and unmatched amounts", () => {
    assert.equal(planPaymentPackageMatch(monthlyOnQuarterlyPay({ customerType: "B2B" })).reason, "b2b");
    assert.equal(
      planPaymentPackageMatch(monthlyOnQuarterlyPay({ subscriptionStatus: "Paused" })).reason,
      "paused"
    );
    assert.equal(
      planPaymentPackageMatch(monthlyOnQuarterlyPay({ hasOverdueUnpaid: true })).reason,
      "overdue_unpaid"
    );
    assert.equal(
      planPaymentPackageMatch(
        monthlyOnQuarterlyPay({
          payments: [payment(2000, "2026-12-15")],
          invoices: [
            {
              invoiceNumber: "INV-1",
              invoiceDate: "2026-12-10",
              total: 2000,
              balanceDue: 0,
            },
          ],
        })
      ).reason,
      "unmatched_amount"
    );
  });

  it("creates an invoice when a matching payment exists without one", () => {
    const plan = planPaymentPackageMatch(monthlyOnQuarterlyPay({ invoices: [] }));
    assert.equal(plan.action, "realign");
    assert.equal(plan.invoiceAction, "create");
    assert.equal(plan.movePackage, true);
    assert.equal(plan.invoiceAmount, 10500);
  });

  it("rewrites a 3900 invoice when the payment is 10500", () => {
    const plan = planPaymentPackageMatch(
      monthlyOnQuarterlyPay({
        invoices: [
          {
            invoiceId: "inv-3900",
            invoiceNumber: "INV-1",
            invoiceDate: "2026-12-10",
            total: 3900,
            balanceDue: 0,
          },
        ],
      })
    );
    assert.equal(plan.action, "realign");
    assert.equal(plan.invoiceAction, "rewrite");
    assert.equal(plan.invoiceId, "inv-3900");
    assert.equal(plan.movePackage, true);
  });

  it("applies the existing payment when the invoice amount already matches but is unpaid", () => {
    const plan = planPaymentPackageMatch(
      monthlyOnQuarterlyPay({
        invoices: [
          {
            invoiceId: "inv-10500",
            invoiceNumber: "INV-1",
            invoiceDate: "2026-12-10",
            total: 10500,
            balanceDue: 10500,
          },
        ],
      })
    );
    assert.equal(plan.action, "realign");
    assert.equal(plan.invoiceAction, "apply");
    assert.equal(plan.movePackage, true);
  });

  it("still requires a payment before any invoice is created or the package is moved", () => {
    assert.equal(
      planPaymentPackageMatch(monthlyOnQuarterlyPay({ payments: [] })).reason,
      "no_payment"
    );
  });

  it("does not replay the match job after a failed customer", () => {
    assert.equal(defaultJobOptions(INTEGRATIONS.PAYMENT_PACKAGE_MATCH).attempts, 1);
  });

  it("moves a monthly customer who paid the yearly catalog price", () => {
    const plan = planPaymentPackageMatch(
      monthlyOnQuarterlyPay({
        payments: [payment(39000, "2026-12-15")],
        invoices: [
          {
            invoiceNumber: "INV-1",
            invoiceDate: "2026-12-10",
            total: 39000,
            balanceDue: 0,
          },
        ],
      })
    );
    assert.equal(plan.action, "realign");
    assert.equal(plan.movePackage, true);
    assert.equal(plan.targetFrequency, "yearly");
    assert.equal(plan.paidPeriodEnd, "2027-12-15");
    assert.equal(plan.dueDate, "2027-12-15");
    assert.equal(plan.nextInvoiceDate, "2027-12-08");
  });

  it("treats split same-day payments of 5000 and 5500 as a quarterly settlement", () => {
    const plan = planPaymentPackageMatch(
      monthlyOnQuarterlyPay({
        payments: [
          payment(5000, "2026-12-15", { paymentId: "PAY-A" }),
          payment(5500, "2026-12-15", { paymentId: "PAY-B" }),
        ],
      })
    );
    assert.equal(plan.action, "realign");
    assert.equal(plan.paidAmount, 10500);
    assert.equal(plan.targetFrequency, "quarterly");
    assert.equal(plan.movePackage, true);
    assert.equal(plan.invoiceAction, null);
  });

  it("does not rewrite the invoice when a settled 10500 invoice already backs the payment", () => {
    const plan = planPaymentPackageMatch(monthlyOnQuarterlyPay());
    assert.equal(plan.invoiceAction, null);
    assert.equal(plan.invoiceNumber, "INV-1");
  });
});
