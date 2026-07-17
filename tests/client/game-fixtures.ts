import type {
  AdministratorSnapshot,
  GuestSnapshot,
  ProtocolBoard,
  PublicMatchParticipant,
  PublicMatchOutcome,
  PublicParticipant,
} from "../../src/shared/protocol";

export const GAME_ADMIN: PublicParticipant = {
  id: "game-admin",
  username: "Avery Admin",
  isAdmin: true,
  connected: true,
  lobbyRole: "PLAYING",
  ready: true,
};

export const GAME_GUEST: PublicParticipant = {
  id: "game-guest",
  username: "Blair Guest",
  isAdmin: false,
  connected: true,
  lobbyRole: "PLAYING",
  ready: true,
};

export const GAME_ELIMINATED: PublicParticipant = {
  id: "game-eliminated",
  username: "Cameron Out",
  isAdmin: false,
  connected: false,
  lobbyRole: "PLAYING",
  ready: true,
};

export const GAME_SPECTATOR: PublicParticipant = {
  id: "game-spectator",
  username: "Devon Spectator",
  isAdmin: false,
  connected: true,
  lobbyRole: "SPECTATING",
  ready: false,
};

export const LATE_SPECTATOR: PublicParticipant = {
  id: "late-spectator",
  username: "Emery Late",
  isAdmin: false,
  connected: false,
  lobbyRole: "SPECTATING",
  ready: false,
};

const DEFAULT_ROSTER = [
  GAME_ADMIN,
  GAME_GUEST,
  GAME_ELIMINATED,
  GAME_SPECTATOR,
  LATE_SPECTATOR,
] as const;

const DEFAULT_PLAYERS: readonly PublicMatchParticipant[] = [
  {
    participantId: GAME_ELIMINATED.id,
    usernameAtStart: GAME_ELIMINATED.username,
    colour: "#FF5D73",
    turnOrderIndex: 2,
    hasCompletedFirstMove: true,
    eliminated: true,
  },
  {
    participantId: GAME_ADMIN.id,
    usernameAtStart: GAME_ADMIN.username,
    colour: "#3B82F6",
    turnOrderIndex: 0,
    hasCompletedFirstMove: true,
    eliminated: false,
  },
  {
    participantId: GAME_GUEST.id,
    usernameAtStart: GAME_GUEST.username,
    colour: "#22C55E",
    turnOrderIndex: 1,
    hasCompletedFirstMove: true,
    eliminated: false,
  },
];

export function createGameBoard(): ProtocolBoard {
  const board = Array.from({ length: 6 }, () =>
    Array.from({ length: 11 }, () => ({
      ownerPlayerId: null as string | null,
      orbCount: 0,
    })),
  );
  setGameCell(board, 1, 2, GAME_GUEST.id, 2);
  setGameCell(board, 3, 4, GAME_ADMIN.id, 3);
  setGameCell(board, 5, 10, GAME_ELIMINATED.id, 1);
  return board;
}

function setGameCell(
  board: { ownerPlayerId: string | null; orbCount: number }[][],
  row: number,
  column: number,
  ownerPlayerId: string,
  orbCount: number,
): void {
  const boardRow = board[row];
  if (boardRow?.[column] === undefined) {
    throw new Error("Game fixture board coordinate is unavailable.");
  }
  boardRow[column] = { ownerPlayerId, orbCount };
}

type GameFixtureOptions = Readonly<{
  category?: "ADMIN" | "GUEST";
  localParticipantId?: string;
  phase?: "RUNNING" | "FINISHED";
  roomRevision?: number;
  matchId?: string;
  turnNumber?: number;
  currentTurnOrderIndex?: number;
  substate?: "AWAITING_INPUT" | "RESOLVING_CASCADE";
  adminConnected?: boolean;
  adminHoldExpiresAt?: number | null;
  roster?: readonly PublicParticipant[];
  players?: readonly PublicMatchParticipant[];
  board?: ProtocolBoard;
  outcome?: PublicMatchOutcome | null;
  technicalDiagnostic?: Readonly<{ code: string; diagnosticId: string }> | null;
}>;

export function createGameSnapshot(
  options: GameFixtureOptions = {},
): AdministratorSnapshot | GuestSnapshot {
  const category = options.category ?? "ADMIN";
  const localParticipantId =
    options.localParticipantId ??
    (category === "ADMIN" ? GAME_ADMIN.id : GAME_GUEST.id);
  const roster = options.roster ?? DEFAULT_ROSTER;
  const participant = roster.find(({ id }) => id === localParticipantId);
  if (participant === undefined) {
    throw new Error("Game fixture local participant is missing.");
  }
  const phase = options.phase ?? "RUNNING";
  const common = {
    participant,
    lobby: {
      phase,
      roomRevision: options.roomRevision ?? 21,
      currentParticipantId: localParticipantId,
      adminConnected: options.adminConnected ?? true,
      adminHoldExpiresAt: options.adminHoldExpiresAt ?? null,
      roster,
      prerequisites: {
        adminConnectedAndReady: true,
        playingParticipantCountValid: true,
        usernamesUnique: true,
        allPlayingParticipantsReady: true,
        allSatisfied: true,
      },
    },
    match: {
      matchId: options.matchId ?? "game-match-1",
      board: options.board ?? createGameBoard(),
      players: options.players ?? DEFAULT_PLAYERS,
      currentTurnOrderIndex: options.currentTurnOrderIndex ?? 0,
      turnNumber: options.turnNumber ?? 8,
      substate: options.substate ?? "AWAITING_INPUT",
      openingRoundComplete: true,
      outcome:
        options.outcome ??
        (phase === "FINISHED"
          ? ({ type: "VICTORY", winnerPlayerId: GAME_ADMIN.id } as const)
          : null),
    },
  } as const;
  return category === "ADMIN"
    ? {
        category: "ADMIN",
        ...common,
        technicalDiagnostic: options.technicalDiagnostic ?? null,
        pendingAdmissions: [
          {
            id: "pending-not-a-spectator",
            proposedUsername: "Pending Person",
            requestedAt: 1,
            expiresAt: 2,
          },
        ],
      }
    : { category: "GUEST", ...common };
}
