const { query } = require("../config/db");
const { liveCustomerNumber } = require("../utils/customerNumber");
const {
  normalizeSubscriptionStatus,
  subscriptionStatusForDisplay,
} = require("../utils/subscriptionStatus");
const { attributeDocumentAmount, unitWeight } = require("../utils/b2bDocumentAttribution");
const { projectRecurringDatesInSpan } = require("../utils/billingMatrixProjection");
const {
  getKpiSnapshot,
  getExpectedCollections,
  resolveDateRange: resolveKpiDateRange,
} = require("./kpiEngine");
const { monthYearLabel } = require("./billingForecastStore");
const {
  periodCollectionsSql,
  collectionDateParams,
  raisedZohoInvoiceSql,
  dedupedOpenInvoiceIdsSql,
} = require("../utils/collectedRevenueSql");
const { formatProductNameForDisplay } = require("../utils/productNameDisplay");
const {
  listDstvRosterSerials,
  formatDstvRosterSerialSlots,
} = require("../utils/dstvSetup");
const {
  runWithPartnerCustomerScope,
  dstvCustomerSql,
  dstvProductSql,
  dstvPaymentSql,
  kpiFiltersForPartnerScope,
} = require("../rbac/partnerAccess");
const { resolveReportModules } = require("../rbac/moduleReports");
const { STAGE_LABELS } = require("./buildingPipelineRules");
const { toCalendarDate, todayInTimeZone } = require("../utils/overdueTispDueDate");
const {
  DEFAULT_DSTV_PARTNER_BASE_AMOUNT,
  resolveDstvPartnerBaseAmount,
  envDstvPartnerBaseAmount,
  buildingDstvPartnerAmount,
} = require("../utils/dstvPartnerAmount");

/** Per-row price fields rewritten to the DSTV partner base amount. */
const DSTV_PARTNER_UNIT_PRICE_KEYS = new Set([
  "package_price",
  "price",
  "unit_amount",
]);

function dstvPartnerAmountLabel() {
  return "DSTV amount (KES)";
}

/**
 * Report catalog. `family` is the Reports IA grouping.
 * `category` kept for backward compatibility (= family for most).
 * `modules` (optional) lists host modules for in-module report tabs.
 */
const REPORT_DEFINITIONS = [
  // —— Executive ——
  {
    id: "business-health-summary",
    title: "Business Health Summary",
    description: "Canonical KPIs from the shared metric engine for the selected period.",
    category: "Executive",
    family: "Executive",
    dateFilter: true,
  },
  {
    id: "executive-monthly",
    title: "Executive Monthly Report",
    description: "Board-ready monthly pack: revenue, collections, customers, churn, and packages.",
    category: "Executive",
    family: "Executive",
    dateFilter: false,
    monthFilter: true,
  },
  {
    id: "executive-weekly",
    title: "Executive Weekly Summary",
    description: "Last-7-day KPI snapshot for leadership stand-ups.",
    category: "Executive",
    family: "Executive",
    dateFilter: true,
    available: true,
  },

  // —— Financial ——
  {
    id: "revenue-summary",
    title: "Revenue Summary",
    description: "Cash collected by day from Zoho Books, plus M-Pesa receipts not already in Books.",
    category: "Financial",
    family: "Financial",
    dateFilter: true,
  },
  {
    id: "transaction-list",
    title: "Payment Transactions",
    description: "All M-Pesa payment transactions in the selected period.",
    category: "Financial",
    family: "Financial",
    dateFilter: true,
  },
  {
    id: "channel-breakdown",
    title: "Channel Breakdown",
    description: "Transaction volume and revenue grouped by payment channel.",
    category: "Financial",
    family: "Financial",
    dateFilter: true,
  },
  {
    id: "arpu-analysis",
    title: "ARPU by Building",
    description: "Average revenue per paying customer by property.",
    category: "Financial",
    family: "Financial",
    dateFilter: true,
  },
  {
    id: "outstanding-invoices",
    title: "Outstanding Invoices",
    description:
      "Invoices that still have a balance, sent between the dates you choose. Each row shows whether it is unpaid or only partly paid. A past period is what you failed to collect. A future period is what you still hope to collect.",
    category: "Financial",
    family: "Financial",
    dateFilter: true,
    defaultDateSpan: "all",
    datePresets: "open",
    b2bChoice: true,
  },
  {
    id: "ar-aging",
    title: "Accounts Receivable Aging",
    description:
      "Open Zoho balances, each invoice once: current, then 1–30 / 31–60 / 61–90 / 90+ days past due. Filter by the dates the invoices were sent. Paid invoices are left out.",
    category: "Financial",
    family: "Financial",
    dateFilter: true,
    defaultDateSpan: "all",
    datePresets: "open",
    b2bChoice: true,
  },
  {
    id: "collections-summary",
    title: "Collections Summary",
    description: "Retired duplicate of Revenue Summary. Cash collected by day already lives there.",
    category: "Financial",
    family: "Financial",
    dateFilter: true,
    hidden: true,
  },
  {
    id: "revenue-by-package",
    title: "Revenue by Package",
    description: "Successful payment revenue attributed by customer package.",
    category: "Financial",
    family: "Financial",
    dateFilter: true,
  },
  {
    id: "revenue-by-customer",
    title: "Revenue by Customer",
    description: "Retired duplicate of Top Customers by Spend.",
    category: "Financial",
    family: "Financial",
    dateFilter: true,
    hidden: true,
  },
  {
    id: "revenue-by-region",
    title: "Revenue by Region",
    description: "Collected revenue grouped by building / POP.",
    category: "Financial",
    family: "Financial",
    dateFilter: true,
  },
  {
    id: "forecast-vs-actual-revenue",
    title: "Invoices Sent",
    description:
      "Invoices raised between the dates you choose, and whether each one was paid. A past period shows how much you failed to collect. A future period shows which are already paid and how much you still hope to collect.",
    category: "Financial",
    family: "Financial",
    dateFilter: true,
    defaultDateSpan: "month",
    datePresets: "collection",
    b2bChoice: true,
  },
  {
    id: "deferred-revenue",
    title: "Deferred Revenue",
    description: "Requires prepaid / unearned revenue tracking — not yet wired.",
    category: "Financial",
    family: "Financial",
    dateFilter: true,
    available: false,
  },

  // —— Billing ——
  {
    id: "failed-payments",
    title: "Failed Payments",
    description: "Failed M-Pesa transactions with result codes and descriptions.",
    category: "Billing",
    family: "Billing",
    dateFilter: true,
  },
  {
    id: "collection-efficiency",
    title: "Collection Efficiency",
    description: "Cash collected by day. Gateway success is reported only when M-Pesa attempts exist.",
    category: "Billing",
    family: "Billing",
    dateFilter: true,
  },
  {
    id: "billing-reconciliation",
    title: "Billing Reconciliation",
    description: "Customers with billing, payment, and service status mismatches.",
    category: "Billing",
    family: "Billing",
    dateFilter: false,
  },
  {
    id: "invoices-vs-payments",
    title: "Invoices vs Payments",
    description:
      "Invoices raised in a selected month, with whether each one was paid, set next to cash Zoho recorded that month. A past month shows what you failed to collect. A future month shows what is already paid and what you still hope to collect.",
    category: "Billing",
    family: "Billing",
    dateFilter: false,
    monthFilter: true,
    b2bChoice: true,
  },
  {
    id: "customer-monthly-billing-matrix",
    title: "Customer Monthly Billing Matrix",
    description:
      "Customers × selected months in a year: invoice amount/date and payment amount/date per month. Invoices land in the month they were raised. Months with no raise show projected dates/amounts from Zoho recurring (including stopped) or last-invoice cadence; otherwise No recurring. Projected invoice total is the expected bill for those months (including already-invoiced customers). Consolidated B2B amounts are split per managed house.",
    category: "Billing",
    family: "Billing",
    dateFilter: false,
    yearFilter: true,
    monthRangeFilter: true,
  },
  {
    id: "collection-gap-by-customer",
    title: "Collection Gap by Customer",
    description:
      "Per-customer expected bill vs invoiced share vs collected share for a month. Splits consolidated B2B agency documents across managed houses so Skynest/Diar-style portfolios show a true unit-level collection gap.",
    category: "Billing",
    family: "Billing",
    dateFilter: false,
    monthFilter: true,
  },
  {
    id: "payment-frequency-mix",
    title: "Billing Frequency Mix",
    description: "Active subscribers grouped by monthly, quarterly, or yearly billing.",
    category: "Billing",
    family: "Billing",
    dateFilter: false,
  },
  {
    id: "monthly-payment-churn",
    title: "Monthly Payment Churn",
    description:
      "Customers churned in a selected month from cancellations, disconnects, and unpaid billing.",
    category: "Billing",
    family: "Billing",
    dateFilter: false,
    monthFilter: true,
  },
  {
    id: "suspended-billing",
    title: "Suspended Billing",
    description: "Active accounts with suspended / non-active subscription status.",
    category: "Billing",
    family: "Billing",
    dateFilter: false,
  },
  {
    id: "overdue-customers",
    title: "Overdue Customers",
    description:
      "Customers with an unpaid invoice whose due date falls in a date range or a month, and that due date has already passed. Compares the invoice due date with the service due date.",
    category: "Billing",
    family: "Billing",
    modules: ["billing", "customers"],
    dateFilter: false,
    periodChoice: true,
  },
  {
    id: "due-soon-customers",
    title: "Coming Due (1–7 days)",
    description:
      "Active customers with an unpaid invoice due in the next 1–7 days — still current, but about to go overdue and risk suspension. Defaults to tomorrow through a week ahead.",
    category: "Billing",
    family: "Billing",
    modules: ["billing", "customers"],
    dateFilter: true,
    defaultDateSpan: "dueSoon",
    datePresets: "dueSoon",
    b2bChoice: true,
  },
  {
    id: "due-soon-customers",
    title: "Coming Due (1–7 days)",
    description:
      "Active customers with an unpaid invoice due in the next 1–7 days — still current, but about to go overdue and risk suspension. Defaults to tomorrow through a week ahead.",
    category: "Billing",
    family: "Billing",
    modules: ["billing", "customers"],
    dateFilter: true,
    defaultDateSpan: "dueSoon",
    datePresets: "dueSoon",
    b2bChoice: true,
  },
  {
    id: "failed-billing",
    title: "Failed Billing",
    description: "Alias of failed payment attempts for billing ops.",
    category: "Billing",
    family: "Billing",
    dateFilter: true,
  },
  {
    id: "missing-recurring-invoices",
    title: "Missing Recurring Invoices",
    description: "Requires Zoho recurring gap detection — Phase 1 catalog; runner pending.",
    category: "Billing",
    family: "Billing",
    dateFilter: false,
    available: false,
  },
  {
    id: "credit-notes-adjustments",
    title: "Credit Notes & Adjustments",
    description: "Requires Zoho credit note sync — not yet available.",
    category: "Billing",
    family: "Billing",
    dateFilter: true,
    available: false,
  },

  // —— Forecasting ——
  // Line-item schedule. Renewals Due, Invoice Generation Forecast, and
  // Subscription Renewal Forecast used this same runner and are hidden below.
  {
    id: "upcoming-invoices",
    title: "Upcoming Invoice Schedule",
    description:
      "Invoices scheduled between the dates you choose, and the amount expected to be collected. Renewals and trial first invoices are included.",
    category: "Forecasting",
    family: "Forecasting",
    dateFilter: false,
    forecastWindow: true,
    defaultHorizonDays: 7,
    b2bChoice: true,
  },
  {
    id: "expected-collections",
    title: "Expected Collections",
    description:
      "Expected invoice value for the dates you choose, by month. Includes C2B recurring and trial invoices and B2B managed houses (agency discount applied).",
    category: "Forecasting",
    family: "Forecasting",
    dateFilter: false,
    forecastWindow: true,
    defaultHorizonDays: 30,
    b2bChoice: true,
  },
  {
    id: "renewals-due",
    title: "Renewals Due",
    description: "Retired duplicate of Upcoming Invoice Schedule.",
    category: "Forecasting",
    family: "Forecasting",
    dateFilter: false,
    forecastWindow: true,
    defaultHorizonDays: 30,
    b2bChoice: true,
    hidden: true,
  },
  {
    id: "mrr-arr-forecast",
    title: "MRR / ARR Forecast",
    description:
      "Current booked MRR and ARR. A snapshot of today's run-rate, not a date projection.",
    category: "Forecasting",
    family: "Forecasting",
    dateFilter: false,
    b2bChoice: true,
  },
  {
    id: "at-risk-revenue",
    title: "At-Risk Revenue",
    description: "Outstanding balances on overdue Zoho invoices.",
    category: "Forecasting",
    family: "Forecasting",
    dateFilter: false,
    b2bChoice: true,
  },
  {
    id: "cash-flow-projection",
    title: "Cash Flow Projection",
    description: "Scenario modelling reserved for Phase 3.",
    category: "Forecasting",
    family: "Forecasting",
    dateFilter: true,
    available: false,
  },
  {
    id: "invoice-generation-forecast",
    title: "Invoice Generation Forecast",
    description: "Retired duplicate of Upcoming Invoice Schedule.",
    category: "Forecasting",
    family: "Forecasting",
    dateFilter: false,
    forecastWindow: true,
    defaultHorizonDays: 7,
    b2bChoice: true,
    hidden: true,
  },
  {
    id: "subscription-renewal-forecast",
    title: "Subscription Renewal Forecast",
    description: "Retired duplicate of Upcoming Invoice Schedule.",
    category: "Forecasting",
    family: "Forecasting",
    dateFilter: false,
    forecastWindow: true,
    defaultHorizonDays: 30,
    b2bChoice: true,
    hidden: true,
  },
  {
    id: "revenue-forecast",
    title: "Revenue Forecast",
    description:
      "Expected collections for the dates you choose, set next to current MRR and open receivables.",
    category: "Forecasting",
    family: "Forecasting",
    dateFilter: false,
    forecastWindow: true,
    defaultHorizonDays: 30,
    b2bChoice: true,
  },

  // —— Customer ——
  {
    id: "top-customers",
    title: "Top Customers by Spend",
    description: "Highest-paying customers ranked by total successful payments.",
    category: "Customer",
    family: "Customer",
    dateFilter: true,
  },
  {
    id: "subscriber-census",
    title: "Subscriber Census",
    description: "Active and cancelled subscribers grouped by building and type.",
    category: "Customer",
    family: "Customer",
    dateFilter: false,
  },
  {
    id: "active-customers",
    title: "Active Customers",
    description: "All active customers with package, building, and MRR contribution.",
    category: "Customer",
    family: "Customer",
    dateFilter: false,
  },
  {
    id: "package-distribution",
    title: "Package Distribution",
    description: "Subscriber counts per package, Mbps tier, and building.",
    category: "Customer",
    family: "Customer",
    dateFilter: false,
  },
  {
    id: "package-tisp-catalog",
    title: "Package Catalog",
    description:
      "Every package, including inactive ones, with the name sent to TISP and its price.",
    category: "Customer",
    family: "Customer",
    modules: ["packages"],
    dateFilter: false,
  },
  {
    id: "customer-lifecycle",
    title: "Customer Lifecycle Events",
    description: "Upgrades, downgrades, apartment switches, and cancellations.",
    category: "Customer",
    family: "Customer",
    dateFilter: true,
  },
  {
    id: "new-subscribers",
    title: "New Customers",
    description: "Customers created during the selected period.",
    category: "Customer",
    family: "Customer",
    dateFilter: true,
  },
  {
    id: "churn-analysis",
    title: "Churn Report",
    description: "Cancelled subscribers with tenure and last package details.",
    category: "Customer",
    family: "Customer",
    dateFilter: true,
  },
  {
    id: "customer-cancellation",
    title: "Customer Cancellation Report",
    description:
      "Cancelled customers in the selected period, with contact, premise, package, equipment collection, and move-out reason.",
    category: "Customer",
    family: "Customer",
    dateFilter: true,
  },
  {
    id: "dstv-iuc-roster",
    title: "DSTV IUC / Serial Roster",
    description:
      "DSTV customers. IUC/serial, customer number, and building are always included; other customer columns can be added or removed.",
    category: "Customer",
    family: "Customer",
    dateFilter: false,
  },
  {
    id: "pop-cam-cards",
    title: "POP CAM Card Inventory",
    description:
      "CAM card serial numbers registered per POP. One POP can hold multiple CAM cards.",
    category: "Network",
    family: "Network",
    dateFilter: false,
  },
  {
    id: "dstv-customers-by-pop-building",
    title: "DSTV Customers by POP & Building",
    description:
      "DSTV account counts rolled up by POP and by building — active, disconnected, paused, and IUC coverage. No personal customer details.",
    category: "Network",
    family: "Network",
    dateFilter: false,
  },
  {
    id: "agency-performance",
    title: "Agency Performance",
    description: "Customer counts and attributed revenue per agency.",
    category: "Customer",
    family: "Customer",
    dateFilter: true,
  },
  {
    id: "high-risk-customers",
    title: "High-Risk Customers",
    description: "Customers with consecutive failed M-Pesa payments in the period.",
    category: "Customer",
    family: "Customer",
    dateFilter: true,
  },
  {
    id: "consecutive-failed-payments",
    title: "Customers with Consecutive Failed Payments",
    description: "Same as high-risk — failed payment streaks.",
    category: "Customer",
    family: "Customer",
    dateFilter: true,
  },
  {
    id: "reconnection-report",
    title: "Disconnect and Reconnect Logs",
    description:
      "Disconnect and reconnect history by apartment or customer number.",
    category: "Customer",
    family: "Customer",
    modules: ["customers"],
    dateFilter: true,
    defaultDateSpan: "all",
    searchFilter: true,
    searchLabel: "Apartment or customer number",
    searchPlaceholder: "e.g. C201 or ET-C201",
  },
  {
    id: "customer-lifetime-value",
    title: "Customer Lifetime Value",
    description: "CLV estimate from shared metric engine (ARPU ÷ churn).",
    category: "Customer",
    family: "Customer",
    dateFilter: true,
  },

  // —— Network ——
  {
    id: "customers-by-pop-package",
    title: "Customers by POP & Package",
    description: "Active customers grouped by POP (building) and package.",
    category: "Network",
    family: "Network",
    dateFilter: false,
  },
  {
    id: "building-occupancy",
    title: "Building Occupancy",
    description: "Active customers and unique apartments per building.",
    category: "Network",
    family: "Network",
    dateFilter: false,
  },
  {
    id: "active-connections",
    title: "Active Connections",
    description: "Requires live TISP/OLT connection feed — Phase 2.",
    category: "Network",
    family: "Network",
    dateFilter: false,
    available: false,
  },
  {
    id: "offline-customers",
    title: "Offline Customers",
    description: "Requires network monitoring — Phase 2.",
    category: "Network",
    family: "Network",
    dateFilter: false,
    available: false,
  },
  {
    id: "installation-report",
    title: "Installation Report",
    description: "Field installation jobs with status, schedule, building, and technician.",
    category: "Network",
    family: "Network",
    modules: ["installations"],
    dateFilter: true,
  },
  {
    id: "technician-performance",
    title: "Technician Performance",
    description: "Installation job counts by assigned technician and status.",
    category: "Network",
    family: "Network",
    modules: ["installations"],
    dateFilter: true,
  },
  {
    id: "bandwidth-utilization",
    title: "Bandwidth Utilization",
    description: "Requires bandwidth telemetry — Phase 2.",
    category: "Network",
    family: "Network",
    dateFilter: true,
    available: false,
  },

  // —— Audit ——
  {
    id: "tisp-sync-health",
    title: "TISP Sync Health",
    description: "Customer TISP provisioning status with error details.",
    category: "Audit",
    family: "Audit",
    dateFilter: false,
  },
  {
    id: "api-errors",
    title: "API Error Log",
    description: "Failed API calls across TISP, Zoho, and M-Pesa services.",
    category: "Audit",
    family: "Audit",
    dateFilter: true,
  },
  {
    id: "integration-events",
    title: "Integration Events",
    description: "Zoho and TISP integration events with outcomes.",
    category: "Audit",
    family: "Audit",
    dateFilter: true,
  },
  {
    id: "user-activity",
    title: "User Activity",
    description: "Admin activity log entries for the selected period.",
    category: "Audit",
    family: "Audit",
    modules: ["activity_audit"],
    dateFilter: true,
  },
  {
    id: "invoice-audit-trail",
    title: "Invoice Audit Trail",
    description: "Requires invoice change history — catalogued.",
    category: "Audit",
    family: "Audit",
    dateFilter: true,
    available: false,
  },
  {
    id: "payment-audit-trail",
    title: "Payment Audit Trail",
    description: "Requires payment change history — catalogued.",
    category: "Audit",
    family: "Audit",
    dateFilter: true,
    available: false,
  },
  {
    id: "manual-adjustments",
    title: "Manual Adjustments",
    description: "Requires adjustment ledger — catalogued.",
    category: "Audit",
    family: "Audit",
    dateFilter: true,
    available: false,
  },
  {
    id: "deleted-records",
    title: "Deleted Records",
    description: "Requires soft-delete audit — catalogued.",
    category: "Audit",
    family: "Audit",
    dateFilter: true,
    available: false,
  },
  {
    id: "permission-changes",
    title: "Permission Changes",
    description: "Requires RBAC change log — catalogued.",
    category: "Audit",
    family: "Audit",
    dateFilter: true,
    available: false,
  },

  // —— Module-owned reports (every nav module hosts at least one) ——
  {
    id: "leads-pipeline-summary",
    title: "Leads Pipeline Summary",
    description: "Prospect counts by status and source.",
    category: "Customer",
    family: "Customer",
    modules: ["leads"],
    dateFilter: false,
  },
  {
    id: "leads-by-source",
    title: "Leads by Source",
    description: "Open and converted leads grouped by acquisition source.",
    category: "Customer",
    family: "Customer",
    modules: ["leads"],
    dateFilter: false,
  },
  {
    id: "communication-volume",
    title: "Communication Volume",
    description: "Customer email message counts by direction for the selected period.",
    category: "Customer",
    family: "Customer",
    modules: ["communication"],
    dateFilter: true,
  },
  {
    id: "email-template-catalog",
    title: "Email Template Catalog",
    description: "Configured customer email templates and last update time.",
    category: "Customer",
    family: "Customer",
    modules: ["communication"],
    dateFilter: false,
  },
  {
    id: "campaign-roster",
    title: "Campaign Roster",
    description: "Acquisition campaigns with status, discount, and date window.",
    category: "Customer",
    family: "Customer",
    modules: ["campaigns"],
    dateFilter: false,
  },
  {
    id: "campaign-performance",
    title: "Campaign Performance",
    description: "Campaign conversions and attributed discounts — catalogued for Phase 2.",
    category: "Customer",
    family: "Customer",
    modules: ["campaigns"],
    dateFilter: true,
    available: false,
  },
  {
    id: "action-items-aging",
    title: "Reminders Aging",
    description: "Open action items by age, status, type, and assignees.",
    category: "Audit",
    family: "Audit",
    modules: ["action_items"],
    dateFilter: false,
  },
  {
    id: "action-items-by-type",
    title: "Reminders by Type",
    description: "Action item counts grouped by type and status.",
    category: "Audit",
    family: "Audit",
    modules: ["action_items"],
    dateFilter: false,
  },
  {
    id: "iptv-connection-settings",
    title: "IPTV Connection Settings",
    description: "Startlyx console URL and whether admin credentials are configured (password never shown).",
    category: "Network",
    family: "Network",
    modules: ["iptv"],
    dateFilter: false,
  },
  {
    id: "iptv-subscriber-roster",
    title: "IPTV Subscriber Roster",
    description: "Live Startlyx subscriber export — catalogued for Phase 2.",
    category: "Network",
    family: "Network",
    modules: ["iptv"],
    dateFilter: false,
    available: false,
  },
  {
    id: "iptv-packages-catalog",
    title: "IPTV Packages Catalog",
    description: "Catalogued Startlyx package inventory report — Phase 2.",
    category: "Network",
    family: "Network",
    modules: ["iptv"],
    dateFilter: false,
    available: false,
  },
  {
    id: "settings-change-log",
    title: "Settings Change Log",
    description: "Application configuration changes — catalogued for Phase 2.",
    category: "Audit",
    family: "Audit",
    modules: ["settings"],
    dateFilter: true,
    available: false,
  },
  {
    id: "apartment-occupancy-detail",
    title: "Apartment Occupancy Detail",
    description: "Unit-level occupancy and tenure by building — catalogued for Phase 2.",
    category: "Network",
    family: "Network",
    modules: ["apartments"],
    dateFilter: false,
    available: false,
  },
  {
    id: "vacant-apartments",
    title: "Vacant Apartments",
    description: "Apartment units with no active customer occupancy.",
    category: "Network",
    family: "Network",
    modules: ["apartments"],
    dateFilter: false,
  },
  {
    id: "admin-users-roster",
    title: "Admin Users Roster",
    description: "Admin accounts with role, job title, and active status.",
    category: "Audit",
    family: "Audit",
    modules: ["users"],
    dateFilter: false,
  },
  {
    id: "building-pipeline-summary",
    title: "Building Pipeline Summary",
    description: "Sales pipeline KPIs and building counts by stage (open, won, lost, overdue).",
    category: "Network",
    family: "Network",
    modules: ["buildings"],
    dateFilter: false,
  },
  {
    id: "building-pipeline-roster",
    title: "Building Pipeline Directory",
    description:
      "Apartment name, pipeline stage, rooms or units, and the contact person with their role, phone, and email.",
    category: "Network",
    family: "Network",
    modules: ["buildings"],
    dateFilter: false,
  },
  {
    id: "building-pipeline-overdue",
    title: "Pipeline Overdue Actions",
    description:
      "Open pipeline buildings whose next-action date is past due, with the contact phone and email.",
    category: "Network",
    family: "Network",
    modules: ["buildings"],
    dateFilter: false,
  },
  {
    id: "building-pipeline-by-owner",
    title: "Pipeline by Owner",
    description: "Open pipeline building counts grouped by assigned owner and stage.",
    category: "Network",
    family: "Network",
    modules: ["buildings"],
    dateFilter: false,
  },
];

/**
 * Shared investor / broad partner-safe reports (aggregate metrics only).
 * Internet and DSTV partners use tighter type-specific catalogs below.
 */
const PARTNER_REPORT_IDS = new Set([
  "revenue-summary",
  "channel-breakdown",
  "collection-efficiency",
  "arpu-analysis",
  "subscriber-census",
  "package-distribution",
  "customers-by-pop-package",
  "building-occupancy",
  "agency-performance",
  "customer-lifecycle",
  "new-subscribers",
  "churn-analysis",
  "customer-cancellation",
  "monthly-payment-churn",
  "payment-frequency-mix",
  "business-health-summary",
  "revenue-by-package",
  "revenue-by-region",
  "active-customers",
  "expected-collections",
  "upcoming-invoices",
]);

/** Internet partner: counts, active/disconnected, collections so far and ahead. */
const INTERNET_PARTNER_REPORT_IDS = new Set([
  "active-customers",
  "subscriber-census",
  "package-distribution",
  "customers-by-pop-package",
  "building-occupancy",
  "revenue-summary",
  "collection-efficiency",
  "expected-collections",
  "upcoming-invoices",
  "new-subscribers",
  "churn-analysis",
  "monthly-payment-churn",
  "payment-frequency-mix",
  "revenue-by-package",
]);

/**
 * DSTV partner: strictly DSTV operational reports only.
 * No internal finance / internet / network catalog entries.
 * Ordered for listPartnerReportDefinitions prioritisation.
 */
const DSTV_PARTNER_REPORT_ORDER = [
  "dstv-iuc-roster",
  "dstv-customers-by-pop-building",
  "pop-cam-cards",
  "active-customers",
  "package-distribution",
];
const DSTV_PARTNER_REPORT_IDS = new Set(DSTV_PARTNER_REPORT_ORDER);

/**
 * Columns partners must never see or request — direct contact / personal identity.
 * Kept here so catalog, column picker, SQL selection, and export scrub share one list.
 */
