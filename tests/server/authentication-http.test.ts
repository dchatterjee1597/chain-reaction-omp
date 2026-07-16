import { env } from "cloudflare:workers";
import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";

import worker from "../../src/server/worker";
import { createPasswordHash } from "../../src/server/security/password";
import { encodeBase64Url } from "../../src/server/security/encoding";

const ORIGIN = "https://example.com";
const PASSPHRASE = encodeBase64Url(new Uint8Array(32).fill(12));
const INVITE_TOKEN = "invite-token-with-more-than-thirty-two-characters";
const SIGNING_KEY = encodeBase64Url(new Uint8Array(32).fill(41));

let passwordHash = "";
let roomCounter = 0;

type TestEnvironment = Env & Readonly<{ roomName: string }>;

beforeAll(async () => {
  passwordHash = await createPasswordHash(PASSPHRASE);
});

function createEnvironment(overrides: Partial<Env> = {}): TestEnvironment {
  roomCounter += 1;
  const roomName = `m3-http-${String(roomCounter)}`;
  const namespace = {
    getByName: () => env.GAME_ROOM.getByName(roomName),
  } as unknown as Env["GAME_ROOM"];
  const assets = {
    fetch: () =>
      Promise.resolve(
        new Response(
          '<!doctype html><title>Private game</title><link rel="stylesheet" href="/assets/app.css"><script type="module" src="/assets/app.js"></script>',
          { headers: { "Content-Type": "text/html; charset=utf-8" } },
        ),
      ),
  } as unknown as Fetcher;
  return {
    ASSETS: assets,
    GAME_ROOM: namespace,
    ADMIN_PASSWORD_HASH: passwordHash,
    SESSION_SIGNING_KEY: SIGNING_KEY,
    INVITE_TOKEN,
    ...overrides,
    roomName,
  };
}

function cookiePair(response: Response): string {
  const value = response.headers.get("Set-Cookie");
  if (value === null) {
    throw new Error("Expected a response cookie.");
  }
  return value.split(";", 1)[0] ?? "";
}

function combineCookies(...cookies: (string | null)[]): string {
  return cookies
    .filter((cookie): cookie is string => cookie !== null)
    .join("; ");
}

async function fetchWorker(
  testEnv: TestEnvironment,
  path: string,
  init?: RequestInit,
): Promise<Response> {
  return worker.fetch(new Request(`${ORIGIN}${path}`, init) as never, testEnv);
}

