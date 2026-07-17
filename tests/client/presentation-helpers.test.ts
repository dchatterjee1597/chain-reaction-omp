import { describe, expect, it } from "vitest";

import {
  CASCADE_TIMINGS,
  constructCriticalDisplay,
  constructSourceDeparture,
  createTravellingOrbs,
  truncateAtDecisiveWave,
} from "../../src/client/game/presentation";
import type {
  ProtocolBoard,
  ProtocolCascadeWave,
} from "../../src/shared/protocol";

function emptyBoard(): ProtocolBoard {
  return Array.from({ length: 6 }, () =>
    Array.from({ length: 11 }, () => ({
      ownerPlayerId: null,
      orbCount: 0,
    })),
  );
}

function boardWith(
  cells: readonly Readonly<{
    row: number;
    column: number;
    ownerPlayerId: string;
    orbCount: number;
  }>[],
): ProtocolBoard {
  const board = emptyBoard().map((row) => [...row]);
  for (const cell of cells) {
    const row = board[cell.row];
    if (row === undefined) throw new Error("Missing fixture row.");
    row[cell.column] = {
      ownerPlayerId: cell.ownerPlayerId,
      orbCount: cell.orbCount,
    };
  }
  return board;
}

function wave(
  sources: ProtocolCascadeWave["sources"],
  resultingBoardSnapshot = emptyBoard(),
  waveIndex = 0,
  decisiveWinnerPlayerId: string | null = null,
): ProtocolCascadeWave {
  return {
    waveIndex,
    sources,
    resultingBoardSnapshot,
    eliminatedPlayerIds: [],
    decisiveWinnerPlayerId,
  };
}

const CORNER_SOURCE = {
  row: 0,
  column: 0,
  criticalMass: 2,
  ownerPlayerId: "player-a",
  destinations: [
    { row: 0, column: 1 },
    { row: 1, column: 0 },
  ],
} as const;

describe("pure cascade presentation helpers", () => {
  it("constructs the critical cue from server-issued mass without mutating input", () => {
    const input = boardWith([
      { row: 0, column: 0, ownerPlayerId: "player-a", orbCount: 1 },
    ]);
    const original = JSON.stringify(input);
    const critical = constructCriticalDisplay(input, wave([CORNER_SOURCE]));
    expect(critical[0]?.[0]).toEqual({
      ownerPlayerId: "player-a",
      orbCount: 2,
    });
    expect(JSON.stringify(input)).toBe(original);
  });

  it("subtracts exactly the issued critical mass and leaves recipients unchanged until arrival", () => {
    const critical = boardWith([
      { row: 0, column: 0, ownerPlayerId: "player-a", orbCount: 2 },
      { row: 0, column: 1, ownerPlayerId: "player-b", orbCount: 1 },
    ]);
    const departed = constructSourceDeparture(critical, wave([CORNER_SOURCE]));
    expect(departed[0]?.[0]).toEqual({ ownerPlayerId: null, orbCount: 0 });
    expect(departed[0]?.[1]).toEqual({
      ownerPlayerId: "player-b",
      orbCount: 1,
    });
  });

  it("preserves a positive source remainder and processes concurrent sources together", () => {
    const edge = {
      row: 0,
      column: 5,
      criticalMass: 3,
      ownerPlayerId: "player-a",
      destinations: [
        { row: 0, column: 4 },
        { row: 0, column: 6 },
        { row: 1, column: 5 },
      ],
    } as const;
    const critical = boardWith([
      { row: 0, column: 0, ownerPlayerId: "player-a", orbCount: 2 },
      { row: 0, column: 5, ownerPlayerId: "player-a", orbCount: 5 },
    ]);
    const departed = constructSourceDeparture(
      critical,
      wave([CORNER_SOURCE, edge]),
    );
    expect(departed[0]?.[0]).toEqual({ ownerPlayerId: null, orbCount: 0 });
    expect(departed[0]?.[5]).toEqual({
      ownerPlayerId: "player-a",
      orbCount: 2,
    });
  });

  it.each([
    ["corner", CORNER_SOURCE, 2],
    [
      "edge",
      {
        ...CORNER_SOURCE,
        row: 0,
        column: 5,
        criticalMass: 3,
        destinations: [
          { row: 0, column: 4 },
          { row: 0, column: 6 },
          { row: 1, column: 5 },
        ],
      },
      3,
    ],
    [
      "interior",
      {
        ...CORNER_SOURCE,
        row: 2,
        column: 5,
        criticalMass: 4,
        destinations: [
          { row: 1, column: 5 },
          { row: 2, column: 6 },
          { row: 3, column: 5 },
          { row: 2, column: 4 },
        ],
      },
      4,
    ],
  ])(
    "creates every server-issued %s traveller exactly once",
    (_label, source, count) => {
      const travellers = createTravellingOrbs("move-1", wave([source]));
      expect(travellers).toHaveLength(count);
      expect(new Set(travellers.map(({ key }) => key)).size).toBe(count);
      expect(
        travellers.map(({ destinationRow, destinationColumn }) => [
          destinationRow,
          destinationColumn,
        ]),
      ).toEqual(source.destinations.map(({ row, column }) => [row, column]));
      expect(
        travellers.map(({ deltaRow, deltaColumn }) => [deltaRow, deltaColumn]),
      ).toEqual(
        source.destinations.map(({ row, column }) => [
          row - source.row,
          column - source.column,
        ]),
      );
    },
  );

  it("keeps wave order, repeated later sources, and truncates at the first decisive wave", () => {
    const first = wave([CORNER_SOURCE], emptyBoard(), 4);
    const repeated = wave([CORNER_SOURCE], emptyBoard(), 5, "player-a");
    const later = wave([], emptyBoard(), 6);
    const truncated = truncateAtDecisiveWave([first, repeated, later]);
    expect(truncated.map(({ waveIndex }) => waveIndex)).toEqual([4, 5]);
    expect(truncated[1]?.sources[0]).toEqual(CORNER_SOURCE);
  });

  it("keeps normal and reduced wave timing under the server's 250 ms allowance", () => {
    const standardTotal =
      CASCADE_TIMINGS.standard.pulseMs +
      CASCADE_TIMINGS.standard.travelMs +
      CASCADE_TIMINGS.standard.settleMs;
    const reducedTotal =
      CASCADE_TIMINGS.reduced.pulseMs +
      CASCADE_TIMINGS.reduced.travelMs +
      CASCADE_TIMINGS.reduced.settleMs;
    expect(standardTotal).toBe(210);
    expect(standardTotal).toBeLessThan(250);
    expect(reducedTotal).toBeLessThan(standardTotal);
  });
});