const PARTNER_CONTACT_COLUMN_KEYS = new Set([
  "full_name",
  "customer_name",
  "name",
  "first_name",
  "middle_name",
  "last_name",
  "phone",
  "email",
  "business_name",
  "apartment_number",
  "block",
  "shop_location",
  "unit",
  "customer_type",
  "contact_phone",
  "contact_email",
  "contact_person",
  "contact_role",
]);

function isPartnerContactColumnKey(key) {
  return PARTNER_CONTACT_COLUMN_KEYS.has(String(key || "").trim());
}

function stripPartnerContactColumns(columns) {
  if (!Array.isArray(columns)) return columns;
  return columns.filter((col) => !isPartnerContactColumnKey(col?.key ?? col));
}

/** Drop contact keys from a comma-separated columns query (partners). */
function scrubPartnerColumnsParam(columnsParam) {
  if (columnsParam == null) return columnsParam;
  const raw = String(columnsParam).trim();
  if (!raw) return raw;
  if (raw.toLowerCase() === "all") return raw;
  return raw
    .split(",")
    .map((key) => key.trim())
    .filter((key) => key && !isPartnerContactColumnKey(key))
    .join(",");
}

function enrichReportDefinition(
  r,
  { allowPricing = true, omitContact = false, dstvPartnerAmount = null } = {}
) {
  const item = {
    ...r,
    available: r.available !== false,
    family: r.family || r.category,
    modules: resolveReportModules(r),
  };
  if (r.id === "dstv-iuc-roster") {
    item.columns = publicDstvIucRosterColumns({
      allowPricing,
      omitContact,
      dstvPartnerAmount,
    });
  } else if (omitContact && Array.isArray(item.columns)) {
    item.columns = stripPartnerContactColumns(item.columns);
  }
  return item;
}

function listReportDefinitions({
  allowPricing = true,
  module: moduleKey,
  omitContact = false,
  dstvPartnerAmount = null,
} = {}) {
  let defs = REPORT_DEFINITIONS.filter((r) => !r.hidden).map((r) =>
    enrichReportDefinition(r, { allowPricing, omitContact, dstvPartnerAmount })
  );
  if (moduleKey) {
    defs = defs.filter((r) => (r.modules || []).includes(moduleKey));
  }
  return defs;
}

function reportBelongsToModule(def, moduleKey) {
  if (!def || !moduleKey) return false;
  return resolveReportModules(def).includes(moduleKey);
}

function listPartnerReportDefinitions(partnerType, options = {}) {
  const dstvPartnerAmount =
    partnerType === "dstv" ? envDstvPartnerBaseAmount() : null;
  const defs = listReportDefinitions({
    ...options,
    omitContact: true,
    dstvPartnerAmount,
  }).filter((r) => isPartnerReport(r.id, partnerType));
  if (partnerType === "dstv") {
    const rank = new Map(DSTV_PARTNER_REPORT_ORDER.map((id, i) => [id, i]));
    defs.sort((a, b) => (rank.get(a.id) ?? 99) - (rank.get(b.id) ?? 99));
    const amountNote = dstvPartnerAmount
      ? ` Amounts use each building's DSTV partner rate (default ${formatReportKes(dstvPartnerAmount)} per account).`
      : "";
    return defs.map((r) => {
      if (r.id === "dstv-iuc-roster") {
        return {
          ...r,
          title: "DSTV IUC / Serial Roster",
          description:
            "IUC/serial numbers, account #, building, and service status for DSTV subscribers." +
            amountNote,
          columns: stripPartnerContactColumns(r.columns),
        };
      }
      if (r.id === "active-customers") {
        return {
          ...r,
          title: "DSTV Active & Disconnected",
          description:
            "DSTV account census by service status (active, disconnected/suspended, paused)." +
            amountNote,
        };
      }
      if (r.id === "package-distribution") {
        return {
          ...r,
          title: "DSTV Package Mix",
          description:
            "Active DSTV subscribers by package." + amountNote,
        };
      }
      if (r.id === "dstv-customers-by-pop-building") {
        return {
          ...r,
          title: "DSTV Customers by POP & Building",
          description:
            "Two views: totals per POP, then per building (with POP). Active / disconnected / paused and IUC assigned vs missing.",
        };
      }
      return {
        ...r,
        columns: stripPartnerContactColumns(r.columns),
      };
    });
  }
  if (partnerType === "internet") {
    return defs.map((r) => {
      if (r.id === "active-customers") {
        return {
          ...r,
          title: "Active & Disconnected Customers",
          description:
            "Customer census by service status — active vs disconnected/suspended.",
          columns: stripPartnerContactColumns(r.columns),
        };
      }
      if (r.id === "expected-collections") {
        return {
          ...r,
          description:
            "What is expected to be collected in the dates you choose (account # and amounts).",
          columns: stripPartnerContactColumns(r.columns),
        };
      }
      return {
        ...r,
        columns: stripPartnerContactColumns(r.columns),
      };
    });
  }
  return defs.map((r) => ({
    ...r,
    columns: stripPartnerContactColumns(r.columns),
  }));
}

function isPartnerReport(id, partnerType) {
  if (partnerType === "dstv") return DSTV_PARTNER_REPORT_IDS.has(id);
  if (partnerType === "internet") return INTERNET_PARTNER_REPORT_IDS.has(id);
  return PARTNER_REPORT_IDS.has(id);
}

function getReportDefinition(id) {
  return REPORT_DEFINITIONS.find((r) => r.id === id) || null;
}

function resolveDateRange(from, to) {
  return resolveKpiDateRange(from, to);
}

const MAX_FORECAST_WINDOW_DAYS = 366;

function forecastToday() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addForecastDays(iso, days) {
  const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function forecastSpanDays(from, to) {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.round((end - start) / 86400000);
}

/**
 * Inclusive projection window. Missing dates default to today through
 * today + defaultDays, which is the same end date the forecast store uses.
 */
function resolveForecastWindow(from, to, defaultDays = 30) {
  const today = forecastToday();
  const horizon = Math.min(
    MAX_FORECAST_WINDOW_DAYS,
    Math.max(0, Number(defaultDays) || 0)
  );
  let start = String(from || "").trim().slice(0, 10);
  let end = String(to || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) start = today;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) end = addForecastDays(start, horizon);
  if (start > end) {
    const swap = start;
    start = end;
    end = swap;
  }
  const days = forecastSpanDays(start, end);
  if (days > MAX_FORECAST_WINDOW_DAYS) {
    throw new Error(
      `Projection window can be at most ${MAX_FORECAST_WINDOW_DAYS} days.`
    );
  }
  return { from: start, to: end, days };
}

/** Missing or any value other than "exclude" keeps B2B customers in the report. */
function includeB2bFromParam(value) {
  return String(value || "").trim().toLowerCase() !== "exclude";
}

function b2bSummaryLine(includeB2b) {
  return { label: "B2B customers", value: includeB2b ? "Included" : "Excluded" };
}

/** Drop agency-billed houses when the viewer chose Exclude. */
function excludeB2bCustomerSql(alias = "c", includeB2b = true) {
  if (includeB2b !== false) return "";
  const p = alias ? `${alias}.` : "";
  return ` AND UPPER(COALESCE(${p}customer_type, '')) <> 'B2B'`;
}

function withB2bSummaryLine(summary, includeB2b) {
  if (!summary || typeof summary !== "object") return summary;
  const line = b2bSummaryLine(includeB2b);
  const lines = Array.isArray(summary.lines) ? summary.lines.filter(Boolean) : [];
  const without = lines.filter((item) => item.label !== "B2B customers");
  return { ...summary, lines: [...without, line] };
}

function currentMonthKey() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  return `${now.getFullYear()}-${month}`;
}

function resolveMonthRange(month) {
  const normalized = String(month || "").trim();
  if (!/^\d{4}-\d{2}$/.test(normalized)) {
    throw new Error("month must be in YYYY-MM format");
  }
  const [yearStr, monthStr] = normalized.split("-");
  const year = Number(yearStr);
  const monthNum = Number(monthStr);
  if (!Number.isFinite(year) || !Number.isFinite(monthNum) || monthNum < 1 || monthNum > 12) {
    throw new Error("month must be in YYYY-MM format");
  }
  // Use local calendar day — NOT Date#toISOString() (UTC shifts the last day
  // backward for positive-offset timezones, e.g. July → …-07-30).
  const lastDay = new Date(year, monthNum, 0).getDate();
  const start = `${yearStr}-${monthStr}-01`;
  const end = `${yearStr}-${monthStr}-${String(lastDay).padStart(2, "0")}`;
  return { month: normalized, from: start, to: end };
}

function resolveYearRange(year) {
  const normalized = String(year || "").trim();
  if (!/^\d{4}$/.test(normalized)) {
    throw new Error("year must be in YYYY format");
  }
  const yearNum = Number(normalized);
  if (!Number.isFinite(yearNum) || yearNum < 2000 || yearNum > 2100) {
    throw new Error("year must be in YYYY format");
  }
  return {
    year: normalized,
    from: `${normalized}-01-01`,
    to: `${normalized}-12-31`,
  };
}

/** Year plus optional inclusive month span (1–12). Defaults to full year. */
function resolveYearMonthSpan(year, monthFrom, monthTo) {
  const base = resolveYearRange(year);
  let fromM = Number(monthFrom);
  let toM = Number(monthTo);
  if (!Number.isFinite(fromM)) fromM = 1;
  if (!Number.isFinite(toM)) toM = 12;
  fromM = Math.min(12, Math.max(1, Math.trunc(fromM)));
  toM = Math.min(12, Math.max(1, Math.trunc(toM)));
  if (fromM > toM) {
    const swap = fromM;
    fromM = toM;
    toM = swap;
  }
  const fromMm = String(fromM).padStart(2, "0");
  const toMm = String(toM).padStart(2, "0");
  const lastDay = new Date(Number(base.year), toM, 0).getDate();
  return {
    year: base.year,
    monthFrom: fromM,
    monthTo: toM,
    from: `${base.year}-${fromMm}-01`,
    to: `${base.year}-${toMm}-${String(lastDay).padStart(2, "0")}`,
  };
}

function formatMonthSpanLabel(monthFrom, monthTo) {
  if (monthFrom === 1 && monthTo === 12) return "All months";
  if (monthFrom === monthTo) return MONTH_NAMES[monthFrom - 1];
  return `${MONTH_NAMES[monthFrom - 1]}–${MONTH_NAMES[monthTo - 1]}`;
}

function dateWhere(column, from, to) {
  const conditions = [`${column} >= ?`, `${column} <= ?`];
  const params = [from, `${to} 23:59:59`];
  return { clause: `WHERE ${conditions.join(" AND ")}`, params };
}

function formatRow(row, headers) {
  const out = {};
  for (const h of headers) {
    const val = row[h.key];
    out[h.key] = val == null ? "" : val;
  }
  return out;
}

function cleanReportName(value) {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function reportCalendarDay(value) {
  return toCalendarDate(value) || reportDateOnly(value);
}

/** Paid when nothing remains, Partial when some cash has landed, otherwise Unpaid. */
function invoicePaymentStatus(total, balanceDue) {
  const due = moneyAmount(balanceDue);
  const gross = moneyAmount(total);
  if (due <= 0) return "Paid";
  if (gross > due) return "Partial";
  return "Unpaid";
}

function withPaymentColumns(row, amountKey = "amount") {
  const rawAmount =
    row?.[amountKey] != null && row[amountKey] !== "" ? row[amountKey] : row?.total;
  const amount = moneyAmount(rawAmount);
  const balance = moneyAmount(Math.max(0, Number(row?.balance_due) || 0));
  const amountPaid = moneyAmount(Math.max(0, amount - balance));
  const next = {
    ...row,
    balance_due: balance,
    amount_paid: amountPaid,
    payment_status: invoicePaymentStatus(amount, balance),
  };
  next[amountKey] = amount;
  if (row?.customer_name != null) next.customer_name = cleanReportName(row.customer_name);
  if (row?.invoice_date != null || row?.record_date != null) {
    next.invoice_date = reportCalendarDay(row.invoice_date || row.record_date);
  }
  if (row?.due_date != null && row.due_date !== "") {
    next.due_date = reportCalendarDay(row.due_date);
  }
  return next;
}

function formatReportKes(value) {
  const n = moneyAmount(value);
  const negative = n < 0;
  const [whole, frac] = Math.abs(n).toFixed(2).split(".");
  const withCommas = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const shown = frac === "00" ? withCommas : `${withCommas}.${frac}`;
  return `${negative ? "-" : ""}${shown} KES`;
}

/** The chosen dates sit entirely before today, entirely after today, or across both. */
function classifyCollectionWindow(from, to, today) {
  const start = String(from || "").slice(0, 10);
  const end = String(to || "").slice(0, 10);
  const day = String(today || "").slice(0, 10);
  if (!start || !end || !day) return "mixed";
  if (end < day) return "past";
  if (start > day) return "future";
  return "mixed";
}

function isAllDatesSpan(from, to) {
  const start = String(from || "").slice(0, 10);
  const end = String(to || "").slice(0, 10);
  return start <= "2000-01-01" && end >= "2099-12-31";
}

function invoicesNoun(count, scope = "sent") {
  if (scope === "open") return count === 1 ? "open invoice" : "open invoices";
  return count === 1 ? "invoice" : "invoices";
}

function paidLead(paidCount, totalCount, tense) {
  const noun = invoicesNoun(totalCount);
  if (paidCount === totalCount) {
    return tense === "are"
      ? `All ${totalCount} ${noun} are already paid`
      : `All ${totalCount} ${noun} were paid`;
  }
  if (paidCount === 0) {
    return tense === "are"
      ? `None of the ${totalCount} ${noun} are paid yet`
      : `None of the ${totalCount} ${noun} were paid`;
  }
  const verb =
    paidCount === 1
      ? tense === "are"
        ? "is"
        : "was"
      : tense === "are"
        ? "are"
        : "were";
  if (tense === "are") {
    return `${paidCount} of ${totalCount} ${noun} ${verb} already paid`;
  }
  return `${paidCount} of ${totalCount} ${noun} ${verb} paid`;
}

function invoiceRowDate(row) {
  return String(row?.invoice_date || row?.record_date || "").slice(0, 10);
}

function invoiceAmountKey(rows) {
  return (rows || []).some((row) => row?.total != null && row.total !== "" && row.amount == null)
    ? "total"
    : "amount";
}

/**
 * Turn invoice rows into the sentence a viewer needs.
 * Past window: unpaid balance is what failed to collect.
 * Future window: paid rows are already in, and the open balance is still hoped for.
 * A window that crosses today splits those two figures by invoice date.
 */
function buildInvoiceCollectionSummary({ from, to, today, rows, scope = "sent" } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const day = String(today || "").slice(0, 10);
  const allDates = isAllDatesSpan(from, to);
  const kind = allDates ? "mixed" : classifyCollectionWindow(from, to, day);
  let paidCount = 0;
  let partialCount = 0;
  let unpaidCount = 0;
  for (const row of list) {
    const status =
      row?.payment_status ||
      invoicePaymentStatus(row?.total ?? row?.amount, row?.balance_due);
    if (status === "Paid") paidCount += 1;
    else if (status === "Partial") partialCount += 1;
    else unpaidCount += 1;
  }
  const amountKey = invoiceAmountKey(list);
  const invoiced = sumReportMoney(list, amountKey);
  const collected = sumReportMoney(list, "amount_paid");
  const open = sumReportMoney(list, "balance_due");
  const failed =
    kind === "past"
      ? open
      : kind === "future"
        ? 0
        : sumReportMoney(
            list.filter((row) => {
              const sent = invoiceRowDate(row);
              return sent && sent < day;
            }),
            "balance_due"
          );
  const hope =
    kind === "future"
      ? open
      : kind === "past"
        ? 0
        : sumReportMoney(
            list.filter((row) => {
              const sent = invoiceRowDate(row);
              return !sent || sent >= day;
            }),
            "balance_due"
          );
  const n = list.length;
  const noun = invoicesNoun(n, scope);

  let headline;
  if (n === 0) {
    if (scope === "open" && allDates) headline = "No invoices are open.";
    else if (scope === "open") headline = "No open invoices were sent in this period.";
    else if (kind === "future") headline = "No invoices have been sent for these dates yet.";
    else headline = "No invoices were sent in this period.";
  } else if (scope === "open" && kind === "past") {
    headline = `You failed to collect ${formatReportKes(open)} across ${n} ${noun}.`;
  } else if (scope === "open" && kind === "future") {
    headline = `You hope to collect ${formatReportKes(open)} across ${n} ${noun} dated ahead.`;
  } else if (scope === "open") {
    const bits = [`${n} ${noun} still have a balance.`];
    if (failed > 0) {
      bits.push(`You failed to collect ${formatReportKes(failed)} on ones dated before today.`);
    }
    if (hope > 0) {
      bits.push(`You hope to collect ${formatReportKes(hope)} on ones dated today or later.`);
    }
    headline = bits.join(" ");
  } else if (kind === "past") {
    headline =
      open <= 0
        ? `${paidLead(paidCount, n, "were")}.`
        : `${paidLead(paidCount, n, "were")}. You failed to collect ${formatReportKes(open)}.`;
  } else if (kind === "future") {
    const collectedBit = collected > 0 ? ` (${formatReportKes(collected)})` : "";
    headline =
      open <= 0
        ? `${paidLead(paidCount, n, "are")}${collectedBit}. Nothing more is left to collect.`
        : `${paidLead(paidCount, n, "are")}${collectedBit}. You hope to collect ${formatReportKes(open)}.`;
  } else {
    const bits = [`${paidLead(paidCount, n, "are")}.`];
    if (failed > 0) {
      bits.push(`You failed to collect ${formatReportKes(failed)} on invoices dated before today.`);
    }
    if (hope > 0) {
      bits.push(`You hope to collect ${formatReportKes(hope)} on invoices dated today or later.`);
    }
    if (failed <= 0 && hope <= 0) bits.push("Nothing is left to collect.");
    headline = bits.join(" ");
  }

  // Headline carries paid / failed / hope. Keep only the two money figures
  // that are not already spelled out there.
  const lines = [];
  if (n > 0 && scope !== "open") {
    lines.push({ label: "Invoiced (KES)", value: invoiced });
    lines.push({ label: "Collected (KES)", value: collected });
  }

  return {
    total: n,
    totalLabel: scope === "open" ? "Open invoices" : "Invoices",
    headline,
    window: kind,
    lines,
  };
}

function buildOpenBalanceHeadline({ from, to, today, invoiceCount, open, failed, hope } = {}) {
  const n = Number(invoiceCount) || 0;
  const noun = n === 1 ? "invoice" : "invoices";
  const allDates = isAllDatesSpan(from, to);
  const kind = allDates ? "all" : classifyCollectionWindow(from, to, today);
  const openAmount = moneyAmount(open);
  const failedAmount = moneyAmount(kind === "past" ? open : failed);
  const hopeAmount = moneyAmount(kind === "future" ? open : hope);
  let headline = "No invoices are open.";
  if (n === 0 && !allDates) headline = "No open invoices were sent in this period.";
  else if (n > 0 && kind === "past") {
    headline = `You failed to collect ${formatReportKes(openAmount)} across ${n} open ${noun}.`;
  } else if (n > 0 && kind === "future") {
    headline = `You hope to collect ${formatReportKes(openAmount)} across ${n} open ${noun} dated ahead.`;
  } else if (n > 0) {
    const bits = [`${formatReportKes(openAmount)} is still open across ${n} ${noun}.`];
    if (failedAmount > 0) {
      bits.push(`You failed to collect ${formatReportKes(failedAmount)} on invoices dated before today.`);
    }
    if (hopeAmount > 0) {
      bits.push(`You hope to collect ${formatReportKes(hopeAmount)} on invoices dated today or later.`);
    }
    headline = bits.join(" ");
  }
  return { window: kind, headline, lines: [] };
}

async function revenueSummary(from, to) {
  const headers = [
    { key: "day", label: "Date" },
    { key: "total_count", label: "Receipts" },
    { key: "success_count", label: "Collected receipts" },
    { key: "failed_count", label: "Gateway failures" },
    { key: "revenue", label: "Collected (KES)" },
  ];
  const rows = await query(
    `SELECT pay.paid_on AS day,
      COUNT(*) AS total_count,
      COUNT(*) AS success_count,
      0 AS failed_count,
      COALESCE(SUM(pay.amount), 0) AS revenue
     FROM ${periodCollectionsSql()} pay
     JOIN customers c ON c.id = pay.customer_id
     WHERE 1=1${dstvCustomerSql("c")}
     GROUP BY pay.paid_on
     ORDER BY day ASC`,
    collectionDateParams(from, to)
  );
  const totalAmount = rows.reduce((s, r) => s + Number(r.revenue || 0), 0);
  return {
    title: "Revenue Summary",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    summary: {
      total: rows.length,
      totalLabel: "Days",
      totalAmount: Math.round(totalAmount * 100) / 100,
      lines: [
        { label: "Collected (KES)", value: Math.round(totalAmount * 100) / 100 },
        { label: "Source", value: "Zoho Books, plus M-Pesa receipts not already in Books" },
      ],
    },
  };
}

async function transactionList(from, to) {
  const headers = [
    { key: "created_at", label: "Date" },
    { key: "mpesa_receipt", label: "Receipt" },
    { key: "phone", label: "Phone" },
    { key: "account_reference", label: "Account Ref" },
    { key: "amount", label: "Amount (KES)" },
    { key: "status", label: "Status" },
    { key: "channel", label: "Channel" },
  ];
  const { clause, params } = dateWhere("created_at", from, to);
  const rows = await query(
    `SELECT created_at, mpesa_receipt, phone, account_reference, amount, status, channel
     FROM payment_transactions ${clause}
     ORDER BY created_at DESC
     LIMIT 5000`,
    params
  );
  return {
    title: "Payment Transactions",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
  };
}

async function failedPayments(from, to) {
  const headers = [
    { key: "created_at", label: "Date" },
    { key: "phone", label: "Phone" },
    { key: "account_reference", label: "Account Ref" },
    { key: "amount", label: "Amount (KES)" },
    { key: "result_code", label: "Result Code" },
    { key: "result_desc", label: "Description" },
    { key: "channel", label: "Channel" },
  ];
  const rows = await query(
    `SELECT created_at, phone, account_reference, amount, result_code, result_desc, channel
     FROM payment_transactions
     WHERE status = 'FAILED' AND created_at >= ? AND created_at <= ?
     ORDER BY created_at DESC
     LIMIT 5000`,
    [from, `${to} 23:59:59`]
  );
  return {
    title: "Failed Payments",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
  };
}

async function channelBreakdown(from, to) {
  const headers = [
    { key: "channel", label: "Channel" },
    { key: "total_count", label: "Receipts" },
    { key: "success_count", label: "Collected receipts" },
    { key: "failed_count", label: "Gateway failures" },
    { key: "revenue", label: "Collected (KES)" },
  ];
  const rows = await query(
    `SELECT COALESCE(NULLIF(TRIM(pay.channel), ''), 'Unknown') AS channel,
      COUNT(*) AS total_count,
      COUNT(*) AS success_count,
      0 AS failed_count,
      COALESCE(SUM(pay.amount), 0) AS revenue
     FROM ${periodCollectionsSql()} pay
     JOIN customers c ON c.id = pay.customer_id
     WHERE 1=1${dstvCustomerSql("c")}
     GROUP BY COALESCE(NULLIF(TRIM(pay.channel), ''), 'Unknown')
     ORDER BY revenue DESC`,
    collectionDateParams(from, to)
  );
  return {
    title: "Channel Breakdown",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    summary: {
      totalAmount: rows.reduce((s, r) => s + Number(r.revenue || 0), 0),
    },
  };
}

async function topCustomers(from, to) {
  const headers = [
    { key: "customer_number", label: "Customer No." },
    { key: "phone", label: "Phone" },
    { key: "payments", label: "Payments" },
    { key: "total_spent", label: "Total Spent (KES)" },
    { key: "last_payment", label: "Last Payment" },
  ];
  const rows = await query(
    `SELECT c.customer_number,
      c.phone,
      COUNT(*) AS payments,
      COALESCE(SUM(pay.amount), 0) AS total_spent,
      MAX(pay.paid_on) AS last_payment
     FROM ${periodCollectionsSql()} pay
     JOIN customers c ON c.id = pay.customer_id
     WHERE 1=1${dstvCustomerSql("c")}
     GROUP BY c.id, c.customer_number, c.phone
     ORDER BY total_spent DESC
     LIMIT 500`,
    collectionDateParams(from, to)
  );
  return {
    title: "Top Customers by Spend",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
  };
}

async function subscriberCensus() {
  const headers = [
    { key: "building", label: "Building" },
    { key: "customer_type", label: "Type" },
    { key: "active_count", label: "Active" },
    { key: "cancelled_count", label: "Cancelled" },
    { key: "total_count", label: "Total" },
  ];
  const rows = await query(
    `SELECT b.name AS building, c.customer_type,
      SUM(CASE WHEN c.status = 'active' THEN 1 ELSE 0 END) AS active_count,
      SUM(CASE WHEN c.status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_count,
      COUNT(*) AS total_count
     FROM customers c
     JOIN buildings b ON b.id = c.building_id
     WHERE 1=1${dstvCustomerSql("c")}
     GROUP BY b.name, c.customer_type
     ORDER BY b.name, c.customer_type`
  );
  return {
    title: "Subscriber Census",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
  };
}

async function packageDistribution({ dstvPartnerAmount = null } = {}) {
  const usePartnerRates = resolveDstvPartnerBaseAmount(dstvPartnerAmount) != null;
  const headers = [
    { key: "building", label: "Building" },
    { key: "package", label: "Package" },
    { key: "mbps", label: "Mbps" },
    { key: "frequency", label: "Frequency" },
    { key: "active_count", label: "Active Subscribers" },
    { key: "cancelled_count", label: "Cancelled" },
    ...(usePartnerRates
      ? [
          { key: "unit_amount", label: dstvPartnerAmountLabel() },
          { key: "total_amount", label: "Total DSTV amount (KES)" },
        ]
      : []),
  ];
  const rows = await query(
    `SELECT b.name AS building, p.name AS package, p.mbps,
      p.payment_frequency AS frequency,
      b.dstv_partner_amount,
      SUM(CASE WHEN c.status = 'active' THEN 1 ELSE 0 END) AS active_count,
      SUM(CASE WHEN c.status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_count
     FROM customers c
     JOIN products p ON p.id = c.product_id
     JOIN buildings b ON b.id = c.building_id
     WHERE 1=1${dstvProductSql("p")}
     GROUP BY b.id, b.name, b.dstv_partner_amount, p.name, p.mbps, p.payment_frequency
     ORDER BY b.name, p.mbps DESC`
  );
  let totalAmount = 0;
  const mapped = rows.map((r) => {
    const active = Number(r.active_count) || 0;
    const rate = usePartnerRates ? buildingDstvPartnerAmount(r) : null;
    const rowTotal = rate != null ? Math.round(active * rate * 100) / 100 : null;
    if (rowTotal != null) totalAmount += rowTotal;
    return formatRow(
      {
        ...r,
        unit_amount: rate != null ? rate : "",
        total_amount: rowTotal != null ? rowTotal : "",
      },
      headers
    );
  });
  return {
    title: "Package Distribution",
    headers,
    rows: mapped,
    summary: usePartnerRates
      ? {
          total: mapped.length,
          totalLabel: "Package rows",
          totalAmount: Math.round(totalAmount * 100) / 100,
          totalAmountLabel: "Total DSTV amount (KES)",
        }
      : undefined,
  };
}

/**
 * One row per catalog package. `tisp_name` is the PackageDescription sent to TISP.
 * DSTV Only packages are billed in Zoho and are never created on TISP.
 */
function formatPackageTispCatalogRow(row) {
  const { tispLabelFromProduct } = require("../controllers/tisp.controller");
  const premise = String(row.premise || row.premise_type || "apartment")
    .trim()
    .toLowerCase();
  const packageName = row.package_name || row.name || "";
  const tispName = tispLabelFromProduct({
    planName: row.plan_name || row.planName,
    categoryName: row.category_name || row.categoryName || row.category,
    categoryCode: row.category_code || row.categoryCode,
    productName: packageName,
    name: packageName,
    paymentFrequency:
      row.frequency || row.payment_frequency || row.paymentFrequency || "monthly",
    price: row.price,
    mbps: row.mbps,
    extraBandwidth: row.extra_mbps ?? row.extra_bandwidth ?? row.extraBandwidth ?? 0,
    hasDstv: row.has_dstv ?? row.hasDstv,
    has_dstv: row.has_dstv ?? row.hasDstv,
  });
  const active = Number(row.is_active ?? row.isActive) === 1;
  return {
    building: row.building || row.building_name || row.buildingName || "",
    pop: row.pop || row.pop_name || row.popName || "",
    premise: premise === "shop" ? "Shop" : "Apartment",
    package_name: formatProductNameForDisplay(packageName),
    category: row.category || row.category_name || row.categoryName || "",
    plan: row.plan_name || row.planName || "",
    frequency: row.frequency || row.payment_frequency || row.paymentFrequency || "",
    mbps: row.mbps ?? "",
    extra_mbps: row.extra_mbps ?? row.extra_bandwidth ?? row.extraBandwidth ?? 0,
    price: row.price ?? "",
    tisp_name: tispName || "Not sent to TISP",
    active: active ? "Yes" : "No",
  };
}

async function packageTispCatalog() {
  const headers = [
    { key: "building", label: "Building" },
    { key: "pop", label: "POP" },
    { key: "premise", label: "Premise" },
    { key: "package_name", label: "Package" },
    { key: "category", label: "Category" },
    { key: "plan", label: "Plan" },
    { key: "frequency", label: "Billing" },
    { key: "mbps", label: "Mbps" },
    { key: "extra_mbps", label: "Extra Mbps" },
    { key: "price", label: "Price (KES)" },
    { key: "tisp_name", label: "TISP package name" },
    { key: "active", label: "Active" },
  ];
  const rows = await query(
    `SELECT b.name AS building,
            pop.name AS pop,
            p.premise_type AS premise,
            p.name AS package_name,
            c.name AS category,
            c.code AS category_code,
            pl.name AS plan_name,
            p.payment_frequency AS frequency,
            p.mbps,
            p.extra_bandwidth AS extra_mbps,
            p.price,
            p.has_dstv,
            p.is_active
     FROM products p
     JOIN buildings b ON b.id = p.building_id
     JOIN pops pop ON pop.id = b.pop_id
     LEFT JOIN package_plan_variants v ON v.id = p.plan_variant_id
     LEFT JOIN package_plans pl ON pl.id = v.plan_id
     LEFT JOIN package_categories c ON c.id = pl.category_id
     WHERE 1=1${dstvProductSql("p")}
     ORDER BY b.name ASC,
              c.sort_order ASC,
              pl.sort_order ASC,
              FIELD(p.payment_frequency, 'monthly', 'quarterly', 'yearly'),
              p.premise_type ASC,
              p.mbps ASC,
              p.extra_bandwidth ASC,
              p.price ASC,
              p.id ASC`
  );
  return {
    title: "Package Catalog",
    headers,
    rows: rows.map((row) => formatRow(formatPackageTispCatalogRow(row), headers)),
    summary: {
      total: rows.length,
      totalLabel: "Packages",
    },
  };
}

/**
 * Customers grouped by POP (building) and package with package amounts.
 * Amounts use each customer's package_price; totals cover active subscribers only.
 */
async function customersByPopPackage() {
  const headers = [
    { key: "pop", label: "POP" },
    { key: "building", label: "Building" },
    { key: "package", label: "Package" },
    { key: "mbps", label: "Mbps" },
    { key: "frequency", label: "Frequency" },
    { key: "customers", label: "Active Customers" },
    { key: "unit_amount", label: "Package Amount (KES)" },
    { key: "total_amount", label: "Total Amount (KES)" },
  ];
  const rows = await query(
    `SELECT pop.name AS pop,
            b.name AS building,
            p.name AS \`package\`,
            p.mbps,
            c.payment_frequency AS frequency,
            COUNT(*) AS customers,
            ROUND(AVG(c.package_price), 2) AS unit_amount,
            ROUND(SUM(c.package_price), 2) AS total_amount
     FROM customers c
     JOIN products p ON p.id = c.product_id
     JOIN buildings b ON b.id = c.building_id
     JOIN pops pop ON pop.id = b.pop_id
     WHERE c.status = 'active'${dstvProductSql("p")}
     GROUP BY pop.id, pop.name, b.id, b.name, p.id, p.name, p.mbps, c.payment_frequency
     ORDER BY pop.name ASC, b.name ASC, total_amount DESC, p.mbps DESC`
  );

  let totalCustomers = 0;
  let totalAmount = 0;
  for (const row of rows) {
    totalCustomers += Number(row.customers) || 0;
    totalAmount += Number(row.total_amount) || 0;
  }

  const formatted = rows.map((r) => formatRow(r, headers));
  formatted.push(
    formatRow(
      {
        pop: "TOTAL",
        building: "",
        package: "",
        mbps: "",
        frequency: "",
        customers: totalCustomers,
        unit_amount: "",
        total_amount: Math.round(totalAmount * 100) / 100,
      },
      headers
    )
  );

  return {
    title: "Customers by POP & Package",
    headers,
    rows: formatted,
    summary: {
      activeCustomers: totalCustomers,
      totalAmount: Math.round(totalAmount * 100) / 100,
    },
  };
}

async function buildingOccupancy() {
  const headers = [
    { key: "building", label: "Building" },
    { key: "active_customers", label: "Active Customers" },
    { key: "unique_apartments", label: "Occupied Apartments" },
    { key: "c2b_count", label: "C2B" },
    { key: "b2b_count", label: "B2B" },
  ];
  const rows = await query(
    `SELECT b.name AS building,
      SUM(CASE WHEN c.status = 'active' THEN 1 ELSE 0 END) AS active_customers,
      COUNT(DISTINCT CASE WHEN c.status = 'active' THEN c.apartment_number END) AS unique_apartments,
      SUM(CASE WHEN c.status = 'active' AND c.customer_type = 'C2B' THEN 1 ELSE 0 END) AS c2b_count,
      SUM(CASE WHEN c.status = 'active' AND c.customer_type = 'B2B' THEN 1 ELSE 0 END) AS b2b_count
     FROM buildings b
     LEFT JOIN customers c ON c.building_id = b.id${dstvCustomerSql("c")}
     GROUP BY b.id, b.name
     ORDER BY active_customers DESC`
  );
  return {
    title: "Building Occupancy",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
  };
}

async function agencyPerformance(from, to) {
  const headers = [
    { key: "agency", label: "Agency" },
    { key: "email", label: "Email" },
    { key: "phone", label: "Phone" },
    { key: "active_customers", label: "Active Customers" },
    { key: "total_customers", label: "Total Customers" },
    { key: "revenue", label: "Revenue (KES)" },
  ];
  const rows = await query(
    `SELECT a.name AS agency, a.email, a.phone,
      SUM(CASE WHEN c.status = 'active' THEN 1 ELSE 0 END) AS active_customers,
      COUNT(DISTINCT c.id) AS total_customers,
      COALESCE(rev.revenue, 0) AS revenue
     FROM agencies a
     LEFT JOIN customers c ON c.agency_id = a.id
     LEFT JOIN (
       SELECT c2.agency_id, COALESCE(SUM(pay.amount), 0) AS revenue
       FROM ${periodCollectionsSql()} pay
       JOIN customers c2 ON c2.id = pay.customer_id
       GROUP BY c2.agency_id
     ) rev ON rev.agency_id = a.id
     WHERE 1=1${dstvCustomerSql("c")}
     GROUP BY a.id, a.name, a.email, a.phone, rev.revenue
     ORDER BY revenue DESC`,
    collectionDateParams(from, to)
  );
  return {
    title: "Agency Performance",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
  };
}

async function tispSyncHealth() {
  const headers = [
    { key: "customer_number", label: "Customer No." },
    { key: "full_name", label: "Name" },
    { key: "building", label: "Building" },
    { key: "tisp_sync_status", label: "Sync Status" },
    { key: "tisp_sync_error", label: "Error" },
    { key: "status", label: "Subscription" },
  ];
  const rows = await query(
    `SELECT c.customer_number,
      CONCAT(c.first_name, ' ', COALESCE(c.middle_name, ''), ' ', c.last_name) AS full_name,
      b.name AS building,
      c.tisp_sync_status, c.tisp_sync_error, c.status
     FROM customers c
     JOIN buildings b ON b.id = c.building_id
     WHERE c.status = 'active'
     ORDER BY
       CASE c.tisp_sync_status WHEN 'failed' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END,
       c.customer_number
     LIMIT 5000`
  );
  return {
    title: "TISP Sync Health",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
  };
}

async function customerLifecycle(from, to) {
  const headers = [
    { key: "created_at", label: "Date" },
    { key: "customer_number", label: "Customer No." },
    { key: "customer_name", label: "Name" },
    { key: "event_type", label: "Event" },
    { key: "old_product", label: "Old Package" },
    { key: "new_product", label: "New Package" },
    { key: "notes", label: "Notes" },
  ];
  const { clause, params } = dateWhere("e.created_at", from, to);
  const rows = await query(
    `SELECT e.created_at, c.customer_number,
      CONCAT(c.first_name, ' ', c.last_name) AS customer_name,
      e.event_type,
      op.name AS old_product, np.name AS new_product, e.notes
     FROM customer_events e
     JOIN customers c ON c.id = e.customer_id
     LEFT JOIN products op ON op.id = e.old_product_id
     LEFT JOIN products np ON np.id = e.new_product_id
     ${clause}${dstvCustomerSql("c")}
     ORDER BY e.created_at DESC
     LIMIT 5000`,
    params
  );
  return {
    title: "Customer Lifecycle Events",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
  };
}

async function reconnectionReport(from, to, { search } = {}) {
  const { buildConnectionLogReport } = require("./connectionLogStore");
  return buildConnectionLogReport({ from, to, search });
}

async function apiErrors(from, to) {
  const headers = [
    { key: "created_at", label: "Date" },
    { key: "service", label: "Service" },
    { key: "operation", label: "Operation" },
    { key: "endpoint", label: "Endpoint" },
    { key: "http_status", label: "HTTP Status" },
    { key: "error_message", label: "Error" },
    { key: "customer_number", label: "Customer No." },
  ];
  const rows = await query(
    `SELECT created_at, service, operation, endpoint, http_status,
      error_message, customer_number
     FROM api_call_logs
     WHERE status = 'failure' AND created_at >= ? AND created_at <= ?
     ORDER BY created_at DESC
     LIMIT 5000`,
    [from, `${to} 23:59:59`]
  );
  return {
    title: "API Error Log",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
  };
}

async function newSubscribers(from, to) {
  const headers = [
    { key: "created_at", label: "Created" },
    { key: "customer_number", label: "Customer No." },
    { key: "full_name", label: "Name" },
    { key: "phone", label: "Phone" },
    { key: "building", label: "Building" },
    { key: "package", label: "Package" },
    { key: "customer_type", label: "Type" },
    { key: "package_price", label: "Price (KES)" },
  ];
  const { clause, params } = dateWhere("c.created_at", from, to);
  const rows = await query(
    `SELECT c.created_at, c.customer_number,
      CONCAT(c.first_name, ' ', COALESCE(c.middle_name, ''), ' ', c.last_name) AS full_name,
      c.phone, b.name AS building, p.name AS package,
      c.customer_type, c.package_price
     FROM customers c
     JOIN buildings b ON b.id = c.building_id
     JOIN products p ON p.id = c.product_id
     ${clause}${dstvProductSql("p")}
     ORDER BY c.created_at DESC
     LIMIT 5000`,
    params
  );
  return {
    title: "New Subscribers",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
  };
}

async function integrationEvents(from, to) {
  const headers = [
    { key: "created_at", label: "Date" },
    { key: "source", label: "Source" },
    { key: "customer_no", label: "Customer No." },
    { key: "amount", label: "Amount (KES)" },
    { key: "status", label: "Status" },
    { key: "outcome", label: "Outcome" },
    { key: "channel", label: "Channel" },
    { key: "reference_id", label: "Reference" },
  ];
  const { clause, params } = dateWhere("created_at", from, to);
  const rows = await query(
    `SELECT created_at, source, customer_no, amount, status, outcome, channel, reference_id
     FROM integration_events ${clause}
     ORDER BY created_at DESC
     LIMIT 5000`,
    params
  );
  return {
    title: "Integration Events",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
  };
}

async function collectionEfficiency(from, to) {
  const headers = [
    { key: "day", label: "Date" },
    { key: "total_count", label: "Receipts" },
    { key: "success_count", label: "Collected receipts" },
    { key: "failed_count", label: "Gateway failures" },
    { key: "success_rate", label: "Gateway success (%)" },
    { key: "revenue", label: "Collected (KES)" },
  ];
  const [rows, [gateway]] = await Promise.all([
    query(
      `SELECT pay.paid_on AS day,
        COUNT(*) AS total_count,
        COUNT(*) AS success_count,
        0 AS failed_count,
        NULL AS success_rate,
        COALESCE(SUM(pay.amount), 0) AS revenue
       FROM ${periodCollectionsSql()} pay
       JOIN customers c ON c.id = pay.customer_id
       WHERE 1=1${dstvCustomerSql("c")}
       GROUP BY pay.paid_on
       ORDER BY day ASC`,
      collectionDateParams(from, to)
    ),
    query(
      `SELECT COUNT(*) AS attempts,
              SUM(CASE WHEN status = 'SUCCESS' THEN 1 ELSE 0 END) AS success_count
       FROM payment_transactions
       WHERE created_at >= ? AND created_at <= ?`,
      [from, `${to} 23:59:59`]
    ).catch(() => [{ attempts: 0, success_count: 0 }]),
  ]);
  const attempts = Number(gateway?.attempts || 0);
  const gatewayRate =
    attempts > 0
      ? Math.round((Number(gateway.success_count || 0) / attempts) * 1000) / 10
      : null;
  const totalAmount = rows.reduce((s, r) => s + Number(r.revenue || 0), 0);
  return {
    title: "Collection Efficiency",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    summary: {
      total: rows.length,
      totalLabel: "Days",
      totalAmount: Math.round(totalAmount * 100) / 100,
      lines: [
        { label: "Collected (KES)", value: Math.round(totalAmount * 100) / 100 },
        {
          label: "Gateway success",
          value: gatewayRate == null ? "No M-Pesa attempts in this period" : `${gatewayRate}%`,
        },
      ],
    },
  };
}

async function arpuAnalysis(from, to) {
  const headers = [
    { key: "building", label: "Building" },
    { key: "payers", label: "Paying Customers" },
    { key: "revenue", label: "Revenue (KES)" },
    { key: "arpu", label: "ARPU (KES)" },
  ];
  const rows = await query(
    `SELECT b.name AS building,
      COUNT(DISTINCT pay.customer_id) AS payers,
      COALESCE(SUM(pay.amount), 0) AS revenue,
      ROUND(COALESCE(SUM(pay.amount), 0) / NULLIF(COUNT(DISTINCT pay.customer_id), 0), 0) AS arpu
     FROM ${periodCollectionsSql()} pay
     JOIN customers c ON c.id = pay.customer_id
     LEFT JOIN buildings b ON b.id = c.building_id
     WHERE 1=1${dstvCustomerSql("c")}
     GROUP BY b.id, b.name
     HAVING payers > 0
     ORDER BY arpu DESC`,
    collectionDateParams(from, to)
  );
  return {
    title: "ARPU by Building",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
  };
}

/** Prefer the stored cancellation reason; older cancels only have it in the event note. */
function resolveMoveOutReason(cancellationReason, eventNotes) {
  const direct = String(cancellationReason || "").trim();
  if (direct) return direct;
  const notes = String(eventNotes || "").trim();
  if (!notes) return "";
  const labeled = notes.match(/^Reason:\s*(.*?)(?:\s*·|$)/i);
  if (labeled && labeled[1].trim()) return labeled[1].trim();
  return notes;
}

function originalCustomerNumber(historyNumber, archivedNumber) {
  const fromHistory = String(historyNumber || "").trim();
  if (fromHistory) return fromHistory.toUpperCase();
  return liveCustomerNumber(archivedNumber);
}

function reportDateOnly(value) {
  if (value == null || value === "") return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  return String(value).slice(0, 10);
}

function reportDateTime(value) {
  if (value == null || value === "") return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().replace("T", " ").slice(0, 16);
  }
  return String(value).replace("T", " ").slice(0, 16);
}

