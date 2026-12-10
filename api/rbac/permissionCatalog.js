/**
 * Canonical permission catalog for the admin application.
 * New modules should register permissions here — they become available
 * automatically via syncPermissionsToDb() and the admin Permissions UI.
 *
 * Keys use module.action form (e.g. customers.export).
 *
 * Module reports: each nav module gets `{module}.reports_view` and
 * `{module}.reports_export` (pull). Global `reports.view` / `reports.export`
 * remain an umbrella for the central Reports library.
 */

const {
  MODULE_REPORT_KEYS,
  moduleReportsViewKey,
  moduleReportsExportKey,
} = require("./moduleReports");

/** @typedef {{ key: string, label: string, description?: string, dangerous?: boolean }} PermissionDef */
/** @typedef {{ key: string, label: string, description?: string, permissions: PermissionDef[] }} ModuleDef */

/** @type {ModuleDef[]} */
const MODULES = [
  {
    key: "dashboard",
    label: "Dashboard",
    description: "Home dashboards and operational overviews",
    permissions: [
      { key: "dashboard.view", label: "View", description: "Access the home dashboard" },
      { key: "dashboard.finance", label: "Finance home", description: "Finance KPIs and revenue dashboard" },
      { key: "dashboard.support", label: "Support home", description: "Support / customer-ops dashboard" },
      { key: "dashboard.partner", label: "Partner home", description: "Partner-facing dashboard" },
      { key: "dashboard.investor", label: "Investor home", description: "Investor reports-first partner dashboard" },
      { key: "dashboard.executive", label: "Executive home", description: "CEO / executive dashboard" },
      { key: "dashboard.activity", label: "Activity feed", description: "View the activity / event feed" },
    ],
  },
  {
    key: "partner",
    label: "Partner types",
    description: "View-only partner access profiles (Investor, DSTV, Internet)",
    permissions: [
      {
        key: "partner.investor",
        label: "Investor",
        description: "All customers, reports and dashboards, view-only",
      },
      {
        key: "partner.dstv",
        label: "DSTV partner",
        description: "DSTV subscribers only, view-only",
      },
      {
        key: "partner.internet",
        label: "Internet partner",
        description: "All customers, view-only",
      },
    ],
  },
  {
    key: "customers",
    label: "Customers",
    description: "Customer lifecycle and service management",
    permissions: [
      { key: "customers.view", label: "View", description: "List and open customer records" },
      { key: "customers.create", label: "Create", description: "Onboard new customers" },
      { key: "customers.edit", label: "Edit", description: "Update customer details, package, and billing frequency" },
      { key: "customers.delete", label: "Wipe local records", description: "Hard-delete cancelled customers from the admin DB (TISP/Zoho untouched)", dangerous: true },
      { key: "customers.export", label: "Export", description: "Export customer data" },
      { key: "customers.import", label: "Import", description: "Bulk-import customers" },
      { key: "customers.financials", label: "View financials", description: "View invoices, payments, and balances" },
      { key: "customers.pricing", label: "View pricing", description: "See package prices and commercial terms" },
      {
        key: "customers.dstv_serial",
        label: "View DSTV IUC/Serial",
        description:
          "See DSTV decoder IUC/serial numbers on customer records (hidden from other roles)",
      },
      { key: "customers.disconnect", label: "Disconnect", description: "Disconnect customer network service" },
      { key: "customers.pause", label: "Pause / resume", description: "Pause or resume service" },
      { key: "customers.package_edit", label: "Correct package locally", description: "Change package or billing frequency on the customer record without creating a Zoho invoice", dangerous: true },
      { key: "customers.cancel", label: "Cancel & release apartment", description: "Cancel subscription, archive identity, free apartment for reuse" },
      { key: "customers.olt", label: "OLT / ONU", description: "Link OLT equipment and view ONU status" },
    ],
  },
  {
    key: "leads",
    label: "Leads",
    description: "Prospects and lead pipeline",
    permissions: [
      { key: "leads.view", label: "View", description: "View leads and conversations" },
      { key: "leads.create", label: "Create", description: "Create prospects" },
      { key: "leads.edit", label: "Edit", description: "Update leads and add notes" },
      { key: "leads.message", label: "Send messages", description: "Send WhatsApp / email to leads" },
    ],
  },
  {
    key: "communication",
    label: "Communication",
    description: "Customer messaging channels",
    permissions: [
      { key: "communication.view", label: "View", description: "View communication channels and history" },
      { key: "communication.send", label: "Send", description: "Send customer emails / messages" },
      { key: "communication.settings", label: "Channel settings", description: "Configure email / WhatsApp integrations", dangerous: true },
    ],
  },
  {
    key: "transactions",
    label: "Transactions",
    description: "Payment and integration transaction history",
    permissions: [
      { key: "transactions.view", label: "View", description: "View unified and source transactions" },
      { key: "transactions.export", label: "Export", description: "Export transaction data" },
    ],
  },
  {
    key: "billing",
    label: "Billing & Reconciliation",
    description: "Billing reconciliation, allocations, and collections",
    permissions: [
      { key: "billing.view", label: "View", description: "View reconciliation and billing status" },
      { key: "billing.sync", label: "Sync", description: "Run billing reconciliation sync" },
      { key: "billing.allocate", label: "Allocate payments", description: "Allocate unmatched M-Pesa payments" },
      { key: "billing.actions", label: "Billing actions", description: "Execute reconciliation customer actions" },
      { key: "billing.communicate", label: "Send billing messages", description: "Send collection / billing communications" },
      { key: "billing.export", label: "Export", description: "Export reconciliation data" },
      { key: "billing.refund", label: "Refund", description: "Process refunds", dangerous: true },
      { key: "billing.reverse", label: "Reverse", description: "Reverse invoices / postings", dangerous: true },
    ],
  },
  {
    key: "analytics",
    label: "Analytics",
    description: "Business intelligence and forecasting",
    permissions: [
      { key: "analytics.view", label: "View", description: "View BI dashboards and forecasts" },
      { key: "analytics.export", label: "Export", description: "Export analytics sections" },
    ],
  },
  {
    key: "reports",
    label: "Reports",
    description: "Operational and financial reports",
    permissions: [
      { key: "reports.view", label: "View", description: "Browse and preview reports" },
      { key: "reports.export", label: "Export / download", description: "Download report files" },
      { key: "reports.schedule", label: "Schedule", description: "Create and manage report schedules" },
    ],
  },
  {
    key: "packages",
    label: "Packages",
    description: "Product / package catalog",
    permissions: [
      { key: "packages.view", label: "View", description: "View package catalog" },
      { key: "packages.create", label: "Create", description: "Create packages" },
      { key: "packages.edit", label: "Edit", description: "Edit packages" },
      { key: "packages.delete", label: "Delete", description: "Delete packages", dangerous: true },
    ],
  },
  {
    key: "buildings",
    label: "Buildings",
    description: "Building and OLT configuration, and the building sales pipeline",
    permissions: [
      { key: "buildings.view", label: "View", description: "View buildings and OLTs" },
      { key: "buildings.create", label: "Create", description: "Create buildings / OLTs" },
      { key: "buildings.edit", label: "Edit", description: "Edit buildings / OLTs" },
      { key: "buildings.delete", label: "Delete", description: "Delete OLT records", dangerous: true },
      {
        key: "buildings.pipeline_view",
        label: "View pipeline",
        description: "View the building sales pipeline",
      },
      {
        key: "buildings.pipeline_create",
        label: "Add to pipeline",
        description: "Add buildings to the sales pipeline",
      },
      {
        key: "buildings.pipeline_edit",
        label: "Work pipeline",
        description: "Update pipeline buildings, notes, and stage",
      },
    ],
  },
  {
    key: "pops",
    label: "POPs",
    description: "Points of presence",
    permissions: [
      { key: "pops.view", label: "View", description: "View POPs and POP OLTs" },
      { key: "pops.create", label: "Create", description: "Create POPs / OLTs" },
      { key: "pops.edit", label: "Edit", description: "Edit POPs / OLTs" },
      { key: "pops.delete", label: "Delete", description: "Delete POP OLTs", dangerous: true },
      {
        key: "cam_cards.view",
        label: "View CAM cards",
        description: "View POP CAM card serial inventory (partner-safe)",
      },
      {
        key: "cam_cards.manage",
        label: "Manage CAM cards",
        description: "Add, edit, or remove POP CAM cards",
      },
    ],
  },
  {
    key: "apartments",
    label: "Apartments",
    description: "Apartment units and occupancy history",
    permissions: [
      { key: "apartments.view", label: "View", description: "View apartments and history" },
      { key: "apartments.edit", label: "Edit", description: "Manage apartment occupancy data" },
    ],
  },
  {
    key: "installations",
    label: "Installations",
    description: "Field installation jobs for new customers and apartment moves",
    permissions: [
      { key: "installations.view", label: "View", description: "View installation jobs and schedules" },
      { key: "installations.assign", label: "Assign", description: "Assign or reassign technicians" },
      { key: "installations.edit", label: "Update", description: "Update installation status and notes" },
    ],
  },
  {
    key: "action_items",
    label: "Reminders",
    description: "Customer action items, tagged-user notifications, and follow-up checklists",
    permissions: [
      { key: "action_items.view", label: "View", description: "View reminders and action items" },
      { key: "action_items.create", label: "Create", description: "Create reminders and tag users" },
      { key: "action_items.assign", label: "Assign", description: "Tag or retag users on an action item" },
      { key: "action_items.edit", label: "Update", description: "Update status, checklist steps, and notes" },
    ],
  },
  {
    key: "activity_audit",
    label: "Activity",
    description: "Customer and user change audit trail",
    permissions: [
      {
        key: "activity_audit.view",
        label: "View",
        description: "View the activity audit log of customer and user changes",
        dangerous: true,
      },
    ],
  },
  {
    key: "iptv",
    label: "IPTV",
    description: "Startlyx IPTV test console and connection settings",
    permissions: [
      { key: "iptv.view", label: "View", description: "Access the IPTV console, channels, packages, and users" },
      {
        key: "iptv.operate",
        label: "Operate",
        description: "Create test subscribers and disconnect or reconnect Startlyx users",
        dangerous: true,
      },
      {
        key: "iptv.settings",
        label: "Connection settings",
        description: "Configure the Startlyx URL and admin credentials",
        dangerous: true,
      },
    ],
  },
  {
    key: "campaigns",
    label: "Campaigns",
    description: "Acquisition campaigns, first-month discounts, and referrals",
    permissions: [
      { key: "campaigns.view", label: "View", description: "View campaigns and metrics" },
      { key: "campaigns.create", label: "Create", description: "Create campaigns (administrator only)", dangerous: true },
      { key: "campaigns.edit", label: "Edit", description: "Edit campaign dates, discounts, and status (administrator only)", dangerous: true },
    ],
  },
  {
    key: "agencies",
    label: "Agencies",
    description: "Agency partners and agency billing",
    permissions: [
      { key: "agencies.view", label: "View", description: "View agencies and invoices" },
      { key: "agencies.create", label: "Create", description: "Create agencies and invoices" },
      { key: "agencies.edit", label: "Edit", description: "Edit agencies" },
    ],
  },
  {
    key: "settings",
    label: "Settings",
    description: "Application configuration",
    permissions: [
      { key: "settings.view", label: "View", description: "View settings" },
      { key: "settings.edit", label: "Edit", description: "Change system settings", dangerous: true },
      { key: "settings.sync", label: "Synchronization", description: "Access synchronization tools" },
    ],
  },
  {
    key: "system_logs",
    label: "System Logs",
    description: "Integration and API logs",
    permissions: [
      { key: "system_logs.view", label: "View", description: "View system / API logs" },
      { key: "system_logs.retry", label: "Retry", description: "Retry failed log entries" },
    ],
  },
  {
    key: "api_keys",
    label: "API keys",
    description: "Keys that let outside tools and agents call the versioned API",
    permissions: [
      {
        key: "api_keys.view",
        label: "View",
        description: "See API keys, their scopes, and recent use",
      },
      {
        key: "api_keys.manage",
        label: "Manage",
        description: "Create, rotate, and revoke API keys",
        dangerous: true,
      },
    ],
  },
  {
    key: "users",
    label: "User Management",
    description: "Admin users, groups, and permissions",
    permissions: [
      { key: "users.view", label: "View", description: "View users and groups" },
      { key: "users.create", label: "Create users", description: "Create admin users" },
      { key: "users.edit", label: "Edit users", description: "Edit user profile, role, groups, and status" },
      { key: "users.disable", label: "Disable users", description: "Activate or disable accounts" },
      { key: "users.delete", label: "Delete users", description: "Permanently remove users", dangerous: true },
      { key: "users.reset_password", label: "Reset passwords", description: "Reset user passwords" },
      { key: "users.manage_permissions", label: "Manage permissions", description: "Override user and group permissions", dangerous: true },
      { key: "users.manage_groups", label: "Manage groups", description: "Create and configure user groups", dangerous: true },
    ],
  },
];

