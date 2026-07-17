import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DUPLICATE_SESSION_MESSAGE,
  PROTOCOL_VERSION,
  WEB_SOCKET_CLOSE_CODES,
  type FullSnapshot,
  type PublicMatchSnapshot,
  type ServerEvent,
} from "../../src/shared/protocol";
import {
  createRealtimeTransport,
  type RealtimeConnectionState,
} from "../../src/client/transport/realtime-transport";

class TestVisibility {
  hidden = false;
  private readonly listeners = new Set<() => void>();

  addEventListener(_type: "visibilitychange", listener: () => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: "visibilitychange", listener: () => void): void {
    this.listeners.delete(listener);
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    for (const listener of this.listeners) {
      listener();
    }
  }

  get listenerCount(): number {
    return this.listeners.size;
  }
}

class FakeWebSocket extends EventTarget {
  readyState = 0;
  readonly sent: string[] = [];
  readonly closeCalls: Readonly<{
    code: number | undefined;
    reason: string | undefined;
  }>[] = [];

  open(): void {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }

  receive(value: unknown): void {
    this.dispatchEvent(
      new MessageEvent("message", {
        data: typeof value === "string" ? value : JSON.stringify(value),
      }),
    );
  }

  send(value: string): void {
    this.sent.push(value);
  }

  close(code?: number, reason?: string): void {
    this.closeCalls.push({ code, reason });
    if (this.readyState === 3) {
      return;
    }
    this.readyState = 3;
    this.dispatchEvent(
      new CloseEvent("close", { code: code ?? 1006, reason: reason ?? "" }),
    );
  }

  serverClose(): void {
    this.close(1006, "lost");
  }
}

function administratorSnapshot(
  roomRevision = 1,
  match: PublicMatchSnapshot | null = null,
): FullSnapshot {
  const phase = match === null ? "LOBBY" : "RUNNING";
  const participant = {
    id: "admin",
    username: "Admin",
    isAdmin: true,
    connected: true,
    lobbyRole: "PLAYING" as const,
    ready: match !== null,
  };
  return {
    category: "ADMIN",
    participant,
    lobby: {
      phase,
      roomRevision,
      currentParticipantId: "admin",
      adminConnected: true,
      adminHoldExpiresAt: null,
      roster: [participant],
      prerequisites: {
        adminConnectedAndReady: match !== null,
        playingParticipantCountValid: false,
        usernamesUnique: true,
        allPlayingParticipantsReady: match !== null,
        allSatisfied: false,
      },
    },
    pendingAdmissions: [],
    match,
    technicalDiagnostic: null,
  };
}

function match(matchId: string): PublicMatchSnapshot {
  return {
    matchId,
    board: Array.from({ length: 6 }, () =>
      Array.from({ length: 11 }, () => ({
        ownerPlayerId: null,
        orbCount: 0,
      })),
    ),
    players: [
      {
        participantId: "admin",
        usernameAtStart: "Admin",
        colour: "#FF0000",
        turnOrderIndex: 0,
        hasCompletedFirstMove: false,
        eliminated: false,
      },
      {
        participantId: "guest",
        usernameAtStart: "Guest",
        colour: "#0000FF",
        turnOrderIndex: 1,
        hasCompletedFirstMove: false,
        eliminated: false,
      },
    ],
    currentTurnOrderIndex: 0,
    turnNumber: 1,
    substate: "AWAITING_INPUT",
    openingRoundComplete: false,
    outcome: null,
  };
}

function fullSnapshotEvent(
  roomRevision = 1,
  currentMatch: PublicMatchSnapshot | null = null,
): ServerEvent {
  return {
    protocolVersion: PROTOCOL_VERSION,
    type: "FULL_SNAPSHOT",
    roomRevision,
    matchId: currentMatch?.matchId ?? null,
    payload: { snapshot: administratorSnapshot(roomRevision, currentMatch) },
  };
}

function hostEvent(roomRevision: number): ServerEvent {
  return {
    protocolVersion: PROTOCOL_VERSION,
    type: "HOST_PRESENCE_CHANGED",
    roomRevision,
    matchId: null,
    payload: { connected: true },
  };
}

