const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  parseMpesaTransactionDate,
  mpesaPaidAt,
} = require("../../api/utils/mpesaTransactionDate");
const {
  invoicePaymentSnapshotUpdate,
} = require("../../api/repositories/integrationSnapshot.repository");

describe("M-Pesa transaction dates", () => {
  it("parses Daraja TransTime as Africa/Nairobi", () => {
    const parsed = parseMpesaTransactionDate("20261228115412");
    assert.equal(parsed.toISOString(), "2026-12-28T08:54:12.000Z");
  });

  it("falls back to created_at when the stored TransTime cannot be shown", () => {
    assert.equal(
      mpesaPaidAt("20261228115412", "2026-12-28T08:54:12.000Z"),
      "2026-12-28T08:54:12.000Z"
    );
    assert.equal(
      mpesaPaidAt(null, new Date("2026-12-28T08:54:12.000Z")),
      "2026-12-28T08:54:12.000Z"
    );
  });
});

describe("Zoho payment snapshot update", () => {
  it("binds paid status and a numeric balance in column order", () => {
    const update = invoicePaymentSnapshotUpdate(0);
    assert.deepEqual(update.sets, [
      "status = ?",
      "balance_due = ?",
      "synced_at = NOW()",
    ]);
    assert.deepEqual(update.params, ["paid", 0]);
  });

  it("binds partially_paid before the remaining balance", () => {
    const update = invoicePaymentSnapshotUpdate(1500);
    assert.deepEqual(update.params, ["partially_paid", 1500]);
  });
});
