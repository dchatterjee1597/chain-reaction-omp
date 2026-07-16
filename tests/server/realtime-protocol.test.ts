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
import { createReadyLobby } from "./room-fixtures";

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
      /credential|verifier|privacyKey|rate.?limit|diagnostic|sessionId|secret|security/iu,
    );
  });
});
