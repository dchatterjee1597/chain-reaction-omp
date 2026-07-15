import { createEmptyBoard } from "./board";
import type { GameState, PlayerId } from "./types";

/** Creates a deterministic empty game using the supplied fixed turn order. */
export function createInitialGameState(
  playerIdsInTurnOrder: readonly PlayerId[],
): GameState {
  return {
    board: createEmptyBoard(),
    players: playerIdsInTurnOrder.map((id) => ({
      id,
      hasCompletedFirstMove: false,
      eliminated: false,
    })),
    currentTurnOrderIndex: 0,
    turnNumber: 1,
    openingRoundComplete: false,
  };
}
