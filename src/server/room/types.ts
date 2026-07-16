import type {
  Board,
  CascadeWave,
  GameState as EngineGameState,
  MoveDiagnostics,
  MoveOutcome,
} from "../../engine";
import type { resolveMove } from "../../engine";

export type RoomPhase = "LOBBY" | "RUNNING" | "FINISHED";
export type RunningSubstate = "AWAITING_INPUT" | "RESOLVING_CASCADE";
export type LobbyRole = "PLAYING" | "SPECTATING";

export type Participant = Readonly<{
  id: string;
  isAdmin: boolean;
  username: string;
  usernameKey: string;
  connected: boolean;
  lobbyRole: LobbyRole;
  ready: boolean;
  approvedAt: number;
}>;

export type PendingAdmission = Readonly<{
  id: string;
  proposedUsername: string;
  usernameKey: string;
  requestedAt: number;
  expiresAt: number;
}>;

export type MatchParticipant = Readonly<{
  participantId: string;
  usernameAtStart: string;
  colour: string;
  turnOrderIndex: number;
  hasCompletedFirstMove: boolean;
  eliminated: boolean;
}>;

export type MatchOutcome =
  | Readonly<{
      type: "VICTORY";
      winnerPlayerId: string;
    }>
  | Readonly<{
      type: "TECHNICAL_DRAW";
      code: "CASCADE_CYCLE_DETECTED";
      diagnosticId: string;
    }>
  | Readonly<{
      type: "TECHNICAL_ERROR";
      code: string;
      diagnosticId: string;
    }>;

export type PendingResolution = Readonly<{
  matchId: string;
  moveId: string;
  actingPlayerId: string;
  turnNumber: number;
  waves: readonly CascadeWave[];
  finalEngineState: EngineGameState;
  outcome: MoveOutcome;
  diagnostics: MoveDiagnostics;
  diagnosticId: string | null;
  presentationEndsAt: number;
}>;

export type MatchState = Readonly<{
  matchId: string;
  board: Board;
  players: readonly MatchParticipant[];
  currentTurnOrderIndex: number;
  turnNumber: number;
  substate: RunningSubstate;
  openingRoundComplete: boolean;
  pendingResolution: PendingResolution | null;
  outcome: MatchOutcome | null;
}>;

export type RoomState = Readonly<{
  modelVersion: number;
  roomRevision: number;
  phase: RoomPhase;
  participants: readonly Participant[];
  pendingAdmissions: readonly PendingAdmission[];
  adminConnected: boolean;
  adminHoldExpiresAt: number | null;
  match: MatchState | null;
}>;

export type ExceptionalDiagnostic = Readonly<{
  diagnosticId: string;
  matchId: string | null;
  moveId: string | null;
  actingPlayerId: string | null;
  turnNumber: number | null;
  outcomeCode: string;
  preMoveBoardHash: string | null;
  lastProcessedBoardHash: string | null;
  waveCount: number;
  explosionCount: number;
  timestamp: number;
}>;

export type Deadline =
  | Readonly<{
      id: string;
      kind: "ADMIN_DISCONNECT_TIMEOUT";
      dueAt: number;
      matchId: string;
    }>
  | Readonly<{
      id: string;
      kind: "LOBBY_PARTICIPANT_EXPIRY";
      dueAt: number;
      participantId: string;
    }>
  | Readonly<{
      id: string;
      kind: "RESOLUTION_COMPLETE";
      dueAt: number;
      matchId: string;
      moveId: string;
      turnNumber: number;
    }>
  | Readonly<{
      id: string;
      kind: "PENDING_ADMISSION_EXPIRY";
      dueAt: number;
      pendingAdmissionId: string;
    }>;

export type RoomAggregate = Readonly<{
  room: RoomState;
  deadlines: readonly Deadline[];
  exceptionalDiagnostics: readonly ExceptionalDiagnostic[];
}>;

export type InternalActor =
  | Readonly<{ type: "ADMIN"; participantId: string }>
  | Readonly<{ type: "PARTICIPANT"; participantId: string }>
  | Readonly<{ type: "SYSTEM" }>;

type CommandBase = Readonly<{
  clientActionId: string;
  actor: InternalActor;
}>;

