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
const ADMIN_LOGIN_SESSION_CONTEXT = "chain-reaction:v1:admin-login-session";
const ADMISSION_SESSION_CONTEXT = "chain-reaction:v2:admission-session";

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

async function createCredentialFromSecret(
  kind: CredentialKind,
  secretBytes: Uint8Array,
  key: CryptoKey,
): Promise<Readonly<{ credential: string; verifier: string }>> {
  const secret = encodeBase64Url(secretBytes);
  const unsigned = `${CREDENTIAL_VERSION}.${kind.toLowerCase()}.${secret}`;
  const signature = encodeBase64Url(await hmac(key, `cookie:${unsigned}`));
  const credential = `${unsigned}.${signature}`;
  const verifier = encodeBase64Url(await hmac(key, `lookup:${credential}`));
  return { credential, verifier };
}

async function createRecoverableCredential(
  kind: "ADMIN" | "GUEST",
  context: string,
  clientActionId: string,
  encodedSigningKey: string,
): Promise<Readonly<{ credential: string; verifier: string }> | null> {
  if (clientActionId.length < 1 || clientActionId.length > 128) {
    return null;
  }
  const key = await importSigningKey(encodedSigningKey);
  if (key === null) {
    return null;
  }
  const secretBytes = await hmac(key, `${context}:${clientActionId}`);
  return createCredentialFromSecret(kind, secretBytes, key);
}

export async function createSignedCredential(
  kind: CredentialKind,
  encodedSigningKey: string,
): Promise<Readonly<{ credential: string; verifier: string }> | null> {
  const key = await importSigningKey(encodedSigningKey);
  if (key === null) {
    return null;
  }
  return createCredentialFromSecret(
    kind,
    secureRandomBytes(CREDENTIAL_ENTROPY_BYTES),
    key,
  );
}

export function createAdministratorLoginCredential(
  clientActionId: string,
  encodedSigningKey: string,
): Promise<Readonly<{ credential: string; verifier: string }> | null> {
  return createRecoverableCredential(
    "ADMIN",
    ADMIN_LOGIN_SESSION_CONTEXT,
    clientActionId,
    encodedSigningKey,
  );
}

export function createAdmissionCredential(
  clientActionId: string,
  invitationVerifier: string | null,
  encodedSigningKey: string,
): Promise<Readonly<{ credential: string; verifier: string }> | null> {
  return createRecoverableCredential(
    "GUEST",
    `${ADMISSION_SESSION_CONTEXT}:${invitationVerifier ?? "absent"}`,
    clientActionId,
    encodedSigningKey,
  );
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
