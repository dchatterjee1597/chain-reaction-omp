import { env } from "cloudflare:workers";
import { evictDurableObject, runInDurableObject } from "cloudflare:test";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import worker from "../../src/server/worker";
import {
  DUPLICATE_SESSION_MESSAGE,
  INITIAL_HEARTBEAT_GRACE_MS,
  MAX_INBOUND_MESSAGE_BYTES,
  PROTOCOL_VERSION,
  WEB_SOCKET_CLOSE_CODES,
  parseServerEvent,
  type ClientAction,
  type FullSnapshot,
  type ServerEvent,
} from "../../src/shared/protocol";
import { encodeBase64Url } from "../../src/server/security/encoding";
import { createPasswordHash } from "../../src/server/security/password";
import {
  INTERNAL_ADMIN_VERIFIER_HEADER,
  INTERNAL_GUEST_VERIFIER_HEADER,
} from "../../src/server/realtime/internal-auth";
import {
  parseConnectionAttachment,
  type ConnectionAttachment,
} from "../../src/server/realtime/attachment";

const ORIGIN = "https://example.com";
const PASSPHRASE = encodeBase64Url(new Uint8Array(32).fill(17));
const SIGNING_KEY = encodeBase64Url(new Uint8Array(32).fill(43));
const INVITE_TOKEN = "milestone-five-invitation-token-for-tests-only";

let passwordHash = "";
let roomCounter = 0;
const openSockets: WebSocket[] = [];

type TestEnvironment = Env & Readonly<{ roomName: string }>;

beforeAll(async () => {
  passwordHash = await createPasswordHash(PASSPHRASE);
});

afterEach(() => {
  for (const socket of openSockets.splice(0)) {
    if (socket.readyState < 2) {
      socket.close(
        WEB_SOCKET_CLOSE_CODES.NORMAL_CLIENT_SHUTDOWN,
        "Client shutdown",
      );
    }
  }
});

function createEnvironment(): TestEnvironment {
  roomCounter += 1;
  const roomName = `m5-ws-${String(roomCounter)}`;
  return {
    ASSETS: {
      fetch: () => Promise.resolve(new Response("<!doctype html>")),
    } as unknown as Fetcher,
    PUBLIC_LOBBY: env.PUBLIC_LOBBY,
    GAME_ROOM: {
      getByName: () => env.GAME_ROOM.getByName(roomName),
    } as unknown as Env["GAME_ROOM"],
    ADMIN_PASSWORD_HASH: passwordHash,
    SESSION_SIGNING_KEY: SIGNING_KEY,
    INVITE_TOKEN,
    roomName,
  };
}

function cookiePair(response: Response): string {
  const header = response.headers.get("Set-Cookie");
  if (header === null) {
    throw new Error("Expected a response cookie.");
  }
  return header.split(";", 1)[0] ?? "";
}

function combineCookies(...cookies: string[]): string {
  return cookies.filter((cookie) => cookie.length > 0).join("; ");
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
  cookie = "",
): Promise<Response> {
  const headers = new Headers({
    "Content-Type": "application/json",
    Origin: ORIGIN,
    "CF-Connecting-IP": "203.0.113.55",
  });
  if (cookie.length > 0) {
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
  const response = await post(testEnv, "/api/admin/login", {
    clientActionId: crypto.randomUUID(),
    passphrase: PASSPHRASE,
  });
  expect(response.status).toBe(200);
  const cookie = cookiePair(response);
  const session = await fetchWorker(testEnv, "/api/session", {
    headers: { Cookie: cookie },
  });
  const summary = await session.json<{
    category: string;
    participant?: { id: string; connected: boolean };
  }>();
  if (summary.category !== "ADMIN" || summary.participant === undefined) {
    throw new Error("Expected an administrator session.");
  }
  return { cookie, participantId: summary.participant.id };
}

async function exchangeInvitation(testEnv: TestEnvironment): Promise<string> {
  const response = await fetchWorker(
    testEnv,
    `/join/${encodeURIComponent(INVITE_TOKEN)}`,
  );
  expect(response.status).toBe(303);
  return cookiePair(response);
}

async function submitPending(
  testEnv: TestEnvironment,
  invitationCookie: string,
  username = "Realtime Guest",
): Promise<Readonly<{ guestCookie: string; pendingAdmissionId: string }>> {
  const response = await post(
    testEnv,
    "/api/admissions",
    { clientActionId: crypto.randomUUID(), username },
    invitationCookie,
  );
  expect(response.status).toBe(202);
  const body = await response.json<{ pendingAdmissionId: string }>();
  return {
    guestCookie: cookiePair(response),
    pendingAdmissionId: body.pendingAdmissionId,
  };
}

async function upgrade(
  testEnv: TestEnvironment,
  cookie: string,
  extraHeaders?: HeadersInit,
): Promise<Response> {
  const headers = new Headers({ Origin: ORIGIN, Upgrade: "websocket" });
  if (cookie.length > 0) {
    headers.set("Cookie", cookie);
  }
  if (extraHeaders !== undefined) {
    new Headers(extraHeaders).forEach((value, key) => {
      headers.set(key, value);
    });
  }
  return fetchWorker(testEnv, "/api/ws", { headers });
}

class MessageCollector {
  private readonly messages: ServerEvent[] = [];
  private readonly listeners: (() => void)[] = [];

  constructor(readonly socket: WebSocket) {
    socket.addEventListener("message", (event) => {
      if (typeof event.data !== "string") {
        return;
      }
      const parsed = parseServerEvent(JSON.parse(event.data) as unknown);
      if (parsed !== null) {
        this.messages.push(parsed);
        for (const listener of this.listeners.splice(0)) {
          listener();
        }
      }
    });
    openSockets.push(socket);
    socket.accept();
  }

  send(action: ClientAction | string | ArrayBuffer): void {
    this.socket.send(
      typeof action === "string" || action instanceof ArrayBuffer
        ? action
        : JSON.stringify(action),
    );
  }

  async next(type?: ServerEvent["type"]): Promise<ServerEvent> {
    const find = (): ServerEvent | null => {
      const index =
        type === undefined
          ? 0
          : this.messages.findIndex((event) => event.type === type);
      if (index < 0 || index >= this.messages.length) {
        return null;
      }
      return this.messages.splice(index, 1)[0] ?? null;
    };
    const existing = find();
    if (existing !== null) {
      return existing;
    }
    return new Promise<ServerEvent>((resolve, reject) => {
      const timeout = setTimeout(() => {
        reject(new Error(`Timed out waiting for ${type ?? "a message"}.`));
      }, 3_000);
      const check = (): void => {
        const event = find();
        if (event === null) {
          this.listeners.push(check);
          return;
        }
        clearTimeout(timeout);
        resolve(event);
      };
      this.listeners.push(check);
    });
  }

  has(type: ServerEvent["type"]): boolean {
    return this.messages.some((event) => event.type === type);
  }

  discard(type: ServerEvent["type"]): void {
    for (let index = this.messages.length - 1; index >= 0; index -= 1) {
      if (this.messages[index]?.type === type) {
        this.messages.splice(index, 1);
      }
    }
  }
}

async function connect(
  testEnv: TestEnvironment,
  cookie: string,
): Promise<MessageCollector> {
  const response = await upgrade(testEnv, cookie);
  expect(response.status).toBe(101);
  if (response.webSocket === null) {
    throw new Error("Expected an upgraded WebSocket.");
  }
  return new MessageCollector(response.webSocket);
}

async function nextAuthenticatedSnapshot(
  collector: MessageCollector,
  predicate: (
    snapshot: Extract<FullSnapshot, { category: "ADMIN" | "GUEST" }>,
  ) => boolean,
): Promise<Extract<FullSnapshot, { category: "ADMIN" | "GUEST" }>> {
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const event = await collector.next("FULL_SNAPSHOT");
    if (event.type !== "FULL_SNAPSHOT") {
      continue;
    }
    const snapshot = event.payload.snapshot;
    if (
      (snapshot.category === "ADMIN" || snapshot.category === "GUEST") &&
      predicate(snapshot)
    ) {
      return snapshot;
    }
  }
  throw new Error("Timed out waiting for a matching authenticated snapshot.");
}

