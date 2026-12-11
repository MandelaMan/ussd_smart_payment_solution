const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  DEFAULT_MPESA_DEPOSIT_ACCOUNT_NAME,
  mpesaDepositLookupOptions,
} = require("../../api/utils/zohoDepositAccount");
const {
  resolveDepositAccountId,
  recordMpesaDepositPayment,
  repairPaystackMpesaDeposits,
  customerPaymentDepositPayload,
  mpesaPaymentDescription,
} = require("../../api/utils/mpesaZohoDepositFlow");

const PAYBILL = {
  account_id: "acc-mpesa",
  account_name: "MPESA PAYBILL NO 4185091",
  account_number: "4185091",
};
const PAYSTACK = {
  account_id: "acc-paystack",
  account_name: "Paystack Funds",
};

const lookupOpts = mpesaDepositLookupOptions({
  ZOHO_MPESA_ACCOUNT_ID: "",
  ZOHO_MPESA_DEPOSIT_ACCOUNT_NAME: "",
  ZOHO_MPESA_PAYBILL: "",
});

function fakeZoho(handlers) {
  const calls = [];
  async function callZoho(endpoint, method = "GET", data = null, params = {}) {
    calls.push({ endpoint, method, data, params });
    const key = `${method} ${endpoint}`;
    const handler = handlers[key];
    if (!handler) throw new Error(`no fake Zoho handler for ${key}`);
    return handler({ data, params, calls });
  }
  return { callZoho, calls };
}

