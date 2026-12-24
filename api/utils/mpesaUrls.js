/**
 * Safaricom Daraja endpoints.
 * Production hosts come from the live Go-Live URL list (api.safaricom.co.ke).
 * Sandbox remains the default for local and staging.
 */

const SANDBOX_HOST = "https://sandbox.safaricom.co.ke";
const PRODUCTION_HOST = "https://api.safaricom.co.ke";

const SANDBOX_URLS = Object.freeze({
  token: `${SANDBOX_HOST}/oauth/v1/generate?grant_type=client_credentials`,
  reversal: `${SANDBOX_HOST}/mpesa/reversal/v1/request`,
  c2bV2Register: `${SANDBOX_HOST}/mpesa/c2b/v2/registerurl`,
  c2bV1Register: `${SANDBOX_HOST}/mpesa/c2b/v1/registerurl`,
  c2bSimulate: `${SANDBOX_HOST}/mpesa/c2b/v1/simulate`,
  transactionStatus: `${SANDBOX_HOST}/mpesa/transactionstatus/v1/query`,
  accountBalance: `${SANDBOX_HOST}/mpesa/accountbalance/v1/query`,
  b2c: `${SANDBOX_HOST}/mpesa/b2c/v1/paymentrequest`,
  stkPush: `${SANDBOX_HOST}/mpesa/stkpush/v1/processrequest`,
  stkPushQuery: `${SANDBOX_HOST}/mpesa/stkpushquery/v1/query`,
  b2b: `${SANDBOX_HOST}/mpesa/b2b/v1/paymentrequest`,
  qrCode: `${SANDBOX_HOST}/mpesa/qrcode/v1/generate`,
  billManagerOptIn: `${SANDBOX_HOST}/v1/billmanager-invoice/optin`,
  billManagerSingleInvoicing: `${SANDBOX_HOST}/v1/billmanager-invoice/single-invoicing`,
  billManagerBulkInvoicing: `${SANDBOX_HOST}/v1/billmanager-invoice/bulk-invoicing`,
  billManagerReconciliation: `${SANDBOX_HOST}/v1/billmanager-invoice/reconciliation`,
  billManagerCancelSingle: `${SANDBOX_HOST}/v1/billmanager-invoice/cancel-single-invoice`,
  billManagerCancelBulk: `${SANDBOX_HOST}/v1/billmanager-invoice/cancel-bulk-invoice`,
  billManagerChangeOptIn: `${SANDBOX_HOST}/v1/billmanager-invoice/change-optin-details`,
  billManagerChangeInvoice: `${SANDBOX_HOST}/v1/billmanager-invoice/change-invoice`,
  billManagerChangeInvoices: `${SANDBOX_HOST}/v1/billmanager-invoice/change-invoices`,
});

/** Official production URLs issued for this Daraja app. */
const PRODUCTION_URLS = Object.freeze({
  token: `${PRODUCTION_HOST}/oauth/v1/generate?grant_type=client_credentials`,
  reversal: `${PRODUCTION_HOST}/mpesa/reversal/v1/request`,
  c2bV2Register: `${PRODUCTION_HOST}/mpesa/c2b/v2/registerurl`,
  c2bV1Register: `${PRODUCTION_HOST}/mpesa/c2b/v1/registerurl`,
  c2bSimulate: "",
  transactionStatus: `${PRODUCTION_HOST}/mpesa/transactionstatus/v1/query`,
  accountBalance: `${PRODUCTION_HOST}/mpesa/accountbalance/v1/query`,
  b2c: `${PRODUCTION_HOST}/mpesa/b2c/v1/paymentrequest`,
  stkPush: `${PRODUCTION_HOST}/mpesa/stkpush/v1/processrequest`,
  stkPushQuery: `${PRODUCTION_HOST}/mpesa/stkpushquery/v1/query`,
  b2b: `${PRODUCTION_HOST}/mpesa/b2b/v1/paymentrequest`,
  qrCode: `${PRODUCTION_HOST}/mpesa/qrcode/v1/generate`,
  billManagerOptIn: `${PRODUCTION_HOST}/v1/billmanager-invoice/v1/billmanager-invoice/optin`,
  billManagerSingleInvoicing: `${PRODUCTION_HOST}/v1/billmanager-invoice/v1/billmanager-invoice/single-invoicing`,
  billManagerBulkInvoicing: `${PRODUCTION_HOST}/v1/billmanager-invoice/v1/billmanager-invoice/bulk-invoicing`,
  billManagerReconciliation: `${PRODUCTION_HOST}/v1/billmanager-invoice/v1/billmanager-invoice/reconciliation`,
  billManagerCancelSingle: `${PRODUCTION_HOST}/v1/billmanager-invoice/v1/billmanager-invoice/cancel-single-invoice`,
  billManagerCancelBulk: `${PRODUCTION_HOST}/v1/billmanager-invoice/v1/billmanager-invoice/cancel-bulk-invoice`,
  billManagerChangeOptIn: `${PRODUCTION_HOST}/v1/billmanager-invoice/v1/billmanager-invoice/change-optin-details`,
  billManagerChangeInvoice: `${PRODUCTION_HOST}/v1/billmanager-invoice/v1/billmanager-invoice/change-invoice`,
  billManagerChangeInvoices: `${PRODUCTION_HOST}/v1/billmanager-invoice/v1/billmanager-invoice/change-invoices`,
});

