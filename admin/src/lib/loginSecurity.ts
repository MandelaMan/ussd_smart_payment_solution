import {
  CONNECTIVITY_ERROR_MESSAGE,
  REQUEST_TIMEOUT_MESSAGE,
  SERVER_UNREACHABLE_MESSAGE,
} from "./connectivity";

const COMPANY_HOST = /(^|\.)sulsolutions\.biz$/i;

const ALLOWED_EXACT = new Set([
  "Email and password are required",
  "Invalid email or password",
  "A valid email address is required",
  "Account temporarily locked due to too many failed login attempts. Try again later.",
  "Too many login attempts. Please try again in 15 minutes.",
  "Too many requests. Please slow down.",
  "Too many recovery requests. Please try again in 15 minutes.",
  "Forbidden",
  "Unsupported media type",
  "Request too large",
  CONNECTIVITY_ERROR_MESSAGE,
  SERVER_UNREACHABLE_MESSAGE,
  REQUEST_TIMEOUT_MESSAGE,
]);

type ReturnLocation = {
  pathname?: string;
  search?: string;
  hash?: string;
} | null;

function pageHostname() {
  if (typeof window === "undefined") return "";
  return window.location.hostname;
}

/** Only same-app paths. Rejects protocol-relative and absolute URLs. */
export function safeReturnPath(from?: ReturnLocation): string {
  const pathname = from?.pathname || "";
  if (!isSafePathname(pathname)) return "/";
  const search = isSafeSuffix(from?.search, "?") ? from?.search || "" : "";
  const hash = isSafeSuffix(from?.hash, "#") ? from?.hash || "" : "";
  const target = `${pathname}${search}${hash}`;
  return target.length > 2048 ? "/" : target;
}

function isSafePathname(pathname: string): boolean {
  if (!pathname.startsWith("/") || pathname.startsWith("//") || pathname.startsWith("/\\")) {
    return false;
  }
  if (pathname.length > 1024) return false;
  if (pathname.includes("\\") || pathname.includes("://") || pathname.includes("\0")) {
    return false;
  }
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  if (
    !decoded.startsWith("/") ||
    decoded.startsWith("//") ||
    decoded.includes("\\") ||
    decoded.includes("://") ||
    decoded.includes("\0")
  ) {
    return false;
  }
  if (decoded === "/login" || decoded.startsWith("/login/")) return false;
  return true;
}

function isSafeSuffix(value: string | undefined, marker: "?" | "#"): boolean {
  if (!value || !value.startsWith(marker)) return false;
  if (value.length > 1024) return false;
  if (value.includes("\\") || value.includes("\0")) return false;
  try {
    decodeURIComponent(value);
  } catch {
    return false;
  }
  return true;
}

/** https links on this host or sulsolutions.biz. Local http only while developing locally. */
export function safeLoginHref(url: string): string | null {
  if (!url || url.length > 2048) return null;
  let parsed: URL;
  try {
    const base = typeof window === "undefined" ? "https://app.sulsolutions.biz" : window.location.origin;
    parsed = new URL(url, base);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname;
  const pageHost = pageHostname();
  const localPage = pageHost === "localhost" || pageHost === "127.0.0.1";
  const localTarget = host === "localhost" || host === "127.0.0.1";
  if (parsed.protocol === "https:" && (COMPANY_HOST.test(host) || (pageHost && host === pageHost))) {
    return parsed.href;
  }
  if (
    localPage &&
    localTarget &&
    (parsed.protocol === "http:" || parsed.protocol === "https:")
  ) {
    return parsed.href;
  }
  return null;
}

function cleanServerText(value: string): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 300);
}

function isRecoveryMailError(message: string): boolean {
  const match = message.match(
    /^Unable to send the reset email\. Please email ([^\s<>"]+) directly\.$/
  );
  if (!match) return false;
  const address = match[1];
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) && !address.includes("://");
}

function isStagingNotice(message: string): boolean {
  const prefix = "Navigate to ";
  if (!message.startsWith(prefix)) return false;
  const url = message.slice(prefix.length).trim();
  return message === `${prefix}${url}` && Boolean(safeLoginHref(url));
}

export function acceptLoginNotice(message: string, appUrl: string): { message: string; appUrl: string } | null {
  const text = cleanServerText(message);
  const href = safeLoginHref(appUrl);
  if (!text || !href || !text.includes(appUrl)) return null;
  return { message: text, appUrl };
}

/** Show a known auth message. Anything else becomes the fallback so the page cannot echo a leak. */
export function publicAuthError(err: unknown, secret: string, fallback: string): string {
  const raw = err instanceof Error ? err.message : "";
  const cleaned = cleanServerText(raw);
  if (!cleaned) return fallback;
  if (secret && secret.length >= 4 && cleaned.includes(secret)) return fallback;
  if (ALLOWED_EXACT.has(cleaned) || isRecoveryMailError(cleaned) || isStagingNotice(cleaned)) {
    return cleaned;
  }
  return fallback;
}