async function prepareApprovedGuest(testEnv: TestEnvironment): Promise<
  Readonly<{
    admin: Awaited<ReturnType<typeof loginAdmin>>;
    adminSocket: MessageCollector;
    guestCookie: string;
    guestParticipantId: string;
  }>
> {
  const admin = await loginAdmin(testEnv);
  const adminSocket = await connect(testEnv, admin.cookie);
  await adminSocket.next("FULL_SNAPSHOT");
  const invitation = await exchangeInvitation(testEnv);
  const pending = await submitPending(testEnv, invitation);
  const accepted = await post(
    testEnv,
    `/api/admin/admissions/${pending.pendingAdmissionId}/accept`,
    { clientActionId: crypto.randomUUID() },
    admin.cookie,
  );
  expect(accepted.status).toBe(200);
  const acceptedBody = await accepted.json<{ participantId: string }>();
  return {
    admin,
    adminSocket,
    guestCookie: combineCookies(invitation, pending.guestCookie),
    guestParticipantId: acceptedBody.participantId,
  };
}

describe("WebSocket upgrade authentication and snapshots", () => {
  it("keeps administrator presence false after HTTP login and sends FULL_SNAPSHOT first on upgrade", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const before = await env.GAME_ROOM.getByName(
      testEnv.roomName,
    ).getAuthoritativeState();
    expect(before.status).toBe("AVAILABLE");
    if (before.status === "AVAILABLE") {
      expect(before.aggregate.room.adminConnected).toBe(false);
    }

    const socket = await connect(testEnv, admin.cookie);
    const first = await socket.next();
    expect(first.type).toBe("FULL_SNAPSHOT");
    if (first.type === "FULL_SNAPSHOT") {
      expect(first.payload.snapshot.category).toBe("ADMIN");
    }
    const after = await env.GAME_ROOM.getByName(
      testEnv.roomName,
    ).getAuthoritativeState();
    expect(after.status).toBe("AVAILABLE");
    if (after.status === "AVAILABLE") {
      expect(after.aggregate.room.adminConnected).toBe(true);
    }
  });

  it("accepts an invitation socket with availability-only data", async () => {
    const testEnv = createEnvironment();
    const invitation = await exchangeInvitation(testEnv);
    const socket = await connect(testEnv, invitation);
    const event = await socket.next("FULL_SNAPSHOT");
    if (event.type !== "FULL_SNAPSHOT") {
      throw new Error("Expected a full snapshot.");
    }
    expect(event.payload.snapshot).toEqual({
      category: "INVITATION_ACCESS",
      hostAvailable: false,
      admissionAvailable: false,
      roomFull: false,
    });
  });

  it("accepts a pending socket with only its own request", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const adminSocket = await connect(testEnv, admin.cookie);
    await adminSocket.next("FULL_SNAPSHOT");
    const invitation = await exchangeInvitation(testEnv);
    const pending = await submitPending(testEnv, invitation);
    const requested = await adminSocket.next("ADMISSION_REQUESTED");
    expect(requested.type).toBe("ADMISSION_REQUESTED");

    const socket = await connect(
      testEnv,
      combineCookies(invitation, pending.guestCookie),
    );
    const event = await socket.next("FULL_SNAPSHOT");
    if (event.type !== "FULL_SNAPSHOT") {
      throw new Error("Expected a full snapshot.");
    }
    expect(event.payload.snapshot).toMatchObject({
      category: "PENDING_ADMISSION",
      request: { id: pending.pendingAdmissionId, status: "PENDING" },
    });
    expect(event.payload.snapshot).not.toHaveProperty("lobby");
    expect(event.payload.snapshot).not.toHaveProperty("pendingAdmissions");
  });

  it("accepts an approved guest socket and sets presence through the room command", async () => {
    const testEnv = createEnvironment();
    const prepared = await prepareApprovedGuest(testEnv);
    const guest = await connect(testEnv, prepared.guestCookie);
    const first = await guest.next();
    expect(first.type).toBe("FULL_SNAPSHOT");
    if (first.type === "FULL_SNAPSHOT") {
      expect(first.payload.snapshot.category).toBe("GUEST");
      expect(first.payload.snapshot).not.toHaveProperty("pendingAdmissions");
    }
    const aggregate = await env.GAME_ROOM.getByName(
      testEnv.roomName,
    ).getAuthoritativeState();
    if (aggregate.status !== "AVAILABLE") {
      throw new Error("Expected available room state.");
    }
    expect(
      aggregate.aggregate.room.participants.find(
        ({ id }) => id === prepared.guestParticipantId,
      )?.connected,
    ).toBe(true);
  });

  it.each([
    ["missing origin", {}],
    ["cross origin", { Origin: "https://attacker.example" }],
  ])("rejects %s", async (_label, extraHeaders) => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const headers = new Headers({ Upgrade: "websocket", ...extraHeaders });
    if (_label !== "missing origin") {
      headers.set("Origin", "https://attacker.example");
    }
    headers.set("Cookie", admin.cookie);
    const response = await fetchWorker(testEnv, "/api/ws", { headers });
    expect(response.status).toBe(403);
  });

  it("rejects missing upgrades, unauthenticated users, and malformed cookies", async () => {
    const testEnv = createEnvironment();
    const noUpgrade = await fetchWorker(testEnv, "/api/ws", {
      headers: { Origin: ORIGIN },
    });
    const unauthenticated = await upgrade(testEnv, "");
    const malformed = await upgrade(
      testEnv,
      "__Host-chain-admin=not-a-signed-credential",
    );
    expect(noUpgrade.status).toBe(426);
    expect(unauthenticated.status).toBe(401);
    expect(malformed.status).toBe(401);
  });

  it("cannot impersonate through query parameters or client-supplied internal headers", async () => {
    const testEnv = createEnvironment();
    const response = await fetchWorker(
      testEnv,
      "/api/ws?participantId=admin&role=ADMIN",
      {
        headers: {
          Origin: ORIGIN,
          Upgrade: "websocket",
          [INTERNAL_ADMIN_VERIFIER_HEADER]: "forged-admin-verifier",
          [INTERNAL_GUEST_VERIFIER_HEADER]: "forged-guest-verifier",
          "X-Participant-Id": "admin",
        },
      },
    );
    expect(response.status).toBe(401);
  });

  it("rejects a revoked administrator session on a later upgrade", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const logout = await post(
      testEnv,
      "/api/admin/logout",
      { clientActionId: crypto.randomUUID() },
      admin.cookie,
    );
    expect(logout.status).toBe(200);
    expect((await upgrade(testEnv, admin.cookie)).status).toBe(401);
    const invitation = await exchangeInvitation(testEnv);
    const client = await connect(
      testEnv,
      combineCookies(admin.cookie, invitation),
    );
    expect(await client.next("FULL_SNAPSHOT")).toMatchObject({
      payload: { snapshot: { category: "INVITATION_ACCESS" } },
    });
  });

  it("rejects an expired durable session even while its signed cookie is intact", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const stub = env.GAME_ROOM.getByName(testEnv.roomName);
    await runInDurableObject(stub, (_instance, state) => {
      const now = Date.now();
      state.storage.sql.exec(
        `UPDATE security_sessions
         SET created_at = ?, expires_at = ?
         WHERE kind = 'ADMIN' AND status = 'ACTIVE'`,
        now - 10_000,
        now - 1_000,
      );
    });
    expect((await upgrade(testEnv, admin.cookie)).status).toBe(401);
  });
});