function createHarness(
  options: {
    random?: () => number;
    heartbeatIntervalMs?: number;
    maximumReconnectAttempts?: number;
  } = {},
) {
  const sockets: FakeWebSocket[] = [];
  const urls: string[] = [];
  const states: RealtimeConnectionState[] = [];
  const events: ServerEvent[] = [];
  const snapshots: FullSnapshot[] = [];
  const visibility = new TestVisibility();
  const transport = createRealtimeTransport({
    createWebSocket(url) {
      urls.push(url);
      const socket = new FakeWebSocket();
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
    location: { protocol: "https:", host: "game.example" },
    visibility,
    random: options.random,
    heartbeatIntervalMs: options.heartbeatIntervalMs,
    maximumReconnectAttempts: options.maximumReconnectAttempts,
    onState(state) {
      states.push(state.connectionState);
    },
    onEvent(event) {
      events.push(event);
    },
    onSnapshot(snapshot) {
      snapshots.push(snapshot);
    },
  });
  return { transport, sockets, urls, states, events, snapshots, visibility };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("browser realtime transport", () => {
  it("opens a credential-free same-origin URL and hydrates from FULL_SNAPSHOT", () => {
    const harness = createHarness();
    expect(harness.urls).toEqual(["wss://game.example/api/ws"]);
    const socket = harness.sockets[0];
    socket?.open();
    socket?.receive(fullSnapshotEvent(4));
    expect(harness.transport.getState()).toMatchObject({
      connectionState: "CONNECTED",
      synchronizationState: "SYNCHRONIZED",
      roomRevision: 4,
      reconnectAttempt: 0,
      activeMatchId: null,
    });
    expect(harness.snapshots).toEqual([administratorSnapshot(4)]);
    harness.transport.stop();
  });

  it("runtime-rejects malformed and extra-field server messages", () => {
    const harness = createHarness();
    const socket = harness.sockets[0];
    socket?.open();
    socket?.receive("{");
    expect(socket?.closeCalls[0]?.code).toBe(
      WEB_SOCKET_CLOSE_CODES.PROTOCOL_VIOLATION,
    );
    harness.transport.stop();

    const extra = createHarness();
    const extraSocket = extra.sockets[0];
    extraSocket?.open();
    extraSocket?.receive({ ...fullSnapshotEvent(), credential: "secret" });
    expect(extraSocket?.closeCalls[0]?.code).toBe(
      WEB_SOCKET_CLOSE_CODES.PROTOCOL_VIOLATION,
    );
    extra.transport.stop();
  });

  it("ignores older revisions", () => {
    const harness = createHarness();
    const socket = harness.sockets[0];
    socket?.open();
    socket?.receive(fullSnapshotEvent(5));
    socket?.receive(hostEvent(4));
    expect(harness.events).toHaveLength(1);
    expect(harness.transport.getState().roomRevision).toBe(5);
    harness.transport.stop();
  });

  it("input-locks a revision gap until one requested snapshot reconciles it", () => {
    const harness = createHarness();
    const socket = harness.sockets[0];
    socket?.open();
    socket?.receive(fullSnapshotEvent(2));
    socket?.receive(hostEvent(4));
    socket?.receive(hostEvent(5));
    socket?.receive(hostEvent(1));
    const sent = (): { type: string }[] =>
      (socket?.sent ?? []).map(
        (value) => JSON.parse(value) as { type: string },
      );
    expect(
      sent().filter(({ type }) => type === "REQUEST_FULL_SNAPSHOT"),
    ).toEqual([
      {
        protocolVersion: PROTOCOL_VERSION,
        type: "REQUEST_FULL_SNAPSHOT",
        payload: {},
      },
    ]);
    expect(harness.transport.getState()).toMatchObject({
      connectionState: "CONNECTED",
      synchronizationState: "RECOVERING_GAP",
      roomRevision: 2,
      fullSnapshot: administratorSnapshot(2),
    });
    expect(
      harness.transport.send({
        protocolVersion: PROTOCOL_VERSION,
        type: "SET_READY",
        payload: { clientActionId: "action-gap", ready: true },
      }),
    ).toBe(false);
    expect(
      harness.transport.send({
        protocolVersion: PROTOCOL_VERSION,
        type: "CLIENT_HEARTBEAT",
        payload: { clientTimestamp: Date.now() },
      }),
    ).toBe(true);
    expect(sent().at(-1)).toMatchObject({ type: "CLIENT_HEARTBEAT" });

    socket?.receive(fullSnapshotEvent(6));
    expect(harness.transport.getState()).toMatchObject({
      connectionState: "CONNECTED",
      synchronizationState: "SYNCHRONIZED",
      roomRevision: 6,
    });
    expect(
      harness.transport.send({
        protocolVersion: PROTOCOL_VERSION,
        type: "SET_READY",
        payload: { clientActionId: "action-reconciled", ready: true },
      }),
    ).toBe(true);
    harness.transport.stop();
  });

  it("does not restore synchronization from an invalid replacement snapshot", () => {
    const harness = createHarness();
    const socket = harness.sockets[0];
    socket?.open();
    socket?.receive(fullSnapshotEvent(2));
    socket?.receive(hostEvent(4));
    socket?.receive({
      protocolVersion: PROTOCOL_VERSION,
      type: "FULL_SNAPSHOT",
      roomRevision: 4,
      matchId: null,
      payload: {
        snapshot: {
          category: "INVITATION_ACCESS",
          hostAvailable: true,
          admissionAvailable: true,
          roomFull: false,
          roomPhase: "LOBBY",
        },
      },
    });
    expect(harness.transport.getState()).toMatchObject({
      synchronizationState: "AWAITING_SNAPSHOT",
      roomRevision: 2,
    });
    expect(
      harness.transport.send({
        protocolVersion: PROTOCOL_VERSION,
        type: "SET_READY",
        payload: { clientActionId: "action-invalid", ready: true },
      }),
    ).toBe(false);
    harness.transport.stop();
  });

  it("tracks match replacement and invalidates it on ROOM_RESET", () => {
    const harness = createHarness();
    const socket = harness.sockets[0];
    socket?.open();
    socket?.receive(fullSnapshotEvent(2, match("match-a")));
    socket?.receive({
      protocolVersion: PROTOCOL_VERSION,
      type: "GAME_STARTED",
      roomRevision: 3,
      matchId: "match-b",
      payload: { match: match("match-b") },
    } satisfies ServerEvent);
    expect(harness.transport.getState().activeMatchId).toBe("match-b");
    socket?.receive({
      protocolVersion: PROTOCOL_VERSION,
      type: "ROOM_RESET",
      roomRevision: 4,
      matchId: null,
      payload: { previousMatchId: "match-b" },
    } satisfies ServerEvent);
    expect(harness.transport.getState().activeMatchId).toBeNull();
    harness.transport.stop();
  });

  it("stops reconnecting after an authoritative technical-unavailable close", async () => {
    vi.useFakeTimers();
    const harness = createHarness();
    const socket = harness.sockets[0];
    socket?.open();
    socket?.close(
      WEB_SOCKET_CLOSE_CODES.TECHNICAL_UNAVAILABLE,
      "Service unavailable",
    );
    expect(harness.transport.getState().connectionState).toBe(
      "TECHNICAL_UNAVAILABLE",
    );
    await vi.advanceTimersByTimeAsync(60_000);
    expect(harness.sockets).toHaveLength(1);
    harness.transport.retry();
    expect(harness.sockets).toHaveLength(1);
    harness.transport.stop();
  });

  it("schedules heartbeats only while open and cancels them on loss", async () => {
    vi.useFakeTimers();
    const harness = createHarness({ heartbeatIntervalMs: 100 });
    const socket = harness.sockets[0];
    await vi.advanceTimersByTimeAsync(200);
    expect(socket?.sent).toHaveLength(0);
    socket?.open();
    await vi.advanceTimersByTimeAsync(250);
    expect(
      socket?.sent
        .map((value) => JSON.parse(value) as { type: string })
        .filter(({ type }) => type === "CLIENT_HEARTBEAT"),
    ).toHaveLength(2);
    socket?.serverClose();
    const count = socket?.sent.length;
    await vi.advanceTimersByTimeAsync(300);
    expect(socket?.sent).toHaveLength(count ?? 0);
    harness.transport.stop();
  });

  it("uses deterministic exponential reconnect delays under controlled jitter", async () => {
    vi.useFakeTimers();
    const harness = createHarness({ random: () => 0.5 });
    harness.sockets[0]?.serverClose();
    expect(harness.transport.getState()).toMatchObject({
      connectionState: "RECONNECTING",
      reconnectAttempt: 1,
    });
    await vi.advanceTimersByTimeAsync(499);
    expect(harness.sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.sockets).toHaveLength(2);
    harness.sockets[1]?.serverClose();
    await vi.advanceTimersByTimeAsync(999);
    expect(harness.sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(harness.sockets).toHaveLength(3);
    harness.transport.stop();
  });

  it("bounds automatic reconnect attempts and exposes Retry", async () => {
    vi.useFakeTimers();
    const harness = createHarness({
      random: () => 0.5,
      maximumReconnectAttempts: 2,
    });
    harness.sockets[0]?.serverClose();
    await vi.advanceTimersByTimeAsync(500);
    harness.sockets[1]?.serverClose();
    await vi.advanceTimersByTimeAsync(1_000);
    harness.sockets[2]?.serverClose();
    expect(harness.transport.getState().connectionState).toBe("RETRY_REQUIRED");
    harness.transport.retry();
    expect(harness.transport.getState().reconnectAttempt).toBe(0);
    expect(harness.sockets).toHaveLength(4);
    harness.transport.stop();
  });

  it("reconnects immediately when the document becomes visible", () => {
    vi.useFakeTimers();
    const harness = createHarness({ random: () => 0.5 });
    harness.visibility.setHidden(true);
    harness.sockets[0]?.serverClose();
    expect(harness.sockets).toHaveLength(1);
    harness.visibility.setHidden(false);
    expect(harness.sockets).toHaveLength(2);
    harness.transport.stop();
  });

  it.each([
    [
      "DUPLICATE_SESSION" as const,
      "DUPLICATE_TAB" as const,
      { message: DUPLICATE_SESSION_MESSAGE },
    ],
    [
      "SESSION_INVALIDATED" as const,
      "SESSION_INVALIDATED" as const,
      { reason: "REVOKED" as const },
    ],
    [
      "PROTOCOL_MISMATCH" as const,
      "PROTOCOL_MISMATCH" as const,
      { supportedProtocolVersion: PROTOCOL_VERSION },
    ],
  ])("presents %s as terminal state %s", (type, state, payload) => {
    const harness = createHarness();
    const socket = harness.sockets[0];
    socket?.open();
    socket?.receive({
      protocolVersion: PROTOCOL_VERSION,
      type,
      roomRevision: 1,
      matchId: null,
      payload,
    });
    expect(harness.transport.getState().connectionState).toBe(state);
    expect(harness.states.at(-1)).toBe(state);
    harness.transport.stop();
  });

  it("stops timers, visibility listeners, reconnects, and the socket", async () => {
    vi.useFakeTimers();
    const harness = createHarness({ heartbeatIntervalMs: 100 });
    const socket = harness.sockets[0];
    socket?.open();
    expect(harness.visibility.listenerCount).toBe(1);
    harness.transport.stop();
    expect(harness.visibility.listenerCount).toBe(0);
    expect(socket?.closeCalls.at(-1)?.code).toBe(
      WEB_SOCKET_CLOSE_CODES.NORMAL_CLIENT_SHUTDOWN,
    );
    await vi.advanceTimersByTimeAsync(20_000);
    expect(harness.sockets).toHaveLength(1);
    expect(socket?.sent).toHaveLength(0);
  });
});
