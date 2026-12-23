const bcrypt = require("bcrypt");
const { MAX_PASSWORD_LENGTH } = require("./passwordPolicy");

const MAX_EMAIL_LENGTH = 254;

/**
 * Fixed cost-12 hash so a missing account takes as long as a real compare.
 * The plaintext is not a credential, and a match against this hash is never accepted.
 */
const DUMMY_PASSWORD_HASH =
  "$2b$12$S8MtMUKP8YS/K/dwGZUuguYhbIvtHHFxaS0iJX5/D6aRSwAQLXHtS";

function isBcryptHash(value) {
  return (
    typeof value === "string" &&
    (value.startsWith("$2a$") || value.startsWith("$2b$") || value.startsWith("$2y$"))
  );
}

function hasControlChar(value) {
  return /[\u0000-\u001F\u007F]/.test(value);
}

/**
 * Accept only a normal email/password pair. Oversized values are rejected
 * before bcrypt so a multi-megabyte body cannot stall the event loop.
 */
function readLoginCredentials(body) {
  const email = body?.email;
  const password = body?.password;
  if (typeof email !== "string" || typeof password !== "string") {
    return { ok: false, reason: "required" };
  }
  const normalized = email.trim().toLowerCase();
  if (!normalized || !password) {
    return { ok: false, reason: "required" };
  }
  if (
    normalized.length > MAX_EMAIL_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH ||
    hasControlChar(normalized) ||
    hasControlChar(password)
  ) {
    return {
      ok: false,
      reason: "invalid",
      email: normalized.replace(/[\u0000-\u001F\u007F]/g, "").slice(0, MAX_EMAIL_LENGTH),
    };
  }
  return { ok: true, email: normalized, password };
}

async function passwordMatches(password, passwordHash) {
  const usingStored = isBcryptHash(passwordHash);
  const hash = usingStored ? passwordHash : DUMMY_PASSWORD_HASH;
  let matches = false;
  try {
    matches = await bcrypt.compare(String(password), hash);
  } catch {
    matches = false;
    if (usingStored) {
      try {
        await bcrypt.compare(String(password), DUMMY_PASSWORD_HASH);
      } catch {
        /* still fail closed */
      }
    }
  }
  return usingStored && matches;
}

module.exports = {
  MAX_EMAIL_LENGTH,
  DUMMY_PASSWORD_HASH,
  readLoginCredentials,
  passwordMatches,
};