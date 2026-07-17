import { describe, expect, it } from "vitest";

import {
  PROTOCOL_VERSION,
  parseClientAction,
  parseServerEvent,
} from "../../src/shared/protocol";
import {
  CONNECTION_ATTACHMENT_VERSION,
  connectionTags,
  getConnectionStaleAt,
  parseConnectionAttachment,
  type ConnectionAttachment,
} from "../../src/server/realtime/attachment";
import { buildFullSnapshot } from "../../src/server/realtime/snapshots";
import type { RoomAggregate } from "../../src/server/room/types";
import { createReadyLobby, startReadyLobby } from "./room-fixtures";

function finishedAggregate(
  outcome:
    | Readonly<{ type: "VICTORY"; winnerPlayerId: string }>
    | Readonly<{
        type: "TECHNICAL_DRAW";
        code: "CASCADE_CYCLE_DETECTED";
        diagnosticId: string;
      }>
    | Readonly<{
        type: "TECHNICAL_ERROR";
        code: string;
        diagnosticId: string;
      }>,
): RoomAggregate {
  const running = startReadyLobby(createReadyLobby());
  if (running.room.match === null) {
    throw new Error("Expected match fixture.");
  }
  return {
    ...running,
    room: {
      ...running.room,
      phase: "FINISHED",
      match: { ...running.room.match, outcome, pendingResolution: null },
    },
  };
}

const attachment: ConnectionAttachment = {
  attachmentVersion: CONNECTION_ATTACHMENT_VERSION,
  protocolVersion: PROTOCOL_VERSION,
  connectionId: "connection-1",
  sessionId: "session-1",
  category: "ADMIN",
  participantId: "admin",
  pendingAdmissionId: null,
  acceptedAt: 1_000,
  lastHeartbeatAt: null,
  controlling: true,
  connectionEpoch: "epoch-1",
  protocolViolationCount: 0,
  messageWindowStartedAt: 1_000,
  messageCount: 0,
};

function aggregateWithPending(): RoomAggregate {
  const aggregate = createReadyLobby();
  return {
    ...aggregate,
    room: {
      ...aggregate.room,
      pendingAdmissions: [
        {
          id: "pending-1",
          proposedUsername: "Waiting Guest",
          usernameKey: "waiting guest",
          requestedAt: 2_000,
          expiresAt: 20_000,
        },
      ],
    },
  };
}

describe("version-one realtime protocol validation", () => {
  it("accepts an exact valid state-changing action", () => {
    expect(
      parseClientAction({
        protocolVersion: PROTOCOL_VERSION,
        type: "SET_READY",
        payload: { clientActionId: "action-1", ready: true },
      }),
    ).toEqual({
      status: "OK",
      action: {
        protocolVersion: PROTOCOL_VERSION,
        type: "SET_READY",
        payload: { clientActionId: "action-1", ready: true },
      },
    });
  });

  it("separates unsupported versions from malformed messages", () => {
    expect(
      parseClientAction({
        protocolVersion: "chain-reaction.v2",
        type: "REQUEST_FULL_SNAPSHOT",
        payload: {},
      }),
    ).toEqual({ status: "PROTOCOL_MISMATCH" });
  });

  it.each([
    [
      "unknown type",
      { protocolVersion: PROTOCOL_VERSION, type: "NOPE", payload: {} },
    ],
    [
      "extra field",
      {
        protocolVersion: PROTOCOL_VERSION,
        type: "SET_READY",
        payload: { clientActionId: "action-1", ready: true, actorId: "admin" },
      },
    ],
    [
      "invalid identifier",
      {
        protocolVersion: PROTOCOL_VERSION,
        type: "SET_READY",
        payload: { clientActionId: "not allowed/secret", ready: true },
      },
    ],
    [
      "invalid board coordinate",
      {
        protocolVersion: PROTOCOL_VERSION,
        type: "PLACE_ORB",
        payload: {
          clientActionId: "action-1",
          matchId: "match-1",
          turnNumber: 1,
          row: 6,
          column: 0,
        },
      },
    ],
    [
      "invalid turn",
      {
        protocolVersion: PROTOCOL_VERSION,
        type: "PLACE_ORB",
        payload: {
          clientActionId: "action-1",
          matchId: "match-1",
          turnNumber: 0,
          row: 0,
          column: 0,
        },
      },
    ],
  ])("rejects %s", (_label, value) => {
    expect(parseClientAction(value)).toEqual({ status: "INVALID" });
  });

  it("rejects server events with forbidden fields or invalid revisions", () => {
    expect(
      parseServerEvent({
        protocolVersion: PROTOCOL_VERSION,
        type: "HOST_PRESENCE_CHANGED",
        roomRevision: -1,
        matchId: null,
        payload: { connected: true, verifier: "secret" },
      }),
    ).toBeNull();
  });
});

