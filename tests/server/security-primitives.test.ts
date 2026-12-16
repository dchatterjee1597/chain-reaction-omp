import { describe, expect, it } from "vitest";

import {
  formatSecretOutput,
  generateSecretValues,
} from "../../scripts/generate-secrets.mjs";
import {
  ADMIN_COOKIE_NAME,
  ADMIN_SESSION_MAX_AGE_SECONDS,
  GUEST_COOKIE_NAME,
  GUEST_SESSION_MAX_AGE_SECONDS,
  INVITATION_COOKIE_NAME,
  INVITATION_SESSION_MAX_AGE_SECONDS,
  parseCookies,
  serializeExpiredCookie,
  serializeSecureCookie,
} from "../../src/server/security/cookies";
import {
  createAdministratorLoginCredential,
  createAdmissionCredential,
  createSignedCredential,
  safelyEqualSecret,
  verifySignedCredential,
} from "../../src/server/security/credentials";
import { encodeBase64Url } from "../../src/server/security/encoding";
import {
  createPasswordHash,
  verifyPasswordHash,
} from "../../src/server/security/password";
import { normalizeUsername } from "../../src/server/room/usernames";

const SIGNING_KEY = encodeBase64Url(new Uint8Array(32).fill(7));
const ADMIN_PASSPHRASE = encodeBase64Url(new Uint8Array(32).fill(3));