describe("M-Pesa Zoho deposit flow", () => {
  it("resolves the paybill from the payment edit page when bank accounts are forbidden", async () => {
    const zoho = fakeZoho({
      "GET customerpayments/editpage": async () => ({
        deposit_to_account_list: [PAYSTACK, PAYBILL],
      }),
      "GET bankaccounts": async () => {
        throw new Error("You are not authorized to perform this operation");
      },
    });

    const resolved = await resolveDepositAccountId({
      callZoho: zoho.callZoho,
      opts: lookupOpts,
      now: 1_000,
      cache: { id: null, expiresAt: 0 },
      cacheMs: 60_000,
    });

    assert.equal(resolved.accountId, "acc-mpesa");
    assert.equal(
      resolved.accounts.find((account) => account.account_id === resolved.accountId)
        .account_name,
      DEFAULT_MPESA_DEPOSIT_ACCOUNT_NAME
    );
    assert.deepEqual(
      zoho.calls.map((call) => call.endpoint),
      ["customerpayments/editpage"]
    );
  });

  it("posts an M-Pesa C2B receipt to the paybill and moves it if Zoho stored Paystack Funds", async () => {
    const updates = [];
    let created = null;

    const payment = await recordMpesaDepositPayment({
      resolveAccountId: async () => "acc-mpesa",
      markPaid: async (body) => {
        created = body;
        return {
          payment_id: "pay-1426",
          customer_id: "cust-et-g403",
          payment_mode: body.payment_mode || "Mobile Money",
          amount: body.amount,
          date: "2026-11-01",
          reference_number: body.reference_number,
          description: body.description,
          account_id: "acc-paystack",
          account_name: "Paystack Funds",
          location_id: "loc-internet",
          invoices: body.invoices,
        };
      },
      updatePayment: async (paymentId, payload) => {
        updates.push({ paymentId, payload });
        return {
          payment_id: paymentId,
          ...payload,
          account_name: "MPESA PAYBILL NO 4185091",
        };
      },
      paymentMode: "Mobile Money",
      invoice_id: "inv-848",
      customer_id: "cust-et-g403",
      paymentAmount: 3900,
      amountApplied: 3900,
      invoices: [{ invoice_id: "inv-848", amount_applied: 3900 }],
      transactionId: "UK1100AHUO",
      source: "C2B",
    });

    assert.equal(
      created.description,
      mpesaPaymentDescription("C2B", "UK1100AHUO")
    );
    assert.equal(created.account_id, "acc-mpesa");
    assert.equal(created.reference_number, "UK1100AHUO");
    assert.equal(created.amount, 3900);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].paymentId, "pay-1426");
    assert.equal(updates[0].payload.account_id, "acc-mpesa");
    assert.equal(updates[0].payload.description, "M-Pesa C2B UK1100AHUO");
    assert.equal(updates[0].payload.location_id, "loc-internet");
    assert.deepEqual(updates[0].payload.invoices, [
      { invoice_id: "inv-848", amount_applied: 3900 },
    ]);
    assert.equal(payment.account_id, "acc-mpesa");
    assert.equal(payment.account_name, "MPESA PAYBILL NO 4185091");
  });

  it("keeps the existing invoice allocation id when changing the deposit account", () => {
    const payload = customerPaymentDepositPayload(
      {
        customer_id: "cust-et-g403",
        payment_mode: "Mobile Money",
        amount: 3900,
        date: "2026-11-01",
        description: "M-Pesa C2B UK1100AHUO",
        reference_number: "UK1100AHUO",
        invoices: [
          {
            invoice_id: "inv-848",
            invoice_payment_id: "alloc-848",
            amount_applied: 3900,
            tax_amount_withheld: 0,
            balance: 0,
          },
        ],
      },
      "acc-mpesa",
      "Mobile Money"
    );
    assert.deepEqual(payload.invoices, [
      {
        invoice_id: "inv-848",
        amount_applied: 3900,
        invoice_payment_id: "alloc-848",
        tax_amount_withheld: 0,
      },
    ]);
  });

  it("sends the invoice location with the M-Pesa receipt", async () => {
    let created = null;
    await recordMpesaDepositPayment({
      resolveAccountId: async () => "acc-mpesa",
      markPaid: async (body) => {
        created = body;
        return {
          payment_id: "pay-loc",
          account_id: "acc-mpesa",
          customer_id: body.customer_id,
          amount: body.amount,
          invoices: body.invoices,
          location_id: body.location_id,
        };
      },
      updatePayment: async () => {
        throw new Error("should not move a payment already on the paybill");
      },
      paymentMode: "Mobile Money",
      invoice_id: "inv-848",
      customer_id: "cust-et-g403",
      paymentAmount: 3900,
      amountApplied: 3900,
      invoices: [{ invoice_id: "inv-848", amount_applied: 3900 }],
      transactionId: "UK1100AHUO",
      source: "C2B",
      location_id: "loc-internet",
    });
    assert.equal(created.location_id, "loc-internet");
    assert.equal(created.account_id, "acc-mpesa");
    assert.equal(created.amount, 3900);
    assert.deepEqual(created.invoices, [
      { invoice_id: "inv-848", amount_applied: 3900 },
    ]);
  });

  it("does not create a Zoho payment when the paybill account cannot be resolved", async () => {
    let posted = false;
    const zoho = fakeZoho({
      "GET customerpayments/editpage": async () => {
        throw new Error("not authorized");
      },
      "GET bankaccounts": async () => {
        throw new Error("not authorized");
      },
      "GET chartofaccounts": async () => ({
        chartofaccounts: [PAYSTACK],
        page_context: { has_more_page: false },
      }),
    });
    const resolved = await resolveDepositAccountId({
      callZoho: zoho.callZoho,
      opts: lookupOpts,
      now: 1_000,
      cache: { id: null, expiresAt: 0 },
      cacheMs: 60_000,
    });

    const result = await recordMpesaDepositPayment({
      resolveAccountId: async () => resolved.accountId,
      markPaid: async () => {
        posted = true;
        return { payment_id: "should-not-exist" };
      },
      updatePayment: async () => {
        throw new Error("should not update");
      },
      paymentMode: "Mobile Money",
      invoice_id: "inv-848",
      customer_id: "cust-et-g403",
      paymentAmount: 3900,
      amountApplied: 3900,
      transactionId: "UK1100AHUO",
      source: "C2B",
    });

    assert.equal(resolved.accountId, null);
    assert.equal(posted, false);
    assert.equal(result.reason, "mpesa_deposit_account_unresolved");
    assert.ok(
      zoho.calls.some((call) => call.endpoint === "chartofaccounts")
    );
  });

  it("moves an existing M-Pesa receipt off Paystack Funds and leaves a Paystack checkout", async () => {
    const updates = [];
    const mpesaReceipt = {
      payment_id: "pay-1426",
      customer_id: "cust-et-g403",
      payment_mode: "Mobile Money",
      amount: 3900,
      date: "2026-11-01",
      reference_number: "UK1100AHUO",
      description: "M-Pesa C2B UK1100AHUO",
      account_id: "acc-paystack",
      account_name: "Paystack Funds",
      invoices: [{ invoice_id: "inv-848", amount_applied: 3900 }],
    };
    const paystackCheckout = {
      payment_id: "pay-card",
      description: "Paystack checkout",
      account_id: "acc-paystack",
      account_name: "Paystack Funds",
      amount: 1000,
    };

    const first = await repairPaystackMpesaDeposits({
      now: 5_000,
      cleanUntil: 0,
      cooldownMs: 60_000,
      maxPages: 3,
      maxUpdates: 40,
      resolveAccountId: async () => "acc-mpesa",
      searchPage: async () => ({
        customerpayments: [mpesaReceipt, paystackCheckout],
        page_context: { has_more_page: false },
      }),
      getPayment: async (paymentId) =>
        paymentId === "pay-1426" ? mpesaReceipt : null,
      updatePayment: async (paymentId, payload) => {
        updates.push({ paymentId, payload });
        return { payment_id: paymentId, ...payload };
      },
      paymentMode: "Mobile Money",
    });

    assert.equal(first.updated, 1);
    assert.equal(first.candidates, 1);
    assert.equal(updates.length, 1);
    assert.equal(updates[0].paymentId, "pay-1426");
    assert.equal(updates[0].payload.account_id, "acc-mpesa");
    assert.equal(updates[0].payload.description, "M-Pesa C2B UK1100AHUO");

    const second = await repairPaystackMpesaDeposits({
      now: 5_100,
      cleanUntil: first.cleanUntil,
      cooldownMs: 60_000,
      maxPages: 3,
      maxUpdates: 40,
      resolveAccountId: async () => {
        throw new Error("should not look up during cooldown");
      },
      searchPage: async () => {
        throw new Error("should not search during cooldown");
      },
      getPayment: async () => null,
      updatePayment: async () => {
        throw new Error("should not update during cooldown");
      },
      paymentMode: "Mobile Money",
    });
    assert.equal(second.skipped, true);
    assert.equal(second.updated, 0);
  });
});
