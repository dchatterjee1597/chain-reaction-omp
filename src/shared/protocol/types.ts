import type { PROTOCOL_VERSION } from "./constants";

export type ProtocolVersion = typeof PROTOCOL_VERSION;
export type RoomPhase = "LOBBY" | "RUNNING" | "FINISHED";
export type LobbyRole = "PLAYING" | "SPECTATING";

export type PublicParticipant = Readonly<{
  id: string;
  username: string;
  isAdmin: boolean;
  connected: boolean;
  lobbyRole: LobbyRole;
  ready: boolean;
}>;

export type LobbyPrerequisites = Readonly<{
  adminConnectedAndReady: boolean;
  playingParticipantCountValid: boolean;
  usernamesUnique: boolean;
  allPlayingParticipantsReady: boolean;
  allSatisfied: boolean;
}>;

export type PublicLobbySnapshot = Readonly<{
  phase: RoomPhase;
  roomRevision: number;
  currentParticipantId: string;
  adminConnected: boolean;
  adminHoldExpiresAt: number | null;
  roster: readonly PublicParticipant[];
  prerequisites: LobbyPrerequisites;
}>;

export type PendingAdmissionSummary = Readonly<{
  id: string;
  proposedUsername: string;
  requestedAt: number;
  expiresAt: number;
}>;

export type ProtocolCell = Readonly<{
  ownerPlayerId: string | null;
  orbCount: number;
}>;

export type ProtocolBoard = readonly (readonly ProtocolCell[])[];

export type ProtocolCascadeWave = Readonly<{
  waveIndex: number;
  sources: readonly Readonly<{
    row: number;
    column: number;
    criticalMass: number;
    ownerPlayerId: string;
    destinations: readonly Readonly<{ row: number; column: number }>[];
  }>[];
  resultingBoardSnapshot: ProtocolBoard;
  eliminatedPlayerIds: readonly string[];
  decisiveWinnerPlayerId: string | null;
}>;

export type PublicMatchParticipant = Readonly<{
  participantId: string;
  usernameAtStart: string;
  colour: string;
  turnOrderIndex: number;
  hasCompletedFirstMove: boolean;
  eliminated: boolean;
}>;

export type PublicMatchOutcome =
  | Readonly<{ type: "VICTORY"; winnerPlayerId: string }>
  | Readonly<{ type: "TECHNICAL_DRAW" }>
  | Readonly<{ type: "TECHNICAL_ERROR" }>;

export type AdministratorTechnicalDiagnostic = Readonly<{
  code: string;
  diagnosticId: string;
}>;

export type PublicMatchSnapshot = Readonly<{
  matchId: string;
  board: ProtocolBoard;
  players: readonly PublicMatchParticipant[];
  currentTurnOrderIndex: number;
  turnNumber: number;
  substate: "AWAITING_INPUT" | "RESOLVING_CASCADE";
  openingRoundComplete: boolean;
  outcome: PublicMatchOutcome | null;
}>;

export type AdministratorSnapshot = Readonly<{
  category: "ADMIN";
  participant: PublicParticipant;
  lobby: PublicLobbySnapshot;
  pendingAdmissions: readonly PendingAdmissionSummary[];
  match: PublicMatchSnapshot | null;
  technicalDiagnostic: AdministratorTechnicalDiagnostic | null;
}>;

export type GuestSnapshot = Readonly<{
  category: "GUEST";
  participant: PublicParticipant;
  lobby: PublicLobbySnapshot;
  match: PublicMatchSnapshot | null;
}>;

export type PendingAdmissionSnapshot = Readonly<{
  category: "PENDING_ADMISSION";
  request: Readonly<{
    id: string;
    proposedUsername: string;
    expiresAt: number;
    status: "PENDING";
  }>;
  hostAvailable: boolean;
  admissionAvailable: boolean;
  roomFull: boolean;
  roomPhase: RoomPhase;
}>;

export type InvitationAccessSnapshot = Readonly<{
  category: "INVITATION_ACCESS";
  hostAvailable: boolean;
  admissionAvailable: boolean;
  roomFull: boolean;
}>;

export type FullSnapshot =
  | AdministratorSnapshot
  | GuestSnapshot
  | PendingAdmissionSnapshot
  | InvitationAccessSnapshot;

type ClientMessage<Type extends string, Payload> = Readonly<{
  protocolVersion: ProtocolVersion;
  type: Type;
  payload: Payload;
}>;

type StateChangingPayload = Readonly<{ clientActionId: string }>;

