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

export type LobbySnapshot = Readonly<{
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
      pendingAdmissions: readonly PendingAdmissionSummary[];
    }>;

export type CommandResult = Readonly<{
  status: "ok";
  roomRevision: number;
}>;

export type AdmissionResult = Readonly<{
  status: "PENDING" | "APPROVED" | "DENIED";
  roomRevision: number;
}>;

export type LogicalAction = Readonly<{ clientActionId: string }>;

export type AdminLoginAction = LogicalAction & Readonly<{ passphrase: string }>;
export type UsernameAction = LogicalAction & Readonly<{ username: string }>;
export type LobbyRoleAction = LogicalAction &
  Readonly<{ lobbyRole: LobbyRole }>;
export type ReadyAction = LogicalAction & Readonly<{ ready: boolean }>;
