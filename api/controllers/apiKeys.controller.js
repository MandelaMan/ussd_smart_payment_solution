const { query } = require("../config/db");
const {
  isAdministrator,
  resolveUserPermissions,
} = require("../rbac/permissionService");
const {
  AGENT_SCOPES,
  resolveGrantableScopes,
} = require("../rbac/agentScopes");
const { logActivitySafe } = require("../services/activityLogStore");
const store = require("../services/apiKeyStore");
const {
  parseAllowlist,
  clampRateLimit,
  resolveExpiry,
  cleanName,
  cleanDescription,
} = require("../services/apiKeyFormat");

function canSeeKey(req, key) {
  if (!key) return false;
  if (isAdministrator(req.user.role)) return true;
  return key.ownerUserId === Number(req.user.id) || key.createdBy === Number(req.user.id);
}

async function permissionSetFor(user) {
  const resolved = await resolveUserPermissions(user);
  return new Set(resolved.permissions);
}

async function listApiKeys(req, res, next) {
  try {
    const viewerIsAdmin = isAdministrator(req.user.role);
    const keys = await store.listKeys({
      viewerId: req.user.id,
      viewerIsAdmin,
    });
    let owners = [];
    if (viewerIsAdmin) {
      const rows = await query(
        `SELECT id, name, email, role, is_active
         FROM admin_users
         WHERE is_active = 1
         ORDER BY name ASC`
      );
      owners = rows.map((row) => ({
        id: Number(row.id),
        name: row.name,
        email: row.email,
        role: row.role,
      }));
    }
    return res.json({
      keys,
      scopes: AGENT_SCOPES,
      owners,
      canManage: viewerIsAdmin || req.userPermissionSet?.has("api_keys.manage"),
    });
  } catch (err) {
    return next(err);
  }
}

async function loadOwner(ownerUserId) {
  const rows = await query(
    `SELECT id, name, email, role, is_active
     FROM admin_users WHERE id = ? LIMIT 1`,
    [ownerUserId]
  );
  return rows[0] || null;
}

async function createApiKey(req, res, next) {
  try {
    const name = cleanName(req.body?.name);
    const description = cleanDescription(req.body?.description);
    const creatorIsAdmin = isAdministrator(req.user.role);
    const ownerUserId = creatorIsAdmin
      ? Number(req.body?.ownerUserId || req.user.id)
      : Number(req.user.id);
    if (!Number.isInteger(ownerUserId) || ownerUserId <= 0) {
      return res.status(400).json({ error: "Choose a valid key owner" });
    }

    const owner = await loadOwner(ownerUserId);
    if (!owner || !owner.is_active) {
      return res.status(400).json({ error: "Key owner must be an active user" });
    }

    const ownerPermissions = await permissionSetFor(owner);
    const creatorPermissions = creatorIsAdmin
      ? ownerPermissions
      : await permissionSetFor(req.user);
    const granted = resolveGrantableScopes({
      requested: req.body?.scopes,
      ownerPermissions,
      creatorPermissions,
      creatorIsAdmin,
    });
    if (granted.unknown.length) {
      return res.status(400).json({
        error: "One or more scopes cannot be granted to an API key",
        scopes: granted.unknown,
      });
    }
    if (granted.denied.length) {
      return res.status(400).json({
        error: "The key owner does not have every requested scope",
        scopes: granted.denied,
      });
    }
    if (!granted.accepted.length) {
      return res.status(400).json({ error: "Select at least one scope" });
    }

    const allowedIps = parseAllowlist(req.body?.allowedIps);
    const rateLimitPerMinute = clampRateLimit(req.body?.rateLimitPerMinute);
    const expiresAt = resolveExpiry({
      expiresInDays: req.body?.expiresInDays,
      expiresAt: req.body?.expiresAt,
    });

    const created = await store.insertKey({
      name,
      description,
      ownerUserId,
      createdBy: req.user.id,
      scopes: granted.accepted,
      allowedIps,
      rateLimitPerMinute,
      expiresAt,
    });

    await logActivitySafe({
      eventType: "api_key_created",
      title: "API key created",
      message: `${name} (${created.key.prefix})`,
      source: "admin",
      referenceId: String(created.key.id),
      metadata: {
        apiKeyId: created.key.id,
        ownerUserId,
        scopes: granted.accepted,
      },
    });

    return res.status(201).json({
      key: created.key,
      secret: created.secret,
      warning: "Copy this key now. It will not be shown again.",
    });
  } catch (err) {
    return next(err);
  }
}

async function revokeApiKey(req, res, next) {
  try {
    const id = Number(req.params.id);
    const existing = await store.getKey(id);
    if (!existing || !canSeeKey(req, existing)) {
      return res.status(404).json({ error: "API key not found" });
    }
    if (existing.status === "revoked") {
      return res.json({ key: existing });
    }
    const key = await store.revokeKey(id);
    await logActivitySafe({
      eventType: "api_key_revoked",
      title: "API key revoked",
      message: `${key.name} (${key.prefix})`,
      source: "admin",
      referenceId: String(key.id),
      metadata: { apiKeyId: key.id },
    });
    return res.json({ key });
  } catch (err) {
    return next(err);
  }
}

async function rotateApiKey(req, res, next) {
  try {
    const id = Number(req.params.id);
    const existing = await store.getKey(id);
    if (!existing || !canSeeKey(req, existing)) {
      return res.status(404).json({ error: "API key not found" });
    }
    if (existing.status !== "active") {
      return res.status(400).json({ error: "Only active keys can be rotated" });
    }

    const owner = await loadOwner(existing.ownerUserId);
    if (!owner || !owner.is_active) {
      return res.status(400).json({ error: "Key owner must be an active user" });
    }
    const creatorIsAdmin = isAdministrator(req.user.role);
    const ownerPermissions = await permissionSetFor(owner);
    const creatorPermissions = creatorIsAdmin
      ? ownerPermissions
      : await permissionSetFor(req.user);
    const granted = resolveGrantableScopes({
      requested: existing.scopes,
      ownerPermissions,
      creatorPermissions,
      creatorIsAdmin,
    });
    if (!granted.accepted.length) {
      return res.status(400).json({
        error: "This key's scopes are no longer allowed and cannot be rotated",
      });
    }

    const created = await store.insertKey({
      name: existing.name,
      description: existing.description,
      ownerUserId: existing.ownerUserId,
      createdBy: req.user.id,
      scopes: granted.accepted,
      allowedIps: existing.allowedIps || [],
      rateLimitPerMinute: existing.rateLimitPerMinute,
      expiresAt: existing.expiresAt ? new Date(existing.expiresAt) : null,
    });
    await store.revokeKey(id);

    await logActivitySafe({
      eventType: "api_key_rotated",
      title: "API key rotated",
      message: `${existing.name} (${existing.prefix} → ${created.key.prefix})`,
      source: "admin",
      referenceId: String(created.key.id),
      metadata: { previousId: id, apiKeyId: created.key.id },
    });

    return res.status(201).json({
      key: created.key,
      secret: created.secret,
      revokedId: id,
      warning: "Copy this key now. It will not be shown again.",
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listApiKeys,
  createApiKey,
  revokeApiKey,
  rotateApiKey,
};
