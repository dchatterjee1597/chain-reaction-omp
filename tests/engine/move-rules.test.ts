import { describe, expect, it } from "vitest";

import { canonicalSerialize, resolveMove } from "../../src/engine";
import { getCell } from "../../src/engine/board";
import { completedPlayer, createState, deepFreeze } from "./fixtures";

describe("move legality and progression", () => {
  it("places an orb in a vacant cell", () => {
    const result = resolveMove(createState(), "A", 2, 5);

    expect(result.accepted).toBe(true);
    expect(getCell(result.finalState.board, 2, 5)).toEqual({
      ownerPlayerId: "A",
      orbCount: 1,
    });
  });

  it("places an orb in a cell owned by the acting player", () => {
    const state = createState({
      cells: [{ row: 2, column: 5, ownerPlayerId: "A", orbCount: 1 }],
    });
    const result = resolveMove(state, "A", 2, 5);

    expect(result.accepted).toBe(true);
    expect(getCell(result.finalState.board, 2, 5)).toEqual({
      ownerPlayerId: "A",
      orbCount: 2,
    });
  });

  it("rejects placement in an opponent-owned cell", () => {
    const state = createState({
      cells: [{ row: 2, column: 5, ownerPlayerId: "B", orbCount: 1 }],
    });
    const result = resolveMove(state, "A", 2, 5);

    expect(result.accepted).toBe(false);
    expect(result.outcome).toEqual({
      type: "REJECTED",
      code: "OPPONENT_CELL",
    });
  });

  it("rejects every out-of-bounds direction", () => {
    for (const { row, column } of [
      { row: -1, column: 0 },
      { row: 6, column: 0 },
      { row: 0, column: -1 },
      { row: 0, column: 11 },
      { row: 1.5, column: 1 },
    ]) {
      const result = resolveMove(createState(), "A", row, column);
      expect(result.outcome).toEqual({
        type: "REJECTED",
        code: "OUT_OF_BOUNDS",
      });
    }
  });

  it("rejects a move made out of turn", () => {
    const result = resolveMove(createState(), "B", 2, 5);
    expect(result.outcome).toEqual({
      type: "REJECTED",
      code: "WRONG_TURN",
    });
  });

  it("rejects an eliminated player deterministically", () => {
    const state = createState({
      players: [completedPlayer("A", true), completedPlayer("B")],
    });
    const result = resolveMove(state, "A", 2, 5);
    expect(result.outcome).toEqual({
      type: "REJECTED",
      code: "PLAYER_ELIMINATED",
    });
  });

  it("rejects an unknown player deterministically", () => {
    const result = resolveMove(createState(), "unknown", 2, 5);
    expect(result.outcome).toEqual({
      type: "REJECTED",
      code: "PLAYER_NOT_FOUND",
    });
  });

  it("returns the original state untouched for a rejection", () => {
    const state = deepFreeze(
      createState({
        cells: [{ row: 2, column: 5, ownerPlayerId: "B", orbCount: 1 }],
      }),
    );
    const before = canonicalSerialize(state);
    const result = resolveMove(state, "A", 2, 5);

    expect(result.finalState).toBe(state);
    expect(canonicalSerialize(state)).toBe(before);
    expect(result.waves).toEqual([]);
  });

  it("does not mutate a deeply frozen input for an accepted move", () => {
    const state = deepFreeze(
      createState({
        cells: [{ row: 0, column: 0, ownerPlayerId: "A", orbCount: 1 }],
      }),
    );
    const before = canonicalSerialize(state);
    const result = resolveMove(state, "A", 0, 0);

    expect(result.accepted).toBe(true);
    expect(result.finalState).not.toBe(state);
    expect(canonicalSerialize(state)).toBe(before);
  });

  it("protects zero-orb starting players during the opening round", () => {
    const result = resolveMove(createState(), "A", 2, 5);

    expect(result.finalState.openingRoundComplete).toBe(false);
    expect(result.finalState.players[1]?.eliminated).toBe(false);
    expect(result.eliminatedPlayerIds).toEqual([]);
    expect(result.outcome).toEqual({ type: "CONTINUE" });
  });

  it("ends opening protection on the last starting player's legal move", () => {
    const state = createState({
      cells: [{ row: 2, column: 4, ownerPlayerId: "A", orbCount: 1 }],
      players: [
        completedPlayer("A"),
        { id: "B", hasCompletedFirstMove: false, eliminated: false },
      ],
      currentTurnOrderIndex: 1,
    });
    const result = resolveMove(state, "B", 2, 6);

    expect(result.finalState.openingRoundComplete).toBe(true);
    expect(result.finalState.players[1]?.hasCompletedFirstMove).toBe(true);
    expect(result.outcome).toEqual({ type: "CONTINUE" });
  });

  it("eliminates a zero-orb player after opening protection", () => {
    const state = createState({
      cells: [{ row: 2, column: 5, ownerPlayerId: "A", orbCount: 1 }],
      players: [completedPlayer("A"), completedPlayer("B")],
      openingRoundComplete: true,
    });
    const result = resolveMove(state, "A", 2, 5);

    expect(result.eliminatedPlayerIds).toEqual(["B"]);
    expect(result.finalState.players[1]?.eliminated).toBe(true);
    expect(result.outcome).toEqual({
      type: "VICTORY",
      winnerPlayerId: "A",
    });
  });

  it("advances in fixed order while skipping eliminated players", () => {
    const state = createState({
      cells: [
        { row: 2, column: 2, ownerPlayerId: "A", orbCount: 1 },
        { row: 2, column: 8, ownerPlayerId: "C", orbCount: 1 },
      ],
      players: [
        completedPlayer("A"),
        completedPlayer("B", true),
        completedPlayer("C"),
      ],
      openingRoundComplete: true,
      turnNumber: 7,
    });
    const result = resolveMove(state, "A", 2, 2);

    expect(result.outcome).toEqual({ type: "CONTINUE" });
    expect(result.finalState.currentTurnOrderIndex).toBe(2);
    expect(result.finalState.turnNumber).toBe(8);
  });
});
