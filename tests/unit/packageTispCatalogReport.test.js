const { describe, it } = require("node:test");
const { assert } = require("../helpers");
const {
  getReportDefinition,
  isPartnerReport,
  reportBelongsToModule,
  formatPackageTispCatalogRow,
} = require("../../api/services/reportStore");

describe("package TISP catalog report", () => {
  it("is a packages report of every package name sent to TISP and its price", () => {
    const def = getReportDefinition("package-tisp-catalog");
    assert.ok(def);
    assert.equal(def.title, "Package Catalog");
    assert.equal(def.dateFilter, false);
    assert.equal(reportBelongsToModule(def, "packages"), true);
    assert.equal(isPartnerReport("package-tisp-catalog", "investor"), false);
    assert.equal(isPartnerReport("package-tisp-catalog", "dstv"), false);
    assert.equal(isPartnerReport("package-tisp-catalog", "internet"), false);
  });

  it("builds the TISP package name from speed, plan, category, billing, and rounded price", () => {
    const row = formatPackageTispCatalogRow({
      building: "Enaki",
      pop: "Enaki",
      premise: "apartment",
      package_name: "Basic Plus - Internet + Apartonet Channels",
      category: "Internet + Apartonet Channels",
      category_code: "internet_apartonet",
      plan_name: "Basic Plus",
      frequency: "monthly",
      mbps: 150,
      extra_mbps: 50,
      price: 4500.9,
      has_dstv: 1,
      is_active: 1,
    });
    assert.equal(row.tisp_name, "200_BASIC_PLUS_INT_APT_MONTHLY_4501");
    assert.equal(row.price, 4500.9);
    assert.equal(row.building, "Enaki");
    assert.equal(row.premise, "Apartment");
    assert.equal(row.active, "Yes");
  });

  it("marks DSTV Only packages as not sent to TISP", () => {
    const row = formatPackageTispCatalogRow({
      building: "Azalea",
      pop: "Azalea",
      premise: "shop",
      package_name: "DSTV Only",
      category: "DSTV Only",
      category_code: "dstv_only",
      plan_name: "DSTV Only",
      frequency: "monthly",
      mbps: 0,
      extra_mbps: 0,
      price: 1500,
      has_dstv: 1,
      is_active: 0,
    });
    assert.equal(row.tisp_name, "Not sent to TISP");
    assert.equal(row.price, 1500);
    assert.equal(row.premise, "Shop");
    assert.equal(row.active, "No");
  });
});
