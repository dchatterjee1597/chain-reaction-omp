import type {
  Participant,
  PendingAdmission,
  RoomPhase,
  RoomState,
} from "../room/types";

export type PublicParticipant = Readonly<{
  id: string;
  username: string;
  isAdmin: boolean;
  connected: boolean;
  lobbyRole: "PLAYING" | "SPECTATING";
  ready: boolean;
}>;

export type LobbyPrerequisites = Readonly<{
  adminConnectedAndReady: boolean;
  playingParticipantCountValid: boolean;
  usernamesUnique: boolean;
  allPlayingParticipantsReady: boolean;
  allSatisfied: boolean;
}>;

export type LobbySnapshot = Readonly<{
  phase: RoomPhase;
  roomRevision: number;
  currentParticipantId: string;
  adminConnected: boolean;
  adminHoldExpiresAt: number | null;
  roster: readonly PublicParticipant[];
  prerequisites: LobbyPrerequisites;
}>;

export type SessionSummary =
  | Readonly<{ category: "UNAUTHENTICATED" }>
  | Readonly<{ category: "TECHNICAL_UNAVAILABLE" }>
  | Readonly<{
      category: "TECHNICAL_UNAVAILABLE";
      code: string;
      diagnosticId: string;
    }>
  | Readonly<{
      category: "INVITATION_ACCESS";
      expiresAt: number;
      hostAvailable: boolean;
      roomFull: boolean;
    }>
  | Readonly<{
      category: "PENDING_ADMISSION";
      requestId: string;
      proposedUsername: string;
      expiresAt: number;
    }>
  | Readonly<{
      category: "DENIED_ADMISSION";
      retryAfterSeconds: number;
    }>
  | Readonly<{
      category: "GUEST";
      participant: PublicParticipant;
      phase: RoomPhase;
      roomRevision: number;
      lobby: LobbySnapshot;
    }>
  | Readonly<{
      category: "ADMIN";
      participant: PublicParticipant;
      phase: RoomPhase;
      roomRevision: number;
      roster: readonly PublicParticipant[];
      lobby: LobbySnapshot;
      pendingAdmissions: readonly Pick<
        PendingAdmission,
        "id" | "proposedUsername" | "requestedAt" | "expiresAt"
      >[];
    }>;

export type SecurityMutationResult =
  | Readonly<{
      status: "OK";
      roomRevision: number;
      participantId: string | null;
      pendingAdmissionId: string | null;
      revokedParticipantId: string | null;
      expiresAt: number | null;
      replayed: boolean;
      sessionDisposition:
        | "EXISTING_GUEST"
        | "EXISTING_PENDING"
        | "NEW_PENDING"
        | "RECOVERED_GUEST"
        | "RECOVERED_PENDING"
        | "RECOVERED_DENIED"
        | null;
    }>
  | Readonly<{
      status: "REJECTED";
      code: string;
      roomRevision: number;
      retryAfterSeconds: number;
    }>
  | Readonly<{
      status: "TECHNICAL_UNAVAILABLE";
      code: string;
      roomRevision: number;
      diagnosticId: string;
    }>;

export type RateLimitCheckResult =
  | Readonly<{
      status: "OK";
      allowed: boolean;
      retryAfterSeconds: number;
    }>
  | Readonly<{
      status: "TECHNICAL_UNAVAILABLE";
      code: string;
      roomRevision: number;
      diagnosticId: string;
    }>;

export function toPublicParticipant(
  participant: Participant,
): PublicParticipant {
  return {
    id: participant.id,
    username: participant.username,
    isAdmin: participant.isAdmin,
    connected: participant.connected,
    lobbyRole: participant.lobbyRole,
    ready: participant.ready,
  };
}

export function toLobbySnapshot(
  room: RoomState,
  currentParticipantId: string,
): LobbySnapshot {
  const admin = room.participants.find((participant) => participant.isAdmin);
  const playingParticipants = room.participants.filter(
    (participant) => participant.lobbyRole === "PLAYING",
  );
  const adminConnectedAndReady =
    room.adminConnected &&
    admin?.connected === true &&
    admin.lobbyRole === "PLAYING" &&
    admin.ready;
  const playingParticipantCountValid =
    playingParticipants.length >= 2 && playingParticipants.length <= 8;
  const usernamesUnique =
    new Set(room.participants.map((participant) => participant.usernameKey))
      .size === room.participants.length;
  const allPlayingParticipantsReady = playingParticipants.every(
    (participant) => participant.ready,
  );

  return {
    phase: room.phase,
    roomRevision: room.roomRevision,
    currentParticipantId,
    adminConnected: room.adminConnected,
    adminHoldExpiresAt: room.adminHoldExpiresAt,
    roster: room.participants.map(toPublicParticipant),
    prerequisites: {
      adminConnectedAndReady,
      playingParticipantCountValid,
      usernamesUnique,
      allPlayingParticipantsReady,
      allSatisfied:
        adminConnectedAndReady &&
        playingParticipantCountValid &&
        usernamesUnique &&
        allPlayingParticipantsReady,
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nullableId(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && value.length > 0);
}

export function parseStoredSecurityMutationResult(
  value: unknown,
): Extract<SecurityMutationResult, { status: "OK" }> | null {
  if (
    !isRecord(value) ||
    value.status !== "OK" ||
    !Number.isSafeInteger(value.roomRevision) ||
    typeof value.roomRevision !== "number" ||
    value.roomRevision < 0 ||
    !nullableId(value.participantId) ||
    !nullableId(value.pendingAdmissionId) ||
    !nullableId(value.revokedParticipantId) ||
    !(
      value.expiresAt === null ||
      (typeof value.expiresAt === "number" &&
        Number.isSafeInteger(value.expiresAt) &&
        value.expiresAt > 0)
    ) ||
    typeof value.replayed !== "boolean" ||
    !(
      value.sessionDisposition === null ||
      value.sessionDisposition === "EXISTING_GUEST" ||
      value.sessionDisposition === "EXISTING_PENDING" ||
      value.sessionDisposition === "NEW_PENDING" ||
      value.sessionDisposition === "RECOVERED_GUEST" ||
      value.sessionDisposition === "RECOVERED_PENDING" ||
      value.sessionDisposition === "RECOVERED_DENIED"
    )
  ) {
    return null;
  }
  return {
    status: "OK",
    roomRevision: value.roomRevision,
    participantId: value.participantId,
    pendingAdmissionId: value.pendingAdmissionId,
    revokedParticipantId: value.revokedParticipantId,
    expiresAt: value.expiresAt,
    replayed: value.replayed,
    sessionDisposition: value.sessionDisposition,
  };
}
