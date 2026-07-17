import type {
  ProtocolBoard,
  ProtocolCascadeWave,
  ServerEvent,
} from "../../shared/protocol";

export const CASCADE_TIMINGS = Object.freeze({
  standard: Object.freeze({ pulseMs: 50, travelMs: 125, settleMs: 35 }),
  reduced: Object.freeze({ pulseMs: 4, travelMs: 8, settleMs: 4 }),
});

export type CascadePhase =
  "IDLE" | "CRITICAL_PULSE" | "TRAVELLING" | "SETTLING";

export type MoveResolutionEvent = Extract<
  ServerEvent,
  { type: "MOVE_RESOLUTION" }
>;

export type MovePresentationInput = Readonly<{
  event: MoveResolutionEvent;
  startingBoard: ProtocolBoard;
  matchId: string;
  roomRevision: number;
  localSequence: number;
}>;

export type TravellingOrb = Readonly<{
  key: string;
  ownerPlayerId: string;
  sourceRow: number;
  sourceColumn: number;
  destinationRow: number;
  destinationColumn: number;
  deltaRow: number;
  deltaColumn: number;
}>;

function cloneBoard(board: ProtocolBoard): ProtocolBoard {
  return board.map((row) => row.map((cell) => ({ ...cell })));
}

export function constructCriticalDisplay(
  board: ProtocolBoard,
  wave: ProtocolCascadeWave,
): ProtocolBoard {
  const next = cloneBoard(board).map((row) => [...row]);
  for (const source of wave.sources) {
    const row = next[source.row];
    const cell = row?.[source.column];
    if (row === undefined || cell === undefined) {
      continue;
    }
    row[source.column] = {
      ownerPlayerId: source.ownerPlayerId,
      orbCount: Math.max(cell.orbCount, source.criticalMass),
    };
  }
  return next;
}

export function constructSourceDeparture(
  criticalBoard: ProtocolBoard,
  wave: ProtocolCascadeWave,
): ProtocolBoard {
  const next = cloneBoard(criticalBoard).map((row) => [...row]);
  for (const source of wave.sources) {
    const row = next[source.row];
    const cell = row?.[source.column];
    if (row === undefined || cell === undefined) {
      continue;
    }
    const orbCount = Math.max(0, cell.orbCount - source.criticalMass);
    row[source.column] = {
      ownerPlayerId: orbCount === 0 ? null : source.ownerPlayerId,
      orbCount,
    };
  }
  return next;
}

export function createTravellingOrbs(
  moveId: string,
  wave: ProtocolCascadeWave,
): readonly TravellingOrb[] {
  return wave.sources.flatMap((source, sourceIndex) =>
    source.destinations.map((destination, contributionIndex) => ({
      key: `${moveId}:${String(wave.waveIndex)}:${String(source.row)}:${String(source.column)}:${String(destination.row)}:${String(destination.column)}:${String(sourceIndex)}:${String(contributionIndex)}`,
      ownerPlayerId: source.ownerPlayerId,
      sourceRow: source.row,
      sourceColumn: source.column,
      destinationRow: destination.row,
      destinationColumn: destination.column,
      deltaRow: destination.row - source.row,
      deltaColumn: destination.column - source.column,
    })),
  );
}

export function truncateAtDecisiveWave(
  waves: readonly ProtocolCascadeWave[],
): readonly ProtocolCascadeWave[] {
  const decisiveIndex = waves.findIndex(
    ({ decisiveWinnerPlayerId }) => decisiveWinnerPlayerId !== null,
  );
  return decisiveIndex === -1 ? [...waves] : waves.slice(0, decisiveIndex + 1);
}

export function waveSourceKeys(
  wave: ProtocolCascadeWave | null,
): ReadonlySet<string> {
  return new Set(
    wave?.sources.map(
      ({ row, column }) => `${String(row)}:${String(column)}`,
    ) ?? [],
  );
}