describe("hibernation attachment validation", () => {
  it("round-trips the exact safe attachment schema", () => {
    expect(parseConnectionAttachment(structuredClone(attachment))).toEqual(
      attachment,
    );
  });

  it.each([
    ["extra credential", { ...attachment, credentialVerifier: "secret" }],
    ["missing session", { ...attachment, sessionId: undefined }],
    ["wrong version", { ...attachment, attachmentVersion: 2 }],
    [
      "pending controller",
      {
        ...attachment,
        category: "PENDING_ADMISSION",
        participantId: null,
        pendingAdmissionId: "pending-1",
        controlling: true,
      },
    ],
  ])("rejects an attachment with %s", (_label, value) => {
    expect(parseConnectionAttachment(value)).toBeNull();
  });

  it("derives stable tags without exposing credentials", () => {
    expect(connectionTags(attachment)).toEqual([
      "session:session-1",
      "category:ADMIN",
      "participant:admin",
    ]);
  });

  it("uses the initial grace then the heartbeat stale threshold", () => {
    expect(getConnectionStaleAt(attachment, 30_000, 65_000)).toBe(31_000);
    expect(
      getConnectionStaleAt(
        { ...attachment, lastHeartbeatAt: 5_000 },
        30_000,
        65_000,
      ),
    ).toBe(70_000);
  });
});

