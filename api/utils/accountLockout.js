const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 30;
const LOCKOUT_MS = LOCKOUT_MINUTES * 60 * 1000;
const UNKNOWN_ATTEMPT_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_UNKNOWN_KEYS = 5000;

const PUBLIC_LOCKOUT_ERROR =
  "Account temporarily locked due to too many failed login attempts. Try again later.";

/** Failures for emails that are not an active account, so responses match real lockouts. */
const unknownAttempts = new Map();

function isAccountLocked(user) {
  if (!user?.locked_until) return false;
  return new Date(user.locked_until).getTime() > Date.now();
}

function lockoutMessage(user) {
  const until = user?.locked_until
    ? new Date(user.locked_until).toISOString()
    : null;
  return {
    error: PUBLIC_LOCKOUT_ERROR,
    lockedUntil: until,
  };
}

/** Unauthenticated login response. No unlock timestamp, so missing and real accounts match. */
function publicLockoutResponse() {
  return { error: PUBLIC_LOCKOUT_ERROR };
}

function unknownKey(email) {
  return String(email || "").trim().toLowerCase();
}

function pruneUnknownAttempts(now) {
  for (const [key, entry] of unknownAttempts) {
    if (now - entry.seenAt >= UNKNOWN_ATTEMPT_TTL_MS) unknownAttempts.delete(key);
  }
  if (unknownAttempts.size <= MAX_UNKNOWN_KEYS) return;
  const overflow = unknownAttempts.size - MAX_UNKNOWN_KEYS;
  const keys = unknownAttempts.keys();
  for (let i = 0; i < overflow; i += 1) {
    const next = keys.next();
    if (next.done) break;
    unknownAttempts.delete(next.value);
  }
}

function isUnknownLoginLocked(email, now = Date.now()) {
  const entry = unknownAttempts.get(unknownKey(email));
  if (!entry) return false;
  return entry.lockedUntil > now;
}

function noteUnknownLoginFailure(email, now = Date.now()) {
  pruneUnknownAttempts(now);
  const key = unknownKey(email);
  const entry = unknownAttempts.get(key) || { count: 0, lockedUntil: 0, seenAt: now };
  entry.seenAt = now;
  if (entry.lockedUntil > now) {
    unknownAttempts.set(key, entry);
    return true;
  }
  entry.count += 1;
  if (entry.count >= MAX_FAILED_ATTEMPTS) {
    entry.lockedUntil = now + LOCKOUT_MS;
  }
  unknownAttempts.set(key, entry);
  return entry.lockedUntil > now;
}

function resetUnknownLoginAttempts() {
  unknownAttempts.clear();
}

module.exports = {
  MAX_FAILED_ATTEMPTS,
  LOCKOUT_MINUTES,
  PUBLIC_LOCKOUT_ERROR,
  isAccountLocked,
  lockoutMessage,
  publicLockoutResponse,
  isUnknownLoginLocked,
  noteUnknownLoginFailure,
  resetUnknownLoginAttempts,
};
