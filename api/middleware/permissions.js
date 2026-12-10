const {
  resolveUserPermissions,
  isAdministrator,
} = require("../rbac/permissionService");

/**
 * Resolve permissions once per request and attach to req.
 */
async function attachPermissions(req, res, next) {
  try {
    if (!req.user) {
      return res.status(401).json({ error: "Authentication required" });
    }
    if (req.userPermissionSet) return next();

    const resolved = await resolveUserPermissions(req.user);
    req.userPermissions = resolved.permissions;
    req.userPermissionSet = new Set(resolved.permissions);
    req.permissionSources = resolved.sources;
    req.userGroups = resolved.groups;
    return next();
  } catch (err) {
    return next(err);
  }
}

async function ensureReqPermissionSet(req) {
  if (req.userPermissionSet instanceof Set) return req.userPermissionSet;
  const resolved = await resolveUserPermissions(req.user);
  req.userPermissions = resolved.permissions;
  req.userPermissionSet = new Set(resolved.permissions);
  req.permissionSources = resolved.sources;
  req.userGroups = resolved.groups;
  return req.userPermissionSet;
}

/**
 * Cookie administrators bypass permission lists.
 * API keys never do — a key owned by an administrator is limited to its scopes.
 */
function unconstrainedAdmin(req) {
  if (!req?.user) return false;
  if (req.authMethod === "api_key") return false;
  return isAdministrator(req.user.role);
}

/**
 * True when the authenticated user may perform `key`.
 * Administrators always pass; other users need the key on this request.
 * API-key calls are scoped even when the key owner is an administrator.
 */
function hasReqPermission(req, key) {
  if (!req?.user || !key) return false;
  if (unconstrainedAdmin(req)) return true;
  if (req.userPermissionSet instanceof Set) {
    return req.userPermissionSet.has(key);
  }
  if (Array.isArray(req.userPermissions)) {
    return req.userPermissions.includes(key);
  }
  return false;
}

/**
 * Require at least one of the given permission keys.
 */
function requirePermission(...keys) {
  const required = keys.filter(Boolean);
  return async (req, res, next) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Authentication required" });
      }
      if (!required.length) return next();
      if (unconstrainedAdmin(req)) return next();

      const set = await ensureReqPermissionSet(req);
      const ok = required.some((k) => set.has(k));
      if (!ok) {
        return res.status(403).json({
          error: "Insufficient permissions",
          required: required.length === 1 ? required[0] : required,
        });
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

function requireAllPermissions(...keys) {
  const required = keys.filter(Boolean);
  return async (req, res, next) => {
    try {
      if (!req.user) {
        return res.status(401).json({ error: "Authentication required" });
      }
      if (unconstrainedAdmin(req)) return next();
      const set = await ensureReqPermissionSet(req);
      for (const key of required) {
        if (!set.has(key)) {
          return res.status(403).json({
            error: "Insufficient permissions",
            required: key,
          });
        }
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

/** Administrator system role only (not merely holding admin-like permissions). */
function requireAdministrator(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: "Authentication required" });
  }
  if (req.authMethod === "api_key" || !isAdministrator(req.user.role)) {
    return res.status(403).json({ error: "Administrator role required" });
  }
  return next();
}

module.exports = {
  attachPermissions,
  ensureReqPermissionSet,
  hasReqPermission,
  requirePermission,
  requireAllPermissions,
  requireAdministrator,
};
