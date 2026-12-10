const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  toCalendarDate,
  isConnectedOnTisp,
  planOverdueTispAction,
  overdueOutcomeFromResult,
  parseOverdueTispLine,
  describeOverdueTispAction,
} = require("../../api/utils/overdueTispDueDate");
const {
  subscriptionStatusAfterTispRefresh,
  subscriptionStatusForDisplay,
} = require("../../api/utils/subscriptionStatus");

const TODAY = "2026-11-06";

describe("overdue invoice due date on TISP", () => {
  it("reads calendar dates without shifting a UTC midnight Date", () => {
    assert.equal(toCalendarDate(new Date("2026-10-02T00:00:00.000Z")), "2026-10-02");
    assert.equal(toCalendarDate("02 Oct 2026 12:00 AM"), "2026-10-02");
    assert.equal(toCalendarDate("2026-10-02"), "2026-10-02");
  });

  it("treats a due date after today as still connected", () => {
    assert.equal(isConnectedOnTisp("2026-12-02", TODAY), true);
    assert.equal(isConnectedOnTisp("2026-11-06", TODAY), false);
    assert.equal(isConnectedOnTisp("2026-10-02", TODAY), false);
    assert.equal(isConnectedOnTisp(null, TODAY), true);
  });

  it("sets TISP to the overdue invoice due date when service is still on", () => {
    const plan = planOverdueTispAction({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: "2026-12-02",
      invoiceDueDate: "2026-10-02",
      today: TODAY,
    });
    assert.equal(plan.action, "align");
    assert.equal(plan.dueDate, "2026-10-02");
    assert.equal(plan.wasConnected, true);
  });

  it("flags Suraj-style cases: future TISP due with an overdue unpaid invoice", () => {
    // Invoice due 22 Nov, TISP still 22 Dec, today after invoice due.
    const plan = planOverdueTispAction({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: "2026-12-22",
      invoiceDueDate: "2026-11-22",
      today: "2026-11-26",
    });
    assert.equal(plan.action, "align");
    assert.equal(plan.dueDate, "2026-11-22");
    assert.equal(plan.wasConnected, true);
    assert.equal(isConnectedOnTisp("2026-12-22", "2026-11-26"), true);
    assert.equal(isConnectedOnTisp("2026-11-22", "2026-11-26"), false);
    assert.equal(isConnectedOnTisp("2026-11-26", "2026-11-26"), false);
  });

  it("aligns a past TISP date that is not the invoice due date without treating them as newly cut", () => {
    const plan = planOverdueTispAction({
      accountStatus: "active",
      subscriptionStatus: "Suspended",
      tispDueDate: "2026-11-06",
      invoiceDueDate: "2026-10-02",
      today: TODAY,
    });
    assert.equal(plan.action, "align");
    assert.equal(plan.dueDate, "2026-10-02");
    assert.equal(plan.wasConnected, false);
  });

  it("leaves a customer alone once TISP already has the invoice due date", () => {
    const plan = planOverdueTispAction({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: "02 Oct 2026 12:00 AM",
      invoiceDueDate: "2026-10-02",
      today: TODAY,
    });
    assert.equal(plan.action, "skip");
    assert.equal(plan.reason, "already_aligned");
  });

  it("does not rewrite a pause that has already stopped service", () => {
    const plan = planOverdueTispAction({
      accountStatus: "active",
      subscriptionStatus: "Paused",
      tispDueDate: "2026-11-01",
      invoiceDueDate: "2026-10-02",
      today: TODAY,
    });
    assert.equal(plan.action, "skip");
    assert.equal(plan.reason, "paused_already_off");
  });

  it("cuts a paused customer whose TISP due date is still in the future", () => {
    const plan = planOverdueTispAction({
      accountStatus: "active",
      subscriptionStatus: "Paused Indefinitely",
      tispDueDate: "2026-12-02",
      invoiceDueDate: "2026-10-02",
      today: TODAY,
    });
    assert.equal(plan.action, "align");
    assert.equal(plan.wasConnected, true);
  });

  it("does not cut service on the invoice due date itself", () => {
    const plan = planOverdueTispAction({
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: "2026-11-06",
      invoiceDueDate: TODAY,
      today: TODAY,
    });
    assert.equal(plan.action, "skip");
    assert.equal(plan.reason, "not_overdue");
  });

  it("notes a B2B customer and does not plan a TISP change", () => {
    const plan = planOverdueTispAction({
      customerType: "B2B",
      accountStatus: "active",
      subscriptionStatus: "Active",
      tispDueDate: "2026-12-02",
      invoiceDueDate: "2026-10-02",
      today: TODAY,
    });
    assert.equal(plan.action, "skip");
    assert.equal(plan.reason, "b2b");
    assert.equal(plan.wasConnected, false);
    assert.equal(plan.dueDate, "2026-10-02");

    const noted = overdueOutcomeFromResult({
      ok: true,
      skipped: true,
      reason: "b2b",
      customerNumber: "SKY-B2B",
      invoiceNumber: "INV000200",
      invoiceDueDate: "2026-10-02",
    });
    assert.equal(noted.kind, "b2b");
    assert.equal(noted.needsAction, false);
    assert.match(describeOverdueTispAction({
      ok: true,
      skipped: true,
      reason: "b2b",
      customerNumber: "SKY-B2B",
      invoiceNumber: "INV000200",
      invoiceDueDate: "2026-10-02",
    }), /B2B, noted only/);
  });

  it("skips cancelled accounts", () => {
    const plan = planOverdueTispAction({
      accountStatus: "cancelled",
      subscriptionStatus: "Suspended",
      tispDueDate: "2026-12-02",
      invoiceDueDate: "2026-10-02",
      today: TODAY,
    });
    assert.equal(plan.reason, "cancelled");
  });
});

