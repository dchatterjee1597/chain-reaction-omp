/* global TextEncoder, btoa, crypto, process */

const SECRET_BYTES = 32;

function encodeBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/u, "");
}

function secretBytes(value, label) {
  const bytes =
    value?.slice() ?? crypto.getRandomValues(new Uint8Array(SECRET_BYTES));
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== SECRET_BYTES) {
    throw new RangeError(`${label} must contain exactly 32 bytes.`);
  }
  return bytes;
}

async function administratorHash(passphrase) {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(passphrase)),
  );
  return `sha256-token$1$${encodeBase64Url(digest)}`;
}

export async function generateSecretValues(options = {}) {
  const administratorPassphrase = encodeBase64Url(
    secretBytes(
      options.administratorPassphraseBytes,
      "Administrator passphrase",
    ),
  );
  return {
    ADMIN_PASSPHRASE: administratorPassphrase,
    ADMIN_PASSWORD_HASH: await administratorHash(administratorPassphrase),
    SESSION_SIGNING_KEY: encodeBase64Url(
      secretBytes(options.sessionSigningKeyBytes, "Session signing key"),
    ),
    INVITE_TOKEN: encodeBase64Url(
      secretBytes(options.inviteTokenBytes, "Invitation token"),
    ),
  };
}

export function formatSecretOutput(values) {
  return [
    "Generated values (not written to disk):",
    "",
    "OWNER-HELD ADMINISTRATOR CREDENTIAL",
    `ADMIN_PASSPHRASE: ${values.ADMIN_PASSPHRASE}`,
    "Save ADMIN_PASSPHRASE privately in a password manager.",
    "Never place ADMIN_PASSPHRASE in .dev.vars, a Wrangler secret, source control, logs, or application storage.",
    "",
    "WORKER SECRETS",
    `ADMIN_PASSWORD_HASH="${values.ADMIN_PASSWORD_HASH}"`,
    `SESSION_SIGNING_KEY="${values.SESSION_SIGNING_KEY}"`,
    `INVITE_TOKEN="${values.INVITE_TOKEN}"`,
    "",
    "Only ADMIN_PASSWORD_HASH, SESSION_SIGNING_KEY, and INVITE_TOKEN are Worker secrets.",
    "Never upload ADMIN_PASSPHRASE or place it in .dev.vars.",
    "Follow docs/DEPLOYMENT.md for the reviewed, separately approved production provisioning workflow.",
    "This tool performs no provisioning: it does not invoke Wrangler, deploy, write files, or change Cloudflare resources.",
  ].join("\n");
}

async function main() {
  const values = await generateSecretValues();
  process.stdout.write(`${formatSecretOutput(values)}\n`);
}

if (
  typeof process !== "undefined" &&
  process.argv[1]?.replaceAll("\\", "/").endsWith("/generate-secrets.mjs")
) {
  main().catch((error) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : "Secret generation failed."}\n`,
    );
    process.exitCode = 1;
  });
}
