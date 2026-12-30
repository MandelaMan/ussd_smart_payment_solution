const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  matchPaidPeriod,
  planPaidInvoiceCoverage,
  currentInvoiceIsSettled,
  settlementsFromBilling,
  settlementsFromPaidCurrentInvoice,
  settlementsForPaidCoverage,
  describePaidCoverageAction,
  paidOutcomeFromResult,
} = require("../../api/utils/paidInvoiceCoverage");

const TODAY = "2026-11-17";

const YEARLY_CATALOG = [
  { frequency: "monthly", price: 3500 },
  { frequency: "quarterly", price: 9000 },
  { frequency: "yearly", price: 30000 },
];

function paid(amount, anchorDate, invoiceNumber, paymentId = "PAY-1", reference = "REF1") {
  return {
    amount,
    anchorDate,
    invoiceNumber,
    fromPayment: true,
    payments: [
      {
        paymentId,
        reference,
        amount,
        paymentDate: anchorDate,
        invoiceNumber,
      },
    ],
  };
}

describe("paid invoice coverage", () => {
  it("treats a payment equal to the yearly package as one year of service", () => {
    const plan = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Suspended",
      tispDueDate: "2026-02-15",
      packagePrice: 30000,
      paymentFrequency: "yearly",
      settlements: [paid(30000, "2026-01-15", "INV-Y", "PAY-Y", "MPESA-Y")],
      today: TODAY,
    });
    assert.equal(plan.action, "extend");
    assert.equal(plan.dueDate, "2027-01-15");
    assert.equal(plan.frequency, "yearly");
    assert.equal(plan.wasDisconnected, true);
    assert.equal(plan.invoiceNumber, "INV-Y");
  });

  it("extends a monthly customer who paid while the current due date is still ahead", () => {
    const plan = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: "2026-12-30",
      packagePrice: 5900,
      paymentFrequency: "monthly",
      currentInvoiceSettled: true,
      settlements: [paid(5900, "2026-12-28", "ENKINV001400", "PAY-DEC", "ULSEN7B61D")],
      today: "2026-12-28",
    });
    assert.equal(plan.action, "extend");
    assert.equal(plan.frequency, "monthly");
    assert.equal(plan.dueDate, "2027-01-28");
    assert.equal(plan.wasDisconnected, false);
    assert.equal(plan.invoiceNumber, "ENKINV001400");
  });

  it("extends a monthly customer who paid the yearly catalog price", () => {
    const match = matchPaidPeriod({
      paidAmount: 30000,
      packagePrice: 3500,
      paymentFrequency: "monthly",
      catalogPrices: YEARLY_CATALOG,
    });
    assert.equal(match.frequency, "yearly");
    assert.equal(match.reason, "catalog_price");

    const plan = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: "2026-12-01",
      packagePrice: 3500,
      paymentFrequency: "monthly",
      catalogPrices: YEARLY_CATALOG,
      settlements: [paid(30000, "2026-11-01", "INV-9", "PAY-9")],
      today: TODAY,
    });
    assert.equal(plan.action, "extend");
    assert.equal(plan.dueDate, "2027-11-01");
    assert.equal(plan.wasDisconnected, false);
  });

  it("uses twelve times the monthly price when no yearly catalog price is stored", () => {
    const plan = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: "2026-11-20",
      packagePrice: 4000,
      paymentFrequency: "monthly",
      settlements: [paid(48000, "2026-11-10", "INV-12", "PAY-12")],
      today: TODAY,
    });
    assert.equal(plan.action, "extend");
    assert.equal(plan.frequency, "yearly");
    assert.equal(plan.dueDate, "2027-11-10");
    assert.equal(plan.reason, "monthly_multiple");
  });

  it("keeps a quarterly payment on a quarterly package", () => {
    const plan = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: "2026-11-01",
      packagePrice: 9000,
      paymentFrequency: "quarterly",
      settlements: [paid(9000, "2026-11-01", "INV-Q", "PAY-Q")],
      today: TODAY,
    });
    assert.equal(plan.action, "extend");
    assert.equal(plan.frequency, "quarterly");
    assert.equal(plan.dueDate, "2027-02-01");
  });

  it("counts a package payment that also includes extra TV and a decoder", () => {
    const plan = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Suspended",
      tispDueDate: "2026-10-01",
      packagePrice: 30000,
      paymentFrequency: "yearly",
      extraTv: 500,
      decoder: 2900,
      settlements: [paid(33400, "2026-06-01", "INV-D", "PAY-D")],
      today: TODAY,
    });
    assert.equal(plan.action, "extend");
    assert.equal(plan.dueDate, "2027-06-01");
    assert.equal(plan.frequency, "yearly");
  });

  it("sums split payments on the same paid invoice", () => {
    const settlements = settlementsFromBilling({
      invoices: [{ invoiceNumber: "INV-S", invoiceDate: "2026-11-01", total: 30000 }],
      payments: [
        { paymentId: "PAY-A", referenceNumber: "AAA", invoiceNumber: "INV-S", amount: 10000, paymentDate: "2026-11-01" },
        { paymentId: "PAY-B", referenceNumber: "BBB", invoiceNumber: "INV-S", amount: 20000, paymentDate: "2026-11-05" },
      ],
    });
    const plan = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: "2026-12-01",
      packagePrice: 30000,
      paymentFrequency: "yearly",
      settlements,
      today: TODAY,
    });
    assert.equal(plan.action, "extend");
    assert.equal(plan.dueDate, "2027-11-05");
    assert.equal(plan.invoiceNumber, "INV-S");
    assert.deepEqual(
      plan.payments.map((payment) => payment.paymentId),
      ["PAY-A", "PAY-B"]
    );
  });

  it("does not shorten a due date that already covers the payment", () => {
    const plan = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: "2027-06-01",
      packagePrice: 30000,
      paymentFrequency: "yearly",
      settlements: [paid(30000, "2026-01-15", "INV-Y", "PAY-Y", "MPESA-Y")],
      today: TODAY,
    });
    assert.equal(plan.action, "skip");
    assert.equal(plan.reason, "already_covered");
  });

  it("leaves a pause and an expired payment alone", () => {
    const paused = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Paused",
      tispDueDate: "2026-11-01",
      packagePrice: 30000,
      paymentFrequency: "yearly",
      settlements: [paid(30000, "2026-11-01", "INV-Y")],
      today: TODAY,
    });
    assert.equal(paused.reason, "paused");

    const expired = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Suspended",
      tispDueDate: "2025-11-01",
      packagePrice: 3500,
      paymentFrequency: "monthly",
      settlements: [paid(3500, "2025-10-01", "INV-OLD", "PAY-OLD")],
      today: TODAY,
    });
    assert.equal(expired.reason, "no_covering_payment");
  });

  it("treats a zero balance on the latest invoice as settled", () => {
    assert.equal(
      currentInvoiceIsSettled([
        { invoiceNumber: "COLINV000243", invoiceDate: "2026-10-10", balanceDue: 0 },
        { invoiceNumber: "COLINV000255", invoiceDate: "2026-11-10", balanceDue: 0 },
      ]),
      true
    );
    assert.equal(
      currentInvoiceIsSettled([
        { invoiceNumber: "COLINV000255", invoiceDate: "2026-11-10", total: 3500 },
      ]),
      false
    );
  });

  it("turns a suspended customer back on when the paid invoice differs from the package price", () => {
    const plan = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Suspended",
      tispDueDate: "2026-11-17",
      packagePrice: 3900,
      paymentFrequency: "monthly",
      currentInvoiceSettled: true,
      settlements: [paid(3500, "2026-11-10", "COLINV000255", "1464")],
      today: "2026-11-18",
    });
    assert.equal(plan.action, "extend");
    assert.equal(plan.reason, "settled_current_invoice");
    assert.equal(plan.frequency, "monthly");
    assert.equal(plan.dueDate, "2026-12-10");
    assert.equal(plan.wasDisconnected, true);
    assert.equal(plan.invoiceNumber, "COLINV000255");
    assert.equal(plan.payments[0].paymentId, "1464");
  });

  it("leaves a mismatched payment alone when the invoice is not settled or the period has ended", () => {
    const unsettled = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Suspended",
      tispDueDate: "2026-11-17",
      packagePrice: 3900,
      paymentFrequency: "monthly",
      settlements: [paid(3500, "2026-11-10", "COLINV000255", "1464")],
      today: "2026-11-18",
    });
    assert.equal(unsettled.reason, "no_covering_payment");

    const expired = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Suspended",
      tispDueDate: "2026-10-01",
      packagePrice: 3900,
      paymentFrequency: "monthly",
      currentInvoiceSettled: true,
      settlements: [paid(3500, "2026-10-01", "COLINV000243", "1362")],
      today: "2026-11-18",
    });
    assert.equal(expired.reason, "no_covering_payment");

    const connected = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: "2026-12-20",
      packagePrice: 3900,
      paymentFrequency: "monthly",
      currentInvoiceSettled: true,
      settlements: [paid(3500, "2026-11-10", "COLINV000255", "1464")],
      today: "2026-11-18",
    });
    assert.equal(connected.reason, "no_covering_payment");
  });

  it("does not extend a B2B customer or an amount that is not a package", () => {
    const b2b = planPaidInvoiceCoverage({
      customerType: "B2B",
      accountStatus: "active",
      subscriptionStatus: "Active",
      packagePrice: 30000,
      paymentFrequency: "yearly",
      settlements: [paid(30000, "2026-11-01", "INV-B", "PAY-B")],
      today: TODAY,
    });
    assert.equal(b2b.reason, "b2b");

    const other = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Suspended",
      tispDueDate: "2026-10-01",
      packagePrice: 3500,
      paymentFrequency: "monthly",
      catalogPrices: YEARLY_CATALOG,
      settlements: [paid(1200, "2026-11-10", "INV-X", "PAY-X")],
      today: TODAY,
    });
    assert.equal(other.reason, "no_covering_payment");
  });

  it("restores a suspended customer whose due date already matches the payment", () => {
    const plan = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Suspended",
      tispDueDate: "2027-01-15",
      packagePrice: 30000,
      paymentFrequency: "yearly",
      settlements: [paid(30000, "2026-01-15", "INV-Y", "PAY-Y", "MPESA-Y")],
      today: TODAY,
    });
    assert.equal(plan.action, "extend");
    assert.equal(plan.dueDate, "2027-01-15");
    assert.equal(plan.wasDisconnected, true);
  });

  it("describes an extension without a customer email", () => {
    const line = describePaidCoverageAction({
      ok: true,
      customerNumber: "SKY-710",
      invoiceNumber: "INV-Y",
      dueDate: "2027-01-15",
      frequency: "yearly",
      wasDisconnected: true,
      payments: [
        { paymentId: "PAY-Y", reference: "MPESA-Y", amount: 30000, paymentDate: "2026-01-15" },
      ],
    });
    assert.match(line, /SKY-710: kept connected\. Due date extended to 2027-01-15/);
    assert.match(line, /PAY-Y/);
    const outcome = paidOutcomeFromResult({
      ok: true,
      customerId: 4,
      customerNumber: "SKY-710",
      invoiceNumber: "INV-Y",
      dueDate: "2027-01-15",
      frequency: "yearly",
      wasDisconnected: true,
      payments: [
        { paymentId: "PAY-Y", reference: "MPESA-Y", amount: 30000, paymentDate: "2026-01-15" },
      ],
    });
    assert.equal(outcome.kind, "extended");
    assert.equal(outcome.needsAction, false);
    assert.equal(outcome.payment, "PAY-Y · MPESA-Y · KES 30,000 · 2026-01-15");
    assert.match(outcome.detail, /PAY-Y/);
    assert.match(outcome.detail, /not emailed/);
  });

  it("does not extend a current invoice that has no payment", () => {
    const settlements = settlementsFromBilling({
      invoices: [
        { invoiceNumber: "INV-OLD", invoiceId: "1", invoiceDate: "2026-01-15", total: 30000 },
        { invoiceNumber: "INV-NOW", invoiceId: "2", invoiceDate: "2026-11-01", total: 30000 },
      ],
      payments: [
        {
          paymentId: "PAY-OLD",
          referenceNumber: "OLD",
          invoiceNumber: "INV-OLD",
          amount: 30000,
          paymentDate: "2026-01-15",
        },
      ],
    });
    assert.deepEqual(settlements, []);

    const unmarked = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Suspended",
      tispDueDate: "2026-10-01",
      packagePrice: 30000,
      paymentFrequency: "yearly",
      settlements: [{ amount: 30000, anchorDate: "2026-11-01", invoiceNumber: "INV-NOW" }],
      today: TODAY,
    });
    assert.equal(unmarked.reason, "no_covering_payment");
  });

  it("uses only the payment on the current invoice and lists that payment", () => {
    const settlements = settlementsFromBilling({
      invoices: [
        { invoiceNumber: "INV-OLD", invoiceId: "1", invoiceDate: "2026-01-01", total: 3500 },
        { invoiceNumber: "INV-NOW", invoiceId: "9", invoiceDate: "2026-11-02", total: 30000 },
      ],
      payments: [
        {
          paymentId: "PAY-OLD",
          invoiceNumber: "INV-OLD",
          amount: 3500,
          paymentDate: "2026-01-01",
        },
        {
          paymentId: "PAY-NOW",
          referenceNumber: "MPESA-NOW",
          invoiceNumber: "INV-A, INV-NOW",
          amount: 30000,
          paymentDate: "2026-11-02",
        },
      ],
    });
    const plan = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: "2026-12-01",
      packagePrice: 30000,
      paymentFrequency: "yearly",
      settlements,
      today: TODAY,
    });
    assert.equal(plan.action, "extend");
    assert.equal(plan.invoiceNumber, "INV-NOW");
    assert.equal(plan.dueDate, "2027-11-02");
    assert.equal(plan.payments.length, 1);
    assert.equal(plan.payments[0].paymentId, "PAY-NOW");
    assert.equal(plan.payments[0].reference, "MPESA-NOW");
  });

  it("uses an unlinked quarterly payment when the current invoice is settled", () => {
    const settlements = settlementsFromBilling({
      invoices: [
        {
          invoiceNumber: "INV-Q",
          invoiceId: "11",
          invoiceDate: "2026-11-01",
          total: 9000,
          balanceDue: 0,
        },
      ],
      payments: [
        {
          paymentId: "PAY-Q-ORPHAN",
          referenceNumber: "MPESA-Q",
          invoiceNumber: null,
          amount: 9000,
          paymentDate: "2026-11-01",
        },
      ],
    });
    assert.equal(settlements.length, 1);
    assert.equal(settlements[0].invoiceNumber, "INV-Q");

    const plan = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Active",
      // SetISPPayment only advanced one monthly cycle; correct to quarterly.
      tispDueDate: "2026-12-01",
      packagePrice: 9000,
      paymentFrequency: "quarterly",
      settlements,
      today: TODAY,
    });
    assert.equal(plan.action, "extend");
    assert.equal(plan.frequency, "quarterly");
    assert.equal(plan.dueDate, "2027-02-01");
    assert.equal(plan.payments[0].paymentId, "PAY-Q-ORPHAN");
  });

  it("uses an unlinked yearly payment to correct a short TISP due date", () => {
    const settlements = settlementsFromBilling({
      invoices: [
        {
          invoiceNumber: "INV-Y2",
          invoiceId: "22",
          invoiceDate: "2026-11-01",
          total: 30000,
          balanceDue: 0,
        },
      ],
      payments: [
        {
          paymentId: "PAY-Y-ORPHAN",
          amount: 30000,
          paymentDate: "2026-11-01",
        },
      ],
    });
    const plan = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: "2026-12-01",
      packagePrice: 30000,
      paymentFrequency: "yearly",
      settlements,
      today: TODAY,
    });
    assert.equal(plan.action, "extend");
    assert.equal(plan.frequency, "yearly");
    assert.equal(plan.dueDate, "2027-11-01");
  });

  it("covers a paid current invoice when the payment snapshot is missing", () => {
    const invoices = [
      {
        invoiceNumber: "INV-NOW",
        invoiceId: "30",
        invoiceDate: "2026-12-23",
        total: 4700,
        balanceDue: 0,
        lastPaymentDate: "2026-12-23",
      },
    ];
    const settlements = settlementsForPaidCoverage({
      invoices,
      payments: [],
      lastPaymentDate: "2026-12-23",
    });
    assert.equal(settlements.length, 1);
    assert.equal(settlements[0].invoiceNumber, "INV-NOW");
    assert.equal(settlements[0].anchorDate, "2026-12-23");

    const plan = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Suspended",
      tispDueDate: "2026-12-30",
      packagePrice: 4700,
      paymentFrequency: "monthly",
      currentInvoiceSettled: true,
      settlements,
      today: "2026-12-30",
    });
    assert.equal(plan.action, "extend");
    assert.equal(plan.dueDate, "2027-01-23");
    assert.equal(plan.wasDisconnected, true);
  });

  it("does not invent coverage from a paid invoice whose period has ended", () => {
    const settlements = settlementsFromPaidCurrentInvoice({
      invoices: [
        {
          invoiceNumber: "INV-OLD",
          invoiceId: "31",
          invoiceDate: "2026-10-23",
          total: 4700,
          balanceDue: 0,
          lastPaymentDate: "2026-10-23",
        },
      ],
    });
    const plan = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Suspended",
      tispDueDate: "2026-11-23",
      packagePrice: 4700,
      paymentFrequency: "monthly",
      currentInvoiceSettled: true,
      settlements,
      today: "2026-12-30",
    });
    assert.equal(plan.reason, "no_covering_payment");
  });

  it("does not treat a payment linked to another invoice as an orphan", () => {
    const settlements = settlementsFromBilling({
      invoices: [
        {
          invoiceNumber: "INV-NOW",
          invoiceId: "9",
          invoiceDate: "2026-11-02",
          total: 9000,
          balanceDue: 0,
        },
      ],
      payments: [
        {
          paymentId: "PAY-OTHER",
          invoiceNumber: "INV-OTHER",
          amount: 9000,
          paymentDate: "2026-11-02",
        },
      ],
    });
    assert.deepEqual(settlements, []);
  });
});
