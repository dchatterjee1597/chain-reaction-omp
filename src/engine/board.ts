import { BOARD_COLUMNS, BOARD_ROWS } from "./constants";
import type { Board, Cell, Coordinate, PlayerId } from "./types";

export const VACANT_CELL: Cell = Object.freeze({
  ownerPlayerId: null,
  orbCount: 0,
});

export function isInBounds(row: number, column: number): boolean {
  return (
    Number.isInteger(row) &&
    Number.isInteger(column) &&
    row >= 0 &&
    row < BOARD_ROWS &&
    column >= 0 &&
    column < BOARD_COLUMNS
  );
}

export function createEmptyBoard(): Board {
  return Array.from({ length: BOARD_ROWS }, () =>
    Array.from({ length: BOARD_COLUMNS }, () => ({ ...VACANT_CELL })),
  );
}

export function cloneBoard(board: Board): Cell[][] {
  return board.map((row) => row.map((cell) => ({ ...cell })));
}

export function getCell(board: Board, row: number, column: number): Cell {
  const cell = board[row]?.[column];

  if (cell === undefined) {
    throw new RangeError(
      `Cell (${String(row)}, ${String(column)}) is outside the board.`,
    );
  }

  return cell;
}

export function replaceCell(
  board: Board,
  row: number,
  column: number,
  cell: Cell,
): Board {
  const nextBoard = cloneBoard(board);
  const nextRow = nextBoard[row];

  if (nextRow?.[column] === undefined) {
    throw new RangeError(
      `Cell (${String(row)}, ${String(column)}) is outside the board.`,
    );
  }

  nextRow[column] = { ...cell };
  return nextBoard;
}

export function placeOrb(
  board: Board,
  playerId: PlayerId,
  row: number,
  column: number,
): Board {
  const currentCell = getCell(board, row, column);

  return replaceCell(board, row, column, {
    ownerPlayerId: playerId,
    orbCount: currentCell.orbCount + 1,
  });
}

export function getOrthogonalNeighbours(
  row: number,
  column: number,
): readonly Coordinate[] {
  if (!isInBounds(row, column)) {
    return [];
  }

  const candidates: readonly Coordinate[] = [
    { row: row - 1, column },
    { row, column: column + 1 },
    { row: row + 1, column },
    { row, column: column - 1 },
  ];

  return candidates.filter((coordinate) =>
    isInBounds(coordinate.row, coordinate.column),
  );
}

export function getCriticalMass(row: number, column: number): number {
  return getOrthogonalNeighbours(row, column).length;
}

export function getStableCapacity(row: number, column: number): number {
  const criticalMass = getCriticalMass(row, column);
  return criticalMass === 0 ? 0 : criticalMass - 1;
}

export function isUnstableCell(
  cell: Cell,
  row: number,
  column: number,
): boolean {
  const criticalMass = getCriticalMass(row, column);
  return criticalMass > 0 && cell.orbCount >= criticalMass;
}

export function findUnstableCells(board: Board): readonly Coordinate[] {
  const unstable: Coordinate[] = [];

  for (let row = 0; row < BOARD_ROWS; row += 1) {
    for (let column = 0; column < BOARD_COLUMNS; column += 1) {
      if (isUnstableCell(getCell(board, row, column), row, column)) {
        unstable.push({ row, column });
      }
    }
  }

  return unstable;
}

export function countTotalOrbs(board: Board): number {
  return board.reduce(
    (boardTotal, row) =>
      boardTotal + row.reduce((rowTotal, cell) => rowTotal + cell.orbCount, 0),
    0,
  );
}

export function getMaximumStableOrbTotal(): number {
  let total = 0;

  for (let row = 0; row < BOARD_ROWS; row += 1) {
    for (let column = 0; column < BOARD_COLUMNS; column += 1) {
      total += getStableCapacity(row, column);
    }
  }

  return total;
}