/** Attach per-module report view/pull grants to every nav module (except the Reports module itself). */
for (const mod of MODULES) {
  if (!MODULE_REPORT_KEYS.includes(mod.key)) continue;
  const viewKey = moduleReportsViewKey(mod.key);
  const exportKey = moduleReportsExportKey(mod.key);
  if (!mod.permissions.some((p) => p.key === viewKey)) {
    mod.permissions.push({
      key: viewKey,
      label: "View reports",
      description: `Browse and preview reports from the ${mod.label} module`,
    });
  }
  if (!mod.permissions.some((p) => p.key === exportKey)) {
    mod.permissions.push({
      key: exportKey,
      label: "Pull reports",
      description: `Download / export reports from the ${mod.label} module`,
    });
  }
}

/** Flat list of all permission keys. */
function allPermissionKeys() {
  return MODULES.flatMap((m) => m.permissions.map((p) => p.key));
}

/** @type {Map<string, PermissionDef & { moduleKey: string, moduleLabel: string }>} */
const PERMISSION_INDEX = new Map();
for (const mod of MODULES) {
  for (const perm of mod.permissions) {
    PERMISSION_INDEX.set(perm.key, {
      ...perm,
      moduleKey: mod.key,
      moduleLabel: mod.label,
    });
  }
}

