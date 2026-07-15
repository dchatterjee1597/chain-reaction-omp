/**
 * Pure deterministic Chain Reaction engine.
 *
 * The public boundary intentionally exposes state creation, immutable move
 * resolution, board geometry, canonical serialization, and their data types.
 * Cascade mechanics and safety-limit test seams remain internal modules.
 */
export {
  BOARD_CELL_COUNT,
  BOARD_COLUMNS,
  BOARD_ROWS,
  MAX_CASCADE_WAVES_PER_MOVE,
  MAX_SOURCE_EXPLOSIONS_PER_MOVE,
} from "./constants";
export {
  countTotalOrbs,
  createEmptyBoard,
  findUnstableCells,
  getCriticalMass,
  getMaximumStableOrbTotal,
  getOrthogonalNeighbours,
  getStableCapacity,
  isInBounds,
} from "./board";
export { canonicalSerialize, hashBoard } from "./hashing";
export { resolveMove } from "./resolve-move";
export { createInitialGameState } from "./state";
export type {
  AcceptedMoveResolution,
  Board,
  CascadeSource,
  CascadeWave,
  Cell,
  Coordinate,
  EnginePlayer,
  GameState,
  MoveDiagnostics,
  MoveOutcome,
  MoveRejectionCode,
  MoveResolution,
  PlayerId,
  RejectedMoveResolution,
} from "./types";