export type RoomCommand =
  | (CommandBase &
      Readonly<{
        type: "REGISTER_APPROVED_PARTICIPANT";
        participant: Readonly<{
          id: string;
          isAdmin: boolean;
          username: string;
          usernameKey: string;
          approvedAt: number;
        }>;
      }>)
  | (CommandBase &
      Readonly<{
        type: "SET_READY";
        participantId: string;
        ready: boolean;
      }>)
  | (CommandBase &
      Readonly<{
        type: "SET_LOBBY_ROLE";
        participantId: string;
        lobbyRole: LobbyRole;
      }>)
  | (CommandBase &
      Readonly<{
        type: "SET_PARTICIPANT_CONNECTION";
        participantId: string;
        connected: boolean;
      }>)
  | (CommandBase &
      Readonly<{
        type: "SUBMIT_ADMISSION";
        admission: PendingAdmission;
      }>)
  | (CommandBase &
      Readonly<{
        type: "ACCEPT_ADMISSION";
        pendingAdmissionId: string;
        participantId: string;
        approvedAt: number;
      }>)
  | (CommandBase &
      Readonly<{
        type: "DENY_ADMISSION";
        pendingAdmissionId: string;
      }>)
  | (CommandBase &
      Readonly<{
        type: "REMOVE_APPROVED_GUEST";
        participantId: string;
      }>)
  | (CommandBase &
      Readonly<{
        type: "EDIT_PARTICIPANT_USERNAME";
        participantId: string;
        username: string;
        usernameKey: string;
      }>)
  | (CommandBase & Readonly<{ type: "START_GAME" }>)
  | (CommandBase &
      Readonly<{
        type: "PLACE_ORB";
        matchId: string;
        turnNumber: number;
        row: number;
        column: number;
      }>)
  | (CommandBase &
      Readonly<{
        type: "COMPLETE_RESOLUTION";
        matchId: string;
        moveId: string;
        turnNumber: number;
      }>)
  | (CommandBase &
      Readonly<{
        type: "END_GAME";
        matchId: string;
        turnNumber: number;
      }>)
  | (CommandBase &
      Readonly<{
        type: "RETURN_TO_LOBBY";
        matchId: string;
        turnNumber: number;
      }>)
  | (CommandBase & Readonly<{ type: "PROCESS_DUE_DEADLINES" }>);

export type CommandRejectionCode =
  | "ADMIN_HOLD_ACTIVE"
  | "ADMIN_MUST_PLAY"
  | "ADMIN_NOT_CONNECTED"
  | "ADMIN_REQUIRED"
  | "ADMIN_CANNOT_BE_REMOVED"
  | "DUPLICATE_ADMIN"
  | "DUPLICATE_PARTICIPANT"
  | "DUPLICATE_PENDING_ADMISSION"
  | "DUPLICATE_USERNAME"
  | "ILLEGAL_MOVE"
  | "INVALID_COMMAND"
  | "INVALID_PHASE"
  | "INVALID_PLAYER_COUNT"
  | "INVALID_SUBSTATE"
  | "INVALID_USERNAME"
  | "NO_DUE_DEADLINE"
  | "NO_STATE_CHANGE"
  | "PARTICIPANT_NOT_FOUND"
  | "PENDING_ADMISSION_QUEUE_FULL"
  | "PENDING_ADMISSION_NOT_FOUND"
  | "PLAYER_NOT_CONNECTED"
  | "PLAYER_NOT_READY"
  | "ROOM_FULL"
  | "STALE_MATCH_ID"
  | "STALE_MOVE_ID"
  | "STALE_TURN_NUMBER"
  | "UNAUTHORIZED";

export type AppliedCommandResult = Readonly<{
  status: "APPLIED";
  commandType: RoomCommand["type"];
  roomRevision: number;
  matchId: string | null;
  moveId: string | null;
  outcome: MatchOutcome | null;
  participantId: string | null;
  pendingAdmissionId: string | null;
  revokedParticipantId: string | null;
}>;

export type RejectedCommandResult = Readonly<{
  status: "REJECTED";
  code: CommandRejectionCode;
  roomRevision: number;
}>;

export type TechnicalUnavailableResult = Readonly<{
  status: "TECHNICAL_UNAVAILABLE";
  code:
    | "PERSISTED_ACTION_RESULT_INVALID"
    | "PERSISTED_STATE_INVALID"
    | "SCHEMA_VERSION_UNSUPPORTED";
  roomRevision: number;
  diagnosticId: string;
}>;

export type RoomCommandResult =
  AppliedCommandResult | RejectedCommandResult | TechnicalUnavailableResult;

export type RoomSnapshotResult =
  | Readonly<{
      status: "AVAILABLE";
      aggregate: RoomAggregate;
    }>
  | TechnicalUnavailableResult;

export type DomainTransition = Readonly<{
  aggregate: RoomAggregate;
  result: AppliedCommandResult | RejectedCommandResult;
  mutated: boolean;
}>;

export type IdKind = "DIAGNOSTIC" | "MATCH" | "MOVE";
export type EntropyChannel = "COLOUR" | "TURN_ORDER";

export type DomainServices = Readonly<{
  now: number;
  createOpaqueId: (kind: IdKind) => string;
  nextUint32: (channel: EntropyChannel) => number;
  resolveEngineMove: typeof resolveMove;
}>;
