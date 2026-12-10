const { query } = require("../config/db");
const {
  CANONICAL_ADMIN_EMAIL,
  resolveAdminEmail,
} = require("./canonicalAdminAccount");

const DEFAULT_PRODUCTION_ORIGIN = "https://app.sulsolutions.biz";

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function stagingStaffGateEnabled() {
  const flag = String(process.env.STAGING_STAFF_LOGIN || "").trim().toLowerCase();
  return flag === "admin-only" || flag === "true" || flag === "1";
}

function productionAppOrigin() {
  const raw = String(process.env.PRODUCTION_APP_ORIGIN || DEFAULT_PRODUCTION_ORIGIN)
    .trim()
    .replace(/\/$/, "");
  return raw || DEFAULT_PRODUCTION_ORIGIN;
}

function productionLoginUrl() {
  return `${productionAppOrigin()}/admin/login`;
}

function allowedStagingEmails() {
  return [...new Set([CANONICAL_ADMIN_EMAIL, resolveAdminEmail()].map(normalizeEmail).filter(Boolean))];
}

function isStagingAdmin(user) {
  return allowedStagingEmails().includes(normalizeEmail(user?.email));
}

function stagingStaffMessage() {
  return `Navigate to ${productionLoginUrl()}`;
}

/**
 * When the staging gate is on, everyone except the administrator is blocked.
 * Returns null when the user may continue.
 */
function stagingStaffBlock(user) {
  if (!stagingStaffGateEnabled()) return null;
  if (isStagingAdmin(user)) return null;
  return {
    status: 403,
    body: {
      error: stagingStaffMessage(),
      code: "use_production",
      appUrl: productionLoginUrl(),
    },
  };
}

function loginNotice() {
  if (!stagingStaffGateEnabled()) {
    return { restricted: false };
  }
  return {
    restricted: true,
    message: stagingStaffMessage(),
    appUrl: productionLoginUrl(),
  };
}

/**
 * End every staging session except the administrator. Safe to run on each boot.
 */
async function revokeStagingStaffSessions() {
  if (!stagingStaffGateEnabled()) return { revoked: 0, bumped: 0 };
  const emails = allowedStagingEmails();
  const placeholders = emails.map(() => "?").join(", ");
  const sessions = await query(
    `UPDATE admin_sessions s
     INNER JOIN admin_users u ON u.id = s.user_id
     SET s.revoked_at = NOW()
     WHERE s.revoked_at IS NULL
       AND LOWER(u.email) NOT IN (${placeholders})`,
    emails
  );
  const users = await query(
    `UPDATE admin_users
     SET token_version = token_version + 1
     WHERE LOWER(email) NOT IN (${placeholders})`,
    emails
  );
  return {
    revoked: Number(sessions?.affectedRows || 0),
    bumped: Number(users?.affectedRows || 0),
  };
}

module.exports = {
  stagingStaffGateEnabled,
  productionAppOrigin,
  productionLoginUrl,
  isStagingAdmin,
  stagingStaffBlock,
  loginNotice,
  revokeStagingStaffSessions,
};
