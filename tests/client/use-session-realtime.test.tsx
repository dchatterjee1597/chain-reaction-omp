import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getSession } from "../../src/client/api/client";
import { useSession } from "../../src/client/hooks/use-session";
import {
  PROTOCOL_VERSION,
  type FullSnapshot,
  type ServerEvent,
} from "../../src/shared/protocol";
import { createAdminSession, createGuestSession } from "./fixtures";
import { createGameSnapshot } from "./game-fixtures";

vi.mock("../../src/client/api/client", () => ({
  getSession: vi.fn(),
}));

class HookWebSocket extends EventTarget {
  static readonly instances: HookWebSocket[] = [];
  readyState = 0;
  readonly sent: string[] = [];

  constructor(readonly url: string) {
    super();
    HookWebSocket.instances.push(this);
  }

  open(): void {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }

  receive(event: ServerEvent): void {
    this.dispatchEvent(
      new MessageEvent("message", { data: JSON.stringify(event) }),
    );
  }

  send(value: string): void {
    this.sent.push(value);
  }

  close(): void {
    if (this.readyState === 3) {
      return;
    }
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent("close"));
  }
}

function adminFullSnapshot(roomRevision: number): FullSnapshot {
  const session = createAdminSession({
    ...createAdminSession().lobby,
    roomRevision,
  });
  return {
    category: "ADMIN",
    participant: session.participant,
    lobby: session.lobby,
    pendingAdmissions: [],
    match: null,
    technicalDiagnostic: null,
  };
}

function fullSnapshotEvent(
  snapshot: FullSnapshot,
  roomRevision: number,
): ServerEvent {
  const matchId =
    snapshot.category === "ADMIN" || snapshot.category === "GUEST"
      ? (snapshot.match?.matchId ?? null)
      : null;
  return {
    protocolVersion: PROTOCOL_VERSION,
    type: "FULL_SNAPSHOT",
    roomRevision,
    matchId,
    payload: { snapshot },
  };
}

