const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  selectReinstateInvoice,
  reinstateBillingNote,
} = require("../../api/utils/reinstateBilling");

const customer = { customerType: "C2B" };

describe("reinstate billing from Zoho", () => {
  it("keeps the latest open invoice and does not ask for a new one", () => {
    const selection = selectReinstateInvoice(
      [
        { invoice_number: "OLD", status: "overdue", balance: 100, due_date: "2026-10-01" },
        { invoice_number: "NEW", status: "sent", balance: 2500, due_date: "2026-12-10" },
        { invoice_number: "PAID", status: "paid", balance: 0, due_date: "2026-11-01" },
      ],
      customer
    );
    assert.equal(selection.needsNewInvoice, false);
    assert.equal(selection.dueDate, "2026-12-10");
    assert.equal(selection.invoice.invoice_number, "NEW");
    assert.equal(selection.openInvoiceCount, 2);
    assert.match(reinstateBillingNote(selection), /NEW/);
  });

  it("asks for a new invoice when every Zoho invoice is paid or void", () => {
    const selection = selectReinstateInvoice(
      [
        { invoice_number: "PAID", status: "paid", balance: 0, due_date: "2026-11-01" },
        { invoice_number: "VOID", status: "void", balance: 100, due_date: "2026-12-01" },
      ],
      customer
    );
    assert.equal(selection.needsNewInvoice, true);
    assert.equal(selection.invoice, null);
    assert.match(selection.dueDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(reinstateBillingNote(selection), /no open invoice/i);
  });
});
