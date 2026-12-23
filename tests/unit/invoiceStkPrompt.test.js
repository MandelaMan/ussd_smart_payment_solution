const { describe, it, beforeEach, afterEach } = require("node:test");
const { assert } = require("../helpers");
const {
  toMpesaMsisdn,
  formatLocalMpesaPhone,
  maskMpesaPhone,
  resolveInvoiceStkPhone,
  resolveCustomerInvoiceStkPhone,
} = require("../../api/utils/mpesaPhone");
const {
  canPromptInvoiceStk,
  findInvoiceById,
} = require("../../api/utils/invoiceStkEligibility");
const { stkAmountForInvoice } = require("../../api/utils/invoiceStkEligibility");

describe("M-Pesa phone normalization", () => {
  it("converts local 07 numbers to 2547 MSISDN", () => {
    assert.equal(toMpesaMsisdn("0701057515"), "254701057515");
    assert.equal(toMpesaMsisdn("+254701057515"), "254701057515");
    assert.equal(toMpesaMsisdn("254701057515"), "254701057515");
    assert.equal(formatLocalMpesaPhone("254701057515"), "0701057515");
    assert.equal(maskMpesaPhone("0701057515"), "0701***515");
    assert.equal(maskMpesaPhone("254737111115"), "0737***115");
  });

  it("rejects numbers that cannot receive STK", () => {
    assert.equal(toMpesaMsisdn(""), "");
    assert.equal(toMpesaMsisdn("12345"), "");
  });
});

describe("invoice STK test phone override", () => {
  const originals = {
    MPESA_INVOICE_STK_PHONE: process.env.MPESA_INVOICE_STK_PHONE,
    NODE_ENV: process.env.NODE_ENV,
    ADMIN_ORIGIN: process.env.ADMIN_ORIGIN,
    MYSQL_DATABASE: process.env.MYSQL_DATABASE,
    STAGING_STAFF_LOGIN: process.env.STAGING_STAFF_LOGIN,
    MPESA_INVOICE_PAY_BASE_URL: process.env.MPESA_INVOICE_PAY_BASE_URL,
    MPESA_CALLBACK_URL: process.env.MPESA_CALLBACK_URL,
  };

  afterEach(() => {
    for (const [key, value] of Object.entries(originals)) {
      if (value == null) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it("sends staging and local invoice prompts to 0701057515", () => {
    process.env.NODE_ENV = "development";
    process.env.ADMIN_ORIGIN = "http://localhost:5173";
    process.env.MPESA_INVOICE_STK_PHONE = "0701057515";
    const local = resolveInvoiceStkPhone("0712345678");
    assert.equal(local.testOverride, true);
    assert.equal(local.phone, "254701057515");
    assert.equal(local.localPhone, "0701057515");
    assert.equal(local.sourcePhone, "0712345678");

    process.env.NODE_ENV = "production";
    process.env.ADMIN_ORIGIN = "https://staging-app.sulsolutions.biz";
    process.env.MYSQL_DATABASE = "ussd_smart_payment_staging";
    delete process.env.MPESA_INVOICE_STK_PHONE;
    const staging = resolveInvoiceStkPhone("0712345678");
    assert.equal(staging.testOverride, true);
    assert.equal(staging.phone, "254701057515");
  });

  it("sends invoice pay links to the phone on record", () => {
    process.env.NODE_ENV = "development";
    process.env.MPESA_INVOICE_STK_PHONE = "0701057515";
    const resolved = resolveCustomerInvoiceStkPhone("0712345678");
    assert.equal(resolved.testOverride, false);
    assert.equal(resolved.phone, "254712345678");
    assert.equal(resolved.localPhone, "0712345678");
  });

  it("accepts a different Safaricom number for an invoice pay link", () => {
    const resolved = resolveCustomerInvoiceStkPhone("0112345678");
    assert.equal(resolved.phone, "254112345678");
    assert.equal(resolved.localPhone, "0112345678");
    assert.equal(resolveCustomerInvoiceStkPhone("12345").phone, "");
  });

  it("prompts the customer phone on production even if the test number is set", () => {
    process.env.NODE_ENV = "production";
    process.env.ADMIN_ORIGIN = "https://app.sulsolutions.biz";
    process.env.MYSQL_DATABASE = "ussd_smart_payment_solution";
    delete process.env.STAGING_STAFF_LOGIN;
    process.env.MPESA_INVOICE_PAY_BASE_URL = "https://app.sulsolutions.biz";
    process.env.MPESA_CALLBACK_URL = "https://app.sulsolutions.biz/api/payment/callback";
    process.env.MPESA_INVOICE_STK_PHONE = "0701057515";
    const resolved = resolveInvoiceStkPhone("0712345678");
    assert.equal(resolved.testOverride, false);
    assert.equal(resolved.phone, "254712345678");
    assert.equal(resolved.localPhone, "0712345678");
  });
});

describe("unpaid invoice STK eligibility", () => {
  it("allows sent and overdue invoices with a balance", () => {
    assert.equal(
      canPromptInvoiceStk({ status: "sent", balance: 1500 }),
      true
    );
    assert.equal(
      canPromptInvoiceStk({ status: "overdue", balanceDue: 200 }),
      true
    );
  });

  it("blocks paid, draft, and zero-balance invoices", () => {
    assert.equal(canPromptInvoiceStk({ status: "paid", balance: 0 }), false);
    assert.equal(canPromptInvoiceStk({ status: "draft", balance: 900 }), false);
    assert.equal(canPromptInvoiceStk({ status: "sent", balance: 0 }), false);
  });

  it("finds invoices by Zoho id", () => {
    const hit = findInvoiceById(
      [{ invoice_id: "inv-9", status: "sent", balance: 10 }],
      "inv-9"
    );
    assert.equal(hit?.invoice_id, "inv-9");
  });
});

describe("invoice STK amount", () => {
  const original = process.env.MPESA_STK_USE_LIVE_AMOUNT;

  beforeEach(() => {
    process.env.MPESA_STK_USE_LIVE_AMOUNT = "false";
  });

  afterEach(() => {
    if (original == null) delete process.env.MPESA_STK_USE_LIVE_AMOUNT;
    else process.env.MPESA_STK_USE_LIVE_AMOUNT = original;
  });

  it("requests the invoice balance so the customer only enters a PIN", () => {
    process.env.MPESA_STK_USE_LIVE_AMOUNT = "false";
    assert.equal(stkAmountForInvoice(2500), 2500);
    assert.equal(stkAmountForInvoice(2500.4), 2500);
  });
});