function getPermission(key) {
  return PERMISSION_INDEX.get(key) || null;
}

/**
 * Keys a module grant must not imply.
 * Campaign create/edit stay administrator-only.
 * Partner and investor homes mark the user as a partner and hide customer
 * emails, so they are only present when granted directly.
 */
const MODULE_GRANT_EXCLUDED = new Set([
  "campaigns.create",
  "campaigns.edit",
  // Each home is a separate landing screen. Implying another home sends
  // people to a dashboard they cannot load.
  "dashboard.finance",
  "dashboard.support",
  "dashboard.partner",
  "dashboard.investor",
  "dashboard.executive",
  "dashboard.activity",
]);

const PARTNER_GROUP_SLUGS = new Set([
  "partner-investor",
  "partner-dstv",
  "customer-relations",
]);

function assignedByGroupOrUser(keys, sources) {
  return keys.some((key) => {
    const src = sources instanceof Map ? sources.get(key) : sources?.[key];
    if (!src) return false;
    const list = src instanceof Set ? src : src;
    for (const source of list) {
      if (source === "user:grant" || String(source).startsWith("group:")) return true;
    }
    return false;
  });
}

function sourceList(sources, key) {
  const src = sources instanceof Map ? sources.get(key) : sources?.[key];
  if (!src) return [];
  return src instanceof Set ? [...src] : [...src];
}

