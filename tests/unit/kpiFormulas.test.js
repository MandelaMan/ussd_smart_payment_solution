const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  computeCollectionRate,
  computeClv,
  computeChurnRate,
  computeArpu,
} = require("../../api/services/kpiEngine");

describe("collection rate", () => {
  it("is cash collected divided by invoices raised", () => {
    assert.equal(computeCollectionRate(476600, 1266399), 37.6);
  });

  it("is blank when the period raised no invoices", () => {
    assert.equal(computeCollectionRate(1000, 0), null);
  });
});

describe("CLV", () => {
  it("uses ARPU divided by the monthly churn fraction", () => {
    assert.equal(computeClv(5000, 2.5), 200000);
  });

  it("is blank when there is no measured churn", () => {
    assert.equal(computeClv(5000, 0), null);
  });
});

describe("churn and ARPU", () => {
  it("counts churn against the customers still active plus those lost", () => {
    assert.equal(computeChurnRate(9, 309), 2.8);
  });

  it("does not divide ARPU by zero customers", () => {
    assert.equal(computeArpu(1000, 0), 0);
    assert.equal(computeArpu(1000, 4), 250);
  });
});
