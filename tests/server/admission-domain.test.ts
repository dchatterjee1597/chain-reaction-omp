import { describe, expect, it } from "vitest";

import {
  MAX_APPROVED_PARTICIPANTS,
  MAX_PENDING_ADMISSIONS,
  PENDING_ADMISSION_RETENTION_MS,
} from "../../src/server/room/constants";
import { applyRoomCommand } from "../../src/server/room/domain";
import type {
  DomainTransition,
  RoomAggregate,
} from "../../src/server/room/types";
import {
  createParticipant,
  createReadyLobby,
  createTestServices,
  startReadyLobby,
} from "./room-fixtures";

const NOW = 2_000_000;

function submit(
  aggregate: RoomAggregate,
  id = "pending-1",
  username = "New Friend",
): DomainTransition {
  const normalized = username.trim().normalize("NFKC");
  return applyRoomCommand(
    aggregate,
    {
      type: "SUBMIT_ADMISSION",
      clientActionId: `submit-${id}`,
      actor: { type: "SYSTEM" },
      admission: {
        id,
        proposedUsername: normalized,
        usernameKey: normalized.toLocaleLowerCase("en-US"),
        requestedAt: NOW,
        expiresAt: NOW + PENDING_ADMISSION_RETENTION_MS,
      },
    },
    createTestServices({ now: NOW }),
  );
}

function accepted(
  aggregate: RoomAggregate,
  pendingAdmissionId = "pending-1",
  participantId = "approved-guest",
): DomainTransition {
  return applyRoomCommand(
    aggregate,
    {
      type: "ACCEPT_ADMISSION",
      clientActionId: `accept-${pendingAdmissionId}`,
      actor: { type: "ADMIN", participantId: "admin" },
      pendingAdmissionId,
      participantId,
      approvedAt: NOW,
    },
    createTestServices({ now: NOW }),
  );
}

