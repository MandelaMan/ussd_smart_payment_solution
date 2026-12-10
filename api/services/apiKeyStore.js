const { query } = require("../config/db");
const { generateApiKey } = require("./apiKeyFormat");

function parseJson(value, fallback) {
  if (value == null || value === "") return fallback;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function mapKey(row) {
  if (!row) return null;
  const expiresAt = row.expires_at ? new Date(row.expires_at).toISOString() : null;
  const revokedAt = row.revoked_at ? new Date(row.revoked_at).toISOString() : null;
  let status = "active";
  if (revokedAt) status = "revoked";
  else if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) status = "expired";

  return {
    id: Number(row.id),
    name: row.name,
    description: row.description || null,
    prefix: row.key_prefix,
    ownerUserId: Number(row.owner_user_id),
    ownerName: row.owner_name || null,
    createdBy: row.created_by != null ? Number(row.created_by) : null,
    scopes: parseJson(row.scopes, []),
    allowedIps: parseJson(row.allowed_ips, []),
    rateLimitPerMinute: Number(row.rate_limit_per_minute) || 60,
    expiresAt,
    revokedAt,
    lastUsedAt: row.last_used_at ? new Date(row.last_used_at).toISOString() : null,
    lastUsedIp: row.last_used_ip || null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
    status,
  };
}

const KEY_SELECT = `
  SELECT k.*, owner.name AS owner_name
  FROM api_keys k
  JOIN admin_users owner ON owner.id = k.owner_user_id
`;

async function listKeys({ viewerId, viewerIsAdmin }) {
  const rows = viewerIsAdmin
    ? await query(`${KEY_SELECT} ORDER BY k.created_at DESC, k.id DESC`)
    : await query(
        `${KEY_SELECT}
         WHERE k.owner_user_id = ? OR k.created_by = ?
         ORDER BY k.created_at DESC, k.id DESC`,
        [viewerId, viewerId]
      );
  return rows.map(mapKey);
}

async function getKey(id) {
  const rows = await query(`${KEY_SELECT} WHERE k.id = ? LIMIT 1`, [id]);
  return mapKey(rows[0]);
}

async function findActiveByPrefix(prefix) {
  const rows = await query(
    `SELECT k.*, owner.name AS owner_name, owner.email AS owner_email,
            owner.role AS owner_role, owner.is_active AS owner_active,
            owner.token_version AS owner_token_version
     FROM api_keys k
     JOIN admin_users owner ON owner.id = k.owner_user_id
     WHERE k.key_prefix = ?
     LIMIT 1`,
    [prefix]
  );
  return rows[0] || null;
}

async function insertKey({
  name,
  description,
  ownerUserId,
  createdBy,
  scopes,
  allowedIps,
  rateLimitPerMinute,
  expiresAt,
}) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const generated = generateApiKey();
    try {
      const result = await query(
        `INSERT INTO api_keys
           (name, description, key_prefix, key_hash, owner_user_id, created_by,
            scopes, allowed_ips, rate_limit_per_minute, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          name,
          description,
          generated.prefix,
          generated.hash,
          ownerUserId,
          createdBy,
          JSON.stringify(scopes),
          allowedIps.length ? JSON.stringify(allowedIps) : null,
          rateLimitPerMinute,
          expiresAt,
        ]
      );
      const key = await getKey(result.insertId);
      return { key, secret: generated.token };
    } catch (err) {
      if (err?.code === "ER_DUP_ENTRY") continue;
      throw err;
    }
  }
  const error = new Error("Could not allocate an API key. Try again.");
  error.status = 503;
  throw error;
}

async function revokeKey(id) {
  await query(
    `UPDATE api_keys
     SET revoked_at = COALESCE(revoked_at, NOW())
     WHERE id = ?`,
    [id]
  );
  return getKey(id);
}

async function touchLastUsed(id, ip) {
  await query(
    `UPDATE api_keys
     SET last_used_at = NOW(), last_used_ip = ?
     WHERE id = ?`,
    [ip || null, id]
  );
}

module.exports = {
  mapKey,
  listKeys,
  getKey,
  findActiveByPrefix,
  insertKey,
  revokeKey,
  touchLastUsed,
};
