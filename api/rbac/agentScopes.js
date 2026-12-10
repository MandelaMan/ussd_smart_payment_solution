/**
 * Scopes an API key is allowed to carry.
 * Anything not listed here cannot be granted, including refunds, user admin,
 * settings, service disconnect, and key management itself.
 *
 * A key's effective access is this list ∩ the owner's permissions ∩ the
 * creator's permissions (administrators may grant any allowlisted scope the
 * owner already has).
 */

/** @typedef {{ key: string, label: string, description: string, group: string }} AgentScopeDef */

/** @type {AgentScopeDef[]} */
const AGENT_SCOPES = [
  {
    key: "customers.view",
    label: "View customers",
    group: "Customers",
    description:
      "List and read customer name, contact, premise, and package. Omits network passwords, IP addresses, and equipment credentials.",
  },
  {
    key: "customers.pricing",
    label: "View customer prices",
    group: "Customers",
    description: "Include the package price on customer records.",
  },
  {
    key: "customers.financials",
    label: "View last payment",
    group: "Customers",
    description: "Include the last payment date on customer records.",
  },
  {
    key: "customers.dstv_serial",
    label: "View DSTV IUC/serial",
    group: "Customers",
    description: "Include the DSTV decoder IUC/serial on customer records.",
  },
  {
    key: "transactions.view",
    label: "View payments",
    group: "Payments",
    description:
      "List M-Pesa payments (amount, receipt, phone, status). Raw callback payloads are not included.",
  },
  {
    key: "packages.view",
    label: "View packages",
    group: "Catalog",
    description: "List active packages and their prices.",
  },
  {
    key: "buildings.view",
    label: "View buildings",
    group: "Catalog",
    description: "List building names and addresses. Paybill codes and OLT credentials are not included.",
  },
  {
    key: "leads.view",
    label: "View leads",
    group: "Leads",
    description: "List leads. Internal conversation metadata is not included.",
  },
  {
    key: "leads.create",
    label: "Create leads",
    group: "Leads",
    description: "Create a lead, or update the open lead for the same phone number.",
  },
];

const AGENT_SCOPE_INDEX = new Map(AGENT_SCOPES.map((scope) => [scope.key, scope]));

/**
 * Routes published on /api/v1. scope null means any authenticated key.
 * @type {{ method: string, path: string, scope: string|null, description: string }[]}
 */
const AGENT_ENDPOINTS = [
  {
    method: "GET",
    path: "/api/v1",
    scope: null,
    description: "List the endpoints this key is allowed to call",
  },
  {
    method: "GET",
    path: "/api/v1/me",
    scope: null,
    description: "Identify this key, its owner, and its scopes",
  },
  {
    method: "GET",
    path: "/api/v1/customers",
    scope: "customers.view",
    description: "List customers",
  },
  {
    method: "GET",
    path: "/api/v1/customers/:id",
    scope: "customers.view",
    description: "Read one customer",
  },
  {
    method: "GET",
    path: "/api/v1/transactions",
    scope: "transactions.view",
    description: "List M-Pesa payments",
  },
  {
    method: "GET",
    path: "/api/v1/packages",
    scope: "packages.view",
    description: "List active packages",
  },
  {
    method: "GET",
    path: "/api/v1/buildings",
    scope: "buildings.view",
    description: "List buildings",
  },
  {
    method: "GET",
    path: "/api/v1/leads",
    scope: "leads.view",
    description: "List leads",
  },
  {
    method: "POST",
    path: "/api/v1/leads",
    scope: "leads.create",
    description: "Create or update a lead by phone",
  },
];

function isAgentScope(key) {
  return AGENT_SCOPE_INDEX.has(key);
}

/**
 * @param {{ requested: unknown, ownerPermissions: Set<string>, creatorPermissions?: Set<string>, creatorIsAdmin?: boolean }} input
 */
function resolveGrantableScopes({
  requested,
  ownerPermissions,
  creatorPermissions,
  creatorIsAdmin = false,
}) {
  const list = Array.isArray(requested) ? requested : [];
  /** @type {string[]} */
  const accepted = [];
  /** @type {string[]} */
  const unknown = [];
  /** @type {string[]} */
  const denied = [];
  const seen = new Set();

  for (const raw of list) {
    const key = String(raw || "").trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (!isAgentScope(key)) {
      unknown.push(key);
      continue;
    }
    const ownerHas = ownerPermissions instanceof Set && ownerPermissions.has(key);
    const creatorHas =
      creatorIsAdmin ||
      (creatorPermissions instanceof Set && creatorPermissions.has(key));
    if (!ownerHas || !creatorHas) {
      denied.push(key);
      continue;
    }
    accepted.push(key);
  }

  return { accepted, unknown, denied };
}

function endpointsForScopes(scopes) {
  const held = scopes instanceof Set ? scopes : new Set(scopes || []);
  return AGENT_ENDPOINTS.filter((endpoint) => !endpoint.scope || held.has(endpoint.scope));
}

module.exports = {
  AGENT_SCOPES,
  AGENT_ENDPOINTS,
  isAgentScope,
  resolveGrantableScopes,
  endpointsForScopes,
};
