import { BOARD_COLUMNS, BOARD_ROWS } from "./constants";
import { getCell } from "./board";
import type { EnginePlayer, GameState, MoveOutcome, PlayerId } from "./types";

export type CompletedStepEvaluation = Readonly<{
  players: readonly EnginePlayer[];
  eliminatedPlayerIds: readonly PlayerId[];
  outcome: MoveOutcome;
}>;

function countOwnedOrbs(gameState: GameState): ReadonlyMap<PlayerId, number> {
  const counts = new Map<PlayerId, number>();

  for (let row = 0; row < BOARD_ROWS; row += 1) {
    for (let column = 0; column < BOARD_COLUMNS; column += 1) {
      const cell = getCell(gameState.board, row, column);
      if (cell.ownerPlayerId !== null && cell.orbCount > 0) {
        counts.set(
          cell.ownerPlayerId,
          (counts.get(cell.ownerPlayerId) ?? 0) + cell.orbCount,
        );
      }
    }
  }

  return counts;
}

export function evaluateCompletedStep(
  gameState: GameState,
): CompletedStepEvaluation {
  if (!gameState.openingRoundComplete) {
    return {
      players: gameState.players.map((player) => ({ ...player })),
      eliminatedPlayerIds: [],
      outcome: { type: "CONTINUE" },
    };
  }

  const ownedOrbCounts = countOwnedOrbs(gameState);
  const eliminatedPlayerIds: PlayerId[] = [];
  const players = gameState.players.map((player) => {
    if (!player.eliminated && (ownedOrbCounts.get(player.id) ?? 0) === 0) {
      eliminatedPlayerIds.push(player.id);
      return { ...player, eliminated: true };
    }

    return { ...player };
  });

  const eligibleOwners = players.filter(
    (player) => !player.eliminated && (ownedOrbCounts.get(player.id) ?? 0) > 0,
  );

  if (eligibleOwners.length === 0) {
    return {
      players,
      eliminatedPlayerIds,
      outcome: {
        type: "TECHNICAL_ERROR",
        code: "IMPOSSIBLE_NO_OWNER",
      },
    };
  }

  if (eligibleOwners.length === 1) {
    const winner = eligibleOwners[0];
    if (winner === undefined) {
      throw new Error("A sole eligible owner must exist.");
    }

    return {
      players,
      eliminatedPlayerIds,
      outcome: { type: "VICTORY", winnerPlayerId: winner.id },
    };
  }

  return {
    players,
    eliminatedPlayerIds,
    outcome: { type: "CONTINUE" },
  };
}
