const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  mapPaymentFrequencyToRecurrence,
  recurrenceMatches,
  recurrenceConflicts,
  normalizeRecurrenceFrequency,
  selectRecurringProfileToUpdate,
  selectProfilesForCustomer,
  profilesToReplaceForCustomer,
  selectRecurringProfilesToStop,
} = require("../../api/utils/zohoRecurrence");

describe("recurrenceMatches against Zoho payloads", () => {
  const monthly = mapPaymentFrequencyToRecurrence("monthly");
  const quarterly = mapPaymentFrequencyToRecurrence("quarterly");
  const yearly = mapPaymentFrequencyToRecurrence("yearly");

  it("treats Zoho list rows (no cadence fields) as a match so we update in place", () => {
    const listRow = {
      recurring_invoice_id: "ri-1",
      recurrence_name: "ET-G405 - Quarterly",
      reference_number: "ET-G405",
      status: "active",
    };
    assert.equal(recurrenceMatches(listRow, quarterly), true);
    assert.equal(recurrenceMatches(listRow, monthly), true);
  });

  it("matches a full quarterly GET payload", () => {
    assert.equal(
      recurrenceMatches(
        { recurrence_frequency: "months", repeat_every: 3, status: "active" },
        quarterly
      ),
      true
    );
  });

  it("detects monthly vs quarterly from GET cadence fields", () => {
    assert.equal(
      recurrenceMatches(
        { recurrence_frequency: "months", repeat_every: 1 },
        quarterly
      ),
      false
    );
    assert.equal(
      recurrenceMatches(
        { recurrence_frequency: "months", repeat_every: 1 },
        monthly
      ),
      true
    );
  });

  it("normalizes display strings like Every 3 Months", () => {
    assert.equal(normalizeRecurrenceFrequency("Every 3 Months"), "months");
    assert.equal(normalizeRecurrenceFrequency("Monthly"), "months");
    assert.equal(normalizeRecurrenceFrequency("month"), "months");
    assert.equal(
      recurrenceMatches({ frequency: "Every 3 Months" }, quarterly),
      true
    );
    assert.equal(
      recurrenceMatches({ frequency: "Every 3 Months" }, monthly),
      false
    );
    assert.equal(recurrenceMatches({ frequency: "Monthly" }, monthly), true);
    assert.equal(recurrenceMatches({ frequency: "Monthly" }, quarterly), false);
    assert.equal(recurrenceMatches({ frequency: "Yearly" }, yearly), true);
  });

  it("keeps the profile that already has the target cadence", () => {
    const yearly = mapPaymentFrequencyToRecurrence("yearly");
    const monthly = {
      recurring_invoice_id: "monthly",
      status: "active",
      recurrence_name: "ET-Q502 - Monthly Invoice",
      customer_id: "contact-1",
    };
    const yearlyProfile = {
      recurring_invoice_id: "yearly",
      status: "active",
      recurrence_name: "ET-Q502 - Yearly Invoice",
      customer_id: "contact-1",
    };
    const picked = selectRecurringProfileToUpdate(
      [monthly, yearlyProfile],
      yearly
    );
    assert.equal(picked.existing.recurring_invoice_id, "yearly");
    assert.deepEqual(
      picked.extraActives.map((row) => row.recurring_invoice_id),
      ["monthly"]
    );
  });

  it("treats a Monthly profile name as a conflict with yearly billing", () => {
    const yearly = mapPaymentFrequencyToRecurrence("yearly");
    assert.equal(
      recurrenceConflicts(
        { recurrence_name: "ET-Q502 - Monthly Invoice", status: "active" },
        yearly
      ),
      true
    );
    assert.equal(
      recurrenceConflicts(
        {
          recurrence_name: "ET-Q502 - Yearly Invoice",
          recurrence_frequency: "years",
          repeat_every: 1,
        },
        yearly
      ),
      false
    );
    assert.equal(
      recurrenceConflicts(
        { recurrence_frequency: "months", repeat_every: 1 },
        yearly
      ),
      true
    );
  });

  it("replaces an unnamed profile so a second recurring invoice is not created", () => {
    const rows = [
      { recurring_invoice_id: "current", status: "active" },
      {
        recurring_invoice_id: "other",
        customer_id: "contact-1",
        status: "active",
        recurrence_name: "ET-H303 - Monthly Invoice",
      },
    ];
    const selected = profilesToReplaceForCustomer(rows, "contact-1", ["ET-Q502"]);
    assert.deepEqual(
      selected.map((row) => row.recurring_invoice_id),
      ["current"]
    );
  });

  it("includes the contact's current profile even when the list omits its name", () => {
    const rows = [
      {
        recurring_invoice_id: "current",
        status: "active",
        customer_id: "contact-1",
      },
      {
        recurring_invoice_id: "other-customer",
        status: "active",
        customer_id: "contact-2",
        recurrence_name: "ET-H303 - Monthly Invoice",
      },
    ];
    const selected = selectProfilesForCustomer(rows, "contact-1", ["ET-Q502"]);
    assert.deepEqual(
      selected.map((row) => row.recurring_invoice_id),
      ["current"]
    );
  });

  it("prefers the active profile and leaves extras to remove", () => {
    const stopped = {
      recurring_invoice_id: "old",
      status: "stopped",
      recurrence_name: "ET-G405 - Quarterly",
    };
    const active = {
      recurring_invoice_id: "current",
      status: "active",
      recurrence_name: "ET-G405 - Quarterly Invoice",
    };
    const extra = {
      recurring_invoice_id: "dup",
      status: "active",
      recurrence_name: "ET-G405 - Monthly Invoice",
    };
    const picked = selectRecurringProfileToUpdate([stopped, active, extra]);
    assert.equal(picked.existing.recurring_invoice_id, "current");
    assert.equal(picked.extraActives.length, 1);
    assert.equal(picked.extraActives[0].recurring_invoice_id, "dup");
  });

  it("stops the profile named for the customer when the order number is something else", () => {
    const rows = [
      {
        recurring_invoice_id: "ri-1",
        customer_id: "contact-1",
        status: "active",
        reference_number: "INV-ORDER-9",
        recurrence_name: "ET-H302 - Monthly Invoice",
      },
    ];
    const selected = selectRecurringProfilesToStop(rows, "contact-1", "ET-H302");
    assert.deepEqual(
      selected.map((row) => row.recurring_invoice_id),
      ["ri-1"]
    );
  });

  it("stops the only active profile when Zoho omits the name", () => {
    const rows = [
      { recurring_invoice_id: "ri-1", status: "active" },
      { recurring_invoice_id: "old", status: "stopped", recurrence_name: "ET-H302 - Monthly Invoice" },
    ];
    const selected = selectRecurringProfilesToStop(rows, "contact-1", "ET-H302");
    assert.deepEqual(
      selected.map((row) => row.recurring_invoice_id),
      ["ri-1"]
    );
  });

  it("does not stop another customer's profile on a shared contact", () => {
    const rows = [
      {
        recurring_invoice_id: "other",
        customer_id: "agency",
        status: "active",
        recurrence_name: "ET-A100 - Monthly Invoice",
      },
      {
        recurring_invoice_id: "ours",
        customer_id: "agency",
        status: "active",
        recurrence_name: "ET-H302 - Monthly Invoice",
      },
    ];
    const selected = selectRecurringProfilesToStop(rows, "agency", "ET-H302");
    assert.deepEqual(
      selected.map((row) => row.recurring_invoice_id),
      ["ours"]
    );
  });

  it("falls back to a stopped profile when none are active", () => {
    const stopped = {
      recurring_invoice_id: "old",
      status: "stopped",
    };
    const picked = selectRecurringProfileToUpdate([stopped]);
    assert.equal(picked.existing.recurring_invoice_id, "old");
    assert.equal(picked.extraActives.length, 0);
  });
});
