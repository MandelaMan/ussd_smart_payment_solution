/**
 * Suraj-style fix: overdue unpaid invoice + future TISP due must be cut.
 * Also covers SetISPPayment dedupe and BillingCycle mapping used on align.
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  planOverdueTispAction,
  planOverdueAlignPush,
  evaluateOverdueAlignResult,
  isConnectedOnTisp,
} = require("../../api/utils/overdueTispDueDate");
const {
  decideSkipSetIspPayment,
  isZohoPaymentSource,
} = require("../../api/utils/tispPaymentIdempotency");
const { mapTispBillingCycle } = require("../../api/utils/tispConstants");
const {
  planPaidInvoiceCoverage,
} = require("../../api/utils/paidInvoiceCoverage");
const { remediationAlreadyDone } = require("../../api/services/dailyJobGuard");
const {
  buildTispCreateClientPayload,
  buildTispUpdateClientDetailsPayload,
} = require("../../api/controllers/tisp.controller");

const TODAY = "2026-11-26";
const INVOICE_DUE = "2026-11-22";
const WRONG_TISP_DUE = "2026-12-22";

const tispBase = {
  firstName: "Suraj",
  lastName: "Pattni",
  customerNumber: "AZE-11S-E",
  planName: "Basic",
  categoryName: "Internet Only",
  price: 3900,
  mbps: 100,
  apartmentNumber: "11S",
  tispPassword: "Ab1!xyz",
  popName: "Azalea",
  ipSetup: "STATIC",
  ipAddress: "10.10.10.11",
};

describe("Suraj-style overdue + future TISP due", () => {
  it("plans an align to the overdue invoice due date", () => {
    const plan = planOverdueTispAction({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: WRONG_TISP_DUE,
      invoiceDueDate: INVOICE_DUE,
      today: TODAY,
    });
    assert.equal(plan.action, "align");
    assert.equal(plan.dueDate, INVOICE_DUE);
    assert.equal(plan.wasConnected, true);
  });

  it("only pushes the Zoho invoice due date, never an invented today", () => {
    const first = planOverdueAlignPush({
      invoiceDueDate: INVOICE_DUE,
      today: TODAY,
      invoiceAttempts: 0,
    });
    assert.equal(first.action, "push");
    assert.equal(first.dueDate, INVOICE_DUE);
    assert.equal(first.reason, "invoice_due");

    const retry = planOverdueAlignPush({
      invoiceDueDate: INVOICE_DUE,
      today: TODAY,
      invoiceAttempts: 1,
      liveDue: WRONG_TISP_DUE,
    });
    assert.equal(retry.action, "push");
    assert.equal(retry.dueDate, INVOICE_DUE);
    assert.equal(retry.reason, "retry_invoice_due");

    const stillZoho = planOverdueAlignPush({
      invoiceDueDate: INVOICE_DUE,
      today: TODAY,
      invoiceAttempts: 4,
      liveDue: WRONG_TISP_DUE,
    });
    assert.equal(stillZoho.action, "push");
    assert.equal(stillZoho.dueDate, INVOICE_DUE);
  });

  it("stops once live TISP DueDate matches the Zoho invoice due date", () => {
    const done = planOverdueAlignPush({
      invoiceDueDate: INVOICE_DUE,
      today: TODAY,
      invoiceAttempts: 1,
      liveDue: INVOICE_DUE,
    });
    assert.equal(done.action, "done");
    assert.equal(done.reason, "aligned");
    assert.equal(done.liveDue, INVOICE_DUE);
    assert.equal(isConnectedOnTisp(INVOICE_DUE, TODAY), false);
  });

  it("aborts when Zoho due was pushed but TISP still has a future due", () => {
    const abort = planOverdueAlignPush({
      invoiceDueDate: INVOICE_DUE,
      today: TODAY,
      invoiceAttempts: 5,
      liveDue: WRONG_TISP_DUE,
    });
    assert.equal(abort.action, "abort");
    assert.equal(abort.reason, "still_connected");
    assert.equal(abort.dueDate, INVOICE_DUE);
  });

  it("accepts only when live DueDate equals the Zoho invoice due date", () => {
    const result = evaluateOverdueAlignResult({
      liveDue: INVOICE_DUE,
      today: TODAY,
      invoiceDueDate: INVOICE_DUE,
    });
    assert.equal(result.ok, true);
    assert.equal(result.snapshotDue, INVOICE_DUE);
    assert.equal(result.liveDue, INVOICE_DUE);
  });

  it("rejects today or any other date that is not the Zoho due date", () => {
    const todayCut = evaluateOverdueAlignResult({
      liveDue: TODAY,
      today: TODAY,
      invoiceDueDate: INVOICE_DUE,
    });
    assert.equal(todayCut.ok, false);
    assert.match(todayCut.error, /expected Zoho invoice due/);

    const future = evaluateOverdueAlignResult({
      liveDue: WRONG_TISP_DUE,
      today: TODAY,
      invoiceDueDate: INVOICE_DUE,
    });
    assert.equal(future.ok, false);
    assert.match(future.error, /still 2026-12-22/);
  });

  it("fails when live due cannot be confirmed", () => {
    const result = evaluateOverdueAlignResult({
      liveDue: null,
      today: TODAY,
      invoiceDueDate: INVOICE_DUE,
    });
    assert.equal(result.ok, false);
    assert.match(result.error, /Could not confirm/);
  });
});

describe("paid path must not keep an overdue customer online", () => {
  it("does not treat an overdue unpaid balance as a paid extend case", () => {
    // Paid coverage only sees settlements; with no payment it must skip.
    const plan = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: WRONG_TISP_DUE,
      packagePrice: 3900,
      paymentFrequency: "monthly",
      settlements: [],
      currentInvoiceSettled: false,
      today: TODAY,
    });
    assert.equal(plan.action, "skip");
    assert.equal(plan.reason, "no_covering_payment");
  });

  it("never re-extends from an old payment while Books still has overdue (Karim)", () => {
    // Historical package payment would otherwise push due to mid-December.
    const wouldExtend = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: "2026-11-16",
      packagePrice: 7500,
      paymentFrequency: "monthly",
      settlements: [
        {
          amount: 7500,
          anchorDate: "2026-11-16",
          invoiceNumber: "INV-OLD-PAID",
          fromPayment: true,
          payments: [
            {
              paymentId: "PAY-OLD",
              amount: 7500,
              paymentDate: "2026-11-16",
              invoiceNumber: "INV-OLD-PAID",
            },
          ],
        },
      ],
      today: TODAY,
    });
    assert.equal(wouldExtend.action, "extend");
    assert.ok(wouldExtend.dueDate > TODAY);

    const blocked = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: "2026-11-16",
      packagePrice: 7500,
      paymentFrequency: "monthly",
      hasOverdueUnpaid: true,
      settlements: [
        {
          amount: 7500,
          anchorDate: "2026-11-16",
          invoiceNumber: "INV-OLD-PAID",
          fromPayment: true,
          payments: [
            {
              paymentId: "PAY-OLD",
              amount: 7500,
              paymentDate: "2026-11-16",
              invoiceNumber: "INV-OLD-PAID",
            },
          ],
        },
      ],
      today: TODAY,
    });
    assert.equal(blocked.action, "skip");
    assert.equal(blocked.reason, "overdue_unpaid");

    // After overdue cut local is Suspended — still must not reconnect.
    const reconnectBlocked = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Suspended",
      tispDueDate: "2026-10-16",
      packagePrice: 7500,
      paymentFrequency: "monthly",
      hasOverdueUnpaid: true,
      currentInvoiceSettled: true,
      settlements: [
        {
          amount: 7500,
          anchorDate: "2026-11-16",
          invoiceNumber: "INV-OLD-PAID",
          fromPayment: true,
          payments: [
            {
              paymentId: "PAY-OLD",
              amount: 7500,
              paymentDate: "2026-11-16",
              invoiceNumber: "INV-OLD-PAID",
            },
          ],
        },
      ],
      today: TODAY,
    });
    assert.equal(reconnectBlocked.action, "skip");
    assert.equal(reconnectBlocked.reason, "overdue_unpaid");
  });

  it("skips extend when TISP already covers a real payment period", () => {
    const plan = planPaidInvoiceCoverage({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: "2026-12-22",
      packagePrice: 3900,
      paymentFrequency: "monthly",
      settlements: [
        {
          amount: 3900,
          anchorDate: "2026-11-22",
          invoiceNumber: "INV-PAID",
          fromPayment: true,
          payments: [
            {
              paymentId: "PAY-1",
              amount: 3900,
              paymentDate: "2026-11-22",
              invoiceNumber: "INV-PAID",
            },
          ],
        },
      ],
      today: TODAY,
    });
    assert.equal(plan.action, "skip");
    assert.equal(plan.reason, "already_covered");
  });
});

describe("SetISPPayment cannot add an extra month for one settlement", () => {
  it("blocks Zoho after M-Pesa and M-Pesa after Zoho", () => {
    assert.equal(
      decideSkipSetIspPayment({
        sameRef: null,
        prior: { reference_id: "MPESA1", channel: "STK" },
        fromZoho: true,
      }).reason,
      "already_notified"
    );
    assert.equal(
      decideSkipSetIspPayment({
        sameRef: null,
        prior: { reference_id: "ZOHO-1", channel: "Zoho Books" },
        fromZoho: false,
      }).reason,
      "already_notified_by_zoho"
    );
    assert.equal(
      decideSkipSetIspPayment({
        sameRef: { reference_id: "MPESA1" },
        prior: null,
        fromZoho: false,
      }).reason,
      "duplicate_trans_id"
    );
  });

  it("still allows the first M-Pesa notify", () => {
    assert.equal(
      decideSkipSetIspPayment({
        sameRef: null,
        prior: null,
        fromZoho: false,
      }).skip,
      false
    );
    assert.equal(isZohoPaymentSource("Zoho Books", "ZOHO-9"), true);
  });
});

describe("BillingCycle on create/update uses selected frequency", () => {
  it("maps yearly to Annually and sends it on SetClientDetails", () => {
    assert.equal(mapTispBillingCycle("yearly"), "Annually");
    assert.equal(mapTispBillingCycle("monthly"), "Monthly");
    assert.equal(mapTispBillingCycle("quarterly"), "Quarterly");
    assert.equal(mapTispBillingCycle("custom"), "Monthly");

    assert.equal(
      buildTispCreateClientPayload({ ...tispBase, paymentFrequency: "monthly" })
        .BillingCycle,
      "Monthly"
    );
    assert.equal(
      buildTispUpdateClientDetailsPayload({
        ...tispBase,
        paymentFrequency: "yearly",
      }).BillingCycle,
      "Annually"
    );
  });
});

describe("deploy remediation gate", () => {
  it("re-runs after deploy until completedAt is stored", () => {
    assert.equal(
      remediationAlreadyDone(
        { version: "force-cut-2026-11-26-v7", queuedAt: TODAY },
        "force-cut-2026-11-26-v7"
      ),
      false
    );
    assert.equal(
      remediationAlreadyDone(
        {
          version: "force-cut-2026-11-26-v7",
          completedAt: `${TODAY}T10:00:00.000Z`,
          disconnected: 12,
        },
        "force-cut-2026-11-26-v7"
      ),
      true
    );
    assert.equal(
      remediationAlreadyDone(
        {
          version: "force-cut-2026-11-26-v6",
          completedAt: `${TODAY}T10:00:00.000Z`,
        },
        "force-cut-2026-11-26-v7"
      ),
      false
    );
  });
});

describe("alignCustomerFromLiveBilling skip paths", () => {
  it("skips when there is no overdue invoice or the customer is B2B", async () => {
    const {
      alignCustomerFromLiveBilling,
    } = require("../../api/services/overdueTispEnforcement");

    const none = await alignCustomerFromLiveBilling({
      customerId: 1,
      customer: {
        status: "active",
        customerType: "C2B",
        customerNumber: "AZE-11S-E",
        subscriptionStatus: "Active",
      },
      invoices: [],
      tispDueDate: WRONG_TISP_DUE,
      today: TODAY,
    });
    assert.equal(none.reason, "no_overdue");

    const b2b = await alignCustomerFromLiveBilling({
      customerId: 1,
      customer: {
        status: "active",
        customerType: "B2B",
        customerNumber: "AZEB-11S-E",
      },
      invoices: [
        {
          invoiceNumber: "INV-1",
          dueDate: INVOICE_DUE,
          balanceDue: 3900,
          status: "overdue",
        },
      ],
      tispDueDate: WRONG_TISP_DUE,
      today: TODAY,
    });
    assert.equal(b2b.reason, "b2b");
  });

  it("forces local Suspended when TISP is already aligned but dashboard is Active", () => {
    const {
      needsLocalSuspendForOverdueSkip,
    } = require("../../api/services/overdueTispEnforcement");
    const { planOverdueTispAction } = require("../../api/utils/overdueTispDueDate");

    const plan = planOverdueTispAction({
      accountStatus: "active",
      subscriptionStatus: "Active",
      customerType: "C2B",
      tispDueDate: INVOICE_DUE,
      invoiceDueDate: INVOICE_DUE,
      today: TODAY,
    });
    assert.equal(plan.action, "skip");
    assert.equal(plan.reason, "already_aligned");
    assert.equal(
      needsLocalSuspendForOverdueSkip({
        reason: plan.reason,
        subscriptionStatus: "Active",
        accountStatus: "active",
      }),
      true
    );
    assert.equal(
      needsLocalSuspendForOverdueSkip({
        reason: plan.reason,
        subscriptionStatus: "Suspended",
        accountStatus: "active",
      }),
      false
    );
  });
});

describe("full Suraj alignment walkthrough", () => {
  it("retries Zoho invoice due until TISP matches it and service is cut", () => {
    const plan = planOverdueTispAction({
      accountStatus: "active",
      subscriptionStatus: "Active",
      customerType: "C2B",
      tispDueDate: WRONG_TISP_DUE,
      invoiceDueDate: INVOICE_DUE,
      today: TODAY,
    });
    assert.equal(plan.action, "align");

    let liveDue = WRONG_TISP_DUE;
    let invoiceAttempts = 0;
    const pushes = [];

    for (let step = 0; step < 5; step += 1) {
      const next = planOverdueAlignPush({
        invoiceDueDate: plan.dueDate,
        today: TODAY,
        invoiceAttempts,
        liveDue: pushes.length ? liveDue : null,
      });
      if (next.action === "done") break;
      assert.equal(next.action, "push");
      assert.equal(next.dueDate, INVOICE_DUE);
      pushes.push(next);
      invoiceAttempts += 1;
      // TISP keeps the wrong future due twice, then accepts Zoho due.
      liveDue = invoiceAttempts >= 3 ? INVOICE_DUE : WRONG_TISP_DUE;
      if (liveDue === INVOICE_DUE) break;
    }

    assert.equal(pushes.length, 3);
    assert.ok(pushes.every((row) => row.dueDate === INVOICE_DUE));

    const evaluated = evaluateOverdueAlignResult({
      liveDue,
      today: TODAY,
      invoiceDueDate: plan.dueDate,
    });
    assert.equal(evaluated.ok, true);
    assert.equal(evaluated.snapshotDue, INVOICE_DUE);
    assert.equal(evaluated.liveDue, INVOICE_DUE);
    assert.equal(isConnectedOnTisp(evaluated.liveDue, TODAY), false);
  });
});
