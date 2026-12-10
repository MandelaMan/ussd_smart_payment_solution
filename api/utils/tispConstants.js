/**
 * Standard TISP billing due date used for create/update defaults across the app.
 * Format: YYYY-MM-DD (2 August 2026).
 * Override with TISP_STANDARD_DUE_DATE in .env when the cycle date changes.
 */
const TISP_STANDARD_DUE_DATE = String(
  process.env.TISP_STANDARD_DUE_DATE || "2026-08-02"
).trim();

/**
 * TISP SetClientDetails BillingCycle values (dropdown on TISP):
 * Monthly | Daily | Weekly | Quarterly | Annually
 */
const TISP_BILLING_CYCLE = "Monthly";

const TISP_BILLING_CYCLE_BY_FREQUENCY = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  quarterly: "Quarterly",
  yearly: "Annually",
  annually: "Annually",
  annual: "Annually",
};

const TISP_BILLING_CYCLE_WIRE_VALUES = [
  "Daily",
  "Weekly",
  "Monthly",
  "Quarterly",
  "Annually",
];

/**
 * Map dashboard payment frequency → TISP BillingCycle wire value.
 * `yearly` becomes `Annually` (TISP label). Unknown / custom → Monthly.
 */
function mapTispBillingCycle(paymentFrequency) {
  const raw = String(paymentFrequency || "").trim();
  if (!raw) return TISP_BILLING_CYCLE;
  const freq = raw.toLowerCase();
  if (TISP_BILLING_CYCLE_BY_FREQUENCY[freq]) {
    return TISP_BILLING_CYCLE_BY_FREQUENCY[freq];
  }
  const wire = TISP_BILLING_CYCLE_WIRE_VALUES.find(
    (value) => value.toLowerCase() === freq
  );
  return wire || TISP_BILLING_CYCLE;
}

/**
 * TISP rejects blank StaticIPAddress ("StaticIPAddress Missing.").
 * When freeing an old account before INSERT, park it here so the real IP can
 * be claimed by the new AccountNumber.
 */
const TISP_RELEASE_PLACEHOLDER_IP = "0.0.0.0";

/**
 * PPOE buildings have no assigned static IP. TISP still requires StaticIPAddress,
 * so every PPOE client uses this shared placeholder. PppoeRemoteAddress stays blank.
 */
const TISP_PPOE_PLACEHOLDER_STATIC_IP = "10.2.2.2";

/** SetPackageDetails PackageIPPool — TISP pool name for PPPOE; empty for IP/STATIC. */
const TISP_PPOE_PACKAGE_IP_POOL = "PPPOE POOL 100MBPS";

function isTispPlaceholderIp(ip) {
  const value = String(ip || "").trim();
  return (
    value === TISP_RELEASE_PLACEHOLDER_IP ||
    value === TISP_PPOE_PLACEHOLDER_STATIC_IP
  );
}

module.exports = {
  TISP_STANDARD_DUE_DATE,
  TISP_BILLING_CYCLE,
  TISP_BILLING_CYCLE_BY_FREQUENCY,
  TISP_BILLING_CYCLE_WIRE_VALUES,
  mapTispBillingCycle,
  TISP_RELEASE_PLACEHOLDER_IP,
  TISP_PPOE_PLACEHOLDER_STATIC_IP,
  TISP_PPOE_PACKAGE_IP_POOL,
  isTispPlaceholderIp,
};
