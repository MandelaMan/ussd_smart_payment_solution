/**
 * Signed public links that customers open from a Zoho invoice
 * to receive an M-Pesa STK prompt.
 */

const crypto = require("crypto");

const PAY_PATH_PREFIX = "/pay/mpesa/";
const TERMS_START = "--- M-Pesa ---";
const TERMS_END = "--- End M-Pesa ---";
const PAY_LINK_FIELD_API = "cf_m_pesa_pay_link";
const PAY_LINK_FIELD_ID = "6631333000015217513";

function payLinkSecret() {
  const secret = String(process.env.JWT_SECRET || "").trim();
  if (!secret) {
    const err = new Error("JWT_SECRET is required to sign invoice pay links");
    err.status = 500;
    throw err;
  }
  return secret;
}

function isPublicCustomerOrigin(hostname) {
  const host = String(hostname || "").toLowerCase();
  if (!host) return false;
  if (/localhost|127\.0\.0\.1/i.test(host)) return false;
  if (host.endsWith(".ngrok-free.app") || host.endsWith(".ngrok.io") || host.includes("ngrok")) {
    return false;
  }
  return true;
}

function invoicePayPublicOrigin() {
  const candidates = [
    process.env.MPESA_INVOICE_PAY_BASE_URL,
    process.env.PRODUCTION_APP_ORIGIN,
    process.env.ADMIN_ORIGIN,
  ];
  for (const value of candidates) {
    const raw = String(value || "").trim();
    if (!raw) continue;
    try {
      const url = new URL(raw);
      if (!/^https?:$/i.test(url.protocol)) continue;
      if (!isPublicCustomerOrigin(url.hostname)) continue;
      return url.origin;
    } catch {
      /* try the next candidate */
    }
  }
  return "https://app.sulsolutions.biz";
}

/**
 * Only the live production app may write customer pay links onto Zoho invoices.
 * Local and staging sign tokens with a different secret, and those invoices
 * can be sent to real customers.
 */
function invoicePayLinksMayStampZoho() {
  const nodeEnv = String(process.env.NODE_ENV || "development").toLowerCase();
  if (nodeEnv !== "production") return false;
  const adminOrigin = String(process.env.ADMIN_ORIGIN || "").toLowerCase();
  if (
    adminOrigin.includes("localhost") ||
    adminOrigin.includes("127.0.0.1") ||
    adminOrigin.includes("staging")
  ) {
    return false;
  }
  const stagingFlag = String(process.env.STAGING_STAFF_LOGIN || "")
    .trim()
    .toLowerCase();
  if (stagingFlag === "admin-only" || stagingFlag === "true" || stagingFlag === "1") {
    return false;
  }
  return invoicePayPublicOrigin() === "https://app.sulsolutions.biz";
}

function signInvoicePayToken(invoiceId) {
  const id = String(invoiceId || "").trim();
  if (!id) return "";
  const payload = Buffer.from(id, "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", payLinkSecret())
    .update(id)
    .digest("base64url");
  return `${payload}.${sig}`;
}

function verifyInvoicePayToken(token) {
  const raw = String(token || "").trim();
  const dot = raw.lastIndexOf(".");
  if (dot <= 0 || dot === raw.length - 1) return null;
  const payload = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  let invoiceId = "";
  try {
    invoiceId = Buffer.from(payload, "base64url").toString("utf8").trim();
  } catch {
    return null;
  }
  if (!invoiceId) return null;
  const expected = crypto
    .createHmac("sha256", payLinkSecret())
    .update(invoiceId)
    .digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return invoiceId;
}

function invoiceStkPayUrl(invoiceId) {
  const token = signInvoicePayToken(invoiceId);
  if (!token) return "";
  return `${invoicePayPublicOrigin()}${PAY_PATH_PREFIX}${token}`;
}

function invoiceStkPayTermsBlock(invoiceId) {
  const url = invoiceStkPayUrl(invoiceId);
  if (!url) return "";
  return [
    TERMS_START,
    "Pay with M-Pesa:",
    url,
    "Open the link. The M-Pesa prompt requests the invoice amount. Enter your PIN to pay.",
    TERMS_END,
  ].join("\n");
}

function stripInvoiceStkPayTerms(terms) {
  const text = String(terms || "");
  const start = text.indexOf(TERMS_START);
  const end = text.indexOf(TERMS_END);
  if (start === -1 || end === -1 || end < start) {
    return text.replace(/\n{3,}/g, "\n\n").trim();
  }
  const before = text.slice(0, start).trim();
  const after = text.slice(end + TERMS_END.length).trim();
  return [before, after].filter(Boolean).join("\n\n");
}

function mergeInvoiceStkPayTerms(existingTerms, invoiceId) {
  const block = invoiceStkPayTermsBlock(invoiceId);
  const rest = stripInvoiceStkPayTerms(existingTerms);
  if (!block) return rest;
  return rest ? `${rest}\n\n${block}` : block;
}

function invoiceTermsHavePayUrl(terms, invoiceId) {
  const url = invoiceStkPayUrl(invoiceId);
  return Boolean(url) && String(terms || "").includes(url);
}

function invoiceCustomPayUrl(invoice) {
  const hash = invoice?.custom_field_hash || {};
  if (hash[PAY_LINK_FIELD_API]) return String(hash[PAY_LINK_FIELD_API]).trim();
  const fields = Array.isArray(invoice?.custom_fields) ? invoice.custom_fields : [];
  const found = fields.find(
    (field) =>
      field?.api_name === PAY_LINK_FIELD_API ||
      String(field?.customfield_id || field?.field_id || "") === PAY_LINK_FIELD_ID
  );
  return String(found?.value || "").trim();
}

function invoiceHasPayUrl(invoice, invoiceId) {
  const url = invoiceStkPayUrl(invoiceId);
  if (!url) return false;
  return (
    invoiceCustomPayUrl(invoice) === url ||
    invoiceTermsHavePayUrl(invoice?.terms, invoiceId)
  );
}

function invoicePayLinkCustomFields(invoiceId) {
  const url = invoiceStkPayUrl(invoiceId);
  if (!url) return [];
  return [
    {
      customfield_id: PAY_LINK_FIELD_ID,
      api_name: PAY_LINK_FIELD_API,
      value: url,
    },
  ];
}

module.exports = {
  PAY_PATH_PREFIX,
  TERMS_START,
  TERMS_END,
  PAY_LINK_FIELD_API,
  PAY_LINK_FIELD_ID,
  invoicePayPublicOrigin,
  invoicePayLinksMayStampZoho,
  signInvoicePayToken,
  verifyInvoicePayToken,
  invoiceStkPayUrl,
  invoiceStkPayTermsBlock,
  stripInvoiceStkPayTerms,
  mergeInvoiceStkPayTerms,
  invoiceTermsHavePayUrl,
  invoiceCustomPayUrl,
  invoiceHasPayUrl,
  invoicePayLinkCustomFields,
};