describe("Milestone 3 security primitives", () => {
  it("trims, NFKC-normalizes, and case-folds usernames", () => {
    expect(normalizeUsername("  Ａlice  ")).toEqual({
      username: "Alice",
      usernameKey: "alice",
    });
  });

  it("accepts exactly one and twenty visible Unicode characters", () => {
    expect(normalizeUsername("A")).toEqual({
      username: "A",
      usernameKey: "a",
    });
    expect(normalizeUsername("😀".repeat(20))?.username).toBe("😀".repeat(20));
  });

  it("rejects empty and over-length usernames", () => {
    expect(normalizeUsername("   ")).toBeNull();
    expect(normalizeUsername("a".repeat(21))).toBeNull();
  });

  it("rejects control, format, surrogate, and bidirectional-control characters", () => {
    expect(normalizeUsername("bad\u0000name")).toBeNull();
    expect(normalizeUsername("bad\u200bname")).toBeNull();
    expect(normalizeUsername("bad\u202ename")).toBeNull();
    expect(
      normalizeUsername(`bad${String.fromCharCode(0xd800)}name`),
    ).toBeNull();
  });

  it("generates and verifies the versioned SHA-256 administrator credential format", async () => {
    const hash = await createPasswordHash(ADMIN_PASSPHRASE);

    expect(hash).toMatch(/^sha256-token\$1\$[A-Za-z0-9_-]{43}$/u);
    await expect(verifyPasswordHash(ADMIN_PASSPHRASE, hash)).resolves.toBe(
      true,
    );
    await expect(
      verifyPasswordHash(encodeBase64Url(new Uint8Array(32).fill(4)), hash),
    ).resolves.toBe(false);
  });

  it("rejects short credentials and malformed or unsupported records generically", async () => {
    await expect(verifyPasswordHash("anything", "not-a-hash")).resolves.toBe(
      false,
    );
    await expect(
      verifyPasswordHash(
        ADMIN_PASSPHRASE,
        "sha256-token$9$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      ),
    ).resolves.toBe(false);
    await expect(createPasswordHash("memorable password")).rejects.toThrow(
      TypeError,
    );
  });

  it("creates 256-bit opaque signed credentials and rejects tampering", async () => {
    const created = await createSignedCredential("GUEST", SIGNING_KEY);
    expect(created).not.toBeNull();
    if (created === null) {
      throw new Error("Credential generation failed.");
    }
    expect(created.credential.split(".")[2]).toHaveLength(43);
    await expect(
      verifySignedCredential(created.credential, "GUEST", SIGNING_KEY),
    ).resolves.toBe(created.verifier);
    const credentialParts = created.credential.split(".");
    const signature = credentialParts[3];
    if (signature === undefined) {
      throw new Error("Credential signature was missing.");
    }
    const tamperedSignature = `${signature.startsWith("A") ? "B" : "A"}${signature.slice(1)}`;
    const tampered = `${credentialParts.slice(0, 3).join(".")}.${tamperedSignature}`;
    await expect(
      verifySignedCredential(tampered, "GUEST", SIGNING_KEY),
    ).resolves.toBeNull();
    await expect(
      verifySignedCredential(created.credential, "ADMIN", SIGNING_KEY),
    ).resolves.toBeNull();
  });

  it("derives stable, domain-separated retry credentials without using the action ID as the secret", async () => {
    const actionId = "retry-action-id";
    const repeatedActionId = "different-retry-action-id";
    const [admin, adminReplay, admission, anotherAdmin] = await Promise.all([
      createAdministratorLoginCredential(actionId, SIGNING_KEY),
      createAdministratorLoginCredential(actionId, SIGNING_KEY),
      createAdmissionCredential(actionId, "invite-session", SIGNING_KEY),
      createAdministratorLoginCredential(repeatedActionId, SIGNING_KEY),
    ]);

    expect(admin).not.toBeNull();
    expect(adminReplay).toEqual(admin);
    expect(admission).not.toBeNull();
    expect(admission).not.toEqual(admin);
    expect(anotherAdmin).not.toEqual(admin);
    expect(admin?.credential).not.toContain(actionId);
    expect(admin?.credential.split(".")[2]).toHaveLength(43);
    await expect(
      verifySignedCredential(admin?.credential ?? "", "ADMIN", SIGNING_KEY),
    ).resolves.toBe(admin?.verifier);
    await expect(
      verifySignedCredential(admission?.credential ?? "", "GUEST", SIGNING_KEY),
    ).resolves.toBe(admission?.verifier);
  });

  it("compares invitation secrets without depending on ordinary equality", async () => {
    await expect(safelyEqualSecret("same", "same")).resolves.toBe(true);
    await expect(safelyEqualSecret("same", "different")).resolves.toBe(false);
  });

  it("centralizes strict cookie parsing and rejects duplicates or malformed pairs", () => {
    expect(parseCookies("a=one; b=two")).toEqual(
      new Map([
        ["a", "one"],
        ["b", "two"],
      ]),
    );
    expect(parseCookies("a=one; a=two")).toBeNull();
    expect(parseCookies("missing-separator")).toBeNull();
    expect(parseCookies("bad name=value")).toBeNull();
  });

  it.each([
    [ADMIN_COOKIE_NAME, ADMIN_SESSION_MAX_AGE_SECONDS],
    [GUEST_COOKIE_NAME, GUEST_SESSION_MAX_AGE_SECONDS],
    [INVITATION_COOKIE_NAME, INVITATION_SESSION_MAX_AGE_SECONDS],
  ])("serializes exact secure attributes for %s", (name, maxAge) => {
    expect(serializeSecureCookie(name, "v1.value", maxAge)).toBe(
      `${name}=v1.value; Max-Age=${String(maxAge)}; Path=/; Secure; HttpOnly; SameSite=Strict`,
    );
  });

  it("expires cookies without a Domain attribute", () => {
    const cookie = serializeExpiredCookie(ADMIN_COOKIE_NAME);
    expect(cookie).toContain("Max-Age=0");
    expect(cookie).toContain("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
    expect(cookie).not.toContain("Domain=");
  });

  it("formats generator output without writing secrets or invoking deployment tools", async () => {
    const values = await generateSecretValues({
      administratorPassphraseBytes: new Uint8Array(32).fill(9),
      sessionSigningKeyBytes: new Uint8Array(32).fill(10),
      inviteTokenBytes: new Uint8Array(32).fill(11),
    });
    const output = formatSecretOutput(values);

    expect(values.ADMIN_PASSPHRASE).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(values.ADMIN_PASSWORD_HASH).toMatch(
      /^sha256-token\$1\$[A-Za-z0-9_-]{43}$/u,
    );
    expect(values.SESSION_SIGNING_KEY).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(values.INVITE_TOKEN).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(output).toContain("not written to disk");
    expect(output).toContain("OWNER-HELD ADMINISTRATOR CREDENTIAL");
    expect(output).toContain(`ADMIN_PASSPHRASE: ${values.ADMIN_PASSPHRASE}`);
    expect(output).toContain("Save ADMIN_PASSPHRASE privately");
    expect(output).toContain("Never place ADMIN_PASSPHRASE in .dev.vars");
    expect(output).toContain("WORKER SECRETS");
    expect(output).toContain(
      "Only ADMIN_PASSWORD_HASH, SESSION_SIGNING_KEY, and INVITE_TOKEN are Worker secrets",
    );
    expect(output).toContain("Follow docs/DEPLOYMENT.md");
    expect(output).toContain("performs no provisioning");
    expect(output).not.toContain("wrangler secret put");
    expect(output).toContain("ADMIN_PASSWORD_HASH=");
  });
});
