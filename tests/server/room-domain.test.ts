import { describe, expect, it } from "vitest";

import { canonicalSerialize, countTotalOrbs } from "../../src/engine";
import {
  applyRoomCommand,
  createEmptyRoomAggregate,
} from "../../src/server/room/domain";
import type {
  DomainServices,
  RoomAggregate,
  RoomCommand,
} from "../../src/server/room/types";
import {
  EXPECTED_PALETTE,
  actorFor,
  createParticipant,
  createReadyLobby,
  createTestServices,
  placeCurrentPlayer,
  startReadyLobby,
} from "./room-fixtures";

describe("authoritative room domain", () => {
  it("creates the correct empty room", () => {
    expect(createEmptyRoomAggregate()).toEqual({
      room: {
        modelVersion: 1,
        roomRevision: 0,
        phase: "LOBBY",
        participants: [],
        pendingAdmissions: [],
        adminConnected: false,
        adminHoldExpiresAt: null,
        match: null,
      },
      deadlines: [],
      exceptionalDiagnostics: [],
    });
  });

  it.each([2, 8])(
    "atomically initializes a valid %i-player match",
    (playerCount) => {
      const transition = applyRoomCommand(
        createReadyLobby(playerCount),
        {
          type: "START_GAME",
          clientActionId: `start-${String(playerCount)}`,
          actor: { type: "ADMIN", participantId: "admin" },
        },
        createTestServices(),
      );

      expect(transition.result.status).toBe("APPLIED");
      expect(transition.aggregate.room.phase).toBe("RUNNING");
      expect(transition.aggregate.room.match).toMatchObject({
        matchId: "match-1",
        currentTurnOrderIndex: 0,
        turnNumber: 1,
        substate: "AWAITING_INPUT",
        openingRoundComplete: false,
        pendingResolution: null,
        outcome: null,
      });
      expect(transition.aggregate.room.match?.players).toHaveLength(
        playerCount,
      );
      expect(transition.aggregate.room.match?.board).toHaveLength(6);
      expect(transition.aggregate.room.match?.board[0]).toHaveLength(11);
      expect(countTotalOrbs(transition.aggregate.room.match?.board ?? [])).toBe(
        0,
      );
    },
  );

  it("assigns each player a unique fixed-order position and unique palette colour", () => {
    const started = startReadyLobby(
      createReadyLobby(8),
      createTestServices({
        turnDraws: [1, 2, 3, 4, 5, 6, 0],
        colourDraws: [7, 6, 5, 4, 3, 2, 1],
      }),
    );
    const players = started.room.match?.players ?? [];

    expect(new Set(players.map((player) => player.participantId)).size).toBe(8);
    expect(new Set(players.map((player) => player.colour)).size).toBe(8);
    expect(players.map((player) => player.turnOrderIndex)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7,
    ]);
    expect(players.map((player) => player.colour).sort()).toEqual(
      [...EXPECTED_PALETTE].sort(),
    );
  });

  it("uses independent deterministic entropy channels for order and colour", () => {
    const channels: string[] = [];
    const createServices = (): DomainServices => {
      const services = createTestServices();
      return {
        ...services,
        nextUint32(channel): number {
          channels.push(channel);
          return channel === "TURN_ORDER" ? 1 : 0;
        },
      };
    };
    const first = startReadyLobby(createReadyLobby(4), createServices());
    channels.length = 0;
    const second = startReadyLobby(createReadyLobby(4), createServices());

    expect(canonicalSerialize(first.room.match)).toBe(
      canonicalSerialize(second.room.match),
    );
    expect(channels).toContain("TURN_ORDER");
    expect(channels).toContain("COLOUR");
  });

  it("requires the administrator to be included as a playing participant", () => {
    const lobby = createReadyLobby();
    const participants = lobby.room.participants.map((participant) =>
      participant.isAdmin
        ? { ...participant, lobbyRole: "SPECTATING" as const }
        : participant,
    );
    const transition = applyRoomCommand(
      { ...lobby, room: { ...lobby.room, participants } },
      {
        type: "START_GAME",
        clientActionId: "admin-spectating",
        actor: { type: "ADMIN", participantId: "admin" },
      },
      createTestServices(),
    );

    expect(transition.result).toMatchObject({
      status: "REJECTED",
      code: "ADMIN_MUST_PLAY",
      roomRevision: 0,
    });
  });

  it("revalidates all Start Game prerequisites server-side", () => {
    const cases: {
      name: string;
      aggregate: RoomAggregate;
      expectedCode: string;
    }[] = [
      {
        name: "admin offline",
        aggregate: {
          ...createReadyLobby(),
          room: {
            ...createReadyLobby().room,
            adminConnected: false,
            participants: createReadyLobby().room.participants.map(
              (participant) =>
                participant.isAdmin
                  ? { ...participant, connected: false, ready: false }
                  : participant,
            ),
          },
        },
        expectedCode: "ADMIN_NOT_CONNECTED",
      },
      {
        name: "too few players",
        aggregate: createReadyLobby(1),
        expectedCode: "INVALID_PLAYER_COUNT",
      },
      {
        name: "player disconnected",
        aggregate: {
          ...createReadyLobby(),
          room: {
            ...createReadyLobby().room,
            participants: createReadyLobby().room.participants.map(
              (participant, index) =>
                index === 1
                  ? { ...participant, connected: false }
                  : participant,
            ),
          },
        },
        expectedCode: "PLAYER_NOT_CONNECTED",
      },
      {
        name: "player not ready",
        aggregate: {
          ...createReadyLobby(),
          room: {
            ...createReadyLobby().room,
            participants: createReadyLobby().room.participants.map(
              (participant, index) =>
                index === 1 ? { ...participant, ready: false } : participant,
            ),
          },
        },
        expectedCode: "PLAYER_NOT_READY",
      },
      {
        name: "duplicate username",
        aggregate: {
          ...createReadyLobby(),
          room: {
            ...createReadyLobby().room,
            participants: createReadyLobby().room.participants.map(
              (participant, index) =>
                index === 1
                  ? {
                      ...participant,
                      username: "Admin",
                      usernameKey: "admin",
                    }
                  : participant,
            ),
          },
        },
        expectedCode: "DUPLICATE_USERNAME",
      },
      {
        name: "unnormalized username",
        aggregate: {
          ...createReadyLobby(),
          room: {
            ...createReadyLobby().room,
            participants: createReadyLobby().room.participants.map(
              (participant, index) =>
                index === 1
                  ? { ...participant, username: " Player 1 " }
                  : participant,
            ),
          },
        },
        expectedCode: "INVALID_USERNAME",
      },
    ];

    for (const testCase of cases) {
      const result = applyRoomCommand(
        testCase.aggregate,
        {
          type: "START_GAME",
          clientActionId: testCase.name,
          actor: { type: "ADMIN", participantId: "admin" },
        },
        createTestServices(),
      ).result;
      expect(result, testCase.name).toMatchObject({
        status: "REJECTED",
        code: testCase.expectedCode,
        roomRevision: 0,
      });
    }
  });

  it("rejects a guest attempt to invoke an administrator command", () => {
    const transition = applyRoomCommand(
      createReadyLobby(),
      {
        type: "START_GAME",
        clientActionId: "guest-start",
        actor: { type: "PARTICIPANT", participantId: "player-1" },
      },
      createTestServices(),
    );
    expect(transition.result).toMatchObject({
      status: "REJECTED",
      code: "ADMIN_REQUIRED",
    });
  });

  it("increments roomRevision once per applied mutation and never for rejection", () => {
    const empty = createEmptyRoomAggregate();
    const registered = applyRoomCommand(
      empty,
      {
        type: "REGISTER_APPROVED_PARTICIPANT",
        clientActionId: "register-admin",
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
    expect(registered.result.roomRevision).toBe(1);
    expect(registered.aggregate.room.roomRevision).toBe(1);

    const rejected = applyRoomCommand(
      registered.aggregate,
      {
        type: "SET_READY",
        clientActionId: "ready-while-offline",
        actor: { type: "ADMIN", participantId: "admin" },
        participantId: "admin",
        ready: true,
      },
      createTestServices(),
    );
    expect(rejected.result.roomRevision).toBe(1);
    expect(rejected.aggregate).toBe(registered.aggregate);
  });

  it("integrates a valid placement through the accepted pure engine", () => {
    const services = createTestServices();
    const started = startReadyLobby(createReadyLobby(), services);
    const matchBefore = started.room.match;
    if (matchBefore === null) {
      throw new Error("Expected an active match.");
    }
    const current = matchBefore.players[matchBefore.currentTurnOrderIndex];
    if (current === undefined) {
      throw new Error("Expected a current player.");
    }
    const transition = applyRoomCommand(
      started,
      {
        type: "PLACE_ORB",
        clientActionId: "valid-place",
        actor: actorFor(started, current.participantId),
        matchId: matchBefore.matchId,
        turnNumber: matchBefore.turnNumber,
        row: 2,
        column: 5,
      },
      services,
    );
    const matchAfter = transition.aggregate.room.match;

    expect(transition.result).toMatchObject({
      status: "APPLIED",
      roomRevision: 2,
      matchId: matchBefore.matchId,
      moveId: "move-1",
    });
    expect(matchAfter?.substate).toBe("RESOLVING_CASCADE");
    expect(matchAfter?.pendingResolution).not.toBeNull();
    expect(matchAfter?.board[2]?.[5]).toEqual({
      ownerPlayerId: current.participantId,
      orbCount: 1,
    });
    expect(transition.aggregate.deadlines[0]?.kind).toBe("RESOLUTION_COMPLETE");
  });

  it("rejects stale match IDs and stale turn numbers", () => {
    const started = startReadyLobby(createReadyLobby());
    const match = started.room.match;
    if (match === null) {
      throw new Error("Expected an active match.");
    }
    const current = match.players[match.currentTurnOrderIndex];
    if (current === undefined) {
      throw new Error("Expected a current player.");
    }
    const base: Omit<
      Extract<RoomCommand, { type: "PLACE_ORB" }>,
      "matchId" | "turnNumber"
    > = {
      type: "PLACE_ORB",
      clientActionId: "stale",
      actor: actorFor(started, current.participantId),
      row: 2,
      column: 5,
    };

    expect(
      applyRoomCommand(
        started,
        { ...base, matchId: "old-match", turnNumber: match.turnNumber },
        createTestServices(),
      ).result,
    ).toMatchObject({ status: "REJECTED", code: "STALE_MATCH_ID" });
    expect(
      applyRoomCommand(
        started,
        { ...base, matchId: match.matchId, turnNumber: match.turnNumber + 1 },
        createTestServices(),
      ).result,
    ).toMatchObject({ status: "REJECTED", code: "STALE_TURN_NUMBER" });
  });

  it("rejects input while a resolution is pending", () => {
    const services = createTestServices();
    const resolving = placeCurrentPlayer(
      startReadyLobby(createReadyLobby(), services),
      services,
    );
    const match = resolving.room.match;
    if (match === null) {
      throw new Error("Expected a resolving match.");
    }
    const current = match.players[match.currentTurnOrderIndex];
    if (current === undefined) {
      throw new Error("Expected a current player.");
    }
    const transition = applyRoomCommand(
      resolving,
      {
        type: "PLACE_ORB",
        clientActionId: "during-resolution",
        actor: actorFor(resolving, current.participantId),
        matchId: match.matchId,
        turnNumber: match.turnNumber,
        row: 2,
        column: 6,
      },
      services,
    );
    expect(transition.result).toMatchObject({
      status: "REJECTED",
      code: "INVALID_SUBSTATE",
    });
  });

  it("completes a stable resolution into the next turn", () => {
    const initialServices = createTestServices({ now: 5_000 });
    const resolving = placeCurrentPlayer(
      startReadyLobby(createReadyLobby(), initialServices),
      initialServices,
    );
    const match = resolving.room.match;
    const pending = match?.pendingResolution;
    if (match === null || pending === null || pending === undefined) {
      throw new Error("Expected pending resolution metadata.");
    }
    const transition = applyRoomCommand(
      resolving,
      {
        type: "COMPLETE_RESOLUTION",
        clientActionId: "complete",
        actor: { type: "SYSTEM" },
        matchId: match.matchId,
        moveId: pending.moveId,
        turnNumber: pending.turnNumber,
      },
      createTestServices({ now: pending.presentationEndsAt }),
    );

    expect(transition.aggregate.room.phase).toBe("RUNNING");
    expect(transition.aggregate.room.match).toMatchObject({
      substate: "AWAITING_INPUT",
      turnNumber: 2,
      pendingResolution: null,
    });
    expect(transition.aggregate.deadlines).toEqual([]);
  });

  it("rejects every invalid principal phase or substate transition", () => {
    const lobby = createReadyLobby();
    const started = startReadyLobby(lobby);
    const resolving = placeCurrentPlayer(started, createTestServices());
    const runningMatch = started.room.match;
    const resolvingMatch = resolving.room.match;
    if (runningMatch === null || resolvingMatch?.pendingResolution == null) {
      throw new Error("Expected running fixtures.");
    }
    const cases: {
      aggregate: RoomAggregate;
      command: RoomCommand;
      code: string;
    }[] = [
      {
        aggregate: started,
        command: {
          type: "START_GAME",
          clientActionId: "start-twice",
          actor: { type: "ADMIN", participantId: "admin" },
        },
        code: "INVALID_PHASE",
      },
      {
        aggregate: lobby,
        command: {
          type: "END_GAME",
          clientActionId: "end-lobby",
          actor: { type: "ADMIN", participantId: "admin" },
          matchId: "none",
          turnNumber: 1,
        },
        code: "INVALID_PHASE",
      },
      {
        aggregate: started,
        command: {
          type: "COMPLETE_RESOLUTION",
          clientActionId: "complete-awaiting",
          actor: { type: "SYSTEM" },
          matchId: runningMatch.matchId,
          moveId: "none",
          turnNumber: runningMatch.turnNumber,
        },
        code: "INVALID_SUBSTATE",
      },
      {
        aggregate: resolving,
        command: {
          type: "RETURN_TO_LOBBY",
          clientActionId: "return-running",
          actor: { type: "ADMIN", participantId: "admin" },
          matchId: resolvingMatch.matchId,
          turnNumber: resolvingMatch.turnNumber,
        },
        code: "INVALID_PHASE",
      },
    ];

    for (const testCase of cases) {
      expect(
        applyRoomCommand(
          testCase.aggregate,
          testCase.command,
          createTestServices(),
        ).result,
      ).toMatchObject({ status: "REJECTED", code: testCase.code });
    }
  });

  it("keeps participant construction fixtures internally consistent", () => {
    expect(createParticipant(0)).toMatchObject({
      id: "admin",
      isAdmin: true,
      lobbyRole: "PLAYING",
    });
  });
});
