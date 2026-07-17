import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";

function encode(bytes) {
  return Buffer.from(bytes).toString("base64url");
}

function bytes(offset) {
  return Uint8Array.from({ length: 32 }, (_, index) => (index + offset) % 256);
}

function passwordHash(passphrase) {
  return `sha256-token$1$${createHash("sha256").update(passphrase).digest("base64url")}`;
}

const administratorPassphrase = encode(bytes(0));

export const TEST_ONLY_SECRETS = Object.freeze({
  administratorPassphrase,
  administratorPasswordHash: passwordHash(administratorPassphrase),
  sessionSigningKey: encode(bytes(37)),
  invitationToken: encode(bytes(73)),
});