async function post(
  testEnv: TestEnvironment,
  path: string,
  body: unknown,
  cookie: string | null = null,
  origin = ORIGIN,
): Promise<Response> {
  const headers = new Headers({
    "Content-Type": "application/json",
    Origin: origin,
    "CF-Connecting-IP": "203.0.113.22",
  });
  if (cookie !== null) {
    headers.set("Cookie", cookie);
  }
  return fetchWorker(testEnv, path, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

async function loginAdmin(
  testEnv: TestEnvironment,
): Promise<Readonly<{ cookie: string; participantId: string }>> {
  const login = await post(testEnv, "/api/admin/login", {
    passphrase: PASSPHRASE,
  });
  expect(login.status).toBe(200);
  const cookie = cookiePair(login);
  const session = await fetchWorker(testEnv, "/api/session", {
    headers: { Cookie: cookie },
  });
  const body = await session.json<{
    category: string;
    participant?: { id: string };
  }>();
  if (body.category !== "ADMIN" || body.participant === undefined) {
    throw new Error("Administrator session was not restored.");
  }
  return { cookie, participantId: body.participant.id };
}

async function connectAdmin(
  testEnv: TestEnvironment,
  participantId: string,
): Promise<void> {
  const result = await env.GAME_ROOM.getByName(testEnv.roomName).executeCommand(
    {
      type: "SET_PARTICIPANT_CONNECTION",
      clientActionId: `connect-admin-${crypto.randomUUID()}`,
      actor: { type: "SYSTEM" },
      participantId,
      connected: true,
    },
  );
  expect(result.status).toBe("APPLIED");
}

async function exchangeInvite(testEnv: TestEnvironment): Promise<string> {
  const response = await fetchWorker(
    testEnv,
    `/join/${encodeURIComponent(INVITE_TOKEN)}`,
  );
  expect(response.status).toBe(303);
  expect(response.headers.get("Location")).toBe("/join");
  return cookiePair(response);
}

async function submitPending(
  testEnv: TestEnvironment,
  invitationCookie: string,
  username = "Guest One",
  guestCookie: string | null = null,
): Promise<Readonly<{ response: Response; guestCookie: string }>> {
  const response = await post(
    testEnv,
    "/api/admissions",
    { clientActionId: crypto.randomUUID(), username },
    combineCookies(invitationCookie, guestCookie),
  );
  return {
    response,
    guestCookie:
      response.headers.get("Set-Cookie") === null
        ? (guestCookie ?? "")
        : cookiePair(response),
  };
}

describe("Milestone 3 Worker authentication and admission", () => {
  it("creates a durable administrator identity and exact 12-hour cookie without marking presence", async () => {
    const testEnv = createEnvironment();
    const login = await post(testEnv, "/api/admin/login", {
      passphrase: PASSPHRASE,
    });

    expect(login.status).toBe(200);
    expect(login.headers.get("Cache-Control")).toBe("no-store");
    expect(login.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(login.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; frame-ancestors 'none'",
    );
    expect(login.headers.get("Set-Cookie")).toMatch(
      /^__Host-chain-admin=.*; Max-Age=43200; Path=\/; Secure; HttpOnly; SameSite=Strict$/u,
    );
    const state = await env.GAME_ROOM.getByName(
      testEnv.roomName,
    ).getAuthoritativeState();
    expect(state.status).toBe("AVAILABLE");
    if (state.status === "AVAILABLE") {
      expect(state.aggregate.room.adminConnected).toBe(false);
      expect(state.aggregate.room.participants).toHaveLength(1);
    }
  });

  it("uses one generic response for wrong passwords and invalid configured hashes", async () => {
    const wrongEnv = createEnvironment();
    const invalidHashEnv = createEnvironment({
      ADMIN_PASSWORD_HASH: "invalid",
    });
    const wrong = await post(wrongEnv, "/api/admin/login", {
      passphrase: "wrong",
    });
    const invalidHash = await post(invalidHashEnv, "/api/admin/login", {
      passphrase: "wrong",
    });

    expect(wrong.status).toBe(401);
    expect(invalidHash.status).toBe(401);
    expect(await wrong.json()).toEqual(await invalidHash.json());
    await expect(wrong.json()).rejects.toThrow();
  });

  it("persists administrator login rate limiting and allows attempts after expiry", async () => {
    const testEnv = createEnvironment();
    let response: Response | null = null;
    for (let index = 0; index < 6; index += 1) {
      response = await post(testEnv, "/api/admin/login", {
        passphrase: "wrong",
      });
    }
    expect(response?.status).toBe(429);
    expect(response?.headers.get("Retry-After")).toBe("900");

    const stub = env.GAME_ROOM.getByName(testEnv.roomName);
    await evictDurableObject(stub);
    expect(
      (await post(testEnv, "/api/admin/login", { passphrase: "wrong" })).status,
    ).toBe(429);
    await runInDurableObject(stub, (_instance, state) => {
      const now = Date.now();
      state.storage.sql.exec(
        `UPDATE security_rate_limits
         SET window_started_at = ?, blocked_until = NULL, expires_at = ?`,
        now - 2_000,
        now - 1_000,
      );
    });
    expect(
      (await post(testEnv, "/api/admin/login", { passphrase: "wrong" })).status,
    ).toBe(401);
  });

  it("restores, logs out, revokes, and idempotently replays an administrator session", async () => {
    const testEnv = createEnvironment();
    const { cookie } = await loginAdmin(testEnv);
    await evictDurableObject(env.GAME_ROOM.getByName(testEnv.roomName));
    expect(
      (
        await (
          await fetchWorker(testEnv, "/api/session", {
            headers: { Cookie: cookie },
          })
        ).json<{ category: string }>()
      ).category,
    ).toBe("ADMIN");

    const actionId = crypto.randomUUID();
    const first = await post(
      testEnv,
      "/api/admin/logout",
      { clientActionId: actionId },
      cookie,
    );
    const replay = await post(
      testEnv,
      "/api/admin/logout",
      { clientActionId: actionId },
      cookie,
    );
    expect(first.status).toBe(200);
    expect(replay.status).toBe(200);
    expect(first.headers.get("Set-Cookie")).toContain("Max-Age=0");
    expect(
      (
        await (
          await fetchWorker(testEnv, "/api/session", {
            headers: { Cookie: cookie },
          })
        ).json<{ category: string }>()
      ).category,
    ).toBe("UNAUTHENTICATED");
  });

  it("exchanges a valid invitation for a short-lived cookie and clean redirect", async () => {
    const testEnv = createEnvironment();
    const response = await fetchWorker(
      testEnv,
      `/join/${encodeURIComponent(INVITE_TOKEN)}`,
    );

    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("/join");
    expect(response.headers.get("Location")).not.toContain(INVITE_TOKEN);
    expect(response.headers.get("Set-Cookie")).toMatch(
      /^__Host-chain-invite=.*; Max-Age=900; Path=\/; Secure; HttpOnly; SameSite=Strict$/u,
    );

    const join = await fetchWorker(testEnv, "/join", {
      headers: { Cookie: cookiePair(response) },
    });
    expect(join.status).toBe(200);
    expect(join.headers.get("Content-Security-Policy")).toContain(
      "script-src 'self'",
    );
    expect(join.headers.get("Content-Security-Policy")).toContain(
      "style-src 'self'",
    );
    expect(join.headers.get("Content-Security-Policy")).toContain(
      "connect-src 'self' ws: wss:",
    );
  });

  it("redirects an invalid token to a generic HTML shell without room data", async () => {
    const testEnv = createEnvironment();
    const response = await fetchWorker(testEnv, "/join/not-valid");

    expect(response.status).toBe(303);
    expect(response.headers.get("Location")).toBe("/join?state=unavailable");
    expect(response.headers.get("Location")).not.toContain("not-valid");
    expect(response.headers.get("Set-Cookie")).toBeNull();
    expect(await response.text()).toBe("");

    const generic = await fetchWorker(
      testEnv,
      response.headers.get("Location") ?? "",
    );
    expect(generic.status).toBe(200);
    expect(generic.headers.get("Content-Type")).toContain("text/html");
    expect(generic.headers.get("Cache-Control")).toBe("no-store");
    expect(generic.headers.get("Referrer-Policy")).toBe("no-referrer");
    const html = await generic.text();
    expect(html).toContain("Private game");
    expect(html).not.toMatch(
      /hostAvailable|roomFull|roomRevision|participants|pendingAdmissions/iu,
    );
  });

  it("does not expose the clean join flow without invitation or guest access", async () => {
    const testEnv = createEnvironment();
    const response = await fetchWorker(testEnv, "/join");
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: "Invitation unavailable",
    });
    expect(
      (await fetchWorker(testEnv, "/join?state=unavailable&unexpected=true"))
        .status,
    ).toBe(404);
  });

  it.each([
    ["/api/admin/login", { passphrase: PASSPHRASE }],
    ["/api/admin/logout", { clientActionId: "origin-logout" }],
    [
      "/api/admissions",
      { clientActionId: "origin-admission", username: "Guest" },
    ],
    [
      "/api/admin/admissions/request/accept",
      { clientActionId: "origin-accept" },
    ],
    ["/api/admin/admissions/request/deny", { clientActionId: "origin-deny" }],
    [
      "/api/admin/participants/participant/remove",
      { clientActionId: "origin-remove" },
    ],
    [
      "/api/participants/me/username",
      { clientActionId: "origin-edit", username: "Changed" },
    ],
  ])("rejects a missing or mismatched Origin on %s", async (path, body) => {
    const testEnv = createEnvironment();
    expect(
      (await post(testEnv, path, body, null, "https://evil.example")).status,
    ).toBe(403);
    const missing = await fetchWorker(testEnv, path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(missing.status).toBe(403);
  });

  it("rejects malformed and oversized JSON before authentication", async () => {
    const testEnv = createEnvironment();
    const malformed = await fetchWorker(testEnv, "/api/admin/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
      },
      body: "{",
    });
    const oversized = await fetchWorker(testEnv, "/api/admin/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ORIGIN,
      },
      body: JSON.stringify({ passphrase: "x".repeat(3_000) }),
    });
    expect(malformed.status).toBe(400);
    expect(oversized.status).toBe(413);
  });

  it("rejects admission while the host is offline and when the approved roster is full", async () => {
    const offlineEnv = createEnvironment();
    await loginAdmin(offlineEnv);
    const offlineInvite = await exchangeInvite(offlineEnv);
    expect(
      (await submitPending(offlineEnv, offlineInvite)).response.status,
    ).toBe(409);

    const fullEnv = createEnvironment();
    const admin = await loginAdmin(fullEnv);
    await connectAdmin(fullEnv, admin.participantId);
    const stub = env.GAME_ROOM.getByName(fullEnv.roomName);
    for (let index = 1; index < 8; index += 1) {
      await stub.executeCommand({
        type: "REGISTER_APPROVED_PARTICIPANT",
        clientActionId: `fill-${String(index)}`,
        actor: { type: "SYSTEM" },
        participant: {
          id: `fill-player-${String(index)}`,
          isAdmin: false,
          username: `Fill ${String(index)}`,
          usernameKey: `fill ${String(index)}`,
          approvedAt: Date.now(),
        },
      });
    }
    const fullInvite = await exchangeInvite(fullEnv);
    expect((await submitPending(fullEnv, fullInvite)).response.status).toBe(
      409,
    );
  });

  it("restores one pending request for repeated requests and shared tabs", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    await connectAdmin(testEnv, admin.participantId);
    const invite = await exchangeInvite(testEnv);
    const first = await submitPending(testEnv, invite, "  Ａlice  ");
    expect(first.response.status).toBe(202);
    expect(first.response.headers.get("Set-Cookie")).toMatch(
      /^__Host-chain-guest=.*; Max-Age=2592000; Path=\/; Secure; HttpOnly; SameSite=Strict$/u,
    );
    const second = await submitPending(
      testEnv,
      invite,
      "Different Ignored Name",
      first.guestCookie,
    );
    expect(second.response.status).toBe(200);
    expect(second.response.headers.get("Set-Cookie")).toBeNull();
    const firstBody = await first.response.json<{
      pendingAdmissionId: string;
    }>();
    const secondBody = await second.response.json<{
      pendingAdmissionId: string;
    }>();
    expect(secondBody.pendingAdmissionId).toBe(firstBody.pendingAdmissionId);

    const state = await env.GAME_ROOM.getByName(
      testEnv.roomName,
    ).getAuthoritativeState();
    if (state.status === "AVAILABLE") {
      expect(state.aggregate.room.pendingAdmissions).toHaveLength(1);
      expect(state.aggregate.room.participants).toHaveLength(1);
      expect(state.aggregate.room.pendingAdmissions[0]?.proposedUsername).toBe(
        "Alice",
      );
    }
  });

  it("allows six ordinary admission submissions per privacy window and rejects the seventh", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    await connectAdmin(testEnv, admin.participantId);
    const invite = await exchangeInvite(testEnv);
    for (let index = 0; index < 6; index += 1) {
      const submission = await submitPending(
        testEnv,
        invite,
        `Rate Guest ${String(index)}`,
      );
      expect(submission.response.status).toBe(202);
    }
    const limited = await submitPending(testEnv, invite, "Rate Guest Seven");
    expect(limited.response.status).toBe(429);
    expect(limited.response.headers.get("Retry-After")).toBe("600");
  });

  it("accepts atomically and restores the same approved participant after eviction", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    await connectAdmin(testEnv, admin.participantId);
    const invite = await exchangeInvite(testEnv);
    const pending = await submitPending(testEnv, invite);
    const pendingBody = await pending.response.json<{
      pendingAdmissionId: string;
    }>();
    const acceptAction = crypto.randomUUID();
    const accepted = await post(
      testEnv,
      `/api/admin/admissions/${pendingBody.pendingAdmissionId}/accept`,
      { clientActionId: acceptAction },
      admin.cookie,
    );
    const replay = await post(
      testEnv,
      `/api/admin/admissions/${pendingBody.pendingAdmissionId}/accept`,
      { clientActionId: acceptAction },
      admin.cookie,
    );
    expect(accepted.status).toBe(200);
    expect(replay.status).toBe(200);

    const firstSession = await (
      await fetchWorker(testEnv, "/api/session", {
        headers: { Cookie: pending.guestCookie },
      })
    ).json<{ category: string; participant: { id: string } }>();
    await evictDurableObject(env.GAME_ROOM.getByName(testEnv.roomName));
    const restored = await (
      await fetchWorker(testEnv, "/api/session", {
        headers: { Cookie: pending.guestCookie },
      })
    ).json<{ category: string; participant: { id: string } }>();
    expect(firstSession.category).toBe("GUEST");
    expect(restored.category).toBe("GUEST");
    expect(restored.participant.id).toBe(firstSession.participant.id);
    const cleanJoin = await fetchWorker(testEnv, "/join", {
      headers: { Cookie: pending.guestCookie },
    });
    expect(cleanJoin.status).toBe(200);
    expect(cleanJoin.headers.get("Referrer-Policy")).toBe("no-referrer");

    await runInDurableObject(
      env.GAME_ROOM.getByName(testEnv.roomName),
      (_instance, state) => {
        const now = Date.now();
        state.storage.sql.exec(
          `UPDATE security_sessions SET created_at = ?, expires_at = ?
           WHERE kind = 'GUEST'`,
          now - 2_000,
          now - 1_000,
        );
      },
    );
    expect(
      (
        await (
          await fetchWorker(testEnv, "/api/session", {
            headers: { Cookie: pending.guestCookie },
          })
        ).json<{ category: string }>()
      ).category,
    ).toBe("UNAUTHENTICATED");
  });

  it("denies generically, enforces cooldown, then permits resubmission", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    await connectAdmin(testEnv, admin.participantId);
    const invite = await exchangeInvite(testEnv);
    const pending = await submitPending(testEnv, invite);
    const body = await pending.response.json<{
      pendingAdmissionId: string;
    }>();
    const denied = await post(
      testEnv,
      `/api/admin/admissions/${body.pendingAdmissionId}/deny`,
      { clientActionId: crypto.randomUUID() },
      admin.cookie,
    );
    expect(denied.status).toBe(200);
    expect(
      (await submitPending(testEnv, invite, "Guest Again", pending.guestCookie))
        .response.status,
    ).toBe(429);

    const stub = env.GAME_ROOM.getByName(testEnv.roomName);
    await runInDurableObject(stub, (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE security_sessions SET denied_until = ? WHERE status = 'DENIED'",
        Date.now() - 1,
      );
      state.storage.sql.exec(
        "DELETE FROM security_rate_limits WHERE scope = 'DENIAL_COOLDOWN'",
      );
    });
    const resubmitted = await submitPending(
      testEnv,
      invite,
      "Guest Again",
      pending.guestCookie,
    );
    expect(resubmitted.response.status).toBe(202);
  });

  it("removes an approved guest, frees the slot, and revokes restoration", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    await connectAdmin(testEnv, admin.participantId);
    const invite = await exchangeInvite(testEnv);
    const pending = await submitPending(testEnv, invite);
    const pendingBody = await pending.response.json<{
      pendingAdmissionId: string;
    }>();
    const accepted = await post(
      testEnv,
      `/api/admin/admissions/${pendingBody.pendingAdmissionId}/accept`,
      { clientActionId: crypto.randomUUID() },
      admin.cookie,
    );
    const acceptedBody = await accepted.json<{ participantId: string }>();
    const removed = await post(
      testEnv,
      `/api/admin/participants/${acceptedBody.participantId}/remove`,
      { clientActionId: crypto.randomUUID() },
      admin.cookie,
    );
    expect(removed.status).toBe(200);
    const session = await (
      await fetchWorker(testEnv, "/api/session", {
        headers: { Cookie: pending.guestCookie },
      })
    ).json<{ category: string }>();
    expect(session.category).toBe("UNAUTHENTICATED");
  });

  it("never allows the administrator participant to remove themself", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const response = await post(
      testEnv,
      `/api/admin/participants/${admin.participantId}/remove`,
      { clientActionId: crypto.randomUUID() },
      admin.cookie,
    );
    expect(response.status).toBe(409);
  });

  it("edits only the cookie owner in LOBBY, resets Ready, and rejects forged targets", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    await connectAdmin(testEnv, admin.participantId);
    const invite = await exchangeInvite(testEnv);
    const pending = await submitPending(testEnv, invite);
    const pendingBody = await pending.response.json<{
      pendingAdmissionId: string;
    }>();
    const accepted = await post(
      testEnv,
      `/api/admin/admissions/${pendingBody.pendingAdmissionId}/accept`,
      { clientActionId: crypto.randomUUID() },
      admin.cookie,
    );
    const acceptedBody = await accepted.json<{ participantId: string }>();
    const stub = env.GAME_ROOM.getByName(testEnv.roomName);
    await stub.executeCommand({
      type: "SET_PARTICIPANT_CONNECTION",
      clientActionId: "connect-ready-guest",
      actor: { type: "SYSTEM" },
      participantId: acceptedBody.participantId,
      connected: true,
    });
    await stub.executeCommand({
      type: "SET_READY",
      clientActionId: "ready-guest",
      actor: {
        type: "PARTICIPANT",
        participantId: acceptedBody.participantId,
      },
      participantId: acceptedBody.participantId,
      ready: true,
    });
    const edited = await post(
      testEnv,
      "/api/participants/me/username",
      { clientActionId: crypto.randomUUID(), username: "Renamed Guest" },
      pending.guestCookie,
    );
    expect(edited.status).toBe(200);
    const forged = await post(
      testEnv,
      "/api/participants/me/username",
      {
        clientActionId: crypto.randomUUID(),
        username: "Forged",
        participantId: admin.participantId,
      },
      pending.guestCookie,
    );
    expect(forged.status).toBe(400);
    const state = await stub.getAuthoritativeState();
    if (state.status === "AVAILABLE") {
      expect(
        state.aggregate.room.participants.find(
          ({ id }) => id === acceptedBody.participantId,
        ),
      ).toMatchObject({ username: "Renamed Guest", ready: false });
    }
  });

  it("does not persist raw passphrases, invitation tokens, signing keys, or browser credentials", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    await connectAdmin(testEnv, admin.participantId);
    const invite = await exchangeInvite(testEnv);
    const pending = await submitPending(testEnv, invite);
    const rawValues = [PASSPHRASE, INVITE_TOKEN, SIGNING_KEY];
    for (const pair of [admin.cookie, invite, pending.guestCookie]) {
      rawValues.push(pair.split("=", 2)[1] ?? pair);
    }
    await runInDurableObject(
      env.GAME_ROOM.getByName(testEnv.roomName),
      (_instance, state) => {
        const persisted = JSON.stringify({
          sessions: state.storage.sql
            .exec("SELECT * FROM security_sessions")
            .toArray(),
          rates: state.storage.sql
            .exec("SELECT * FROM security_rate_limits")
            .toArray(),
          actions: state.storage.sql
            .exec("SELECT * FROM security_action_results")
            .toArray(),
          room: state.storage.sql.exec("SELECT * FROM room_state").toArray(),
        });
        for (const raw of rawValues) {
          expect(persisted).not.toContain(raw);
        }
      },
    );
  });

  it("quarantines malformed security persistence and blocks future mutations", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const stub = env.GAME_ROOM.getByName(testEnv.roomName);
    await runInDurableObject(stub, (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE security_sessions SET credential_verifier = 'short'",
      );
    });
    await evictDurableObject(stub);
    const session = await fetchWorker(testEnv, "/api/session", {
      headers: { Cookie: admin.cookie },
    });
    expect(session.status).toBe(503);
    const mutation = await stub.executeCommand({
      type: "PROCESS_DUE_DEADLINES",
      clientActionId: "blocked-after-auth-corruption",
      actor: { type: "SYSTEM" },
    });
    expect(mutation.status).toBe("TECHNICAL_UNAVAILABLE");
  });

  it("bounds session records and cleans expired session/rate-limit records by alarm", async () => {
    const testEnv = createEnvironment();
    const stub = env.GAME_ROOM.getByName(testEnv.roomName);
    await stub.getAuthoritativeState();
    await runInDurableObject(stub, async (instance, state) => {
      const now = Date.now();
      for (let index = 0; index < 270; index += 1) {
        const verifierBytes = new Uint8Array(32);
        verifierBytes[0] = index & 0xff;
        verifierBytes[1] = (index >> 8) & 0xff;
        state.storage.sql.exec(
          `INSERT INTO security_sessions (
             session_id, kind, credential_verifier, participant_id,
             pending_admission_id, status, created_at, expires_at,
             revoked_at, denied_until
           ) VALUES (?, 'INVITATION', ?, NULL, NULL, 'ACTIVE', ?, ?, NULL, NULL)`,
          `session-${String(index)}`,
          encodeBase64Url(verifierBytes),
          now - 2_000,
          now - 1_000,
        );
      }
      state.storage.sql.exec(
        `INSERT INTO security_rate_limits (
           scope, privacy_key, window_started_at, attempt_count,
           blocked_until, expires_at
         ) VALUES ('ADMIN_LOGIN', ?, ?, 1, NULL, ?)`,
        encodeBase64Url(new Uint8Array(32).fill(250)),
        now - 2_000,
        now - 1_000,
      );
      await instance.alarm();
    });
    await runInDurableObject(stub, (_instance, state) => {
      expect(
        state.storage.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM security_sessions",
          )
          .one().count,
      ).toBe(0);
      expect(
        state.storage.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM security_rate_limits",
          )
          .one().count,
      ).toBe(0);
    });
  });
});
