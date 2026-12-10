const { timingSafeEqualString } = require("../utils/timingSafeEqual");
const { clientIp } = require("../utils/authLogger");
const { resolveUserPermissions } = require("../rbac/permissionService");
const { resolvePartnerAccess } = require("../rbac/partnerAccess");
const { isAgentScope } = require("../rbac/agentScopes");
const {
  runWithActivityActor,
} = require("../lib/activityActorContext");
const store = require("../services/apiKeyStore");
const {
  hashApiKey,
  parsePresentedKey,
  bearerToken,
  normalizeIp,
  ipAllowed,
} = require("../services/apiKeyFormat");

const DUMMY_HASH = "a".repeat(64);
const FAIL_HASH = "b".repeat(64);

const hits = new Map();
const lastTouch = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of hits) {
    if (now - entry.start >= 60_000) hits.delete(key);
  }
}, 60_000).unref?.();

function rejectUnauthorized(res) {
  timingSafeEqualString(DUMMY_HASH, FAIL_HASH);
  return res.status(401).json({ error: "Invalid or expired API key" });
}

function queryHasKey(req) {
  const query = req.query || {};
  return Boolean(query.api_key || query.apiKey || query.key || query.secret);
}

function withinRateLimit(keyId, limit) {
  const now = Date.now();
  let entry = hits.get(keyId);
  if (!entry || now - entry.start >= 60_000) {
    entry = { start: now, count: 0 };
    hits.set(keyId, entry);
  }
  entry.count += 1;
  const retryAfter = Math.ceil((entry.start + 60_000 - now) / 1000);
  return {
    allowed: entry.count <= limit,
    limit,
    remaining: Math.max(0, limit - entry.count),
    retryAfter,
  };
}

function noteUse(keyId, ip) {
  const now = Date.now();
  const previous = lastTouch.get(keyId) || 0;
  if (now - previous < 60_000) return;
  lastTouch.set(keyId, now);
  store.touchLastUsed(keyId, ip).catch(() => {});
}

/**
 * Authenticate /api/v1 with a bearer key. Cookies are ignored so a browser
 * session cannot be used as an agent credential.
 */
async function authenticateApiKey(req, res, next) {
  if (queryHasKey(req)) {
    return res.status(400).json({
      error: "Send the API key in the Authorization header, not the query string.",
    });
  }

  const presented = parsePresentedKey(bearerToken(req));
  if (!presented) return rejectUnauthorized(res);

  let row;
  try {
    row = await store.findActiveByPrefix(presented.prefix);
  } catch (err) {
    return next(err);
  }

  const presentedHash = hashApiKey(presented.token);
  const storedHash = row?.key_hash || FAIL_HASH;
  const hashOk =
    typeof storedHash === "string" &&
    storedHash.length === presentedHash.length &&
    timingSafeEqualString(presentedHash, storedHash);

  if (!row || !hashOk || row.revoked_at) return rejectUnauthorized(res);
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) {
    return rejectUnauthorized(res);
  }
  if (!row.owner_active) return rejectUnauthorized(res);

  const requestIp = normalizeIp(clientIp(req)) || clientIp(req);
  const allowlist = Array.isArray(row.allowed_ips)
    ? row.allowed_ips
    : (() => {
        try {
          return row.allowed_ips ? JSON.parse(row.allowed_ips) : [];
        } catch {
          return [];
        }
      })();
  if (!ipAllowed(allowlist, requestIp)) {
    return res.status(403).json({ error: "API key is not allowed from this address" });
  }

  const limit = Math.min(600, Math.max(10, Number(row.rate_limit_per_minute) || 60));
  const rate = withinRateLimit(Number(row.id), limit);
  res.setHeader("X-RateLimit-Limit", String(rate.limit));
  res.setHeader("X-RateLimit-Remaining", String(rate.remaining));
  if (!rate.allowed) {
    res.setHeader("Retry-After", String(rate.retryAfter));
    return res.status(429).json({ error: "Too many requests. Please slow down." });
  }

  let resolved;
  try {
    resolved = await resolveUserPermissions({
      id: row.owner_user_id,
      role: row.owner_role,
    });
  } catch (err) {
    return next(err);
  }

  const ownerPermissions = new Set(resolved.permissions);
  const rawScopes = Array.isArray(row.scopes)
    ? row.scopes
    : (() => {
        try {
          return row.scopes ? JSON.parse(row.scopes) : [];
        } catch {
          return [];
        }
      })();
  const scopes = (Array.isArray(rawScopes) ? rawScopes : []).filter(
    (scope) => isAgentScope(scope) && ownerPermissions.has(scope)
  );

  req.authMethod = "api_key";
  req.apiKey = {
    id: Number(row.id),
    name: row.name,
    prefix: row.key_prefix,
    scopes,
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
    rateLimitPerMinute: limit,
  };
  req.user = {
    id: Number(row.owner_user_id),
    name: row.owner_name,
    email: row.owner_email,
    role: row.owner_role,
    is_active: row.owner_active,
    token_version: row.owner_token_version ?? 0,
  };
  req.userPermissions = scopes;
  req.userPermissionSet = new Set(scopes);
  req.userGroups = resolved.groups;
  req.partnerAccess = resolvePartnerAccess({
    role: row.owner_role,
    permissions: resolved.permissions,
    groups: resolved.groups,
  });
  req.impersonator = null;

  noteUse(req.apiKey.id, requestIp);

  const actorName = `${row.owner_name} via API key ${row.name}`;
  return runWithActivityActor({ id: req.user.id, name: actorName }, () => next());
}

function requireScope(scope) {
  return (req, res, next) => {
    if (req.authMethod !== "api_key" || !req.apiKey) {
      return res.status(401).json({ error: "Invalid or expired API key" });
    }
    if (!req.userPermissionSet?.has(scope)) {
      return res.status(403).json({
        error: "Insufficient permissions",
        required: scope,
      });
    }
    return next();
  };
}

module.exports = {
  authenticateApiKey,
  requireScope,
};