describe("TISP refresh keeps a past due date disconnected", () => {
  it("does not mark a past due date Active just because Client Status says Active", () => {
    assert.equal(
      subscriptionStatusAfterTispRefresh("Active", "Active", {
        dueDate: "2026-10-02",
        today: TODAY,
      }),
      "Suspended"
    );
    assert.equal(
      subscriptionStatusAfterTispRefresh("Suspended", "Active", {
        dueDate: "2026-10-02",
        today: TODAY,
      }),
      "Suspended"
    );
  });

  it("keeps a pause and a future due date", () => {
    assert.equal(
      subscriptionStatusAfterTispRefresh("Paused", "Active", {
        dueDate: "2026-10-02",
        today: TODAY,
      }),
      "Paused"
    );
    assert.equal(
      subscriptionStatusAfterTispRefresh("Active", "Active", {
        dueDate: "2026-12-02",
        today: TODAY,
      }),
      "Active"
    );
    assert.equal(subscriptionStatusAfterTispRefresh("Suspended", null), "Active");
  });

  it("shows Suspended for a stored Active customer whose due date has passed", () => {
    assert.equal(
      subscriptionStatusForDisplay("Active", "2026-11-14", { today: "2026-11-18" }),
      "Suspended"
    );
    assert.equal(
      subscriptionStatusForDisplay("Suspended", "2026-11-14", { today: "2026-11-18" }),
      "Suspended"
    );
    assert.equal(
      subscriptionStatusForDisplay("Active", "2026-12-02", { today: "2026-11-18" }),
      "Active"
    );
    assert.equal(
      subscriptionStatusForDisplay("Paused", "2026-11-14", { today: "2026-11-18" }),
      "Paused"
    );
    assert.equal(
      subscriptionStatusForDisplay("", null, { today: "2026-11-18" }),
      "Suspended"
    );
  });

  it("turns a failed update and an aligned invoice into rows that can be filtered", () => {
    const failed = overdueOutcomeFromResult({
      ok: false,
      customerId: 12,
      customerNumber: "SKY-710",
      invoiceNumber: "INV000100",
      invoiceDueDate: "2026-03-14",
      error: "updateCustomerOnTisp is not a function",
    });
    assert.equal(failed.kind, "failed");
    assert.equal(failed.needsAction, true);
    assert.equal(failed.customerId, 12);
    assert.equal(failed.detail, "updateCustomerOnTisp is not a function");

    const aligned = parseOverdueTispLine(
      "ET-E203: invoice INV000836 due 2026-11-03 is already the TISP due date"
    );
    assert.equal(aligned.kind, "already_aligned");
    assert.equal(aligned.customerNumber, "ET-E203");
    assert.equal(aligned.invoiceNumber, "INV000836");
    assert.equal(aligned.invoiceDueDate, "2026-11-03");
    assert.equal(aligned.needsAction, false);

    const extended = parseOverdueTispLine(
      "SKY-710: kept connected. Due date extended to 2027-01-15 from invoice INV-Y (yearly)"
    );
    assert.equal(extended.kind, "extended");
    assert.equal(extended.customerNumber, "SKY-710");
    assert.equal(extended.invoiceNumber, "INV-Y");
    assert.equal(extended.invoiceDueDate, "2027-01-15");
    assert.equal(extended.needsAction, false);

    const legacyFailure = parseOverdueTispLine(
      "AZE-AH-HSE-13: TISP was not updated (updateCustomerOnTisp is not a function)"
    );
    assert.equal(legacyFailure.kind, "failed");
    assert.equal(legacyFailure.customerNumber, "AZE-AH-HSE-13");
    assert.equal(legacyFailure.detail, "updateCustomerOnTisp is not a function");
  });
});
