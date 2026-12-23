const { describe, it, beforeEach, afterEach } = require("node:test");
const { assert } = require("../helpers");
const {
  signInvoicePayToken,
  verifyInvoicePayToken,
  invoiceStkPayUrl,
  mergeInvoiceStkPayTerms,
  invoicePayPublicOrigin,
  invoicePayLinksMayStampZoho,
  invoicePayLinkCustomFields,
  invoiceCustomPayUrl,
} = require("../../api/utils/invoiceStkPayLink");

describe("invoice STK pay links", () => {
  const originalSecret = process.env.JWT_SECRET;
  const originalPayBase = process.env.MPESA_INVOICE_PAY_BASE_URL;
  const originalCallback = process.env.MPESA_CALLBACK_URL;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalAdminOrigin = process.env.ADMIN_ORIGIN;
  const originalStagingFlag = process.env.STAGING_STAFF_LOGIN;

  beforeEach(() => {
    process.env.JWT_SECRET = "test-secret-minimum-32-chars-long!!";
    process.env.MPESA_INVOICE_PAY_BASE_URL = "https://pay.example.test";
  });

  afterEach(() => {
    if (originalSecret == null) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = originalSecret;
    if (originalPayBase == null) delete process.env.MPESA_INVOICE_PAY_BASE_URL;
    else process.env.MPESA_INVOICE_PAY_BASE_URL = originalPayBase;
    if (originalCallback == null) delete process.env.MPESA_CALLBACK_URL;
    else process.env.MPESA_CALLBACK_URL = originalCallback;
    if (originalNodeEnv == null) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = originalNodeEnv;
    if (originalAdminOrigin == null) delete process.env.ADMIN_ORIGIN;
    else process.env.ADMIN_ORIGIN = originalAdminOrigin;
    if (originalStagingFlag == null) delete process.env.STAGING_STAFF_LOGIN;
    else process.env.STAGING_STAFF_LOGIN = originalStagingFlag;
  });

  it("signs and verifies an invoice token", () => {
    const token = signInvoicePayToken("6631333000014821308");
    assert.equal(verifyInvoicePayToken(token), "6631333000014821308");
    assert.equal(verifyInvoicePayToken(token + "x"), null);
    assert.equal(verifyInvoicePayToken("not-a-token"), null);
  });

  it("builds a public pay URL from the configured origin", () => {
    const url = invoiceStkPayUrl("inv-9");
    assert.equal(url.startsWith("https://pay.example.test/pay/mpesa/"), true);
    assert.equal(verifyInvoicePayToken(url.split("/").pop()), "inv-9");
  });

  it("uses the production app origin and ignores a local test tunnel", () => {
    process.env.MPESA_INVOICE_PAY_BASE_URL =
      "https://b135-41-90-136-37.ngrok-free.app";
    process.env.MPESA_CALLBACK_URL =
      "https://b135-41-90-136-37.ngrok-free.app/api/payment/callback";
    delete process.env.PRODUCTION_APP_ORIGIN;
    process.env.ADMIN_ORIGIN = "http://localhost:5173";
    assert.equal(invoicePayPublicOrigin(), "https://app.sulsolutions.biz");
  });

  it("lets only the live production app stamp customer invoice links", () => {
    process.env.NODE_ENV = "development";
    process.env.ADMIN_ORIGIN = "http://localhost:5173";
    process.env.MPESA_INVOICE_PAY_BASE_URL = "https://app.sulsolutions.biz";
    delete process.env.STAGING_STAFF_LOGIN;
    assert.equal(invoicePayLinksMayStampZoho(), false);

    process.env.NODE_ENV = "production";
    process.env.ADMIN_ORIGIN = "https://staging-app.sulsolutions.biz";
    process.env.STAGING_STAFF_LOGIN = "admin-only";
    assert.equal(invoicePayLinksMayStampZoho(), false);

    process.env.NODE_ENV = "production";
    process.env.ADMIN_ORIGIN = "https://app.sulsolutions.biz";
    delete process.env.STAGING_STAFF_LOGIN;
    process.env.MPESA_INVOICE_PAY_BASE_URL = "https://app.sulsolutions.biz";
    assert.equal(invoicePayLinksMayStampZoho(), true);
  });

  it("builds the Zoho custom field payload for the PDF pay link", () => {
    const fields = invoicePayLinkCustomFields("inv-9");
    assert.equal(fields[0].api_name, "cf_m_pesa_pay_link");
    assert.equal(fields[0].value.startsWith("https://pay.example.test/pay/mpesa/"), true);
    assert.equal(
      invoiceCustomPayUrl({ custom_field_hash: { cf_m_pesa_pay_link: fields[0].value } }),
      fields[0].value
    );
  });

  it("writes the pay URL into invoice terms without duplicating it", () => {
    const first = mergeInvoiceStkPayTerms("Net 7", "inv-9");
    assert.equal(first.includes("Net 7"), true);
    assert.equal(first.includes("/pay/mpesa/"), true);
    const second = mergeInvoiceStkPayTerms(first, "inv-9");
    assert.equal(second, first);
  });
});
