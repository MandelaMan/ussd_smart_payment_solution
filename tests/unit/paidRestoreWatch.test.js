const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { billingSnapshotIsStale } = require("../../api/services/overdueTispEnforcement");

describe("paid customer billing freshness", () => {
  it("treats a missing snapshot as stale so Zoho is checked again", () => {
    assert.equal(billingSnapshotIsStale(null), true);
  });

  it("treats a snapshot older than 30 minutes as stale", () => {
    const now = Date.parse("2026-12-30T09:20:00.000Z");
    assert.equal(billingSnapshotIsStale("2026-12-30T08:40:00.000Z", now), true);
  });

  it("keeps a snapshot from the last half hour", () => {
    const now = Date.parse("2026-12-30T09:20:00.000Z");
    assert.equal(billingSnapshotIsStale("2026-12-30T09:00:00.000Z", now), false);
  });
});