describe("role-aware full snapshots", () => {
  it("gives administrators pending requests and guests no pending field", () => {
    const aggregate = aggregateWithPending();
    const admin = buildFullSnapshot(aggregate, {
      sessionId: "session-admin",
      category: "ADMIN",
      participantId: "admin",
      pendingAdmissionId: null,
    });
    const guest = buildFullSnapshot(aggregate, {
      sessionId: "session-guest",
      category: "GUEST",
      participantId: "player-1",
      pendingAdmissionId: null,
    });
    expect(admin?.category).toBe("ADMIN");
    expect(admin).toHaveProperty("pendingAdmissions", [
      expect.objectContaining({ id: "pending-1" }),
    ]);
    expect(guest?.category).toBe("GUEST");
    expect(guest).not.toHaveProperty("pendingAdmissions");
  });

  it("limits a pending snapshot to its own request", () => {
    const snapshot = buildFullSnapshot(aggregateWithPending(), {
      sessionId: "session-pending",
      category: "PENDING_ADMISSION",
      participantId: null,
      pendingAdmissionId: "pending-1",
    });
    expect(snapshot).toEqual({
      category: "PENDING_ADMISSION",
      request: {
        id: "pending-1",
        proposedUsername: "Waiting Guest",
        expiresAt: 20_000,
        status: "PENDING",
      },
      hostAvailable: true,
      admissionAvailable: true,
      roomFull: false,
      roomPhase: "LOBBY",
    });
  });

  it("limits invitations to exactly generic availability", () => {
    const snapshot = buildFullSnapshot(aggregateWithPending(), {
      sessionId: "session-invitation",
      category: "INVITATION_ACCESS",
      participantId: null,
      pendingAdmissionId: null,
    });
    expect(snapshot).toEqual({
      category: "INVITATION_ACCESS",
      hostAvailable: true,
      admissionAvailable: true,
      roomFull: false,
    });
    expect(Object.keys(snapshot ?? {}).sort()).toEqual([
      "admissionAvailable",
      "category",
      "hostAvailable",
      "roomFull",
    ]);
    for (const forbidden of [
      "roomPhase",
      "roster",
      "pendingAdmissions",
      "pendingAdmission",
      "participant",
      "participantId",
      "match",
      "matchState",
      "credential",
      "verifier",
      "sessionId",
      "diagnostics",
      "rateLimit",
      "security",
      "secret",
    ]) {
      expect(snapshot).not.toHaveProperty(forbidden);
    }
  });

  it("runtime-validates the exact invitation snapshot and rejects room phase", () => {
    const event = {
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
        },
      },
    } as const;
    expect(parseServerEvent(event)).toEqual(event);
    expect(
      parseServerEvent({
        ...event,
        payload: {
          snapshot: { ...event.payload.snapshot, roomPhase: "LOBBY" },
        },
      }),
    ).toBeNull();
  });

  it("never serializes security-only room or session material", () => {
    const snapshots = [
      buildFullSnapshot(aggregateWithPending(), {
        sessionId: "session-admin",
        category: "ADMIN",
        participantId: "admin",
        pendingAdmissionId: null,
      }),
      buildFullSnapshot(aggregateWithPending(), {
        sessionId: "session-invitation",
        category: "INVITATION_ACCESS",
        participantId: null,
        pendingAdmissionId: null,
      }),
    ];
    const serialized = JSON.stringify(snapshots);
    expect(serialized).not.toMatch(
      /credential|verifier|privacyKey|rate.?limit|preMoveBoardHash|lastProcessedBoardHash|explosionCount|waveCount|sessionId|secret|security/iu,
    );
  });

  it("builds role-consistent victory snapshots without diagnostic data", () => {
    const aggregate = finishedAggregate({
      type: "VICTORY",
      winnerPlayerId: "player-1",
    });
    const admin = buildFullSnapshot(aggregate, {
      sessionId: "session-admin",
      category: "ADMIN",
      participantId: "admin",
      pendingAdmissionId: null,
    });
    const guest = buildFullSnapshot(aggregate, {
      sessionId: "session-guest",
      category: "GUEST",
      participantId: "player-1",
      pendingAdmissionId: null,
    });
    expect(admin).toMatchObject({
      category: "ADMIN",
      match: { outcome: { type: "VICTORY", winnerPlayerId: "player-1" } },
      technicalDiagnostic: null,
    });
    expect(guest).toMatchObject({
      category: "GUEST",
      match: { outcome: { type: "VICTORY", winnerPlayerId: "player-1" } },
    });
    expect(guest).not.toHaveProperty("technicalDiagnostic");
  });

  it.each([
    [
      "draw",
      {
        type: "TECHNICAL_DRAW" as const,
        code: "CASCADE_CYCLE_DETECTED" as const,
        diagnosticId: "diagnostic-draw-1",
      },
    ],
    [
      "error",
      {
        type: "TECHNICAL_ERROR" as const,
        code: "CASCADE_SAFETY_LIMIT_EXCEEDED",
        diagnosticId: "diagnostic-error-1",
      },
    ],
  ])(
    "discloses safe technical %s details only in the administrator snapshot",
    (_label, outcome) => {
      const aggregate = finishedAggregate(outcome);
      const admin = buildFullSnapshot(aggregate, {
        sessionId: "session-admin",
        category: "ADMIN",
        participantId: "admin",
        pendingAdmissionId: null,
      });
      const guest = buildFullSnapshot(aggregate, {
        sessionId: "session-guest",
        category: "GUEST",
        participantId: "player-1",
        pendingAdmissionId: null,
      });
      expect(admin).toMatchObject({
        category: "ADMIN",
        match: { outcome: { type: outcome.type } },
        technicalDiagnostic: {
          code: outcome.code,
          diagnosticId: outcome.diagnosticId,
        },
      });
      expect(guest).toMatchObject({
        category: "GUEST",
        match: { outcome: { type: outcome.type } },
      });
      expect(guest).not.toHaveProperty("technicalDiagnostic");
      const serialized = JSON.stringify(guest);
      expect(serialized).not.toContain(outcome.code);
      expect(serialized).not.toContain(outcome.diagnosticId);
      expect(serialized).not.toMatch(
        /diagnosticId|outcomeCode|preMoveBoardHash|lastProcessedBoardHash|explosionCount|waveCount|credential|secret|sessionId/iu,
      );
    },
  );

  it("restores the exact persisted administrator hold deadline to authenticated snapshots only", () => {
    const running = startReadyLobby(createReadyLobby());
    const held: RoomAggregate = {
      ...running,
      room: {
        ...running.room,
        adminConnected: false,
        adminHoldExpiresAt: 9_999_999,
        participants: running.room.participants.map((participant) =>
          participant.isAdmin
            ? { ...participant, connected: false }
            : participant,
        ),
      },
    };
    for (const [category, participantId] of [
      ["ADMIN", "admin"],
      ["GUEST", "player-1"],
    ] as const) {
      expect(
        buildFullSnapshot(held, {
          sessionId: `session-${category}`,
          category,
          participantId,
          pendingAdmissionId: null,
        }),
      ).toHaveProperty("lobby.adminHoldExpiresAt", 9_999_999);
    }
    expect(
      buildFullSnapshot(held, {
        sessionId: "session-invitation",
        category: "INVITATION_ACCESS",
        participantId: null,
        pendingAdmissionId: null,
      }),
    ).not.toHaveProperty("adminHoldExpiresAt");
  });
});

