import {
  decodeBase64Url,
  encodeBase64Url,
  encodeUtf8,
  secureRandomBytes,
  timingSafeEqual,
} from "./encoding";

export type CredentialKind = "ADMIN" | "GUEST" | "INVITATION";

const CREDENTIAL_VERSION = "v1";
const CREDENTIAL_ENTROPY_BYTES = 32;
const SIGNING_KEY_MINIMUM_BYTES = 32;

async function importSigningKey(encodedKey: string): Promise<CryptoKey | null> {
  const keyBytes = decodeBase64Url(encodedKey);
  if (keyBytes === null || keyBytes.byteLength < SIGNING_KEY_MINIMUM_BYTES) {
    return null;
  }
  return crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

async function hmac(key: CryptoKey, value: string): Promise<Uint8Array> {
  return new Uint8Array(
    await crypto.subtle.sign("HMAC", key, encodeUtf8(value)),
  );
}

export async function createSignedCredential(
  kind: CredentialKind,
  encodedSigningKey: string,
): Promise<Readonly<{ credential: string; verifier: string }> | null> {
  const key = await importSigningKey(encodedSigningKey);
  if (key === null) {
    return null;
  }
  const secret = encodeBase64Url(secureRandomBytes(CREDENTIAL_ENTROPY_BYTES));
  const unsigned = `${CREDENTIAL_VERSION}.${kind.toLowerCase()}.${secret}`;
  const signature = encodeBase64Url(await hmac(key, `cookie:${unsigned}`));
  const credential = `${unsigned}.${signature}`;
  const verifier = encodeBase64Url(await hmac(key, `lookup:${credential}`));
  return { credential, verifier };
}

export async function verifySignedCredential(
  credential: string,
  expectedKind: CredentialKind,
  encodedSigningKey: string,
): Promise<string | null> {
  const parts = credential.split(".");
  if (parts.length !== 4) {
    return null;
  }
  const [version, kind, secretText, signatureText] = parts;
  const secret = secretText === undefined ? null : decodeBase64Url(secretText);
  const signature =
    signatureText === undefined ? null : decodeBase64Url(signatureText);
  if (
    version !== CREDENTIAL_VERSION ||
    kind !== expectedKind.toLowerCase() ||
    secret?.byteLength !== CREDENTIAL_ENTROPY_BYTES ||
    signature?.byteLength !== 32
  ) {
    return null;
  }
  const key = await importSigningKey(encodedSigningKey);
  if (key === null) {
    return null;
  }
  const unsigned = `${version}.${kind}.${secretText ?? ""}`;
  const expectedSignature = await hmac(key, `cookie:${unsigned}`);
  if (!timingSafeEqual(signature, expectedSignature)) {
    return null;
  }
  return encodeBase64Url(await hmac(key, `lookup:${credential}`));
}

export async function safelyEqualSecret(
  supplied: string,
  expected: string,
): Promise<boolean> {
  const [left, right] = await Promise.all([
    crypto.subtle.digest("SHA-256", encodeUtf8(supplied)),
    crypto.subtle.digest("SHA-256", encodeUtf8(expected)),
  ]);
  return timingSafeEqual(left, right);
}

export async function derivePrivacyKey(
  networkValue: string | null,
  encodedSigningKey: string,
): Promise<string | null> {
  const key = await importSigningKey(encodedSigningKey);
  if (key === null) {
    return null;
  }
  const value =
    networkValue === null || networkValue.length === 0
      ? "network-unavailable"
      : networkValue;
  return encodeBase64Url(await hmac(key, `network:v1:${value}`));
}
