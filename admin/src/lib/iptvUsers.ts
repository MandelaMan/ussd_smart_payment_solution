/**
 * Real Apartonet IPTV accounts use the CRM customer number as the Startlyx
 * username (e.g. ET-H101, AZE-TGA-401A). Everything else is a test/lab account.
 */

/** Live customer numbers look like POP[-BUILDING]-UNIT (hyphenated, letter-led). */
export function looksLikeCustomerNumber(
  username: string | null | undefined
): boolean {
  const raw = String(username || "").trim().toUpperCase();
  if (!raw) return false;
  // Ignore cancel-archive suffix if present
  const live = raw.replace(/-CXL-\d+$/i, "");
  if (/^IPTVTEST\b/.test(live)) return false;
  // POP[-BUILDING]-UNIT or POP[-BUILDING]-SHP-LOC — must include a digit
  // so names like POC-LAB / LEONTESTER are not treated as account numbers.
  if (!/\d/.test(live)) return false;
  return /^[A-Z]{2,}(-[A-Z0-9]+){1,4}$/.test(live);
}

export function isIptvTestUser(user: {
  username?: string | null;
  email?: string | null;
}): boolean {
  return !looksLikeCustomerNumber(user.username);
}

export function isIptvRealUser(user: {
  username?: string | null;
  email?: string | null;
}): boolean {
  return looksLikeCustomerNumber(user.username);
}
