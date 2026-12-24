const crypto = require("crypto");
const { clientIp } = require("../utils/authLogger");
const { timingSafeEqualString } = require("../utils/timingSafeEqual");

/**
 * Pure Meta WhatsApp Cloud API signature check (X-Hub-Signature-256).
 */
function verifyWhatsAppHmac(signature, rawBody, appSecret) {
  if (!appSecret) {
    return { ok: false, reason: "WhatsApp app secret not configured" };
  }
  if (!signature || typeof signature !== "string") {
    return { ok: false, reason: "missing signature" };
  }
  if (!rawBody || !Buffer.isBuffer(rawBody)) {
    return { ok: false, reason: "missing raw body" };
  }

  const expected =
    "sha256=" +
    crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");

  if (!timingSafeEqualString(signature, expected)) {
    return { ok: false, reason: "invalid signature" };
  }
  return { ok: true };
}

/**
 * Verifies Meta WhatsApp Cloud API webhook signature (X-Hub-Signature-256).
 * Requires req.rawBody to be set by express.json verify callback.
 */
async function verifyWhatsAppSignature(req) {
  const whatsappLeadBot = require("../services/whatsappLeadBot");
  const settings = await whatsappLeadBot.loadWhatsAppSettings();
  const appSecret = settings.appSecret;
  const whatsappConfigured = Boolean(
    settings.accessToken && settings.phoneNumberId
  );

  if (!appSecret) {
    // Never skip signature checks in production — misconfiguration must fail closed.
    if (process.env.NODE_ENV === "production") {
      return { ok: false, reason: "WhatsApp app secret not configured" };
    }
    if (!whatsappConfigured) {
      return { ok: true, skipped: true };
    }
    return { ok: false, reason: "WhatsApp app secret not configured" };
  }

  return verifyWhatsAppHmac(
    req.headers["x-hub-signature-256"],
    req.rawBody,
    appSecret
  );
}

/** Known Safaricom Daraja callback egress IPs (override via env). */
const DEFAULT_MPESA_CALLBACK_IPS = [
  "196.201.214.200",
  "196.201.214.206",
  "196.201.214.207",
  "196.201.214.208",
  "196.201.213.217",
  "196.201.213.114",
  "196.201.213.44",
  "196.201.212.127",
  "196.201.212.138",
  "196.201.212.129",
  "196.201.212.136",
  "196.201.212.74",
  "196.201.212.69",
  "196.222.214.148",
  "196.222.214.149",
  "196.222.214.161",
  "196.222.214.162",
  "196.222.214.20",
  "196.222.214.21",
];

function getMpesaAllowedIps() {
  const raw = process.env.MPESA_CALLBACK_IP_ALLOWLIST;
  if (!raw || !String(raw).trim()) {
    return DEFAULT_MPESA_CALLBACK_IPS;
  }
  return String(raw)
    .split(",")
    .map((ip) => ip.trim())
    .filter(Boolean);
}

function normalizeIp(ip) {
  if (!ip) return "";
  return ip.startsWith("::ffff:") ? ip.slice(7) : ip;
}

function isMpesaIpAllowed(req) {
  const ip = normalizeIp(clientIp(req));
  if (!ip) return false;
  return getMpesaAllowedIps().includes(ip);
}

function verifyMpesaCallbackSecret(req) {
  const configured = process.env.MPESA_CALLBACK_SECRET;
  if (!configured) return { ok: false, skipped: true };

  const provided =
    req.headers["x-mpesa-callback-secret"] ||
    req.query?.secret ||
    req.body?.secret;

  if (!provided) return { ok: false, reason: "missing callback secret" };

  if (!timingSafeEqualString(provided, configured)) {
    return { ok: false, reason: "invalid callback secret" };
  }
  return { ok: true };
}

/**
 * Guards M-Pesa Daraja webhook endpoints.
 * In production: IP must match allowlist OR valid MPESA_CALLBACK_SECRET.
 * In development: open when neither is configured.
 */
function requireMpesaCallbackAuth(req, res, next) {
  const isProd = process.env.NODE_ENV === "production";
  const hasSecret = Boolean(process.env.MPESA_CALLBACK_SECRET);
  const ipAllowed = isMpesaIpAllowed(req);
  const secretCheck = verifyMpesaCallbackSecret(req);

  if (secretCheck.ok) return next();
  if (ipAllowed) return next();

  if (!isProd && !hasSecret) {
    return next();
  }

  if (isProd && !hasSecret && !ipAllowed) {
    console.warn("[mpesa] callback rejected — IP not allowlisted:", clientIp(req));
  }

  return res.status(401).json({ error: "Unauthorized" });
}

module.exports = {
  verifyWhatsAppHmac,
  verifyWhatsAppSignature,
  requireMpesaCallbackAuth,
  getMpesaAllowedIps,
};
