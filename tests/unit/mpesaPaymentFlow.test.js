const { describe, it } = require("node:test");
const { assert, assertOutcome } = require("../helpers");
const {
  findTargetOpenInvoice,
  allocatePaymentAcrossInvoices,
  invoiceMatchesCustomerRef,
  roundMoney,
  amountsEqual,
  isUnpaidLikeInvoice,
  isBlockingOpenInvoice,
  invoiceLocationId,
} = require("../../api/utils/mpesaInvoiceMatching");
const { planInvoicePayment } = require("../../api/utils/mpesaPaymentPlan");

describe("M-Pesa → Zoho invoice matching", () => {
  const invoices = [
    {
      invoice_id: "1",
      status: "sent",
      balance: 1500,
      reference_number: "ET-ABC",
      invoice_number: "INV-001",
      date: "2026-07-01",
    },
    {
      invoice_id: "2",
      status: "sent",
      balance: 2000,
      reference_number: "OTHER",
      date: "2026-07-15",
    },
    {
      invoice_id: "3",
      status: "paid",
      balance: 0,
      reference_number: "ET-ABC",
    },
  ];

  it("matches by customer reference first", () => {
    const hit = findTargetOpenInvoice(invoices, "ET-ABC", 999);
    assert.equal(hit?.invoice_id, "1");
  });

  it("matches by exact outstanding balance when ref misses", () => {
    const hit = findTargetOpenInvoice(
      [{ invoice_id: "9", status: "overdue", balance: 500 }],
      "ET-XYZ",
      500
    );
    assert.equal(hit?.invoice_id, "9");
  });

  it("selects the only open invoice", () => {
    const hit = findTargetOpenInvoice(
      [{ invoice_id: "7", status: "sent", balance: 1200 }],
      "ET-ONE",
      800
    );
    assert.equal(hit?.invoice_id, "7");
  });

  it("matches invoice_number containing customer ref", () => {
    assert.equal(
      invoiceMatchesCustomerRef({ invoice_number: "BLD-ET-99" }, "ET-99"),
      true
    );
  });

  it("does not treat a longer account number as the same customer", () => {
    assert.equal(
      invoiceMatchesCustomerRef({ reference_number: "ET-10" }, "ET-1"),
      false
    );
    assert.equal(
      invoiceMatchesCustomerRef({ reference_number: "ET-10" }, "ET-10"),
      true
    );
    const hit = findTargetOpenInvoice(
      [
        {
          invoice_id: "wrong",
          status: "sent",
          balance: 1000,
          reference_number: "ET-10",
          date: "2026-06-01",
        },
        {
          invoice_id: "right",
          status: "sent",
          balance: 1000,
          reference_number: "ET-1",
          date: "2026-07-01",
        },
      ],
      "ET-1",
      1000
    );
    assert.equal(hit?.invoice_id, "right");
  });

  it("treats partially paid and custom open statuses as invoices to settle", () => {
    assert.equal(
      isBlockingOpenInvoice({ status: "partially paid", balance: 400 }),
      true
    );
    const hit = findTargetOpenInvoice(
      [{ invoice_id: "p", status: "partially paid", balance: 400, date: "2026-07-01" }],
      "ET-1",
      400
    );
    assert.equal(hit?.invoice_id, "p");
    assert.equal(
      isBlockingOpenInvoice({ status: "approved", balance: 900 }),
      true
    );
    assert.equal(isBlockingOpenInvoice({ status: "paid", balance: 900 }), false);
    assert.equal(isBlockingOpenInvoice({ status: "void", balance: 900 }), false);
  });

  it("reads the invoice location used to deposit the receipt", () => {
    assert.equal(
      invoiceLocationId({ location_id: "loc-internet" }),
      "loc-internet"
    );
    assert.equal(
      invoiceLocationId({ location: { location_id: "loc-2" } }),
      "loc-2"
    );
    assert.equal(invoiceLocationId({}), null);
  });

  it("matches spaced or lowercase customer refs to hyphenated invoice refs", () => {
    assert.equal(
      invoiceMatchesCustomerRef({ reference_number: "ET-T506" }, "ET T506"),
      true
    );
    assert.equal(
      invoiceMatchesCustomerRef({ reference_number: "ET-T506" }, "et-t506"),
      true
    );
  });

  it("ignores paid invoices", () => {
    assert.equal(isUnpaidLikeInvoice({ status: "paid" }), false);
    const hit = findTargetOpenInvoice(
      [{ invoice_id: "3", status: "paid", balance: 0, reference_number: "ET-ABC" }],
      "ET-ABC",
      100
    );
    assert.equal(hit, null);
  });

  it("starts with the oldest open invoice even when a newer one could be paid in full", () => {
    const invoices = [
      { invoice_id: "a", status: "sent", balance: 3000, date: "2026-06-01" },
      { invoice_id: "b", status: "overdue", balance: 800, date: "2026-07-01" },
    ];
    const hit = findTargetOpenInvoice(invoices, "NO-MATCH", 1000);
    assert.equal(hit?.invoice_id, "a");
    const plan = allocatePaymentAcrossInvoices(invoices, "NO-MATCH", 1000);
    assert.equal(plan.createNew, false);
    assert.equal(plan.allocations.length, 1);
    assert.equal(plan.allocations[0].amount_applied, 1000);
    assert.equal(plan.allocations[0].remaining_balance, 2000);
    assert.equal(plan.remainder, 0);
  });

  it("splits a payment across open invoices from the oldest date and does not create another", () => {
    const plan = allocatePaymentAcrossInvoices(
      [
        { invoice_id: "s", status: "sent", balance: 1500, date: "2026-05-01" },
        { invoice_id: "o", status: "overdue", balance: 1500, date: "2026-04-01" },
      ],
      "ET-1",
      4000
    );
    assert.equal(plan.createNew, false);
    assert.equal(plan.allocations[0].invoice_id, "o");
    assert.equal(plan.allocations[0].amount_applied, 1500);
    assert.equal(plan.allocations[1].invoice_id, "s");
    assert.equal(plan.allocations[1].amount_applied, 1500);
    assert.equal(plan.remainder, 1000);
  });

  it("keeps a draft invoice instead of creating another", () => {
    const plan = allocatePaymentAcrossInvoices(
      [{ invoice_id: "d", status: "draft", balance: 1500, date: "2026-07-01" }],
      "ET-1",
      1500
    );
    assert.equal(plan.createNew, false);
    assert.equal(plan.allocations.length, 1);
    assert.equal(plan.allocations[0].invoice_id, "d");
    assert.equal(plan.allocations[0].amount_applied, 1500);
  });

  it("allows a new invoice only when nothing is sent or overdue", () => {
    const plan = allocatePaymentAcrossInvoices(
      [{ invoice_id: "p", status: "paid", balance: 0, date: "2026-01-01" }],
      "ET-1",
      500
    );
    assert.equal(plan.createNew, true);
    assert.equal(plan.allocations.length, 0);
  });

  it("rounds money to cents", () => {
    assert.equal(roundMoney(10.005), 10.01);
    assert.equal(amountsEqual(10, 10.004), true);
  });
});

describe("M-Pesa payment plan against invoice balance", () => {
  it("exact pay → paid_in_full", () => {
    assertOutcome(planInvoicePayment(1500, 1500), "paid_in_full", {
      amount_applied: 1500,
      excess_amount: 0,
    });
  });

  it("underpay → partially_paid with remaining", () => {
    const plan = planInvoicePayment(500, 1500);
    assertOutcome(plan, "partially_paid", {
      amount_applied: 500,
      excess_amount: 0,
      remaining_balance: 1000,
    });
  });

  it("overpay → paid_with_excess_credit", () => {
    assertOutcome(planInvoicePayment(2000, 1500), "paid_with_excess_credit", {
      amount_applied: 1500,
      excess_amount: 500,
    });
  });

  it("zero/negative balance still records payment amount", () => {
    assertOutcome(planInvoicePayment(100, 0), "paid_in_full", {
      amount_applied: 100,
      excess_amount: 0,
    });
  });
});
