const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  RECONCILIATION_NOTICE_EMAIL,
  DIGITAL_MARKETING_NOTICE_EMAIL,
  noticeCcAddress,
  buildNoticeTable,
} = require("../../api/services/internalNoticeEmail");

describe("reconciliation notices", () => {
  it("sends the notice to IT only", () => {
    assert.equal(RECONCILIATION_NOTICE_EMAIL, "it@sulsolutions.biz");
  });

  it("copies the daily TISP findings to digital marketing", () => {
    assert.equal(DIGITAL_MARKETING_NOTICE_EMAIL, "digitalmarketing@sulsolutions.biz");
    assert.equal(noticeCcAddress([DIGITAL_MARKETING_NOTICE_EMAIL]), "digitalmarketing@sulsolutions.biz");
    assert.equal(noticeCcAddress([RECONCILIATION_NOTICE_EMAIL]), "");
  });

  it("keeps customer details in the internal table", () => {
    const html = buildNoticeTable([
      {
        customerNumber: "SKY-710",
        invoiceNumber: "INV000100",
        dueDate: "2026-03-14",
        detail: "Was still connected",
      },
    ]);
    assert.match(html, /SKY-710/);
    assert.match(html, /INV000100/);
    assert.doesNotMatch(html, /Payment/);
    assert.doesNotMatch(html, /@/);
  });

  it("lists the payment that extended service", () => {
    const html = buildNoticeTable([
      {
        customerNumber: "SKY-710",
        invoiceNumber: "INV-Y",
        payment: "PAY-Y · MPESA-Y · KES 30,000 · 2026-01-15",
        dueDate: "2027-01-15",
        detail: "Payment PAY-Y on invoice INV-Y. Customer was not emailed.",
      },
    ]);
    assert.match(html, /<th\b[^>]*>Payment<\/th>/);
    assert.match(html, /PAY-Y/);
    assert.match(html, /MPESA-Y/);
    assert.match(html, /KES 30,000/);
    assert.doesNotMatch(html, /@/);
  });
});