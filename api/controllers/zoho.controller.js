const axios = require("axios");
const https = require("https");
const moment = require("moment");
const LRU = require("lru-cache");
const { logApiCall } = require("../utils/apiCallLogger");
const {
  mpesaDepositLookupOptions,
} = require("../utils/zohoDepositAccount");
const {
  resolveDepositAccountId,
  ensureDepositAccount,
  repairPaystackMpesaDeposits,
} = require("../utils/mpesaZohoDepositFlow");
const {
  isZohoEmail,
  pickPrimaryZohoContactPerson,
  invoiceEmailContactPersonIds,
  buildInvoiceEmailContactPersonsPayload,
  invoiceAlreadyHasEmailContactPersons,
  isOpenReminderInvoice,
} = require("../utils/zohoContactPersons");
const {
  withRequiredPaymentGateways,
  looksLikePaymentGatewayError,
  withoutPaymentOptions,
  invoiceHasPaystackPaymentOption,
} = require("../utils/zohoPaymentOptions");
const {
  pickZohoTransactionSeries,
  invoiceSeriesPayload,
} = require("../utils/zohoTransactionSeries");
const {
  isZohoRecurringAlreadyGone,
  zohoRecurringDeleteNeedsStop,
} = require("../utils/zohoRecurrence");
require("dotenv").config();

/** ========= Config ========= **/
const ZOHO_AUTH_URL =
  process.env.ZOHO_AUTH_URL || "https://accounts.zoho.com/oauth/v2/token";
const ZOHO_BASE_URL = process.env.ZOHO_BASE_URL; // e.g. https://books.zoho.com/api/v3
const ZOHO_ORG_ID = process.env.ZOHO_ORG_ID;
const ZOHO_REFRESH_TOKEN = process.env.ZOHO_REFRESH_TOKEN;
const ZOHO_CLIENT_ID = process.env.ZOHO_CLIENT_ID;
const ZOHO_CLIENT_SECRET = process.env.ZOHO_CLIENT_SECRET;
const ZOHO_PAYMENT_MODE = process.env.ZOHO_PAYMENT_MODE || "Mobile Money";

if (!ZOHO_BASE_URL || !ZOHO_ORG_ID) {
  console.warn("[zoho] Missing ZOHO_BASE_URL or ZOHO_ORG_ID");
}

/** ========= Token cache (avoid refresh per call) ========= **/
let cachedToken = null;
let tokenExpiresAt = 0;
let refreshingPromise = null;

// Refresh token once; callers await the same promise
async function refreshAccessToken() {
  const params = {
    refresh_token: ZOHO_REFRESH_TOKEN,
    client_id: ZOHO_CLIENT_ID,
    client_secret: ZOHO_CLIENT_SECRET,
    grant_type: "refresh_token",
  };

  const { data } = await axios.post(ZOHO_AUTH_URL, null, {
    params,
    timeout: 8000,
  });
  // Zoho typically returns expires_in ~ 3600
  const ttlSec = Number(data.expires_in || 3600);
  cachedToken = data.access_token;
  // Renew a little earlier to avoid race; 55 minutes default
  tokenExpiresAt = Date.now() + Math.max(30_000, (ttlSec - 300) * 1000);
  return cachedToken;
}

async function getAccessToken() {
  const now = Date.now();
  if (cachedToken && now < tokenExpiresAt) return cachedToken;
  if (!refreshingPromise) {
    refreshingPromise = refreshAccessToken().finally(() => {
      refreshingPromise = null;
    });
  }
  return refreshingPromise;
}

/** ========= Axios client with keep-alive + retries ========= **/
const agent = new https.Agent({ keepAlive: true, maxSockets: 50 });
const zoho = axios.create({
  baseURL: ZOHO_BASE_URL,
  timeout: 10_000,
  httpsAgent: agent,
  headers: { Accept: "application/json" },
});