async function customerCancellationReport(from, to) {
  const headers = [
    { key: "cancelled_at", label: "Cancelled" },
    { key: "moved_out_at", label: "Moved out" },
    { key: "original_customer_number", label: "Customer No." },
    { key: "customer_number", label: "Archived account no." },
    { key: "full_name", label: "Name" },
    { key: "phone", label: "Phone" },
    { key: "email", label: "Email" },
    { key: "customer_type", label: "Type" },
    { key: "premise_type", label: "Premise" },
    { key: "business_name", label: "Business name" },
    { key: "agency", label: "Agency" },
    { key: "building", label: "Building" },
    { key: "block", label: "Block" },
    { key: "apartment_number", label: "Unit" },
    { key: "shop_location", label: "Shop location" },
    { key: "package", label: "Package" },
    { key: "package_price", label: "Price (KES)" },
    { key: "payment_frequency", label: "Billing" },
    { key: "custom_period_days", label: "Custom period (days)" },
    { key: "tv_count", label: "TVs" },
    { key: "extra_decoder_count", label: "Extra decoders" },
    { key: "subscription_status", label: "Service status" },
    { key: "last_payment_date", label: "Last payment" },
    { key: "created_at", label: "Signed up" },
    { key: "tenure_days", label: "Tenure (days)" },
    { key: "ip_address", label: "IP at move-out" },
    { key: "move_out_reason", label: "Move-out reason" },
    { key: "onu_collected_at", label: "ONU collected" },
    { key: "dstv_decoder_collected_at", label: "DSTV decoder collected" },
  ];

  const rows = await query(
    `SELECT
       COALESCE(ev.created_at, h.moved_out_at, c.updated_at) AS cancelled_at,
       h.moved_out_at,
       c.customer_number,
       h.customer_number AS history_customer_number,
       TRIM(CONCAT_WS(' ',
         NULLIF(TRIM(c.first_name), ''),
         NULLIF(TRIM(c.middle_name), ''),
         NULLIF(TRIM(c.last_name), '')
       )) AS full_name,
       c.phone,
       c.email,
       c.customer_type,
       c.premise_type,
       c.business_name,
       a.name AS agency,
       b.name AS building,
       c.block,
       c.apartment_number,
       c.shop_location,
       p.name AS package,
       c.package_price,
       c.payment_frequency,
       c.custom_period_days,
       c.tv_count,
       c.extra_decoder_count,
       c.subscription_status,
       c.last_payment_date,
       c.created_at,
       DATEDIFF(COALESCE(ev.created_at, h.moved_out_at, c.updated_at), c.created_at) AS tenure_days,
       NULLIF(TRIM(h.ip_address), '') AS ip_address,
       c.cancellation_reason,
       ev.notes AS cancel_notes,
       COALESCE(c.onu_collected_at, h.onu_collected_at) AS onu_collected_at,
       COALESCE(c.dstv_decoder_collected_at, h.dstv_decoder_collected_at) AS dstv_decoder_collected_at
     FROM customers c
     JOIN buildings b ON b.id = c.building_id
     JOIN products p ON p.id = c.product_id
     LEFT JOIN agencies a ON a.id = c.agency_id
     LEFT JOIN apartment_history h
       ON h.id = (
         SELECT MAX(h2.id)
         FROM apartment_history h2
         WHERE h2.customer_id = c.id AND h2.reason = 'cancel'
       )
     LEFT JOIN customer_events ev
       ON ev.id = (
         SELECT MAX(e2.id)
         FROM customer_events e2
         WHERE e2.customer_id = c.id AND e2.event_type = 'cancel'
       )
     WHERE c.status = 'cancelled'
       AND COALESCE(ev.created_at, h.moved_out_at, c.updated_at) >= ?
       AND COALESCE(ev.created_at, h.moved_out_at, c.updated_at) <= ?
       ${dstvProductSql("p")}
     ORDER BY cancelled_at DESC
     LIMIT 10000`,
    [from, `${to} 23:59:59`]
  );

  const mapped = rows.map((row) => {
    const moveOutReason = resolveMoveOutReason(row.cancellation_reason, row.cancel_notes);
    return formatRow(
      {
        ...row,
        cancelled_at: reportDateTime(row.cancelled_at),
        moved_out_at: reportDateTime(row.moved_out_at),
        created_at: reportDateTime(row.created_at),
        last_payment_date: reportDateOnly(row.last_payment_date),
        onu_collected_at: reportDateOnly(row.onu_collected_at),
        dstv_decoder_collected_at: reportDateOnly(row.dstv_decoder_collected_at),
        original_customer_number: originalCustomerNumber(
          row.history_customer_number,
          row.customer_number
        ),
        full_name: String(row.full_name || "").replace(/\s+/g, " ").trim(),
        move_out_reason: moveOutReason,
        subscription_status: String(row.subscription_status || "").trim()
          ? normalizeSubscriptionStatus(row.subscription_status)
          : "Cancelled",
      },
      headers
    );
  });

  const reasonCounts = new Map();
  for (const row of mapped) {
    const label = String(row.move_out_reason || "").trim() || "Not recorded";
    reasonCounts.set(label, (reasonCounts.get(label) || 0) + 1);
  }
  const reasonLines = [...reasonCounts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 8)
    .map(([label, count]) => ({ label, value: count }));

  return {
    title: "Customer Cancellation Report",
    headers,
    rows: mapped,
    summary: {
      total: mapped.length,
      totalLabel: "Cancellations",
      lines: reasonLines,
    },
  };
}

async function churnAnalysis(from, to) {
  const headers = [
    { key: "cancelled_at", label: "Cancelled" },
    { key: "customer_number", label: "Customer No." },
    { key: "full_name", label: "Name" },
    { key: "building", label: "Building" },
    { key: "package", label: "Last Package" },
    { key: "customer_type", label: "Type" },
    { key: "cancellation_reason", label: "Reason" },
    { key: "onu_collected_at", label: "ONU Collected" },
    { key: "dstv_decoder_collected_at", label: "DSTV Decoder Collected" },
    { key: "tenure_days", label: "Tenure (Days)" },
  ];
  const rows = await query(
    `SELECT COALESCE(
        (SELECT MAX(e.created_at) FROM customer_events e
          WHERE e.customer_id = c.id AND e.event_type = 'cancel'),
        (SELECT MAX(h.moved_out_at) FROM apartment_history h
          WHERE h.customer_id = c.id AND h.reason = 'cancel'),
        c.updated_at
      ) AS cancelled_at,
      c.customer_number,
      CONCAT(c.first_name, ' ', COALESCE(c.middle_name, ''), ' ', c.last_name) AS full_name,
      b.name AS building, p.name AS package, c.customer_type,
      COALESCE(c.cancellation_reason, '') AS cancellation_reason,
      c.onu_collected_at,
      c.dstv_decoder_collected_at,
      DATEDIFF(COALESCE(
        (SELECT MAX(e.created_at) FROM customer_events e
          WHERE e.customer_id = c.id AND e.event_type = 'cancel'),
        (SELECT MAX(h.moved_out_at) FROM apartment_history h
          WHERE h.customer_id = c.id AND h.reason = 'cancel'),
        c.updated_at
      ), c.created_at) AS tenure_days
     FROM customers c
     JOIN buildings b ON b.id = c.building_id
     JOIN products p ON p.id = c.product_id
     WHERE c.status = 'cancelled'
       AND COALESCE(
         (SELECT MAX(e.created_at) FROM customer_events e
           WHERE e.customer_id = c.id AND e.event_type = 'cancel'),
         (SELECT MAX(h.moved_out_at) FROM apartment_history h
           WHERE h.customer_id = c.id AND h.reason = 'cancel'),
         c.updated_at
       ) >= ?
       AND COALESCE(
         (SELECT MAX(e.created_at) FROM customer_events e
           WHERE e.customer_id = c.id AND e.event_type = 'cancel'),
         (SELECT MAX(h.moved_out_at) FROM apartment_history h
           WHERE h.customer_id = c.id AND h.reason = 'cancel'),
         c.updated_at
       ) <= ?
       ${dstvProductSql("p")}
     ORDER BY cancelled_at DESC
     LIMIT 5000`,
    [from, `${to} 23:59:59`]
  );
  return {
    title: "Churn Analysis",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
  };
}

function monthlyPaymentChurnUnionSql() {
  const dstv = dstvProductSql("p");
  return `
  SELECT
    'cancelled' AS churn_reason,
    c.updated_at AS churned_at,
    c.customer_number,
    CONCAT(c.first_name, ' ', COALESCE(c.middle_name, ''), ' ', c.last_name) AS full_name,
    b.name AS building,
    p.name AS package,
    c.customer_type,
    COALESCE(c.subscription_status, '') AS subscription_status,
    c.last_payment_date,
    COALESCE(c.cancellation_reason, '') AS cancellation_detail,
    c.onu_collected_at,
    c.dstv_decoder_collected_at,
    NULL AS oldest_overdue_date,
    0 AS outstanding_balance
  FROM customers c
  JOIN buildings b ON b.id = c.building_id
  JOIN products p ON p.id = c.product_id
  WHERE c.status = 'cancelled'
    AND c.updated_at >= ?
    AND c.updated_at <= ?
    ${dstv}

  UNION ALL

  SELECT
    'disconnected' AS churn_reason,
    e.created_at AS churned_at,
    c.customer_number,
    CONCAT(c.first_name, ' ', COALESCE(c.middle_name, ''), ' ', c.last_name) AS full_name,
    b.name AS building,
    p.name AS package,
    c.customer_type,
    COALESCE(c.subscription_status, '') AS subscription_status,
    c.last_payment_date,
    COALESCE(e.notes, '') AS cancellation_detail,
    NULL AS onu_collected_at,
    NULL AS dstv_decoder_collected_at,
    NULL AS oldest_overdue_date,
    0 AS outstanding_balance
  FROM customer_events e
  JOIN customers c ON c.id = e.customer_id
  JOIN buildings b ON b.id = c.building_id
  JOIN products p ON p.id = c.product_id
  WHERE e.event_type = 'disconnect'
    AND e.created_at >= ?
    AND e.created_at <= ?
    ${dstv}

  UNION ALL

  SELECT
    'unpaid_overdue' AS churn_reason,
    DATE_ADD(MIN(COALESCE(zi.due_date, ?)), INTERVAL 14 DAY) AS churned_at,
    c.customer_number,
    CONCAT(c.first_name, ' ', COALESCE(c.middle_name, ''), ' ', c.last_name) AS full_name,
    b.name AS building,
    p.name AS package,
    c.customer_type,
    COALESCE(c.subscription_status, '') AS subscription_status,
    c.last_payment_date,
    '' AS cancellation_detail,
    NULL AS onu_collected_at,
    NULL AS dstv_decoder_collected_at,
    MIN(zi.due_date) AS oldest_overdue_date,
    ROUND(SUM(COALESCE(zi.balance_due, 0)), 2) AS outstanding_balance
  FROM customers c
  JOIN buildings b ON b.id = c.building_id
  JOIN products p ON p.id = c.product_id
  JOIN zoho_customer_invoices zi ON zi.customer_id = c.id
  WHERE c.status = 'active'
    AND zi.balance_due > 0
    AND zi.due_date IS NOT NULL
    AND zi.due_date >= ?
    AND zi.due_date <= ?
    AND (
      c.last_payment_date IS NULL
      OR c.last_payment_date < DATE_SUB(zi.due_date, INTERVAL 1 DAY)
    )
    ${dstv}
  GROUP BY c.id, c.customer_number, c.first_name, c.middle_name, c.last_name,
           b.name, p.name, c.customer_type, c.subscription_status, c.last_payment_date
  HAVING DATE_ADD(MIN(zi.due_date), INTERVAL 14 DAY) <= ?

  UNION ALL

  SELECT
    'long_unpaid' AS churn_reason,
    DATE_SUB(?, INTERVAL 1 DAY) AS churned_at,
    c.customer_number,
    CONCAT(c.first_name, ' ', COALESCE(c.middle_name, ''), ' ', c.last_name) AS full_name,
    b.name AS building,
    p.name AS package,
    c.customer_type,
    COALESCE(c.subscription_status, '') AS subscription_status,
    c.last_payment_date,
    '' AS cancellation_detail,
    NULL AS onu_collected_at,
    NULL AS dstv_decoder_collected_at,
    MIN(zi.due_date) AS oldest_overdue_date,
    ROUND(SUM(COALESCE(zi.balance_due, 0)), 2) AS outstanding_balance
  FROM customers c
  JOIN buildings b ON b.id = c.building_id
  JOIN products p ON p.id = c.product_id
  JOIN zoho_customer_invoices zi ON zi.customer_id = c.id
  WHERE c.status = 'active'
    AND zi.balance_due > 0
    AND zi.due_date < ?
    AND (
      c.last_payment_date IS NULL
      OR c.last_payment_date < DATE_SUB(?, INTERVAL 60 DAY)
    )
    ${dstv}
  GROUP BY c.id, c.customer_number, c.first_name, c.middle_name, c.last_name,
           b.name, p.name, c.customer_type, c.subscription_status, c.last_payment_date
`;
}

