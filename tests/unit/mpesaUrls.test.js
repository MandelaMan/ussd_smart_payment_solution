const { describe, it, beforeEach, afterEach } = require("node:test");
const { assert } = require("../helpers");
const {
  PRODUCTION_URLS,
  SANDBOX_URLS,
  getMpesaUrls,
  normalizeTokenUrl,
  findMpesaUrlMismatches,
  resolveMpesaEnvironment,
} = require("../../api/utils/mpesaUrls");

const KEYS = [
  "MPESA_ENV",
  "TOKEN_URL",
  "STK_PUSH_ENDPOINT",
  "MPESA_C2B_REGISTER_URL",
  "MPESA_C2B_V1_REGISTER_URL",
  "MPESA_C2B_V2_REGISTER_URL",
  "MPESA_C2B_SIMULATE_URL",
  "MPESA_B2C_ENDPOINT",
  "MPESA_STK_QUERY_URL",
  "MPESA_TRANSACTION_STATUS_URL",
  "MPESA_ACCOUNT_BALANCE_URL",
  "MPESA_REVERSAL_URL",
  "MPESA_B2B_ENDPOINT",
  "MPESA_QR_CODE_URL",
];

describe("M-Pesa Daraja URL resolution", () => {
  const original = {};

  beforeEach(() => {
    for (const key of KEYS) {
      original[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of KEYS) {
      if (original[key] == null) delete process.env[key];
      else process.env[key] = original[key];
    }
  });

  it("defaults to sandbox hosts when no live Daraja URL is set", () => {
    assert.equal(resolveMpesaEnvironment(), "sandbox");
    const urls = getMpesaUrls();
    assert.equal(urls.token, SANDBOX_URLS.token);
    assert.equal(urls.stkPush, SANDBOX_URLS.stkPush);
    assert.equal(urls.c2bRegister, SANDBOX_URLS.c2bV1Register);
    assert.equal(urls.b2c, SANDBOX_URLS.b2c);
  });

  it("uses every official production URL when MPESA_ENV=production", () => {
    process.env.MPESA_ENV = "production";
    const urls = getMpesaUrls();
    assert.equal(urls.environment, "production");
    assert.equal(urls.token, PRODUCTION_URLS.token);
    assert.equal(urls.stkPush, PRODUCTION_URLS.stkPush);
    assert.equal(urls.stkPushQuery, PRODUCTION_URLS.stkPushQuery);
    assert.equal(urls.c2bRegister, PRODUCTION_URLS.c2bV2Register);
    assert.equal(urls.c2bV1Register, PRODUCTION_URLS.c2bV1Register);
    assert.equal(urls.transactionStatus, PRODUCTION_URLS.transactionStatus);
    assert.equal(urls.accountBalance, PRODUCTION_URLS.accountBalance);
    assert.equal(urls.reversal, PRODUCTION_URLS.reversal);
    assert.equal(urls.b2c, PRODUCTION_URLS.b2c);
    assert.equal(urls.b2b, PRODUCTION_URLS.b2b);
    assert.equal(urls.qrCode, PRODUCTION_URLS.qrCode);
    assert.equal(urls.billManagerOptIn, PRODUCTION_URLS.billManagerOptIn);
    assert.equal(urls.billManagerSingleInvoicing, PRODUCTION_URLS.billManagerSingleInvoicing);
    assert.equal(urls.billManagerBulkInvoicing, PRODUCTION_URLS.billManagerBulkInvoicing);
    assert.equal(urls.billManagerReconciliation, PRODUCTION_URLS.billManagerReconciliation);
    assert.equal(urls.billManagerCancelSingle, PRODUCTION_URLS.billManagerCancelSingle);
    assert.equal(urls.billManagerCancelBulk, PRODUCTION_URLS.billManagerCancelBulk);
    assert.equal(urls.billManagerChangeOptIn, PRODUCTION_URLS.billManagerChangeOptIn);
    assert.equal(urls.billManagerChangeInvoice, PRODUCTION_URLS.billManagerChangeInvoice);
    assert.equal(urls.billManagerChangeInvoices, PRODUCTION_URLS.billManagerChangeInvoices);
    assert.equal(urls.c2bSimulate, "");
    assert.deepEqual(findMpesaUrlMismatches(urls), []);
  });

  it("treats a live TOKEN_URL as production even without MPESA_ENV", () => {
    process.env.TOKEN_URL = "https://api.safaricom.co.ke/oauth/v1/generate";
    const urls = getMpesaUrls();
    assert.equal(urls.environment, "production");
    assert.equal(
      urls.token,
      "https://api.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials"
    );
    assert.equal(urls.stkPush, PRODUCTION_URLS.stkPush);
    assert.equal(urls.c2bRegister, PRODUCTION_URLS.c2bV2Register);
  });

  it("adds grant_type when the OAuth URL is missing it", () => {
    assert.equal(
      normalizeTokenUrl("https://api.safaricom.co.ke/oauth/v1/generate"),
      "https://api.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials"
    );
  });

  it("flags mixed sandbox and production Daraja hosts", () => {
    process.env.MPESA_ENV = "production";
    process.env.STK_PUSH_ENDPOINT = SANDBOX_URLS.stkPush;
    const mismatches = findMpesaUrlMismatches();
    assert.equal(mismatches.length > 0, true);
    assert.match(mismatches.join(" "), /sandbox/);
  });
});