const ENV_KEYS = Object.freeze({
  token: "TOKEN_URL",
  reversal: "MPESA_REVERSAL_URL",
  c2bV2Register: "MPESA_C2B_V2_REGISTER_URL",
  c2bV1Register: "MPESA_C2B_V1_REGISTER_URL",
  c2bRegister: "MPESA_C2B_REGISTER_URL",
  c2bSimulate: "MPESA_C2B_SIMULATE_URL",
  transactionStatus: "MPESA_TRANSACTION_STATUS_URL",
  accountBalance: "MPESA_ACCOUNT_BALANCE_URL",
  b2c: "MPESA_B2C_ENDPOINT",
  stkPush: "STK_PUSH_ENDPOINT",
  stkPushQuery: "MPESA_STK_QUERY_URL",
  b2b: "MPESA_B2B_ENDPOINT",
  qrCode: "MPESA_QR_CODE_URL",
  billManagerOptIn: "MPESA_BILL_MANAGER_OPTIN_URL",
  billManagerSingleInvoicing: "MPESA_BILL_MANAGER_SINGLE_INVOICING_URL",
  billManagerBulkInvoicing: "MPESA_BILL_MANAGER_BULK_INVOICING_URL",
  billManagerReconciliation: "MPESA_BILL_MANAGER_RECONCILIATION_URL",
  billManagerCancelSingle: "MPESA_BILL_MANAGER_CANCEL_SINGLE_URL",
  billManagerCancelBulk: "MPESA_BILL_MANAGER_CANCEL_BULK_URL",
  billManagerChangeOptIn: "MPESA_BILL_MANAGER_CHANGE_OPTIN_URL",
  billManagerChangeInvoice: "MPESA_BILL_MANAGER_CHANGE_INVOICE_URL",
  billManagerChangeInvoices: "MPESA_BILL_MANAGER_CHANGE_INVOICES_URL",
});

function envText(name) {
  return String(process.env[name] || "").trim();
}

function isProductionDarajaUrl(url) {
  return /https:\/\/api\.safaricom\.co\.ke\b/i.test(String(url || ""));
}

function isSandboxDarajaUrl(url) {
  return /https:\/\/sandbox\.safaricom\.co\.ke\b/i.test(String(url || ""));
}

function normalizeTokenUrl(url) {
  const raw = String(url || "").trim();
  if (!raw) return raw;
  if (/[?&]grant_type=/i.test(raw)) return raw;
  return raw.includes("?")
    ? `${raw}&grant_type=client_credentials`
    : `${raw}?grant_type=client_credentials`;
}

function resolveMpesaEnvironment() {
  const explicit = envText("MPESA_ENV").toLowerCase();
  if (explicit === "production" || explicit === "live") return "production";
  if (explicit === "sandbox") return "sandbox";

  const token = envText("TOKEN_URL");
  if (isProductionDarajaUrl(token)) return "production";
  if (isSandboxDarajaUrl(token)) return "sandbox";

  const stk = envText("STK_PUSH_ENDPOINT");
  if (isProductionDarajaUrl(stk)) return "production";
  return "sandbox";
}

function catalogFor(environment) {
  return environment === "production" ? PRODUCTION_URLS : SANDBOX_URLS;
}

function pickUrl(envName, fallback) {
  return envText(envName) || fallback;
}

function resolveC2BRegisterUrl(environment, catalog) {
  const explicit = envText(ENV_KEYS.c2bRegister);
  if (explicit) return explicit;
  if (environment === "production") {
    return pickUrl(ENV_KEYS.c2bV2Register, catalog.c2bV2Register);
  }
  return pickUrl(ENV_KEYS.c2bV1Register, catalog.c2bV1Register);
}

