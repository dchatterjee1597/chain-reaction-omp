import { env } from "cloudflare:workers";
import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { canonicalSerialize } from "../../src/engine";
import { MAX_PROCESSED_ACTIONS } from "../../src/server/room/constants";
import { RoomSqlRepository } from "../../src/server/room/persistence";
import type {
  ExceptionalDiagnostic,
  RoomAggregate,
  RoomCommand,
  RoomCommandResult,
} from "../../src/server/room/types";

type RoomStub = ReturnType<typeof env.GAME_ROOM.getByName>;

async function availableAggregate(stub: RoomStub): Promise<RoomAggregate> {
  const snapshot = await stub.getAuthoritativeState();
  if (snapshot.status !== "AVAILABLE") {
    throw new Error(`Room unavailable: ${snapshot.code}`);
  }
  return snapshot.aggregate;
}

async function executeApplied(
  stub: RoomStub,
  command: RoomCommand,
): Promise<Extract<RoomCommandResult, { status: "APPLIED" }>> {
  const result = await stub.executeCommand(command);
  if (result.status !== "APPLIED") {
    throw new Error(
      `Expected applied command, received ${result.status}${
        result.status === "REJECTED" ? `:${result.code}` : ""
      }`,
    );
  }
  return result;
}

async function prepareReadyLobby(
  stub: RoomStub,
  playerCount = 2,
): Promise<void> {
  for (let index = 0; index < playerCount; index += 1) {
    const isAdmin = index === 0;
    const participantId = isAdmin ? "admin" : `player-${String(index)}`;
    await executeApplied(stub, {
      type: "REGISTER_APPROVED_PARTICIPANT",
      clientActionId: `register-${participantId}`,
      actor: { type: "SYSTEM" },
      participant: {
        id: participantId,
        isAdmin,
        username: isAdmin ? "Admin" : `Player ${String(index)}`,
        usernameKey: isAdmin ? "admin" : `player ${String(index)}`,
        approvedAt: 100 + index,
      },
    });
    await executeApplied(stub, {
      type: "SET_PARTICIPANT_CONNECTION",
      clientActionId: `connect-${participantId}`,
      actor: { type: "SYSTEM" },
      participantId,
      connected: true,
    });
    await executeApplied(stub, {
      type: "SET_READY",
      clientActionId: `ready-${participantId}`,
      actor: isAdmin
        ? { type: "ADMIN", participantId }
        : { type: "PARTICIPANT", participantId },
      participantId,
      ready: true,
    });
  }
}

async function startMatch(stub: RoomStub): Promise<RoomAggregate> {
  await executeApplied(stub, {
    type: "START_GAME",
    clientActionId: "start-game",
    actor: { type: "ADMIN", participantId: "admin" },
  });
  return availableAggregate(stub);
}

async function placeCurrentPlayer(
  stub: RoomStub,
  postponeDeadline = false,
): Promise<RoomAggregate> {
  const before = await availableAggregate(stub);
  const match = before.room.match;
  if (match === null) {
    throw new Error("Expected an active match.");
  }
  const current = match.players[match.currentTurnOrderIndex];
  if (current === undefined) {
    throw new Error("Expected a current player.");
  }
  const isAdmin = before.room.participants.find(
    (participant) => participant.id === current.participantId,
  )?.isAdmin;
  const command: RoomCommand = {
    type: "PLACE_ORB",
    clientActionId: "place-orb",
    actor: isAdmin
      ? { type: "ADMIN", participantId: current.participantId }
      : { type: "PARTICIPANT", participantId: current.participantId },
    matchId: match.matchId,
    turnNumber: match.turnNumber,
    row: 2,
    column: 5,
  };
  if (postponeDeadline) {
    await runInDurableObject(stub, async (instance, state) => {
      const result = await instance.executeCommand(command);
      expect(result.status).toBe("APPLIED");
      const dueAt = Date.now() + 60_000;
      const roomRow = state.storage.sql
        .exec<{ state_json: string }>(
          "SELECT state_json FROM room_state WHERE singleton = 1",
        )
        .one();
      const room = JSON.parse(roomRow.state_json) as {
        match?: { pendingResolution?: { presentationEndsAt?: number } };
      };
      const deadlineRow = state.storage.sql
        .exec<{ deadline_id: string; payload_json: string }>(
          "SELECT deadline_id, payload_json FROM room_deadlines WHERE kind = 'RESOLUTION_COMPLETE'",
        )
        .one();
      const deadline = JSON.parse(deadlineRow.payload_json) as {
        dueAt?: number;
      };
      if (room.match?.pendingResolution === undefined) {
        throw new Error("Expected pending resolution metadata.");
      }
      room.match.pendingResolution.presentationEndsAt = dueAt;
      deadline.dueAt = dueAt;
      state.storage.sql.exec(
        "UPDATE room_state SET state_json = ? WHERE singleton = 1",
        JSON.stringify(room),
      );
      state.storage.sql.exec(
        `UPDATE room_deadlines SET due_at = ?, payload_json = ?
         WHERE deadline_id = ?`,
        dueAt,
        JSON.stringify(deadline),
        deadlineRow.deadline_id,
      );
      await state.storage.setAlarm(dueAt);
    });
  } else {
    await executeApplied(stub, command);
  }
  return availableAggregate(stub);
}

