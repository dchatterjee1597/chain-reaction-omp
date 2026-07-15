import { describe, expect, it } from "vitest";

import {
  BOARD_COLUMNS,
  BOARD_ROWS,
  getCriticalMass,
  getMaximumStableOrbTotal,
  getOrthogonalNeighbours,
  getStableCapacity,
} from "../../src/engine";

describe("board geometry", () => {
  it("calculates the expected neighbour count for every coordinate", () => {
    for (let row = 0; row < BOARD_ROWS; row += 1) {
      for (let column = 0; column < BOARD_COLUMNS; column += 1) {
        const expected =
          4 -
          (row === 0 || row === BOARD_ROWS - 1 ? 1 : 0) -
          (column === 0 || column === BOARD_COLUMNS - 1 ? 1 : 0);
        expect(getOrthogonalNeighbours(row, column)).toHaveLength(expected);
      }
    }
  });

  it("returns neighbours in canonical up, right, down, left order", () => {
    expect(getOrthogonalNeighbours(2, 5)).toEqual([
      { row: 1, column: 5 },
      { row: 2, column: 6 },
      { row: 3, column: 5 },
      { row: 2, column: 4 },
    ]);
    expect(getOrthogonalNeighbours(0, 0)).toEqual([
      { row: 0, column: 1 },
      { row: 1, column: 0 },
    ]);
  });

  it("derives critical mass and stable capacity for every coordinate", () => {
    for (let row = 0; row < BOARD_ROWS; row += 1) {
      for (let column = 0; column < BOARD_COLUMNS; column += 1) {
        const criticalMass = getOrthogonalNeighbours(row, column).length;
        expect(getCriticalMass(row, column)).toBe(criticalMass);
        expect(getStableCapacity(row, column)).toBe(criticalMass - 1);
      }
    }
  });

  it("has the specified maximum stable total of 164 orbs", () => {
    expect(getMaximumStableOrbTotal()).toBe(164);
  });
});