function moduleIsRevoked(keys, sources) {
  return keys.some((key) => sourceList(sources, key).includes("user:deny"));
}

/**
 * Lookup access a module needs so its screens and actions succeed.
 * These are read and messaging keys, not destructive rights in the other module.
 * A revoke on the required module still wins.
 */
const MODULE_REQUIREMENTS = Object.freeze({
  communication: [
    "customers.view",
    "leads.view",
    "leads.message",
    "pops.view",
    "packages.view",
  ],
  customers: [
    "packages.view",
    "buildings.view",
    "apartments.view",
    "pops.view",
    "agencies.view",
    "campaigns.view",
  ],
  installations: [
    "customers.view",
    "buildings.view",
    "apartments.view",
    "packages.view",
  ],
  apartments: ["buildings.view"],
  buildings: ["pops.view", "apartments.view", "packages.view"],
  pops: ["buildings.view"],
  billing: [
    "customers.view",
    "customers.financials",
    "customers.pricing",
    "transactions.view",
    "packages.view",
  ],
  transactions: ["customers.view", "customers.financials"],
  leads: [
    "customers.view",
    "buildings.view",
    "packages.view",
    "communication.view",
    "communication.send",
  ],
  action_items: ["customers.view", "users.view"],
  activity_audit: ["customers.view", "users.view"],
  analytics: ["customers.view", "transactions.view", "billing.view"],
  campaigns: ["customers.view", "packages.view"],
  agencies: ["customers.view", "customers.financials", "packages.view"],
  iptv: ["customers.view", "packages.view"],
  dashboard: ["customers.view"],
});

