const { describe, it, beforeEach, afterEach } = require("node:test");
const { assert } = require("../helpers");
const { getMpesaAllowedIps } = require("../../api/middleware/webhookVerify");
const { storedMpesaPhone } = require("../../api/services/transactionStore");

describe("M-Pesa callback allowlist and hashed MSISDN storage", () => {
  const originalAllowlist = process.env.MPESA_CALLBACK_IP_ALLOWLIST;

  beforeEach(() => {
    delete process.env.MPESA_CALLBACK_IP_ALLOWLIST;
  });

  afterEach(() => {
    if (originalAllowlist == null) delete process.env.MPESA_CALLBACK_IP_ALLOWLIST;
    else process.env.MPESA_CALLBACK_IP_ALLOWLIST = originalAllowlist;
  });

  it("allows the Safaricom callback IPs seen on live paybill traffic", () => {
    const allowed = getMpesaAllowedIps();
    for (const ip of [
      "196.201.214.200",
      "196.201.213.44",
      "196.201.212.129",
    ]) {
      assert.equal(allowed.includes(ip), true, ip);
    }
  });

  it("keeps a 64-character hashed MSISDN instead of dropping the receipt", () => {
    const hashed =
      "d5ee283ae8532367627dca3191f238d8105bd4cbd5f4718c4948a110c1a22711";
    assert.equal(hashed.length, 64);
    assert.equal(storedMpesaPhone(hashed), hashed);
    assert.equal(storedMpesaPhone("254712345678"), "254712345678");
  });
});
