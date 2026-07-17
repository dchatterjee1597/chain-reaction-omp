import type {
  AdministratorTechnicalDiagnostic,
  FullSnapshot,
  PublicMatchOutcome,
  PublicMatchSnapshot,
} from "../../shared/protocol";
import { MAX_APPROVED_PARTICIPANTS } from "../room/constants";
import type { MatchState, RoomAggregate } from "../room/types";
import { toLobbySnapshot, toPublicParticipant } from "../security/rpc";
import type { SecuritySession } from "../security/types";
import type { ConnectionCategory } from "./attachment";

export type ResolvedConnectionIdentity = Readonly<{
  sessionId: string;
  category: ConnectionCategory;
  participantId: string | null;
  pendingAdmissionId: string | null;
}>;

export function resolveConnectionIdentity(
  aggregate: RoomAggregate,
  session: SecuritySession | null,
  now: number,
): ResolvedConnectionIdentity | null {
  if (session?.status !== "ACTIVE" || session.expiresAt <= now) {
    return null;
  }
  if (session.kind === "ADMIN" || session.kind === "GUEST") {
    const participant = aggregate.room.participants.find(
      ({ id }) => id === session.participantId,
    );
    if (
      participant === undefined ||
      (session.kind === "ADMIN" && !participant.isAdmin) ||
      (session.kind === "GUEST" && participant.isAdmin)
    ) {
      return null;
    }
    return {
      sessionId: session.sessionId,
      category: session.kind,
      participantId: participant.id,
      pendingAdmissionId: null,
    };
  }
  if (session.kind === "PENDING") {
    const admission = aggregate.room.pendingAdmissions.find(
      ({ id }) => id === session.pendingAdmissionId,
    );
    return admission === undefined
      ? null
      : {
          sessionId: session.sessionId,
          category: "PENDING_ADMISSION",
          participantId: null,
          pendingAdmissionId: admission.id,
        };
  }
  return {
    sessionId: session.sessionId,
    category: "INVITATION_ACCESS",
    participantId: null,
    pendingAdmissionId: null,
  };
}

function publicOutcome(match: MatchState): PublicMatchOutcome | null {
  const outcome = match.outcome;
  if (outcome === null) {
    return null;
  }
  if (outcome.type === "VICTORY") {
    return outcome;
  }
  if (outcome.type === "TECHNICAL_DRAW") {
    return { type: "TECHNICAL_DRAW" };
  }
  return { type: "TECHNICAL_ERROR" };
}

function administratorTechnicalDiagnostic(
  match: MatchState | null,
): AdministratorTechnicalDiagnostic | null {
  const outcome = match?.outcome;
  return outcome?.type === "TECHNICAL_DRAW" ||
    outcome?.type === "TECHNICAL_ERROR"
    ? { code: outcome.code, diagnosticId: outcome.diagnosticId }
    : null;
}

export function toPublicMatch(
  match: MatchState | null,
): PublicMatchSnapshot | null {
  return match === null
    ? null
    : {
        matchId: match.matchId,
        board: match.board,
        players: match.players.map((player) => ({ ...player })),
        currentTurnOrderIndex: match.currentTurnOrderIndex,
        turnNumber: match.turnNumber,
        substate: match.substate,
        openingRoundComplete: match.openingRoundComplete,
        outcome: publicOutcome(match),
      };
}

export function buildFullSnapshot(
  aggregate: RoomAggregate,
  identity: ResolvedConnectionIdentity,
): FullSnapshot | null {
  const room = aggregate.room;
  const roomFull = room.participants.length >= MAX_APPROVED_PARTICIPANTS;
  const admissionAvailable = room.adminConnected && !roomFull;
  if (identity.category === "INVITATION_ACCESS") {
    return {
      category: "INVITATION_ACCESS",
      hostAvailable: room.adminConnected,
      admissionAvailable,
      roomFull,
    };
  }
  if (identity.category === "PENDING_ADMISSION") {
    const admission = room.pendingAdmissions.find(
      ({ id }) => id === identity.pendingAdmissionId,
    );
    return admission === undefined
      ? null
      : {
          category: "PENDING_ADMISSION",
          request: {
            id: admission.id,
            proposedUsername: admission.proposedUsername,
            expiresAt: admission.expiresAt,
            status: "PENDING",
          },
          hostAvailable: room.adminConnected,
          admissionAvailable,
          roomFull,
          roomPhase: room.phase,
        };
  }
  const participant = room.participants.find(
    ({ id }) => id === identity.participantId,
  );
  if (participant === undefined) {
    return null;
  }
  const common = {
    participant: toPublicParticipant(participant),
    lobby: toLobbySnapshot(room, participant.id),
    match: toPublicMatch(room.match),
  };
  return identity.category === "ADMIN"
    ? {
        category: "ADMIN",
        ...common,
        technicalDiagnostic: administratorTechnicalDiagnostic(room.match),
        pendingAdmissions: room.pendingAdmissions.map(
          ({ id, proposedUsername, requestedAt, expiresAt }) => ({
            id,
            proposedUsername,
            requestedAt,
            expiresAt,
          }),
        ),
      }
    : { category: "GUEST", ...common };
}