async function flushSessionLoad(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  HookWebSocket.instances.length = 0;
  vi.stubGlobal("WebSocket", HookWebSocket);
  vi.mocked(getSession).mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("synchronized session store", () => {
  it("captures the displayed pre-move board before a same-revision final snapshot", async () => {
    const before = createGameSnapshot({ roomRevision: 21 });
    if (before.category !== "ADMIN" || before.match === null) {
      throw new Error("Expected administrator game fixture.");
    }
    vi.mocked(getSession).mockResolvedValue({
      category: "ADMIN",
      participant: before.participant,
      phase: "RUNNING",
      roomRevision: 21,
      roster: before.lobby.roster,
      lobby: before.lobby,
      pendingAdmissions: [],
    });
    const { result, unmount } = renderHook(() => useSession());
    await flushSessionLoad();
    const socket = HookWebSocket.instances[0];
    act(() => {
      socket?.open();
      socket?.receive(fullSnapshotEvent(before, 21));
    });

    const finalBoard = before.match.board.map((row) => [...row]);
    const firstRow = finalBoard[0];
    if (firstRow === undefined) throw new Error("Expected first row.");
    firstRow[0] = { ownerPlayerId: before.participant.id, orbCount: 1 };
    const after = createGameSnapshot({
      roomRevision: 22,
      board: finalBoard,
      substate: "RESOLVING_CASCADE",
    });
    if (after.match === null) throw new Error("Expected final match.");
    const resolution: ServerEvent = {
      protocolVersion: PROTOCOL_VERSION,
      type: "MOVE_RESOLUTION",
      roomRevision: 22,
      matchId: after.match.matchId,
      payload: {
        moveId: "captured-move",
        actingParticipantId: before.participant.id,
        turnNumber: before.match.turnNumber,
        waves: [],
        match: after.match,
      },
    };
    act(() => {
      socket?.receive(resolution);
      socket?.receive(fullSnapshotEvent(after, 22));
    });

    expect(result.current.movePresentation).toMatchObject({
      matchId: before.match.matchId,
      roomRevision: 22,
      event: { payload: { moveId: "captured-move" } },
    });
    expect(result.current.movePresentation?.startingBoard).toEqual(
      before.match.board,
    );
    expect(result.current.movePresentation?.startingBoard).not.toEqual(
      finalBoard,
    );
    expect(result.current.realtimeSnapshot).toEqual(after);
    unmount();
  });

  it("skips move capture without a compatible pre-move match", async () => {
    vi.mocked(getSession).mockResolvedValue(createAdminSession());
    const { result, unmount } = renderHook(() => useSession());
    await flushSessionLoad();
    const socket = HookWebSocket.instances[0];
    act(() => {
      socket?.open();
      socket?.receive(fullSnapshotEvent(adminFullSnapshot(14), 14));
    });
    const game = createGameSnapshot({ roomRevision: 15 });
    if (game.match === null) throw new Error("Expected game match.");
    const match = game.match;
    act(() => {
      socket?.receive({
        protocolVersion: PROTOCOL_VERSION,
        type: "MOVE_RESOLUTION",
        roomRevision: 15,
        matchId: match.matchId,
        payload: {
          moveId: "uncaptured-move",
          actingParticipantId: game.participant.id,
          turnNumber: match.turnNumber,
          waves: [],
          match,
        },
      });
    });
    expect(result.current.movePresentation).toBeNull();
    unmount();
  });

  it("keeps an HTTP RUNNING bootstrap boardless until the authoritative full snapshot arrives", async () => {
    const game = createGameSnapshot();
    if (game.category !== "ADMIN") {
      throw new Error("Expected administrator game fixture.");
    }
    vi.mocked(getSession).mockResolvedValue({
      category: "ADMIN",
      participant: game.participant,
      phase: "RUNNING",
      roomRevision: 20,
      roster: game.lobby.roster,
      lobby: game.lobby,
      pendingAdmissions: [],
    });
    const { result, unmount } = renderHook(() => useSession());
    await flushSessionLoad();
    expect(result.current.session).toMatchObject({ phase: "RUNNING" });
    expect(result.current.realtimeSnapshot).toBeNull();

    const socket = HookWebSocket.instances[0];
    act(() => {
      socket?.open();
      socket?.receive(fullSnapshotEvent(game, game.lobby.roomRevision));
    });
    expect(result.current.realtimeSnapshot).toEqual(game);
    expect(result.current.session).toMatchObject({
      category: "ADMIN",
      phase: "RUNNING",
      roomRevision: game.lobby.roomRevision,
    });

    const match = game.match;
    if (match === null) {
      throw new Error("Expected game fixture match.");
    }

    act(() => {
      result.current.sendRealtimeAction({
        protocolVersion: PROTOCOL_VERSION,
        type: "PLACE_ORB",
        payload: {
          clientActionId: "hook-action-1",
          matchId: match.matchId,
          turnNumber: match.turnNumber,
          row: 0,
          column: 0,
        },
      });
    });
    expect(
      (socket?.sent ?? []).map((value) => JSON.parse(value) as unknown),
    ).toContainEqual(expect.objectContaining({ type: "PLACE_ORB" }));
    unmount();
  });

  it("stops bootstrap polling after a healthy FULL_SNAPSHOT", async () => {
    vi.mocked(getSession).mockResolvedValue(createAdminSession());
    const { result, unmount } = renderHook(() => useSession());
    await flushSessionLoad();
    expect(HookWebSocket.instances).toHaveLength(1);
    const socket = HookWebSocket.instances[0];
    act(() => {
      socket?.open();
      socket?.receive(fullSnapshotEvent(adminFullSnapshot(14), 14));
    });
    expect(result.current.connectionState).toBe("CONNECTED");
    expect(result.current.session).toMatchObject({
      category: "ADMIN",
      roomRevision: 14,
      pendingAdmissions: [],
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(getSession).toHaveBeenCalledTimes(1);
    unmount();
  });

  it("does not resume polling while the socket reconnects and disables mutations", async () => {
    vi.mocked(getSession).mockResolvedValue(createAdminSession());
    const { result, unmount } = renderHook(() => useSession());
    await flushSessionLoad();
    const socket = HookWebSocket.instances[0];
    act(() => {
      socket?.open();
      socket?.receive(fullSnapshotEvent(adminFullSnapshot(9), 9));
      socket?.close();
    });
    expect(result.current.connectionState).toBe("RECONNECTING");
    expect(result.current.mutableControlsDisabled).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(getSession).toHaveBeenCalledTimes(1);
    unmount();
    expect(
      HookWebSocket.instances.every(({ readyState }) => readyState === 3),
    ).toBe(true);
  });

  it("keeps rendered state but disables mutations during revision reconciliation", async () => {
    vi.mocked(getSession).mockResolvedValue(createAdminSession());
    const { result, unmount } = renderHook(() => useSession());
    await flushSessionLoad();
    const socket = HookWebSocket.instances[0];
    act(() => {
      socket?.open();
      socket?.receive(fullSnapshotEvent(adminFullSnapshot(9), 9));
    });
    expect(result.current.mutableControlsDisabled).toBe(false);

    act(() => {
      socket?.receive({
        protocolVersion: PROTOCOL_VERSION,
        type: "HOST_PRESENCE_CHANGED",
        roomRevision: 11,
        matchId: null,
        payload: { connected: true },
      });
      socket?.receive({
        protocolVersion: PROTOCOL_VERSION,
        type: "HOST_PRESENCE_CHANGED",
        roomRevision: 12,
        matchId: null,
        payload: { connected: true },
      });
    });
    expect(result.current).toMatchObject({
      connectionState: "CONNECTED",
      synchronizationState: "RECOVERING_GAP",
      mutableControlsDisabled: true,
      session: { category: "ADMIN", roomRevision: 9 },
    });
    expect(
      (socket?.sent ?? [])
        .map((value) => JSON.parse(value) as { type: string })
        .filter(({ type }) => type === "REQUEST_FULL_SNAPSHOT"),
    ).toHaveLength(1);

    act(() => {
      socket?.receive(fullSnapshotEvent(adminFullSnapshot(12), 12));
    });
    expect(result.current).toMatchObject({
      connectionState: "CONNECTED",
      synchronizationState: "SYNCHRONIZED",
      mutableControlsDisabled: false,
      session: { category: "ADMIN", roomRevision: 12 },
    });
    unmount();
  });

  it("routes realtime admission denial to the accepted denied view state", async () => {
    vi.mocked(getSession).mockResolvedValue({
      category: "PENDING_ADMISSION",
      requestId: "pending-1",
      proposedUsername: "Waiting Guest",
      expiresAt: Date.now() + 60_000,
    });
    const { result, unmount } = renderHook(() => useSession());
    await flushSessionLoad();
    const socket = HookWebSocket.instances[0];
    const pendingSnapshot: FullSnapshot = {
      category: "PENDING_ADMISSION",
      request: {
        id: "pending-1",
        proposedUsername: "Waiting Guest",
        expiresAt: Date.now() + 60_000,
        status: "PENDING",
      },
      hostAvailable: true,
      admissionAvailable: true,
      roomFull: false,
      roomPhase: "LOBBY",
    };
    act(() => {
      socket?.open();
      socket?.receive(fullSnapshotEvent(pendingSnapshot, 2));
      socket?.receive({
        protocolVersion: PROTOCOL_VERSION,
        type: "ADMISSION_DECIDED",
        roomRevision: 3,
        matchId: null,
        payload: {
          pendingAdmissionId: "pending-1",
          decision: "DENIED",
          retryAfterSeconds: 60,
        },
      });
    });
    vi.mocked(getSession).mockResolvedValue({
      category: "INVITATION_ACCESS",
      expiresAt: Date.now() + 120_000,
      hostAvailable: true,
      roomFull: false,
    });
    expect(result.current.session).toEqual({
      category: "DENIED_ADMISSION",
      retryAfterSeconds: 60,
    });
    expect(result.current.connectionState).toBeNull();
    expect(socket?.readyState).toBe(3);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(65_000);
    });
    expect(result.current.session?.category).toBe("INVITATION_ACCESS");
    unmount();
  });

  it("restarts realtime with the promoted guest principal after approval", async () => {
    const pending = {
      category: "PENDING_ADMISSION" as const,
      requestId: "pending-approved",
      proposedUsername: "Approved Guest",
      expiresAt: Date.now() + 60_000,
    };
    vi.mocked(getSession)
      .mockResolvedValueOnce(pending)
      .mockResolvedValue(createGuestSession());
    const { result, unmount } = renderHook(() => useSession());
    await flushSessionLoad();
    const pendingSocket = HookWebSocket.instances[0];

    act(() => {
      pendingSocket?.open();
      pendingSocket?.receive(
        fullSnapshotEvent(
          {
            category: "PENDING_ADMISSION",
            request: {
              id: "pending-approved",
              proposedUsername: "Approved Guest",
              expiresAt: pending.expiresAt,
              status: "PENDING",
            },
            hostAvailable: true,
            admissionAvailable: true,
            roomFull: false,
            roomPhase: "LOBBY",
          },
          2,
        ),
      );
      pendingSocket?.receive({
        protocolVersion: PROTOCOL_VERSION,
        type: "ADMISSION_DECIDED",
        roomRevision: 3,
        matchId: null,
        payload: {
          pendingAdmissionId: "pending-approved",
          decision: "APPROVED",
          retryAfterSeconds: null,
        },
      });
    });
    await flushSessionLoad();

    expect(pendingSocket?.readyState).toBe(3);
    expect(HookWebSocket.instances).toHaveLength(2);
    expect(result.current.session).toMatchObject({ category: "GUEST" });
    unmount();
  });
});
