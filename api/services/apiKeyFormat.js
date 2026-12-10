const crypto = require("crypto");
const net = require("net");

const PREFIX_RE = /^slx_(live|test)_[A-Za-z0-9]{12}$/;
const TOKEN_RE = /^(slx_(?:live|test)_[A-Za-z0-9]{12})([A-Za-z0-9_-]{32,128})$/;
const MAX_TOKEN_LENGTH = 220;
const MAX_ALLOWLIST = 20;

function keyEnvironment() {
  return process.env.NODE_ENV === "production" ? "live" : "test";
}

function hashApiKey(token) {
  return crypto.createHash("sha256").update(String(token), "utf8").digest("hex");
}

/**
 * @returns {{ token: string, prefix: string, hash: string }}
 */
function generateApiKey() {
  const prefixBody = crypto
    .randomBytes(12)
    .toString("base64url")
    .replace(/[^A-Za-z0-9]/g, "a")
    .slice(0, 12)
    .padEnd(12, "a");
  const prefix = `slx_${keyEnvironment()}_${prefixBody}`;
  const secret = crypto.randomBytes(32).toString("base64url");
  const token = `${prefix}${secret}`;
  return { token, prefix, hash: hashApiKey(token) };
}

/**
 * @returns {{ prefix: string, token: string } | null}
 */
function parsePresentedKey(headerValue) {
  const raw = String(headerValue || "").trim();
  if (!raw || raw.length > MAX_TOKEN_LENGTH) return null;
  const match = TOKEN_RE.exec(raw);
  if (!match || !PREFIX_RE.test(match[1])) return null;
  return { prefix: match[1], token: raw };
}

function bearerToken(req) {
  const header = req?.headers?.authorization;
  if (typeof header !== "string") return "";
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header.trim());
  return match ? match[1] : "";
}

function normalizeIp(value) {
  let ip = String(value || "").trim();
  if (!ip) return null;
  if (ip.startsWith("::ffff:")) ip = ip.slice("::ffff:".length);
  if (ip === "::1") return "127.0.0.1";
  return net.isIP(ip) ? ip : null;
}

/**
 * @param {unknown} input
 * @returns {string[]}
 */
function parseAllowlist(input) {
  if (input == null || input === "") return [];
  const list = Array.isArray(input)
    ? input
    : String(input).split(/[\s,]+/);
  /** @type {string[]} */
  const ips = [];
  for (const item of list) {
    const text = String(item || "").trim();
    if (!text) continue;
    const ip = normalizeIp(text);
    if (!ip) {
      const error = new Error(`Invalid IP address: ${text}`);
      error.status = 400;
      throw error;
    }
    ips.push(ip);
  }
  const unique = [...new Set(ips)];
  if (unique.length > MAX_ALLOWLIST) {
    const error = new Error(`At most ${MAX_ALLOWLIST} IP addresses are allowed`);
    error.status = 400;
    throw error;
  }
  return unique;
}

function ipAllowed(allowlist, requestIp) {
  const list = Array.isArray(allowlist) ? allowlist : [];
  if (!list.length) return true;
  const ip = normalizeIp(requestIp);
  if (!ip) return false;
  return list.includes(ip);
}

function clampRateLimit(value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 60;
  return Math.min(600, Math.max(10, Math.round(parsed)));
}

const MAX_EXPIRY_MS = 366 * 2 * 24 * 60 * 60 * 1000;

/**
 * @param {{ expiresAt?: unknown, expiresInDays?: unknown }} input
 * @returns {Date | null}
 */
function resolveExpiry(input) {
  const days = input?.expiresInDays;
  if (days === null || days === "never" || days === 0 || days === "0") {
    return null;
  }
  if (days != null && days !== "") {
    const count = Number(days);
    if (!Number.isInteger(count) || count < 1 || count > 732) {
      const error = new Error("Expiry must be between 1 and 732 days, or never");
      error.status = 400;
      throw error;
    }
    return new Date(Date.now() + count * 24 * 60 * 60 * 1000);
  }
  if (input?.expiresAt) {
    const date = new Date(input.expiresAt);
    if (Number.isNaN(date.getTime()) || date.getTime() <= Date.now()) {
      const error = new Error("Expiry must be a future date");
      error.status = 400;
      throw error;
    }
    if (date.getTime() - Date.now() > MAX_EXPIRY_MS) {
      const error = new Error("Expiry cannot be more than two years away");
      error.status = 400;
      throw error;
    }
    return date;
  }
  return new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);
}

function cleanName(value) {
  const name = String(value || "").replace(/[\u0000-\u001F]/g, "").trim();
  if (name.length < 2 || name.length > 80) {
    const error = new Error("Name must be between 2 and 80 characters");
    error.status = 400;
    throw error;
  }
  return name;
}

function cleanDescription(value) {
  const description = String(value || "").replace(/[\u0000-\u001F]/g, "").trim();
  if (description.length > 400) {
    const error = new Error("Description must be 400 characters or fewer");
    error.status = 400;
    throw error;
  }
  return description || null;
}

module.exports = {
  PREFIX_RE,
  generateApiKey,
  hashApiKey,
  parsePresentedKey,
  bearerToken,
  normalizeIp,
  parseAllowlist,
  ipAllowed,
  clampRateLimit,
  resolveExpiry,
  cleanName,
  cleanDescription,
};
