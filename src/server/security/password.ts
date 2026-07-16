import {
  decodeBase64Url,
  encodeBase64Url,
  encodeUtf8,
  timingSafeEqual,
} from "./encoding";

export const ADMIN_PASSPHRASE_BYTES = 32;
export const ADMIN_PASSPHRASE_CHARACTERS = 43;
export const PASSWORD_HASH_ALGORITHM = "sha256-token";
export const PASSWORD_HASH_VERSION = 1;
export const PASSWORD_HASH_DIGEST_BYTES = 32;

const ADMIN_PASSPHRASE_PATTERN = /^[A-Za-z0-9_-]{43}$/u;

export function isAdministratorPassphrase(value: string): boolean {
  const decoded = ADMIN_PASSPHRASE_PATTERN.test(value)
    ? decodeBase64Url(value)
    : null;
  return (
    decoded?.byteLength === ADMIN_PASSPHRASE_BYTES &&
    encodeBase64Url(decoded) === value
  );
}

async function digestPassphrase(passphrase: string): Promise<Uint8Array> {
  return new Uint8Array(
    await crypto.subtle.digest("SHA-256", encodeUtf8(passphrase)),
  );
}

/** Encodes `sha256-token$1$<32-byte-digest-base64url>`. */
export async function createPasswordHash(passphrase: string): Promise<string> {
  if (!isAdministratorPassphrase(passphrase)) {
    throw new TypeError(
      "Administrator passphrase must be a canonical 32-byte base64url token.",
    );
  }
  const digest = await digestPassphrase(passphrase);
  return [
    PASSWORD_HASH_ALGORITHM,
    String(PASSWORD_HASH_VERSION),
    encodeBase64Url(digest),
  ].join("$");
}

export async function verifyPasswordHash(
  passphrase: string,
  encodedHash: string,
): Promise<boolean> {
  if (!isAdministratorPassphrase(passphrase)) {
    return false;
  }
  const parts = encodedHash.split("$");
  if (parts.length !== 3) {
    return false;
  }
  const [algorithm, versionText, digestText] = parts;
  const expected =
    digestText === undefined ? null : decodeBase64Url(digestText);
  if (
    algorithm !== PASSWORD_HASH_ALGORITHM ||
    versionText !== String(PASSWORD_HASH_VERSION) ||
    expected?.byteLength !== PASSWORD_HASH_DIGEST_BYTES ||
    encodeBase64Url(expected) !== digestText
  ) {
    return false;
  }
  const actual = await digestPassphrase(passphrase);
  return timingSafeEqual(actual, expected);
}