describe("Milestone 3 room admission domain", () => {
  it("rejects submissions while the administrator is offline without a revision", () => {
    const lobby = createReadyLobby();
    const transition = submit({
      ...lobby,
      room: {
        ...lobby.room,
        adminConnected: false,
        participants: lobby.room.participants.map((participant) =>
          participant.isAdmin
            ? { ...participant, connected: false }
            : participant,
        ),
      },
    });

    expect(transition.result).toMatchObject({
      status: "REJECTED",
      code: "ADMIN_NOT_CONNECTED",
      roomRevision: 0,
    });
    expect(transition.mutated).toBe(false);
  });

  it("rejects admission when all eight approved roster slots are occupied", () => {
    expect(
      submit(createReadyLobby(MAX_APPROVED_PARTICIPANTS)).result,
    ).toMatchObject({ status: "REJECTED", code: "ROOM_FULL", roomRevision: 0 });
  });

  it("adds a pending request and restart-safe ten-minute deadline without consuming capacity", () => {
    const transition = submit(createReadyLobby());

    expect(transition.result).toMatchObject({
      status: "APPLIED",
      roomRevision: 1,
      pendingAdmissionId: "pending-1",
    });
    expect(transition.aggregate.room.participants).toHaveLength(2);
    expect(transition.aggregate.room.pendingAdmissions).toEqual([
      {
        id: "pending-1",
        proposedUsername: "New Friend",
        usernameKey: "new friend",
        requestedAt: NOW,
        expiresAt: NOW + PENDING_ADMISSION_RETENTION_MS,
      },
    ]);
    expect(transition.aggregate.deadlines).toContainEqual({
      id: "pending-admission:pending-1",
      kind: "PENDING_ADMISSION_EXPIRY",
      dueAt: NOW + PENDING_ADMISSION_RETENTION_MS,
      pendingAdmissionId: "pending-1",
    });
  });

  it("rejects a thirty-third pending admission without mutating or corrupting the room", () => {
    let aggregate = createReadyLobby();
    for (let index = 0; index < MAX_PENDING_ADMISSIONS; index += 1) {
      const transition = submit(
        aggregate,
        `pending-${String(index)}`,
        `Queued Friend ${String(index)}`,
      );
      expect(transition.result.status).toBe("APPLIED");
      aggregate = transition.aggregate;
    }

    const rejected = submit(
      aggregate,
      "pending-overflow",
      "Queued Friend Overflow",
    );
    expect(rejected.result).toMatchObject({
      status: "REJECTED",
      code: "PENDING_ADMISSION_QUEUE_FULL",
      roomRevision: MAX_PENDING_ADMISSIONS,
    });
    expect(rejected.mutated).toBe(false);
    expect(rejected.aggregate).toBe(aggregate);
    expect(rejected.aggregate.room.pendingAdmissions).toHaveLength(
      MAX_PENDING_ADMISSIONS,
    );
    expect(rejected.aggregate.deadlines).toHaveLength(MAX_PENDING_ADMISSIONS);
  });

  it("rejects equivalent active pending requests and approved-name collisions", () => {
    const first = submit(createReadyLobby()).aggregate;
    expect(submit(first, "pending-2").result).toMatchObject({
      status: "REJECTED",
      code: "DUPLICATE_PENDING_ADMISSION",
    });
    expect(
      submit(createReadyLobby(), "pending-3", "ADMIN").result,
    ).toMatchObject({ status: "REJECTED", code: "DUPLICATE_USERNAME" });
  });

  it("expires pending requests once and treats a stale repeated deadline idempotently", () => {
    const pending = submit(createReadyLobby()).aggregate;
    const first = applyRoomCommand(
      pending,
      {
        type: "PROCESS_DUE_DEADLINES",
        clientActionId: "expire-pending",
        actor: { type: "SYSTEM" },
      },
      createTestServices({ now: NOW + PENDING_ADMISSION_RETENTION_MS }),
    );
    const repeated = applyRoomCommand(
      first.aggregate,
      {
        type: "PROCESS_DUE_DEADLINES",
        clientActionId: "expire-pending-again",
        actor: { type: "SYSTEM" },
      },
      createTestServices({ now: NOW + PENDING_ADMISSION_RETENTION_MS }),
    );

    expect(first.aggregate.room.pendingAdmissions).toEqual([]);
    expect(first.aggregate.room.roomRevision).toBe(2);
    expect(repeated.result).toMatchObject({
      status: "REJECTED",
      code: "NO_DUE_DEADLINE",
      roomRevision: 2,
    });
  });

  it("accepts atomically in LOBBY as Playing and Not Ready", () => {
    const transition = accepted(submit(createReadyLobby()).aggregate);
    const participant = transition.aggregate.room.participants.at(-1);

    expect(transition.result).toMatchObject({
      status: "APPLIED",
      participantId: "approved-guest",
      pendingAdmissionId: "pending-1",
    });
    expect(participant).toMatchObject({
      id: "approved-guest",
      username: "New Friend",
      lobbyRole: "PLAYING",
      ready: false,
      connected: false,
    });
    expect(transition.aggregate.room.pendingAdmissions).toEqual([]);
  });

  it("revalidates capacity and username uniqueness when accepting", () => {
    const pending = submit(createReadyLobby()).aggregate;
    const full: RoomAggregate = {
      ...pending,
      room: {
        ...pending.room,
        participants: Array.from(
          { length: MAX_APPROVED_PARTICIPANTS },
          (_, index) => createParticipant(index),
        ),
      },
    };
    expect(accepted(full).result).toMatchObject({
      status: "REJECTED",
      code: "ROOM_FULL",
    });

    const collision: RoomAggregate = {
      ...pending,
      room: {
        ...pending.room,
        participants: [
          ...pending.room.participants,
          createParticipant(3, {
            username: "New Friend",
            usernameKey: "new friend",
          }),
        ],
      },
    };
    expect(accepted(collision).result).toMatchObject({
      status: "REJECTED",
      code: "DUPLICATE_USERNAME",
    });
  });

  it("keeps a ninth request pending until an approved guest is removed", () => {
    const pending = submit(createReadyLobby(7)).aggregate;
    const finalOccupant = createParticipant(7);
    const full: RoomAggregate = {
      ...pending,
      room: {
        ...pending.room,
        participants: [...pending.room.participants, finalOccupant],
      },
    };

    const rejected = accepted(full);
    expect(rejected.result).toMatchObject({
      status: "REJECTED",
      code: "ROOM_FULL",
    });
    expect(rejected.aggregate.room.participants).toHaveLength(8);
    expect(rejected.aggregate.room.pendingAdmissions).toHaveLength(1);

    const removed = applyRoomCommand(
      rejected.aggregate,
      {
        type: "REMOVE_APPROVED_GUEST",
        clientActionId: "free-capacity",
        actor: { type: "ADMIN", participantId: "admin" },
        participantId: finalOccupant.id,
      },
      createTestServices({ now: NOW }),
    );
    expect(removed.result.status).toBe("APPLIED");
    expect(removed.aggregate.room.participants).toHaveLength(7);

    const admitted = accepted(removed.aggregate);
    expect(admitted.result.status).toBe("APPLIED");
    expect(admitted.aggregate.room.participants).toHaveLength(8);
    expect(admitted.aggregate.room.pendingAdmissions).toEqual([]);
  });

  it("accepts during RUNNING as a spectator outside the fixed match roster", () => {
    const withPending = submit(createReadyLobby()).aggregate;
    const running = startReadyLobby(
      withPending,
      createTestServices({ now: NOW }),
    );
    const matchPlayerIds = running.room.match?.players.map(
      ({ participantId }) => participantId,
    );
    const transition = accepted(running);

    expect(transition.aggregate.room.participants.at(-1)).toMatchObject({
      id: "approved-guest",
      lobbyRole: "SPECTATING",
      ready: false,
    });
    expect(
      transition.aggregate.room.match?.players.map(
        ({ participantId }) => participantId,
      ),
    ).toEqual(matchPlayerIds);
  });

  it("accepts during FINISHED as a spectator", () => {
    const withPending = submit(createReadyLobby()).aggregate;
    const running = startReadyLobby(
      withPending,
      createTestServices({ now: NOW }),
    );
    const match = running.room.match;
    if (match === null) {
      throw new Error("Expected match fixture.");
    }
    const finished: RoomAggregate = {
      ...running,
      room: {
        ...running.room,
        phase: "FINISHED",
        match: {
          ...match,
          outcome: {
            type: "VICTORY",
            winnerPlayerId: match.players[0]?.participantId ?? "admin",
          },
        },
      },
    };

    expect(accepted(finished).aggregate.room.participants.at(-1)).toMatchObject(
      {
        lobbyRole: "SPECTATING",
        ready: false,
      },
    );
  });

  it("requires administrator authority for acceptance and denial", () => {
    const pending = submit(createReadyLobby()).aggregate;
    const unauthorizedAccept = applyRoomCommand(
      pending,
      {
        type: "ACCEPT_ADMISSION",
        clientActionId: "guest-accept",
        actor: { type: "PARTICIPANT", participantId: "player-1" },
        pendingAdmissionId: "pending-1",
        participantId: "guest",
        approvedAt: NOW,
      },
      createTestServices({ now: NOW }),
    );
    const unauthorizedDeny = applyRoomCommand(
      pending,
      {
        type: "DENY_ADMISSION",
        clientActionId: "guest-deny",
        actor: { type: "PARTICIPANT", participantId: "player-1" },
        pendingAdmissionId: "pending-1",
      },
      createTestServices({ now: NOW }),
    );

    expect(unauthorizedAccept.result).toMatchObject({
      status: "REJECTED",
      code: "ADMIN_REQUIRED",
    });
    expect(unauthorizedDeny.result).toMatchObject({
      status: "REJECTED",
      code: "ADMIN_REQUIRED",
    });
  });

  it("denies by removing the request and deadline", () => {
    const pending = submit(createReadyLobby()).aggregate;
    const transition = applyRoomCommand(
      pending,
      {
        type: "DENY_ADMISSION",
        clientActionId: "admin-deny",
        actor: { type: "ADMIN", participantId: "admin" },
        pendingAdmissionId: "pending-1",
      },
      createTestServices({ now: NOW }),
    );

    expect(transition.aggregate.room.pendingAdmissions).toEqual([]);
    expect(transition.aggregate.deadlines).toEqual([]);
    expect(transition.aggregate.room.roomRevision).toBe(2);
  });

  it("removes only non-administrator guests in LOBBY and exposes revocation metadata", () => {
    const lobby = createReadyLobby();
    const removed = applyRoomCommand(
      lobby,
      {
        type: "REMOVE_APPROVED_GUEST",
        clientActionId: "remove-player",
        actor: { type: "ADMIN", participantId: "admin" },
        participantId: "player-1",
      },
      createTestServices({ now: NOW }),
    );
    const adminRemoval = applyRoomCommand(
      lobby,
      {
        type: "REMOVE_APPROVED_GUEST",
        clientActionId: "remove-admin",
        actor: { type: "ADMIN", participantId: "admin" },
        participantId: "admin",
      },
      createTestServices({ now: NOW }),
    );

    expect(removed.result).toMatchObject({
      status: "APPLIED",
      revokedParticipantId: "player-1",
    });
    expect(removed.aggregate.room.participants).toHaveLength(1);
    expect(adminRemoval.result).toMatchObject({
      status: "REJECTED",
      code: "ADMIN_CANNOT_BE_REMOVED",
    });
  });

  it("edits only the authenticated participant in LOBBY and resets Ready", () => {
    const lobby = createReadyLobby();
    const edited = applyRoomCommand(
      lobby,
      {
        type: "EDIT_PARTICIPANT_USERNAME",
        clientActionId: "edit-self",
        actor: { type: "PARTICIPANT", participantId: "player-1" },
        participantId: "player-1",
        username: "Renamed",
        usernameKey: "renamed",
      },
      createTestServices({ now: NOW }),
    );
    const other = applyRoomCommand(
      lobby,
      {
        type: "EDIT_PARTICIPANT_USERNAME",
        clientActionId: "edit-other",
        actor: { type: "PARTICIPANT", participantId: "player-1" },
        participantId: "admin",
        username: "Not Allowed",
        usernameKey: "not allowed",
      },
      createTestServices({ now: NOW }),
    );

    expect(edited.aggregate.room.participants[1]).toMatchObject({
      username: "Renamed",
      usernameKey: "renamed",
      ready: false,
    });
    expect(other.result).toMatchObject({
      status: "REJECTED",
      code: "UNAUTHORIZED",
    });
  });

  it("allows the administrator to edit their own name but not outside LOBBY", () => {
    const lobby = createReadyLobby();
    const adminEdit = applyRoomCommand(
      lobby,
      {
        type: "EDIT_PARTICIPANT_USERNAME",
        clientActionId: "edit-admin",
        actor: { type: "ADMIN", participantId: "admin" },
        participantId: "admin",
        username: "Host",
        usernameKey: "host",
      },
      createTestServices({ now: NOW }),
    );
    const running = startReadyLobby(lobby);
    const lateEdit = applyRoomCommand(
      running,
      {
        type: "EDIT_PARTICIPANT_USERNAME",
        clientActionId: "late-edit",
        actor: { type: "ADMIN", participantId: "admin" },
        participantId: "admin",
        username: "Host",
        usernameKey: "host",
      },
      createTestServices({ now: NOW }),
    );

    expect(adminEdit.result.status).toBe("APPLIED");
    expect(adminEdit.aggregate.room.participants[0]?.ready).toBe(false);
    expect(lateEdit.result).toMatchObject({
      status: "REJECTED",
      code: "INVALID_PHASE",
    });
  });
});
