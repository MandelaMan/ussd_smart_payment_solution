const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  pickUnmatchedMpesaId,
  usableRecurringId,
} = require("../../api/utils/billingGapFixes");

describe("billing gap fix helpers", () => {
  it("picks the latest unallocated M-Pesa payment", () => {
    assert.equal(
      pickUnmatchedMpesaId([
        { id: 4, matchedToZoho: true },
        { id: 9, matchedToZoho: false },
      ]),
      9
    );
    assert.equal(pickUnmatchedMpesaId([{ id: 3, matchedToZoho: true }]), null);
    assert.equal(pickUnmatchedMpesaId([]), null);
  });

  it("ignores empty recurring invoice ids", () => {
    assert.equal(usableRecurringId(""), null);
    assert.equal(usableRecurringId("undefined"), null);
    assert.equal(usableRecurringId(" 8821 "), "8821");
  });
});
