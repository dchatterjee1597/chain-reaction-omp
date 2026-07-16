import type { Participant, PendingAdmission, RoomPhase } from "../room/types";

export type PublicParticipant = Readonly<{
  id: string;
  username: string;
  isAdmin: boolean;
  lobbyRole: "PLAYING" | "SPECTATING";
  ready: boolean;
}>;

export type SessionSummary =
  | Readonly<{ category: "UNAUTHENTICATED" }>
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
    }>
  | Readonly<{
      category: "ADMIN";
      participant: PublicParticipant;
      phase: RoomPhase;
      roomRevision: number;
      roster: readonly PublicParticipant[];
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
        "EXISTING_GUEST" | "EXISTING_PENDING" | "NEW_PENDING" | null;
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
    lobbyRole: participant.lobbyRole,
    ready: participant.ready,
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
      value.sessionDisposition === "NEW_PENDING"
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
