import { countTotalOrbs, findUnstableCells, placeOrb } from "./board";
import {
  DEFAULT_CASCADE_LIMITS,
  resolveCascade,
  type CascadeLimits,
} from "./cascade";
import { hashBoard } from "./hashing";
import { evaluateCompletedStep } from "./outcome";
import { advanceTurn, getMoveRejection, recordFirstLegalMove } from "./rules";
import type {
  AcceptedMoveResolution,
  GameState,
  MoveDiagnostics,
  MoveOutcome,
  MoveResolution,
  PlayerId,
  RejectedMoveResolution,
} from "./types";

function createDiagnostics(
  preMoveBoardHash: string,
  finalState: GameState,
  explosionCount: number,
  waveCount: number,
): MoveDiagnostics {
  return {
    explosionCount,
    waveCount,
    preMoveBoardHash,
    finalBoardHash: hashBoard(finalState.board),
  };
}

function createRejectedResolution(
  gameState: GameState,
  code: RejectedMoveResolution["outcome"]["code"],
  boardHash: string,
): RejectedMoveResolution {
  return {
    accepted: false,
    finalState: gameState,
    waves: [],
    eliminatedPlayerIds: [],
    outcome: { type: "REJECTED", code },
    diagnostics: {
      explosionCount: 0,
      waveCount: 0,
      preMoveBoardHash: boardHash,
      finalBoardHash: boardHash,
    },
  };
}

function finalizeAcceptedResolution(
  gameState: GameState,
  outcome: MoveOutcome,
  preMoveBoardHash: string,
  fields: Pick<AcceptedMoveResolution, "waves" | "eliminatedPlayerIds"> &
    Readonly<{ explosionCount: number; waveCount: number }>,
): AcceptedMoveResolution {
  const finalState =
    outcome.type === "CONTINUE" ? advanceTurn(gameState) : gameState;

  return {
    accepted: true,
    finalState,
    waves: fields.waves,
    eliminatedPlayerIds: fields.eliminatedPlayerIds,
    outcome,
    diagnostics: createDiagnostics(
      preMoveBoardHash,
      finalState,
      fields.explosionCount,
      fields.waveCount,
    ),
  };
}

/**
 * Resolves one move without mutating the supplied state. Rejections return the
 * original state reference; accepted moves return newly derived state data.
 */
export function resolveMove(
  gameState: GameState,
  playerId: PlayerId,
  row: number,
  column: number,
): MoveResolution {
  return resolveMoveWithLimits(
    gameState,
    playerId,
    row,
    column,
    DEFAULT_CASCADE_LIMITS,
  );
}

/** Internal test seam; production callers use the fixed-limit resolveMove API. */
export function resolveMoveWithLimits(
  gameState: GameState,
  playerId: PlayerId,
  row: number,
  column: number,
  limits: CascadeLimits,
): MoveResolution {
  const preMoveBoardHash = hashBoard(gameState.board);
  const rejection = getMoveRejection(gameState, playerId, row, column);

  if (rejection !== null) {
    return createRejectedResolution(gameState, rejection, preMoveBoardHash);
  }

  const preMoveOrbCount = countTotalOrbs(gameState.board);
  let workingState = recordFirstLegalMove(gameState, playerId);
  workingState = {
    ...workingState,
    board: placeOrb(workingState.board, playerId, row, column),
  };

  if (countTotalOrbs(workingState.board) !== preMoveOrbCount + 1) {
    return finalizeAcceptedResolution(
      workingState,
      {
        type: "TECHNICAL_ERROR",
        code: "ORB_COUNT_INVARIANT_VIOLATION",
      },
      preMoveBoardHash,
      {
        waves: [],
        eliminatedPlayerIds: [],
        explosionCount: 0,
        waveCount: 0,
      },
    );
  }

  if (findUnstableCells(workingState.board).length > 0) {
    const cascade = resolveCascade(workingState, playerId, limits);
    return finalizeAcceptedResolution(
      cascade.finalState,
      cascade.outcome,
      preMoveBoardHash,
      cascade,
    );
  }

  const evaluation = evaluateCompletedStep(workingState);
  workingState = { ...workingState, players: evaluation.players };
  return finalizeAcceptedResolution(
    workingState,
    evaluation.outcome,
    preMoveBoardHash,
    {
      waves: [],
      eliminatedPlayerIds: evaluation.eliminatedPlayerIds,
      explosionCount: 0,
      waveCount: 0,
    },
  );
}
