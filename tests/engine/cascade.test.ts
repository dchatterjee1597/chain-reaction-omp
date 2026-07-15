import { describe, expect, it } from "vitest";

import {
  BOARD_COLUMNS,
  BOARD_ROWS,
  MAX_CASCADE_WAVES_PER_MOVE,
  MAX_SOURCE_EXPLOSIONS_PER_MOVE,
  countTotalOrbs,
  getStableCapacity,
  resolveMove,
} from "../../src/engine";
import { findUnstableCells, getCell } from "../../src/engine/board";
import { evaluateCompletedStep } from "../../src/engine/outcome";
import { resolveMoveWithLimits } from "../../src/engine/resolve-move";
import type { CellFixture } from "./fixtures";
import { completedPlayer, createState } from "./fixtures";

describe("simultaneous cascade resolution", () => {
  it("resolves a corner explosion", () => {
    const state = createState({
      cells: [{ row: 0, column: 0, ownerPlayerId: "A", orbCount: 1 }],
    });
    const result = resolveMove(state, "A", 0, 0);

    expect(result.waves).toHaveLength(1);
    expect(result.waves[0]?.sources).toEqual([
      {
        row: 0,
        column: 0,
        criticalMass: 2,
        ownerPlayerId: "A",
        destinations: [
          { row: 0, column: 1 },
          { row: 1, column: 0 },
        ],
      },
    ]);
    expect(getCell(result.finalState.board, 0, 0)).toEqual({
      ownerPlayerId: null,
      orbCount: 0,
    });
    expect(getCell(result.finalState.board, 0, 1).orbCount).toBe(1);
    expect(getCell(result.finalState.board, 1, 0).orbCount).toBe(1);
  });

  it("resolves an edge explosion", () => {
    const state = createState({
      cells: [{ row: 0, column: 5, ownerPlayerId: "A", orbCount: 2 }],
    });
    const result = resolveMove(state, "A", 0, 5);

    expect(result.waves[0]?.sources[0]?.criticalMass).toBe(3);
    expect(result.waves[0]?.sources[0]?.destinations).toEqual([
      { row: 0, column: 6 },
      { row: 1, column: 5 },
      { row: 0, column: 4 },
    ]);
    expect(getCell(result.finalState.board, 0, 5).orbCount).toBe(0);
    expect(countTotalOrbs(result.finalState.board)).toBe(3);
  });

  it("resolves an interior explosion", () => {
    const state = createState({
      cells: [{ row: 2, column: 5, ownerPlayerId: "A", orbCount: 3 }],
    });
    const result = resolveMove(state, "A", 2, 5);

    expect(result.waves[0]?.sources[0]?.criticalMass).toBe(4);
    expect(result.waves[0]?.sources[0]?.destinations).toEqual([
      { row: 1, column: 5 },
      { row: 2, column: 6 },
      { row: 3, column: 5 },
      { row: 2, column: 4 },
    ]);
    expect(getCell(result.finalState.board, 2, 5).orbCount).toBe(0);
    expect(countTotalOrbs(result.finalState.board)).toBe(4);
  });

  it("converts a recipient's ownership to the initiating player", () => {
    const state = createState({
      cells: [
        { row: 2, column: 5, ownerPlayerId: "A", orbCount: 3 },
        { row: 2, column: 6, ownerPlayerId: "B", orbCount: 1 },
      ],
    });
    const result = resolveMove(state, "A", 2, 5);

    expect(getCell(result.finalState.board, 2, 6)).toEqual({
      ownerPlayerId: "A",
      orbCount: 2,
    });
  });

  it("accumulates multiple same-wave contributions atomically", () => {
    const state = createState({
      cells: [
        { row: 2, column: 4, ownerPlayerId: "A", orbCount: 4 },
        { row: 2, column: 6, ownerPlayerId: "A", orbCount: 3 },
      ],
    });
    const result = resolveMove(state, "A", 2, 6);

    expect(result.waves[0]?.sources).toHaveLength(2);
    expect(
      getCell(result.waves[0]?.resultingBoardSnapshot ?? [], 2, 5),
    ).toEqual({ ownerPlayerId: "A", orbCount: 2 });
  });

  it("allows the same cell to explode again only in a later wave", () => {
    const state = createState({
      cells: [{ row: 2, column: 5, ownerPlayerId: "A", orbCount: 7 }],
    });
    const result = resolveMove(state, "A", 2, 5);

    expect(result.waves).toHaveLength(2);
    expect(result.waves[0]?.sources).toHaveLength(1);
    expect(result.waves[1]?.sources).toHaveLength(1);
    expect(result.waves.map((wave) => wave.sources[0])).toMatchObject([
      { row: 2, column: 5 },
      { row: 2, column: 5 },
    ]);
  });

  it("orders every wave's source snapshot canonically by row then column", () => {
    const state = createState({
      cells: [
        { row: 3, column: 2, ownerPlayerId: "A", orbCount: 4 },
        { row: 1, column: 8, ownerPlayerId: "A", orbCount: 4 },
        { row: 0, column: 0, ownerPlayerId: "A", orbCount: 1 },
      ],
    });
    const result = resolveMove(state, "A", 0, 0);

    expect(
      result.waves[0]?.sources.map(({ row, column }) => [row, column]),
    ).toEqual([
      [0, 0],
      [1, 8],
      [3, 2],
    ]);
  });

  it("preserves the legal-move and per-wave orb-count invariant", () => {
    const state = createState({
      cells: [{ row: 2, column: 5, ownerPlayerId: "A", orbCount: 7 }],
    });
    const expectedTotal = countTotalOrbs(state.board) + 1;
    const result = resolveMove(state, "A", 2, 5);

    for (const wave of result.waves) {
      expect(countTotalOrbs(wave.resultingBoardSnapshot)).toBe(expectedTotal);
    }
    expect(countTotalOrbs(result.finalState.board)).toBe(expectedTotal);
  });

  it("checks victory only after applying the complete decisive wave", () => {
    const state = createState({
      cells: [
        { row: 0, column: 0, ownerPlayerId: "A", orbCount: 1 },
        { row: 0, column: 1, ownerPlayerId: "B", orbCount: 2 },
      ],
      players: [completedPlayer("A"), completedPlayer("B")],
      openingRoundComplete: true,
    });
    const result = resolveMove(state, "A", 0, 0);

    expect(result.outcome).toEqual({
      type: "VICTORY",
      winnerPlayerId: "A",
    });
    expect(result.eliminatedPlayerIds).toEqual(["B"]);
    expect(getCell(result.finalState.board, 0, 1)).toEqual({
      ownerPlayerId: "A",
      orbCount: 3,
    });
    expect(getCell(result.finalState.board, 1, 0)).toEqual({
      ownerPlayerId: "A",
      orbCount: 1,
    });
  });

  it("retains the decisive wave and truncates later monochromatic waves", () => {
    const state = createState({
      cells: [
        { row: 0, column: 0, ownerPlayerId: "A", orbCount: 1 },
        { row: 0, column: 1, ownerPlayerId: "B", orbCount: 2 },
      ],
      players: [completedPlayer("A"), completedPlayer("B")],
      openingRoundComplete: true,
    });
    const result = resolveMove(state, "A", 0, 0);

    expect(result.waves).toHaveLength(1);
    expect(result.waves[0]?.decisiveWinnerPlayerId).toBe("A");
    expect(findUnstableCells(result.finalState.board)).toEqual([
      { row: 0, column: 1 },
    ]);
  });

  it("detects a constructed deterministic cascade cycle", () => {
    const saturatedCells: CellFixture[] = [];
    for (let row = 0; row < BOARD_ROWS; row += 1) {
      for (let column = 0; column < BOARD_COLUMNS; column += 1) {
        saturatedCells.push({
          row,
          column,
          ownerPlayerId: "A",
          orbCount: getStableCapacity(row, column),
        });
      }
    }
    const result = resolveMove(
      createState({ cells: saturatedCells }),
      "A",
      0,
      0,
    );

    expect(result.outcome).toEqual({
      type: "TECHNICAL_DRAW",
      code: "CASCADE_CYCLE_DETECTED",
    });
    expect(result.diagnostics.waveCount).toBeGreaterThan(0);
  });

  it("enforces the hard wave ceiling without applying a partial wave", () => {
    const state = createState({
      cells: [{ row: 2, column: 5, ownerPlayerId: "A", orbCount: 7 }],
    });
    const result = resolveMoveWithLimits(state, "A", 2, 5, {
      maximumSourceExplosions: MAX_SOURCE_EXPLOSIONS_PER_MOVE,
      maximumWaves: 1,
    });

    expect(result.outcome).toEqual({
      type: "TECHNICAL_ERROR",
      code: "CASCADE_SAFETY_LIMIT_EXCEEDED",
    });
    expect(result.waves).toHaveLength(1);
    expect(result.diagnostics.explosionCount).toBe(1);
  });

  it("uses the specified exact ceilings and enforces the source ceiling", () => {
    expect(MAX_SOURCE_EXPLOSIONS_PER_MOVE).toBe(10_000);
    expect(MAX_CASCADE_WAVES_PER_MOVE).toBe(2_000);

    const state = createState({
      cells: [{ row: 0, column: 0, ownerPlayerId: "A", orbCount: 1 }],
    });
    const result = resolveMoveWithLimits(state, "A", 0, 0, {
      maximumSourceExplosions: 0,
      maximumWaves: MAX_CASCADE_WAVES_PER_MOVE,
    });

    expect(result.outcome).toEqual({
      type: "TECHNICAL_ERROR",
      code: "CASCADE_SAFETY_LIMIT_EXCEEDED",
    });
    expect(result.waves).toEqual([]);
    expect(result.diagnostics.explosionCount).toBe(0);
  });

  it("reports the impossible no-owner result as a technical error", () => {
    const evaluation = evaluateCompletedStep(
      createState({
        players: [completedPlayer("A"), completedPlayer("B")],
        openingRoundComplete: true,
      }),
    );

    expect(evaluation.eliminatedPlayerIds).toEqual(["A", "B"]);
    expect(evaluation.outcome).toEqual({
      type: "TECHNICAL_ERROR",
      code: "IMPOSSIBLE_NO_OWNER",
    });
  });
});
