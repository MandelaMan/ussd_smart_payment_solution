/**
 * Partner subtype access: Investor, DSTV Partner, Internet Partner.
 * All partner types are view-only. DSTV partners are limited to DSTV subscribers.
 */

const { AsyncLocalStorage } = require("node:async_hooks");

function isAdminRole(role) {
  return role === "admin";
}

const PARTNER_TYPES = Object.freeze({
  INVESTOR: "investor",
  DSTV: "dstv",
  INTERNET: "internet",
});

const PARTNER_TYPE_PERMISSIONS = Object.freeze({
  investor: "partner.investor",
  dstv: "partner.dstv",
  internet: "partner.internet",
});

const PARTNER_TYPE_GROUPS = Object.freeze({
  investor: "partner-investor",
  dstv: "partner-dstv",
  internet: "customer-relations",
});

const partnerCustomerScopeAls = new AsyncLocalStorage();

function permissionSetFrom(input) {
  if (input instanceof Set) return input;
  if (Array.isArray(input)) return new Set(input);
  return new Set();
}

function groupSlugSet(groups) {
  return new Set(
    (groups || []).map((g) => (typeof g === "string" ? g : g?.slug)).filter(Boolean)
  );
}

function hasPartnerMarker(perms, slugs) {
  return (
    perms.has("dashboard.partner") ||
    perms.has(PARTNER_TYPE_PERMISSIONS.investor) ||
    perms.has(PARTNER_TYPE_PERMISSIONS.dstv) ||
    perms.has(PARTNER_TYPE_PERMISSIONS.internet) ||
    slugs.has(PARTNER_TYPE_GROUPS.investor) ||
    slugs.has(PARTNER_TYPE_GROUPS.dstv) ||
    slugs.has(PARTNER_TYPE_GROUPS.internet)
  );
}

function typeFromMarkers(perms, slugs) {
  const investor =
    perms.has(PARTNER_TYPE_PERMISSIONS.investor) ||
    slugs.has(PARTNER_TYPE_GROUPS.investor);
  const internet =
    perms.has(PARTNER_TYPE_PERMISSIONS.internet) ||
    slugs.has(PARTNER_TYPE_GROUPS.internet);
  const dstv =
    perms.has(PARTNER_TYPE_PERMISSIONS.dstv) || slugs.has(PARTNER_TYPE_GROUPS.dstv);

  // Prefer explicit type markers: investor > dstv > internet.
  // DSTV must beat customer-relations / partner.internet if both are present.
  if (investor) return PARTNER_TYPES.INVESTOR;
  if (dstv) return PARTNER_TYPES.DSTV;
  if (internet) return PARTNER_TYPES.INTERNET;
  return PARTNER_TYPES.INTERNET;
}

/**
 * @param {{ role?: string, permissions?: string[]|Set<string>, groups?: Array<{slug?: string}|string> }} user
 */
function resolvePartnerAccess(user) {
  if (!user || isAdminRole(user.role)) {
    return {
      isPartner: false,
      type: null,
      customerScope: "all",
    };
  }

  const perms = permissionSetFrom(user.permissions);
  const slugs = groupSlugSet(user.groups);
  if (!hasPartnerMarker(perms, slugs)) {
    return {
      isPartner: false,
      type: null,
      customerScope: "all",
    };
  }

  const type = typeFromMarkers(perms, slugs);
  // Scope follows resolved type only — DSTV stays DSTV-scoped even if a
  // legacy internet group/permission is also attached.
  const customerScope =
    type === PARTNER_TYPES.DSTV ? "dstv" : "all";

  return {
    isPartner: true,
    type,
    customerScope,
  };
}

function resolvePartnerAccessFromReq(req) {
  return resolvePartnerAccess({
    role: req?.user?.role,
    permissions: req?.userPermissionSet || req?.userPermissions || req?.user?.permissions,
    groups: req?.userGroups || req?.user?.groups,
  });
}

function customerHasDstv(customer) {
  if (!customer) return false;
  return Boolean(
    customer.hasDstv ||
      customer.has_dstv ||
      customer.product_has_dstv ||
      customer.productHasDstv
  );
}

function partnerCanViewCustomer(access, customer) {
  if (!access?.isPartner || access.customerScope !== "dstv") return true;
  return customerHasDstv(customer);
}

function runWithPartnerCustomerScope(customerScope, fn) {
  return partnerCustomerScopeAls.run(
    { customerScope: customerScope === "dstv" ? "dstv" : "all" },
    fn
  );
}

function currentPartnerCustomerScope() {
  return partnerCustomerScopeAls.getStore()?.customerScope || "all";
}

