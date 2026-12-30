const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { defaultJobOptions } = require("../../api/queue/connection");
const { INTEGRATIONS } = require("../../api/queue/definitions");
const overdueTisp = require("../../api/services/overdueTispEnforcement");

describe("paid customer restore", () => {
  it("reads paid status from the local billing snapshot", () => {
    assert.equal(typeof overdueTisp.restorePaidSuspendedCustomers, "function");
    assert.equal(overdueTisp.refreshCustomerBillingFromZoho, undefined);
    assert.equal(overdueTisp.billingSnapshotIsStale, undefined);
  });

  it("does not replay the restore sweep after a failed customer", () => {
    assert.equal(defaultJobOptions(INTEGRATIONS.PAID_TISP_RESTORE).attempts, 1);
  });
});