/**
 * One assigned permission unlocks every other permission in that module.
 * One revoked permission removes the whole module, including keys inherited
 * from a group or from the baseline role.
 * Role defaults alone (dashboard.view on every user) do not expand a module.
 * Mutates `effective` and `sources`.
 * @param {Set<string>} effective
 * @param {Map<string, Set<string>>} sources
 * @param {{ expandGrants?: boolean }} [opts]
 */
function expandGrantedModules(effective, sources, opts = {}) {
  const expandGrants = opts.expandGrants !== false;
  for (const mod of MODULES) {
    const keys = mod.permissions.map((perm) => perm.key);
    if (moduleIsRevoked(keys, sources)) {
      for (const key of keys) {
        effective.delete(key);
        if (!sources.has(key)) sources.set(key, new Set());
        const src = sources.get(key);
        src.add("user:deny");
        src.delete(`module:${mod.key}`);
      }
      continue;
    }
    if (!expandGrants) continue;
    const held = keys.filter((key) => effective.has(key));
    if (!held.length || !assignedByGroupOrUser(held, sources)) continue;
    for (const key of keys) {
      if (MODULE_GRANT_EXCLUDED.has(key)) continue;
      if (!effective.has(key)) effective.add(key);
      if (!sources.has(key)) sources.set(key, new Set());
      const src = sources.get(key);
      if (![...src].some((source) => source === "user:grant" || String(source).startsWith("group:"))) {
        src.add(`module:${mod.key}`);
      }
    }
  }
  if (expandGrants) applyModuleRequirements(effective, sources);
}

function applyModuleRequirements(effective, sources) {
  /** @type {string[]} */
  const grantedModules = [];
  for (const mod of MODULES) {
    const keys = mod.permissions.map((perm) => perm.key);
    if (moduleIsRevoked(keys, sources)) continue;
    const held = keys.filter((key) => effective.has(key));
    if (!held.length || !assignedByGroupOrUser(held, sources)) continue;
    grantedModules.push(mod.key);
  }

  for (const modKey of grantedModules) {
    for (const key of MODULE_REQUIREMENTS[modKey] || []) {
      if (MODULE_GRANT_EXCLUDED.has(key) || !getPermission(key)) continue;
      const owner = getPermission(key);
      const target = MODULES.find((mod) => mod.key === owner.moduleKey);
      if (
        target &&
        moduleIsRevoked(
          target.permissions.map((perm) => perm.key),
          sources
        )
      ) {
        continue;
      }
      if (!effective.has(key)) effective.add(key);
      if (!sources.has(key)) sources.set(key, new Set());
      const src = sources.get(key);
      const assigned = [...src].some(
        (source) => source === "user:grant" || String(source).startsWith("group:")
      );
      if (!assigned) src.add(`requires:${modKey}`);
    }
  }
}

