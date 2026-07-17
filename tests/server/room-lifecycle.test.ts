import { describe, expect, it } from "vitest";

import { resolveMove } from "../../src/engine";
import type { MoveOutcome } from "../../src/engine";
import {
  ADMIN_DISCONNECT_TIMEOUT_MS,
  LOBBY_PARTICIPANT_RETENTION_MS,
} from "../../src/server/room/constants";
import {
  applyRoomCommand,
  createEmptyRoomAggregate,
} from "../../src/server/room/domain";
import type {
  DomainServices,
  ExceptionalDiagnostic,
  MatchOutcome,
  RoomAggregate,
} from "../../src/server/room/types";
import {
  actorFor,
  createReadyLobby,
  createTestServices,
  placeCurrentPlayer,
  startReadyLobby,
} from "./room-fixtures";

function createTerminalServices(
  outcome: Exclude<MoveOutcome, { type: "CONTINUE" }>,
  now = 10_000,
): DomainServices {
  return createTestServices({
    now,
    resolveEngineMove(state, playerId, row, column) {
      const resolution = resolveMove(state, playerId, row, column);
      return resolution.accepted ? { ...resolution, outcome } : resolution;
    },
  });
}

function completePending(
  aggregate: RoomAggregate,
  services: DomainServices,
): RoomAggregate {
  const match = aggregate.room.match;
  const pending = match?.pendingResolution;
  if (match === null || pending === null || pending === undefined) {
    throw new Error("Expected pending resolution metadata.");
  }
  const transition = applyRoomCommand(
    aggregate,
    {
      type: "COMPLETE_RESOLUTION",
      clientActionId: "complete-terminal",
      actor: { type: "SYSTEM" },
      matchId: match.matchId,
      moveId: pending.moveId,
      turnNumber: pending.turnNumber,
    },
    { ...services, now: pending.presentationEndsAt },
  );
  if (!transition.mutated) {
    throw new Error(`Completion failed: ${transition.result.status}`);
  }
  return transition.aggregate;
}