describe("result snapshot runtime validation", () => {
  it("accepts exact role-aware technical snapshots and rejects diagnostic leaks or malformed combinations", () => {
    const aggregate = finishedAggregate({
      type: "TECHNICAL_DRAW",
      code: "CASCADE_CYCLE_DETECTED",
      diagnosticId: "diagnostic-draw-1",
    });
    const admin = buildFullSnapshot(aggregate, {
      sessionId: "session-admin",
      category: "ADMIN",
      participantId: "admin",
      pendingAdmissionId: null,
    });
    const guest = buildFullSnapshot(aggregate, {
      sessionId: "session-guest",
      category: "GUEST",
      participantId: "player-1",
      pendingAdmissionId: null,
    });
    const event = (snapshot: NonNullable<typeof admin>) => ({
      protocolVersion: PROTOCOL_VERSION,
      type: "FULL_SNAPSHOT" as const,
      roomRevision: aggregate.room.roomRevision,
      matchId: aggregate.room.match?.matchId ?? null,
      payload: { snapshot },
    });
    if (admin?.category !== "ADMIN" || guest?.category !== "GUEST") {
      throw new Error("Expected snapshots.");
    }
    expect(parseServerEvent(event(admin))).toEqual(event(admin));
    expect(parseServerEvent(event(guest))).toEqual(event(guest));
    expect(
      parseServerEvent(
        event({
          ...guest,
          technicalDiagnostic: {
            code: "CASCADE_CYCLE_DETECTED",
            diagnosticId: "leaked-id",
          },
        } as never),
      ),
    ).toBeNull();
    expect(
      parseServerEvent(
        event({ ...admin, technicalDiagnostic: { code: "X" } } as never),
      ),
    ).toBeNull();
    expect(
      parseServerEvent(
        event({
          ...admin,
          match:
            admin.match === null
              ? null
              : { ...admin.match, outcome: { type: "VICTORY" } },
        } as never),
      ),
    ).toBeNull();
    expect(
      parseServerEvent(
        event({
          ...admin,
          lobby: { ...admin.lobby, phase: "RUNNING" },
        }),
      ),
    ).toBeNull();
  });

  it("keeps MATCH_FINISHED concise and guest-safe", () => {
    const event = {
      protocolVersion: PROTOCOL_VERSION,
      type: "MATCH_FINISHED" as const,
      roomRevision: 8,
      matchId: "match-1",
      payload: { outcome: { type: "TECHNICAL_ERROR" as const } },
    };
    expect(parseServerEvent(event)).toEqual(event);
    expect(
      parseServerEvent({
        ...event,
        payload: {
          outcome: {
            type: "TECHNICAL_ERROR",
            code: "PRIVATE_CODE",
          },
        },
      }),
    ).toBeNull();
    expect(
      parseServerEvent({
        ...event,
        payload: {
          outcome: {
            type: "VICTORY",
            winnerPlayerId: "player-1",
            diagnosticId: "forbidden",
          },
        },
      }),
    ).toBeNull();
  });
});