describe("hibernation, controllers, heartbeats, and protocol safety", () => {
  it("reconstructs the same attachment and socket without a false disconnect", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const client = await connect(testEnv, admin.cookie);
    await client.next("FULL_SNAPSHOT");
    const stub = env.GAME_ROOM.getByName(testEnv.roomName);
    const before = await runInDurableObject(stub, (_instance, state) => {
      const sockets = state.getWebSockets();
      return {
        count: sockets.length,
        attachment: parseConnectionAttachment(
          sockets[0]?.deserializeAttachment(),
        ),
      };
    });
    expect(before.count).toBe(1);
    await evictDurableObject(stub);
    const reconstructed = await client.next("FULL_SNAPSHOT");
    expect(reconstructed.type).toBe("FULL_SNAPSHOT");
    const after = await runInDurableObject(stub, (_instance, state) => {
      const sockets = state.getWebSockets();
      return {
        count: sockets.length,
        attachment: parseConnectionAttachment(
          sockets[0]?.deserializeAttachment(),
        ),
      };
    });
    expect(after).toEqual(before);
    const room = await stub.getAuthoritativeState();
    if (room.status === "AVAILABLE") {
      expect(room.aggregate.room.adminConnected).toBe(true);
    }
  });

  it("closes a malformed reconstructed attachment and safely reconciles presence", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const client = await connect(testEnv, admin.cookie);
    await client.next("FULL_SNAPSHOT");
    const stub = env.GAME_ROOM.getByName(testEnv.roomName);
    await runInDurableObject(stub, (_instance, state) => {
      const socket = state.getWebSockets()[0];
      if (socket === undefined) {
        throw new Error("Expected an attached controller.");
      }
      socket.serializeAttachment({ attachmentVersion: 1, controlling: true });
    });
    await evictDurableObject(stub);
    await runInDurableObject(stub, () => undefined);
    const room = await stub.getAuthoritativeState();
    if (room.status !== "AVAILABLE") {
      throw new Error("Expected an available room.");
    }
    expect(room.aggregate.room.adminConnected).toBe(false);
  });

  it("rejects a second healthy controller without changing presence", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const first = await connect(testEnv, admin.cookie);
    const firstSnapshot = await first.next("FULL_SNAPSHOT");
    const revision = firstSnapshot.roomRevision;
    const duplicate = await connect(testEnv, admin.cookie);
    const event = await duplicate.next("DUPLICATE_SESSION");
    expect(event).toMatchObject({
      type: "DUPLICATE_SESSION",
      roomRevision: revision,
      payload: { message: DUPLICATE_SESSION_MESSAGE },
    });
    const state = await env.GAME_ROOM.getByName(
      testEnv.roomName,
    ).getAuthoritativeState();
    if (state.status === "AVAILABLE") {
      expect(state.aggregate.room.adminConnected).toBe(true);
      expect(state.aggregate.room.roomRevision).toBe(revision);
    }
  });

  it("allows a stale controller takeover without a disconnect/reconnect mutation", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const first = await connect(testEnv, admin.cookie);
    const initial = await first.next("FULL_SNAPSHOT");
    const stub = env.GAME_ROOM.getByName(testEnv.roomName);
    await runInDurableObject(stub, (_instance, state) => {
      const socket = state.getWebSockets()[0];
      const current = parseConnectionAttachment(
        socket?.deserializeAttachment(),
      );
      if (socket === undefined || current === null) {
        throw new Error("Expected an attached controller.");
      }
      socket.serializeAttachment({
        ...current,
        acceptedAt: Date.now() - 100_000,
        lastHeartbeatAt: null,
      } satisfies ConnectionAttachment);
    });
    const replacement = await connect(testEnv, admin.cookie);
    const snapshot = await replacement.next("FULL_SNAPSHOT");
    expect(snapshot.roomRevision).toBe(initial.roomRevision);
    const state = await stub.getAuthoritativeState();
    if (state.status === "AVAILABLE") {
      expect(state.aggregate.room.adminConnected).toBe(true);
    }
  });

  it("updates heartbeat attachment liveness without room revision or SQL room state", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const client = await connect(testEnv, admin.cookie);
    const initial = await client.next("FULL_SNAPSHOT");
    await client.next("FULL_SNAPSHOT");
    const stub = env.GAME_ROOM.getByName(testEnv.roomName);
    const before = await runInDurableObject(stub, async (_instance, state) => ({
      stateJson: state.storage.sql
        .exec<{ state_json: string }>(
          "SELECT state_json FROM room_state WHERE singleton = 1",
        )
        .one().state_json,
      attachment: parseConnectionAttachment(
        state.getWebSockets()[0]?.deserializeAttachment(),
      ),
      alarm: await state.storage.getAlarm(),
    }));
    expect(before.alarm).toBe(
      (before.attachment?.acceptedAt ?? 0) + INITIAL_HEARTBEAT_GRACE_MS,
    );
    client.send({
      protocolVersion: PROTOCOL_VERSION,
      type: "CLIENT_HEARTBEAT",
      payload: { clientTimestamp: Date.now() },
    });
    client.send({
      protocolVersion: PROTOCOL_VERSION,
      type: "REQUEST_FULL_SNAPSHOT",
      payload: {},
    });
    const barrier = await client.next("FULL_SNAPSHOT");
    const after = await runInDurableObject(stub, (_instance, state) => ({
      stateJson: state.storage.sql
        .exec<{ state_json: string }>(
          "SELECT state_json FROM room_state WHERE singleton = 1",
        )
        .one().state_json,
      attachment: parseConnectionAttachment(
        state.getWebSockets()[0]?.deserializeAttachment(),
      ),
    }));
    expect(barrier.roomRevision).toBe(initial.roomRevision);
    expect(after.stateJson).toBe(before.stateJson);
    expect(before.attachment?.lastHeartbeatAt).toBeNull();
    expect(after.attachment?.lastHeartbeatAt).not.toBeNull();
  });

  it("disconnects a stale controller through the one-alarm scheduler idempotently", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const client = await connect(testEnv, admin.cookie);
    await client.next("FULL_SNAPSHOT");
    const stub = env.GAME_ROOM.getByName(testEnv.roomName);
    await runInDurableObject(stub, async (instance, state) => {
      const socket = state.getWebSockets()[0];
      const current = parseConnectionAttachment(
        socket?.deserializeAttachment(),
      );
      if (socket === undefined || current === null) {
        throw new Error("Expected an attached controller.");
      }
      socket.serializeAttachment({
        ...current,
        acceptedAt: Date.now() - 100_000,
        lastHeartbeatAt: null,
      } satisfies ConnectionAttachment);
      await instance.alarm();
      await instance.alarm();
    });
    const state = await stub.getAuthoritativeState();
    if (state.status !== "AVAILABLE") {
      throw new Error("Expected available room state.");
    }
    expect(state.aggregate.room.adminConnected).toBe(false);
  });

  it("sends a safe protocol mismatch and closes an unsupported client", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const client = await connect(testEnv, admin.cookie);
    await client.next("FULL_SNAPSHOT");
    client.send(
      JSON.stringify({
        protocolVersion: "chain-reaction.v2",
        type: "REQUEST_FULL_SNAPSHOT",
        payload: {},
      }),
    );
    const event = await client.next("PROTOCOL_MISMATCH");
    expect(event).toMatchObject({
      type: "PROTOCOL_MISMATCH",
      payload: { supportedProtocolVersion: PROTOCOL_VERSION },
    });
  });

  it("bounds malformed messages and closes after repeated violations", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const client = await connect(testEnv, admin.cookie);
    await client.next("FULL_SNAPSHOT");
    client.send("{");
    client.send(
      JSON.stringify({
        protocolVersion: PROTOCOL_VERSION,
        type: "UNKNOWN",
        payload: {},
      }),
    );
    client.send("not-json");
    expect((await client.next("ACTION_REJECTED")).type).toBe("ACTION_REJECTED");
    expect((await client.next("ACTION_REJECTED")).type).toBe("ACTION_REJECTED");
    const fatal = await client.next("FATAL_PROTOCOL_ERROR");
    expect(fatal).toMatchObject({
      payload: { code: "TOO_MANY_VIOLATIONS" },
    });
  });

  it("rejects binary messages and immediately closes an oversized message", async () => {
    const binaryEnv = createEnvironment();
    const binaryAdmin = await loginAdmin(binaryEnv);
    const binaryClient = await connect(binaryEnv, binaryAdmin.cookie);
    await binaryClient.next("FULL_SNAPSHOT");
    binaryClient.send(new ArrayBuffer(4));
    expect(await binaryClient.next("ACTION_REJECTED")).toMatchObject({
      payload: { code: "BINARY_NOT_SUPPORTED" },
    });

    const oversizedEnv = createEnvironment();
    const oversizedAdmin = await loginAdmin(oversizedEnv);
    const oversizedClient = await connect(oversizedEnv, oversizedAdmin.cookie);
    await oversizedClient.next("FULL_SNAPSHOT");
    oversizedClient.send("x".repeat(MAX_INBOUND_MESSAGE_BYTES + 1));
    expect(await oversizedClient.next("FATAL_PROTOCOL_ERROR")).toMatchObject({
      payload: { code: "MESSAGE_TOO_LARGE" },
    });
  });

  it("replays a clientActionId without a second authoritative mutation", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const client = await connect(testEnv, admin.cookie);
    await client.next("FULL_SNAPSHOT");
    const action = {
      protocolVersion: PROTOCOL_VERSION,
      type: "SET_USERNAME",
      payload: {
        clientActionId: "realtime-idempotent",
        username: "One Change",
      },
    } as const;
    client.send(action);
    expect(await client.next("ACTION_ACCEPTED")).toMatchObject({
      payload: { clientActionId: "realtime-idempotent", replayed: false },
    });
    const afterFirst = await env.GAME_ROOM.getByName(
      testEnv.roomName,
    ).getAuthoritativeState();
    client.send(action);
    expect(await client.next("ACTION_ACCEPTED")).toMatchObject({
      payload: { clientActionId: "realtime-idempotent", replayed: true },
    });
    const afterReplay = await env.GAME_ROOM.getByName(
      testEnv.roomName,
    ).getAuthoritativeState();
    if (
      afterFirst.status === "AVAILABLE" &&
      afterReplay.status === "AVAILABLE"
    ) {
      expect(afterReplay.aggregate.room.roomRevision).toBe(
        afterFirst.aggregate.room.roomRevision,
      );
    }
  });
});

