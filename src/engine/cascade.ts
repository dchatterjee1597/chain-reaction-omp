import {
  cloneBoard,
  countTotalOrbs,
  findUnstableCells,
  getCriticalMass,
  getOrthogonalNeighbours,
} from "./board";
import {
  MAX_CASCADE_WAVES_PER_MOVE,
  MAX_SOURCE_EXPLOSIONS_PER_MOVE,
} from "./constants";
import { serializeCascadeState } from "./hashing";
import { evaluateCompletedStep } from "./outcome";
import type {
  Board,
  CascadeSource,
  CascadeWave,
  GameState,
  MoveOutcome,
  PlayerId,
} from "./types";

export type CascadeLimits = Readonly<{
  maximumSourceExplosions: number;
  maximumWaves: number;
}>;

export const DEFAULT_CASCADE_LIMITS: CascadeLimits = Object.freeze({
  maximumSourceExplosions: MAX_SOURCE_EXPLOSIONS_PER_MOVE,
  maximumWaves: MAX_CASCADE_WAVES_PER_MOVE,
});

export type CascadeResolution = Readonly<{
  finalState: GameState;
  waves: readonly CascadeWave[];
  eliminatedPlayerIds: readonly PlayerId[];
  outcome: MoveOutcome;
  explosionCount: number;
  waveCount: number;
}>;

function createSources(
  board: Board,
  actingPlayerId: PlayerId,
): readonly CascadeSource[] {
  return findUnstableCells(board).map(({ row, column }) => ({
    row,
    column,
    criticalMass: getCriticalMass(row, column),
    ownerPlayerId: actingPlayerId,
    destinations: getOrthogonalNeighbours(row, column),
  }));
}

function applySimultaneousWave(
  board: Board,
  sources: readonly CascadeSource[],
  actingPlayerId: PlayerId,
): Board {
  const nextBoard = cloneBoard(board);
  const contributions = board.map((row) => row.map(() => 0));

  for (const source of sources) {
    const sourceRow = nextBoard[source.row];
    const sourceCell = sourceRow?.[source.column];
    if (sourceRow === undefined || sourceCell === undefined) {
      throw new RangeError("A cascade source is outside the board.");
    }

    const remainingCount = sourceCell.orbCount - source.criticalMass;
    sourceRow[source.column] = {
      ownerPlayerId: remainingCount > 0 ? actingPlayerId : null,
      orbCount: remainingCount,
    };

    for (const destination of source.destinations) {
      const contributionRow = contributions[destination.row];
      const contributionCount = contributionRow?.[destination.column];
      if (contributionRow === undefined || contributionCount === undefined) {
        throw new RangeError("A cascade destination is outside the board.");
      }
      contributionRow[destination.column] = contributionCount + 1;
    }
  }

  for (let row = 0; row < nextBoard.length; row += 1) {
    const nextRow = nextBoard[row];
    const contributionRow = contributions[row];
    if (nextRow === undefined || contributionRow === undefined) {
      throw new Error("Cascade contribution shape does not match the board.");
    }

    for (let column = 0; column < nextRow.length; column += 1) {
      const incomingCount = contributionRow[column];
      const cell = nextRow[column];
      if (incomingCount === undefined || cell === undefined) {
        throw new Error("Cascade contribution shape does not match the board.");
      }

      if (incomingCount > 0) {
        nextRow[column] = {
          ownerPlayerId: actingPlayerId,
          orbCount: cell.orbCount + incomingCount,
        };
      }
    }
  }

  return nextBoard;
}

function withPlayers(
  gameState: GameState,
  players: GameState["players"],
): GameState {
  return { ...gameState, players };
}

export function resolveCascade(
  initialState: GameState,
  actingPlayerId: PlayerId,
  limits: CascadeLimits = DEFAULT_CASCADE_LIMITS,
): CascadeResolution {
  let gameState = initialState;
  let unstableCells = findUnstableCells(gameState.board);
  let explosionCount = 0;
  const waves: CascadeWave[] = [];
  const allEliminatedPlayerIds: PlayerId[] = [];
  const seenStates = new Set<string>([
    serializeCascadeState(gameState.board, unstableCells, actingPlayerId),
  ]);

  while (unstableCells.length > 0) {
    const sources = createSources(gameState.board, actingPlayerId);
    if (
      waves.length >= limits.maximumWaves ||
      explosionCount + sources.length > limits.maximumSourceExplosions
    ) {
      return {
        finalState: gameState,
        waves,
        eliminatedPlayerIds: allEliminatedPlayerIds,
        outcome: {
          type: "TECHNICAL_ERROR",
          code: "CASCADE_SAFETY_LIMIT_EXCEEDED",
        },
        explosionCount,
        waveCount: waves.length,
      };
    }

    const orbCountBeforeWave = countTotalOrbs(gameState.board);
    const resultingBoard = applySimultaneousWave(
      gameState.board,
      sources,
      actingPlayerId,
    );
    explosionCount += sources.length;

    if (countTotalOrbs(resultingBoard) !== orbCountBeforeWave) {
      gameState = { ...gameState, board: resultingBoard };
      waves.push({
        waveIndex: waves.length,
        sources,
        resultingBoardSnapshot: resultingBoard,
        eliminatedPlayerIds: [],
        decisiveWinnerPlayerId: null,
      });
      return {
        finalState: gameState,
        waves,
        eliminatedPlayerIds: allEliminatedPlayerIds,
        outcome: {
          type: "TECHNICAL_ERROR",
          code: "ORB_COUNT_INVARIANT_VIOLATION",
        },
        explosionCount,
        waveCount: waves.length,
      };
    }

    gameState = { ...gameState, board: resultingBoard };
    const evaluation = evaluateCompletedStep(gameState);
    gameState = withPlayers(gameState, evaluation.players);
    allEliminatedPlayerIds.push(...evaluation.eliminatedPlayerIds);
    waves.push({
      waveIndex: waves.length,
      sources,
      resultingBoardSnapshot: resultingBoard,
      eliminatedPlayerIds: evaluation.eliminatedPlayerIds,
      decisiveWinnerPlayerId:
        evaluation.outcome.type === "VICTORY"
          ? evaluation.outcome.winnerPlayerId
          : null,
    });

    if (evaluation.outcome.type !== "CONTINUE") {
      return {
        finalState: gameState,
        waves,
        eliminatedPlayerIds: allEliminatedPlayerIds,
        outcome: evaluation.outcome,
        explosionCount,
        waveCount: waves.length,
      };
    }

    unstableCells = findUnstableCells(gameState.board);
    if (unstableCells.length === 0) {
      return {
        finalState: gameState,
        waves,
        eliminatedPlayerIds: allEliminatedPlayerIds,
        outcome: { type: "CONTINUE" },
        explosionCount,
        waveCount: waves.length,
      };
    }

    const stateKey = serializeCascadeState(
      gameState.board,
      unstableCells,
      actingPlayerId,
    );
    if (seenStates.has(stateKey)) {
      return {
        finalState: gameState,
        waves,
        eliminatedPlayerIds: allEliminatedPlayerIds,
        outcome: {
          type: "TECHNICAL_DRAW",
          code: "CASCADE_CYCLE_DETECTED",
        },
        explosionCount,
        waveCount: waves.length,
      };
    }
    seenStates.add(stateKey);
  }

  return {
    finalState: gameState,
    waves,
    eliminatedPlayerIds: allEliminatedPlayerIds,
    outcome: { type: "CONTINUE" },
    explosionCount,
    waveCount: waves.length,
  };
}