function monthlyPaymentChurnParams(period) {
  return [
    period.from,
    `${period.to} 23:59:59`,
    period.from,
    `${period.to} 23:59:59`,
    period.from,
    period.from,
    period.to,
    period.to,
    `${period.to} 23:59:59`,
    `${period.to} 23:59:59`,
    period.from,
    period.from,
  ];
}

const CHURN_REASON_LABELS = {
  cancelled: "Cancelled",
  disconnected: "Disconnected",
  unpaid_overdue: "Unpaid (overdue)",
  long_unpaid: "Long unpaid",
};

async function getMonthlyPaymentChurnSummary(month) {
  const period = resolveMonthRange(month);
  const params = monthlyPaymentChurnParams(period);

  const [reasonRows, [totalRow]] = await Promise.all([
    query(
      `SELECT x.churn_reason AS reason,
              COUNT(*) AS count,
              COALESCE(SUM(x.outstanding_balance), 0) AS outstanding
       FROM (${monthlyPaymentChurnUnionSql()}) x
       GROUP BY x.churn_reason
       ORDER BY count DESC`,
      params
    ),
    query(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(x.outstanding_balance), 0) AS total_outstanding
       FROM (${monthlyPaymentChurnUnionSql()}) x`,
      params
    ),
  ]);

  const byReasonMap = new Map(
    reasonRows.map((row) => [
      row.reason,
      {
        reason: row.reason,
        label: CHURN_REASON_LABELS[row.reason] || row.reason,
        count: Number(row.count || 0),
        outstanding: Number(row.outstanding || 0),
      },
    ])
  );

  const byReason = Object.keys(CHURN_REASON_LABELS).map((reason) =>
    byReasonMap.get(reason) || {
      reason,
      label: CHURN_REASON_LABELS[reason],
      count: 0,
      outstanding: 0,
    }
  );

  return {
    month: period.month,
    period: { from: period.from, to: period.to },
    total: Number(totalRow?.total || 0),
    totalOutstanding: Number(totalRow?.total_outstanding || 0),
    byReason,
  };
}

async function monthlyPaymentChurn(month) {
  const period = resolveMonthRange(month);
  const headers = [
    { key: "month", label: "Month" },
    { key: "churn_reason", label: "Reason" },
    { key: "cancellation_detail", label: "Cancellation notes" },
    { key: "churned_at", label: "Date" },
    { key: "customer_number", label: "Customer No." },
    { key: "full_name", label: "Name" },
    { key: "building", label: "Building" },
    { key: "package", label: "Package" },
    { key: "customer_type", label: "Type" },
    { key: "subscription_status", label: "Service Status" },
    { key: "onu_collected_at", label: "ONU Collected" },
    { key: "dstv_decoder_collected_at", label: "DSTV Decoder Collected" },
    { key: "last_payment_date", label: "Last Payment" },
    { key: "oldest_overdue_date", label: "Oldest Overdue" },
    { key: "outstanding_balance", label: "Outstanding (KES)" },
  ];

  const rows = await query(
    `SELECT
       ? AS month,
       x.churn_reason,
       x.cancellation_detail,
       x.churned_at,
       x.customer_number,
       x.full_name,
       x.building,
       x.package,
       x.customer_type,
       x.subscription_status,
       x.onu_collected_at,
       x.dstv_decoder_collected_at,
       x.last_payment_date,
       x.oldest_overdue_date,
       x.outstanding_balance
     FROM (${monthlyPaymentChurnUnionSql()}) x
     ORDER BY x.churned_at DESC
     LIMIT 10000`,
    [period.month, ...monthlyPaymentChurnParams(period)]
  );

  const summary = await getMonthlyPaymentChurnSummary(period.month);

  return {
    title: "Monthly Payment Churn",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    period: { from: period.from, to: period.to },
    month: period.month,
    summary: {
      total: summary.total,
      totalLabel: "Total churned",
      totalOutstanding: summary.totalOutstanding,
      byReason: summary.byReason.map((r) => ({
        label: r.label,
        count: r.count,
        outstanding: r.outstanding,
      })),
    },
  };
}

async function paymentFrequencyMix() {
  const headers = [
    { key: "frequency", label: "Billing Frequency" },
    { key: "active_count", label: "Active Subscribers" },
    { key: "share_pct", label: "Share (%)" },
  ];
  const rows = await query(
    `SELECT payment_frequency AS frequency,
      COUNT(*) AS active_count,
      ROUND(COUNT(*) * 100.0 / NULLIF((SELECT COUNT(*) FROM customers WHERE status = 'active'${dstvCustomerSql("customers")}), 0), 1) AS share_pct
     FROM customers
     WHERE status = 'active'${dstvCustomerSql("customers")}
     GROUP BY payment_frequency
     ORDER BY active_count DESC`
  );
  return {
    title: "Billing Frequency Mix",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
  };
}

/**
 * Customer columns for the DSTV IUC roster.
 * IUC/serial, customer number, and building cannot be removed.
 * Account Status starts selected; every other column is opt-in.
 * `pricing` columns are omitted for viewers without customers.pricing.
 */
const DSTV_IUC_ROSTER_COLUMNS = [
  { key: "iuc_serial", label: "IUC/Serial Number", required: true, sql: "c.dstv_decoder_serial AS iuc_serial" },
  { key: "customer_number", label: "Customer No", required: true, sql: "c.customer_number" },
  { key: "building", label: "Building", required: true, sql: "b.name AS building" },
  { key: "account_status", label: "Account Status", defaultOn: true },
  {
    key: "full_name",
    label: "Name",
    sql: `TRIM(CONCAT_WS(' ',
        NULLIF(TRIM(c.first_name), ''),
        NULLIF(TRIM(c.middle_name), ''),
        NULLIF(TRIM(c.last_name), '')
      )) AS full_name`,
  },
  { key: "phone", label: "Phone", sql: "c.phone" },
  { key: "email", label: "Email", sql: "c.email" },
  { key: "customer_type", label: "Type", sql: "c.customer_type" },
  { key: "premise_type", label: "Premise", sql: "c.premise_type" },
  { key: "business_name", label: "Business name", sql: "c.business_name" },
  { key: "apartment_number", label: "Unit", sql: "c.apartment_number" },
  { key: "block", label: "Block", sql: "c.block" },
  { key: "shop_location", label: "Shop location", sql: "c.shop_location" },
  { key: "package", label: "Package", sql: "p.name AS package" },
  { key: "package_price", label: "Price (KES)", pricing: true, sql: "c.package_price" },
  { key: "payment_frequency", label: "Billing", sql: "c.payment_frequency" },
  { key: "tv_count", label: "TVs", sql: "c.tv_count" },
  { key: "extra_decoder_count", label: "Extra decoders", sql: "c.extra_decoder_count" },
  { key: "agency", label: "Agency", sql: "a.name AS agency" },
  { key: "last_payment_date", label: "Last payment", sql: "c.last_payment_date" },
  { key: "created_at", label: "Signed up", sql: "c.created_at" },
];

function dstvIucRosterColumns({
  allowPricing = true,
  omitContact = false,
  dstvPartnerAmount = null,
} = {}) {
  const rate = resolveDstvPartnerBaseAmount(dstvPartnerAmount);
  let cols = DSTV_IUC_ROSTER_COLUMNS.map((col) => {
    if (col.key !== "package_price") return col;
    if (!rate) return col;
    // DSTV partners see the flat partner rate, not retail package price.
    return {
      ...col,
      label: dstvPartnerAmountLabel(),
      pricing: false,
      defaultOn: true,
    };
  });
  if (!allowPricing && !rate) cols = cols.filter((col) => !col.pricing);
  if (omitContact) cols = cols.filter((col) => !isPartnerContactColumnKey(col.key));
  return cols;
}

function publicDstvIucRosterColumns(options) {
  return dstvIucRosterColumns(options).map(({ key, label, required, defaultOn }) => ({
    key,
    label,
    required: Boolean(required),
    defaultOn: Boolean(required || defaultOn),
  }));
}

/**
 * @param {string|undefined|null} columnsParam comma-separated keys, "all", or empty for defaults
 */
function resolveDstvIucRosterColumns(columnsParam, options) {
  const catalog = dstvIucRosterColumns(options);
  const scrubbed = options?.omitContact
    ? scrubPartnerColumnsParam(columnsParam)
    : columnsParam;
  const raw = scrubbed == null ? "" : String(scrubbed).trim().slice(0, 2000);
  if (!raw) {
    return catalog.filter((col) => col.required || col.defaultOn);
  }
  if (raw.toLowerCase() === "all") return catalog.slice();
  const requested = new Set(
    raw
      .split(",")
      .map((key) => key.trim())
      .filter(Boolean)
  );
  return catalog.filter((col) => col.required || requested.has(col.key));
}

/**
 * Per-customer DSTV decoder IUC/serial roster.
 * Active DSTV accounts only. Account status counts stay in the summary
 * even when that column is hidden.
 */
async function dstvIucRoster({
  columns,
  allowPricing = true,
  omitContact = false,
  dstvPartnerAmount = null,
} = {}) {
  const usePartnerRates = resolveDstvPartnerBaseAmount(dstvPartnerAmount) != null;
  const selected = resolveDstvIucRosterColumns(columns, {
    allowPricing,
    omitContact,
    dstvPartnerAmount,
  });
  const headers = selected.map(({ key, label }) => ({ key, label }));
  const selectSql = [
    "c.subscription_status",
    "pop.dstv_setup AS building_dstv_setup",
    "b.dstv_partner_amount",
    "c.extra_decoder_count AS roster_extra_decoder_count",
    "c.dstv_extra_decoder_serials AS roster_extra_serials",
    ...selected.map((col) => col.sql).filter(Boolean),
  ].join(",\n      ");
  const agencyJoin = selected.some((col) => col.key === "agency")
    ? "\n     LEFT JOIN agencies a ON a.id = c.agency_id"
    : "";

  const rows = await query(
    `SELECT ${selectSql}
     FROM customers c
     JOIN products p ON p.id = c.product_id
     JOIN buildings b ON b.id = c.building_id
     LEFT JOIN pops pop ON pop.id = b.pop_id${agencyJoin}
     WHERE p.has_dstv = 1
       AND c.status = 'active'
     ORDER BY
       b.name ASC,
       c.customer_number ASC
     LIMIT 10000`
  );

  let activeCount = 0;
  let suspendedCount = 0;
  let pausedCount = 0;
  let totalAmount = 0;

  const formatted = rows.map((r) => {
    const accountStatus = normalizeSubscriptionStatus(r.subscription_status);

    if (accountStatus === "Active") activeCount += 1;
    else if (accountStatus === "Suspended") suspendedCount += 1;
    else if (accountStatus === "Paused") pausedCount += 1;

    const serials = formatDstvRosterSerialSlots(
      listDstvRosterSerials({
        primary: r.iuc_serial,
        extras: r.roster_extra_serials,
        extraCount: r.roster_extra_decoder_count,
        setup: r.building_dstv_setup,
      })
    );

    const partnerAmount = usePartnerRates ? buildingDstvPartnerAmount(r) : null;
    if (partnerAmount != null) totalAmount += partnerAmount;

    return formatRow(
      {
        iuc_serial: serials.join(" · "),
        customer_number: r.customer_number,
        building: r.building,
        account_status: accountStatus,
        full_name: r.full_name || "",
        phone: r.phone || "",
        email: r.email || "",
        customer_type: r.customer_type || "",
        premise_type: r.premise_type || "",
        business_name: r.business_name || "",
        apartment_number: r.apartment_number || "",
        block: r.block || "",
        shop_location: r.shop_location || "",
        package: formatProductNameForDisplay(r.package),
        package_price:
          partnerAmount != null ? partnerAmount : r.package_price ?? "",
        payment_frequency: r.payment_frequency || "",
        tv_count: r.tv_count ?? "",
        extra_decoder_count: r.extra_decoder_count ?? "",
        agency: r.agency || "",
        last_payment_date: reportDateOnly(r.last_payment_date),
        created_at: reportDateOnly(r.created_at),
      },
      headers
    );
  });

  const summary = {
    total: formatted.length,
    totalLabel: "Total DSTV customers",
    lines: [
      { label: "Active", value: activeCount },
      { label: "Suspended", value: suspendedCount },
      { label: "Paused", value: pausedCount },
    ],
  };
  if (usePartnerRates) {
    summary.totalAmount = Math.round(totalAmount * 100) / 100;
    summary.totalAmountLabel = dstvPartnerAmountLabel();
  }

  return {
    title: "DSTV IUC / Serial Roster",
    headers,
    rows: formatted,
    summary,
  };
}

async function upcomingInvoicesReport(from, to, options = {}) {
  const { getUpcomingInvoiceForecast, forecastSourceLabel } = require("./billingForecastStore");
  const window = resolveForecastWindow(from, to, 7);
  const includeB2b = options.includeB2b !== false;
  const forecast = await getUpcomingInvoiceForecast({
    days: window.days,
    startDate: window.from,
    endDate: window.to,
    includeB2b,
  });
  const headers = [
    { key: "scheduled_date", label: "Scheduled Date" },
    { key: "customer_number", label: "Customer No." },
    { key: "customer_name", label: "Name" },
    { key: "customer_type", label: "Type" },
    { key: "building", label: "Building" },
    { key: "expected_amount", label: "Expected (KES)" },
    { key: "frequency", label: "Frequency" },
    { key: "source", label: "Source" },
  ];
  const rows = (forecast.items || [])
    .filter((item) => includeB2b || String(item.customerType || "").toUpperCase() !== "B2B")
    .map((item) => ({
      scheduled_date: item.scheduledDate,
      customer_number: item.customerNumber,
      customer_name: item.customerName,
      customer_type: item.customerType || "",
      building: item.buildingName || "",
      expected_amount: moneyAmount(item.expectedAmount),
      frequency: item.paymentFrequency,
      source: forecastSourceLabel(item.source),
    }));
  return {
    title: `Upcoming Invoices (${window.from} → ${window.to})`,
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    summary: {
      total: rows.length,
      totalLabel: "Total invoices",
      totalAmount: sumReportMoney(rows, "expected_amount"),
      lines: [
        { label: "Window", value: `${window.from} → ${window.to}` },
        { label: "Expected (KES)", value: sumReportMoney(rows, "expected_amount") },
        b2bSummaryLine(includeB2b),
      ],
    },
    period: { from: window.from, to: window.to },
  };
}

async function billingReconciliationReport() {
  const reconciliationStore = require("./reconciliationStore");
  const result = await reconciliationStore.listCustomers({ page: 1, limit: 10000 });
  const headers = [
    { key: "customer_number", label: "Customer No." },
    { key: "customer_name", label: "Name" },
    { key: "building", label: "Building" },
    { key: "primary_status", label: "Status" },
    { key: "outstanding", label: "Outstanding (KES)" },
    { key: "expected", label: "Expected (KES)" },
    { key: "service_status", label: "Service" },
    { key: "recommendations", label: "Recommended Actions" },
  ];
  const rows = result.data.map((row) => ({
    customer_number: row.customerNumber,
    customer_name: row.customerName,
    building: row.buildingName,
    primary_status: row.primaryStatus,
    outstanding: row.metrics?.outstandingBalance ?? 0,
    expected: row.metrics?.expectedAmount ?? 0,
    service_status: row.metrics?.subscriptionStatus ?? "",
    recommendations: (row.recommendations || []).map((r) => r.label).join("; "),
  }));
  return {
    title: "Billing Reconciliation Exceptions",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
  };
}

/**
 * B2B agency payments/invoices are snapshotted onto every managed house.
 * Deduplicate by Zoho id so each Books document counts once.
 * Prefer a C2B row when both exist (correct agency attribution); otherwise MIN(id).
 * (Avoid GROUP_CONCAT — it truncates and is slow on large B2B fan-out.)
 */
const DEDUPED_INVOICE_IDS_SQL = `
  SELECT zi2.invoice_id,
         COALESCE(
           MIN(CASE WHEN c2.customer_type = 'C2B' THEN zi2.id END),
           MIN(zi2.id)
         ) AS keep_id
  FROM zoho_customer_invoices zi2
  JOIN customers c2 ON c2.id = zi2.customer_id
  WHERE zi2.invoice_date >= ? AND zi2.invoice_date <= ?
    AND ${raisedZohoInvoiceSql("zi2")}
  GROUP BY zi2.invoice_id
`;

const DEDUPED_PAYMENT_IDS_SQL = `
  SELECT zp2.payment_id,
         COALESCE(
           MIN(CASE WHEN c2.customer_type = 'C2B' THEN zp2.id END),
           MIN(zp2.id)
         ) AS keep_id
  FROM zoho_customer_payments zp2
  JOIN customers c2 ON c2.id = zp2.customer_id
  WHERE zp2.payment_date >= ? AND zp2.payment_date <= ?
    AND zp2.payment_id IS NOT NULL
    AND TRIM(zp2.payment_id) <> ''
  GROUP BY zp2.payment_id
`;

/** Totals-only: same amounts as C2B-preferring dedupe, no customers join. */
const FAST_DEDUPED_INVOICE_IDS_SQL = `
  SELECT invoice_id, MIN(id) AS keep_id
  FROM zoho_customer_invoices
  WHERE invoice_date >= ? AND invoice_date <= ?
    AND ${raisedZohoInvoiceSql("")}
  GROUP BY invoice_id
`;

const FAST_DEDUPED_PAYMENT_IDS_SQL = `
  SELECT payment_id, MIN(id) AS keep_id
  FROM zoho_customer_payments
  WHERE payment_date >= ? AND payment_date <= ?
    AND payment_id IS NOT NULL
    AND TRIM(payment_id) <> ''
  GROUP BY payment_id
`;

async function getInvoicesVsPaymentsSummary(month) {
  const period = resolveMonthRange(month);

  const [[invoiceRow], [paymentRow]] = await Promise.all([
    query(
      `SELECT COUNT(*) AS invoice_count,
              COALESCE(SUM(zi.total), 0) AS invoice_total,
              COALESCE(SUM(GREATEST(COALESCE(zi.balance_due, 0), 0)), 0) AS outstanding_total
       FROM zoho_customer_invoices zi
       INNER JOIN (${FAST_DEDUPED_INVOICE_IDS_SQL}) d ON d.keep_id = zi.id`,
      [period.from, period.to]
    ),
    query(
      `SELECT COUNT(*) AS payment_count,
              COALESCE(SUM(zp.amount), 0) AS payment_total
       FROM zoho_customer_payments zp
       INNER JOIN (${FAST_DEDUPED_PAYMENT_IDS_SQL}) d ON d.keep_id = zp.id`,
      [period.from, period.to]
    ),
  ]);

  const invoiceCount = Number(invoiceRow?.invoice_count || 0);
  const invoiceTotal = Number(invoiceRow?.invoice_total || 0);
  const outstandingTotal = Number(invoiceRow?.outstanding_total || 0);
  const paymentCount = Number(paymentRow?.payment_count || 0);
  const paymentTotal = Number(paymentRow?.payment_total || 0);

  return {
    month: period.month,
    period: { from: period.from, to: period.to },
    invoiceCount,
    invoiceTotal,
    outstandingTotal,
    paymentCount,
    paymentTotal,
    net: paymentTotal - invoiceTotal,
    source: "zoho_books_synced",
  };
}

async function loadInvoicesVsPaymentsData(month, options = {}) {
  const period = resolveMonthRange(month);
  const includeB2b = options.includeB2b !== false;
  const b2bClause = excludeB2bCustomerSql("c", includeB2b);
  const summary = await getInvoicesVsPaymentsSummary(period.month);

  const [invoiceRows, paymentRows] = await Promise.all([
    query(
      `SELECT
         zi.invoice_date AS record_date,
         zi.invoice_number AS document_number,
         CASE
           WHEN c.customer_type = 'B2B' THEN COALESCE(a.name, c.customer_number)
           ELSE c.customer_number
         END AS customer_number,
         CASE
           WHEN c.customer_type = 'B2B' THEN COALESCE(a.name, 'Agency')
           ELSE TRIM(CONCAT(c.first_name, ' ', COALESCE(c.middle_name, ''), ' ', c.last_name))
         END AS full_name,
         CASE
           WHEN c.customer_type = 'B2B' THEN 'Agency billing'
           ELSE b.name
         END AS building,
         COALESCE(zi.total, 0) AS amount,
         zi.status AS status,
         COALESCE(zi.balance_due, 0) AS balance_due
       FROM zoho_customer_invoices zi
       INNER JOIN (${DEDUPED_INVOICE_IDS_SQL}) d ON d.keep_id = zi.id
       JOIN customers c ON c.id = zi.customer_id
       LEFT JOIN agencies a ON a.id = c.agency_id
       LEFT JOIN buildings b ON b.id = c.building_id
       WHERE 1=1${b2bClause}
       ORDER BY zi.invoice_date ASC, zi.invoice_number ASC
       LIMIT 20000`,
      [period.from, period.to]
    ),
    query(
      `SELECT
         zp.payment_date AS record_date,
         COALESCE(zp.reference_number, zp.payment_id) AS document_number,
         CASE
           WHEN c.customer_type = 'B2B' THEN COALESCE(a.name, c.customer_number)
           ELSE c.customer_number
         END AS customer_number,
         CASE
           WHEN c.customer_type = 'B2B' THEN COALESCE(a.name, 'Agency')
           ELSE TRIM(CONCAT(c.first_name, ' ', COALESCE(c.middle_name, ''), ' ', c.last_name))
         END AS full_name,
         CASE
           WHEN c.customer_type = 'B2B' THEN 'Agency billing'
           ELSE b.name
         END AS building,
         COALESCE(zp.amount, 0) AS amount,
         COALESCE(zp.invoice_number, '') AS related_invoice
       FROM zoho_customer_payments zp
       INNER JOIN (${DEDUPED_PAYMENT_IDS_SQL}) d ON d.keep_id = zp.id
       JOIN customers c ON c.id = zp.customer_id
       LEFT JOIN agencies a ON a.id = c.agency_id
       LEFT JOIN buildings b ON b.id = c.building_id
       WHERE 1=1${b2bClause}
       ORDER BY zp.payment_date ASC, zp.reference_number ASC
       LIMIT 20000`,
      [period.from, period.to]
    ),
  ]);

  return {
    period,
    summary,
    invoiceRows,
    paymentRows,
    includeB2b,
  };
}

async function invoicesVsPayments(month, options = {}) {
  const { period, invoiceRows, paymentRows, includeB2b } = await loadInvoicesVsPaymentsData(
    month,
    options
  );
  const today = todayInTimeZone();

  const invoiceHeaders = [
    { key: "record_date", label: "Date" },
    { key: "document_number", label: "Invoice No." },
    { key: "customer_number", label: "Customer / Agency" },
    { key: "full_name", label: "Name" },
    { key: "building", label: "Building" },
    { key: "amount", label: "Invoiced (KES)" },
    { key: "amount_paid", label: "Paid (KES)" },
    { key: "balance_due", label: "Still owed (KES)" },
    { key: "payment_status", label: "Paid?" },
  ];

  const paymentHeaders = [
    { key: "record_date", label: "Date" },
    { key: "document_number", label: "Payment Ref." },
    { key: "customer_number", label: "Customer / Agency" },
    { key: "full_name", label: "Name" },
    { key: "building", label: "Building" },
    { key: "amount", label: "Amount (KES)" },
    { key: "related_invoice", label: "Related Invoice" },
  ];

  const enrichedInvoices = invoiceRows.map((r) => {
    const next = withPaymentColumns(r, "amount");
    return {
      ...next,
      record_date: reportCalendarDay(r.record_date),
      invoice_date: reportCalendarDay(r.record_date),
    };
  });
  const invoiceTotal = sumReportMoney(enrichedInvoices, "amount");
  const outstandingTotal = sumReportMoney(enrichedInvoices, "balance_due");
  const paymentTotal = sumReportMoney(paymentRows, "amount");
  const net = moneyAmount(paymentTotal - invoiceTotal);
  const netLabel =
    net >= 0 ? "Payments exceed invoices (KES)" : "Invoices exceed payments (KES)";
  const collection = buildInvoiceCollectionSummary({
    from: period.from,
    to: period.to,
    today,
    rows: enrichedInvoices,
    scope: "sent",
  });

  return {
    title: "Invoices vs Payments (Zoho Books)",
    headers: invoiceHeaders,
    rows: [],
    period: { from: period.from, to: period.to },
    month: period.month,
    sections: [
      {
        title: "1. Invoices raised",
        headers: invoiceHeaders,
        rows: enrichedInvoices.map((r) => formatRow(r, invoiceHeaders)),
        totals: {
          countLabel: "Invoice count",
          count: enrichedInvoices.length,
          label: "Invoice total (KES)",
          value: invoiceTotal,
          lines: [
            {
              label: "Still owed on these invoices (KES)",
              value: outstandingTotal,
            },
          ],
        },
      },
      {
        title: "2. Payments received",
        headers: paymentHeaders,
        rows: paymentRows.map((r) => formatRow(r, paymentHeaders)),
        totals: {
          countLabel: "Payment count",
          count: paymentRows.length,
          label: "Payment total (KES)",
          value: paymentTotal,
        },
      },
    ],
    summary: withB2bSummaryLine(
      {
        total: enrichedInvoices.length + paymentRows.length,
        totalLabel: "Total records",
        headline: collection.headline,
        window: collection.window,
        lines: [
          ...collection.lines,
          { label: "Cash received this month (KES)", value: paymentTotal },
          { label: netLabel, value: Math.abs(net) },
        ],
      },
      includeB2b
    ),
  };
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function dateOnly(value) {
  if (!value) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function monthKeyFromDate(value) {
  const d = dateOnly(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  return d.slice(5, 7);
}

/** Month key for matrix invoices: month the invoice was raised. */
function invoiceRaiseDate(row) {
  return row?.invoice_date || null;
}

function emptyMonthBucket() {
  return {
    invoiceAmount: 0,
    invoiceDate: "",
    paymentAmount: 0,
    paymentDate: "",
  };
}

function isUsableRecurringForProjection(status) {
  const s = String(status || "")
    .trim()
    .toLowerCase();
  // Keep stopped/paused — Zoho still has a profile and next_invoice_date.
  if (s.includes("expire") || s.includes("deleted") || s.includes("void")) return false;
  return true;
}

/** Active B2B managed houses keyed by agency_id for consolidated document splits. */
async function loadAgencyPeerIndex() {
  const rows = await query(
    `SELECT c.id,
            c.customer_number,
            c.customer_type,
            c.agency_id,
            COALESCE(c.package_price, 0) AS package_price,
            a.discount_percent
     FROM customers c
     LEFT JOIN agencies a ON a.id = c.agency_id
     WHERE c.customer_type = 'B2B'
       AND c.agency_id IS NOT NULL
       AND c.status = 'active'
     ORDER BY c.agency_id ASC, c.customer_number ASC
     LIMIT 20000`
  );
  /** @type {Map<number, any[]>} */
  const byAgency = new Map();
  /** @type {Map<number, any>} */
  const byId = new Map();
  for (const row of rows) {
    const id = Number(row.id);
    const agencyId = Number(row.agency_id);
    byId.set(id, row);
    if (!byAgency.has(agencyId)) byAgency.set(agencyId, []);
    byAgency.get(agencyId).push(row);
  }
  return { byAgency, byId };
}

/**
 * Customer × month matrix: invoice amount/date and payment amount/date for selected months of a year.
 * Invoices are bucketed by invoice_date (month raised).
 * Consolidated B2B agency documents are split across each managed house.
 */
async function customerMonthlyBillingMatrix(year, { monthFrom, monthTo } = {}) {
  const period = resolveYearMonthSpan(year, monthFrom, monthTo);
  const selectedMonths = [];
  for (let m = period.monthFrom; m <= period.monthTo; m += 1) {
    selectedMonths.push(m);
  }
  const spanLabel = formatMonthSpanLabel(period.monthFrom, period.monthTo);

  // Prefer active customers; also include inactive with activity in-year via UNION
  // of lean id lists (avoids expensive OR + DISTINCT subqueries on large tables).
  const [
    activeCustomers,
    invoiceActivityIds,
    paymentActivityIds,
    agencyPeerIndex,
    recurringRows,
    lastInvoiceRows,
  ] = await Promise.all([
      query(
        `SELECT c.id,
                c.customer_number,
                c.customer_type,
                c.status,
                c.agency_id,
                c.payment_frequency,
                c.custom_period_days,
                COALESCE(c.package_price, 0) AS package_price,
                TRIM(CONCAT(c.first_name, ' ', COALESCE(c.middle_name, ''), ' ', c.last_name)) AS full_name,
                b.name AS building,
                a.name AS agency_name,
                a.discount_percent,
                zc.zoho_contact_id
         FROM customers c
         LEFT JOIN buildings b ON b.id = c.building_id
         LEFT JOIN agencies a ON a.id = c.agency_id
         LEFT JOIN zoho_customer_contacts zc ON zc.customer_id = c.id
         WHERE c.status = 'active'
         ORDER BY c.customer_number ASC
         LIMIT 15000`
      ),
      query(
        `SELECT DISTINCT zi.customer_id AS id
         FROM zoho_customer_invoices zi
         WHERE zi.invoice_date >= ? AND zi.invoice_date <= ?
           AND ${raisedZohoInvoiceSql("zi")}
         LIMIT 20000`,
        [period.from, period.to]
      ),
      query(
        `SELECT DISTINCT zp.customer_id AS id
         FROM zoho_customer_payments zp
         WHERE zp.payment_date >= ? AND zp.payment_date <= ?
           AND zp.payment_id IS NOT NULL AND TRIM(zp.payment_id) <> ''
         LIMIT 20000`,
        [period.from, period.to]
      ),
      loadAgencyPeerIndex(),
      query(
        `SELECT zri.customer_id,
                zri.status,
                zri.next_invoice_date,
                zc.zoho_contact_id
         FROM zoho_recurring_invoices zri
         LEFT JOIN zoho_customer_contacts zc ON zc.customer_id = zri.customer_id
         WHERE zri.recurring_invoice_id IS NOT NULL
           AND TRIM(zri.recurring_invoice_id) <> ''
         ORDER BY zri.next_invoice_date ASC
         LIMIT 30000`
      ),
      query(
        `SELECT zi.customer_id,
                MAX(zi.invoice_date) AS last_invoice_date
         FROM zoho_customer_invoices zi
         WHERE ${raisedZohoInvoiceSql("zi")}
         GROUP BY zi.customer_id
         LIMIT 30000`
      ),
    ]);

  /** @type {Map<number, { nextInvoiceDate: string, status: string }>} */
  const recurringByCustomer = new Map();
  /** @type {Map<string, { nextInvoiceDate: string, status: string }>} */
  const recurringByContact = new Map();
  for (const row of recurringRows) {
    if (!isUsableRecurringForProjection(row.status)) continue;
    const next = dateOnly(row.next_invoice_date);
    if (!next) continue;
    const entry = {
      nextInvoiceDate: next,
      status: row.status || "active",
    };
    const id = Number(row.customer_id);
    if (Number.isFinite(id) && id > 0) {
      const existing = recurringByCustomer.get(id);
      // Prefer active profiles, then earliest next date.
      const prefer =
        !existing ||
        (String(entry.status).toLowerCase().includes("active") &&
          !String(existing.status).toLowerCase().includes("active")) ||
        (next && (!existing.nextInvoiceDate || next < existing.nextInvoiceDate));
      if (prefer) recurringByCustomer.set(id, entry);
    }
    const contactId = row.zoho_contact_id ? String(row.zoho_contact_id) : "";
    if (contactId) {
      const existing = recurringByContact.get(contactId);
      const prefer =
        !existing ||
        (String(entry.status).toLowerCase().includes("active") &&
          !String(existing.status).toLowerCase().includes("active")) ||
        (next && (!existing.nextInvoiceDate || next < existing.nextInvoiceDate));
      if (prefer) recurringByContact.set(contactId, entry);
    }
  }

  /** @type {Map<number, string>} */
  const lastInvoiceByCustomer = new Map();
  for (const row of lastInvoiceRows) {
    const id = Number(row.customer_id);
    const d = dateOnly(row.last_invoice_date);
    if (Number.isFinite(id) && id > 0 && d) lastInvoiceByCustomer.set(id, d);
  }

  const customerById = new Map(activeCustomers.map((c) => [Number(c.id), c]));
  for (const [id, peer] of agencyPeerIndex.byId) {
    if (!customerById.has(id)) customerById.set(id, peer);
  }

  const missingIds = [
    ...new Set([
      ...invoiceActivityIds.map((r) => Number(r.id)),
      ...paymentActivityIds.map((r) => Number(r.id)),
    ]),
  ].filter((id) => Number.isFinite(id) && id > 0 && !customerById.has(id));

  if (missingIds.length) {
    const placeholders = missingIds.map(() => "?").join(",");
    const extras = await query(
      `SELECT c.id,
              c.customer_number,
              c.customer_type,
              c.status,
              c.agency_id,
              c.payment_frequency,
              c.custom_period_days,
              COALESCE(c.package_price, 0) AS package_price,
              TRIM(CONCAT(c.first_name, ' ', COALESCE(c.middle_name, ''), ' ', c.last_name)) AS full_name,
              b.name AS building,
              a.name AS agency_name,
              a.discount_percent,
              zc.zoho_contact_id
       FROM customers c
       LEFT JOIN buildings b ON b.id = c.building_id
       LEFT JOIN agencies a ON a.id = c.agency_id
       LEFT JOIN zoho_customer_contacts zc ON zc.customer_id = c.id
       WHERE c.id IN (${placeholders})
       ORDER BY c.customer_number ASC`,
      missingIds
    );
    for (const c of extras) customerById.set(Number(c.id), c);
  }

  const customers = [...customerById.values()].sort((a, b) =>
    String(a.customer_number).localeCompare(String(b.customer_number))
  );

  // SQL-deduped documents only — amounts are then split across B2B managed houses.
  const [invoiceRows, paymentRows] = await Promise.all([
    query(
      `SELECT zi.id,
              zi.customer_id,
              zi.invoice_id,
              zi.invoice_number,
              zi.invoice_date,
              zi.due_date,
              zi.raw_json,
              COALESCE(zi.total, 0) AS amount,
              c.customer_number,
              c.customer_type,
              c.agency_id,
              COALESCE(c.package_price, 0) AS package_price,
              a.discount_percent
       FROM zoho_customer_invoices zi
       INNER JOIN (${DEDUPED_INVOICE_IDS_SQL}) d ON d.keep_id = zi.id
       JOIN customers c ON c.id = zi.customer_id
       LEFT JOIN agencies a ON a.id = c.agency_id`,
      [period.from, period.to]
    ),
    query(
      `SELECT zp.id,
              zp.customer_id,
              zp.payment_id,
              zp.reference_number,
              zp.invoice_number AS related_invoice,
              zp.payment_date,
              zp.raw_json,
              COALESCE(zp.amount, 0) AS amount,
              c.customer_number,
              c.customer_type,
              c.agency_id,
              COALESCE(c.package_price, 0) AS package_price,
              a.discount_percent
       FROM zoho_customer_payments zp
       INNER JOIN (${DEDUPED_PAYMENT_IDS_SQL}) d ON d.keep_id = zp.id
       JOIN customers c ON c.id = zp.customer_id
       LEFT JOIN agencies a ON a.id = c.agency_id`,
      [period.from, period.to]
    ),
  ]);

  /** @type {Map<number, Record<string, ReturnType<typeof emptyMonthBucket>>>} */
  const byCustomer = new Map();
  for (const c of customers) {
    const months = {};
    for (const m of selectedMonths) {
      months[String(m).padStart(2, "0")] = emptyMonthBucket();
    }
    byCustomer.set(Number(c.id), months);
  }

  function ensureCustomerMonths(customerId) {
    const id = Number(customerId);
    if (byCustomer.has(id)) return byCustomer.get(id);
    const months = {};
    for (const m of selectedMonths) {
      months[String(m).padStart(2, "0")] = emptyMonthBucket();
    }
    byCustomer.set(id, months);
    return months;
  }

  const selectedMonthKeys = new Set(selectedMonths.map((m) => String(m).padStart(2, "0")));

  for (const row of invoiceRows) {
    const month = monthKeyFromDate(invoiceRaiseDate(row));
    if (!month || !selectedMonthKeys.has(month)) continue;
    const keepCustomer = {
      id: Number(row.customer_id),
      customer_number: row.customer_number,
      customer_type: row.customer_type,
      agency_id: row.agency_id,
      package_price: row.package_price,
      discount_percent: row.discount_percent,
    };
    const shares = attributeDocumentAmount({
      amount: row.amount,
      rawJson: row.raw_json,
      keepCustomer,
      agencyPeers: agencyPeerIndex.byAgency.get(Number(row.agency_id)) || [keepCustomer],
    });
    const d = dateOnly(row.invoice_date);
    for (const share of shares) {
      const bucket = ensureCustomerMonths(share.customerId)[month];
      bucket.invoiceAmount += Number(share.amount) || 0;
      if (!bucket.invoiceDate || d < bucket.invoiceDate) bucket.invoiceDate = d;
    }
  }

  for (const row of paymentRows) {
    const month = monthKeyFromDate(row.payment_date);
    if (!month || !selectedMonthKeys.has(month)) continue;
    const keepCustomer = {
      id: Number(row.customer_id),
      customer_number: row.customer_number,
      customer_type: row.customer_type,
      agency_id: row.agency_id,
      package_price: row.package_price,
      discount_percent: row.discount_percent,
    };
    const shares = attributeDocumentAmount({
      amount: row.amount,
      rawJson: row.raw_json,
      keepCustomer,
      agencyPeers: agencyPeerIndex.byAgency.get(Number(row.agency_id)) || [keepCustomer],
    });
    const d = dateOnly(row.payment_date);
    for (const share of shares) {
      const bucket = ensureCustomerMonths(share.customerId)[month];
      bucket.paymentAmount += Number(share.amount) || 0;
      if (!bucket.paymentDate || d < bucket.paymentDate) bucket.paymentDate = d;
    }
  }

  const matrixGroups = selectedMonths.map((monthNum) => {
    const mm = String(monthNum).padStart(2, "0");
    return {
      label: MONTH_NAMES[monthNum - 1],
      columns: [
        { key: `m${mm}_invoice_amount`, label: "Invoice Amount" },
        { key: `m${mm}_invoice_date`, label: "Invoice Date" },
        { key: `m${mm}_payment_amount`, label: "Payment Amount" },
        { key: `m${mm}_payment_date`, label: "Payment Date" },
      ],
    };
  });

  const flatHeaders = [
    { key: "customer", label: "Customer" },
    ...matrixGroups.flatMap((g) => g.columns),
  ];

  const matrixRows = [];
  /** @type {Map<number, Map<string, string>|null>} */
  const projectedByCustomer = new Map();
  for (const c of customers) {
    const months = byCustomer.get(Number(c.id)) || {};
    const hasActivity = Object.values(months).some(
      (m) => m.invoiceAmount > 0 || m.paymentAmount > 0
    );
    if (String(c.status).toLowerCase() !== "active" && !hasActivity) continue;

    const row = {
      customer: c.customer_number,
      customer_name: c.full_name || "",
      building: c.building || "",
      customer_type: c.customer_type || "",
    };

    for (const m of selectedMonths) {
      const mm = String(m).padStart(2, "0");
      const bucket = months[mm] || emptyMonthBucket();
      let invoiceAmount =
        bucket.invoiceAmount > 0 ? Math.round(bucket.invoiceAmount * 100) / 100 : "";
      let invoiceDate = bucket.invoiceDate || "";
      let amountIsProjected = false;

      if (!projectedByCustomer.has(Number(c.id))) {
        const byId = recurringByCustomer.get(Number(c.id));
        const contactId = c.zoho_contact_id ? String(c.zoho_contact_id) : "";
        const byContact = contactId ? recurringByContact.get(contactId) : null;
        const lastInvoice = lastInvoiceByCustomer.get(Number(c.id)) || "";
        const scheduleStart =
          byId?.nextInvoiceDate ||
          byContact?.nextInvoiceDate ||
          lastInvoice ||
          "";
        const notBefore = lastInvoice ? `${String(lastInvoice).slice(0, 7)}-01` : "";
        projectedByCustomer.set(
          Number(c.id),
          scheduleStart
            ? projectRecurringDatesInSpan(
                scheduleStart,
                period.year,
                period.monthFrom,
                period.monthTo,
                c.payment_frequency,
                c.custom_period_days,
                { notBefore }
              )
            : null
        );
      }
      const projected = projectedByCustomer.get(Number(c.id));
      const expectedUnit = unitWeight({
        package_price: c.package_price,
        discount_percent:
          String(c.customer_type || "").toUpperCase() === "B2B" ? c.discount_percent : null,
      });
      const scheduledDate = projected?.get(mm) || "";

      // No raised invoice: show scheduled expected date/amount for any selected month
      // (including past months — what was projected before the month closed).
      if (!invoiceDate && !(Number(invoiceAmount) > 0)) {
        if (projected) {
          invoiceDate = scheduledDate;
          if (invoiceDate && expectedUnit > 0) {
            invoiceAmount = Math.round(expectedUnit * 100) / 100;
            amountIsProjected = true;
          }
        } else {
          invoiceDate = "No recurring";
        }
      }

      row[`m${mm}_invoice_amount`] = invoiceAmount;
      row[`m${mm}_invoice_date`] = invoiceDate;
      row[`m${mm}_invoice_projected`] = amountIsProjected ? 1 : "";
      row[`m${mm}_payment_amount`] =
        bucket.paymentAmount > 0 ? Math.round(bucket.paymentAmount * 100) / 100 : "";
      row[`m${mm}_payment_date`] = bucket.paymentDate || "";
    }

    matrixRows.push(row);
  }

  let shownRaised = 0;
  let shownProjected = 0;
  let shownPayments = 0;
  for (const row of matrixRows) {
    for (const m of selectedMonths) {
      const mm = String(m).padStart(2, "0");
      const invoiceAmount = moneyAmount(row[`m${mm}_invoice_amount`]);
      const paymentAmount = moneyAmount(row[`m${mm}_payment_amount`]);
      if (row[`m${mm}_invoice_projected`]) shownProjected += invoiceAmount;
      else shownRaised += invoiceAmount;
      shownPayments += paymentAmount;
    }
  }
  shownRaised = moneyAmount(shownRaised);
  shownProjected = moneyAmount(shownProjected);
  shownPayments = moneyAmount(shownPayments);
  const shownInvoices = moneyAmount(shownRaised + shownProjected);

  // Sort by invoice date (earliest dated cell in the selected span); "No recurring" / blank last.
  matrixRows.sort((a, b) => {
    const rank = (row) => {
      let earliest = null;
      let onlyNoRecurring = true;
      let hasAnyDateCell = false;
      for (const m of selectedMonths) {
        const mm = String(m).padStart(2, "0");
        const d = String(row[`m${mm}_invoice_date`] || "").trim();
        if (!d) continue;
        hasAnyDateCell = true;
        if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
          onlyNoRecurring = false;
          if (!earliest || d < earliest) earliest = d;
        } else if (d !== "No recurring") {
          onlyNoRecurring = false;
        }
      }
      if (earliest) return { bucket: 0, date: earliest };
      if (hasAnyDateCell && onlyNoRecurring) return { bucket: 2, date: "9999-99-99" };
      return { bucket: 1, date: "9999-99-98" }; // blank / other — above No recurring
    };
    const ra = rank(a);
    const rb = rank(b);
    if (ra.bucket !== rb.bucket) return ra.bucket - rb.bucket;
    if (ra.date !== rb.date) return ra.date < rb.date ? -1 : 1;
    return String(a.customer || "").localeCompare(String(b.customer || ""));
  });

  return {
    title: `Customer Monthly Billing Matrix (${period.year} · ${spanLabel})`,
    headers: flatHeaders,
    rows: matrixRows.map((r) => formatRow(r, flatHeaders)),
    period: { from: period.from, to: period.to },
    year: period.year,
    monthFrom: period.monthFrom,
    monthTo: period.monthTo,
    matrix: {
      rowHeaderLabel: "Customer",
      rowHeaderKey: "customer",
      groups: matrixGroups,
    },
    summary: {
      total: matrixRows.length,
      totalLabel: "Customers",
      lines: [
        { label: "Year", value: period.year },
        { label: "Months", value: spanLabel },
        { label: "Invoice amounts (KES)", value: shownInvoices },
        { label: "Already invoiced (KES)", value: shownRaised },
        { label: "Still projected (KES)", value: shownProjected },
        { label: "Payments (KES)", value: shownPayments },
      ],
    },
  };
}

/**
 * Per-customer expected vs invoiced vs collected for a month.
 * Consolidated B2B documents are split so unit-level gaps are visible.
 */
async function collectionGapByCustomer(month) {
  const period = resolveMonthRange(month);
  const [customers, agencyPeerIndex, invoiceRows, paymentRows] = await Promise.all([
    query(
      `SELECT c.id,
              c.customer_number,
              c.customer_type,
              c.status,
              c.agency_id,
              c.payment_frequency,
              c.custom_period_days,
              COALESCE(c.package_price, 0) AS package_price,
              TRIM(CONCAT(c.first_name, ' ', COALESCE(c.middle_name, ''), ' ', c.last_name)) AS full_name,
              b.name AS building,
              a.name AS agency_name,
              a.discount_percent
       FROM customers c
       LEFT JOIN buildings b ON b.id = c.building_id
       LEFT JOIN agencies a ON a.id = c.agency_id
       WHERE c.status = 'active'
       ORDER BY c.customer_number ASC
       LIMIT 15000`
    ),
    loadAgencyPeerIndex(),
    query(
      `SELECT zi.id,
              zi.customer_id,
              zi.invoice_date,
              zi.due_date,
              zi.raw_json,
              COALESCE(zi.total, 0) AS amount,
              c.customer_number,
              c.customer_type,
              c.agency_id,
              COALESCE(c.package_price, 0) AS package_price,
              a.discount_percent
       FROM zoho_customer_invoices zi
       INNER JOIN (${DEDUPED_INVOICE_IDS_SQL}) d ON d.keep_id = zi.id
       JOIN customers c ON c.id = zi.customer_id
       LEFT JOIN agencies a ON a.id = c.agency_id`,
      [period.from, period.to]
    ),
    query(
      `SELECT zp.id,
              zp.customer_id,
              zp.payment_date,
              zp.raw_json,
              COALESCE(zp.amount, 0) AS amount,
              c.customer_number,
              c.customer_type,
              c.agency_id,
              COALESCE(c.package_price, 0) AS package_price,
              a.discount_percent
       FROM zoho_customer_payments zp
       INNER JOIN (${DEDUPED_PAYMENT_IDS_SQL}) d ON d.keep_id = zp.id
       JOIN customers c ON c.id = zp.customer_id
       LEFT JOIN agencies a ON a.id = c.agency_id`,
      [period.from, period.to]
    ),
  ]);

  /** @type {Map<number, { expected: number, invoiced: number, collected: number }>} */
  const totals = new Map();
  for (const c of customers) {
    const freq = String(c.payment_frequency || "monthly").toLowerCase();
    let monthly = Number(c.package_price) || 0;
    if (freq === "quarterly") monthly /= 3;
    else if (freq === "yearly") monthly /= 12;
    else if (freq === "custom") {
      const days = Math.max(Number(c.custom_period_days) || 30, 1);
      monthly = (monthly / days) * 30;
    }
    const expected = unitWeight({
      package_price: monthly,
      discount_percent:
        String(c.customer_type || "").toUpperCase() === "B2B" ? c.discount_percent : null,
    });
    totals.set(Number(c.id), {
      expected: Math.round(expected * 100) / 100,
      invoiced: 0,
      collected: 0,
    });
  }

  function ensureTotals(customerId) {
    const id = Number(customerId);
    if (!totals.has(id)) {
      totals.set(id, { expected: 0, invoiced: 0, collected: 0 });
    }
    return totals.get(id);
  }

  for (const row of invoiceRows) {
    const keepCustomer = {
      id: Number(row.customer_id),
      customer_number: row.customer_number,
      customer_type: row.customer_type,
      agency_id: row.agency_id,
      package_price: row.package_price,
      discount_percent: row.discount_percent,
    };
    const shares = attributeDocumentAmount({
      amount: row.amount,
      rawJson: row.raw_json,
      keepCustomer,
      agencyPeers: agencyPeerIndex.byAgency.get(Number(row.agency_id)) || [keepCustomer],
    });
    for (const share of shares) {
      ensureTotals(share.customerId).invoiced += Number(share.amount) || 0;
    }
  }

  for (const row of paymentRows) {
    const keepCustomer = {
      id: Number(row.customer_id),
      customer_number: row.customer_number,
      customer_type: row.customer_type,
      agency_id: row.agency_id,
      package_price: row.package_price,
      discount_percent: row.discount_percent,
    };
    const shares = attributeDocumentAmount({
      amount: row.amount,
      rawJson: row.raw_json,
      keepCustomer,
      agencyPeers: agencyPeerIndex.byAgency.get(Number(row.agency_id)) || [keepCustomer],
    });
    for (const share of shares) {
      ensureTotals(share.customerId).collected += Number(share.amount) || 0;
    }
  }

  const headers = [
    { key: "customer_number", label: "Customer" },
    { key: "customer_name", label: "Name" },
    { key: "customer_type", label: "Type" },
    { key: "agency", label: "Agency" },
    { key: "building", label: "Building" },
    { key: "expected", label: "Expected (KES)" },
    { key: "invoiced", label: "Invoiced share (KES)" },
    { key: "collected", label: "Collected share (KES)" },
    { key: "gap_vs_expected", label: "Gap vs expected (KES)" },
    { key: "gap_vs_invoice", label: "Gap vs invoice (KES)" },
    { key: "collection_status", label: "Status" },
  ];

  const customerById = new Map(customers.map((c) => [Number(c.id), c]));
  for (const [id, peer] of agencyPeerIndex.byId) {
    if (!customerById.has(id)) customerById.set(id, peer);
  }

  const rows = [];
  let sumExpected = 0;
  let sumInvoiced = 0;
  let sumCollected = 0;
  let unpaidCount = 0;
  let unbilledCount = 0;
  let partialCount = 0;
  let collectedCount = 0;

  for (const [id, t] of totals) {
    const c = customerById.get(id);
    if (!c) continue;
    const expected = Math.round((t.expected || 0) * 100) / 100;
    const invoiced = Math.round((t.invoiced || 0) * 100) / 100;
    const collected = Math.round((t.collected || 0) * 100) / 100;
    if (expected <= 0 && invoiced <= 0 && collected <= 0) continue;

    const gapExpected = Math.round((expected - collected) * 100) / 100;
    const gapInvoice = Math.round((invoiced - collected) * 100) / 100;
    let status = "Collected";
    if (invoiced <= 0 && collected <= 0) {
      status = "Unbilled";
      unbilledCount += 1;
    } else if (collected <= 0) {
      status = "Unpaid";
      unpaidCount += 1;
    } else if (expected > 0 && collected + 0.5 < expected * 0.95) {
      status = "Partial";
      partialCount += 1;
    } else if (invoiced > 0 && collected + 0.5 < invoiced * 0.95) {
      status = "Partial";
      partialCount += 1;
    } else {
      collectedCount += 1;
    }

    sumExpected += expected;
    sumInvoiced += invoiced;
    sumCollected += collected;

    rows.push({
      customer_number: c.customer_number,
      customer_name: c.full_name || "",
      customer_type: c.customer_type || "",
      agency: c.agency_name || "",
      building: c.building || "",
      expected,
      invoiced,
      collected,
      gap_vs_expected: gapExpected,
      gap_vs_invoice: gapInvoice,
      collection_status: status,
    });
  }

  rows.sort((a, b) => Number(b.gap_vs_expected) - Number(a.gap_vs_expected));

  const collectionRate =
    sumExpected > 0 ? Math.round((sumCollected / sumExpected) * 1000) / 10 : 0;

  return {
    title: `Collection Gap by Customer (${period.month})`,
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    period: { from: period.from, to: period.to },
    month: period.month,
    summary: {
      total: rows.length,
      totalLabel: "Customers",
      lines: [
        { label: "Month", value: period.month },
        { label: "Expected (KES)", value: Math.round(sumExpected * 100) / 100 },
        { label: "Invoiced share (KES)", value: Math.round(sumInvoiced * 100) / 100 },
        { label: "Collected share (KES)", value: Math.round(sumCollected * 100) / 100 },
        {
          label: "Gap vs expected (KES)",
          value: Math.round((sumExpected - sumCollected) * 100) / 100,
        },
        { label: "Collection rate", value: `${collectionRate}%` },
        { label: "Collected", value: collectedCount },
        { label: "Partial", value: partialCount },
        { label: "Unpaid", value: unpaidCount },
        { label: "Unbilled", value: unbilledCount },
      ],
    },
  };
}

async function businessHealthSummary(from, to) {
  const kpis = await getKpiSnapshot(kpiFiltersForPartnerScope(), { from, to });
  const expected = await getExpectedCollections({ days: 30 }).catch(() => ({
    expectedCollections: 0,
    invoiceCount: 0,
  }));
  const headers = [
    { key: "metric", label: "Metric" },
    { key: "value", label: "Value" },
    { key: "unit", label: "Unit" },
  ];
  const shown = (value) => (value == null || value === "" ? "—" : value);
  const rows = [
    { metric: "Active accounts", value: kpis.activeCustomers, unit: "count" },
    { metric: "In service", value: kpis.inServiceCustomers, unit: "count" },
    { metric: "Suspended / not in service", value: kpis.suspendedCustomers, unit: "count" },
    { metric: "MRR (booked accounts)", value: kpis.mrr, unit: "KES" },
    { metric: "MRR (in service)", value: kpis.mrrInService, unit: "KES" },
    { metric: "ARR (in service)", value: kpis.arrInService, unit: "KES" },
    { metric: "ARPU (in service)", value: kpis.arpuInService, unit: "KES" },
    { metric: "Invoiced in period", value: kpis.invoiced, unit: "KES" },
    { metric: "Revenue collected", value: kpis.revenueCollected, unit: "KES" },
    { metric: "Paid on period invoices", value: kpis.settledOnPeriodInvoices, unit: "KES" },
    { metric: "Collection rate", value: shown(kpis.collectionRate), unit: "%" },
    { metric: "Still unpaid on period invoices", value: kpis.periodInvoiceBalance, unit: "KES" },
    { metric: "Open receivables", value: kpis.outstandingBalance, unit: "KES" },
    { metric: "Overdue", value: kpis.overdueBalance, unit: "KES" },
    { metric: "Expected collections (30d)", value: expected.expectedCollections, unit: "KES" },
    { metric: "Invoices settled", value: shown(kpis.invoiceSettlementRate), unit: "%" },
    { metric: "Gateway payment success", value: shown(kpis.paymentSuccessRate), unit: "%" },
    { metric: "Churn rate", value: kpis.churnRate, unit: "%" },
    { metric: "New customers", value: kpis.newCustomersThisMonth, unit: "count" },
    { metric: "Avg days to pay", value: shown(kpis.avgDaysToPay), unit: "days" },
    { metric: "CLV", value: shown(kpis.clv), unit: "KES" },
  ];
  return {
    title: "Business Health Summary",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    summary: {
      total: rows.length,
      totalLabel: "Metrics",
      lines: [
        { label: "Period", value: `${kpis.period.from} → ${kpis.period.to}` },
        { label: "Collection rate", value: "Paid on this period's invoices ÷ invoices raised" },
        { label: "Open receivables", value: "Unpaid Zoho invoices, each document once, void and draft excluded" },
      ],
    },
  };
}

async function executiveMonthlyReport(month) {
  const period = resolveMonthRange(month);
  return businessHealthSummary(period.from, period.to);
}

async function outstandingInvoicesReport(from, to, options = {}) {
  const range = resolveDateRange(from, to);
  const today = todayInTimeZone();
  const includeB2b = options.includeB2b !== false;
  const b2bClause = excludeB2bCustomerSql("c", includeB2b);
  const headers = [
    { key: "invoice_number", label: "Invoice #" },
    { key: "customer_number", label: "Customer #" },
    { key: "customer_name", label: "Customer" },
    { key: "invoice_date", label: "Invoice date" },
    { key: "due_date", label: "Due date" },
    { key: "total", label: "Invoiced (KES)" },
    { key: "amount_paid", label: "Paid (KES)" },
    { key: "balance_due", label: "Still owed (KES)" },
    { key: "payment_status", label: "Paid?" },
  ];
  const rows = await query(
    `SELECT zi.invoice_number, c.customer_number,
            CASE
              WHEN c.customer_type = 'B2B' THEN COALESCE(a.name, 'Agency')
              ELSE TRIM(CONCAT(c.first_name, ' ', COALESCE(c.middle_name, ''), ' ', c.last_name))
            END AS customer_name,
            zi.invoice_date, zi.due_date,
            COALESCE(zi.total, 0) AS total, COALESCE(zi.balance_due, 0) AS balance_due
     FROM zoho_customer_invoices zi
     INNER JOIN (${dedupedOpenInvoiceIdsSql()}) d ON d.keep_id = zi.id
     JOIN customers c ON c.id = zi.customer_id
     LEFT JOIN agencies a ON a.id = c.agency_id
     WHERE zi.invoice_date >= ? AND zi.invoice_date <= ?
       ${dstvCustomerSql("c")}${b2bClause}
     ORDER BY zi.due_date ASC, zi.balance_due DESC
     LIMIT 20000`,
    [range.from, range.to]
  );
  const enriched = rows.map((r) => withPaymentColumns(r, "total"));
  const summary = withB2bSummaryLine(
    buildInvoiceCollectionSummary({
      from: range.from,
      to: range.to,
      today,
      rows: enriched,
      scope: "open",
    }),
    includeB2b
  );
  return {
    title: "Outstanding Invoices",
    headers,
    rows: enriched.map((r) => formatRow(r, headers)),
    period: range,
    summary,
  };
}

async function arAgingReport(from, to, options = {}) {
  const range = resolveDateRange(from, to);
  const today = todayInTimeZone();
  const includeB2b = options.includeB2b !== false;
  const b2bClause = excludeB2bCustomerSql("c", includeB2b);
  const headers = [
    { key: "bucket", label: "Aging bucket" },
    { key: "invoice_count", label: "Invoices" },
    { key: "balance", label: "Still owed (KES)" },
    { key: "payment_status", label: "Paid?" },
  ];
  const [rows, totals] = await Promise.all([
    query(
      `SELECT
         CASE
           WHEN DATEDIFF(?, COALESCE(zi.due_date, zi.invoice_date)) <= 0 THEN 'Current'
           WHEN DATEDIFF(?, COALESCE(zi.due_date, zi.invoice_date)) <= 30 THEN '1-30'
           WHEN DATEDIFF(?, COALESCE(zi.due_date, zi.invoice_date)) <= 60 THEN '31-60'
           WHEN DATEDIFF(?, COALESCE(zi.due_date, zi.invoice_date)) <= 90 THEN '61-90'
           ELSE '90+'
         END AS bucket,
         COUNT(*) AS invoice_count,
         COALESCE(SUM(zi.balance_due), 0) AS balance,
         'Unpaid / Partial' AS payment_status
       FROM zoho_customer_invoices zi
       INNER JOIN (${dedupedOpenInvoiceIdsSql()}) d ON d.keep_id = zi.id
       JOIN customers c ON c.id = zi.customer_id
       WHERE zi.invoice_date >= ? AND zi.invoice_date <= ?
         ${dstvCustomerSql("c")}${b2bClause}
       GROUP BY bucket
       ORDER BY FIELD(bucket, 'Current', '1-30', '31-60', '61-90', '90+')`,
      [today, today, today, today, range.from, range.to]
    ).catch(() => []),
    query(
      `SELECT
         COUNT(*) AS invoice_count,
         COALESCE(SUM(zi.balance_due), 0) AS open_balance,
         COALESCE(SUM(CASE WHEN zi.invoice_date < ? THEN zi.balance_due ELSE 0 END), 0) AS failed,
         COALESCE(SUM(CASE WHEN zi.invoice_date >= ? THEN zi.balance_due ELSE 0 END), 0) AS hope
       FROM zoho_customer_invoices zi
       INNER JOIN (${dedupedOpenInvoiceIdsSql()}) d ON d.keep_id = zi.id
       JOIN customers c ON c.id = zi.customer_id
       WHERE zi.invoice_date >= ? AND zi.invoice_date <= ?
         ${dstvCustomerSql("c")}${b2bClause}`,
      [today, today, range.from, range.to]
    ).catch(() => [{ invoice_count: 0, open_balance: 0, failed: 0, hope: 0 }]),
  ]);
  const rollup = totals[0] || {};
  const open = moneyAmount(rollup.open_balance);
  const failed = moneyAmount(rollup.failed);
  const hope = moneyAmount(rollup.hope);
  const headline = buildOpenBalanceHeadline({
    from: range.from,
    to: range.to,
    today,
    invoiceCount: Number(rollup.invoice_count || 0),
    open,
    failed,
    hope,
  });
  return {
    title: "Accounts Receivable Aging",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    period: range,
    summary: withB2bSummaryLine(
      {
        total: Number(rollup.invoice_count || 0),
        totalLabel: "Open invoices",
        headline: headline.headline,
        window: headline.window,
        lines: [],
      },
      includeB2b
    ),
  };
}

async function collectionsSummaryReport(from, to) {
  const headers = [
    { key: "day", label: "Date" },
    { key: "success_count", label: "Successful payments" },
    { key: "amount", label: "Collected (KES)" },
  ];
  const rows = await query(
    `SELECT pay.paid_on AS day,
            COUNT(*) AS success_count,
            COALESCE(SUM(pay.amount), 0) AS amount
     FROM ${periodCollectionsSql()} pay
     JOIN customers c ON c.id = pay.customer_id
     WHERE 1=1${dstvCustomerSql("c")}
     GROUP BY pay.paid_on
     ORDER BY day ASC`,
    collectionDateParams(from, to)
  );
  const totalAmount = rows.reduce((s, r) => s + Number(r.amount || 0), 0);
  return {
    title: "Collections Summary",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    summary: { total: rows.length, totalAmount: Math.round(totalAmount * 100) / 100 },
  };
}

async function revenueByPackageReport(from, to) {
  const headers = [
    { key: "package_name", label: "Package" },
    { key: "payers", label: "Paying customers" },
    { key: "revenue", label: "Revenue (KES)" },
  ];
  const rows = await query(
    `SELECT COALESCE(p.name, 'Unknown') AS package_name,
            COUNT(DISTINCT pay.customer_id) AS payers,
            COALESCE(SUM(pay.amount), 0) AS revenue
     FROM ${periodCollectionsSql()} pay
     JOIN customers c ON c.id = pay.customer_id
     LEFT JOIN products p ON p.id = c.product_id
     WHERE 1=1${dstvProductSql("p")}
     GROUP BY COALESCE(p.name, 'Unknown')
     ORDER BY revenue DESC
     LIMIT 500`,
    collectionDateParams(from, to)
  );
  return {
    title: "Revenue by Package",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    summary: {
      total: rows.length,
      totalAmount: rows.reduce((s, r) => s + Number(r.revenue || 0), 0),
    },
  };
}

async function revenueByRegionReport(from, to) {
  const headers = [
    { key: "building", label: "Building / POP" },
    { key: "payers", label: "Paying customers" },
    { key: "revenue", label: "Revenue (KES)" },
  ];
  const rows = await query(
    `SELECT COALESCE(b.name, 'Unassigned') AS building,
            COUNT(DISTINCT pay.customer_id) AS payers,
            COALESCE(SUM(pay.amount), 0) AS revenue
     FROM ${periodCollectionsSql()} pay
     JOIN customers c ON c.id = pay.customer_id
     LEFT JOIN buildings b ON b.id = c.building_id
     WHERE 1=1${dstvCustomerSql("c")}
     GROUP BY COALESCE(b.name, 'Unassigned')
     ORDER BY revenue DESC
     LIMIT 500`,
    collectionDateParams(from, to)
  );
  return {
    title: "Revenue by Region",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    summary: {
      total: rows.length,
      totalAmount: rows.reduce((s, r) => s + Number(r.revenue || 0), 0),
    },
  };
}

async function forecastVsActualRevenue(from, to, options = {}) {
  const range = resolveDateRange(from, to);
  const today = todayInTimeZone();
  const includeB2b = options.includeB2b !== false;
  const b2bClause = excludeB2bCustomerSql("c", includeB2b);
  const headers = [
    { key: "invoice_date", label: "Invoice date" },
    { key: "invoice_number", label: "Invoice #" },
    { key: "customer_number", label: "Customer #" },
    { key: "customer_name", label: "Customer" },
    { key: "due_date", label: "Due date" },
    { key: "amount", label: "Invoiced (KES)" },
    { key: "amount_paid", label: "Paid (KES)" },
    { key: "balance_due", label: "Still owed (KES)" },
    { key: "payment_status", label: "Paid?" },
  ];
  const rows = await query(
    `SELECT zi.invoice_date,
            zi.invoice_number,
            CASE
              WHEN c.customer_type = 'B2B' THEN COALESCE(a.name, c.customer_number)
              ELSE c.customer_number
            END AS customer_number,
            CASE
              WHEN c.customer_type = 'B2B' THEN COALESCE(a.name, 'Agency')
              ELSE TRIM(CONCAT(c.first_name, ' ', COALESCE(c.middle_name, ''), ' ', c.last_name))
            END AS customer_name,
            zi.due_date,
            COALESCE(zi.total, 0) AS amount,
            COALESCE(zi.balance_due, 0) AS balance_due
     FROM zoho_customer_invoices zi
     INNER JOIN (${DEDUPED_INVOICE_IDS_SQL}) d ON d.keep_id = zi.id
     JOIN customers c ON c.id = zi.customer_id
     LEFT JOIN agencies a ON a.id = c.agency_id
     WHERE 1=1${dstvCustomerSql("c")}${b2bClause}
     ORDER BY zi.invoice_date ASC, zi.invoice_number ASC
     LIMIT 20000`,
    [range.from, range.to]
  );
  const enriched = rows.map((r) => withPaymentColumns(r, "amount"));
  const summary = withB2bSummaryLine(
    buildInvoiceCollectionSummary({
      from: range.from,
      to: range.to,
      today,
      rows: enriched,
      scope: "sent",
    }),
    includeB2b
  );
  return {
    title: "Invoices Sent",
    headers,
    rows: enriched.map((r) => formatRow(r, headers)),
    period: range,
    summary,
  };
}

async function suspendedBillingReport() {
  const headers = [
    { key: "customer_number", label: "Customer #" },
    { key: "full_name", label: "Name" },
    { key: "building", label: "Building" },
    { key: "subscription_status", label: "Subscription" },
    { key: "package_price", label: "Package price" },
  ];
  const rows = await query(
    `SELECT c.customer_number,
            TRIM(CONCAT(c.first_name, ' ', COALESCE(c.middle_name, ''), ' ', c.last_name)) AS full_name,
            b.name AS building,
            c.subscription_status,
            c.package_price
     FROM customers c
     LEFT JOIN buildings b ON b.id = c.building_id
     WHERE c.status = 'active'
       AND (
         LOWER(COALESCE(c.subscription_status, '')) LIKE '%suspend%'
         OR c.subscription_status IS NULL
         OR TRIM(c.subscription_status) = ''
         OR LOWER(TRIM(c.subscription_status)) IN ('unknown', 'not on tisp', 'not_on_tisp')
         OR (
           LOWER(TRIM(c.subscription_status)) <> 'active'
           AND LOWER(COALESCE(c.subscription_status, '')) NOT LIKE '%pause%'
           AND LOWER(COALESCE(c.subscription_status, '')) NOT LIKE '%cancel%'
         )
       )
     ORDER BY c.customer_number ASC
     LIMIT 15000`
  );
  return {
    title: "Suspended Billing",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    summary: { total: rows.length, totalLabel: "Customers" },
  };
}

async function expectedCollectionsReport(from, to, options = {}) {
  const { forecastSourceLabel } = require("./billingForecastStore");
  const window = resolveForecastWindow(from, to, 30);
  const includeB2b = options.includeB2b !== false;
  const expected = await getExpectedCollections({
    days: window.days,
    startDate: window.from,
    endDate: window.to,
    includeB2b,
  });
  const forecast = expected.forecast || {};
  const items = forecast.items || forecast.invoices || forecast.rows || [];
  const monthsLabel =
    forecast.monthsLabel ||
    (forecast.windowStart && forecast.windowEnd
      ? `${forecast.windowStart} → ${forecast.windowEnd}`
      : `${window.from} → ${window.to}`);
  const headers = [
    { key: "month", label: "Month" },
    { key: "customer_number", label: "Customer #" },
    { key: "customer_name", label: "Name" },
    { key: "customer_type", label: "Type" },
    { key: "agency", label: "Agency" },
    { key: "building", label: "Building" },
    { key: "next_invoice_date", label: "Next invoice" },
    { key: "amount", label: "Expected amount (KES)" },
    { key: "source", label: "Source" },
  ];
  const rows = (Array.isArray(items) ? items : [])
    .filter((item) => includeB2b || !rowIsB2b(item))
    .map((i) => {
      const scheduled =
        i.scheduledDate ||
        i.nextInvoiceDate ||
        i.next_invoice_date ||
        i.dueDate ||
        "";
      const amount =
        i.expectedAmount != null && i.expectedAmount !== ""
          ? i.expectedAmount
          : i.amount != null && i.amount !== ""
            ? i.amount
            : i.packagePrice ?? i.package_price ?? 0;
      return {
        month: i.month || monthYearLabel(scheduled),
        customer_number: i.customerNumber || i.customer_number || "",
        customer_name: i.customerName || i.customer_name || "",
        customer_type: i.customerType || i.customer_type || "",
        agency: i.agencyName || i.agency_name || "",
        building: i.buildingName || i.building_name || "",
        next_invoice_date: scheduled,
        amount: moneyAmount(amount),
        source: forecastSourceLabel(i.source),
      };
    });
  const totalAmount = sumReportMoney(rows, "amount");
  return {
    title: `Expected Collections — ${monthsLabel}`,
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    period: { from: window.from, to: window.to },
    summary: {
      total: rows.length,
      totalLabel: "Scheduled invoices",
      totalAmount,
      lines: includeB2b ? [] : [b2bSummaryLine(false)],
    },
  };
}

async function mrrArrForecastReport(options = {}) {
  const includeB2b = options.includeB2b !== false;
  const kpis = await getKpiSnapshot(includeB2b ? {} : { excludeB2b: true }, {});
  const headers = [
    { key: "metric", label: "Metric" },
    { key: "value", label: "Value (KES)" },
  ];
  const rows = [
    { metric: "MRR booked (all active accounts)", value: kpis.mrr },
    { metric: "MRR in service", value: kpis.mrrInService },
    { metric: "ARR in service (× 12)", value: kpis.arrInService },
    { metric: "ARPU in service", value: kpis.arpuInService },
    { metric: "Accounts in service", value: kpis.inServiceCustomers },
    { metric: "Active accounts", value: kpis.activeCustomers },
  ];
  return {
    title: "MRR / ARR Forecast",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    summary: {
      lines: [{ label: "Source", value: "kpiEngine" }, b2bSummaryLine(includeB2b)],
    },
  };
}

async function revenueForecastReport(from, to, options = {}) {
  const window = resolveForecastWindow(from, to, 30);
  const includeB2b = options.includeB2b !== false;
  const kpiFilters = includeB2b ? {} : { excludeB2b: true };
  const [kpis, expected] = await Promise.all([
    getKpiSnapshot(kpiFilters, {}),
    getExpectedCollections({
      days: window.days,
      startDate: window.from,
      endDate: window.to,
      includeB2b,
    }),
  ]);
  const headers = [
    { key: "metric", label: "Metric" },
    { key: "value", label: "Value" },
  ];
  const windowLabel = `${window.from} → ${window.to}`;
  const rows = [
    { metric: "MRR in service (current)", value: kpis.mrrInService },
    {
      metric: `Expected collections (${windowLabel})`,
      value: moneyAmount(expected.forecast?.anticipatedAmount ?? expected.expectedCollections),
    },
    { metric: `Scheduled invoices (${windowLabel})`, value: expected.invoiceCount },
    { metric: "Open receivables (current)", value: kpis.outstandingBalance },
    { metric: "Overdue (current)", value: kpis.overdueBalance },
  ];
  return {
    title: `Revenue Forecast (${windowLabel})`,
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    period: { from: window.from, to: window.to },
    summary: {
      lines: [
        { label: "Collections window", value: windowLabel },
        { label: "MRR", value: "Current booked run-rate" },
        b2bSummaryLine(includeB2b),
      ],
    },
  };
}

async function atRiskRevenueReport(options = {}) {
  const includeB2b = options.includeB2b !== false;
  const b2bClause = includeB2b
    ? ""
    : " AND UPPER(COALESCE(c.customer_type, '')) <> 'B2B'";
  const headers = [
    { key: "invoice_number", label: "Invoice #" },
    { key: "customer_number", label: "Customer #" },
    { key: "customer_type", label: "Type" },
    { key: "due_date", label: "Due date" },
    { key: "days_overdue", label: "Days overdue" },
    { key: "balance_due", label: "At-risk amount" },
  ];
  const rows = await query(
    `SELECT zi.invoice_number, c.customer_number, c.customer_type, zi.due_date,
            GREATEST(DATEDIFF(CURDATE(), COALESCE(zi.due_date, zi.invoice_date)), 0) AS days_overdue,
            COALESCE(zi.balance_due, 0) AS balance_due
     FROM zoho_customer_invoices zi
     INNER JOIN (${dedupedOpenInvoiceIdsSql()}) d ON d.keep_id = zi.id
     JOIN customers c ON c.id = zi.customer_id
     WHERE COALESCE(zi.due_date, zi.invoice_date) < CURDATE()
       ${b2bClause}
     ORDER BY days_overdue DESC, balance_due DESC
     LIMIT 20000`
  ).catch(() => []);
  const kept = rows.filter((row) => includeB2b || !rowIsB2b(row));
  const outstanding = sumReportMoney(kept, "balance_due");
  return {
    title: "At-Risk Revenue",
    headers,
    rows: kept.map((r) => formatRow(r, headers)),
    summary: {
      total: kept.length,
      totalLabel: "Overdue invoices",
      totalOutstanding: outstanding,
      lines: [
        { label: "At-risk amount (KES)", value: outstanding },
        b2bSummaryLine(includeB2b),
      ],
    },
  };
}

/**
 * How the service (TISP) due date compares with the earliest unpaid invoice
 * due date. "Service still on" means the service date is still after today,
 * so the connection has not been cut for that overdue invoice.
 */
function describeDueDateCheck(invoiceDue, serviceDue, today) {
  const invoice = toCalendarDate(invoiceDue);
  const service = toCalendarDate(serviceDue);
  const day = toCalendarDate(today);
  if (!invoice) return "No invoice due date";
  if (!service) return "No service due date";
  if (service === invoice) return "Matches invoice";
  if (day && service > day) return "Service still on";
  if (service < invoice) return "Service due is earlier";
  return "Service due is later";
}

function calendarDaysAfter(earlier, later) {
  const start = toCalendarDate(earlier);
  const end = toCalendarDate(later);
  if (!start || !end) return 0;
  const a = Date.parse(`${start}T00:00:00Z`);
  const b = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.round((b - a) / 86400000);
}

function moneyAmount(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

/** Sum of the cents actually shown on each row, so the total matches addition. */
function sumReportMoney(rows, key) {
  let total = 0;
  for (const row of rows || []) {
    if (row?.[key] == null || row[key] === "") continue;
    total += moneyAmount(row[key]);
  }
  return moneyAmount(total);
}

function rowIsB2b(row) {
  if (!row || typeof row !== "object") return false;
  const type = String(row.customer_type || row.customerType || "")
    .trim()
    .toUpperCase();
  if (type === "B2B") return true;
  const source = String(row.source || "").trim().toLowerCase();
  return source === "b2b" || source.startsWith("b2b_") || source.includes("b2b");
}

function stripExcludedB2b(report) {
  if (!report || typeof report !== "object") return report;
  const next = { ...report };
  let removed = 0;
  const keep = (row) => {
    if (!rowIsB2b(row)) return true;
    removed += 1;
    return false;
  };
  if (Array.isArray(report.rows)) next.rows = report.rows.filter(keep);
  if (Array.isArray(report.sections)) {
    next.sections = report.sections.map((section) => ({
      ...section,
      rows: (section.rows || []).filter(keep),
    }));
  }
  if (!removed || !next.summary) return next;

  const rows = Array.isArray(next.rows) ? next.rows : [];
  const summary = { ...next.summary };
  if (summary.total != null) summary.total = rows.length;
  const amountKey = ["amount", "expected_amount", "revenue"].find((key) =>
    rows.some((row) => row[key] != null && row[key] !== "")
  );
  if (summary.totalAmount != null) {
    summary.totalAmount = amountKey ? sumReportMoney(rows, amountKey) : 0;
  }
  if (summary.totalOutstanding != null) {
    const outstandingKey = ["balance_due", "outstanding", "expected_amount"].find((key) =>
      rows.some((row) => row[key] != null && row[key] !== "")
    );
    summary.totalOutstanding = outstandingKey ? sumReportMoney(rows, outstandingKey) : 0;
  }
  if (Array.isArray(summary.lines)) {
    const b2b = rows.filter(rowIsB2b).length;
    summary.lines = summary.lines.map((line) => {
      if (!line) return line;
      if (line.label === "B2B") return { ...line, value: b2b };
      if (line.label === "C2B") return { ...line, value: rows.length - b2b };
      if (line.label === "B2B customers") return { ...line, value: "Excluded" };
      if (line.label === "Expected (KES)" && summary.totalAmount != null) {
        return { ...line, value: summary.totalAmount };
      }
      if (line.label === "At-risk amount (KES)" && summary.totalOutstanding != null) {
        return { ...line, value: summary.totalOutstanding };
      }
      return line;
    });
  }
  next.summary = summary;
  return next;
}

async function overdueCustomersReport(from, to) {
  const today = todayInTimeZone();
  const headers = [
    { key: "customer_number", label: "Customer #" },
    { key: "full_name", label: "Name" },
    { key: "phone", label: "Phone" },
    { key: "email", label: "Email" },
    { key: "customer_type", label: "Type" },
    { key: "building", label: "Building" },
    { key: "apartment_number", label: "Unit" },
    { key: "package_name", label: "Package" },
    { key: "subscription_status", label: "Service status" },
    { key: "due_date", label: "Invoice due date" },
    { key: "days_overdue", label: "Days overdue" },
    { key: "tisp_due_date", label: "Service due date" },
    { key: "due_date_check", label: "Due date check" },
    { key: "invoice_count", label: "Open invoices" },
    { key: "invoice_numbers", label: "Invoice numbers" },
    { key: "balance_due", label: "Balance due (KES)" },
    { key: "last_payment_date", label: "Last payment" },
  ];

  const invoiceRows = await query(
    `SELECT c.id,
            c.customer_number,
            TRIM(CONCAT_WS(' ',
              NULLIF(TRIM(c.first_name), ''),
              NULLIF(TRIM(c.middle_name), ''),
              NULLIF(TRIM(c.last_name), '')
            )) AS full_name,
            c.phone,
            c.email,
            c.customer_type,
            b.name AS building,
            c.apartment_number,
            p.name AS package_name,
            c.subscription_status,
            c.last_payment_date,
            zi.invoice_id,
            zi.invoice_number,
            zi.due_date,
            COALESCE(zi.balance_due, 0) AS balance_due,
            ts.due_date AS tisp_due_date
     FROM zoho_customer_invoices zi
     INNER JOIN (${dedupedOpenInvoiceIdsSql()}) d ON d.keep_id = zi.id
     JOIN customers c ON c.id = zi.customer_id
     LEFT JOIN buildings b ON b.id = c.building_id
     LEFT JOIN products p ON p.id = c.product_id
     LEFT JOIN tisp_customer_snapshots ts ON ts.customer_id = c.id
     WHERE c.status = 'active'
       AND zi.due_date IS NOT NULL
       AND zi.due_date >= ?
       AND zi.due_date <= ?
       AND zi.due_date < ?
       ${dstvCustomerSql("c")}
     ORDER BY zi.due_date ASC, c.customer_number ASC
     LIMIT 20000`,
    [from, to, today]
  );

  const byCustomer = new Map();
  for (const row of invoiceRows) {
    const id = Number(row.id);
    let entry = byCustomer.get(id);
    if (!entry) {
      entry = {
        customer_number: row.customer_number,
        full_name: row.full_name,
        phone: row.phone,
        email: row.email,
        customer_type: row.customer_type,
        building: row.building,
        apartment_number: row.apartment_number,
        package_name: formatProductNameForDisplay(row.package_name),
        // Match customer UI: past TISP due date means Suspended even if local
        // subscription_status is still Active.
        subscription_status: subscriptionStatusForDisplay(
          row.subscription_status,
          row.tisp_due_date,
          { today }
        ),
        tisp_due_date: toCalendarDate(row.tisp_due_date) || "",
        last_payment_date: reportDateOnly(row.last_payment_date),
        invoices: [],
      };
      byCustomer.set(id, entry);
    }
    const invoiceId = String(row.invoice_id || row.invoice_number || "");
    if (entry.invoices.some((invoice) => invoice.id === invoiceId)) continue;
    entry.invoices.push({
      id: invoiceId,
      number: row.invoice_number || "",
      due: toCalendarDate(row.due_date) || reportDateOnly(row.due_date),
      balance: moneyAmount(row.balance_due),
    });
  }

  const customers = [...byCustomer.values()].map((entry) => {
    const invoices = entry.invoices
      .filter((invoice) => invoice.due && invoice.due < today && invoice.balance > 0)
      .sort((a, b) => a.due.localeCompare(b.due) || a.number.localeCompare(b.number));
    const earliest = invoices[0]?.due || "";
    const numbers = invoices.map((invoice) => invoice.number).filter(Boolean);
    const shown = numbers.slice(0, 8);
    const invoiceNumbers =
      numbers.length > shown.length
        ? `${shown.join(", ")} +${numbers.length - shown.length} more`
        : shown.join(", ");
    return {
      customer_number: entry.customer_number,
      full_name: entry.full_name,
      phone: entry.phone,
      email: entry.email,
      customer_type: entry.customer_type,
      building: entry.building,
      apartment_number: entry.apartment_number,
      package_name: entry.package_name,
      subscription_status: entry.subscription_status,
      due_date: earliest,
      days_overdue: earliest ? calendarDaysAfter(earliest, today) : 0,
      tisp_due_date: entry.tisp_due_date,
      due_date_check: describeDueDateCheck(earliest, entry.tisp_due_date, today),
      invoice_count: invoices.length,
      invoice_numbers: invoiceNumbers,
      balance_due: moneyAmount(invoices.reduce((sum, invoice) => sum + invoice.balance, 0)),
      last_payment_date: entry.last_payment_date,
    };
  }).filter((row) => row.due_date && Number(row.balance_due) > 0);

  customers.sort((a, b) => {
    if (a.due_date !== b.due_date) return a.due_date < b.due_date ? -1 : 1;
    if (b.balance_due !== a.balance_due) return b.balance_due - a.balance_due;
    return String(a.customer_number).localeCompare(String(b.customer_number));
  });

  const mismatch = customers.filter((row) => row.due_date_check !== "Matches invoice").length;
  const stillOn = customers.filter((row) => row.due_date_check === "Service still on").length;
  const openInvoices = customers.reduce((sum, row) => sum + Number(row.invoice_count || 0), 0);
  const totalOutstanding = moneyAmount(
    customers.reduce((sum, row) => sum + Number(row.balance_due || 0), 0)
  );

  return {
    title: "Overdue Customers",
    headers,
    rows: customers.map((row) => formatRow(row, headers)),
    summary: {
      total: customers.length,
      totalLabel: "Customers",
      totalOutstanding,
      lines: [
        { label: "Due dates", value: `${from} to ${to}, already past due as of ${today}` },
        { label: "Open invoices", value: openInvoices },
        { label: "Due date mismatches", value: mismatch },
        { label: "Service still on", value: stillOn },
        ...(invoiceRows.length >= 20000
          ? [{ label: "Note", value: "Result limited to 20,000 invoices" }]
          : []),
      ],
    },
  };
}

/**
 * Unpaid open invoices whose due date is still ahead (1–7 days by default).
 * These accounts are not overdue yet, but will risk suspension once the due date passes.
 */
async function dueSoonCustomersReport(from, to, options = {}) {
  const today = todayInTimeZone();
  const includeB2b = options.includeB2b !== false;
  const b2bClause = excludeB2bCustomerSql("c", includeB2b);
  // Never include invoices that are already past due — only the coming window.
  let spanFrom = String(from || "").slice(0, 10);
  let spanTo = String(to || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(spanFrom) || !/^\d{4}-\d{2}-\d{2}$/.test(spanTo)) {
    spanFrom = addForecastDays(today, 1);
    spanTo = addForecastDays(today, 7);
  }
  if (spanFrom > spanTo) {
    const swap = spanFrom;
    spanFrom = spanTo;
    spanTo = swap;
  }
  if (spanFrom <= today) spanFrom = addForecastDays(today, 1);
  if (spanTo <= today) spanTo = addForecastDays(today, 7);
  if (spanFrom > spanTo) spanTo = spanFrom;

  const headers = [
    { key: "customer_number", label: "Customer #" },
    { key: "full_name", label: "Name" },
    { key: "phone", label: "Phone" },
    { key: "email", label: "Email" },
    { key: "customer_type", label: "Type" },
    { key: "building", label: "Building" },
    { key: "apartment_number", label: "Unit" },
    { key: "package_name", label: "Package" },
    { key: "subscription_status", label: "Service status" },
    { key: "due_date", label: "Invoice due date" },
    { key: "days_until_due", label: "Days until due" },
    { key: "tisp_due_date", label: "Service due date" },
    { key: "due_date_check", label: "Due date check" },
    { key: "invoice_count", label: "Open invoices" },
    { key: "invoice_numbers", label: "Invoice numbers" },
    { key: "balance_due", label: "Balance due (KES)" },
    { key: "last_payment_date", label: "Last payment" },
  ];

  const invoiceRows = await query(
    `SELECT c.id,
            c.customer_number,
            TRIM(CONCAT_WS(' ',
              NULLIF(TRIM(c.first_name), ''),
              NULLIF(TRIM(c.middle_name), ''),
              NULLIF(TRIM(c.last_name), '')
            )) AS full_name,
            c.phone,
            c.email,
            c.customer_type,
            b.name AS building,
            c.apartment_number,
            p.name AS package_name,
            c.subscription_status,
            c.last_payment_date,
            zi.invoice_id,
            zi.invoice_number,
            zi.due_date,
            COALESCE(zi.balance_due, 0) AS balance_due,
            ts.due_date AS tisp_due_date
     FROM zoho_customer_invoices zi
     INNER JOIN (${dedupedOpenInvoiceIdsSql()}) d ON d.keep_id = zi.id
     JOIN customers c ON c.id = zi.customer_id
     LEFT JOIN buildings b ON b.id = c.building_id
     LEFT JOIN products p ON p.id = c.product_id
     LEFT JOIN tisp_customer_snapshots ts ON ts.customer_id = c.id
     WHERE c.status = 'active'
       AND zi.due_date IS NOT NULL
       AND zi.due_date >= ?
       AND zi.due_date <= ?
       AND zi.due_date > ?
       ${dstvCustomerSql("c")}${b2bClause}
     ORDER BY zi.due_date ASC, c.customer_number ASC
     LIMIT 20000`,
    [spanFrom, spanTo, today]
  );

  const byCustomer = new Map();
  for (const row of invoiceRows) {
    const id = Number(row.id);
    let entry = byCustomer.get(id);
    if (!entry) {
      entry = {
        customer_number: row.customer_number,
        full_name: row.full_name,
        phone: row.phone,
        email: row.email,
        customer_type: row.customer_type,
        building: row.building,
        apartment_number: row.apartment_number,
        package_name: formatProductNameForDisplay(row.package_name),
        subscription_status: subscriptionStatusForDisplay(
          row.subscription_status,
          row.tisp_due_date,
          { today }
        ),
        tisp_due_date: toCalendarDate(row.tisp_due_date) || "",
        last_payment_date: reportDateOnly(row.last_payment_date),
        invoices: [],
      };
      byCustomer.set(id, entry);
    }
    const invoiceId = String(row.invoice_id || row.invoice_number || "");
    if (entry.invoices.some((invoice) => invoice.id === invoiceId)) continue;
    entry.invoices.push({
      id: invoiceId,
      number: row.invoice_number || "",
      due: toCalendarDate(row.due_date) || reportDateOnly(row.due_date),
      balance: moneyAmount(row.balance_due),
    });
  }

  const customers = [...byCustomer.values()].map((entry) => {
    const invoices = entry.invoices
      .filter((invoice) => invoice.due && invoice.due > today && invoice.balance > 0)
      .sort((a, b) => a.due.localeCompare(b.due) || a.number.localeCompare(b.number));
    const earliest = invoices[0]?.due || "";
    const numbers = invoices.map((invoice) => invoice.number).filter(Boolean);
    const shown = numbers.slice(0, 8);
    const invoiceNumbers =
      numbers.length > shown.length
        ? `${shown.join(", ")} +${numbers.length - shown.length} more`
        : shown.join(", ");
    return {
      customer_number: entry.customer_number,
      full_name: entry.full_name,
      phone: entry.phone,
      email: entry.email,
      customer_type: entry.customer_type,
      building: entry.building,
      apartment_number: entry.apartment_number,
      package_name: entry.package_name,
      subscription_status: entry.subscription_status,
      due_date: earliest,
      days_until_due: earliest ? calendarDaysAfter(today, earliest) : 0,
      tisp_due_date: entry.tisp_due_date,
      due_date_check: describeDueDateCheck(earliest, entry.tisp_due_date, today),
      invoice_count: invoices.length,
      invoice_numbers: invoiceNumbers,
      balance_due: moneyAmount(invoices.reduce((sum, invoice) => sum + invoice.balance, 0)),
      last_payment_date: entry.last_payment_date,
    };
  }).filter((row) => row.due_date && row.days_until_due >= 1 && Number(row.balance_due) > 0);

  customers.sort((a, b) => {
    if (a.days_until_due !== b.days_until_due) return a.days_until_due - b.days_until_due;
    if (a.due_date !== b.due_date) return a.due_date < b.due_date ? -1 : 1;
    if (b.balance_due !== a.balance_due) return b.balance_due - a.balance_due;
    return String(a.customer_number).localeCompare(String(b.customer_number));
  });

  const openInvoices = customers.reduce((sum, row) => sum + Number(row.invoice_count || 0), 0);
  const totalOutstanding = moneyAmount(
    customers.reduce((sum, row) => sum + Number(row.balance_due || 0), 0)
  );
  const dueIn1to3 = customers.filter((row) => row.days_until_due <= 3).length;

  return {
    title: "Coming Due (1–7 days)",
    headers,
    rows: customers.map((row) => formatRow(row, headers)),
    period: { from: spanFrom, to: spanTo },
    summary: withB2bSummaryLine(
      {
        total: customers.length,
        totalLabel: "Customers",
        totalOutstanding,
        headline:
          customers.length === 0
            ? "No unpaid invoices are due in this window."
            : `${customers.length} customer${customers.length === 1 ? "" : "s"} have unpaid invoices due between ${spanFrom} and ${spanTo}. ${formatReportKes(totalOutstanding)} is still owed.`,
        lines: [
          { label: "Due window", value: `${spanFrom} → ${spanTo}` },
          { label: "Open invoices", value: openInvoices },
          { label: "Due within 3 days", value: dueIn1to3 },
          { label: "Still owed (KES)", value: totalOutstanding },
          ...(invoiceRows.length >= 20000
            ? [{ label: "Note", value: "Result limited to 20,000 invoices" }]
            : []),
        ],
      },
      includeB2b
    ),
  };
}

async function activeCustomersReport({ dstvPartnerAmount = null } = {}) {
  const dstvScoped = Boolean(dstvProductSql("p"));
  const usePartnerRates = resolveDstvPartnerBaseAmount(dstvPartnerAmount) != null;
  const headers = [
    { key: "customer_number", label: "Customer #" },
    ...(dstvScoped ? [] : [{ key: "full_name", label: "Name" }]),
    { key: "building", label: "Building" },
    { key: "package_name", label: "Package" },
    {
      key: "package_price",
      label: usePartnerRates ? dstvPartnerAmountLabel() : "Price",
    },
    { key: "payment_frequency", label: "Billing" },
    { key: "subscription_status", label: "Subscription" },
    ...(dstvScoped
      ? [{ key: "iuc_serial", label: "IUC / Serial" }]
      : []),
  ];
  const rows = await query(
    `SELECT c.customer_number,
            TRIM(CONCAT(c.first_name, ' ', COALESCE(c.middle_name, ''), ' ', c.last_name)) AS full_name,
            b.name AS building,
            b.dstv_partner_amount,
            p.name AS package_name,
            c.package_price,
            c.payment_frequency,
            c.subscription_status,
            c.dstv_decoder_serial AS iuc_serial
     FROM customers c
     LEFT JOIN buildings b ON b.id = c.building_id
     LEFT JOIN products p ON p.id = c.product_id
     WHERE c.status = 'active'${dstvProductSql("p")}
     ORDER BY c.customer_number ASC
     LIMIT 15000`
  );
  let active = 0;
  let disconnected = 0;
  let paused = 0;
  let totalAmount = 0;
  for (const r of rows) {
    const status = normalizeSubscriptionStatus(r.subscription_status);
    if (status === "Active") active += 1;
    else if (status === "Paused" || status === "Paused Indefinitely") paused += 1;
    else disconnected += 1;
  }
  const mapped = rows.map((r) => {
    const amount = usePartnerRates
      ? buildingDstvPartnerAmount(r)
      : r.package_price;
    if (usePartnerRates) totalAmount += Number(amount) || 0;
    return formatRow(
      {
        ...r,
        package_price: amount,
      },
      headers
    );
  });
  const summary = {
    total: mapped.length,
    totalLabel: "Accounts",
    active,
    disconnected,
    paused,
  };
  if (usePartnerRates) {
    summary.totalAmount = Math.round(totalAmount * 100) / 100;
    summary.totalAmountLabel = dstvPartnerAmountLabel();
  }
  return {
    title: dstvScoped ? "DSTV Active & Disconnected" : "Active Customers",
    headers,
    rows: mapped,
    summary,
  };
}

async function popCamCardsReport() {
  const { listCamCards } = require("./camCardStore");
  const cards = await listCamCards();
  const headers = [
    { key: "pop_name", label: "POP" },
    { key: "serial_number", label: "CAM serial" },
    { key: "label", label: "Label" },
    { key: "notes", label: "Notes" },
  ];
  const byPop = new Map();
  for (const card of cards) {
    const key = card.popName || `POP #${card.popId}`;
    byPop.set(key, (byPop.get(key) || 0) + 1);
  }
  return {
    title: "POP CAM Card Inventory",
    headers,
    rows: cards.map((card) =>
      formatRow(
        {
          pop_name: card.popName || "",
          serial_number: card.serialNumber,
          label: card.label || "",
          notes: card.notes || "",
        },
        headers
      )
    ),
    summary: {
      total: cards.length,
      totalLabel: "CAM cards",
      popsWithCards: byPop.size,
    },
  };
}

/**
 * DSTV census: section 1 by POP, section 2 by building (includes POP name).
 * Account-status rows only — no personal customer fields.
 */
async function dstvCustomersByPopBuildingReport() {
  const dstvFilter = ` AND EXISTS (
    SELECT 1 FROM products __dstv_p
    WHERE __dstv_p.id = c.product_id AND __dstv_p.has_dstv = 1
  )`;

  const popHeaders = [
    { key: "pop", label: "POP" },
    { key: "accounts", label: "Accounts" },
    { key: "active", label: "Active" },
    { key: "disconnected", label: "Disconnected" },
    { key: "paused", label: "Paused" },
    { key: "iuc_assigned", label: "IUC assigned" },
    { key: "iuc_missing", label: "IUC missing" },
  ];
  const buildingHeaders = [
    { key: "pop", label: "POP" },
    { key: "building", label: "Building" },
    { key: "accounts", label: "Accounts" },
    { key: "active", label: "Active" },
    { key: "disconnected", label: "Disconnected" },
    { key: "paused", label: "Paused" },
    { key: "iuc_assigned", label: "IUC assigned" },
    { key: "iuc_missing", label: "IUC missing" },
  ];

  const statusCase = `
    SUM(CASE WHEN c.status = 'active' THEN 1 ELSE 0 END) AS accounts,
    SUM(
      CASE
        WHEN c.status = 'active'
         AND LOWER(COALESCE(c.subscription_status, '')) LIKE '%active%'
        THEN 1 ELSE 0
      END
    ) AS active,
    SUM(
      CASE
        WHEN c.status = 'active'
         AND (
           LOWER(COALESCE(c.subscription_status, '')) LIKE '%suspend%'
           OR COALESCE(TRIM(c.subscription_status), '') = ''
           OR LOWER(TRIM(c.subscription_status)) IN ('not on tisp', 'unknown', 'not_on_tisp', 'disconnected')
         )
        THEN 1 ELSE 0
      END
    ) AS disconnected,
    SUM(
      CASE
        WHEN c.status = 'active'
         AND LOWER(COALESCE(c.subscription_status, '')) LIKE '%pause%'
        THEN 1 ELSE 0
      END
    ) AS paused,
    SUM(
      CASE
        WHEN c.status = 'active'
         AND NULLIF(TRIM(c.dstv_decoder_serial), '') IS NOT NULL
        THEN 1 ELSE 0
      END
    ) AS iuc_assigned,
    SUM(
      CASE
        WHEN c.status = 'active'
         AND NULLIF(TRIM(c.dstv_decoder_serial), '') IS NULL
        THEN 1 ELSE 0
      END
    ) AS iuc_missing
  `;

  const [popRows, buildingRows] = await Promise.all([
    query(
      `SELECT
         pop.name AS pop,
         ${statusCase}
       FROM customers c
       JOIN buildings b ON b.id = c.building_id
       JOIN pops pop ON pop.id = b.pop_id
       WHERE c.status = 'active'${dstvFilter}
       GROUP BY pop.id, pop.name
       HAVING accounts > 0
       ORDER BY accounts DESC, pop.name ASC`
    ),
    query(
      `SELECT
         pop.name AS pop,
         b.name AS building,
         ${statusCase}
       FROM customers c
       JOIN buildings b ON b.id = c.building_id
       JOIN pops pop ON pop.id = b.pop_id
       WHERE c.status = 'active'${dstvFilter}
       GROUP BY pop.id, pop.name, b.id, b.name
       HAVING accounts > 0
       ORDER BY pop.name ASC, accounts DESC, b.name ASC`
    ),
  ]);

  const sumAccounts = popRows.reduce((s, r) => s + Number(r.accounts || 0), 0);
  const sumActive = popRows.reduce((s, r) => s + Number(r.active || 0), 0);
  const sumDisconnected = popRows.reduce((s, r) => s + Number(r.disconnected || 0), 0);

  return {
    title: "DSTV Customers by POP & Building",
    headers: buildingHeaders,
    rows: [],
    sections: [
      {
        title: "By POP",
        headers: popHeaders,
        rows: popRows.map((r) => formatRow(r, popHeaders)),
      },
      {
        title: "By building",
        headers: buildingHeaders,
        rows: buildingRows.map((r) => formatRow(r, buildingHeaders)),
      },
    ],
    summary: {
      total: sumAccounts,
      totalLabel: "DSTV accounts",
      active: sumActive,
      disconnected: sumDisconnected,
      pops: popRows.length,
      buildings: buildingRows.length,
    },
  };
}

async function highRiskCustomersReport(from, to) {
  const headers = [
    { key: "customer_number", label: "Customer #" },
    { key: "failed_count", label: "Failed payments" },
    { key: "last_failed_at", label: "Last failed" },
  ];
  const { clause, params } = dateWhere("pt.created_at", from, to);
  const rows = await query(
    `SELECT UPPER(pt.account_reference) AS customer_number,
            COUNT(*) AS failed_count,
            MAX(pt.created_at) AS last_failed_at
     FROM payment_transactions pt
     ${clause} AND pt.status = 'FAILED'
     GROUP BY UPPER(pt.account_reference)
     HAVING COUNT(*) >= 2
     ORDER BY failed_count DESC, last_failed_at DESC
     LIMIT 5000`,
    params
  );
  return {
    title: "High-Risk Customers (consecutive / repeated failed payments)",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    summary: { total: rows.length, totalLabel: "Customers" },
  };
}

async function customerLifetimeValueReport(from, to) {
  const kpis = await getKpiSnapshot({}, { from, to });
  const headers = [
    { key: "metric", label: "Metric" },
    { key: "value", label: "Value" },
  ];
  const rows = [
    { metric: "ARPU (in service)", value: kpis.arpuInService },
    { metric: "Churn rate %", value: kpis.churnRate },
    { metric: "Estimated CLV", value: kpis.clv == null ? "—" : kpis.clv },
    { metric: "Customers in service", value: kpis.inServiceCustomers },
  ];
  return {
    title: "Customer Lifetime Value",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    summary: {
      lines: [
        {
          label: "Formula",
          value: "CLV = in-service ARPU ÷ monthly churn. Blank when the period has no cancellations.",
        },
        { label: "Source", value: "kpiEngine" },
      ],
    },
  };
}

async function leadsPipelineSummary() {
  const { getLeadStats } = require("./leadStore");
  const stats = await getLeadStats();
  const headers = [
    { key: "dimension", label: "Dimension" },
    { key: "bucket", label: "Bucket" },
    { key: "count", label: "Count" },
  ];
  const rows = [
    { dimension: "Total", bucket: "All leads", count: stats.total },
    ...Object.entries(stats.byStatus || {}).map(([bucket, count]) => ({
      dimension: "Status",
      bucket,
      count,
    })),
    ...Object.entries(stats.bySource || {}).map(([bucket, count]) => ({
      dimension: "Source",
      bucket,
      count,
    })),
    { dimension: "Contact", bucket: "With email", count: stats.withEmail },
  ];
  return {
    title: "Leads Pipeline Summary",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    summary: { total: stats.total },
  };
}

async function leadsBySource() {
  const rows = await query(
    `SELECT COALESCE(NULLIF(TRIM(source), ''), 'unknown') AS source,
            COUNT(*) AS total,
            SUM(status = 'converted') AS converted,
            SUM(status NOT IN ('converted', 'closed')) AS open_count
     FROM leads
     GROUP BY COALESCE(NULLIF(TRIM(source), ''), 'unknown')
     ORDER BY total DESC`
  );
  const headers = [
    { key: "source", label: "Source" },
    { key: "total", label: "Total" },
    { key: "open_count", label: "Open" },
    { key: "converted", label: "Converted" },
  ];
  return {
    title: "Leads by Source",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
  };
}

async function communicationVolume(from, to) {
  const headers = [
    { key: "channel", label: "Channel" },
    { key: "direction", label: "Direction" },
    { key: "messages", label: "Messages" },
  ];
  const emailRows = await query(
    `SELECT 'email' AS channel,
            COALESCE(direction, 'unknown') AS direction,
            COUNT(*) AS messages
     FROM customer_email_messages
     WHERE created_at >= ? AND created_at <= ?
     GROUP BY COALESCE(direction, 'unknown')`,
    [from, `${to} 23:59:59`]
  ).catch(() => []);
  const leadMsgRows = await query(
    `SELECT 'lead_whatsapp' AS channel,
            COALESCE(direction, 'unknown') AS direction,
            COUNT(*) AS messages
     FROM lead_messages
     WHERE created_at >= ? AND created_at <= ?
     GROUP BY COALESCE(direction, 'unknown')`,
    [from, `${to} 23:59:59`]
  ).catch(() => []);
  const rows = [...(emailRows || []), ...(leadMsgRows || [])];
  return {
    title: "Communication Volume",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
    period: { from, to },
  };
}

async function emailTemplateCatalog() {
  const headers = [
    { key: "name", label: "Name" },
    { key: "subject", label: "Subject" },
    { key: "updated_at", label: "Updated" },
  ];
  const rows = await query(
    `SELECT name, subject, updated_at
     FROM email_templates
     ORDER BY name ASC, id ASC`
  ).catch(() => []);
  return {
    title: "Email Template Catalog",
    headers,
    rows: (rows || []).map((r) => formatRow(r, headers)),
  };
}

async function campaignRoster() {
  const headers = [
    { key: "code", label: "Code" },
    { key: "name", label: "Name" },
    { key: "status", label: "Status" },
    { key: "starts_at", label: "Starts" },
    { key: "ends_at", label: "Ends" },
    { key: "discount_percent", label: "Discount %" },
  ];
  const rows = await query(
    `SELECT code, name, status, starts_at, ends_at, discount_percent
     FROM campaigns
     ORDER BY priority DESC, starts_at DESC, id DESC`
  ).catch(() => []);
  return {
    title: "Campaign Roster",
    headers,
    rows: (rows || []).map((r) => formatRow(r, headers)),
  };
}

async function actionItemsAging() {
  const headers = [
    { key: "id", label: "ID" },
    { key: "title", label: "Title" },
    { key: "type_name", label: "Type" },
    { key: "status", label: "Status" },
    { key: "customer_number", label: "Customer #" },
    { key: "assignee_names", label: "Assignees" },
    { key: "age_days", label: "Age (days)" },
    { key: "due_at", label: "Due" },
  ];
  const rows = await query(
    `SELECT ai.id,
            ai.title,
            at.name AS type_name,
            ai.status,
            c.customer_number,
            (SELECT GROUP_CONCAT(u.name ORDER BY u.name SEPARATOR ', ')
               FROM action_item_assignees aia
               JOIN admin_users u ON u.id = aia.user_id
              WHERE aia.action_item_id = ai.id) AS assignee_names,
            DATEDIFF(CURDATE(), DATE(ai.created_at)) AS age_days,
            ai.due_at
     FROM action_items ai
     JOIN action_types at ON at.id = ai.action_type_id
     LEFT JOIN customers c ON c.id = ai.customer_id
     WHERE ai.status IN ('open', 'in_progress')
     ORDER BY age_days DESC, ai.id DESC
     LIMIT 2000`
  ).catch(() => []);
  return {
    title: "Reminders Aging",
    headers,
    rows: (rows || []).map((r) => formatRow(r, headers)),
  };
}

async function actionItemsByType() {
  const headers = [
    { key: "type_name", label: "Type" },
    { key: "status", label: "Status" },
    { key: "count", label: "Count" },
  ];
  const rows = await query(
    `SELECT at.name AS type_name, ai.status, COUNT(*) AS count
     FROM action_items ai
     JOIN action_types at ON at.id = ai.action_type_id
     GROUP BY at.name, ai.status
     ORDER BY at.name ASC, ai.status ASC`
  ).catch(() => []);
  return {
    title: "Reminders by Type",
    headers,
    rows: (rows || []).map((r) => formatRow(r, headers)),
  };
}

async function installationReport(from, to) {
  const headers = [
    { key: "scheduled_at", label: "Scheduled" },
    { key: "status", label: "Status" },
    { key: "kind", label: "Kind" },
    { key: "customer_number", label: "Customer #" },
    { key: "building_name", label: "Building" },
    { key: "apartment_number", label: "Apartment" },
    { key: "technician_name", label: "Technician" },
  ];
  const rows = await query(
    `SELECT i.scheduled_at, i.status, i.kind, i.customer_number,
            b.name AS building_name, i.apartment_number, u.name AS technician_name
     FROM installations i
     LEFT JOIN buildings b ON b.id = i.building_id
     LEFT JOIN admin_users u ON u.id = i.technician_id
     WHERE (i.scheduled_at IS NULL OR (i.scheduled_at >= ? AND i.scheduled_at <= ?))
     ORDER BY i.scheduled_at IS NULL DESC, i.scheduled_at ASC, i.id ASC
     LIMIT 5000`,
    [`${from} 00:00:00`, `${to} 23:59:59`]
  ).catch(() => []);
  return {
    title: "Installation Report",
    headers,
    rows: (rows || []).map((r) => formatRow(r, headers)),
    period: { from, to },
  };
}

async function technicianPerformance(from, to) {
  const headers = [
    { key: "technician_name", label: "Technician" },
    { key: "total", label: "Jobs" },
    { key: "completed", label: "Completed" },
    { key: "pending", label: "Pending" },
  ];
  const rows = await query(
    `SELECT COALESCE(u.name, 'Unassigned') AS technician_name,
            COUNT(*) AS total,
            SUM(i.status = 'completed') AS completed,
            SUM(i.status IN ('scheduled', 'in_progress', 'pending') OR i.status IS NULL) AS pending
     FROM installations i
     LEFT JOIN admin_users u ON u.id = i.technician_id
     WHERE (i.scheduled_at IS NULL OR (i.scheduled_at >= ? AND i.scheduled_at <= ?))
     GROUP BY COALESCE(u.name, 'Unassigned')
     ORDER BY total DESC`,
    [`${from} 00:00:00`, `${to} 23:59:59`]
  ).catch(() => []);
  return {
    title: "Technician Performance",
    headers,
    rows: (rows || []).map((r) => formatRow(r, headers)),
    period: { from, to },
  };
}

async function userActivityReport(from, to) {
  const headers = [
    { key: "created_at", label: "When" },
    { key: "event_type", label: "Event" },
    { key: "title", label: "Title" },
    { key: "actor_name", label: "Actor" },
    { key: "customer_ref", label: "Customer" },
    { key: "source", label: "Source" },
  ];
  const rows = await query(
    `SELECT created_at, event_type, title, actor_name, customer_ref, source
     FROM activity_logs
     WHERE created_at >= ? AND created_at <= ?
     ORDER BY created_at DESC
     LIMIT 5000`,
    [from, `${to} 23:59:59`]
  ).catch(() => []);
  return {
    title: "User Activity",
    headers,
    rows: (rows || []).map((r) => formatRow(r, headers)),
    period: { from, to },
  };
}

async function adminUsersRoster() {
  const headers = [
    { key: "name", label: "Name" },
    { key: "email", label: "Email" },
    { key: "role", label: "Role" },
    { key: "job_title", label: "Job title" },
    { key: "is_active", label: "Active" },
  ];
  const rows = await query(
    `SELECT name, email, role, job_title, is_active
     FROM admin_users
     ORDER BY is_active DESC, name ASC`
  );
  return {
    title: "Admin Users Roster",
    headers,
    rows: rows.map((r) =>
      formatRow(
        {
          ...r,
          is_active: Number(r.is_active) === 1 ? "Yes" : "No",
        },
        headers
      )
    ),
  };
}

async function vacantApartmentsReport() {
  const headers = [
    { key: "building", label: "Building" },
    { key: "apartment_number", label: "Apartment" },
  ];
  const rows = await query(
    `SELECT b.name AS building, units.apartment_number
     FROM (
       SELECT building_id, apartment_number FROM apartment_history
       WHERE apartment_number IS NOT NULL AND TRIM(apartment_number) <> ''
       UNION
       SELECT building_id, apartment_number FROM customers
       WHERE apartment_number IS NOT NULL AND TRIM(apartment_number) <> ''
     ) units
     JOIN buildings b ON b.id = units.building_id
     LEFT JOIN customers active
       ON active.building_id = units.building_id
      AND active.apartment_number = units.apartment_number
      AND active.status = 'active'
     WHERE active.id IS NULL
     ORDER BY b.name ASC, units.apartment_number ASC
     LIMIT 5000`
  ).catch(() => []);
  return {
    title: "Vacant Apartments",
    headers,
    rows: (rows || []).map((r) => formatRow(r, headers)),
  };
}

async function buildingPipelineSummary() {
  const { getBuildingLeadStats } = require("./buildingPipelineStore");
  const stats = await getBuildingLeadStats().catch(() => null);
  const stageHeaders = [
    { key: "stage", label: "Stage" },
    { key: "buildings", label: "Buildings" },
    { key: "estimated_units", label: "Est. units" },
  ];
  const stageRows = await query(
    `SELECT stage, COUNT(*) AS buildings, COALESCE(SUM(estimated_units), 0) AS estimated_units
     FROM building_leads
     GROUP BY stage
     ORDER BY FIELD(stage, 'new','contacted','qualified','proposal_sent','needs_assessment','negotiation','won','installing','active_client','lost'),
              buildings DESC`
  ).catch(() => []);
  const kpiHeaders = [
    { key: "metric", label: "Metric" },
    { key: "value", label: "Value" },
  ];
  const kpiRows = [
    { metric: "Open pipeline", value: stats?.open ?? "" },
    { metric: "Active clients (won)", value: stats?.live ?? "" },
    { metric: "Lost", value: stats?.lost ?? "" },
    { metric: "Overdue next actions", value: stats?.overdue ?? "" },
    { metric: "Est. units (open)", value: stats?.estimatedUnitsOpen ?? "" },
  ];
  return {
    title: "Building Pipeline Summary",
    sections: [
      {
        title: "KPIs",
        headers: kpiHeaders,
        rows: kpiRows.map((r) => formatRow(r, kpiHeaders)),
      },
      {
        title: "By stage",
        headers: stageHeaders,
        rows: (stageRows || []).map((r) => formatRow(r, stageHeaders)),
      },
    ],
    summary: {
      lines: [
        { label: "Open", value: stats?.open ?? 0 },
        { label: "Overdue", value: stats?.overdue ?? 0 },
      ],
    },
  };
}

const BUILDING_PIPELINE_DIRECTORY_HEADERS = [
  { key: "name", label: "Apartment" },
  { key: "stage", label: "Stage" },
  { key: "estimated_units", label: "Rooms / units" },
  { key: "contact_name", label: "Contact" },
  { key: "contact_role", label: "Role" },
  { key: "contact_phone", label: "Phone" },
  { key: "contact_email", label: "Email" },
];

function formatBuildingPipelineDirectoryRow(row) {
  const units = row?.estimated_units;
  return {
    name: row?.name || "",
    stage: STAGE_LABELS[row?.stage] || row?.stage || "",
    estimated_units: units == null || units === "" ? "" : units,
    contact_name: row?.contact_name || "",
    contact_role: row?.contact_role || "",
    contact_phone: row?.contact_phone || "",
    contact_email: row?.contact_email || "",
  };
}

async function buildingPipelineRoster() {
  const headers = BUILDING_PIPELINE_DIRECTORY_HEADERS;
  const rows = await query(
    `SELECT l.name, l.stage, l.estimated_units, l.contact_name, l.contact_role,
            l.contact_phone, l.contact_email
     FROM building_leads l
     ORDER BY FIELD(l.stage, 'new','contacted','qualified','proposal_sent','needs_assessment','negotiation','won','installing','active_client','lost'),
              l.name ASC
     LIMIT 2000`
  ).catch(() => []);
  return {
    title: "Building Pipeline Directory",
    headers,
    rows: (rows || []).map((r) => formatRow(formatBuildingPipelineDirectoryRow(r), headers)),
  };
}

async function buildingPipelineOverdue() {
  const headers = [
    { key: "name", label: "Building / lead" },
    { key: "stage", label: "Stage" },
    { key: "priority", label: "Priority" },
    { key: "assigned_to_name", label: "Owner" },
    { key: "next_action", label: "Next action" },
    { key: "next_action_on", label: "Due on" },
    { key: "days_overdue", label: "Days overdue" },
    { key: "contact_name", label: "Contact" },
    { key: "contact_phone", label: "Phone" },
    { key: "contact_email", label: "Email" },
  ];
  const rows = await query(
    `SELECT l.name, l.stage, l.priority, assignee.name AS assigned_to_name,
            l.next_action, l.next_action_on,
            DATEDIFF(CURDATE(), l.next_action_on) AS days_overdue,
            l.contact_name, l.contact_phone, l.contact_email
     FROM building_leads l
     LEFT JOIN admin_users assignee ON assignee.id = l.assigned_to
     WHERE l.stage NOT IN ('active_client', 'lost')
       AND l.next_action_on IS NOT NULL
       AND l.next_action_on < CURDATE()
     ORDER BY days_overdue DESC, l.priority = 'high' DESC, l.name ASC
     LIMIT 2000`
  ).catch(() => []);
  return {
    title: "Pipeline Overdue Actions",
    headers,
    rows: (rows || []).map((r) => formatRow(r, headers)),
  };
}

async function buildingPipelineByOwner() {
  const headers = [
    { key: "owner", label: "Owner" },
    { key: "stage", label: "Stage" },
    { key: "buildings", label: "Buildings" },
    { key: "estimated_units", label: "Est. units" },
    { key: "overdue", label: "Overdue" },
  ];
  const rows = await query(
    `SELECT COALESCE(assignee.name, 'Unassigned') AS owner,
            l.stage,
            COUNT(*) AS buildings,
            COALESCE(SUM(l.estimated_units), 0) AS estimated_units,
            SUM(
              CASE
                WHEN l.stage NOT IN ('active_client', 'lost')
                 AND l.next_action_on IS NOT NULL
                 AND l.next_action_on < CURDATE()
                THEN 1 ELSE 0
              END
            ) AS overdue
     FROM building_leads l
     LEFT JOIN admin_users assignee ON assignee.id = l.assigned_to
     WHERE l.stage <> 'lost'
     GROUP BY COALESCE(assignee.name, 'Unassigned'), l.stage
     ORDER BY owner ASC,
              FIELD(l.stage, 'new','contacted','qualified','proposal_sent','needs_assessment','negotiation','won','installing','active_client'),
              buildings DESC`
  ).catch(() => []);
  return {
    title: "Pipeline by Owner",
    headers,
    rows: (rows || []).map((r) => formatRow(r, headers)),
  };
}

async function iptvConnectionSettingsReport() {
  const { getStartlyxSettings, toPublicStartlyxSettings } = require("./appSettingsStore");
  const raw = await getStartlyxSettings().catch(() => null);
  const settings = raw ? toPublicStartlyxSettings(raw) : null;
  const headers = [
    { key: "setting", label: "Setting" },
    { key: "value", label: "Value" },
  ];
  const rows = [
    {
      setting: "Console URL",
      value: settings?.baseUrl || "(not set)",
    },
    {
      setting: "Admin email",
      value: settings?.adminEmail || "(not set)",
    },
    {
      setting: "Password configured",
      value: settings?.passwordConfigured ? "Yes" : "No",
    },
    {
      setting: "Ready to connect",
      value: settings?.configured ? "Yes" : "No",
    },
  ];
  return {
    title: "IPTV Connection Settings",
    headers,
    rows: rows.map((r) => formatRow(r, headers)),
  };
}

const RUNNERS = {
  "revenue-summary": revenueSummary,
  "transaction-list": transactionList,
  "failed-payments": failedPayments,
  "failed-billing": failedPayments,
  "channel-breakdown": channelBreakdown,
  "top-customers": topCustomers,
  "revenue-by-customer": topCustomers,
  "subscriber-census": subscriberCensus,
  "package-distribution": packageDistribution,
  "package-tisp-catalog": packageTispCatalog,
  "customers-by-pop-package": customersByPopPackage,
  "building-occupancy": buildingOccupancy,
  "agency-performance": agencyPerformance,
  "tisp-sync-health": tispSyncHealth,
  "customer-lifecycle": customerLifecycle,
  "api-errors": apiErrors,
  "new-subscribers": newSubscribers,
  "integration-events": integrationEvents,
  "collection-efficiency": collectionEfficiency,
  "arpu-analysis": arpuAnalysis,
  "churn-analysis": churnAnalysis,
  "customer-cancellation": customerCancellationReport,
  "monthly-payment-churn": monthlyPaymentChurn,
  "payment-frequency-mix": paymentFrequencyMix,
  "dstv-iuc-roster": dstvIucRoster,
  "pop-cam-cards": popCamCardsReport,
  "dstv-customers-by-pop-building": dstvCustomersByPopBuildingReport,
  "billing-reconciliation": billingReconciliationReport,
  "upcoming-invoices": upcomingInvoicesReport,
  "invoice-generation-forecast": upcomingInvoicesReport,
  "subscription-renewal-forecast": upcomingInvoicesReport,
  "renewals-due": upcomingInvoicesReport,
  "invoices-vs-payments": invoicesVsPayments,
  "customer-monthly-billing-matrix": customerMonthlyBillingMatrix,
  "collection-gap-by-customer": collectionGapByCustomer,
  "business-health-summary": businessHealthSummary,
  "executive-weekly": businessHealthSummary,
  "executive-monthly": executiveMonthlyReport,
  "outstanding-invoices": outstandingInvoicesReport,
  "ar-aging": arAgingReport,
  "collections-summary": collectionsSummaryReport,
  "revenue-by-package": revenueByPackageReport,
  "revenue-by-region": revenueByRegionReport,
  "forecast-vs-actual-revenue": forecastVsActualRevenue,
  "suspended-billing": suspendedBillingReport,
  "expected-collections": expectedCollectionsReport,
  "mrr-arr-forecast": mrrArrForecastReport,
  "revenue-forecast": revenueForecastReport,
  "at-risk-revenue": atRiskRevenueReport,
  "overdue-customers": overdueCustomersReport,
  "due-soon-customers": dueSoonCustomersReport,
  "active-customers": activeCustomersReport,
  "high-risk-customers": highRiskCustomersReport,
  "consecutive-failed-payments": highRiskCustomersReport,
  "customer-lifetime-value": customerLifetimeValueReport,
  "reconnection-report": reconnectionReport,
  "leads-pipeline-summary": leadsPipelineSummary,
  "leads-by-source": leadsBySource,
  "communication-volume": communicationVolume,
  "email-template-catalog": emailTemplateCatalog,
  "campaign-roster": campaignRoster,
  "action-items-aging": actionItemsAging,
  "action-items-by-type": actionItemsByType,
  "installation-report": installationReport,
  "technician-performance": technicianPerformance,
  "user-activity": userActivityReport,
  "admin-users-roster": adminUsersRoster,
  "vacant-apartments": vacantApartmentsReport,
  "building-pipeline-summary": buildingPipelineSummary,
  "building-pipeline-roster": buildingPipelineRoster,
  "building-pipeline-overdue": buildingPipelineOverdue,
  "building-pipeline-by-owner": buildingPipelineByOwner,
  "iptv-connection-settings": iptvConnectionSettingsReport,
};

/**
 * Three columns each report cannot drop, chosen for what that report is used for.
 * The DSTV roster keeps its own set (IUC/serial, customer number, building) and is not listed here.
 * Reports with fewer than three columns lock every column they have.
 */
const REPORT_REQUIRED_COLUMNS = {
  "revenue-summary": ["day", "success_count", "revenue"],
  "transaction-list": ["mpesa_receipt", "amount", "status"],
  "failed-payments": ["account_reference", "amount", "result_desc"],
  "failed-billing": ["account_reference", "amount", "result_desc"],
  "channel-breakdown": ["channel", "success_count", "revenue"],
  "top-customers": ["customer_number", "payments", "total_spent"],
  "revenue-by-customer": ["customer_number", "payments", "total_spent"],
  "subscriber-census": ["building", "active_count", "total_count"],
  "package-distribution": ["package", "frequency", "active_count"],
  "package-tisp-catalog": ["building", "tisp_name", "price"],
  "customers-by-pop-package": ["pop", "building", "package"],
  "dstv-customers-by-pop-building": ["pop", "building", "accounts"],
  "building-occupancy": ["building", "active_customers", "unique_apartments"],
  "agency-performance": ["agency", "active_customers", "revenue"],
  "tisp-sync-health": ["customer_number", "tisp_sync_status", "tisp_sync_error"],
  "customer-lifecycle": ["customer_number", "event_type", "new_product"],
  "api-errors": ["service", "operation", "error_message"],
  "new-subscribers": ["created_at", "customer_number", "package"],
  "integration-events": ["source", "amount", "outcome"],
  "collection-efficiency": ["day", "success_rate", "revenue"],
  "arpu-analysis": ["building", "revenue", "arpu"],
  "customer-cancellation": ["cancelled_at", "original_customer_number", "move_out_reason"],
  "churn-analysis": ["cancelled_at", "customer_number", "cancellation_reason"],
  "monthly-payment-churn": ["churn_reason", "customer_number", "outstanding_balance"],
  "payment-frequency-mix": ["frequency", "active_count", "share_pct"],
  "upcoming-invoices": ["scheduled_date", "customer_number", "expected_amount"],
  "invoice-generation-forecast": ["scheduled_date", "customer_number", "expected_amount"],
  "subscription-renewal-forecast": ["scheduled_date", "customer_number", "expected_amount"],
  "renewals-due": ["scheduled_date", "customer_number", "expected_amount"],
  "billing-reconciliation": ["customer_number", "outstanding", "recommendations"],
  "invoices-vs-payments": ["document_number", "amount", "payment_status"],
  "customer-monthly-billing-matrix": ["customer"],
  "collection-gap-by-customer": ["customer_number", "gap_vs_expected", "collection_status"],
  "business-health-summary": ["metric", "value", "unit"],
  "executive-weekly": ["metric", "value", "unit"],
  "executive-monthly": ["metric", "value", "unit"],
  "outstanding-invoices": ["invoice_number", "balance_due", "payment_status"],
  "ar-aging": ["bucket", "invoice_count", "balance"],
  "collections-summary": ["day", "success_count", "amount"],
  "revenue-by-package": ["package_name", "payers", "revenue"],
  "revenue-by-region": ["building", "payers", "revenue"],
  "forecast-vs-actual-revenue": ["invoice_number", "amount", "payment_status"],
  "suspended-billing": ["customer_number", "subscription_status", "package_price"],
  "expected-collections": ["next_invoice_date", "customer_number", "amount"],
  "mrr-arr-forecast": ["metric", "value"],
  "revenue-forecast": ["metric", "value"],
  "at-risk-revenue": ["invoice_number", "days_overdue", "balance_due"],
  "overdue-customers": ["customer_number", "due_date", "balance_due"],
  "due-soon-customers": ["customer_number", "due_date", "days_until_due"],
  "active-customers": ["customer_number", "package_name", "subscription_status"],
  "high-risk-customers": ["customer_number", "failed_count", "last_failed_at"],
  "consecutive-failed-payments": ["customer_number", "failed_count", "last_failed_at"],
  "customer-lifetime-value": ["metric", "value"],
  "reconnection-report": ["customer_number", "disconnected_at", "finding"],
  "building-pipeline-roster": ["name", "stage", "contact_name"],
};

function collectReportColumnOptions(report, reportId) {
  const requiredKeys = new Set(REPORT_REQUIRED_COLUMNS[reportId] || []);
  const map = new Map();

  function add(header) {
    if (!header?.key) return;
    const key = String(header.key);
    const existing = map.get(key);
    if (existing) {
      if (requiredKeys.has(key)) existing.required = true;
      return;
    }
    map.set(key, {
      key,
      label: header.label || key,
      required: requiredKeys.has(key),
      defaultOn: true,
    });
  }

  if (report.matrix?.groups?.length) {
    add({
      key: report.matrix.rowHeaderKey || "customer",
      label: report.matrix.rowHeaderLabel || "Customer",
    });
    for (const group of report.matrix.groups) {
      for (const column of group.columns || []) add(column);
    }
  }

  const headerLists = [];
  if (Array.isArray(report.sections) && report.sections.length) {
    for (const section of report.sections) {
      if (section?.headers?.length) headerLists.push(section.headers);
    }
  }
  if (Array.isArray(report.headers) && report.headers.length) headerLists.push(report.headers);

  for (const headers of headerLists) {
    for (const header of headers) add(header);
  }

  return [...map.values()];
}

function projectHeaders(headers, selected) {
  const list = Array.isArray(headers) ? headers.filter((header) => header?.key) : [];
  const kept = list.filter((header) => selected.has(header.key));
  if (kept.length) return kept;
  return list.slice(0, 1);
}

function projectRows(rows, headers) {
  if (!Array.isArray(rows)) return rows;
  return rows.map((row) => formatRow(row, headers));
}

function projectReportColumns(report, selected) {
  const next = { ...report };
  if (Array.isArray(report.headers)) {
    next.headers = projectHeaders(report.headers, selected);
    if (Array.isArray(report.rows)) next.rows = projectRows(report.rows, next.headers);
  }
  if (Array.isArray(report.sections)) {
    next.sections = report.sections.map((section) => {
      const headers = projectHeaders(section.headers || [], selected);
      return {
        ...section,
        headers,
        rows: projectRows(section.rows || [], headers),
      };
    });
  }
  if (report.matrix?.groups) {
    const groups = report.matrix.groups
      .map((group) => ({
        ...group,
        columns: (group.columns || []).filter((column) => column?.key && selected.has(column.key)),
      }))
      .filter((group) => group.columns.length);
    next.matrix = { ...report.matrix, groups };
  }
  return next;
}

/**
 * Attach the full column list, then keep required columns plus any the viewer selected.
 * Empty selection leaves the report unchanged so schedules and first opens stay complete.
 * The DSTV roster has its own catalog (extra customer columns) and is not passed through here.
 */
function applyReportColumns(report, columnsParam, reportId) {
  if (!report || typeof report !== "object") return report;
  const columnOptions = collectReportColumnOptions(report, reportId);
  const withOptions = { ...report, columnOptions };
  const raw = columnsParam == null ? "" : String(columnsParam).trim().slice(0, 8000);
  if (!raw || raw.toLowerCase() === "all" || !columnOptions.length) return withOptions;

  const requested = new Set(
    raw
      .split(",")
      .map((key) => key.trim())
      .filter(Boolean)
  );
  const selected = new Set(
    columnOptions
      .filter((column) => column.required || requested.has(column.key))
      .map((column) => column.key)
  );
  return projectReportColumns(withOptions, selected);
}

async function runReport(
  reportId,
  {
    from,
    to,
    month,
    year,
    monthFrom,
    monthTo,
    periodMode,
    customerScope = "all",
    columns,
    allowPricing = true,
    omitContact = false,
    dstvPartnerAmount = null,
    b2b,
    search,
  } = {}
) {
  const safeColumns = omitContact ? scrubPartnerColumnsParam(columns) : columns;
  const result = await runWithPartnerCustomerScope(customerScope, () =>
    runReportInner(reportId, {
      from,
      to,
      month,
      year,
      monthFrom,
      monthTo,
      periodMode,
      columns: safeColumns,
      allowPricing,
      omitContact,
      dstvPartnerAmount,
      b2b,
      search,
    })
  );
  const def = getReportDefinition(reportId);
  const filtered =
    result && def?.b2bChoice && !includeB2bFromParam(b2b) ? stripExcludedB2b(result) : result;
  if (!filtered || reportId === "dstv-iuc-roster") {
    if (!filtered || !omitContact) return filtered;
    return {
      ...filtered,
      headers: stripPartnerContactColumns(filtered.headers),
      columnOptions: stripPartnerContactColumns(filtered.columnOptions),
      rows: Array.isArray(filtered.rows)
        ? filtered.rows.map((row) => {
            const next = {};
            for (const [key, value] of Object.entries(row || {})) {
              if (!isPartnerContactColumnKey(key)) next[key] = value;
            }
            return next;
          })
        : filtered.rows,
      sections: Array.isArray(filtered.sections)
        ? filtered.sections.map((section) => ({
            ...section,
            headers: stripPartnerContactColumns(section.headers),
            rows: (section.rows || []).map((row) => {
              const next = {};
              for (const [key, value] of Object.entries(row || {})) {
                if (!isPartnerContactColumnKey(key)) next[key] = value;
              }
              return next;
            }),
          }))
        : filtered.sections,
    };
  }
  const withColumns = applyReportColumns(filtered, safeColumns, reportId);
  if (!omitContact) return withColumns;
  return {
    ...withColumns,
    headers: stripPartnerContactColumns(withColumns.headers),
    columnOptions: stripPartnerContactColumns(withColumns.columnOptions),
    rows: Array.isArray(withColumns.rows)
      ? withColumns.rows.map((row) => {
          const next = {};
          for (const [key, value] of Object.entries(row || {})) {
            if (!isPartnerContactColumnKey(key)) next[key] = value;
          }
          return next;
        })
      : withColumns.rows,
  };
}

async function runReportInner(
  reportId,
  {
    from,
    to,
    month,
    year,
    monthFrom,
    monthTo,
    periodMode,
    columns,
    allowPricing = true,
    omitContact = false,
    dstvPartnerAmount = null,
    b2b,
    search,
  } = {}
) {
  const includeB2b = includeB2bFromParam(b2b);
  const def = getReportDefinition(reportId);
  if (!def) return null;
  if (def.available === false) {
    throw new Error("This report is not yet available.");
  }

  const runner = RUNNERS[reportId];
  if (!runner) return null;

  if (def.periodChoice) {
    const mode = String(periodMode || "").trim().toLowerCase() === "month" ? "month" : "range";
    const range =
      mode === "month"
        ? resolveMonthRange(month || currentMonthKey())
        : resolveDateRange(from, to);
    let spanFrom = range.from;
    let spanTo = range.to;
    if (spanFrom > spanTo) {
      const swap = spanFrom;
      spanFrom = spanTo;
      spanTo = swap;
    }
    const result = await runner(spanFrom, spanTo);
    return {
      ...result,
      period: { from: spanFrom, to: spanTo },
      periodMode: mode,
    };
  }

  if (def.forecastWindow) {
    const window = resolveForecastWindow(from, to, def.defaultHorizonDays || 30);
    const result = await runner(window.from, window.to, { includeB2b });
    return { ...result, period: { from: window.from, to: window.to } };
  }

  if (def.dateFilter) {
    const range = resolveDateRange(from, to);
    const result = def.searchFilter
      ? await runner(range.from, range.to, { search, includeB2b })
      : def.b2bChoice
        ? await runner(range.from, range.to, { includeB2b })
        : await runner(range.from, range.to);
    return { ...result, period: range };
  }

  if (def.monthFilter) {
    const range = resolveMonthRange(month || new Date().toISOString().slice(0, 7));
    const result = def.b2bChoice
      ? await runner(range.month, { includeB2b })
      : await runner(range.month);
    return { ...result, period: { from: range.from, to: range.to }, month: range.month };
  }

  if (def.yearFilter) {
    if (def.monthRangeFilter) {
      const range = resolveYearMonthSpan(year || new Date().getFullYear(), monthFrom, monthTo);
      const result = await runner(range.year, {
        monthFrom: range.monthFrom,
        monthTo: range.monthTo,
      });
      return {
        ...result,
        period: { from: range.from, to: range.to },
        year: range.year,
        monthFrom: range.monthFrom,
        monthTo: range.monthTo,
      };
    }
    const range = resolveYearRange(year || new Date().getFullYear());
    const result = await runner(range.year);
    return { ...result, period: { from: range.from, to: range.to }, year: range.year };
  }

  if (reportId === "dstv-iuc-roster") {
    return dstvIucRoster({
      columns,
      allowPricing,
      omitContact,
      dstvPartnerAmount,
    });
  }

  if (reportId === "package-distribution") {
    return packageDistribution({ dstvPartnerAmount });
  }

  if (reportId === "active-customers") {
    return activeCustomersReport({ dstvPartnerAmount });
  }

  if (def.b2bChoice) {
    return runner({ includeB2b });
  }

  const result = await runner();
  return applyDstvPartnerUnitPrices(result, dstvPartnerAmount);
}

/**
 * Last-pass scrubber: any remaining retail unit prices become the DSTV partner rate.
 * Does not rewrite collected payment revenue fields.
 */
function applyDstvPartnerUnitPrices(report, dstvPartnerAmount) {
  const rate = resolveDstvPartnerBaseAmount(dstvPartnerAmount);
  if (!report || rate == null) return report;

  const rewriteHeaders = (headers) =>
    (headers || []).map((header) =>
      DSTV_PARTNER_UNIT_PRICE_KEYS.has(String(header.key || ""))
        ? { ...header, label: dstvPartnerAmountLabel() }
        : header
    );

  const rewriteRows = (rows) =>
    (rows || []).map((row) => {
      if (!row || typeof row !== "object") return row;
      const next = { ...row };
      for (const key of DSTV_PARTNER_UNIT_PRICE_KEYS) {
        if (Object.prototype.hasOwnProperty.call(next, key) && next[key] !== "" && next[key] != null) {
          next[key] = rate;
        }
      }
      return next;
    });

  const next = {
    ...report,
    headers: rewriteHeaders(report.headers),
    rows: rewriteRows(report.rows),
  };
  if (Array.isArray(report.sections)) {
    next.sections = report.sections.map((section) => ({
      ...section,
      headers: rewriteHeaders(section.headers),
      rows: rewriteRows(section.rows),
    }));
  }
  if (Array.isArray(report.columnOptions)) {
    next.columnOptions = rewriteHeaders(report.columnOptions);
  }
  return next;
}

module.exports = {
  listReportDefinitions,
  listPartnerReportDefinitions,
  isPartnerReport,
  getReportDefinition,
  reportBelongsToModule,
  resolveReportModules,
  resolveMoveOutReason,
  describeDueDateCheck,
  resolveDstvIucRosterColumns,
  resolveForecastWindow,
  includeB2bFromParam,
  stripExcludedB2b,
  sumReportMoney,
  invoicePaymentStatus,
  withPaymentColumns,
  buildInvoiceCollectionSummary,
  classifyCollectionWindow,
  formatReportKes,
  publicDstvIucRosterColumns,
  PARTNER_CONTACT_COLUMN_KEYS,
  isPartnerContactColumnKey,
  stripPartnerContactColumns,
  scrubPartnerColumnsParam,
  DEFAULT_DSTV_PARTNER_BASE_AMOUNT,
  resolveDstvPartnerBaseAmount,
  envDstvPartnerBaseAmount,
  buildingDstvPartnerAmount,
  applyReportColumns,
  runReport,
  formatPackageTispCatalogRow,
  getMonthlyPaymentChurnSummary,
  getInvoicesVsPaymentsSummary,
  BUILDING_PIPELINE_DIRECTORY_HEADERS,
  formatBuildingPipelineDirectoryRow,
};
