const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  catalogPackageLookup,
  duplicateCatalogPackageMessage,
} = require("../../api/utils/packageIdentity");

describe("package identity", () => {
  const base = {
    planVariantId: 4,
    buildingId: 9,
    premiseType: "apartment",
    mbps: 200,
    extraBandwidth: 50,
  };

  it("includes speed and extra bandwidth in the duplicate lookup", () => {
    const lookup = catalogPackageLookup(base);
    assert.deepEqual(lookup.params, [4, 9, "apartment", 200, 50]);
    assert.match(lookup.sql, /mbps = \?/);
    assert.match(lookup.sql, /extra_bandwidth = \?/);
  });

  it("allows the same plan in one building when speed or extra bandwidth differs", () => {
    const same = catalogPackageLookup(base);
    const otherSpeed = catalogPackageLookup({ ...base, mbps: 100 });
    const otherExtra = catalogPackageLookup({ ...base, extraBandwidth: 0 });
    assert.notDeepEqual(same.params, otherSpeed.params);
    assert.notDeepEqual(same.params, otherExtra.params);
    assert.deepEqual(otherSpeed.params.slice(0, 3), same.params.slice(0, 3));
    assert.deepEqual(otherExtra.params.slice(0, 3), same.params.slice(0, 3));
  });

  it("still treats an unchanged speed and extra bandwidth as a duplicate", () => {
    const editing = catalogPackageLookup({ ...base, excludeProductId: 15 });
    assert.match(editing.sql, /id <> \?/);
    assert.deepEqual(editing.params, [4, 9, "apartment", 200, 50, 15]);
    assert.match(duplicateCatalogPackageMessage("apartment"), /speed and extra bandwidth/i);
    assert.match(duplicateCatalogPackageMessage("shop"), /shops/i);
  });
});
