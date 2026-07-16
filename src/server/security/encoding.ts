const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/u;

export function encodeUtf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
}

export function decodeBase64Url(value: string): Uint8Array | null {
  if (!BASE64URL_PATTERN.test(value)) {
    return null;
  }
  const remainder = value.length % 4;
  if (remainder === 1) {
    return null;
  }
  const padded =
    value.replaceAll("-", "+").replaceAll("_", "/") +
    (remainder === 0 ? "" : "=".repeat(4 - remainder));
  try {
    const binary = atob(padded);
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

export function secureRandomBytes(length: number): Uint8Array {
  if (!Number.isSafeInteger(length) || length < 1 || length > 65_536) {
    throw new RangeError("Invalid secure random byte length.");
  }
  return crypto.getRandomValues(new Uint8Array(length));
}

export function timingSafeEqual(
  left: ArrayBuffer | ArrayBufferView,
  right: ArrayBuffer | ArrayBufferView,
): boolean {
  const leftLength = ArrayBuffer.isView(left)
    ? left.byteLength
    : left.byteLength;
  const rightLength = ArrayBuffer.isView(right)
    ? right.byteLength
    : right.byteLength;
  return (
    leftLength === rightLength && crypto.subtle.timingSafeEqual(left, right)
  );
}