function getMpesaUrls() {
  const environment = resolveMpesaEnvironment();
  const catalog = catalogFor(environment);
  const urls = {
    environment,
    token: normalizeTokenUrl(pickUrl(ENV_KEYS.token, catalog.token)),
    reversal: pickUrl(ENV_KEYS.reversal, catalog.reversal),
    c2bV2Register: pickUrl(ENV_KEYS.c2bV2Register, catalog.c2bV2Register),
    c2bV1Register: pickUrl(ENV_KEYS.c2bV1Register, catalog.c2bV1Register),
    c2bRegister: resolveC2BRegisterUrl(environment, catalog),
    c2bSimulate: pickUrl(ENV_KEYS.c2bSimulate, catalog.c2bSimulate),
    transactionStatus: pickUrl(ENV_KEYS.transactionStatus, catalog.transactionStatus),
    accountBalance: pickUrl(ENV_KEYS.accountBalance, catalog.accountBalance),
    b2c: pickUrl(ENV_KEYS.b2c, catalog.b2c),
    stkPush: pickUrl(ENV_KEYS.stkPush, catalog.stkPush),
    stkPushQuery: pickUrl(ENV_KEYS.stkPushQuery, catalog.stkPushQuery),
    b2b: pickUrl(ENV_KEYS.b2b, catalog.b2b),
    qrCode: pickUrl(ENV_KEYS.qrCode, catalog.qrCode),
    billManagerOptIn: pickUrl(ENV_KEYS.billManagerOptIn, catalog.billManagerOptIn),
    billManagerSingleInvoicing: pickUrl(
      ENV_KEYS.billManagerSingleInvoicing,
      catalog.billManagerSingleInvoicing
    ),
    billManagerBulkInvoicing: pickUrl(
      ENV_KEYS.billManagerBulkInvoicing,
      catalog.billManagerBulkInvoicing
    ),
    billManagerReconciliation: pickUrl(
      ENV_KEYS.billManagerReconciliation,
      catalog.billManagerReconciliation
    ),
    billManagerCancelSingle: pickUrl(
      ENV_KEYS.billManagerCancelSingle,
      catalog.billManagerCancelSingle
    ),
    billManagerCancelBulk: pickUrl(
      ENV_KEYS.billManagerCancelBulk,
      catalog.billManagerCancelBulk
    ),
    billManagerChangeOptIn: pickUrl(
      ENV_KEYS.billManagerChangeOptIn,
      catalog.billManagerChangeOptIn
    ),
    billManagerChangeInvoice: pickUrl(
      ENV_KEYS.billManagerChangeInvoice,
      catalog.billManagerChangeInvoice
    ),
    billManagerChangeInvoices: pickUrl(
      ENV_KEYS.billManagerChangeInvoices,
      catalog.billManagerChangeInvoices
    ),
  };
  return urls;
}

function listConfiguredDarajaUrls(urls = getMpesaUrls()) {
  return Object.entries(urls)
    .filter(([key, value]) => key !== "environment" && String(value || "").trim())
    .map(([key, value]) => ({ key, url: value }));
}

function findMpesaUrlMismatches(urls = getMpesaUrls()) {
  const mismatches = [];
  const live = urls.environment === "production";
  for (const { key, url } of listConfiguredDarajaUrls(urls)) {
    if (live && isSandboxDarajaUrl(url)) {
      mismatches.push(`${key} still points at sandbox: ${url}`);
    }
    if (!live && isProductionDarajaUrl(url)) {
      mismatches.push(`${key} points at production while Daraja is in sandbox: ${url}`);
    }
    if (live && key === "c2bSimulate") {
      mismatches.push("c2bSimulate is sandbox-only and must not be used in production");
    }
  }
  if (live && !urls.token.includes("grant_type=client_credentials")) {
    mismatches.push("TOKEN_URL is missing grant_type=client_credentials");
  }
  return mismatches;
}

function validateMpesaUrls() {
  const urls = getMpesaUrls();
  const mismatches = findMpesaUrlMismatches(urls);
  if (!mismatches.length) return urls;

  const message = `[mpesa] Daraja URL configuration errors:\n  - ${mismatches.join("\n  - ")}`;
  if (urls.environment === "production") {
    const err = new Error(message);
    err.code = "MPESA_URL_MISMATCH";
    throw err;
  }
  console.warn(message);
  return urls;
}

module.exports = {
  SANDBOX_HOST,
  PRODUCTION_HOST,
  SANDBOX_URLS,
  PRODUCTION_URLS,
  ENV_KEYS,
  isProductionDarajaUrl,
  isSandboxDarajaUrl,
  normalizeTokenUrl,
  resolveMpesaEnvironment,
  getMpesaUrls,
  listConfiguredDarajaUrls,
  findMpesaUrlMismatches,
  validateMpesaUrls,
};