/** Stored group keys expanded to full modules. Partner groups stay as stored. */
function permissionsForGroup(slug, keys) {
  const list = [...(keys || [])];
  if (PARTNER_GROUP_SLUGS.has(slug)) return list.sort();
  const effective = new Set(list);
  const sources = new Map();
  for (const key of effective) sources.set(key, new Set(["group:stored"]));
  expandGrantedModules(effective, sources);
  return [...effective].sort();
}

/**
 * Baseline for the User system role: authenticated, nothing else.
 * Operational access comes only from groups and individual grants.
 * Do not put module access here — groups cannot subtract role defaults.
 *
 * When narrowing GROUP_PRESETS, bump SYSTEM_GROUP_PRESET_REVISION so existing
 * databases replace system-group grants on next boot.
 */
const SYSTEM_GROUP_PRESET_REVISION = 7;

const USER_ROLE_DEFAULTS = Object.freeze(["dashboard.view"]);

/**
 * Infer which report modules a group can host from its existing module view grants.
 * @param {Iterable<string>} permissions
 * @returns {string[]}
 */
function inferReportModulesFromGrants(permissions) {
  const set = permissions instanceof Set ? permissions : new Set(permissions);
  const modules = [];
  for (const key of MODULE_REPORT_KEYS) {
    if (
      set.has(`${key}.view`) ||
      (key === "buildings" && set.has("buildings.pipeline_view")) ||
      (key === "pops" && (set.has("cam_cards.view") || set.has("pops.view"))) ||
      (key === "users" && set.has("users.manage_permissions")) ||
      (key === "system_logs" && set.has("system_logs.view"))
    ) {
      modules.push(key);
    }
  }
  return modules;
}

/**
 * Expand a permission list with matching module report view/pull grants.
 * Global reports.* remains the umbrella; module grants enable in-module tabs
 * for groups that should not get the full central library.
 * @param {string[]} permissions
 * @param {{ forceModules?: string[], forceExportModules?: string[] }} [opts]
 */
function withModuleReportGrants(permissions, opts = {}) {
  const set = new Set(permissions);
  const modules = new Set([
    ...inferReportModulesFromGrants(set),
    ...(opts.forceModules || []),
  ]);
  const exportModules = new Set(opts.forceExportModules || []);
  const hasGlobalView = set.has("reports.view");
  const hasGlobalExport = set.has("reports.export");

  for (const mod of modules) {
    if (hasGlobalView || opts.forceModules?.includes(mod)) {
      set.add(moduleReportsViewKey(mod));
    }
    if (hasGlobalExport || exportModules.has(mod)) {
      set.add(moduleReportsExportKey(mod));
    }
  }

  // Groups without global reports still get forced module report grants.
  for (const mod of opts.forceModules || []) {
    set.add(moduleReportsViewKey(mod));
  }
  for (const mod of exportModules) {
    set.add(moduleReportsExportKey(mod));
  }

  return [...set];
}

/**
 * Preset groups — seeded on migration / sync. Slugs are stable identifiers.
 * @type {{ slug: string, name: string, description: string, permissions: string[] }[]}
 */
