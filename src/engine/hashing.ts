import type { Board, Coordinate, PlayerId } from "./types";

function canonicalize(value: unknown): string {
  if (value === null) {
    return "null";
  }

  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) {
        throw new TypeError("Canonical serialization requires finite numbers.");
      }
      return Object.is(value, -0) ? "0" : String(value);
    case "string":
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) {
        return `[${value.map((item) => canonicalize(item)).join(",")}]`;
      }

      const objectValue = value as Readonly<Record<string, unknown>>;
      const entries = Object.keys(objectValue)
        .sort()
        .map(
          (key) => `${JSON.stringify(key)}:${canonicalize(objectValue[key])}`,
        );
      return `{${entries.join(",")}}`;
    }
    default:
      throw new TypeError(`Unsupported canonical value type: ${typeof value}.`);
  }
}

/** Serializes logical engine data with sorted object keys and stable arrays. */
export function canonicalSerialize(value: unknown): string {
  return canonicalize(value);
}

export function hashCanonicalValue(value: unknown): string {
  const serialized = canonicalSerialize(value);
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;

  for (let index = 0; index < serialized.length; index += 1) {
    hash ^= BigInt(serialized.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * prime);
  }

  return hash.toString(16).padStart(16, "0");
}

function canonicalBoardValue(board: Board): unknown {
  return board.map((row) =>
    row.map((cell) => [cell.ownerPlayerId, cell.orbCount]),
  );
}

export function hashBoard(board: Board): string {
  return hashCanonicalValue(canonicalBoardValue(board));
}

export function serializeCascadeState(
  board: Board,
  unstableCells: readonly Coordinate[],
  actingPlayerId: PlayerId,
): string {
  return canonicalSerialize({
    actingPlayerId,
    board: canonicalBoardValue(board),
    unstableCells: unstableCells.map(({ row, column }) => [row, column]),
  });
}
