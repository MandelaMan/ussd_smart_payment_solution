/**
 * Module-scoped report access (mirrors api/rbac/moduleReports.js).
 * Global reports.view / reports.export remain the central-library umbrella.
 */

export const MODULE_REPORT_KEYS = [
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
] as const;

export type ModuleReportKey = (typeof MODULE_REPORT_KEYS)[number];

export const MODULE_REPORT_LABELS: Record<ModuleReportKey, string> = {
  customers: "Customers",
  leads: "Leads",
  communication: "Communication",
  transactions: "Transactions",
  billing: "Billing",
  analytics: "Analytics",
  packages: "Packages",
  buildings: "Buildings",
  pops: "POPs",
  apartments: "Apartments",
  installations: "Installations",
  action_items: "Reminders",
  activity_audit: "Activity",
  iptv: "IPTV",
  campaigns: "Campaigns",
  agencies: "Agencies",
  settings: "Settings",
  system_logs: "System Logs",
  users: "Users",
};

export function moduleReportsViewKey(moduleKey: ModuleReportKey | string) {
  return `${moduleKey}.reports_view`;
}

export function moduleReportsExportKey(moduleKey: ModuleReportKey | string) {
  return `${moduleKey}.reports_export`;
}

export function isModuleReportKey(value: string): value is ModuleReportKey {
  return (MODULE_REPORT_KEYS as readonly string[]).includes(value);
}