describe("room lifecycle, holds, and exceptional outcomes", () => {
  it("starts and cancels a persisted administrator hold on reconnection", () => {
    const started = startReadyLobby(createReadyLobby());
    const disconnected = applyRoomCommand(
      started,
      {
        type: "SET_PARTICIPANT_CONNECTION",
        clientActionId: "admin-disconnect",
        actor: { type: "SYSTEM" },
        participantId: "admin",
        connected: false,
      },
      createTestServices({ now: 1_000 }),
    ).aggregate;

    expect(disconnected.room.phase).toBe("RUNNING");
    expect(disconnected.room.adminHoldExpiresAt).toBe(
      1_000 + ADMIN_DISCONNECT_TIMEOUT_MS,
    );
    expect(disconnected.deadlines).toMatchObject([
      { kind: "ADMIN_DISCONNECT_TIMEOUT" },
    ]);

    const match = disconnected.room.match;
    if (match === null) {
      throw new Error("Expected an active match.");
    }
    const current = match.players[match.currentTurnOrderIndex];
    if (current === undefined) {
      throw new Error("Expected a current player.");
    }
    expect(
      applyRoomCommand(
        disconnected,
        {
          type: "PLACE_ORB",
          clientActionId: "held-move",
          actor: actorFor(disconnected, current.participantId),
          matchId: match.matchId,
          turnNumber: match.turnNumber,
          row: 2,
          column: 5,
        },
        createTestServices({ now: 2_000 }),
      ).result,
    ).toMatchObject({ status: "REJECTED", code: "ADMIN_HOLD_ACTIVE" });

    const restored = applyRoomCommand(
      disconnected,
      {
        type: "SET_PARTICIPANT_CONNECTION",
        clientActionId: "admin-reconnect",
        actor: { type: "SYSTEM" },
        participantId: "admin",
        connected: true,
      },
      createTestServices({ now: 2_000 }),
    ).aggregate;
    expect(restored.room.adminHoldExpiresAt).toBeNull();
    expect(restored.deadlines).toEqual([]);
    expect(restored.room.match).toEqual(started.room.match);
  });

  it("aborts to a clean lobby after the three-minute administrator timeout", () => {
    const lobby = createReadyLobby(3);
    const started = startReadyLobby({
      ...lobby,
      room: {
        ...lobby.room,
        participants: lobby.room.participants.map((participant) =>
          participant.id === "player-2"
            ? {
                ...participant,
                lobbyRole: "SPECTATING" as const,
                ready: false,
              }
            : participant,
        ),
      },
    });
    const disconnected = applyRoomCommand(
      started,
      {
        type: "SET_PARTICIPANT_CONNECTION",
        clientActionId: "disconnect",
        actor: { type: "SYSTEM" },
        participantId: "admin",
        connected: false,
      },
      createTestServices({ now: 5_000 }),
    ).aggregate;
    const expiresAt = disconnected.room.adminHoldExpiresAt;
    if (expiresAt === null) {
      throw new Error("Expected an administrator deadline.");
    }
    const transition = applyRoomCommand(
      disconnected,
      {
        type: "PROCESS_DUE_DEADLINES",
        clientActionId: "admin-timeout",
        actor: { type: "SYSTEM" },
      },
      createTestServices({ now: expiresAt }),
    );

    expect(transition.result.status).toBe("APPLIED");
    expect(transition.aggregate.room.phase).toBe("LOBBY");
    expect(transition.aggregate.room.match).toBeNull();
    expect(transition.result).toMatchObject({ outcome: null });
    expect(transition.aggregate.room.adminHoldExpiresAt).toBeNull();
    expect(transition.aggregate.deadlines).toEqual([]);
    expect(
      transition.aggregate.room.participants.every(
        (participant) => !participant.ready,
      ),
    ).toBe(true);
    expect(
      transition.aggregate.room.participants.find(
        ({ id }) => id === "player-2",
      ),
    ).toMatchObject({ lobbyRole: "SPECTATING", ready: false });
    expect(
      applyRoomCommand(
        transition.aggregate,
        {
          type: "PROCESS_DUE_DEADLINES",
          clientActionId: "repeated-admin-timeout",
          actor: { type: "SYSTEM" },
        },
        createTestServices({ now: expiresAt + 1 }),
      ).result,
    ).toMatchObject({ status: "REJECTED", code: "NO_DUE_DEADLINE" });
  });

  it("retains a disconnected lobby guest for ten minutes and cancels expiry on restoration", () => {
    const lobby = createReadyLobby();
    const disconnected = applyRoomCommand(
      lobby,
      {
        type: "SET_PARTICIPANT_CONNECTION",
        clientActionId: "guest-disconnect",
        actor: { type: "SYSTEM" },
        participantId: "player-1",
        connected: false,
      },
      createTestServices({ now: 10_000 }),
    ).aggregate;
    expect(
      disconnected.room.participants.find(
        (participant) => participant.id === "player-1",
      ),
    ).toMatchObject({ connected: false, ready: false });
    expect(disconnected.deadlines[0]).toMatchObject({
      kind: "LOBBY_PARTICIPANT_EXPIRY",
      dueAt: 10_000 + LOBBY_PARTICIPANT_RETENTION_MS,
    });

    const restored = applyRoomCommand(
      disconnected,
      {
        type: "SET_PARTICIPANT_CONNECTION",
        clientActionId: "guest-restore",
        actor: { type: "SYSTEM" },
        participantId: "player-1",
        connected: true,
      },
      createTestServices({ now: 20_000 }),
    ).aggregate;
    expect(restored.deadlines).toEqual([]);
    expect(
      restored.room.participants.some(
        (participant) => participant.id === "player-1",
      ),
    ).toBe(true);
  });

  it("removes a disconnected lobby guest when retention expires", () => {
    const disconnected = applyRoomCommand(
      createReadyLobby(),
      {
        type: "SET_PARTICIPANT_CONNECTION",
        clientActionId: "guest-disconnect",
        actor: { type: "SYSTEM" },
        participantId: "player-1",
        connected: false,
      },
      createTestServices({ now: 10_000 }),
    ).aggregate;
    const dueAt = disconnected.deadlines[0]?.dueAt;
    if (dueAt === undefined) {
      throw new Error("Expected a retention deadline.");
    }
    const expired = applyRoomCommand(
      disconnected,
      {
        type: "PROCESS_DUE_DEADLINES",
        clientActionId: "expire-guest",
        actor: { type: "SYSTEM" },
      },
      createTestServices({ now: dueAt }),
    ).aggregate;

    expect(
      expired.room.participants.map((participant) => participant.id),
    ).toEqual(["admin"]);
    expect(expired.deadlines).toEqual([]);
  });

  it("cleans a stale due deadline without changing roomRevision", () => {
    const lobby = createReadyLobby();
    const stale: RoomAggregate = {
      ...lobby,
      deadlines: [
        {
          id: "participant-retention:player-1",
          kind: "LOBBY_PARTICIPANT_EXPIRY",
          dueAt: 1,
          participantId: "player-1",
        },
      ],
    };
    const transition = applyRoomCommand(
      stale,
      {
        type: "PROCESS_DUE_DEADLINES",
        clientActionId: "stale-deadline",
        actor: { type: "SYSTEM" },
      },
      createTestServices({ now: 2 }),
    );

    expect(transition.mutated).toBe(false);
    expect(transition.aggregate.deadlines).toEqual([]);
    expect(transition.aggregate.room.roomRevision).toBe(0);
  });

  it.each([
    {
      label: "victory",
      outcome: { type: "VICTORY", winnerPlayerId: "admin" } as const,
      expected: { type: "VICTORY", winnerPlayerId: "admin" },
    },
    {
      label: "technical draw",
      outcome: {
        type: "TECHNICAL_DRAW",
        code: "CASCADE_CYCLE_DETECTED",
      } as const,
      expected: {
        type: "TECHNICAL_DRAW",
        code: "CASCADE_CYCLE_DETECTED",
      },
    },
    {
      label: "technical error",
      outcome: {
        type: "TECHNICAL_ERROR",
        code: "CASCADE_SAFETY_LIMIT_EXCEEDED",
      } as const,
      expected: {
        type: "TECHNICAL_ERROR",
        code: "CASCADE_SAFETY_LIMIT_EXCEEDED",
      },
    },
  ])("completes a $label resolution into FINISHED", ({ outcome, expected }) => {
    const services = createTerminalServices(outcome);
    const resolving = placeCurrentPlayer(
      startReadyLobby(createReadyLobby(), services),
      services,
    );
    const finished = completePending(resolving, services);

    expect(finished.room.phase).toBe("FINISHED");
    expect(finished.room.match?.pendingResolution).toBeNull();
    expect(finished.room.match?.outcome).toMatchObject(expected);
    if (outcome.type === "VICTORY") {
      expect(finished.exceptionalDiagnostics).toEqual([]);
    } else {
      expect(finished.exceptionalDiagnostics).toHaveLength(1);
      expect(finished.exceptionalDiagnostics[0]?.outcomeCode).toBe(
        outcome.code,
      );
    }
  });

  it.each(["AWAITING_INPUT", "RESOLVING_CASCADE"] as const)(
    "allows End Game from RUNNING.%s and resets readiness",
    (substate) => {
      const services = createTestServices();
      const started = startReadyLobby(createReadyLobby(), services);
      const aggregate =
        substate === "RESOLVING_CASCADE"
          ? placeCurrentPlayer(started, services)
          : started;
      const match = aggregate.room.match;
      if (match === null) {
        throw new Error("Expected an active match.");
      }
      const ended = applyRoomCommand(
        aggregate,
        {
          type: "END_GAME",
          clientActionId: `end-${substate}`,
          actor: { type: "ADMIN", participantId: "admin" },
          matchId: match.matchId,
          turnNumber: match.turnNumber,
        },
        services,
      ).aggregate;

      expect(ended.room.phase).toBe("LOBBY");
      expect(ended.room.match).toBeNull();
      expect(
        ended.room.participants.every((participant) => !participant.ready),
      ).toBe(true);
    },
  );

  it("retains End Game authority when the administrator is eliminated", () => {
    const started = startReadyLobby(createReadyLobby());
    const match = started.room.match;
    if (match === null) {
      throw new Error("Expected an active match.");
    }
    const withEliminatedAdmin: RoomAggregate = {
      ...started,
      room: {
        ...started.room,
        match: {
          ...match,
          players: match.players.map((player) =>
            player.participantId === "admin"
              ? { ...player, eliminated: true }
              : player,
          ),
        },
      },
    };
    const transition = applyRoomCommand(
      withEliminatedAdmin,
      {
        type: "END_GAME",
        clientActionId: "eliminated-admin-end",
        actor: { type: "ADMIN", participantId: "admin" },
        matchId: match.matchId,
        turnNumber: match.turnNumber,
      },
      createTestServices(),
    );
    expect(transition.result.status).toBe("APPLIED");
    expect(transition.aggregate.room.phase).toBe("LOBBY");
  });

  it("allows Return to Lobby only from FINISHED and preserves role preference", () => {
    const lobby = createReadyLobby(3);
    const participants = lobby.room.participants.map((participant) =>
      participant.id === "player-2"
        ? { ...participant, lobbyRole: "SPECTATING" as const, ready: false }
        : participant,
    );
    const services = createTerminalServices({
      type: "VICTORY",
      winnerPlayerId: "admin",
    });
    const resolving = placeCurrentPlayer(
      startReadyLobby(
        { ...lobby, room: { ...lobby.room, participants } },
        services,
      ),
      services,
    );
    const finished = completePending(resolving, services);
    const match = finished.room.match;
    if (match === null) {
      throw new Error("Expected a finished match.");
    }
    const returned = applyRoomCommand(
      finished,
      {
        type: "RETURN_TO_LOBBY",
        clientActionId: "return",
        actor: { type: "ADMIN", participantId: "admin" },
        matchId: match.matchId,
        turnNumber: match.turnNumber,
      },
      services,
    ).aggregate;

    expect(returned.room.phase).toBe("LOBBY");
    expect(
      returned.room.participants.find(
        (participant) => participant.id === "player-2",
      ),
    ).toMatchObject({ lobbyRole: "SPECTATING", ready: false });
    expect(
      returned.room.participants.every((participant) => !participant.ready),
    ).toBe(true);
  });

  it("rejects guest and stale Return to Lobby scope while an eliminated administrator retains authority", () => {
    const services = createTerminalServices({
      type: "VICTORY",
      winnerPlayerId: "player-1",
    });
    const finished = completePending(
      placeCurrentPlayer(
        startReadyLobby(createReadyLobby(), services),
        services,
      ),
      services,
    );
    const match = finished.room.match;
    if (match === null) {
      throw new Error("Expected finished match.");
    }
    const command = {
      type: "RETURN_TO_LOBBY" as const,
      clientActionId: "return-scope",
      matchId: match.matchId,
      turnNumber: match.turnNumber,
    };
    expect(
      applyRoomCommand(
        finished,
        {
          ...command,
          actor: { type: "PARTICIPANT", participantId: "player-1" },
        },
        services,
      ).result,
    ).toMatchObject({ status: "REJECTED", code: "ADMIN_REQUIRED" });
    expect(
      applyRoomCommand(
        finished,
        {
          ...command,
          clientActionId: "return-stale-match",
          actor: { type: "ADMIN", participantId: "admin" },
          matchId: "older-match",
        },
        services,
      ).result,
    ).toMatchObject({ status: "REJECTED", code: "STALE_MATCH_ID" });
    expect(
      applyRoomCommand(
        finished,
        {
          ...command,
          clientActionId: "return-stale-turn",
          actor: { type: "ADMIN", participantId: "admin" },
          turnNumber: match.turnNumber + 1,
        },
        services,
      ).result,
    ).toMatchObject({ status: "REJECTED", code: "STALE_TURN_NUMBER" });
    const eliminatedAdmin = {
      ...finished,
      room: {
        ...finished.room,
        match: {
          ...match,
          players: match.players.map((player) =>
            player.participantId === "admin"
              ? { ...player, eliminated: true }
              : player,
          ),
        },
      },
    };
    expect(
      applyRoomCommand(
        eliminatedAdmin,
        { ...command, actor: { type: "ADMIN", participantId: "admin" } },
        services,
      ).result.status,
    ).toBe("APPLIED");
  });

  it("rejects stale move and turn scope on resolution completion and End Game", () => {
    const services = createTestServices();
    const resolving = placeCurrentPlayer(
      startReadyLobby(createReadyLobby(), services),
      services,
    );
    const match = resolving.room.match;
    const pending = match?.pendingResolution;
    if (match === null || pending === null || pending === undefined) {
      throw new Error("Expected pending resolution metadata.");
    }

    expect(
      applyRoomCommand(
        resolving,
        {
          type: "COMPLETE_RESOLUTION",
          clientActionId: "stale-move",
          actor: { type: "SYSTEM" },
          matchId: match.matchId,
          moveId: "old-move",
          turnNumber: pending.turnNumber,
        },
        { ...services, now: pending.presentationEndsAt },
      ).result,
    ).toMatchObject({ status: "REJECTED", code: "STALE_MOVE_ID" });
    expect(
      applyRoomCommand(
        resolving,
        {
          type: "END_GAME",
          clientActionId: "stale-end-turn",
          actor: { type: "ADMIN", participantId: "admin" },
          matchId: match.matchId,
          turnNumber: match.turnNumber + 1,
        },
        services,
      ).result,
    ).toMatchObject({ status: "REJECTED", code: "STALE_TURN_NUMBER" });
  });

  it("retains only the newest 20 exceptional diagnostics", () => {
    const diagnostics: ExceptionalDiagnostic[] = Array.from(
      { length: 25 },
      (_, index) => ({
        diagnosticId: `diagnostic-${String(index)}`,
        matchId: null,
        moveId: null,
        actingPlayerId: null,
        turnNumber: null,
        outcomeCode: "TEST",
        preMoveBoardHash: null,
        lastProcessedBoardHash: null,
        waveCount: 0,
        explosionCount: 0,
        timestamp: index,
      }),
    );
    const empty = createEmptyRoomAggregate();
    const transition = applyRoomCommand(
      { ...empty, exceptionalDiagnostics: diagnostics },
      {
        type: "REGISTER_APPROVED_PARTICIPANT",
        clientActionId: "bounded-diagnostics",
        actor: { type: "SYSTEM" },
        participant: {
          id: "admin",
          isAdmin: true,
          username: "Admin",
          usernameKey: "admin",
          approvedAt: 1,
        },
      },
      createTestServices(),
    );

    expect(transition.aggregate.exceptionalDiagnostics).toHaveLength(20);
    expect(transition.aggregate.exceptionalDiagnostics[0]?.diagnosticId).toBe(
      "diagnostic-5",
    );
    expect(transition.aggregate.exceptionalDiagnostics[19]?.diagnosticId).toBe(
      "diagnostic-24",
    );
  });

  it("persists the safe technical outcome shape without credential fields", () => {
    const outcome: MatchOutcome = {
      type: "TECHNICAL_ERROR",
      code: "CASCADE_SAFETY_LIMIT_EXCEEDED",
      diagnosticId: "diagnostic-1",
    };
    expect(Object.keys(outcome).sort()).toEqual([
      "code",
      "diagnosticId",
      "type",
    ]);
  });
});