/** SQL fragment: restrict to DSTV subscribers. Empty unless DSTV scope is active. */
function dstvCustomerSql(customerRef = "c") {
  if (currentPartnerCustomerScope() !== "dstv") return "";
  return ` AND EXISTS (
    SELECT 1 FROM products __dstv_p
    WHERE __dstv_p.id = ${customerRef}.product_id
      AND __dstv_p.has_dstv = 1
  )`;
}

/** SQL fragment when `products` is already joined. */
function dstvProductSql(productRef = "p") {
  if (currentPartnerCustomerScope() !== "dstv") return "";
  return ` AND ${productRef}.has_dstv = 1`;
}

/** SQL fragment: payments whose account reference is a DSTV customer. */
function dstvPaymentSql(paymentRef = "payment_transactions") {
  if (currentPartnerCustomerScope() !== "dstv") return "";
  return ` AND EXISTS (
    SELECT 1 FROM customers __dstv_c
    JOIN products __dstv_p ON __dstv_p.id = __dstv_c.product_id
    WHERE UPPER(__dstv_c.customer_number) = UPPER(${paymentRef}.account_reference)
      AND __dstv_p.has_dstv = 1
  )`;
}

function kpiFiltersForPartnerScope() {
  if (currentPartnerCustomerScope() !== "dstv") return {};
  return { hasDstv: true };
}

/**
 * Partner-safe customer projection: operational metrics only.
 * Strips personal identity (name, phone, email, notes, credentials).
 */
function toPartnerSafeCustomer(customer, access = null) {
  if (!customer) return customer;
  const scope = access?.customerScope || "all";
  // IUC/serial is partner-DSTV only — never expose to internet/investor partner scopes.
  const includeIuc = scope === "dstv";
  return {
    id: customer.id,
    customerNumber: customer.customerNumber,
    // DSTV partners do not use C2B/B2B — omit commercial typing for that scope.
    customerType: scope === "dstv" ? null : customer.customerType,
    premiseType: customer.premiseType,
    buildingId: customer.buildingId,
    buildingName: customer.buildingName,
    popId: customer.popId ?? null,
    popName: customer.popName ?? null,
    productId: customer.productId,
    productName: customer.productName,
    productMbps: customer.productMbps,
    hasDstv: Boolean(customer.hasDstv),
    status: customer.status,
    subscriptionStatus: customer.subscriptionStatus,
    paymentFrequency: customer.paymentFrequency,
    packagePrice: customer.packagePrice,
    lastPaymentDate: customer.lastPaymentDate ?? null,
    tispDueDate: customer.tispDueDate ?? null,
    apartmentNumber: customer.apartmentNumber ?? null,
    block: customer.block ?? null,
    createdAt: customer.createdAt,
    updatedAt: customer.updatedAt,
    catalogPackageMissing: Boolean(customer.catalogPackageMissing),
    dstvSerialRequired: Boolean(customer.dstvSerialRequired),
    dstvSerialMissing: includeIuc ? Boolean(customer.dstvSerialMissing) : false,
    dstvDecoderSerial: includeIuc ? customer.dstvDecoderSerial || null : null,
    dstvExtraDecoderSerials: includeIuc
      ? customer.dstvExtraDecoderSerials || []
      : [],
    extraDecoderCount: includeIuc ? Number(customer.extraDecoderCount || 0) : 0,
    tvCount: includeIuc ? Number(customer.tvCount || 1) : null,
    // Intentionally omitted: first/middle/last name, phone, email, staff notes,
    // passwords, agency contact, OLT credentials, IP / PPOE identifiers.
    fullName: null,
    firstName: null,
    middleName: null,
    lastName: null,
    phone: null,
    email: null,
    businessName: null,
    partnerSafe: true,
  };
}

function toPartnerSafeCustomerList(result, access) {
  if (!result || !Array.isArray(result.data)) return result;
  return {
    ...result,
    data: result.data.map((row) => toPartnerSafeCustomer(row, access)),
  };
}

module.exports = {
  PARTNER_TYPES,
  PARTNER_TYPE_PERMISSIONS,
  PARTNER_TYPE_GROUPS,
  resolvePartnerAccess,
  resolvePartnerAccessFromReq,
  customerHasDstv,
  partnerCanViewCustomer,
  runWithPartnerCustomerScope,
  currentPartnerCustomerScope,
  dstvCustomerSql,
  dstvProductSql,
  dstvPaymentSql,
  kpiFiltersForPartnerScope,
  toPartnerSafeCustomer,
  toPartnerSafeCustomerList,
};
