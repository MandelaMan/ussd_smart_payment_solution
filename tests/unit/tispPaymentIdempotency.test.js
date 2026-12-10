/**
 * SetISPPayment must not run twice for the same settlement (extra BillingCycle).
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  decideSkipSetIspPayment,
  isZohoPaymentSource,
} = require("../../api/utils/tispPaymentIdempotency");

describe("tispPaymentIdempotency", () => {
  it("detects Zoho webhook sources and ZOHO- references", () => {
    assert.equal(isZohoPaymentSource("Zoho Books", "ZOHO-1"), true);
    assert.equal(isZohoPaymentSource("STK", "MPESA123"), false);
    assert.equal(isZohoPaymentSource("C2B", "ZOHO-99"), true);
  });

  it("skips exact TransID duplicates", () => {
    const result = decideSkipSetIspPayment({
      sameRef: { reference_id: "MPESA123", channel: "STK" },
      prior: null,
      fromZoho: false,
    });
    assert.equal(result.skip, true);
    assert.equal(result.reason, "duplicate_trans_id");
  });

  it("skips Zoho SetISPPayment when M-Pesa already succeeded", () => {
    const result = decideSkipSetIspPayment({
      sameRef: null,
      prior: { reference_id: "MPESA123", channel: "STK", amount: 3900 },
      fromZoho: true,
    });
    assert.equal(result.skip, true);
    assert.equal(result.reason, "already_notified");
  });

  it("skips M-Pesa when Zoho webhook already notified TISP first", () => {
    const result = decideSkipSetIspPayment({
      sameRef: null,
      prior: { reference_id: "ZOHO-999", channel: "Zoho Books", amount: 3900 },
      fromZoho: false,
    });
    assert.equal(result.skip, true);
    assert.equal(result.reason, "already_notified_by_zoho");
  });

  it("allows a fresh M-Pesa payment when nothing was posted recently", () => {
    const result = decideSkipSetIspPayment({
      sameRef: null,
      prior: null,
      fromZoho: false,
    });
    assert.equal(result.skip, false);
  });
});