async function expectExactReconstruction(stub: RoomStub): Promise<void> {
  const before = await availableAggregate(stub);
  await evictDurableObject(stub);
  const after = await availableAggregate(stub);
  expect(canonicalSerialize(after)).toBe(canonicalSerialize(before));
}

describe("GameRoom SQLite persistence", () => {
  it("initializes an empty authoritative room and schema v3", async () => {
    const stub = env.GAME_ROOM.getByName("m2-empty-room");
    const aggregate = await availableAggregate(stub);

    expect(aggregate.room).toMatchObject({
      modelVersion: 1,
      roomRevision: 0,
      phase: "LOBBY",
      participants: [],
      adminConnected: false,
      match: null,
    });
    await runInDurableObject(stub, (_instance, state) => {
      expect(
        state.storage.sql
          .exec<{ version: number }>(
            "SELECT MAX(version) AS version FROM _sql_schema_migrations",
          )
          .one().version,
      ).toBe(3);
      expect(
        state.storage.sql
          .exec<{ count: number }>("SELECT COUNT(*) AS count FROM room_state")
          .one().count,
      ).toBe(1);
    });
  });

  it("runtime-validates internal commands without mutating revision", async () => {
    const stub = env.GAME_ROOM.getByName("m2-invalid-command");
    const result = await stub.executeCommand({ type: "START_GAME" });

    expect(result).toEqual({
      status: "REJECTED",
      code: "INVALID_COMMAND",
      roomRevision: 0,
    });
    expect((await availableAggregate(stub)).room.roomRevision).toBe(0);
  });

  it("returns the exact recorded result for a duplicate clientActionId", async () => {
    const stub = env.GAME_ROOM.getByName("m2-idempotency");
    const command: RoomCommand = {
      type: "REGISTER_APPROVED_PARTICIPANT",
      clientActionId: "same-action",
      actor: { type: "SYSTEM" },
      participant: {
        id: "admin",
        isAdmin: true,
        username: "Admin",
        usernameKey: "admin",
        approvedAt: 1,
      },
    };
    const first = await stub.executeCommand(command);
    const replay = await stub.executeCommand(command);

    expect(replay).toEqual(first);
    const aggregate = await availableAggregate(stub);
    expect(aggregate.room.roomRevision).toBe(1);
    expect(aggregate.room.participants).toHaveLength(1);
  });

  it("preserves idempotency across Durable Object eviction", async () => {
    const stub = env.GAME_ROOM.getByName("m2-idempotency-restart");
    const command: RoomCommand = {
      type: "REGISTER_APPROVED_PARTICIPANT",
      clientActionId: "replay-after-eviction",
      actor: { type: "SYSTEM" },
      participant: {
        id: "admin",
        isAdmin: true,
        username: "Admin",
        usernameKey: "admin",
        approvedAt: 1,
      },
    };
    const first = await stub.executeCommand(command);
    await evictDurableObject(stub);
    const replay = await stub.executeCommand(command);

    expect(replay).toEqual(first);
    expect((await availableAggregate(stub)).room.roomRevision).toBe(1);
  });

  it("bounds the durable processed-action result journal", async () => {
    const stub = env.GAME_ROOM.getByName("m2-bounded-idempotency");
    const aggregate = await availableAggregate(stub);
    await runInDurableObject(stub, (_instance, state) => {
      const repository = new RoomSqlRepository(
        state.storage,
        () => "corruption-diagnostic",
        () => 100,
      );
      for (let index = 0; index < MAX_PROCESSED_ACTIONS + 8; index += 1) {
        repository.persist(
          aggregate,
          `bounded-action-${String(index)}`,
          { status: "REJECTED", code: "NO_STATE_CHANGE", roomRevision: 0 },
          index,
        );
      }

      expect(
        state.storage.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM processed_actions",
          )
          .one().count,
      ).toBe(MAX_PROCESSED_ACTIONS);
      expect(
        state.storage.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM processed_actions WHERE client_action_id = 'bounded-action-0'",
          )
          .one().count,
      ).toBe(0);
      expect(
        state.storage.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM processed_actions WHERE client_action_id = 'bounded-action-519'",
          )
          .one().count,
      ).toBe(1);
    });
  });

  it("reconstructs exact LOBBY state after eviction", async () => {
    const stub = env.GAME_ROOM.getByName("m2-restart-lobby");
    await prepareReadyLobby(stub);
    await expectExactReconstruction(stub);
  });

  it("reconstructs exact RUNNING.AWAITING_INPUT state after eviction", async () => {
    const stub = env.GAME_ROOM.getByName("m2-restart-awaiting");
    await prepareReadyLobby(stub);
    await startMatch(stub);
    await expectExactReconstruction(stub);
  });

  it("reconstructs exact RUNNING.RESOLVING_CASCADE metadata after eviction", async () => {
    const stub = env.GAME_ROOM.getByName("m2-restart-resolving");
    await prepareReadyLobby(stub);
    await startMatch(stub);
    const resolving = await placeCurrentPlayer(stub, true);
    expect(resolving.room.match?.pendingResolution).toMatchObject({
      matchId: resolving.room.match?.matchId,
      turnNumber: 1,
      outcome: { type: "CONTINUE" },
    });
    expect(typeof resolving.room.match?.pendingResolution?.moveId).toBe(
      "string",
    );
    await expectExactReconstruction(stub);
  });

  it("reconstructs exact FINISHED state after eviction", async () => {
    const stub = env.GAME_ROOM.getByName("m2-restart-finished");
    await prepareReadyLobby(stub);
    const running = await startMatch(stub);
    const match = running.room.match;
    if (match === null) {
      throw new Error("Expected an active match.");
    }
    const finishedRoom = {
      ...running.room,
      phase: "FINISHED" as const,
      match: {
        ...match,
        substate: "RESOLVING_CASCADE" as const,
        pendingResolution: null,
        outcome: {
          type: "VICTORY" as const,
          winnerPlayerId: match.players[0]?.participantId ?? "admin",
        },
      },
    };
    await runInDurableObject(stub, async (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE room_state SET state_json = ? WHERE singleton = 1",
        JSON.stringify(finishedRoom),
      );
      state.storage.sql.exec("DELETE FROM room_deadlines");
      await state.storage.deleteAlarm();
    });

    await expectExactReconstruction(stub);
    expect((await availableAggregate(stub)).room.phase).toBe("FINISHED");
  });

  it("schedules the earliest persisted deadline and re-arms after cancellation", async () => {
    const stub = env.GAME_ROOM.getByName("m2-earliest-alarm");
    await prepareReadyLobby(stub, 3);
    await executeApplied(stub, {
      type: "SET_PARTICIPANT_CONNECTION",
      clientActionId: "disconnect-one",
      actor: { type: "SYSTEM" },
      participantId: "player-1",
      connected: false,
    });
    await executeApplied(stub, {
      type: "SET_PARTICIPANT_CONNECTION",
      clientActionId: "disconnect-two",
      actor: { type: "SYSTEM" },
      participantId: "player-2",
      connected: false,
    });
    const disconnected = await availableAggregate(stub);
    const earliest = disconnected.deadlines[0];
    if (earliest === undefined) {
      throw new Error("Expected a scheduled deadline.");
    }
    await runInDurableObject(stub, async (_instance, state) => {
      await expect(state.storage.getAlarm()).resolves.toBe(earliest.dueAt);
    });

    await executeApplied(stub, {
      type: "SET_PARTICIPANT_CONNECTION",
      clientActionId: "restore-one",
      actor: { type: "SYSTEM" },
      participantId:
        earliest.kind === "LOBBY_PARTICIPANT_EXPIRY"
          ? earliest.participantId
          : "player-1",
      connected: true,
    });
    const rearmed = await availableAggregate(stub);
    const next = rearmed.deadlines[0];
    if (next === undefined) {
      throw new Error("Expected the remaining deadline.");
    }
    await runInDurableObject(stub, async (_instance, state) => {
      await expect(state.storage.getAlarm()).resolves.toBe(next.dueAt);
    });
  });

  it("processes all due lobby expiry work and repeated alarms idempotently", async () => {
    const stub = env.GAME_ROOM.getByName("m2-due-alarm");
    await prepareReadyLobby(stub, 3);
    await executeApplied(stub, {
      type: "SET_PARTICIPANT_CONNECTION",
      clientActionId: "disconnect-expiring-one",
      actor: { type: "SYSTEM" },
      participantId: "player-1",
      connected: false,
    });
    await executeApplied(stub, {
      type: "SET_PARTICIPANT_CONNECTION",
      clientActionId: "disconnect-expiring-two",
      actor: { type: "SYSTEM" },
      participantId: "player-2",
      connected: false,
    });
    await runInDurableObject(stub, async (_instance, state) => {
      const dueAt = Date.now() - 1;
      const rows = state.storage.sql
        .exec<{ deadline_id: string; payload_json: string }>(
          "SELECT deadline_id, payload_json FROM room_deadlines",
        )
        .toArray();
      expect(rows).toHaveLength(2);
      for (const row of rows) {
        const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
        payload.dueAt = dueAt;
        state.storage.sql.exec(
          "UPDATE room_deadlines SET due_at = ?, payload_json = ? WHERE deadline_id = ?",
          dueAt,
          JSON.stringify(payload),
          row.deadline_id,
        );
      }
      await state.storage.setAlarm(Date.now() + 60_000);
    });

    await expect(runDurableObjectAlarm(stub)).resolves.toBe(true);
    const after = await availableAggregate(stub);
    expect(
      after.room.participants.map((participant) => participant.id),
    ).toEqual(["admin"]);
    await expect(runDurableObjectAlarm(stub)).resolves.toBe(false);
  });

  it("uses the alarm fallback to complete a pending resolution and re-arm", async () => {
    const stub = env.GAME_ROOM.getByName("m2-resolution-alarm");
    await prepareReadyLobby(stub);
    await startMatch(stub);
    const resolving = await placeCurrentPlayer(stub);
    const resolvingMatch = resolving.room.match;
    const pending = resolvingMatch?.pendingResolution;
    if (resolvingMatch === null || pending === null || pending === undefined) {
      throw new Error("Expected pending resolution metadata.");
    }
    await runInDurableObject(stub, async (_instance, state) => {
      const dueAt = Date.now() - 1;
      const updatedRoom = {
        ...resolving.room,
        match: {
          ...resolvingMatch,
          pendingResolution: { ...pending, presentationEndsAt: dueAt },
        },
      };
      state.storage.sql.exec(
        "UPDATE room_state SET state_json = ? WHERE singleton = 1",
        JSON.stringify(updatedRoom),
      );
      const row = state.storage.sql
        .exec<{ payload_json: string }>(
          "SELECT payload_json FROM room_deadlines WHERE kind = 'RESOLUTION_COMPLETE'",
        )
        .one();
      const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
      payload.dueAt = dueAt;
      state.storage.sql.exec(
        `UPDATE room_deadlines
         SET due_at = ?, payload_json = ?
         WHERE kind = 'RESOLUTION_COMPLETE'`,
        dueAt,
        JSON.stringify(payload),
      );
      await state.storage.setAlarm(Date.now() + 60_000);
    });

    await expect(runDurableObjectAlarm(stub)).resolves.toBe(true);
    expect((await availableAggregate(stub)).room.match).toMatchObject({
      substate: "AWAITING_INPUT",
      pendingResolution: null,
      turnNumber: 2,
    });
  });

  it("persists at most the newest 20 exceptional diagnostics", async () => {
    const stub = env.GAME_ROOM.getByName("m2-bounded-diagnostics");
    const aggregate = await availableAggregate(stub);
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
    await runInDurableObject(stub, (_instance, state) => {
      const repository = new RoomSqlRepository(
        state.storage,
        () => "corruption-diagnostic",
        () => 100,
      );
      repository.persist(
        { ...aggregate, exceptionalDiagnostics: diagnostics },
        "diagnostic-seed-action",
        { status: "REJECTED", code: "NO_STATE_CHANGE", roomRevision: 0 },
        100,
      );
      expect(
        state.storage.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM exceptional_diagnostics",
          )
          .one().count,
      ).toBe(20);
    });
    const loaded = await availableAggregate(stub);
    expect(loaded.exceptionalDiagnostics[0]?.diagnosticId).toBe("diagnostic-5");
    expect(loaded.exceptionalDiagnostics[19]?.diagnosticId).toBe(
      "diagnostic-24",
    );
  });

  it("rechecks the schema after a compatible Worker resumes", async () => {
    const stub = env.GAME_ROOM.getByName("schema-recovery");
    const before = await availableAggregate(stub);
    await runInDurableObject(stub, (_instance, state) => {
      state.storage.sql.exec(
        "INSERT INTO _sql_schema_migrations (version, applied_at) VALUES (999, 1)",
      );
    });
    await evictDurableObject(stub);
    expect(await stub.getAuthoritativeState()).toMatchObject({
      status: "TECHNICAL_UNAVAILABLE",
      code: "SCHEMA_VERSION_UNSUPPORTED",
    });
    await runInDurableObject(stub, (_instance, state) => {
      state.storage.sql.exec(
        "DELETE FROM _sql_schema_migrations WHERE version = 999",
      );
    });
    await evictDurableObject(stub);
    expect(await availableAggregate(stub)).toEqual(before);
  });

  it("quarantines corrupted persisted state and prevents mutations", async () => {
    const stub = env.GAME_ROOM.getByName("m2-corrupted-state");
    await availableAggregate(stub);
    await runInDurableObject(stub, (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE room_state SET state_json = '{\"broken\":true}' WHERE singleton = 1",
      );
    });
    await evictDurableObject(stub);

    const unavailable = await stub.getAuthoritativeState();
    expect(unavailable).toMatchObject({
      status: "TECHNICAL_UNAVAILABLE",
      code: "PERSISTED_STATE_INVALID",
      roomRevision: 0,
    });
    if (unavailable.status !== "TECHNICAL_UNAVAILABLE") {
      throw new Error("Corrupted state was not quarantined.");
    }
    expect(typeof unavailable.diagnosticId).toBe("string");
    const mutation = await stub.executeCommand({
      type: "PROCESS_DUE_DEADLINES",
      clientActionId: "blocked-mutation",
      actor: { type: "SYSTEM" },
    });
    expect(mutation).toEqual(unavailable);
    await runInDurableObject(stub, (_instance, state) => {
      expect(
        state.storage.sql
          .exec<{ status: string }>(
            "SELECT status FROM room_health WHERE singleton = 1",
          )
          .one().status,
      ).toBe("UNAVAILABLE");
      expect(
        state.storage.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM exceptional_diagnostics",
          )
          .one().count,
      ).toBe(1);
    });
  });
});