function deriveZohoOperation(url = "", method = "GET") {
  const path = String(url).replace(/^\//, "");
  const verb = String(method || "GET").toLowerCase();
  const parts = path.split("/").filter(Boolean);
  const resource = parts[0] || "api";
  if (parts.length <= 1) return `${verb}_${resource}`;
  return `${verb}_${parts.join("_")}`.slice(0, 100);
}

function buildZohoEndpoint(url = "") {
  const path = String(url).startsWith("/") ? url : `/${url}`;
  return `${ZOHO_BASE_URL || ""}${path}`;
}

function clipPayload(value, maxLen = 12000) {
  if (value == null) return null;
  try {
    const json = JSON.stringify(value);
    if (json.length <= maxLen) return value;
    return { _truncated: true, preview: json.slice(0, maxLen) };
  } catch {
    return { _error: "unserializable" };
  }
}

function extractZohoLogContext(config = {}) {
  const meta = config.__logMeta || {};
  const data = config.data;
  const parsedData =
    typeof data === "string"
      ? (() => {
          try {
            return JSON.parse(data);
          } catch {
            return {};
          }
        })()
      : data && typeof data === "object"
        ? data
        : {};

  const referenceId =
    meta.referenceId ||
    parsedData.reference_number ||
    parsedData.invoice_id ||
    parsedData.payment_id ||
    parsedData.customer_id ||
    parsedData.contact_id ||
    config.params?.invoice_id ||
    config.params?.customer_id ||
    null;

  return {
    customerNumber: meta.customerNumber || parsedData.customer_number || null,
    customerId: meta.customerId || null,
    referenceId: referenceId != null ? String(referenceId) : null,
  };
}

async function persistZohoApiLog(config, { response, error } = {}) {
  if (!config || config.__skipApiLog) return;
  const httpStatus = response?.status ?? error?.response?.status ?? null;
  const success = response != null && httpStatus >= 200 && httpStatus < 300;
  const ctx = extractZohoLogContext(config);

  await logApiCall({
    service: "zoho",
    operation: deriveZohoOperation(config.url, config.method),
    method: String(config.method || "GET").toUpperCase(),
    endpoint: buildZohoEndpoint(config.url),
    status: success ? "success" : "failure",
    httpStatus,
    requestPayload: clipPayload({
      params: config.params,
      data: config.data,
    }),
    responsePayload: clipPayload(
      success ? response?.data : (error?.response?.data ?? null),
    ),
    errorMessage: success
      ? null
      : error?.response?.data?.message ||
        error?.message ||
        (httpStatus ? `HTTP ${httpStatus}` : "Request failed"),
    customerId: ctx.customerId,
    customerNumber: ctx.customerNumber,
    referenceId: ctx.referenceId,
    retryable:
      !success &&
      (httpStatus == null || httpStatus >= 500 || httpStatus === 429),
    parentLogId: config.__parentLogId ?? null,
  });
}

// Attach token per request; enforce daily API budget (Zoho Books: 10k/day)
zoho.interceptors.request.use(async (config) => {
  const { getZohoCallPriority } = require("../lib/zohoCallContext");
  const { assertCanMakeZohoCall } = require("../lib/zohoApiBudget");
  const priority = config.__zohoPriority || getZohoCallPriority();
  await assertCanMakeZohoCall(priority, 1);
  const token = await getAccessToken();
  config.headers.Authorization = `Zoho-oauthtoken ${token}`;
  config.params = { ...(config.params || {}), organization_id: ZOHO_ORG_ID };
  return config;
});

// Simple retry with exponential backoff + jitter; honors Retry-After
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
zoho.interceptors.response.use(
  async (res) => {
    const { recordZohoApiCall } = require("../lib/zohoApiBudget");
    const { recordZohoApiUsage } = require("../lib/zohoApiUsage");
    const { getZohoCallPriority } = require("../lib/zohoCallContext");
    recordZohoApiCall(1).catch(() => {});
    const priority = getZohoCallPriority();
    recordZohoApiUsage({
      module: priority === "interactive" ? "interactive" : "scheduled",
      source: priority,
      count: 1,
    }).catch(() => {});
    persistZohoApiLog(res.config, { response: res }).catch(() => {});
    return res;
  },
  async (error) => {
    const cfg = error.config || {};
    cfg.__retryCount = cfg.__retryCount || 0;

    const status = error.response?.status;
    const retryable =
      !cfg.__noRetry &&
      (status === 429 ||
        (status >= 500 && status < 600) ||
        error.code === "ECONNRESET" ||
        error.code === "ETIMEDOUT");

    if (retryable && cfg.__retryCount < 3) {
      cfg.__retryCount += 1;

      let backoff = Math.min(1000 * 2 ** (cfg.__retryCount - 1), 6000);
      const retryAfter = error.response?.headers?.["retry-after"];
      if (retryAfter) {
        const raMs = Number(retryAfter) * 1000;
        if (!Number.isNaN(raMs)) backoff = Math.max(backoff, raMs);
      }
      // jitter
      backoff += Math.floor(Math.random() * 250);
      await sleep(backoff);
      return zoho(cfg);
    }

    // If token might be expired and we haven't retried via interceptor, try a one-shot refresh
    if (status === 401 && !cfg.__refreshed) {
      cfg.__refreshed = true;
      cachedToken = null;
      await getAccessToken(); // refresh
      return zoho(cfg);
    }

    persistZohoApiLog(cfg, { error }).catch(() => {});
    return Promise.reject(error);
  },
);

const {
  looksLikeCustomerNumber,
  looksLikePhoneKey,
  phonesMatch,
  normalizePhoneDigits,
  normalizeCustomerRef,
  zohoContactMatchesDashboardCustomer,
  zohoContactMatchesCustomerIdentity,
  preferLiveZohoContacts,
  filterZohoInvoicesForContact,
  filterZohoPaymentsForContact,
  isZohoDuplicateContactError,
  isZohoContactInaccessibleError,
  zohoErrorText,
} = require("../utils/zohoCustomerScope");
const withTimeout = (promise, ms, label = "op") =>
  Promise.race([
    promise,
    new Promise((_, rej) =>
      setTimeout(() => rej(new Error(`${label} timed out after ${ms}ms`)), ms),
    ),
  ]);

async function callZoho(
  endpoint,
  method = "GET",
  data = null,
  extraParams = {},
) {
  const cfg = { url: `/${endpoint}`, method, params: extraParams };
  if (data) cfg.data = data;
  const { data: body } = await zoho(cfg);
  return body;
}

/** POST/PUT with Paystack checked; drop the field if Zoho rejects the gateway name. */
async function callZohoWithPaymentOptions(
  endpoint,
  method,
  payload,
  extraParams,
  operation,
  timeoutMs = 12_000,
) {
  const body = withRequiredPaymentGateways(payload || {});
  try {
    return await withTimeout(
      callZoho(endpoint, method, body, extraParams),
      timeoutMs,
      operation,
    );
  } catch (error) {
    if (!looksLikePaymentGatewayError(error) || !body.payment_options) {
      throw error;
    }
    console.warn(
      `${operation}: Paystack payment option rejected, retrying without:`,
      error.response?.data || error.message,
    );
    return await withTimeout(
      callZoho(
        endpoint,
        method,
        withoutPaymentOptions(body),
        extraParams,
      ),
      timeoutMs,
      operation,
    );
  }
}

// Normalize + scoring for best local match
const norm = (s = "") => s.trim().toLowerCase();
const scoreMatch = (q, c) => {
  const qn = norm(q);
  const fields = [
    c.company_name,
    c.contact_name,
    c.customer_name,
    c.vendor_name,
    c.email,
  ]
    .filter(Boolean)
    .map(norm);
  if (fields.includes(qn)) return 100;
  if (fields.some((f) => f.startsWith(qn))) return 70;
  if (fields.some((f) => f.includes(qn))) return 50;
  return 0;
};

// Keep responses lean (customize as needed)
const pickLean = (c) => {
  if (!c) return c;
  const {
    contact_id,
    contact_name,
    customer_name,
    company_name,
    email,
    mobile,
    phone,
    status,
    currency_code,
    outstanding_receivable_amount,
  } = c;
  return {
    contact_id,
    contact_name,
    customer_name,
    company_name,
    email,
    mobile,
    phone,
    status,
    currency_code,
    outstanding_receivable_amount,
  };
};

/** ========= Small LRU cache for hot lookups ========= **/
const CONTACT_CACHE_TTL_MS = Number(process.env.ZOHO_CONTACT_CACHE_TTL_MS || 30 * 60 * 1000);
const cache = new LRU({ max: 500, ttl: CONTACT_CACHE_TTL_MS });

/** Drop cached company/name lookups after rename / retire so the live number is free. */
function invalidateZohoContactLookupCache(companyName) {
  const raw = String(companyName || "").trim();
  if (!raw) return;
  cache.delete(`cust:company:${norm(raw)}`);
  cache.delete(`cust:${norm(raw)}`);
  cache.delete(norm(raw));
}

function invalidateZohoContactIdCache(contactId) {
  const raw = String(contactId || "").trim();
  if (!raw) return;
  cache.delete(`cust:${norm(raw)}`);
  cache.delete(`cust:company:${norm(raw)}`);
  cache.delete(norm(raw));
}

function zohoContactIdExcluded(contactId, excludeContactIds) {
  if (contactId == null || excludeContactIds == null) return false;
  const id = String(contactId);
  if (!id) return false;
  if (excludeContactIds instanceof Set) return excludeContactIds.has(id);
  if (Array.isArray(excludeContactIds)) {
    return excludeContactIds.some((item) => String(item) === id);
  }
  return false;
}

const ZOHO_INVOICE_LOCATION_NAME = String(
  process.env.ZOHO_INVOICE_LOCATION_NAME || "Internet/DSTV"
).trim();
const SERIES_CACHE_KEY = "zoho:invoice-transaction-series";

/**
 * Internet/DSTV location + its associated transaction series
 * (Enaki / Skynest / Colosseum / GM Azalea).
 */
async function loadZohoInvoiceTransactionSeries() {
  const cached = cache.get(SERIES_CACHE_KEY);
  if (cached?.locationId && Array.isArray(cached.series)) return cached;

  const listed = await callZoho("locations", "GET");
  const locations = listed.locations || [];
  const wanted = ZOHO_INVOICE_LOCATION_NAME.toLowerCase();
  const location =
    locations.find(
      (row) => String(row.location_name || "").trim().toLowerCase() === wanted
    ) ||
    locations.find((row) => row.is_primary_location) ||
    locations[0];
  if (!location?.location_id) {
    return { locationId: null, series: [] };
  }

  const detail = await callZoho(`locations/${location.location_id}`, "GET");
  const loc = detail.location || detail;
  const series = Array.isArray(loc.associated_series)
    ? loc.associated_series
    : [];
  const value = {
    locationId: String(location.location_id),
    series,
  };
  cache.set(SERIES_CACHE_KEY, value);
  return value;
}

async function resolveZohoInvoiceTransactionSeries(customer) {
  if (!customer) return null;
  try {
    const { locationId, series } = await loadZohoInvoiceTransactionSeries();
    const picked = pickZohoTransactionSeries(series, customer);
    return invoiceSeriesPayload(locationId, picked);
  } catch (e) {
    console.warn(
      "Zoho transaction series lookup skipped:",
      e.response?.data || e.message || e,
    );
    return null;
  }
}

async function mergeRecurringTransactionSeries(payload, customer) {
  if (!payload || payload.autonumbergenerationgroup_id) return payload;
  const fields = await resolveZohoInvoiceTransactionSeries(customer);
  if (fields) Object.assign(payload, fields);
  return payload;
}

/** ========= Core JS functions (no req/res, return raw data) ========= **/

// Get invoices (array)
const getInvoices_JS = async (params = {}) => {
  const throwOnError = params.throwOnError === true;
  try {
    const page = Number(params.page || 1);
    const per_page = Math.min(Number(params.per_page || 50), 200);
    const customer_id = params.customer_id;
    const zohoParams = { ...params, page, per_page };
    delete zohoParams.throwOnError;

    const data = await withTimeout(
      callZoho("invoices", "GET", null, zohoParams),
      10_000,
      "get-invoices",
    );

    const invoices = data.invoices || [];
    if (!customer_id) return invoices;
    return filterZohoInvoicesForContact(invoices, customer_id);
  } catch (error) {
    if (throwOnError) throw error;
    console.error(
      "getInvoices_JS error:",
      error.response?.data || error.message,
    );
    return [];
  }
};

const getInvoice_JS = async (invoiceId) => {
  if (!invoiceId) return null;
  try {
    const data = await withTimeout(
      callZoho(`invoices/${invoiceId}`, "GET"),
      10_000,
      "get-invoice",
    );
    return data.invoice || data || null;
  } catch (error) {
    console.error(
      "getInvoice_JS error:",
      error.response?.data || error.message,
    );
    return null;
  }
};

/**
 * Open invoices for this contact, newest first.
 * Status.Unpaid alone misses drafts and, on some orgs, partial and overdue
 * rows. A failed lookup is thrown so the caller does not invent a new invoice.
 */
const OPEN_INVOICE_FILTERS = [
  "Status.Unpaid",
  "Status.PartiallyPaid",
  "Status.OverDue",
  "Status.Draft",
];

async function listOpenInvoicesForCustomer_JS(customer_id) {
  if (!customer_id) return [];
  const byId = new Map();
  let succeeded = 0;
  let lastError = null;

  for (const filter_by of OPEN_INVOICE_FILTERS) {
    for (let page = 1; page <= 3; page += 1) {
      let rows;
      try {
        rows = await getInvoices_JS({
          customer_id,
          per_page: 200,
          page,
          filter_by,
          sort_column: "date",
          sort_order: "D",
          throwOnError: true,
        });
        succeeded += 1;
      } catch (error) {
        lastError = error;
        console.warn(
          "Zoho open-invoice filter skipped:",
          filter_by,
          error.response?.data?.message || error.message
        );
        break;
      }
      for (const inv of rows || []) {
        if (inv?.invoice_id) byId.set(String(inv.invoice_id), inv);
      }
      if (!rows || rows.length < 200) break;
    }
  }

  if (!succeeded) {
    const err = new Error(
      lastError?.response?.data?.message ||
        lastError?.message ||
        "Zoho invoice lookup failed"
    );
    err.code = "invoice_lookup_failed";
    throw err;
  }
  return [...byId.values()];
}

// Get recurring invoices for a customer (array)
const getRecurringInvoices_JS = async (params = {}) => {
  try {
    const customer_id = params.customer_id;
    if (!customer_id) return [];

    const page = Number(params.page || 1);
    const per_page = Math.min(Number(params.per_page || 50), 200);
    const zohoParams = { customer_id, page, per_page };
    if (params.filter_by) zohoParams.filter_by = String(params.filter_by);

    const data = await withTimeout(
      callZoho("recurringinvoices", "GET", null, zohoParams),
      10_000,
      "get-recurring-invoices",
    );

    return data.recurringinvoices || data.recurring_invoices || [];
  } catch (error) {
    console.error(
      "getRecurringInvoices_JS error:",
      error.response?.data || error.message,
    );
    if (params.throwOnError) throw error;
    return [];
  }
};

const getRecurringInvoice_JS = async (recurringInvoiceId) => {
  if (!recurringInvoiceId) return null;
  try {
    const data = await withTimeout(
      callZoho(`recurringinvoices/${recurringInvoiceId}`, "GET"),
      10_000,
      "get-recurring-invoice",
    );
    return data.recurring_invoice || data.recurringinvoice || data;
  } catch (error) {
    console.error(
      "getRecurringInvoice_JS error:",
      error.response?.data || error.message,
    );
    return null;
  }
};

// Resume a stopped recurring invoice
const resumeRecurringInvoice_JS = async (recurringInvoiceId) => {
  if (!recurringInvoiceId) return null;
  try {
    const data = await withTimeout(
      callZoho(
        `recurringinvoices/${recurringInvoiceId}/status/resume`,
        "POST",
        {},
      ),
      10_000,
      "resume-recurring-invoice",
    );
    return data.recurringinvoice || data;
  } catch (error) {
    console.error(
      "resumeRecurringInvoice_JS error:",
      error.response?.data || error.message,
    );
    throw error;
  }
};

const stopRecurringInvoice_JS = async (recurringInvoiceId) => {
  if (!recurringInvoiceId) return null;
  try {
    const data = await withTimeout(
      callZoho(
        `recurringinvoices/${recurringInvoiceId}/status/stop`,
        "POST",
        {},
      ),
      10_000,
      "stop-recurring-invoice",
    );
    return data.recurringinvoice || data.recurring_invoice || data;
  } catch (error) {
    console.error(
      "stopRecurringInvoice_JS error:",
      error.response?.data || error.message,
    );
    throw error;
  }
};

/**
 * Permanently remove a Zoho recurring invoice. Active profiles are stopped
 * first when Zoho rejects DELETE. Already-deleted IDs are treated as success.
 */
const deleteRecurringInvoice_JS = async (recurringInvoiceId) => {
  if (!recurringInvoiceId) return null;
  const id = String(recurringInvoiceId);
  const del = () =>
    withTimeout(
      callZoho(`recurringinvoices/${id}`, "DELETE"),
      10_000,
      "delete-recurring-invoice"
    );

  try {
    return await del();
  } catch (error) {
    if (isZohoRecurringAlreadyGone(error)) {
      return { deleted: true, missing: true };
    }
    if (!zohoRecurringDeleteNeedsStop(error)) {
      console.error(
        "deleteRecurringInvoice_JS error:",
        error.response?.data || error.message
      );
      throw error;
    }
    try {
      await stopRecurringInvoice_JS(id);
    } catch (stopErr) {
      if (!isZohoRecurringAlreadyGone(stopErr)) {
        const stopMsg = String(
          stopErr?.response?.data?.message || stopErr?.message || ""
        ).toLowerCase();
        if (!stopMsg.includes("already") && !stopMsg.includes("stopped")) {
          console.warn(
            "stop before delete recurring failed:",
            stopErr.message || stopErr
          );
        }
      }
    }
    try {
      return await del();
    } catch (retryErr) {
      if (isZohoRecurringAlreadyGone(retryErr)) {
        return { deleted: true, missing: true };
      }
      console.error(
        "deleteRecurringInvoice_JS error:",
        retryErr.response?.data || retryErr.message
      );
      throw retryErr;
    }
  }
};

/** Draft invoices cannot take a customer payment until they are sent. */
const markInvoiceAsSent_JS = async (invoiceId) => {
  if (!invoiceId) return null;
  const data = await withTimeout(
    callZoho(`invoices/${invoiceId}/status/sent`, "POST", {}),
    10_000,
    "mark-invoice-sent",
  );
  const invoice = data.invoice || { invoice_id: invoiceId, status: "sent" };
  try {
    const { stampInvoiceStkPayLinkSafe } = require("../services/invoiceStkPayLink");
    await stampInvoiceStkPayLinkSafe(invoice.invoice_id || invoiceId);
  } catch (stampErr) {
    console.warn(
      "invoice STK pay link stamp skipped:",
      stampErr.message || stampErr,
    );
  }
  return invoice;
};

/** Void a Zoho Books invoice (POST /invoices/{id}/status/void). */
const voidInvoice_JS = async (invoiceId, options = {}) => {
  if (!invoiceId) return null;
  try {
    const payload = {};
    const reason = String(options.reason || "").trim();
    if (reason) payload.reason = reason.slice(0, 500);
    const data = await withTimeout(
      callZoho(
        `invoices/${invoiceId}/status/void`,
        "POST",
        Object.keys(payload).length ? payload : {},
      ),
      10_000,
      "void-invoice",
    );
    return data.invoice || data;
  } catch (error) {
    console.error(
      "voidInvoice_JS error:",
      error.response?.data || error.message,
    );
    throw error;
  }
};

/** Mark a Zoho Books contact inactive (POST /contacts/{id}/inactive). */
const markContactInactive_JS = async (contactId) => {
  if (!contactId) return null;
  try {
    const data = await withTimeout(
      callZoho(`contacts/${contactId}/inactive`, "POST", {}),
      12_000,
      "mark-contact-inactive",
    );
    return data.contact || data;
  } catch (error) {
    console.error(
      "markContactInactive_JS error:",
      error.response?.data || error.message,
    );
    throw error;
  }
};

/** Mark a Zoho Books contact active (POST /contacts/{id}/active). */
const markContactActive_JS = async (contactId) => {
  if (!contactId) return null;
  try {
    const data = await withTimeout(
      callZoho(`contacts/${contactId}/active`, "POST", {}),
      12_000,
      "mark-contact-active",
    );
    return data.contact || data;
  } catch (error) {
    console.error(
      "markContactActive_JS error:",
      error.response?.data || error.message,
    );
    throw error;
  }
};

/** Include inactive contacts in list/search (Zoho defaults to active-only). */
const ZOHO_CONTACT_LIST_FILTER = { filter_by: "Status.All" };

function isZohoContactInactive(contact) {
  return String(contact?.status || "").trim().toLowerCase() === "inactive";
}

/** Prefer active matches when ranking search hits. */
function rankContactMatches(query, list) {
  return (list || [])
    .map((c) => ({
      c,
      s: scoreMatch(query, c) + (isZohoContactInactive(c) ? 0 : 5),
    }))
    .filter((x) => scoreMatch(query, x.c) > 0)
    .sort((a, b) => b.s - a.s);
}

async function updateContactPerson_JS(contactPersonId, payload) {
  if (!contactPersonId || !payload) return null;
  const data = await withTimeout(
    callZoho(`contacts/contactpersons/${contactPersonId}`, "PUT", payload),
    12_000,
    "update-contact-person",
  );
  return data.contact_person || data.contactperson || data;
}

async function createContactPerson_JS(contactId, payload) {
  if (!contactId || !payload) return null;
  const data = await withTimeout(
    callZoho(
      "contacts/contactpersons",
      "POST",
      { ...payload, contact_id: contactId },
    ),
    12_000,
    "create-contact-person",
  );
  return data.contact_person || data.contactperson || data;
}

/**
 * Zoho reminders fail when the contact has an email but the contact *person*
 * does not. Copy the customer email onto the primary person (or create one).
 */
async function ensureContactPersonsHaveEmail(contact) {
  if (!contact?.contact_id) return contact;
  if (invoiceEmailContactPersonIds(contact).length) return contact;

  const email = isZohoEmail(contact.email)
    ? String(contact.email).trim()
    : "";
  if (!email) return contact;

  const primary = pickPrimaryZohoContactPerson(contact);
  try {
    if (primary?.contact_person_id) {
      await updateContactPerson_JS(primary.contact_person_id, {
        email,
        first_name:
          primary.first_name || contact.contact_name || contact.company_name,
        last_name: primary.last_name || "",
      });
    } else {
      await createContactPerson_JS(contact.contact_id, {
        first_name: contact.contact_name || contact.company_name || "Customer",
        email,
        is_primary_contact: true,
      });
    }
  } catch (e) {
    console.warn(
      "ensureContactPersonsHaveEmail failed:",
      e.response?.data || e.message || e,
    );
    return contact;
  }
  return (await getContactFull_JS(contact.contact_id)) || contact;
}

/**
 * IDs + communication prefs so Zoho can email payment reminders for this
 * customer. Fetches the full contact when callers only have a lean record.
 */
async function resolveInvoiceEmailContactPersons(customer_id, hints = {}) {
  if (!customer_id) return null;
  if (Array.isArray(hints.contact_persons) && hints.contact_persons.length) {
    return buildInvoiceEmailContactPersonsPayload(hints.contact_persons);
  }

  let contact = hints.contact;
  if (!Array.isArray(contact?.contact_persons) || !contact.contact_persons.length) {
    contact = (await getContactFull_JS(customer_id)) || contact;
  }
  if (!contact) return null;

  contact = await ensureContactPersonsHaveEmail(contact);
  return buildInvoiceEmailContactPersonsPayload(
    invoiceEmailContactPersonIds(contact),
  );
}

async function mergeInvoiceEmailContactPersons(payload, customer_id, hints = {}) {
  if (!payload) return payload;
  const alreadyHasPersons =
    (Array.isArray(payload.contact_persons) &&
      payload.contact_persons.length > 0) ||
    (Array.isArray(payload.contact_persons_associated) &&
      payload.contact_persons_associated.length > 0);
  if (alreadyHasPersons) return payload;
  try {
    const fields = await resolveInvoiceEmailContactPersons(customer_id, hints);
    if (fields) Object.assign(payload, fields);
  } catch (e) {
    console.warn(
      "invoice contact person association skipped:",
      e.response?.data || e.message || e,
    );
  }
  return payload;
}

const updateInvoice_JS = async (invoiceId, payload) => {
  if (!invoiceId || !payload) return null;
  const data = await callZohoWithPaymentOptions(
    `invoices/${invoiceId}`,
    "PUT",
    payload,
    {},
    "update-invoice",
  );
  return data.invoice || data;
};

/**
 * Associate email-enabled contact persons on unpaid invoices so Zoho's
 * automated payment reminders have someone to send to.
 */
async function associateEmailContactPersonsOnOpenInvoices(
  customer_id,
  hints = {},
) {
  if (!customer_id) return { updated: 0 };
  const fields = await resolveInvoiceEmailContactPersons(customer_id, hints);
  const invoices = await getInvoices_JS({
    customer_id,
    per_page: 25,
    page: 1,
  });
  const open = (invoices || [])
    .filter(isOpenReminderInvoice)
    .filter((inv) => {
      const personIds = (fields?.contact_persons_associated || []).map(
        (p) => p.contact_person_id,
      );
      const needsPersons =
        Boolean(fields) &&
        !invoiceAlreadyHasEmailContactPersons(inv, personIds);
      const needsPaystack = !invoiceHasPaystackPaymentOption(inv);
      return needsPersons || needsPaystack;
    })
    .slice(0, 10);

  if (!open.length) {
    return { updated: 0, reason: fields ? "already_associated" : "no_open_invoices" };
  }

  let updated = 0;
  for (const inv of open) {
    try {
      await updateInvoice_JS(inv.invoice_id, fields || {});
      updated += 1;
    } catch (e) {
      console.warn(
        "associate invoice contact persons failed:",
        inv.invoice_number || inv.invoice_id,
        e.response?.data || e.message || e,
      );
    }
  }
  return { updated, attempted: open.length };
}

const createRecurringInvoice_JS = async ({
  customer_id,
  recurrence_name,
  reference_number,
  start_date,
  recurrence_frequency,
  repeat_every,
  line_items,
  is_inclusive_tax,
  payment_terms,
  payment_terms_label,
  contact_persons,
  contact,
  customer,
}) => {
  if (!customer_id || !line_items?.length) return null;
  // Do not send inline billing_address. Zoho Books treats that field as a
  // 100-character string on invoice/recurring create (code 15). The contact
  // already holds the structured address; new profiles inherit it.

  const payload = {
    customer_id,
    recurrence_name,
    reference_number,
    start_date,
    recurrence_frequency,
    repeat_every,
    line_items,
  };
  // Copy billing window onto notes so generated invoice emails can show
  // %Notes% as the billing period (Zoho expands %(d)% date tokens).
  const billingNotes = billingPeriodNotesFromLineItems(line_items);
  if (billingNotes) {
    payload.notes = billingNotes;
  }
  await mergeInvoiceEmailContactPersons(payload, customer_id, {
    contact_persons,
    contact,
  });
  await mergeRecurringTransactionSeries(payload, customer);
  if (is_inclusive_tax != null) {
    payload.is_inclusive_tax = Boolean(is_inclusive_tax);
  }
  if (payment_terms != null && Number(payment_terms) >= 0) {
    payload.payment_terms = Number(payment_terms);
  }
  if (payment_terms_label) {
    payload.payment_terms_label = String(payment_terms_label);
  }

  const createResult = await callZohoWithPaymentOptions(
    "recurringinvoices",
    "POST",
    payload,
    {},
    "create-recurring-invoice",
  );
  return (
    createResult.recurring_invoice ||
    createResult.recurringinvoice ||
    createResult
  );
};

const updateRecurringInvoice_JS = async (recurringInvoiceId, payload) => {
  if (!recurringInvoiceId) return null;
  try {
    const data = await callZohoWithPaymentOptions(
      `recurringinvoices/${recurringInvoiceId}`,
      "PUT",
      payload || {},
      {},
      "update-recurring-invoice",
    );
    return data.recurring_invoice || data.recurringinvoice || data;
  } catch (error) {
    console.error(
      "updateRecurringInvoice_JS error:",
      error.response?.data || error.message,
    );
    throw error;
  }
};

// Get customer payments (array)
const getCustomerPayments_JS = async (params = {}) => {
  try {
    const customer_id = params.customer_id;
    if (!customer_id) return [];

    const page = Number(params.page || 1);
    const per_page = Math.min(Number(params.per_page || 50), 200);
    const zohoParams = {
      customer_id,
      page,
      per_page,
      sort_column: "date",
      sort_order: "D",
    };

    const data = await withTimeout(
      callZoho("customerpayments", "GET", null, zohoParams),
      10_000,
      "get-customer-payments",
    );

    const payments = data.customerpayments || data.payments || [];
    return filterZohoPaymentsForContact(payments, customer_id);
  } catch (error) {
    console.error(
      "getCustomerPayments_JS error:",
      error.response?.data || error.message,
    );
    return [];
  }
};

/**
 * Find a Zoho customer payment by REFERENCE# (Received Payments → Reference).
 * Searches org-wide (not limited to one contact).
 */
const findCustomerPaymentByReference_JS = async (reference) => {
  const ref = String(reference || "").trim();
  if (!ref) return null;
  const target = ref.toUpperCase();

  const pickMatch = (list) =>
    (list || []).find(
      (p) =>
        String(p?.reference_number || "")
          .trim()
          .toUpperCase() === target
    ) || null;

  try {
    const exact = await withTimeout(
      callZoho("customerpayments", "GET", null, {
        reference_number: ref,
        per_page: 50,
        page: 1,
      }),
      12_000,
      "find-payment-by-reference",
    );
    const exactHit = pickMatch(exact.customerpayments || exact.payments || []);
    if (exactHit) return exactHit;

    if (ref !== target) {
      const upper = await withTimeout(
        callZoho("customerpayments", "GET", null, {
          reference_number: target,
          per_page: 50,
          page: 1,
        }),
        12_000,
        "find-payment-by-reference-upper",
      );
      const upperHit = pickMatch(upper.customerpayments || upper.payments || []);
      if (upperHit) return upperHit;
    }

    const searched = await withTimeout(
      callZoho("customerpayments", "GET", null, {
        search_text: ref,
        per_page: 50,
        page: 1,
      }),
      12_000,
      "find-payment-by-search-text",
    );
    return pickMatch(searched.customerpayments || searched.payments || []);
  } catch (error) {
    console.error(
      "findCustomerPaymentByReference_JS error:",
      error.response?.data || error.message
    );
    return null;
  }
};

const getCustomerPayment_JS = async (paymentId) => {
  try {
    if (!paymentId) return null;
    const data = await withTimeout(
      callZoho(`customerpayments/${paymentId}`, "GET"),
      10_000,
      "get-customer-payment",
    );
    return data.payment || data.customerpayment || data || null;
  } catch (error) {
    console.error(
      "getCustomerPayment_JS error:",
      error.response?.data || error.message
    );
    return null;
  }
};

const updateCustomerPayment_JS = async (paymentId, payload = {}) => {
  if (!paymentId) throw new Error("payment_id is required");
  const data = await withTimeout(
    callZoho(`customerpayments/${paymentId}`, "PUT", payload),
    12_000,
    "update-customer-payment",
  );
  return data.payment || data.customerpayment || data || null;
};

const BANK_ACCOUNT_CACHE_MS = 60 * 60 * 1000;
const MPESA_DEPOSIT_REPAIR_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const MPESA_DEPOSIT_REPAIR_MAX_PAGES = 3;
const MPESA_DEPOSIT_REPAIR_MAX_UPDATES = 40;
let mpesaDepositAccountCache = { id: null, expiresAt: 0 };
let mpesaDepositRepairCleanUntil = 0;

function callZohoForDeposit(endpoint, method, data, params) {
  return withTimeout(
    callZoho(endpoint, method, data, params),
    10_000,
    `deposit-${endpoint}`
  );
}

/**
 * Zoho Books "Deposited To" account_id for M-Pesa customer payments.
 * Resolves MPESA PAYBILL NO 4185091 from the deposit-to list Zoho shows
 * on a customer payment. ZOHO_MPESA_ACCOUNT_ID is used only when that
 * account cannot be found by name, and never when it points at Paystack Funds.
 */
async function resolveMpesaDepositAccountId_JS() {
  const opts = mpesaDepositLookupOptions();
  const resolved = await resolveDepositAccountId({
    callZoho: callZohoForDeposit,
    opts,
    now: Date.now(),
    cache: mpesaDepositAccountCache,
    cacheMs: BANK_ACCOUNT_CACHE_MS,
  });
  mpesaDepositAccountCache = resolved.cache;
  if (resolved.accountId) return resolved.accountId;

  const hints = (resolved.accounts || [])
    .map((account) => account.account_name || account.account_name_formatted)
    .filter((name) => /mpesa|paybill|paystack|4185091/i.test(String(name || "")))
    .slice(0, 8);
  console.warn(
    `[zoho] M-Pesa deposit account "${opts.accountName}" not found. ` +
      "Refusing to create the payment, so Zoho cannot deposit it to Paystack Funds.",
    hints.length ? { seen: hints } : ""
  );
  return null;
}

/**
 * Move a customer payment onto the M-Pesa paybill account when Zoho
 * stored it against a different deposit account.
 */
async function ensureCustomerPaymentDepositAccount_JS(payment, accountId) {
  return ensureDepositAccount(
    payment,
    accountId,
    updateCustomerPayment_JS,
    ZOHO_PAYMENT_MODE
  );
}

/**
 * Reassign app-created M-Pesa receipts that Zoho deposited to Paystack Funds.
 * A clean scan waits six hours before looking again.
 */
async function repairMpesaPaystackDeposits_JS() {
  const result = await repairPaystackMpesaDeposits({
    now: Date.now(),
    cleanUntil: mpesaDepositRepairCleanUntil,
    cooldownMs: MPESA_DEPOSIT_REPAIR_COOLDOWN_MS,
    maxPages: MPESA_DEPOSIT_REPAIR_MAX_PAGES,
    maxUpdates: MPESA_DEPOSIT_REPAIR_MAX_UPDATES,
    resolveAccountId: resolveMpesaDepositAccountId_JS,
    searchPage: (page) =>
      withTimeout(
        callZoho("customerpayments", "GET", null, {
          search_text: "M-Pesa",
          page,
          per_page: 200,
        }),
        12_000,
        "repair-mpesa-deposits"
      ),
    getPayment: getCustomerPayment_JS,
    updatePayment: updateCustomerPayment_JS,
    paymentMode: ZOHO_PAYMENT_MODE,
  });
  mpesaDepositRepairCleanUntil = result.cleanUntil;
  if (result.updated > 0) {
    console.log(
      `[zoho] Moved ${result.updated} M-Pesa payment(s) from Paystack Funds to ${mpesaDepositLookupOptions().accountName}`
    );
  }
  return result;
}

// Get customers (array, filtered by company prefixes)
const getZohoCustomers_JS = async (params = {}) => {
  try {
    const page = Number(params.page || 1);
    const per_page = Math.min(Number(params.per_page || 50), 200);
    const search_text = params.search_text;

    const zohoParams = { page, per_page };
    if (search_text) zohoParams.search_text = search_text;

    const data = await withTimeout(
      callZoho("contacts", "GET", null, zohoParams),
      10_000,
      "contacts",
    );

    const allContacts = data.contacts || [];
    const allowedPrefixes = ["CL-", "ET-", "SKY-", "GM-"];

    const filtered = allContacts.filter((c) => {
      const company = c.company_name || "";
      return allowedPrefixes.some((p) => company.toUpperCase().startsWith(p));
    });

    return filtered.map(pickLean);
  } catch (error) {
    console.error(
      "getZohoCustomers_JS error:",
      error.response?.data || error.message,
    );
    return [];
  }
};

// Full contact record (includes contact_persons for updates).
const getContactFull_JS = async (contactId) => {
  if (!contactId) return null;
  try {
    const data = await withTimeout(
      callZoho(`contacts/${contactId}`, "GET", null, { per_page: 1 }),
      8000,
      "get-contact-full",
    );
    return data.contact || null;
  } catch (error) {
    console.error(
      "getContactFull_JS error:",
      error.response?.data || error.message,
    );
    return null;
  }
};

// Programmatic lookup (by ID/email/name) → contact or error string
const getSpecificCustomer_JS = async (idOrEmail) => {
  try {
    if (!idOrEmail || idOrEmail.trim().length === 0)
      return "Missing or empty customer identifier.";

    const key = `cust:${norm(idOrEmail)}`;
    const cachedVal = cache.get(key);
    if (cachedVal) return cachedVal;

    // Case 1: digits → contact_id
    if (/^\d+$/.test(idOrEmail)) {
      const data = await withTimeout(
        callZoho(`contacts/${idOrEmail}`, "GET", null, { per_page: 1 }),
        8000,
        "get-by-id",
      );
      const contact = pickLean(data.contact);
      cache.set(key, contact);
      return contact;
    }

    // Case 2: email (include inactive contacts)
    if (idOrEmail.includes("@")) {
      const result = await withTimeout(
        callZoho("contacts", "GET", null, {
          email: idOrEmail,
          per_page: 10,
          ...ZOHO_CONTACT_LIST_FILTER,
        }),
        8000,
        "get-by-email",
      );
      const ranked = rankContactMatches(idOrEmail, result.contacts || []);
      const hit = ranked[0]?.c || (result.contacts || [])[0];
      if (!hit) return "Customer not found with provided email.";
      const contact = pickLean(hit);
      cache.set(key, contact);
      return contact;
    }

    // Case 3: name/company using search_text (include inactive)
    let result;
    try {
      result = await withTimeout(
        callZoho("contacts", "GET", null, {
          search_text: idOrEmail,
          per_page: 10,
          page: 1,
          ...ZOHO_CONTACT_LIST_FILTER,
        }),
        9000,
        "search_text",
      );
    } catch (e) {
      // quick fallback
      result = await withTimeout(
        callZoho("contacts", "GET", null, {
          search_text: idOrEmail,
          per_page: 5,
          page: 1,
          ...ZOHO_CONTACT_LIST_FILTER,
        }),
        6000,
        "search_text_fallback",
      );
    }

    const list = result.contacts || [];
    if (list.length === 0) return "Customer not found with provided name.";

    const ranked = rankContactMatches(idOrEmail, list);
    if (!ranked.length) return "Customer not found with provided name.";

    const best = ranked[0].c;
    const contact = pickLean(best);
    cache.set(key, contact);
    return contact;
  } catch (error) {
    console.error(
      "getSpecificCustomer_JS error:",
      error.response?.data || error.message,
    );
    return "Error trying to execute function." + error.message;
  }
};

function zohoContactFieldsMatchName(contact, name) {
  const target = normalizeCustomerRef(name);
  if (!target) return false;
  return [contact?.company_name, contact?.contact_name, contact?.customer_name]
    .filter(Boolean)
    .some((field) => normalizeCustomerRef(field) === target);
}

/**
 * Customer numbers are stored in Zoho company_name (SKY-1450) while the
 * display name is the person (Richard Zucaro). search_text matches the
 * display name and misses the company name, so the live contact is skipped.
 * Query company_name and contact_name first, then search_text.
 */
async function listZohoContactsByLookupName(name) {
  const query = String(name || "").trim();
  if (!query) return [];

  const seen = new Set();
  const merged = [];
  const addRows = (rows) => {
    for (const row of rows || []) {
      const id = row?.contact_id ? String(row.contact_id) : "";
      if (!id || seen.has(id)) continue;
      seen.add(id);
      merged.push(row);
    }
  };

  const paramNames = looksLikeCustomerNumber(query)
    ? ["company_name", "contact_name", "search_text"]
    : ["contact_name", "company_name", "search_text"];

  for (const param of paramNames) {
    const attempts = [
      { [param]: query, per_page: 200, page: 1, ...ZOHO_CONTACT_LIST_FILTER },
      { [param]: query, per_page: 200, page: 1 },
    ];
    for (const zohoParams of attempts) {
      try {
        const data = await withTimeout(
          callZoho("contacts", "GET", null, zohoParams),
          9000,
          `lookup-${param}`
        );
        const rows = data.contacts || [];
        addRows(rows);
        if (rows.length) break;
      } catch (e) {
        console.warn(
          `Zoho contact lookup by ${param} skipped:`,
          e.response?.data?.message || e.message || e
        );
      }
    }
    if (merged.some((row) => zohoContactFieldsMatchName(row, query))) break;
  }

  return merged;
}

// Programmatic lookup by company name → contact or null/error string
const getCustomerByCompanyName_JS = async (rawName, options = {}) => {
  try {
    if (!rawName || rawName.trim().length === 0)
      return "Missing or empty company name.";

    let companyName = decodeURIComponent(rawName);

    if (companyName.includes("=")) {
      companyName = companyName.split("=").pop();
    }
    companyName = companyName.replace(/^"|"$/g, "").trim();

    const key = `cust:company:${norm(companyName)}`;
    const cachedVal = cache.get(key);
    if (cachedVal) {
      if (!zohoContactIdExcluded(cachedVal.contact_id, options.excludeContactIds)) {
        return cachedVal;
      }
      cache.delete(key);
    }

    // Numeric ID shortcut
    if (/^\d+$/.test(companyName)) {
      if (zohoContactIdExcluded(companyName, options.excludeContactIds)) {
        return "Customer not found with provided company name.";
      }
      const data = await withTimeout(
        callZoho(`contacts/${companyName}`, "GET", null, { per_page: 1 }),
        8000,
        "get-by-id",
      );
      const contact = pickLean(data.contact);
      cache.set(key, contact);
      return contact;
    }

    // company_name / contact_name filters, then search_text.
    const list = await listZohoContactsByLookupName(companyName);
    if (list.length === 0)
      return "Customer not found with provided company name.";

    // Customer numbers (ET-RG02, CLB-A10) must match company_name exactly — no fuzzy hits.
    if (looksLikeCustomerNumber(companyName)) {
      const target = normalizeCustomerRef(companyName);
      const exact = list.filter((c) =>
        [c.company_name, c.contact_name, c.customer_name]
          .filter(Boolean)
          .some((field) => normalizeCustomerRef(field) === target)
      );
      const usable = exact.filter(
        (c) => !zohoContactIdExcluded(c.contact_id, options.excludeContactIds)
      );
      if (!usable.length) {
        return "Customer not found with provided company name.";
      }
      // Status.All returns former tenants too. Billing must use the live contact.
      const contact = pickLean(preferLiveZohoContacts(usable)[0]);
      cache.set(key, contact);
      return contact;
    }

    // Score using full contact object — reject zero-score fuzzy hits.
    // Prefer active over inactive when scores are otherwise equal.
    const ranked = rankContactMatches(companyName, list).filter(
      (row) => !zohoContactIdExcluded(row.c?.contact_id, options.excludeContactIds)
    );
    if (!ranked.length)
      return "Customer not found with provided company name.";

    const best = ranked[0].c;

    const contact = pickLean(best);
    cache.set(key, contact);
    return contact;
  } catch (error) {
    console.error(
      "getCustomerByCompanyName_JS error:",
      error.response?.data || error.message,
    );
    return "Error trying to execute function. " + error.message;
  }
};

/**
 * Find a Zoho contact by phone / mobile (includes inactive).
 */
const findContactByPhone_JS = async (rawPhone) => {
  const digits = normalizePhoneDigits(rawPhone);
  if (digits.length < 9) return null;

  const variants = new Set([String(rawPhone || "").trim(), digits]);
  if (digits.startsWith("254") && digits.length === 12) {
    variants.add(`0${digits.slice(3)}`);
    variants.add(`+${digits}`);
  } else if (digits.startsWith("0") && digits.length === 10) {
    variants.add(`254${digits.slice(1)}`);
    variants.add(`+254${digits.slice(1)}`);
  } else if (digits.length === 9) {
    variants.add(`0${digits}`);
    variants.add(`254${digits}`);
    variants.add(`+254${digits}`);
  }

  for (const phone of variants) {
    if (!phone) continue;
    try {
      const result = await withTimeout(
        callZoho("contacts", "GET", null, {
          phone,
          per_page: 10,
          ...ZOHO_CONTACT_LIST_FILTER,
        }),
        8000,
        "get-by-phone",
      );
      const list = result.contacts || [];
      const hit = list.find(
        (c) => phonesMatch(digits, c.phone) || phonesMatch(digits, c.mobile)
      );
      if (hit) return pickLean(hit);
    } catch {
      /* try next variant */
    }
  }

  // Fallback: search_text with local 0-prefixed form.
  const searchKey =
    digits.startsWith("254") && digits.length === 12
      ? `0${digits.slice(3)}`
      : digits;
  try {
    const result = await withTimeout(
      callZoho("contacts", "GET", null, {
        search_text: searchKey,
        per_page: 10,
        page: 1,
        ...ZOHO_CONTACT_LIST_FILTER,
      }),
      9000,
      "search_phone_text",
    );
    const list = result.contacts || [];
    const hit = list.find(
      (c) => phonesMatch(digits, c.phone) || phonesMatch(digits, c.mobile)
    );
    if (hit) return pickLean(hit);
  } catch {
    /* ignore */
  }

  return null;
};

/**
 * Resolve a Zoho contact from ordered lookup keys.
 * Email keys use the email filter; phone keys use phone search; others use
 * company/name search_text.
 * When customer is provided, reject contacts that do not match that customer.
 *
 * options.identityFallback — continue past a failed customer-number lookup and
 * accept email/phone identity matches even when company_name is not yet our
 * customer number (pre-existing Zoho contacts during onboarding).
 */
const findContactByLookupKeys_JS = async (lookupKeys = [], options = {}) => {
  const customer = options.customer || null;
  const identityFallback = options.identityFallback === true;
  const previousCustomerNumber = options.previousCustomerNumber
    ? String(options.previousCustomerNumber).trim()
    : "";
  const customerNumber = String(
    customer?.customerNumber || customer?.customer_number || ""
  ).trim();
  const hasCustomerNumber = Boolean(customerNumber);

  for (let i = 0; i < lookupKeys.length; i += 1) {
    const raw = lookupKeys[i];
    const key = String(raw || "").trim();
    if (!key) continue;

    // Do not fall back to email/name when a customer number exists but did not
    // match — unless identityFallback (onboarding / duplicate prevention).
    if (
      hasCustomerNumber &&
      i > 0 &&
      looksLikeCustomerNumber(customerNumber) &&
      !identityFallback
    ) {
      break;
    }

    const isEmailKey = key.includes("@");
    const isPhoneKey = looksLikePhoneKey(key);

    let result;
    if (isEmailKey) {
      result = await getSpecificCustomer_JS(key);
    } else if (isPhoneKey) {
      result = await findContactByPhone_JS(key);
    } else {
      result = await getCustomerByCompanyName_JS(key, {
        excludeContactIds: options.excludeContactIds,
      });
    }

    if (
      result &&
      typeof result === "object" &&
      !Array.isArray(result) &&
      result.contact_id
    ) {
      if (zohoContactIdExcluded(result.contact_id, options.excludeContactIds)) {
        continue;
      }
      if (!customer) return result;

      if (zohoContactMatchesDashboardCustomer(result, customer)) {
        return result;
      }

      // Apartment / account renumber: contact still has the previous company_name.
      if (
        previousCustomerNumber &&
        normalizeCustomerRef(result.company_name) ===
          normalizeCustomerRef(previousCustomerNumber)
      ) {
        return result;
      }

      if (
        identityFallback &&
        (isEmailKey || isPhoneKey) &&
        zohoContactMatchesCustomerIdentity(result, customer)
      ) {
        return result;
      }

      // Name-only under identityFallback: exact contact name + no foreign customer number.
      if (identityFallback && !isEmailKey && !isPhoneKey) {
        const company = String(result.company_name || "").trim();
        const nameFields = [result.contact_name, result.customer_name]
          .filter(Boolean)
          .map((v) => normalizeCustomerRef(v));
        const queryNorm = normalizeCustomerRef(key);
        const nameHit =
          queryNorm && nameFields.some((f) => f === queryNorm);
        const foreignNumber =
          looksLikeCustomerNumber(company) &&
          customerNumber &&
          normalizeCustomerRef(company) !== normalizeCustomerRef(customerNumber) &&
          !(
            previousCustomerNumber &&
            normalizeCustomerRef(company) ===
              normalizeCustomerRef(previousCustomerNumber)
          );
        if (nameHit && !foreignNumber && (!company || !looksLikeCustomerNumber(company))) {
          return result;
        }
      }

      continue;
    }
  }
  return null;
};

function thoroughZohoLookupQueries(customer) {
  const keys = [];
  const push = (value) => {
    const key = String(value || "").trim();
    if (!key) return;
    if (keys.some((existing) => existing.toLowerCase() === key.toLowerCase())) {
      return;
    }
    keys.push(key);
  };
  const first = customer?.firstName || customer?.first_name;
  const middle = customer?.middleName || customer?.middle_name;
  const last = customer?.lastName || customer?.last_name;
  push(customer?.email);
  push(customer?.phone || customer?.mobile);
  push(customer?.customerNumber || customer?.customer_number);
  push([first, middle, last].filter(Boolean).join(" "));
  push([first, last].filter(Boolean).join(" "));
  push([last, first].filter(Boolean).join(" "));
  push(customer?.businessName || customer?.business_name);
  return keys;
}

async function listZohoContactsForQuery(query) {
  const key = String(query || "").trim();
  if (!key) return [];
  try {
    if (key.includes("@")) {
      const result = await withTimeout(
        callZoho("contacts", "GET", null, {
          email: key,
          per_page: 20,
          ...ZOHO_CONTACT_LIST_FILTER,
        }),
        8000,
        "thorough-email"
      );
      return result.contacts || [];
    }
    if (looksLikePhoneKey(key)) {
      const hit = await findContactByPhone_JS(key);
      return hit?.contact_id ? [hit] : [];
    }
    return listZohoContactsByLookupName(key);
  } catch {
    return [];
  }
}

/**
 * Search Zoho by email, phone, customer number, and name variants, including
 * contact persons on the full record. Returns a match only when
 * scoreExistingZohoContact accepts it. Never creates a contact.
 */
const findExistingZohoContactThoroughly_JS = async (customer) => {
  const { scoreExistingZohoContact } = require("../utils/zohoCustomerScope");
  const seen = new Set();
  let best = null;
  let bestScore = 0;

  for (const query of thoroughZohoLookupQueries(customer)) {
    const list = await listZohoContactsForQuery(query);
    for (const lean of list) {
      const id = lean?.contact_id ? String(lean.contact_id) : "";
      if (!id || seen.has(id)) continue;
      seen.add(id);
      let contact = lean;
      try {
        const full = await getContactFull_JS(id);
        if (full?.contact_id) contact = full;
      } catch {
        /* lean contact is still scored */
      }
      const scored = scoreExistingZohoContact(contact, customer);
      if (scored.accept && scored.score > bestScore) {
        best = contact;
        bestScore = scored.score;
      }
    }
  }

  return best;
};

// Items (array)
const getItems_JS = async () => {
  try {
    const result = await withTimeout(
      callZoho("items", "GET"),
      10_000,
      "get-items",
    );
    return result.items || [];
  } catch (error) {
    console.error("getItems_JS error:", error.response?.data || error.message);
    return [];
  }
};

const ITEM_SKU_PREFIXES = ["GM", "CL", "ENK", "SKY"];

function itemSkuMatchesAllowedPrefixes(item) {
  const sku = String(item?.sku ?? item?.SKU ?? "").trim();
  if (!sku) return false;
  const u = sku.toUpperCase();
  return ITEM_SKU_PREFIXES.some((p) => u.startsWith(p.toUpperCase()));
}

/** Paginate Zoho items and keep those whose SKU starts with GM, CL, ENK, or SKY */
const getItemsByAllowedSkuPrefixes_JS = async () => {
  const matched = [];
  let page = 1;
  const per_page = 200;
  const maxPages = 50;

  try {
    while (page <= maxPages) {
      const result = await withTimeout(
        callZoho("items", "GET", null, { page, per_page }),
        15_000,
        `get-items-sku-${page}`,
      );
      const items = result.items || [];
      for (const it of items) {
        if (itemSkuMatchesAllowedPrefixes(it)) matched.push(it);
      }
      const ctx = result.page_context;
      if (ctx && ctx.has_more_page === false) break;
      if (items.length < per_page) break;
      page += 1;
    }
    return matched;
  } catch (error) {
    console.error(
      "getItemsByAllowedSkuPrefixes_JS error:",
      error.response?.data || error.message,
    );
    throw error;
  }
};

// Invoice templates (array)
const getInvoiceTemplates_JS = async () => {
  try {
    const result = await withTimeout(
      // This should become /books/v3/invoices/templates under the hood
      callZoho("invoices/templates", "GET"),
      10_000,
      "get-invoice-templates",
    );

    return result.templates || [];
  } catch (error) {
    console.error(
      "getInvoiceTemplates_JS error:",
      error.response?.data || error.message,
    );
    return [];
  }
};

function pickCreatedZohoContact(result) {
  if (!result || typeof result !== "object") return null;
  const raw =
    result.contact ||
    (Array.isArray(result.contacts) ? result.contacts[0] : null) ||
    (result.contact_id ? result : null);
  return pickLean(raw);
}

// Create contact (object or null). Duplicate Display Name returns null so
// callers can look up / uniquify and retry — never a silent empty object.
const createContact_JS = async (payload) => {
  try {
    if (!payload?.contact_name) {
      throw new Error("Zoho contact_name is required");
    }

    const createResult = await withTimeout(
      callZoho("contacts", "POST", payload),
      12_000,
      "create-contact",
    );
    const zohoCode = Number(createResult?.code);
    if (Number.isFinite(zohoCode) && zohoCode !== 0) {
      if (isZohoDuplicateContactError(createResult)) {
        console.warn(
          "createContact_JS duplicate:",
          zohoErrorText(createResult) || zohoCode
        );
        return null;
      }
      const err = new Error(
        zohoErrorText(createResult) ||
          `Zoho contact create failed (code ${zohoCode})`
      );
      err.response = { data: createResult };
      throw err;
    }

    const contact = pickCreatedZohoContact(createResult);
    if (contact?.contact_id) {
      cache.set(norm(contact.contact_name || contact.company_name || ""), contact);
      if (contact.company_name) {
        cache.set(norm(contact.company_name), contact);
      }
      return contact;
    }

    if (isZohoDuplicateContactError(createResult)) {
      return null;
    }

    console.error(
      "createContact_JS: no contact_id in response",
      clipPayload(createResult, 4000)
    );
    return null;
  } catch (error) {
    if (isZohoDuplicateContactError(error)) {
      console.warn(
        "createContact_JS duplicate:",
        zohoErrorText(error) || error.message
      );
      return null;
    }
    console.error(
      "createContact_JS error:",
      error.response?.data || error.message,
    );
    throw error;
  }
};

const updateContact_JS = async (contactId, payload) => {
  if (!contactId || !payload) return null;

  const cacheContact = (contact) => {
    if (contact?.contact_id) {
      cache.set(norm(contact.contact_name || contact.company_name || ""), contact);
      if (contact.company_name) {
        cache.set(norm(contact.company_name), contact);
      }
    }
    return contact;
  };

  const putOnce = async (body) => {
    const data = await withTimeout(
      callZoho(`contacts/${contactId}`, "PUT", body),
      12_000,
      "update-contact",
    );
    return cacheContact(pickLean(data.contact));
  };

  const payloadWithoutPersons = () => {
    if (!payload?.contact_persons) return payload;
    const { contact_persons, ...rest } = payload;
    return rest;
  };

  // "The Contact is not accessible" (Zoho 1002) is raised when the contact was
  // deleted, when it is inactive, and when a stale contact_person_id is sent.
  // Strip persons and reactivate before the caller gives up on this contact id.
  const retryInaccessibleContactUpdate = async (initialError, options = {}) => {
    let lastError = initialError;

    if (payload?.contact_persons && !options.skipPersonStrip) {
      try {
        console.warn(
          "updateContact_JS: retrying without contact_persons after inaccessible contact"
        );
        return await putOnce(payloadWithoutPersons());
      } catch (retryError) {
        if (!isZohoContactInaccessibleError(retryError)) throw retryError;
        lastError = retryError;
      }
    }

    try {
      console.warn(
        `updateContact_JS: reactivating contact ${contactId} after inaccessible update`
      );
      await markContactActive_JS(contactId);
    } catch (activeError) {
      if (isZohoContactInaccessibleError(activeError)) {
        lastError = activeError;
      } else {
        console.warn(
          "updateContact_JS: reactivate failed:",
          activeError.response?.data || activeError.message
        );
      }
    }

    try {
      return await putOnce(payloadWithoutPersons());
    } catch (retryError) {
      if (!isZohoContactInaccessibleError(retryError)) throw retryError;
      lastError = retryError;
    }

    // Address or contact-person fields can make Zoho reject an update of a
    // contact that is otherwise open. Write the identity fields onto that
    // same contact before treating the id as unusable.
    const slim = {};
    for (const field of [
      "contact_name",
      "company_name",
      "contact_type",
      "customer_sub_type",
      "email",
      "phone",
      "mobile",
    ]) {
      if (payload?.[field]) slim[field] = payload[field];
    }
    if (Object.keys(slim).length) {
      try {
        console.warn(
          "updateContact_JS: retrying with name, email, and phone only after inaccessible contact"
        );
        return await putOnce(slim);
      } catch (retryError) {
        if (!isZohoContactInaccessibleError(retryError)) throw retryError;
        lastError = retryError;
      }
    }

    const err = new Error(
      zohoErrorText(lastError) || "The Contact is not accessible"
    );
    err.response = lastError.response;
    err.zohoContactInaccessible = true;
    err.contactId = String(contactId);
    throw err;
  };

  try {
    return await putOnce(payload);
  } catch (error) {
    const zohoCode = error.response?.data?.code;
    const zohoMsg = String(error.response?.data?.message || error.message || "");
    const looksLikePersonDelete =
      Number(zohoCode) === 3043 ||
      /recurring invoice/i.test(zohoMsg) ||
      /delete only the contacts/i.test(zohoMsg);
    const looksLikePrimaryContactInvalid =
      Number(zohoCode) === 2 &&
      /is_primary_contact/i.test(zohoMsg);

    // Zoho sometimes rejects PUTs that include contact_persons when the contact
    // has recurring invoices (treats omitted persons as deletes). Retry without.
    // Also retry when Zoho rejects is_primary_contact on preserved persons.
    let personsAlreadyRemoved = false;
    if (
      (looksLikePersonDelete || looksLikePrimaryContactInvalid) &&
      payload?.contact_persons
    ) {
      try {
        console.warn(
          looksLikePrimaryContactInvalid
            ? "updateContact_JS: retrying without contact_persons after is_primary_contact error"
            : "updateContact_JS: retrying without contact_persons after Zoho 3043"
        );
        return await putOnce(payloadWithoutPersons());
      } catch (retryError) {
        if (!isZohoContactInaccessibleError(retryError)) {
          console.error(
            "updateContact_JS retry error:",
            retryError.response?.data || retryError.message,
          );
          throw retryError;
        }
        personsAlreadyRemoved = true;
        error = retryError;
      }
    }

    if (isZohoContactInaccessibleError(error)) {
      return retryInaccessibleContactUpdate(error, {
        skipPersonStrip: personsAlreadyRemoved,
      });
    }

    console.error(
      "updateContact_JS error:",
      error.response?.data || error.message,
    );
    throw error;
  }
};

/** Billing window for Zoho email %Notes% (from package line description). */
function billingPeriodNotesFromLineItems(lineItems) {
  const description = String(
    (lineItems || []).find((item) => String(item?.description || "").trim())
      ?.description || ""
  ).trim();
  if (!description) return "";
  return description.replace(/^Billing cycle:\s*/i, "").slice(0, 2000);
}

// Create invoice (object or null)
const createInvoice_JS = async ({
  customer_id,
  items,
  template_id,
  is_inclusive_tax,
  reference_number,
  invoice_number,
  location_id,
  autonumbergenerationgroup_id,
  discount,
  discount_type = "entity_level",
  is_discount_before_tax,
  due_date,
  payment_terms,
  payment_terms_label,
  notes,
  contact_persons,
  contact,
}) => {
  try {
    if (!customer_id || !items?.length) {
      return null;
    }

    // Do not send inline billing_address. Zoho Books treats that field as a
    // 100-character string on invoice create (code 15). Invoices inherit the
    // contact's structured billing address instead.

    const invoiceData = {
      customer_id,
      date: moment().format("YYYY-MM-DD"),
      line_items: items,
    };
    if (due_date) {
      invoiceData.due_date = String(due_date).slice(0, 10);
    }
    if (payment_terms != null && Number(payment_terms) >= 0) {
      invoiceData.payment_terms = Number(payment_terms);
    }
    if (payment_terms_label) {
      invoiceData.payment_terms_label = String(payment_terms_label);
    }
    if (is_inclusive_tax != null) {
      invoiceData.is_inclusive_tax = Boolean(is_inclusive_tax);
    }
    if (reference_number) {
      invoiceData.reference_number = String(reference_number);
    }
    if (invoice_number) {
      invoiceData.invoice_number = String(invoice_number);
    }
    if (location_id) {
      invoiceData.location_id = String(location_id);
    }
    if (autonumbergenerationgroup_id) {
      invoiceData.autonumbergenerationgroup_id = String(
        autonumbergenerationgroup_id
      );
    }
    // Prefer explicit notes; otherwise use the package line billing window
    // so Zoho email templates can show %Notes% as the billing period.
    const derivedNotes = notes
      ? String(notes)
      : billingPeriodNotesFromLineItems(items);
    if (derivedNotes) {
      invoiceData.notes = derivedNotes.slice(0, 2000);
    }
    if (discount != null && Number(discount) > 0) {
      invoiceData.discount = Number(discount);
      invoiceData.discount_type = discount_type;
      if (is_discount_before_tax != null) {
        invoiceData.is_discount_before_tax = Boolean(is_discount_before_tax);
      }
    }
    await mergeInvoiceEmailContactPersons(invoiceData, customer_id, {
      contact_persons,
      contact,
    });

    const extraParams = invoice_number
      ? { ignore_auto_number_generation: true }
      : {};

    const createResult = await callZohoWithPaymentOptions(
      "invoices",
      "POST",
      invoiceData,
      extraParams,
      "create-invoice",
    );

    const invoice = createResult.invoice;

    if (template_id) {
      await withTimeout(
        callZoho(
          `invoices/${invoice.invoice_id}/templates/${template_id}`,
          "PUT",
        ),
        10_000,
        "update-invoice-template",
      );
    }

    try {
      const { stampInvoiceStkPayLinkSafe } = require("../services/invoiceStkPayLink");
      await stampInvoiceStkPayLinkSafe(invoice);
    } catch (stampErr) {
      console.warn(
        "invoice STK pay link stamp skipped:",
        stampErr.message || stampErr,
      );
    }

    return invoice;
  } catch (error) {
    const zohoError =
      error.response?.data?.message ||
      error.response?.data?.code ||
      error.message;
    console.error(
      "createInvoice_JS error:",
      error.response?.data || error.message,
    );
    const err = new Error(
      typeof zohoError === "string" ? zohoError : "Zoho invoice creation failed",
    );
    err.zoho = error.response?.data || null;
    throw err;
  }
};

/**
 * Create a Zoho Books credit note (object or null).
 * @see https://www.zoho.com/books/api/v3/credit-notes/#create-a-credit-note
 */
const createCreditNote_JS = async ({
  customer_id,
  items,
  reference_number,
  notes,
  is_inclusive_tax,
}) => {
  try {
    if (!customer_id || !items?.length) {
      return null;
    }

    const creditNoteData = {
      customer_id,
      date: moment().format("YYYY-MM-DD"),
      line_items: items,
    };
    if (reference_number) {
      creditNoteData.reference_number = String(reference_number);
    }
    if (notes) {
      creditNoteData.notes = String(notes);
    }
    if (is_inclusive_tax != null) {
      creditNoteData.is_inclusive_tax = Boolean(is_inclusive_tax);
    }

    const createResult = await withTimeout(
      callZoho("creditnotes", "POST", creditNoteData),
      12_000,
      "create-credit-note",
    );

    return createResult.creditnote || createResult.credit_note || null;
  } catch (error) {
    const zohoError =
      error.response?.data?.message ||
      error.response?.data?.code ||
      error.message;
    console.error(
      "createCreditNote_JS error:",
      error.response?.data || error.message,
    );
    const err = new Error(
      typeof zohoError === "string"
        ? zohoError
        : "Zoho credit note creation failed",
    );
    err.zoho = error.response?.data || null;
    throw err;
  }
};

function normalizeZohoMailIds(value) {
  const list = (Array.isArray(value) ? value : [value])
    .map((e) => String(e || "").trim().toLowerCase())
    .filter((e) => e.includes("@"));
  return [...new Set(list)];
}

async function resolveRequiredInvoiceCcMailIds(cc_mail_ids) {
  let cc = normalizeZohoMailIds(cc_mail_ids);
  if (cc.length) return cc;
  try {
    const { resolveInvoiceCcMailIds } = require("../services/appSettingsStore");
    cc = normalizeZohoMailIds(await resolveInvoiceCcMailIds());
  } catch (e) {
    console.warn("invoice CC lookup failed:", e.message);
  }
  return cc;
}

/** Email a Zoho Books invoice to the customer (1 API call). Never sends without CCs. */
const emailInvoice_JS = async ({ invoice_id, to_mail_ids, cc_mail_ids, subject, body }) => {
  try {
    if (!invoice_id) return false;
    const recipients = normalizeZohoMailIds(to_mail_ids);
    if (!recipients.length) return false;

    const cc = await resolveRequiredInvoiceCcMailIds(cc_mail_ids);
    if (!cc.length) {
      console.warn("emailInvoice_JS skipped: invoice CC emails are required");
      return false;
    }

    const payload = {
      to_mail_ids: recipients,
      cc_mail_ids: cc,
    };
    if (subject) payload.subject = subject;
    if (body) payload.body = body;

    await withTimeout(
      callZoho(`invoices/${invoice_id}/email`, "POST", payload),
      12_000,
      "email-invoice",
    );
    return true;
  } catch (error) {
    console.error(
      "emailInvoice_JS error:",
      error.response?.data || error.message,
    );
    return false;
  }
};

/**
 * Email a customer payment receipt from Zoho Books (when the org supports it).
 * Returns false when the endpoint is unavailable. Callers should email the
 * paid invoice only in that case — never in addition to a successful receipt.
 */
const emailCustomerPayment_JS = async ({
  payment_id,
  to_mail_ids,
  cc_mail_ids,
  subject,
  body,
}) => {
  try {
    if (!payment_id) return false;
    const recipients = normalizeZohoMailIds(to_mail_ids);
    if (!recipients.length) return false;

    const cc = await resolveRequiredInvoiceCcMailIds(cc_mail_ids);
    if (!cc.length) {
      console.warn(
        "emailCustomerPayment_JS skipped: invoice CC emails are required"
      );
      return false;
    }

    const payload = { to_mail_ids: recipients, cc_mail_ids: cc };
    if (subject) payload.subject = subject;
    if (body) payload.body = body;

    await withTimeout(
      callZoho(`customerpayments/${payment_id}/email`, "POST", payload),
      12_000,
      "email-customer-payment",
    );
    return true;
  } catch (error) {
    console.warn(
      "emailCustomerPayment_JS unavailable or failed:",
      error.response?.data?.message || error.message
    );
    return false;
  }
};

// Mark invoice as paid (object or null). `amount` = total received; `amount_applied` = applied to invoice (excess becomes customer credit in Zoho).
const markInvoiceAsPaid_JS = async ({
  invoice_id,
  customer_id,
  amount,
  amount_applied,
  invoices,
  reference_number,
  description,
  payment_mode,
  account_id,
  location_id,
}) => {
  try {
    const paymentAmount = Number(amount);
    const lineItems = Array.isArray(invoices)
      ? invoices
          .map((line) => ({
            invoice_id: line?.invoice_id,
            amount_applied: Number(line?.amount_applied),
          }))
          .filter(
            (line) =>
              line.invoice_id &&
              Number.isFinite(line.amount_applied) &&
              line.amount_applied > 0
          )
      : [];
    const applied = lineItems.length
      ? lineItems.reduce((sum, line) => sum + line.amount_applied, 0)
      : Number(amount_applied ?? amount);
    const primaryInvoiceId = lineItems[0]?.invoice_id || invoice_id;
    if (
      !primaryInvoiceId ||
      !customer_id ||
      !Number.isFinite(paymentAmount) ||
      paymentAmount <= 0
    ) {
      return null;
    }
    if (!Number.isFinite(applied) || applied <= 0) {
      return null;
    }
    if (applied - paymentAmount > 0.01) {
      console.error(
        "markInvoiceAsPaid_JS refused: applied amount exceeds payment",
        { paymentAmount, applied }
      );
      return null;
    }

    const paymentData = {
      customer_id,
      payment_mode: String(payment_mode || ZOHO_PAYMENT_MODE).trim() || ZOHO_PAYMENT_MODE,
      amount: paymentAmount,
      date: moment().format("YYYY-MM-DD"),
      invoices: lineItems.length
        ? lineItems
        : [{ invoice_id: primaryInvoiceId, amount_applied: applied }],
    };
    if (reference_number) paymentData.reference_number = String(reference_number);
    if (description) paymentData.description = String(description);
    if (account_id) paymentData.account_id = String(account_id);
    // Locations are on for this org. Without the invoice location Zoho
    // refuses the receipt or parks it where it cannot settle the invoice.
    if (location_id) paymentData.location_id = String(location_id);

    const result = await withTimeout(
      callZoho("customerpayments", "POST", paymentData),
      12_000,
      "mark-paid",
    );
    return result.payment || null;
  } catch (error) {
    console.error(
      "markInvoiceAsPaid_JS error:",
      error.response?.data || error.message,
    );
    return null;
  }
};

/** ========= Express handlers (use req/res) ========= **/

// Get invoices over HTTP
const getInvoices = async (req, res) => {
  try {
    const page = Number(req.query.page || 1);
    const per_page = Math.min(Number(req.query.per_page || 50), 200);
    const params = { page, per_page };

    const data = await withTimeout(
      callZoho("invoices", "GET", null, params),
      10_000,
      "get-invoices",
    );

    res.json({
      page,
      per_page,
      count: (data.invoices || []).length,
      more_pages: Boolean(data.page_context?.has_more_page),
      invoices: data.invoices || [],
    });
  } catch (error) {
    console.error("getInvoices error:", error.response?.data || error.message);
    res.status(500).json({
      error: "Failed to fetch invoices",
      details: error.response?.data || error.message,
    });
  }
};

// Get all customers (paginated + optional query, filtered by prefixes)
const getZohoCustomers = async (req, res) => {
  try {
    const page = Number(req.query.page || 1);
    const per_page = Math.min(Number(req.query.per_page || 50), 200);
    const search_text = req.query.search_text;

    const params = { page, per_page };
    if (search_text) params.search_text = search_text;

    const data = await withTimeout(
      callZoho("contacts", "GET", null, params),
      10_000,
      "contacts",
    );

    const allContacts = data.contacts || [];

    // Prefix filters (case-insensitive, safe)
    const allowedPrefixes = ["CL-", "ET-", "SKY-", "GM-"];

    const filteredContacts = allContacts.filter((c) => {
      const company = c.company_name || "";
      return allowedPrefixes.some((prefix) =>
        company.toUpperCase().startsWith(prefix),
      );
    });

    // Apply your lean mapper
    const contacts = filteredContacts.map(pickLean);

    res.json({
      page,
      per_page,
      count: contacts.length,
      more_pages: Boolean(data.page_context?.has_more_page),
      contacts,
    });
  } catch (error) {
    console.error(
      "getZohoCustomers error:",
      error.response?.data || error.message,
    );
    res.status(500).json({
      error: "Failed to fetch customers",
      details: error.response?.data || error.message,
    });
  }
};

// Programmatic lookup (kept compatible with your signature)
const getSpecificCustomer = getSpecificCustomer_JS;

// HTTP version: Fetch by company name via :companyName param
const getCustomerByCompanyName = async (req, res) => {
  try {
    const { companyName } = req.params;
    const result = await getCustomerByCompanyName_JS(companyName);

    if (!result || typeof result === "string") {
      return res.status(404).json({
        error: result || "Customer not found with provided company name.",
      });
    }

    return res.json(result);
  } catch (error) {
    console.error(
      "getCustomerByCompanyName error:",
      error.response?.data || error.message,
    );
    return res.status(500).json({
      error: "Error trying to execute function.",
      details: error.response?.data || error.message,
    });
  }
};

// HTTP version: Fetch by ID, Email, or Name
const getSpecificCustomerOriginal = async (req, res) => {
  try {
    const { idOrEmail } = req.params;
    if (!idOrEmail || idOrEmail.trim().length === 0) {
      return res
        .status(400)
        .json({ error: "Missing or empty customer identifier." });
    }

    const result = await getSpecificCustomer_JS(idOrEmail);

    if (!result || typeof result === "string") {
      return res.status(404).json({ error: result || "Customer not found." });
    }

    return res.json(result);
  } catch (error) {
    console.error(
      "Zoho fetch customer error:",
      error.response?.data || error.message,
    );
    res.status(500).json({
      error: "Failed to fetch customer",
      details: error.response?.data || error.message,
    });
  }
};

// HTTP: get items
const getItems = async (req, res) => {
  try {
    const items = await getItems_JS();
    res.json(items);
  } catch (error) {
    console.error("getItems error:", error.response?.data || error.message);

    res.status(500).json({
      error: "Failed to fetch items",
      details: error.response?.data || error.message,
    });
  }
};

// HTTP: items whose SKU starts with GM, CL, ENK, or SKY
const getItemsBySkuPrefixes = async (req, res) => {
  try {
    const items = await getItemsByAllowedSkuPrefixes_JS();
    res.json({
      count: items.length,
      sku_prefixes: ITEM_SKU_PREFIXES,
      items,
    });
  } catch (error) {
    console.error(
      "getItemsBySkuPrefixes error:",
      error.response?.data || error.message,
    );
    res.status(500).json({
      error: "Failed to fetch filtered items",
      details: error.response?.data || error.message,
    });
  }
};

// HTTP: get invoice templates
const getInvoiceTemplates = async (req, res) => {
  try {
    const templates = await getInvoiceTemplates_JS();

    console.log(
      "Raw Zoho invoice templates response (count):",
      templates.length,
    );

    res.json(templates);
  } catch (error) {
    console.error(
      "getInvoiceTemplates error:",
      error.response?.data || error.message,
    );
    res.status(500).json({
      error: "Failed to fetch invoice templates",
      details: error.response?.data || error.message,
    });
  }
};

// HTTP: Create invoice
const createInvoice = async (req, res) => {
  try {
    const invoice = await createInvoice_JS(req.body);

    if (!invoice) {
      return res.status(400).json({ error: "Missing customer_id or items" });
    }

    res.json(invoice);
  } catch (error) {
    console.error(
      "createInvoice error:",
      error.response?.data || error.message,
    );
    res.status(500).json({
      error: "Failed to create invoice",
      details: error.response?.data || error.message,
    });
  }
};

// HTTP: Mark invoice as paid
const markInvoiceAsPaid = async (req, res) => {
  try {
    const payment = await markInvoiceAsPaid_JS(req.body);
    if (!payment) {
      return res.status(400).json({
        error: "Missing invoice_id, customer_id or amount",
      });
    }
    res.json(payment);
  } catch (error) {
    console.error(
      "markInvoiceAsPaid error:",
      error.response?.data || error.message,
    );
    res.status(500).json({
      error: "Failed to mark invoice as paid",
      details: error.response?.data || error.message,
    });
  }
};

// Test route
const test = (req, res) => {
  res.json({ message: "Zoho API working ✅" });
};

/** ========= Exports ========= **/
module.exports = {
  // Express handlers
  getInvoices,
  getZohoCustomers,
  getCustomerByCompanyName,
  getSpecificCustomerOriginal,
  getItems,
  getItemsBySkuPrefixes,
  getInvoiceTemplates,
  createInvoice,
  markInvoiceAsPaid,
  test,

  // Programmatic/core JS functions
  getInvoices_JS,
  getInvoice_JS,
  listOpenInvoicesForCustomer_JS,
  getRecurringInvoices_JS,
  getRecurringInvoice_JS,
  resumeRecurringInvoice_JS,
  stopRecurringInvoice_JS,
  deleteRecurringInvoice_JS,
  markInvoiceAsSent_JS,
  voidInvoice_JS,
  createRecurringInvoice_JS,
  updateRecurringInvoice_JS,
  getCustomerPayments_JS,
  findCustomerPaymentByReference_JS,
  getCustomerPayment_JS,
  updateCustomerPayment_JS,
  resolveMpesaDepositAccountId_JS,
  ensureCustomerPaymentDepositAccount_JS,
  repairMpesaPaystackDeposits_JS,
  getZohoCustomers_JS,
  getSpecificCustomer_JS,
  getContactFull_JS,
  getCustomerByCompanyName_JS,
  findContactByLookupKeys_JS,
  findExistingZohoContactThoroughly_JS,
  findContactByPhone_JS,
  getItems_JS,
  getItemsByAllowedSkuPrefixes_JS,
  getInvoiceTemplates_JS,
  createInvoice_JS,
  updateInvoice_JS,
  createCreditNote_JS,
  emailInvoice_JS,
  emailCustomerPayment_JS,
  createContact_JS,
  updateContact_JS,
  markContactInactive_JS,
  markContactActive_JS,
  invalidateZohoContactLookupCache,
  invalidateZohoContactIdCache,
  markInvoiceAsPaid_JS,
  resolveInvoiceEmailContactPersons,
  associateEmailContactPersonsOnOpenInvoices,
  resolveZohoInvoiceTransactionSeries,

  // Extra helpers if you want them elsewhere
  callZoho,
  withTimeout,
  norm,
  scoreMatch,
  pickLean,
};
