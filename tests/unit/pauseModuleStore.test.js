const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const { mapCurrentPauseRow } = require("../../api/services/pauseModuleStore");
const { addCalendarDays, billingToday } = require("../../api/utils/pauseCredit");

describe("pause module current list mapping", () => {
  it("marks dated pauses past their return date", () => {
    const today = billingToday();
    const pastEnd = addCalendarDays(today, -3);
    const row = mapCurrentPauseRow({
      id: 12,
      customer_number: "A1",
      first_name: "Julia",
      last_name: "Thring",
      subscription_status: "Paused",
      pause_indefinite: 0,
      pause_start_date: addCalendarDays(today, -10),
      pause_end_date: pastEnd,
      pause_reason: "travelling",
      pause_credit_days: 7,
      pause_credit_applied_at: null,
      payment_frequency: "quarterly",
      last_payment_date: addCalendarDays(today, -40),
      building_name: "Test Building",
    });
    assert.equal(row.pauseIndefinite, false);
    assert.equal(row.pauseEndDate, pastEnd);
    assert.equal(row.overdueReturn, true);
    assert.equal(row.pauseCreditDays, 7);
  });

  it("does not treat indefinite pauses as overdue returns", () => {
    const row = mapCurrentPauseRow({
      id: 13,
      customer_number: "B2",
      first_name: "Sam",
      last_name: "Lee",
      subscription_status: "Paused Indefinitely",
      pause_indefinite: 1,
      pause_start_date: "2026-01-01",
      pause_end_date: null,
      pause_reason: "away",
    });
    assert.equal(row.pauseIndefinite, true);
    assert.equal(row.overdueReturn, false);
  });
});