const GROUP_PRESETS_RAW = [
  {
    slug: "sales",
    name: "Sales",
    description:
      "Customer and building acquisition. Can view customers, buildings, apartments, and packages, and run the building sales pipeline (no financials, no building create/edit).",
    permissions: [
      "dashboard.view",
      "dashboard.support",
      "customers.view",
      "customers.create",
      "customers.edit",
      "customers.pricing",
      "leads.view",
      "leads.create",
      "leads.edit",
      "leads.message",
      "buildings.pipeline_view",
      "buildings.pipeline_create",
      "buildings.pipeline_edit",
      "communication.view",
      "communication.send",
      "packages.view",
      "buildings.view",
      "apartments.view",
      "reports.view",
      "campaigns.view",
      "installations.view",
      "action_items.view",
      "action_items.create",
      "action_items.assign",
      "action_items.edit",
    ],
  },
  {
    slug: "finance",
    name: "Finance",
    description:
      "Financial operations, billing, and reconciliation. Refunds are not included — grant billing.refund individually.",
    permissions: [
      "dashboard.view",
      "dashboard.finance",
      "dashboard.activity",
      "customers.view",
      "customers.financials",
      "customers.pricing",
      "customers.export",
      "transactions.view",
      "transactions.export",
      "billing.view",
      "billing.sync",
      "billing.allocate",
      "billing.actions",
      "billing.communicate",
      "billing.export",
      "analytics.view",
      "analytics.export",
      "reports.view",
      "reports.export",
      "reports.schedule",
      "agencies.view",
      "campaigns.view",
      "action_items.view",
      "action_items.create",
      "action_items.edit",
    ],
  },
  {
    slug: "support",
    name: "Support",
    description:
      "Customer support and service management. Can view and create customers, and view buildings and apartments. Cancel, disconnect, and agency management are not included.",
    permissions: [
      "dashboard.view",
      "dashboard.support",
      "dashboard.activity",
      "customers.view",
      "customers.create",
      "customers.edit",
      "customers.financials",
      "customers.dstv_serial",
      "customers.pause",
      "customers.olt",
      "leads.view",
      "leads.create",
      "leads.edit",
      "leads.message",
      "buildings.pipeline_view",
      "buildings.pipeline_create",
      "buildings.pipeline_edit",
      "communication.view",
      "communication.send",
      "packages.view",
      "buildings.view",
      "apartments.view",
      "reports.view",
      "installations.view",
      "installations.assign",
      "installations.edit",
      "action_items.view",
      "action_items.create",
      "action_items.assign",
      "action_items.edit",
    ],
  },
  {
    slug: "network-operations",
    name: "Network Operations",
    description: "Equipment, connection status, and fault management",
    permissions: [
      "dashboard.view",
      "dashboard.support",
      "customers.view",
      "customers.edit",
      "customers.dstv_serial",
      "customers.disconnect",
      "customers.pause",
      "customers.olt",
      "buildings.view",
      "buildings.edit",
      "buildings.pipeline_view",
      "pops.view",
      "pops.edit",
      "cam_cards.view",
      "cam_cards.manage",
      "apartments.view",
      "packages.view",
      "installations.view",
      "installations.assign",
      "installations.edit",
      "action_items.view",
      "action_items.create",
      "action_items.assign",
      "action_items.edit",
    ],
  },
  {
    slug: "technician",
    name: "Technician",
    description: "Field installation jobs — auto-assigned when a slot is booked",
    permissions: [
      "dashboard.view",
      "dashboard.support",
      "customers.view",
      "buildings.view",
      "apartments.view",
      "installations.view",
      "installations.edit",
      "action_items.view",
      "action_items.edit",
    ],
  },
  {
    slug: "management",
    name: "Management",
    description: "Executive reports, analytics, and revenue oversight (read)",
    permissions: [
      "dashboard.view",
      "dashboard.executive",
      "dashboard.finance",
      "dashboard.activity",
      "customers.view",
      "customers.financials",
      "customers.pricing",
      "customers.export",
      "transactions.view",
      "transactions.export",
      "billing.view",
      "billing.export",
      "analytics.view",
      "analytics.export",
      "reports.view",
      "reports.export",
      "reports.schedule",
      "agencies.view",
      "campaigns.view",
      "leads.view",
      "buildings.pipeline_view",
      "installations.view",
      "action_items.view",
    ],
  },
  {
    slug: "installations",
    name: "Installations",
    description:
      "Field onboarding jobs and occupancy. Does not grant building or POP create/edit.",
    permissions: [
      "dashboard.view",
      "dashboard.support",
      "customers.view",
      "customers.create",
      "customers.edit",
      "customers.dstv_serial",
      "customers.olt",
      "packages.view",
      "buildings.view",
      "buildings.pipeline_view",
      "apartments.view",
      "apartments.edit",
      "installations.view",
      "installations.assign",
      "installations.edit",
      "action_items.view",
      "action_items.create",
      "action_items.assign",
      "action_items.edit",
    ],
  },
  {
    slug: "customer-relations",
    name: "Partner — Internet",
    description:
      "Internet partner: metrics on customer counts, active/disconnected service, and collections. Customer personal details are hidden.",
    permissions: [
      "dashboard.view",
      "dashboard.partner",
      "partner.internet",
      "customers.view",
      "reports.view",
      "reports.export",
    ],
  },
  {
    slug: "partner-dstv",
    name: "Partner — DSTV",
    description:
      "DSTV partner: DSTV accounts with POP/building filters, DSTV-only reports (IUC roster, census, CAM cards, package mix). No C2B/B2B typing and no internal finance reports.",
    permissions: [
      "dashboard.view",
      "dashboard.partner",
      "partner.dstv",
      "customers.view",
      "customers.dstv_serial",
      "buildings.view",
      "pops.view",
      "packages.view",
      "cam_cards.view",
      "reports.view",
      "reports.export",
    ],
  },
  {
    slug: "partner-investor",
    name: "Partner — Investor",
    description:
      "Investor: view all customers with a reports and dashboards focus. No create or edit. Customer personal details are hidden.",
    permissions: [
      "dashboard.view",
      "dashboard.partner",
      "dashboard.investor",
      "partner.investor",
      "customers.view",
      "reports.view",
      "reports.export",
      "analytics.view",
    ],
  },
  {
    slug: "billing",
    name: "Billing",
    description: "Collections, allocations, and billing communications",
    permissions: [
      "dashboard.view",
      "dashboard.finance",
      "customers.view",
      "customers.financials",
      "customers.pricing",
      "transactions.view",
      "billing.view",
      "billing.allocate",
      "billing.actions",
      "billing.communicate",
      "billing.export",
      "reports.view",
      "reports.export",
      "action_items.view",
      "action_items.create",
      "action_items.edit",
    ],
  },
];

