const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
  MODULE_REPORT_KEYS,
  moduleReportsViewKey,
  moduleReportsExportKey,
  resolveReportModules,
  isValidReportModule,
  allModuleReportsViewKeys,
} = require("../../api/rbac/moduleReports");
const {
  MODULES,
  GROUP_PRESETS,
  SYSTEM_GROUP_PRESET_REVISION,
  allPermissionKeys,
} = require("../../api/rbac/permissionCatalog");
const { listReportDefinitions } = require("../../api/services/reportStore");

describe("module reports catalog", () => {
  it("registers view and pull grants on every report host module", () => {
    assert.ok(SYSTEM_GROUP_PRESET_REVISION >= 7);
    for (const key of MODULE_REPORT_KEYS) {
      const mod = MODULES.find((m) => m.key === key);
      assert.ok(mod, `missing module ${key}`);
      assert.ok(
        mod.permissions.some((p) => p.key === moduleReportsViewKey(key)),
        `${key} missing reports_view`
      );
      assert.ok(
        mod.permissions.some((p) => p.key === moduleReportsExportKey(key)),
        `${key} missing reports_export`
      );
    }
    const keys = new Set(allPermissionKeys());
    for (const key of allModuleReportsViewKeys()) {
      assert.ok(keys.has(key), `catalog missing ${key}`);
    }
  });

  it("keeps global reports.* as a separate umbrella module", () => {
    const reports = MODULES.find((m) => m.key === "reports");
    assert.ok(reports);
    assert.ok(reports.permissions.some((p) => p.key === "reports.view"));
    assert.ok(reports.permissions.some((p) => p.key === "reports.export"));
    assert.equal(
      reports.permissions.some((p) => p.key === "reports.reports_view"),
      false
    );
  });

  it("tags report definitions with host modules", () => {
    const all = listReportDefinitions();
    assert.ok(all.length > 10);
    for (const report of all) {
      assert.ok(Array.isArray(report.modules), `${report.id} missing modules`);
      assert.ok(report.modules.length > 0, `${report.id} empty modules`);
      for (const m of report.modules) {
        assert.ok(isValidReportModule(m), `${report.id} unknown module ${m}`);
      }
    }

    const customerOnly = listReportDefinitions({ module: "customers" });
    assert.ok(customerOnly.length > 0);
    assert.ok(customerOnly.every((r) => r.modules.includes("customers")));

    const leads = listReportDefinitions({ module: "leads" });
    assert.ok(leads.some((r) => r.id === "leads-pipeline-summary"));
  });

  it("every report host module has at least one report", () => {
    const all = listReportDefinitions();
    for (const key of MODULE_REPORT_KEYS) {
      const owned = all.filter((r) => (r.modules || []).includes(key));
      assert.ok(owned.length > 0, `${key} has 0 reports`);
    }
  });

  it("resolves family defaults and overrides tightly", () => {
    assert.deepEqual(resolveReportModules({ family: "Billing", id: "x" }), ["billing"]);
    assert.deepEqual(resolveReportModules({ family: "Customer", id: "churn-analysis" }), [
      "customers",
    ]);
    assert.deepEqual(resolveReportModules({ id: "package-distribution", family: "Customer" }), [
      "packages",
    ]);
    assert.deepEqual(resolveReportModules({ id: "agency-performance", family: "Customer" }), [
      "agencies",
    ]);
  });

  it("expands group presets with matching module report grants", () => {
    const bySlug = Object.fromEntries(
      GROUP_PRESETS.map((g) => [g.slug, new Set(g.permissions)])
    );
    assert.ok(bySlug.finance.has("billing.reports_view"));
    assert.ok(bySlug.finance.has("billing.reports_export"));
    assert.ok(bySlug.sales.has("customers.reports_view"));
    assert.ok(bySlug["network-operations"].has("buildings.reports_view"));
    assert.ok(bySlug["network-operations"].has("pops.reports_view"));
    assert.equal(bySlug["network-operations"].has("reports.view"), false);
  });
});
