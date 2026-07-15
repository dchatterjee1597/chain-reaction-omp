export type PlayerId = string;

export type Coordinate = Readonly<{
  row: number;
  column: number;
}>;

export type Cell = Readonly<{
  ownerPlayerId: PlayerId | null;
  orbCount: number;
}>;

export type Board = readonly (readonly Cell[])[];

export type EnginePlayer = Readonly<{
  id: PlayerId;
  hasCompletedFirstMove: boolean;
  eliminated: boolean;
}>;

export type GameState = Readonly<{
  board: Board;
  players: readonly EnginePlayer[];
  currentTurnOrderIndex: number;
  turnNumber: number;
  openingRoundComplete: boolean;
}>;

export type CascadeSource = Readonly<{
  row: number;
  column: number;
  criticalMass: number;
  ownerPlayerId: PlayerId;
  destinations: readonly Coordinate[];
}>;

export type CascadeWave = Readonly<{
  waveIndex: number;
  sources: readonly CascadeSource[];
  resultingBoardSnapshot: Board;
  eliminatedPlayerIds: readonly PlayerId[];
  decisiveWinnerPlayerId: PlayerId | null;
}>;

export type ContinuingOutcome = Readonly<{ type: "CONTINUE" }>;
export type VictoryOutcome = Readonly<{
  type: "VICTORY";
  winnerPlayerId: PlayerId;
}>;
export type TechnicalDrawOutcome = Readonly<{
  type: "TECHNICAL_DRAW";
  code: "CASCADE_CYCLE_DETECTED";
}>;
export type TechnicalErrorCode =
  | "CASCADE_SAFETY_LIMIT_EXCEEDED"
  | "IMPOSSIBLE_NO_OWNER"
  | "ORB_COUNT_INVARIANT_VIOLATION";
export type TechnicalErrorOutcome = Readonly<{
  type: "TECHNICAL_ERROR";
  code: TechnicalErrorCode;
}>;

export type MoveOutcome =
  | ContinuingOutcome
  | VictoryOutcome
  | TechnicalDrawOutcome
  | TechnicalErrorOutcome;

export type MoveRejectionCode =
  | "PLAYER_NOT_FOUND"
  | "OUT_OF_BOUNDS"
  | "WRONG_TURN"
  | "PLAYER_ELIMINATED"
  | "OPPONENT_CELL";

export type MoveDiagnostics = Readonly<{
  explosionCount: number;
  waveCount: number;
  preMoveBoardHash: string;
  finalBoardHash: string;
}>;

type ResolutionFields = Readonly<{
  finalState: GameState;
  waves: readonly CascadeWave[];
  eliminatedPlayerIds: readonly PlayerId[];
  diagnostics: MoveDiagnostics;
}>;

export type AcceptedMoveResolution = ResolutionFields &
  Readonly<{
    accepted: true;
    outcome: MoveOutcome;
  }>;

export type RejectedMoveResolution = ResolutionFields &
  Readonly<{
    accepted: false;
    outcome: Readonly<{
      type: "REJECTED";
      code: MoveRejectionCode;
    }>;
  }>;

export type MoveResolution = AcceptedMoveResolution | RejectedMoveResolution;
