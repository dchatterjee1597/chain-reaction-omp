import { createEmptyBoard } from "../../src/engine/board";
import type {
  Board,
  Cell,
  EnginePlayer,
  GameState,
  PlayerId,
} from "../../src/engine/types";

export type CellFixture = Readonly<{
  row: number;
  column: number;
  ownerPlayerId: PlayerId;
  orbCount: number;
}>;

export function boardWithCells(cells: readonly CellFixture[]): Board {
  const board: Cell[][] = createEmptyBoard().map((row) =>
    row.map((cell) => ({ ...cell })),
  );

  for (const fixture of cells) {
    const row = board[fixture.row];
    if (row?.[fixture.column] === undefined) {
      throw new RangeError("Test fixture cell is outside the board.");
    }
    row[fixture.column] = {
      ownerPlayerId: fixture.ownerPlayerId,
      orbCount: fixture.orbCount,
    };
  }

  return board;
}

type StateOptions = Readonly<{
  cells?: readonly CellFixture[];
  players?: readonly EnginePlayer[];
  currentTurnOrderIndex?: number;
  turnNumber?: number;
  openingRoundComplete?: boolean;
}>;

export function createState(options: StateOptions = {}): GameState {
  return {
    board: boardWithCells(options.cells ?? []),
    players: options.players ?? [
      { id: "A", hasCompletedFirstMove: false, eliminated: false },
      { id: "B", hasCompletedFirstMove: false, eliminated: false },
    ],
    currentTurnOrderIndex: options.currentTurnOrderIndex ?? 0,
    turnNumber: options.turnNumber ?? 1,
    openingRoundComplete: options.openingRoundComplete ?? false,
  };
}

export function completedPlayer(
  id: PlayerId,
  eliminated = false,
): EnginePlayer {
  return { id, hasCompletedFirstMove: true, eliminated };
}

export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const property of Object.values(value)) {
      deepFreeze(property);
    }
  }

  return value;
}
