/**
 * Module-scoped report access.
 * Global reports.view / reports.export remain an umbrella for the central library.
 * Per-module *.reports_view / *.reports_export gate in-module panels and fine-grained pulls.
 *
 * Each report maps to a small set of host modules — keep these tight so in-module
 * libraries only show reports that belong there.
 */

/** Nav / operational modules that can host in-module reports. */
const MODULE_REPORT_KEYS = Object.freeze([
  "customers",
  "leads",
  "communication",
  "transactions",
  "billing",
  "analytics",
  "packages",
  "buildings",
  "pops",
  "apartments",
  "installations",
  "action_items",
  "activity_audit",
  "iptv",
  "campaigns",
  "agencies",
  "settings",
  "system_logs",
  "users",
]);

/** Family → single primary module (used when no override / explicit modules). */
const FAMILY_DEFAULT_MODULE = Object.freeze({
  Executive: "analytics",
  Financial: "transactions",
  Billing: "billing",
  Forecasting: "analytics",
  Customer: "customers",
  Network: "buildings",
  Audit: "activity_audit",
});

/**
 * Report id → host module(s). Prefer a single module; add a second only when
 * the same report is genuinely useful in both places (e.g. POP inventory).
 */
const REPORT_MODULE_OVERRIDES = Object.freeze({
  // Packages
  "package-distribution": ["packages"],
  "package-tisp-catalog": ["packages"],
  "revenue-by-package": ["packages"],

  // Agencies
  "agency-performance": ["agencies"],

  // Buildings / POPs / apartments
  "pop-cam-cards": ["pops", "buildings"],
  "dstv-customers-by-pop-building": ["pops", "buildings"],
  "customers-by-pop-package": ["buildings"],
  "building-occupancy": ["buildings", "apartments"],
  "active-connections": ["buildings"],
  "bandwidth-utilization": ["buildings"],
  "arpu-analysis": ["buildings"],
  "revenue-by-region": ["buildings"],
  "apartment-occupancy-detail": ["apartments"],
  "vacant-apartments": ["apartments"],

  // Installations
  "installation-report": ["installations"],
  "technician-performance": ["installations"],

  // Customers only (do not bleed into Notes / other pages)
  "offline-customers": ["customers"],
  "dstv-iuc-roster": ["customers"],

  // Billing / transactions / audit / settings / users
  "invoice-audit-trail": ["billing"],
  "payment-audit-trail": ["transactions"],
  "manual-adjustments": ["billing"],
  "tisp-sync-health": ["system_logs", "settings"],
  "api-errors": ["system_logs", "settings"],
  "integration-events": ["system_logs", "settings"],
  "user-activity": ["activity_audit"],
  "permission-changes": ["users"],
  "deleted-records": ["activity_audit"],
  "admin-users-roster": ["users"],

  // Module-owned reports (also set on definitions)
  "leads-pipeline-summary": ["leads"],
  "leads-by-source": ["leads"],
  "communication-volume": ["communication"],
  "email-template-catalog": ["communication"],
  "campaign-performance": ["campaigns"],
  "campaign-roster": ["campaigns"],
  "action-items-aging": ["action_items"],
  "action-items-by-type": ["action_items"],
  "iptv-connection-settings": ["iptv"],
  "iptv-subscriber-roster": ["iptv"],
  "iptv-packages-catalog": ["iptv"],
  "settings-change-log": ["settings"],
  "building-pipeline-summary": ["buildings"],
  "building-pipeline-roster": ["buildings"],
  "building-pipeline-overdue": ["buildings"],
  "building-pipeline-by-owner": ["buildings"],
});

function moduleReportsViewKey(moduleKey) {
  return `${moduleKey}.reports_view`;
}

function moduleReportsExportKey(moduleKey) {
  return `${moduleKey}.reports_export`;
}

function allModuleReportsViewKeys() {
  return MODULE_REPORT_KEYS.map(moduleReportsViewKey);
}

function allModuleReportsExportKeys() {
  return MODULE_REPORT_KEYS.map(moduleReportsExportKey);
}

function resolveReportModules(def) {
  if (!def) return [];
  if (Array.isArray(def.modules) && def.modules.length) {
    return def.modules.filter((m) => MODULE_REPORT_KEYS.includes(m));
  }
  if (typeof def.module === "string" && MODULE_REPORT_KEYS.includes(def.module)) {
    return [def.module];
  }
  const override = REPORT_MODULE_OVERRIDES[def.id];
  if (override) return override.filter((m) => MODULE_REPORT_KEYS.includes(m));
  const fam = def.family || def.category;
  const fallback = FAMILY_DEFAULT_MODULE[fam];
  if (fallback && MODULE_REPORT_KEYS.includes(fallback)) return [fallback];
  return [];
}

function isValidReportModule(moduleKey) {
  return MODULE_REPORT_KEYS.includes(moduleKey);
}

module.exports = {
  MODULE_REPORT_KEYS,
  FAMILY_DEFAULT_MODULE,
  REPORT_MODULE_OVERRIDES,
  moduleReportsViewKey,
  moduleReportsExportKey,
  allModuleReportsViewKeys,
  allModuleReportsExportKeys,
  resolveReportModules,
  isValidReportModule,
};
