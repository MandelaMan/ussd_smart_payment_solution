const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  pairConnectionCycles,
  mergeNearbyEvents,
} = require("../../api/services/connectionLogStore");
const { getReportDefinition, reportBelongsToModule } = require("../../api/services/reportStore");

describe("connection logs", () => {
  it("pairs a non-payment disconnect with the payment and later reconnect", () => {
    const cycles = pairConnectionCycles(
      [
        {
          eventType: "disconnect",
          notes: "Overdue invoice INV-100 due 2026-11-01. TISP DueDate set to Zoho invoice due date",
          createdAt: "2026-11-04T08:00:00.000Z",
        },
        {
          eventType: "customer_disconnected",
          title: "Suspend on TISP — overdue invoice",
          message: "ET-C201 · invoice INV-100 · Zoho invoice due 2026-11-01",
          createdAt: "2026-11-04T08:00:20.000Z",
        },
        {
          eventType: "reconnect",
          notes: "Reconnected after payment · invoice INV-100 · payment MPESA123",
          createdAt: "2026-11-06T10:15:00.000Z",
        },
      ],
      [
        {
          paidAt: "2026-11-06T09:40:00.000Z",
          amount: 2500,
          reference: "MPESA123",
          invoiceNumber: "INV-100",
          source: "mpesa",
        },
      ]
    );

    assert.equal(cycles.length, 1);
    assert.equal(cycles[0].disconnectReason, "non_payment");
    assert.equal(cycles[0].invoiceNumber, "INV-100");
    assert.equal(cycles[0].payment.reference, "MPESA123");
    assert.equal(cycles[0].reconnectedAt, "2026-11-06T10:15:00.000Z");
    assert.equal(cycles[0].confirmedNonPaymentThenPayment, true);
    assert.equal(cycles[0].finding, "Paid restore");
  });

  it("marks a customer still disconnected when no reconnect follows", () => {
    const cycles = pairConnectionCycles(
      [
        {
          eventType: "disconnect",
          notes: "Overdue invoice INV-200 due 2026-12-01",
          createdAt: "2026-12-03T07:00:00.000Z",
        },
      ],
      []
    );
    assert.equal(cycles.length, 1);
    assert.equal(cycles[0].stillDisconnected, true);
    assert.equal(cycles[0].confirmedNonPaymentThenPayment, false);
    assert.equal(cycles[0].finding, "Still disconnected, unpaid");
  });

  it("treats a later Active status as a restore when older logs never stored the reconnect", () => {
    const cycles = pairConnectionCycles(
      [
        {
          eventType: "disconnect",
          notes: "Overdue invoice INV-300 due 2026-09-03",
          createdAt: "2026-11-17T08:44:01.000Z",
        },
      ],
      [
        {
          paidAt: "2026-11-20T09:00:00.000Z",
          amount: 5900,
          reference: "ENKCP300",
          source: "zoho",
        },
      ],
      { currentStatus: "Active" }
    );
    assert.equal(cycles[0].stillDisconnected, false);
    assert.equal(cycles[0].reconnectInferred, true);
    assert.equal(cycles[0].reconnectedAt, null);
    assert.equal(cycles[0].confirmedNonPaymentThenPayment, true);
    assert.equal(cycles[0].finding, "Paid restore");
  });

  it("closes an earlier disconnect when a later disconnect shows service had been restored", () => {
    const cycles = pairConnectionCycles(
      [
        {
          eventType: "disconnect",
          notes: "Overdue invoice INV-1 due 2026-09-01",
          createdAt: "2026-11-10T09:00:00.000Z",
        },
        {
          eventType: "disconnect",
          notes: "Overdue invoice INV-1 due 2026-09-01",
          createdAt: "2026-11-17T09:00:00.000Z",
        },
      ],
      [],
      { currentStatus: "Suspended" }
    );
    assert.equal(cycles.length, 2);
    assert.equal(cycles[0].stillDisconnected, true);
    assert.equal(cycles[1].reconnectInferred, true);
    assert.equal(cycles[1].stillDisconnected, false);
    assert.equal(cycles[1].finding, "Restored before later cut, unpaid");
  });

  it("does not treat a staff disconnect as a non-payment cut", () => {
    const cycles = pairConnectionCycles(
      [
        {
          eventType: "disconnect",
          notes: "Disconnected on TISP (due date set to today)",
          createdAt: "2026-12-10T11:00:00.000Z",
        },
        {
          eventType: "reconnect",
          notes: "Reconnected after billing-gap restore. TISP due 2027-01-10",
          createdAt: "2026-12-12T11:00:00.000Z",
        },
      ],
      [
        {
          paidAt: "2026-12-12T09:00:00.000Z",
          amount: 2500,
          reference: "QWE123",
          source: "mpesa",
        },
      ]
    );
    assert.equal(cycles[0].disconnectReason, "staff");
    assert.equal(cycles[0].confirmedNonPaymentThenPayment, false);
  });

  it("merges the local disconnect event with the activity log written at the same time", () => {
    const merged = mergeNearbyEvents([
      {
        eventType: "disconnect",
        notes: "Overdue invoice INV-9 due 2026-10-01",
        createdAt: "2026-10-02T06:00:00.000Z",
      },
      {
        eventType: "customer_disconnected",
        title: "Suspend on TISP — overdue invoice",
        message: "ET-A10 · invoice INV-9",
        createdAt: "2026-10-02T06:00:40.000Z",
      },
    ]);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].kind, "disconnect");
    assert.equal(merged[0].invoiceNumber, "INV-9");
  });

  it("exposes a customer report that can be searched by apartment or number", () => {
    const def = getReportDefinition("reconnection-report");
    assert.ok(def);
    assert.equal(def.available, undefined);
    assert.equal(def.searchFilter, true);
    assert.equal(def.dateFilter, true);
    assert.equal(def.defaultDateSpan, "all");
    assert.equal(reportBelongsToModule(def, "customers"), true);
  });
});
