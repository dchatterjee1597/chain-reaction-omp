export const ADMIN_COOKIE_NAME = "__Host-chain-admin";
export const GUEST_COOKIE_NAME = "__Host-chain-guest";
export const INVITATION_COOKIE_NAME = "__Host-chain-invite";

export const ADMIN_SESSION_MAX_AGE_SECONDS = 12 * 60 * 60;
export const GUEST_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
export const INVITATION_SESSION_MAX_AGE_SECONDS = 15 * 60;

const COOKIE_NAME_PATTERN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u;
const COOKIE_VALUE_PATTERN = /^[\x21-\x3a\x3c-\x7e]*$/u;

export function parseCookies(
  header: string | null,
): ReadonlyMap<string, string> | null {
  const cookies = new Map<string, string>();
  if (header === null || header.trim().length === 0) {
    return cookies;
  }
  for (const segment of header.split(";")) {
    const separator = segment.indexOf("=");
    if (separator < 1) {
      return null;
    }
    const name = segment.slice(0, separator).trim();
    const value = segment.slice(separator + 1).trim();
    if (
      !COOKIE_NAME_PATTERN.test(name) ||
      !COOKIE_VALUE_PATTERN.test(value) ||
      cookies.has(name)
    ) {
      return null;
    }
    cookies.set(name, value);
  }
  return cookies;
}

export function serializeSecureCookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
): string {
  if (
    !COOKIE_NAME_PATTERN.test(name) ||
    !COOKIE_VALUE_PATTERN.test(value) ||
    !Number.isSafeInteger(maxAgeSeconds) ||
    maxAgeSeconds < 1
  ) {
    throw new TypeError("Invalid cookie parameters.");
  }
  return `${name}=${value}; Max-Age=${String(maxAgeSeconds)}; Path=/; Secure; HttpOnly; SameSite=Strict`;
}

export function serializeExpiredCookie(name: string): string {
  if (!COOKIE_NAME_PATTERN.test(name)) {
    throw new TypeError("Invalid cookie name.");
  }
  return `${name}=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; Secure; HttpOnly; SameSite=Strict`;
}