/** @type {{ slug: string, name: string, description: string, permissions: string[] }[]} */
const GROUP_PRESETS = GROUP_PRESETS_RAW.map((group) => {
  if (group.slug === "network-operations") {
    return {
      ...group,
      permissions: withModuleReportGrants(group.permissions, {
        forceModules: [
          "customers",
          "buildings",
          "pops",
          "apartments",
          "installations",
          "packages",
          "action_items",
        ],
        forceExportModules: ["customers", "buildings", "pops", "apartments"],
      }),
    };
  }
  if (group.slug === "technician") {
    return {
      ...group,
      permissions: withModuleReportGrants(group.permissions, {
        forceModules: ["installations", "customers", "buildings", "apartments"],
      }),
    };
  }
  if (group.slug === "installations") {
    return {
      ...group,
      permissions: withModuleReportGrants(group.permissions, {
        forceModules: [
          "installations",
          "customers",
          "buildings",
          "apartments",
          "packages",
          "action_items",
        ],
      }),
    };
  }
  return {
    ...group,
    permissions: withModuleReportGrants(group.permissions),
  };
});

/** Map legacy roles → group slug(s) for migration. */
const LEGACY_ROLE_GROUPS = Object.freeze({
  support: ["support"],
  cfo: ["finance"],
  ceo: ["management"],
  partner: ["customer-relations"],
  viewer: ["support"],
});

module.exports = {
  MODULES,
  USER_ROLE_DEFAULTS,
  SYSTEM_GROUP_PRESET_REVISION,
  GROUP_PRESETS,
  LEGACY_ROLE_GROUPS,
  allPermissionKeys,
  getPermission,
  expandGrantedModules,
  permissionsForGroup,
  MODULE_REQUIREMENTS,
  PARTNER_GROUP_SLUGS,
  MODULE_GRANT_EXCLUDED,
  PERMISSION_INDEX,
  MODULE_REPORT_KEYS,
  withModuleReportGrants,
  inferReportModulesFromGrants,
};