export type ClientAction =
  | ClientMessage<"REQUEST_FULL_SNAPSHOT", Readonly<Record<string, never>>>
  | ClientMessage<
      "SET_USERNAME",
      StateChangingPayload & Readonly<{ username: string }>
    >
  | ClientMessage<
      "SET_ROLE",
      StateChangingPayload & Readonly<{ lobbyRole: LobbyRole }>
    >
  | ClientMessage<
      "SET_READY",
      StateChangingPayload & Readonly<{ ready: boolean }>
    >
  | ClientMessage<
      "PLACE_ORB",
      StateChangingPayload &
        Readonly<{
          matchId: string;
          turnNumber: number;
          row: number;
          column: number;
        }>
    >
  | ClientMessage<
      "ADMIN_ACCEPT_REQUEST",
      StateChangingPayload & Readonly<{ pendingAdmissionId: string }>
    >
  | ClientMessage<
      "ADMIN_DENY_REQUEST",
      StateChangingPayload & Readonly<{ pendingAdmissionId: string }>
    >
  | ClientMessage<
      "ADMIN_REMOVE_PARTICIPANT",
      StateChangingPayload & Readonly<{ participantId: string }>
    >
  | ClientMessage<"ADMIN_START_GAME", StateChangingPayload>
  | ClientMessage<
      "ADMIN_END_GAME",
      StateChangingPayload & Readonly<{ matchId: string; turnNumber: number }>
    >
  | ClientMessage<
      "ADMIN_RETURN_TO_LOBBY",
      StateChangingPayload & Readonly<{ matchId: string; turnNumber: number }>
    >
  | ClientMessage<"CLIENT_HEARTBEAT", Readonly<{ clientTimestamp: number }>>;

export type ClientActionType = ClientAction["type"];

type ServerEventBase<Type extends string, Payload> = Readonly<{
  protocolVersion: ProtocolVersion;
  type: Type;
  roomRevision: number;
  matchId: string | null;
  payload: Payload;
}>;

export type ServerEvent =
  | ServerEventBase<"FULL_SNAPSHOT", Readonly<{ snapshot: FullSnapshot }>>
  | ServerEventBase<"HOST_PRESENCE_CHANGED", Readonly<{ connected: boolean }>>
  | ServerEventBase<
      "ADMISSION_REQUESTED",
      Readonly<{ request: PendingAdmissionSummary }>
    >
  | ServerEventBase<
      "ADMISSION_DECIDED",
      Readonly<{
        pendingAdmissionId: string;
        decision: "APPROVED" | "DENIED" | "EXPIRED";
        retryAfterSeconds: number | null;
      }>
    >
  | ServerEventBase<"LOBBY_UPDATED", Readonly<{ lobby: PublicLobbySnapshot }>>
  | ServerEventBase<"GAME_STARTED", Readonly<{ match: PublicMatchSnapshot }>>
  | ServerEventBase<
      "MOVE_RESOLUTION",
      Readonly<{
        moveId: string;
        actingParticipantId: string;
        turnNumber: number;
        waves: readonly ProtocolCascadeWave[];
        match: PublicMatchSnapshot;
      }>
    >
  | ServerEventBase<
      "TURN_READY",
      Readonly<{ currentParticipantId: string; turnNumber: number }>
    >
  | ServerEventBase<
      "PARTICIPANT_CONNECTION_CHANGED",
      Readonly<{ participantId: string; connected: boolean }>
    >
  | ServerEventBase<"ADMIN_HOLD_STARTED", Readonly<{ expiresAt: number }>>
  | ServerEventBase<"ADMIN_HOLD_ENDED", Readonly<Record<string, never>>>
  | ServerEventBase<"MATCH_FINISHED", Readonly<{ outcome: PublicMatchOutcome }>>
  | ServerEventBase<"ROOM_RESET", Readonly<{ previousMatchId: string | null }>>
  | ServerEventBase<
      "ACTION_ACCEPTED",
      Readonly<{
        clientActionId: string;
        actionType: ClientActionType;
        replayed: boolean;
      }>
    >
  | ServerEventBase<
      "ACTION_REJECTED",
      Readonly<{
        clientActionId: string | null;
        actionType: ClientActionType | null;
        code: string;
      }>
    >
  | ServerEventBase<"DUPLICATE_SESSION", Readonly<{ message: string }>>
  | ServerEventBase<
      "SESSION_INVALIDATED",
      Readonly<{ reason: "EXPIRED" | "REVOKED" | "REMOVED" }>
    >
  | ServerEventBase<
      "PROTOCOL_MISMATCH",
      Readonly<{ supportedProtocolVersion: ProtocolVersion }>
    >
  | ServerEventBase<
      "FATAL_PROTOCOL_ERROR",
      Readonly<{
        code:
          | "BINARY_NOT_SUPPORTED"
          | "MALFORMED_MESSAGE"
          | "MESSAGE_TOO_LARGE"
          | "TOO_MANY_MESSAGES"
          | "TOO_MANY_VIOLATIONS";
      }>
    >;

export type ServerEventType = ServerEvent["type"];
