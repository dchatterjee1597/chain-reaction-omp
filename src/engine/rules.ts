import { getCell, isInBounds } from "./board";
import type {
  EnginePlayer,
  GameState,
  MoveRejectionCode,
  PlayerId,
} from "./types";

export function getPlayer(
  gameState: GameState,
  playerId: PlayerId,
): EnginePlayer | undefined {
  return gameState.players.find((player) => player.id === playerId);
}

export function getMoveRejection(
  gameState: GameState,
  playerId: PlayerId,
  row: number,
  column: number,
): MoveRejectionCode | null {
  const player = getPlayer(gameState, playerId);

  if (player === undefined) {
    return "PLAYER_NOT_FOUND";
  }

  if (!isInBounds(row, column)) {
    return "OUT_OF_BOUNDS";
  }

  if (player.eliminated) {
    return "PLAYER_ELIMINATED";
  }

  if (gameState.players[gameState.currentTurnOrderIndex]?.id !== playerId) {
    return "WRONG_TURN";
  }

  const targetOwner = getCell(gameState.board, row, column).ownerPlayerId;
  if (targetOwner !== null && targetOwner !== playerId) {
    return "OPPONENT_CELL";
  }

  return null;
}

export function recordFirstLegalMove(
  gameState: GameState,
  playerId: PlayerId,
): GameState {
  const players = gameState.players.map((player) =>
    player.id === playerId
      ? { ...player, hasCompletedFirstMove: true }
      : { ...player },
  );

  return {
    ...gameState,
    players,
    openingRoundComplete:
      gameState.openingRoundComplete ||
      players.every((player) => player.hasCompletedFirstMove),
  };
}

export function advanceTurn(gameState: GameState): GameState {
  const playerCount = gameState.players.length;

  for (let offset = 1; offset <= playerCount; offset += 1) {
    const candidateIndex =
      (gameState.currentTurnOrderIndex + offset) % playerCount;
    if (gameState.players[candidateIndex]?.eliminated === false) {
      return {
        ...gameState,
        currentTurnOrderIndex: candidateIndex,
        turnNumber: gameState.turnNumber + 1,
      };
    }
  }

  return gameState;
}
