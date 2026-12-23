/**
 * Kenyan M-Pesa MSISDN helpers.
 * Daraja STK Push expects 2547XXXXXXXX / 2541XXXXXXXX.
 */

function digitsOnly(value) {
  return String(value || "").replace(/\D/g, "");
}

/**
 * Normalize 07…, 01…, +254…, 254…, or 7… into a 12-digit 254 MSISDN.
 * Returns "" when the number cannot be used for STK.
 */
function toMpesaMsisdn(phone) {
  let digits = digitsOnly(phone);
  if (!digits) return "";

  if (digits.startsWith("254") && digits.length === 12) {
    // already canonical
  } else if (digits.startsWith("0") && digits.length === 10) {
    digits = `254${digits.slice(1)}`;
  } else if ((digits.startsWith("7") || digits.startsWith("1")) && digits.length === 9) {
    digits = `254${digits}`;
  } else {
    return "";
  }

  if (!/^254[17]\d{8}$/.test(digits)) return "";
  return digits;
}

function formatLocalMpesaPhone(phone) {
  const msisdn = toMpesaMsisdn(phone);
  if (!msisdn) return String(phone || "").trim();
  return `0${msisdn.slice(3)}`;
}

/** Show only the first 4 and last 3 digits of a local M-Pesa number. */
function maskMpesaPhone(phone) {
  const local = formatLocalMpesaPhone(phone);
  const digits = digitsOnly(local);
  if (digits.length < 7) return digits ? "****" : "";
  return `${digits.slice(0, 4)}${"*".repeat(digits.length - 7)}${digits.slice(-3)}`;
}

const STAGING_INVOICE_STK_PHONE = "0701057515";

function envText(name) {
  return String(process.env[name] || "").trim();
}

function stagingInvoiceStkEnvironment() {
  const haystack = [
    envText("ADMIN_ORIGIN"),
    envText("MPESA_INVOICE_PAY_BASE_URL"),
    envText("MPESA_CALLBACK_URL"),
    envText("MYSQL_DATABASE"),
    envText("PM2_APP_PREFIX"),
  ]
    .join(" ")
    .toLowerCase();
  if (haystack.includes("staging")) return true;
  const flag = envText("STAGING_STAFF_LOGIN").toLowerCase();
  return flag === "admin-only" || flag === "true" || flag === "1";
}

/** Production invoice prompts go to the customer. Staging and local keep the test number. */
function invoiceStkPromptsCustomerPhone() {
  const nodeEnv = envText("NODE_ENV").toLowerCase() || "development";
  if (nodeEnv !== "production") return false;
  if (stagingInvoiceStkEnvironment()) return false;
  const origin = envText("ADMIN_ORIGIN").toLowerCase();
  if (origin.includes("localhost") || origin.includes("127.0.0.1")) return false;
  return true;
}

/** Test override for invoice STK prompts. Empty on production so the customer is prompted. */
function invoiceStkTestPhone() {
  if (invoiceStkPromptsCustomerPhone()) return "";
  return envText("MPESA_INVOICE_STK_PHONE") || STAGING_INVOICE_STK_PHONE;
}

function resolveInvoiceStkPhone(customerOrAgencyPhone) {
  const override = invoiceStkTestPhone();
  const source = override || customerOrAgencyPhone;
  return {
    phone: toMpesaMsisdn(source),
    localPhone: formatLocalMpesaPhone(source),
    testOverride: Boolean(override),
    sourcePhone: String(customerOrAgencyPhone || "").trim() || null,
  };
}

/** Invoice pay links always prompt the customer or agency phone on record. */
function resolveCustomerInvoiceStkPhone(customerOrAgencyPhone) {
  return {
    phone: toMpesaMsisdn(customerOrAgencyPhone),
    localPhone: formatLocalMpesaPhone(customerOrAgencyPhone),
    testOverride: false,
    sourcePhone: String(customerOrAgencyPhone || "").trim() || null,
  };
}

module.exports = {
  digitsOnly,
  toMpesaMsisdn,
  formatLocalMpesaPhone,
  maskMpesaPhone,
  STAGING_INVOICE_STK_PHONE,
  invoiceStkPromptsCustomerPhone,
  invoiceStkTestPhone,
  resolveInvoiceStkPhone,
  resolveCustomerInvoiceStkPhone,
};
