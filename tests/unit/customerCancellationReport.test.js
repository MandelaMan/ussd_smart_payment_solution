const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  getReportDefinition,
  isPartnerReport,
  resolveMoveOutReason,
} = require("../../api/services/reportStore");

describe("customer cancellation report", () => {
  it("is a dated customer report available to partners", () => {
    const def = getReportDefinition("customer-cancellation");
    assert.ok(def);
    assert.equal(def.title, "Customer Cancellation Report");
    assert.equal(def.family, "Customer");
    assert.equal(def.dateFilter, true);
    assert.equal(def.available, undefined);
    assert.equal(isPartnerReport("customer-cancellation", "investor"), true);
    assert.equal(isPartnerReport("customer-cancellation", "dstv"), false);
    assert.equal(isPartnerReport("customer-cancellation", "internet"), false);
    assert.equal(isPartnerReport("dstv-iuc-roster", "dstv"), true);
    assert.equal(isPartnerReport("pop-cam-cards", "dstv"), true);
    assert.equal(isPartnerReport("dstv-customers-by-pop-building", "dstv"), true);
    assert.equal(isPartnerReport("active-customers", "dstv"), true);
    assert.equal(isPartnerReport("package-distribution", "dstv"), true);
    assert.equal(isPartnerReport("dstv-customers-by-pop-building", "internet"), false);
    assert.equal(isPartnerReport("dstv-iuc-roster", "internet"), false);
    // Internal / finance reports must stay out of the DSTV partner catalog.
    assert.equal(isPartnerReport("revenue-summary", "dstv"), false);
    assert.equal(isPartnerReport("collection-efficiency", "dstv"), false);
    assert.equal(isPartnerReport("expected-collections", "dstv"), false);
    assert.equal(isPartnerReport("upcoming-invoices", "dstv"), false);
    assert.equal(isPartnerReport("building-occupancy", "dstv"), false);
    assert.equal(isPartnerReport("subscriber-census", "dstv"), false);
    assert.equal(isPartnerReport("customers-by-pop-package", "dstv"), false);
    assert.equal(isPartnerReport("new-subscribers", "dstv"), false);
    assert.equal(isPartnerReport("churn-analysis", "dstv"), false);
    assert.equal(isPartnerReport("monthly-payment-churn", "dstv"), false);
  });

  it("uses the stored cancellation reason as the move-out reason", () => {
    assert.equal(
      resolveMoveOutReason("Moved out", "Reason: switched provider"),
      "Moved out"
    );
  });

  it("reads the move-out reason from older cancellation notes", () => {
    assert.equal(
      resolveMoveOutReason(
        "",
        "Reason: Relocated to another city · ONU collected: 2026-09-01"
      ),
      "Relocated to another city"
    );
    assert.equal(resolveMoveOutReason(null, "   "), "");
    assert.equal(resolveMoveOutReason("", "Customer requested disconnect"), "Customer requested disconnect");
  });
});
