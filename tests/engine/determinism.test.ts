import { describe, expect, it } from "vitest";

import { canonicalSerialize, hashBoard, resolveMove } from "../../src/engine";
import { serializeCascadeState } from "../../src/engine/hashing";
import { createState } from "./fixtures";

describe("canonical deterministic results", () => {
  it("sorts object keys while preserving canonical array order", () => {
    expect(canonicalSerialize({ z: 3, a: { d: 2, c: ["x", 1] } })).toBe(
      '{"a":{"c":["x",1],"d":2},"z":3}',
    );
  });

  it("produces byte-equivalent serialization for identical inputs", () => {
    const state = createState({
      cells: [{ row: 2, column: 5, ownerPlayerId: "A", orbCount: 3 }],
    });
    const first = resolveMove(state, "A", 2, 5);
    const second = resolveMove(state, "A", 2, 5);

    expect(canonicalSerialize(first)).toBe(canonicalSerialize(second));
    expect(first).toEqual(second);
  });

  it("hashes board and same-move cycle state canonically", () => {
    const state = createState({
      cells: [{ row: 2, column: 5, ownerPlayerId: "A", orbCount: 1 }],
    });
    const unstable = [{ row: 2, column: 5 }];

    expect(hashBoard(state.board)).toBe(hashBoard(state.board));
    expect(serializeCascadeState(state.board, unstable, "A")).toBe(
      serializeCascadeState(state.board, unstable, "A"),
    );
  });
});