describe("authoritative realtime mutation broadcasting", () => {
  it("notifies the pending socket of acceptance and closes it for guest bootstrap", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const adminSocket = await connect(testEnv, admin.cookie);
    await adminSocket.next("FULL_SNAPSHOT");
    const invitation = await exchangeInvitation(testEnv);
    const pending = await submitPending(testEnv, invitation);
    const pendingSocket = await connect(
      testEnv,
      combineCookies(invitation, pending.guestCookie),
    );
    await pendingSocket.next("FULL_SNAPSHOT");
    const accepted = await post(
      testEnv,
      `/api/admin/admissions/${pending.pendingAdmissionId}/accept`,
      { clientActionId: crypto.randomUUID() },
      admin.cookie,
    );
    expect(accepted.status).toBe(200);
    expect(await pendingSocket.next("ADMISSION_DECIDED")).toMatchObject({
      payload: {
        pendingAdmissionId: pending.pendingAdmissionId,
        decision: "APPROVED",
        retryAfterSeconds: null,
      },
    });
  });

  it("notifies only the requesting pending socket of denial", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const adminSocket = await connect(testEnv, admin.cookie);
    await adminSocket.next("FULL_SNAPSHOT");
    const invitation = await exchangeInvitation(testEnv);
    const pending = await submitPending(testEnv, invitation, "Denied Guest");
    const pendingSocket = await connect(
      testEnv,
      combineCookies(invitation, pending.guestCookie),
    );
    await pendingSocket.next("FULL_SNAPSHOT");
    const denied = await post(
      testEnv,
      `/api/admin/admissions/${pending.pendingAdmissionId}/deny`,
      { clientActionId: crypto.randomUUID() },
      admin.cookie,
    );
    expect(denied.status).toBe(200);
    expect(await pendingSocket.next("ADMISSION_DECIDED")).toMatchObject({
      payload: {
        pendingAdmissionId: pending.pendingAdmissionId,
        decision: "DENIED",
        retryAfterSeconds: 60,
      },
    });
  });

  it("revokes and closes a removed guest socket while updating the administrator", async () => {
    const testEnv = createEnvironment();
    const prepared = await prepareApprovedGuest(testEnv);
    const guestSocket = await connect(testEnv, prepared.guestCookie);
    await guestSocket.next("FULL_SNAPSHOT");
    const removed = await post(
      testEnv,
      `/api/admin/participants/${prepared.guestParticipantId}/remove`,
      { clientActionId: crypto.randomUUID() },
      prepared.admin.cookie,
    );
    expect(removed.status).toBe(200);
    expect(await guestSocket.next("SESSION_INVALIDATED")).toMatchObject({
      payload: { reason: "REMOVED" },
    });
    const adminSnapshot = await prepared.adminSocket.next("FULL_SNAPSHOT");
    if (
      adminSnapshot.type === "FULL_SNAPSHOT" &&
      adminSnapshot.payload.snapshot.category === "ADMIN"
    ) {
      expect(
        adminSnapshot.payload.snapshot.lobby.roster.some(
          ({ id }) => id === prepared.guestParticipantId,
        ),
      ).toBe(false);
    }
    const revokedCookie = prepared.guestCookie
      .split("; ")
      .find((cookie) => cookie.startsWith("__Host-chain-guest="));
    if (!revokedCookie) throw new Error("Expected the guest cookie");
    expect((await upgrade(testEnv, revokedCookie)).status).toBe(401);
    const visitor = await connect(testEnv, prepared.guestCookie);
    expect(await visitor.next("FULL_SNAPSHOT")).toMatchObject({
      matchId: null,
      payload: { snapshot: { category: "INVITATION_ACCESS" } },
    });
  });

  it("resets lobby Ready on final guest loss and cancels retention on reconnect", async () => {
    const testEnv = createEnvironment();
    const prepared = await prepareApprovedGuest(testEnv);
    const guestSocket = await connect(testEnv, prepared.guestCookie);
    await guestSocket.next("FULL_SNAPSHOT");
    const ready = await post(
      testEnv,
      "/api/participants/me/ready",
      { clientActionId: "guest-ready-before-loss", ready: true },
      prepared.guestCookie,
    );
    expect(ready.status).toBe(200);
    guestSocket.socket.close(
      WEB_SOCKET_CLOSE_CODES.NORMAL_CLIENT_SHUTDOWN,
      "Client shutdown",
    );
    const stub = env.GAME_ROOM.getByName(testEnv.roomName);
    await runInDurableObject(stub, () => undefined);
    const disconnected = await stub.getAuthoritativeState();
    if (disconnected.status !== "AVAILABLE") {
      throw new Error("Expected available room state.");
    }
    expect(
      disconnected.aggregate.room.participants.find(
        ({ id }) => id === prepared.guestParticipantId,
      ),
    ).toMatchObject({ connected: false, ready: false });
    expect(
      disconnected.aggregate.deadlines.some(
        (deadline) =>
          deadline.kind === "LOBBY_PARTICIPANT_EXPIRY" &&
          deadline.participantId === prepared.guestParticipantId,
      ),
    ).toBe(true);

    const restored = await connect(testEnv, prepared.guestCookie);
    await restored.next("FULL_SNAPSHOT");
    const reconnected = await stub.getAuthoritativeState();
    if (reconnected.status !== "AVAILABLE") {
      throw new Error("Expected available room state.");
    }
    expect(
      reconnected.aggregate.room.participants.find(
        ({ id }) => id === prepared.guestParticipantId,
      ),
    ).toMatchObject({ connected: true, ready: false });
    expect(
      reconnected.aggregate.deadlines.some(
        (deadline) =>
          deadline.kind === "LOBBY_PARTICIPANT_EXPIRY" &&
          deadline.participantId === prepared.guestParticipantId,
      ),
    ).toBe(false);
  });

  it("preserves a running match through administrator hold and reconnection", async () => {
    const testEnv = createEnvironment();
    const prepared = await prepareApprovedGuest(testEnv);
    const guestSocket = await connect(testEnv, prepared.guestCookie);
    await guestSocket.next("FULL_SNAPSHOT");
    for (const [cookie, actionId] of [
      [prepared.admin.cookie, "hold-ready-admin"],
      [prepared.guestCookie, "hold-ready-guest"],
    ] as const) {
      expect(
        (
          await post(
            testEnv,
            "/api/participants/me/ready",
            { clientActionId: actionId, ready: true },
            cookie,
          )
        ).status,
      ).toBe(200);
    }
    guestSocket.discard("FULL_SNAPSHOT");
    expect(
      (
        await post(
          testEnv,
          "/api/admin/start-game",
          { clientActionId: "hold-start" },
          prepared.admin.cookie,
        )
      ).status,
    ).toBe(200);
    const started = await guestSocket.next("GAME_STARTED");
    if (started.type !== "GAME_STARTED") {
      throw new Error("Expected a running match.");
    }
    const visitor = await connect(testEnv, await exchangeInvitation(testEnv));
    expect(await visitor.next("FULL_SNAPSHOT")).toMatchObject({
      matchId: null,
      payload: { snapshot: { category: "INVITATION_ACCESS" } },
    });
    const matchId = started.payload.match.matchId;
    await nextAuthenticatedSnapshot(
      guestSocket,
      (snapshot) =>
        snapshot.lobby.phase === "RUNNING" &&
        snapshot.lobby.adminHoldExpiresAt === null,
    );
    prepared.adminSocket.socket.close(
      WEB_SOCKET_CLOSE_CODES.NORMAL_CLIENT_SHUTDOWN,
      "Client shutdown",
    );
    const hold = await guestSocket.next("ADMIN_HOLD_STARTED");
    expect(hold.matchId).toBe(matchId);
    if (hold.type !== "ADMIN_HOLD_STARTED") {
      throw new Error("Expected hold event.");
    }
    const heldSnapshot = await nextAuthenticatedSnapshot(
      guestSocket,
      (snapshot) =>
        snapshot.category === "GUEST" &&
        snapshot.lobby.adminHoldExpiresAt === hold.payload.expiresAt,
    );
    if (heldSnapshot.category !== "GUEST") {
      throw new Error("Expected held guest snapshot.");
    }
    expect(heldSnapshot.lobby.adminHoldExpiresAt).toBe(hold.payload.expiresAt);
    const duringHold = await env.GAME_ROOM.getByName(
      testEnv.roomName,
    ).getAuthoritativeState();
    if (duringHold.status !== "AVAILABLE") {
      throw new Error("Expected available running state.");
    }
    expect(duringHold.aggregate.room).toMatchObject({
      phase: "RUNNING",
      adminConnected: false,
      match: { matchId },
    });
    expect(duringHold.aggregate.room.adminHoldExpiresAt).not.toBeNull();

    const restoredAdmin = await connect(testEnv, prepared.admin.cookie);
    const restoredSnapshot = await restoredAdmin.next("FULL_SNAPSHOT");
    expect(restoredSnapshot.matchId).toBe(matchId);
    expect(await guestSocket.next("ADMIN_HOLD_ENDED")).toMatchObject({
      matchId,
      payload: {},
    });
    const restored = await env.GAME_ROOM.getByName(
      testEnv.roomName,
    ).getAuthoritativeState();
    if (restored.status === "AVAILABLE") {
      expect(restored.aggregate.room).toMatchObject({
        phase: "RUNNING",
        adminConnected: true,
        adminHoldExpiresAt: null,
        match: { matchId },
      });
    }
  });

  it("returns connected approved clients to the lobby through the authoritative administrator-timeout alarm", async () => {
    const testEnv = createEnvironment();
    const prepared = await prepareApprovedGuest(testEnv);
    const guestSocket = await connect(testEnv, prepared.guestCookie);
    await guestSocket.next("FULL_SNAPSHOT");
    for (const [cookie, actionId] of [
      [prepared.admin.cookie, "timeout-ready-admin"],
      [prepared.guestCookie, "timeout-ready-guest"],
    ] as const) {
      expect(
        (
          await post(
            testEnv,
            "/api/participants/me/ready",
            { clientActionId: actionId, ready: true },
            cookie,
          )
        ).status,
      ).toBe(200);
    }
    guestSocket.discard("FULL_SNAPSHOT");
    expect(
      (
        await post(
          testEnv,
          "/api/admin/start-game",
          { clientActionId: "timeout-start" },
          prepared.admin.cookie,
        )
      ).status,
    ).toBe(200);
    const started = await guestSocket.next("GAME_STARTED");
    if (started.type !== "GAME_STARTED") {
      throw new Error("Expected running match.");
    }
    await nextAuthenticatedSnapshot(
      guestSocket,
      (snapshot) =>
        snapshot.lobby.phase === "RUNNING" &&
        snapshot.lobby.adminHoldExpiresAt === null,
    );
    prepared.adminSocket.socket.close(
      WEB_SOCKET_CLOSE_CODES.NORMAL_CLIENT_SHUTDOWN,
      "Client shutdown",
    );
    await guestSocket.next("ADMIN_HOLD_STARTED");
    await nextAuthenticatedSnapshot(
      guestSocket,
      (snapshot) => snapshot.lobby.adminHoldExpiresAt !== null,
    );

    const stub = env.GAME_ROOM.getByName(testEnv.roomName);
    await runInDurableObject(stub, async (instance, state) => {
      const dueAt = Date.now() - 1;
      const roomRow = state.storage.sql
        .exec<{ state_json: string }>(
          "SELECT state_json FROM room_state WHERE singleton = 1",
        )
        .one();
      const room = JSON.parse(roomRow.state_json) as {
        adminHoldExpiresAt: number | null;
      };
      room.adminHoldExpiresAt = dueAt;
      state.storage.sql.exec(
        "UPDATE room_state SET state_json = ? WHERE singleton = 1",
        JSON.stringify(room),
      );
      const deadlineRow = state.storage.sql
        .exec<{ deadline_id: string; payload_json: string }>(
          "SELECT deadline_id, payload_json FROM room_deadlines WHERE kind = 'ADMIN_DISCONNECT_TIMEOUT'",
        )
        .one();
      const payload = JSON.parse(deadlineRow.payload_json) as { dueAt: number };
      payload.dueAt = dueAt;
      state.storage.sql.exec(
        "UPDATE room_deadlines SET due_at = ?, payload_json = ? WHERE deadline_id = ?",
        dueAt,
        JSON.stringify(payload),
        deadlineRow.deadline_id,
      );
      await instance.alarm();
    });

    const reset = await guestSocket.next("ROOM_RESET");
    expect(reset).toMatchObject({
      matchId: null,
      payload: { previousMatchId: started.payload.match.matchId },
    });
    const snapshot = await nextAuthenticatedSnapshot(
      guestSocket,
      (candidate) => candidate.lobby.phase === "LOBBY",
    );
    if (snapshot.category !== "GUEST") {
      throw new Error("Expected lobby guest snapshot.");
    }
    expect(snapshot).toMatchObject({
      lobby: {
        phase: "LOBBY",
        adminHoldExpiresAt: null,
      },
      match: null,
    });
    expect(
      snapshot.lobby.roster.every((participant) => !participant.ready),
    ).toBe(true);
    expect(guestSocket.has("MATCH_FINISHED")).toBe(false);

    const revision = snapshot.lobby.roomRevision;
    await runInDurableObject(stub, async (instance) => {
      await instance.alarm();
    });
    const afterRepeatedAlarm = await stub.getAuthoritativeState();
    expect(afterRepeatedAlarm).toMatchObject({
      status: "AVAILABLE",
      aggregate: { room: { roomRevision: revision, phase: "LOBBY" } },
    });
  });

  it("authorizes Return to Lobby only for the administrator and broadcasts one authoritative reset", async () => {
    const testEnv = createEnvironment();
    const prepared = await prepareApprovedGuest(testEnv);
    const guestSocket = await connect(testEnv, prepared.guestCookie);
    await guestSocket.next("FULL_SNAPSHOT");
    for (const [cookie, actionId] of [
      [prepared.admin.cookie, "return-ready-admin"],
      [prepared.guestCookie, "return-ready-guest"],
    ] as const) {
      expect(
        (
          await post(
            testEnv,
            "/api/participants/me/ready",
            { clientActionId: actionId, ready: true },
            cookie,
          )
        ).status,
      ).toBe(200);
    }
    prepared.adminSocket.discard("FULL_SNAPSHOT");
    guestSocket.discard("FULL_SNAPSHOT");
    expect(
      (
        await post(
          testEnv,
          "/api/admin/start-game",
          { clientActionId: "return-start" },
          prepared.admin.cookie,
        )
      ).status,
    ).toBe(200);
    const started = await prepared.adminSocket.next("GAME_STARTED");
    await nextAuthenticatedSnapshot(
      prepared.adminSocket,
      (snapshot) => snapshot.lobby.phase === "RUNNING",
    );
    await guestSocket.next("GAME_STARTED");
    await nextAuthenticatedSnapshot(
      guestSocket,
      (snapshot) => snapshot.lobby.phase === "RUNNING",
    );
    if (started.type !== "GAME_STARTED") {
      throw new Error("Expected running match.");
    }
    const match = started.payload.match;
    const winnerPlayerId = match.players[0]?.participantId;
    if (winnerPlayerId === undefined) {
      throw new Error("Expected match player.");
    }
    const stub = env.GAME_ROOM.getByName(testEnv.roomName);
    await runInDurableObject(stub, (_instance, state) => {
      const row = state.storage.sql
        .exec<{ state_json: string }>(
          "SELECT state_json FROM room_state WHERE singleton = 1",
        )
        .one();
      const room = JSON.parse(row.state_json) as {
        phase: string;
        adminHoldExpiresAt: number | null;
        match: null | {
          pendingResolution: unknown;
          outcome: unknown;
        };
      };
      if (room.match === null) {
        throw new Error("Expected persisted match.");
      }
      room.phase = "FINISHED";
      room.adminHoldExpiresAt = null;
      room.match.pendingResolution = null;
      room.match.outcome = { type: "VICTORY", winnerPlayerId };
      state.storage.sql.exec(
        "UPDATE room_state SET state_json = ? WHERE singleton = 1",
        JSON.stringify(room),
      );
    });

    guestSocket.send({
      protocolVersion: PROTOCOL_VERSION,
      type: "ADMIN_RETURN_TO_LOBBY",
      payload: {
        clientActionId: "guest-return",
        matchId: match.matchId,
        turnNumber: match.turnNumber,
      },
    });
    expect(await guestSocket.next("ACTION_REJECTED")).toMatchObject({
      payload: {
        clientActionId: "guest-return",
        actionType: "ADMIN_RETURN_TO_LOBBY",
      },
    });

    prepared.adminSocket.send({
      protocolVersion: PROTOCOL_VERSION,
      type: "ADMIN_RETURN_TO_LOBBY",
      payload: {
        clientActionId: "stale-return",
        matchId: "stale-match",
        turnNumber: match.turnNumber,
      },
    });
    expect(await prepared.adminSocket.next("ACTION_REJECTED")).toMatchObject({
      payload: {
        clientActionId: "stale-return",
        actionType: "ADMIN_RETURN_TO_LOBBY",
        code: "STALE_MATCH_ID",
      },
    });

    const action: ClientAction = {
      protocolVersion: PROTOCOL_VERSION,
      type: "ADMIN_RETURN_TO_LOBBY",
      payload: {
        clientActionId: "accepted-return",
        matchId: match.matchId,
        turnNumber: match.turnNumber,
      },
    };
    prepared.adminSocket.send(action);
    expect(await prepared.adminSocket.next("ACTION_ACCEPTED")).toMatchObject({
      payload: {
        clientActionId: "accepted-return",
        actionType: "ADMIN_RETURN_TO_LOBBY",
        replayed: false,
      },
    });
    expect(await guestSocket.next("ROOM_RESET")).toMatchObject({
      payload: { previousMatchId: match.matchId },
    });
    const guestLobby = await nextAuthenticatedSnapshot(
      guestSocket,
      (snapshot) => snapshot.lobby.phase === "LOBBY",
    );
    if (guestLobby.category !== "GUEST") {
      throw new Error("Expected reset guest snapshot.");
    }
    expect(guestLobby).toMatchObject({
      lobby: { phase: "LOBBY", adminHoldExpiresAt: null },
      match: null,
    });
    expect(
      guestLobby.lobby.roster.every((participant) => !participant.ready),
    ).toBe(true);
    expect(JSON.stringify(guestLobby)).not.toMatch(
      /technicalDiagnostic|diagnosticId|outcomeCode|preMoveBoardHash|sessionId/iu,
    );

    prepared.adminSocket.send(action);
    expect(await prepared.adminSocket.next("ACTION_ACCEPTED")).toMatchObject({
      payload: {
        clientActionId: "accepted-return",
        replayed: true,
      },
    });
  });

  it("broadcasts HTTP username changes as lobby updates and refreshed snapshots", async () => {
    const testEnv = createEnvironment();
    const admin = await loginAdmin(testEnv);
    const client = await connect(testEnv, admin.cookie);
    await client.next("FULL_SNAPSHOT");
    await client.next("LOBBY_UPDATED");
    await client.next("FULL_SNAPSHOT");
    const response = await post(
      testEnv,
      "/api/participants/me/username",
      { clientActionId: crypto.randomUUID(), username: "Realtime Host" },
      admin.cookie,
    );
    expect(response.status).toBe(200);
    const lobby = await client.next("LOBBY_UPDATED");
    if (lobby.type !== "LOBBY_UPDATED") {
      throw new Error("Expected lobby update.");
    }
    expect(
      lobby.payload.lobby.roster.find(({ isAdmin }) => isAdmin)?.username,
    ).toBe("Realtime Host");
    const snapshot = await client.next("FULL_SNAPSHOT");
    expect(snapshot.roomRevision).toBe(lobby.roomRevision);
  });

  it("starts through HTTP and resolves PLACE_ORB through the raw protocol", async () => {
    const testEnv = createEnvironment();
    const prepared = await prepareApprovedGuest(testEnv);
    const guestSocket = await connect(testEnv, prepared.guestCookie);
    await guestSocket.next("FULL_SNAPSHOT");
    for (const [cookie, actionId] of [
      [prepared.admin.cookie, "ready-admin"],
      [prepared.guestCookie, "ready-guest"],
    ] as const) {
      const ready = await post(
        testEnv,
        "/api/participants/me/ready",
        { clientActionId: actionId, ready: true },
        cookie,
      );
      expect(ready.status).toBe(200);
    }
    const started = await post(
      testEnv,
      "/api/admin/start-game",
      { clientActionId: "start-through-http" },
      prepared.admin.cookie,
    );
    expect(started.status).toBe(200);
    const gameStarted = await prepared.adminSocket.next("GAME_STARTED");
    if (gameStarted.type !== "GAME_STARTED") {
      throw new Error("Expected game start.");
    }
    const match = gameStarted.payload.match;
    const current = match.players[match.currentTurnOrderIndex];
    if (current === undefined) {
      throw new Error("Expected current participant.");
    }
    const actingSocket =
      current.participantId === prepared.admin.participantId
        ? prepared.adminSocket
        : guestSocket;
    actingSocket.send({
      protocolVersion: PROTOCOL_VERSION,
      type: "PLACE_ORB",
      payload: {
        clientActionId: "place-through-protocol",
        matchId: match.matchId,
        turnNumber: match.turnNumber,
        row: 0,
        column: 0,
      },
    });
    const resolution = await prepared.adminSocket.next("MOVE_RESOLUTION");
    expect(resolution).toMatchObject({
      type: "MOVE_RESOLUTION",
      matchId: match.matchId,
      payload: {
        actingParticipantId: current.participantId,
        turnNumber: match.turnNumber,
      },
    });
  });
});
