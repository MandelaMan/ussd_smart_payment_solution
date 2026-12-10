const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  tispReleaseUsername,
  selectInvoicesToRenumber,
} = require("../../api/utils/apartmentMoveSync");
const {
  appendIntegrationMoveChanges,
} = require("../../api/lib/activityChanges");

describe("apartment move downstream sync", () => {
  it("releases the live PPPoE username when TISP still has one", () => {
    assert.equal(
      tispReleaseUsername({
        livePppoe: "ET-401A",
        ipSetup: "STATIC",
        previousApartmentNumber: "401A",
        previousAccountNumber: "ET-401A",
      }),
      "ET-401A"
    );
  });

  it("releases the old apartment on static IP when Client Status has no PPPoE username", () => {
    assert.equal(
      tispReleaseUsername({
        livePppoe: "",
        ipSetup: "STATIC",
        previousApartmentNumber: "401A",
        previousAccountNumber: "ET-401A",
      }),
      "401A"
    );
  });

  it("releases the old account number on PPOE when Client Status has no username", () => {
    assert.equal(
      tispReleaseUsername({
        ipSetup: "PPOE",
        previousApartmentNumber: "401A",
        previousAccountNumber: "ET-401A",
      }),
      "ET-401A"
    );
  });

  it("renumbers only open invoices that still use the previous customer number", () => {
    const targets = selectInvoicesToRenumber(
      [
        {
          invoice_id: "open-1",
          status: "sent",
          reference_number: "ET-401A",
          balance: 1500,
        },
        {
          invoice_id: "paid-1",
          status: "paid",
          reference_number: "ET-401A",
          balance: 0,
        },
        {
          invoice_id: "other-1",
          status: "overdue",
          reference_number: "ET-999",
          balance: 500,
        },
        {
          invoice_id: "void-1",
          status: "void",
          reference_number: "ET-401A",
          balance: 500,
        },
      ],
      "et-401a",
      "ET-402B"
    );
    assert.equal(targets.length, 1);
    assert.equal(targets[0].invoiceId, "open-1");
    assert.equal(targets[0].referenceNumber, "ET-402B");
  });

  it("records TISP and Zoho audit rows, including a system that did not update", () => {
    const changes = appendIntegrationMoveChanges([], {
      previousNumber: "ET-401A",
      nextNumber: "ET-402B",
      tispApplied: false,
      zohoCompanyApplied: true,
      zohoRecurringApplied: true,
      invoicesUpdated: 2,
    });
    const byField = Object.fromEntries(changes.map((row) => [row.field, row]));
    assert.equal(byField.tispAccount.to, "ET-401A (not updated)");
    assert.equal(byField.zohoCompanyName.from, "ET-401A");
    assert.equal(byField.zohoCompanyName.to, "ET-402B");
    assert.equal(byField.zohoRecurringReference.to, "ET-402B");
    assert.equal(byField.zohoInvoiceReference.to, "ET-402B (2 open)");
  });

  it("omits Zoho rows when personal billing does not apply", () => {
    const changes = appendIntegrationMoveChanges([], {
      previousNumber: "ETB-401A",
      nextNumber: "ETB-402B",
      tispApplied: true,
      zohoCompanyApplied: null,
      zohoRecurringApplied: null,
    });
    assert.deepEqual(
      changes.map((row) => row.field),
      ["tispAccount"]
    );
    assert.equal(changes[0].to, "ETB-402B");
  });
});
