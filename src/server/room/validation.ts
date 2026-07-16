import { canonicalSerialize, hashBoard } from "../../engine";
import { BOARD_COLUMNS, BOARD_ROWS } from "../../engine/constants";
import type {
  Board,
  CascadeSource,
  CascadeWave,
  Cell,
  Coordinate,
  EnginePlayer,
  GameState as EngineGameState,
  MoveDiagnostics,
  MoveOutcome,
} from "../../engine/types";
import {
  MAX_APPROVED_PARTICIPANTS,
  MAX_EXCEPTIONAL_DIAGNOSTICS,
  MAX_MATCH_PLAYERS,
  MAX_PENDING_ADMISSIONS,
  MIN_MATCH_PLAYERS,
  ROOM_MODEL_VERSION,
  VERSION_ONE_PALETTE,
} from "./constants";
import type {
  AppliedCommandResult,
  CommandRejectionCode,
  Deadline,
  ExceptionalDiagnostic,
  InternalActor,
  MatchOutcome,
  MatchParticipant,
  MatchState,
  Participant,
  PendingAdmission,
  PendingResolution,
  RejectedCommandResult,
  RoomCommand,
  RoomCommandResult,
  RoomState,
  TechnicalUnavailableResult,
} from "./types";
import { normalizeUsername } from "./usernames";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isOpaqueId(value: unknown): value is string {
  return isString(value) && value.length > 0 && value.length <= 128;
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function isNonNegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && typeof value === "number" && value >= 0;
}

function isPositiveTimestamp(value: unknown): value is number {
  return isNonNegativeInteger(value);
}

function parseCoordinate(value: unknown): Coordinate | null {
  if (
    !isRecord(value) ||
    !isNonNegativeInteger(value.row) ||
    !isNonNegativeInteger(value.column) ||
    value.row >= BOARD_ROWS ||
    value.column >= BOARD_COLUMNS
  ) {
    return null;
  }
  return { row: value.row, column: value.column };
}

function parseCell(value: unknown): Cell | null {
  if (
    !isRecord(value) ||
    !(value.ownerPlayerId === null || isOpaqueId(value.ownerPlayerId)) ||
    !isNonNegativeInteger(value.orbCount)
  ) {
    return null;
  }
  if (value.orbCount === 0 && value.ownerPlayerId !== null) {
    return null;
  }
  if (value.orbCount > 0 && value.ownerPlayerId === null) {
    return null;
  }
  return {
    ownerPlayerId: value.ownerPlayerId,
    orbCount: value.orbCount,
  };
}

function parseBoard(value: unknown): Board | null {
  if (!Array.isArray(value) || value.length !== BOARD_ROWS) {
    return null;
  }
  const board: Cell[][] = [];
  for (const unknownRow of value) {
    if (!Array.isArray(unknownRow) || unknownRow.length !== BOARD_COLUMNS) {
      return null;
    }
    const row: Cell[] = [];
    for (const unknownCell of unknownRow) {
      const cell = parseCell(unknownCell);
      if (cell === null) {
        return null;
      }
      row.push(cell);
    }
    board.push(row);
  }
  return board;
}

function parseEnginePlayer(value: unknown): EnginePlayer | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.id) ||
    !isBoolean(value.hasCompletedFirstMove) ||
    !isBoolean(value.eliminated)
  ) {
    return null;
  }
  return {
    id: value.id,
    hasCompletedFirstMove: value.hasCompletedFirstMove,
    eliminated: value.eliminated,
  };
}

function parseEngineState(value: unknown): EngineGameState | null {
  if (!isRecord(value)) {
    return null;
  }
  const board = parseBoard(value.board);
  if (
    board === null ||
    !Array.isArray(value.players) ||
    !isNonNegativeInteger(value.currentTurnOrderIndex) ||
    !isNonNegativeInteger(value.turnNumber) ||
    value.turnNumber < 1 ||
    !isBoolean(value.openingRoundComplete)
  ) {
    return null;
  }
  const players: EnginePlayer[] = [];
  for (const unknownPlayer of value.players) {
    const player = parseEnginePlayer(unknownPlayer);
    if (player === null) {
      return null;
    }
    players.push(player);
  }
  if (
    players.length < MIN_MATCH_PLAYERS ||
    players.length > MAX_MATCH_PLAYERS ||
    value.currentTurnOrderIndex >= players.length ||
    new Set(players.map((player) => player.id)).size !== players.length
  ) {
    return null;
  }
  return {
    board,
    players,
    currentTurnOrderIndex: value.currentTurnOrderIndex,
    turnNumber: value.turnNumber,
    openingRoundComplete: value.openingRoundComplete,
  };
}

function parseCascadeSource(value: unknown): CascadeSource | null {
  if (
    !isRecord(value) ||
    !isNonNegativeInteger(value.row) ||
    !isNonNegativeInteger(value.column) ||
    value.row >= BOARD_ROWS ||
    value.column >= BOARD_COLUMNS ||
    !isNonNegativeInteger(value.criticalMass) ||
    !isOpaqueId(value.ownerPlayerId) ||
    !Array.isArray(value.destinations)
  ) {
    return null;
  }
  const destinations: Coordinate[] = [];
  for (const unknownDestination of value.destinations) {
    const destination = parseCoordinate(unknownDestination);
    if (destination === null) {
      return null;
    }
    destinations.push(destination);
  }
  return {
    row: value.row,
    column: value.column,
    criticalMass: value.criticalMass,
    ownerPlayerId: value.ownerPlayerId,
    destinations,
  };
}

function parseCascadeWave(value: unknown): CascadeWave | null {
  if (
    !isRecord(value) ||
    !isNonNegativeInteger(value.waveIndex) ||
    !Array.isArray(value.sources) ||
    !Array.isArray(value.eliminatedPlayerIds) ||
    !(
      value.decisiveWinnerPlayerId === null ||
      isOpaqueId(value.decisiveWinnerPlayerId)
    )
  ) {
    return null;
  }
  const sources: CascadeSource[] = [];
  for (const unknownSource of value.sources) {
    const source = parseCascadeSource(unknownSource);
    if (source === null) {
      return null;
    }
    sources.push(source);
  }
  const resultingBoardSnapshot = parseBoard(value.resultingBoardSnapshot);
  if (
    resultingBoardSnapshot === null ||
    !value.eliminatedPlayerIds.every(isOpaqueId)
  ) {
    return null;
  }
  return {
    waveIndex: value.waveIndex,
    sources,
    resultingBoardSnapshot,
    eliminatedPlayerIds: value.eliminatedPlayerIds,
    decisiveWinnerPlayerId: value.decisiveWinnerPlayerId,
  };
}

function parseMoveOutcome(value: unknown): MoveOutcome | null {
  if (!isRecord(value) || !isString(value.type)) {
    return null;
  }
  if (value.type === "CONTINUE") {
    return { type: "CONTINUE" };
  }
  if (value.type === "VICTORY" && isOpaqueId(value.winnerPlayerId)) {
    return { type: "VICTORY", winnerPlayerId: value.winnerPlayerId };
  }
  if (
    value.type === "TECHNICAL_DRAW" &&
    value.code === "CASCADE_CYCLE_DETECTED"
  ) {
    return { type: "TECHNICAL_DRAW", code: value.code };
  }
  if (
    value.type === "TECHNICAL_ERROR" &&
    (value.code === "CASCADE_SAFETY_LIMIT_EXCEEDED" ||
      value.code === "IMPOSSIBLE_NO_OWNER" ||
      value.code === "ORB_COUNT_INVARIANT_VIOLATION")
  ) {
    return { type: "TECHNICAL_ERROR", code: value.code };
  }
  return null;
}

function parseMoveDiagnostics(value: unknown): MoveDiagnostics | null {
  if (
    !isRecord(value) ||
    !isNonNegativeInteger(value.explosionCount) ||
    !isNonNegativeInteger(value.waveCount) ||
    !isString(value.preMoveBoardHash) ||
    !isString(value.finalBoardHash)
  ) {
    return null;
  }
  return {
    explosionCount: value.explosionCount,
    waveCount: value.waveCount,
    preMoveBoardHash: value.preMoveBoardHash,
    finalBoardHash: value.finalBoardHash,
  };
}

function parseParticipant(value: unknown): Participant | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.id) ||
    !isBoolean(value.isAdmin) ||
    !isString(value.username) ||
    value.username.length === 0 ||
    !isString(value.usernameKey) ||
    value.usernameKey.length === 0 ||
    !isBoolean(value.connected) ||
    !(value.lobbyRole === "PLAYING" || value.lobbyRole === "SPECTATING") ||
    !isBoolean(value.ready) ||
    !isPositiveTimestamp(value.approvedAt)
  ) {
    return null;
  }
  const normalized = normalizeUsername(value.username);
  if (
    normalized?.username !== value.username ||
    normalized.usernameKey !== value.usernameKey
  ) {
    return null;
  }
  return {
    id: value.id,
    isAdmin: value.isAdmin,
    username: value.username,
    usernameKey: value.usernameKey,
    connected: value.connected,
    lobbyRole: value.lobbyRole,
    ready: value.ready,
    approvedAt: value.approvedAt,
  };
}

function parsePendingAdmission(value: unknown): PendingAdmission | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.id) ||
    !isString(value.proposedUsername) ||
    !isString(value.usernameKey) ||
    !isPositiveTimestamp(value.requestedAt) ||
    !isPositiveTimestamp(value.expiresAt) ||
    value.expiresAt <= value.requestedAt
  ) {
    return null;
  }
  const normalized = normalizeUsername(value.proposedUsername);
  if (
    normalized?.username !== value.proposedUsername ||
    normalized.usernameKey !== value.usernameKey
  ) {
    return null;
  }
  return {
    id: value.id,
    proposedUsername: value.proposedUsername,
    usernameKey: value.usernameKey,
    requestedAt: value.requestedAt,
    expiresAt: value.expiresAt,
  };
}

function parseMatchParticipant(value: unknown): MatchParticipant | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.participantId) ||
    !isString(value.usernameAtStart) ||
    !isString(value.colour) ||
    !VERSION_ONE_PALETTE.includes(
      value.colour as (typeof VERSION_ONE_PALETTE)[number],
    ) ||
    !isNonNegativeInteger(value.turnOrderIndex) ||
    !isBoolean(value.hasCompletedFirstMove) ||
    !isBoolean(value.eliminated)
  ) {
    return null;
  }
  return {
    participantId: value.participantId,
    usernameAtStart: value.usernameAtStart,
    colour: value.colour,
    turnOrderIndex: value.turnOrderIndex,
    hasCompletedFirstMove: value.hasCompletedFirstMove,
    eliminated: value.eliminated,
  };
}

function parseMatchOutcome(value: unknown): MatchOutcome | null {
  if (!isRecord(value) || !isString(value.type)) {
    return null;
  }
  if (value.type === "VICTORY" && isOpaqueId(value.winnerPlayerId)) {
    return { type: "VICTORY", winnerPlayerId: value.winnerPlayerId };
  }
  if (
    value.type === "TECHNICAL_DRAW" &&
    value.code === "CASCADE_CYCLE_DETECTED" &&
    isOpaqueId(value.diagnosticId)
  ) {
    return {
      type: "TECHNICAL_DRAW",
      code: value.code,
      diagnosticId: value.diagnosticId,
    };
  }
  if (
    value.type === "TECHNICAL_ERROR" &&
    isString(value.code) &&
    isOpaqueId(value.diagnosticId)
  ) {
    return {
      type: "TECHNICAL_ERROR",
      code: value.code,
      diagnosticId: value.diagnosticId,
    };
  }
  return null;
}

function parsePendingResolution(value: unknown): PendingResolution | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.matchId) ||
    !isOpaqueId(value.moveId) ||
    !isOpaqueId(value.actingPlayerId) ||
    !isNonNegativeInteger(value.turnNumber) ||
    value.turnNumber < 1 ||
    !Array.isArray(value.waves) ||
    !(value.diagnosticId === null || isOpaqueId(value.diagnosticId)) ||
    !isPositiveTimestamp(value.presentationEndsAt)
  ) {
    return null;
  }
  const waves: CascadeWave[] = [];
  for (const unknownWave of value.waves) {
    const wave = parseCascadeWave(unknownWave);
    if (wave?.waveIndex !== waves.length) {
      return null;
    }
    waves.push(wave);
  }
  const finalEngineState = parseEngineState(value.finalEngineState);
  const outcome = parseMoveOutcome(value.outcome);
  const diagnostics = parseMoveDiagnostics(value.diagnostics);
  if (finalEngineState === null || outcome === null || diagnostics === null) {
    return null;
  }
  return {
    matchId: value.matchId,
    moveId: value.moveId,
    actingPlayerId: value.actingPlayerId,
    turnNumber: value.turnNumber,
    waves,
    finalEngineState,
    outcome,
    diagnostics,
    diagnosticId: value.diagnosticId,
    presentationEndsAt: value.presentationEndsAt,
  };
}

function parseMatchState(value: unknown): MatchState | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.matchId) ||
    !Array.isArray(value.players) ||
    !isNonNegativeInteger(value.currentTurnOrderIndex) ||
    !isNonNegativeInteger(value.turnNumber) ||
    value.turnNumber < 1 ||
    !(
      value.substate === "AWAITING_INPUT" ||
      value.substate === "RESOLVING_CASCADE"
    ) ||
    !isBoolean(value.openingRoundComplete)
  ) {
    return null;
  }
  const board = parseBoard(value.board);
  if (board === null) {
    return null;
  }
  const players: MatchParticipant[] = [];
  for (const unknownPlayer of value.players) {
    const player = parseMatchParticipant(unknownPlayer);
    if (player?.turnOrderIndex !== players.length) {
      return null;
    }
    players.push(player);
  }
  if (
    players.length < MIN_MATCH_PLAYERS ||
    players.length > MAX_MATCH_PLAYERS ||
    value.currentTurnOrderIndex >= players.length ||
    new Set(players.map((player) => player.participantId)).size !==
      players.length
  ) {
    return null;
  }
  const pendingResolution =
    value.pendingResolution === null
      ? null
      : parsePendingResolution(value.pendingResolution);
  const outcome =
    value.outcome === null ? null : parseMatchOutcome(value.outcome);
  if (
    (value.pendingResolution !== null && pendingResolution === null) ||
    (value.outcome !== null && outcome === null)
  ) {
    return null;
  }
  return {
    matchId: value.matchId,
    board,
    players,
    currentTurnOrderIndex: value.currentTurnOrderIndex,
    turnNumber: value.turnNumber,
    substate: value.substate,
    openingRoundComplete: value.openingRoundComplete,
    pendingResolution,
    outcome,
  };
}

export function parseRoomState(value: unknown): RoomState | null {
  if (
    !isRecord(value) ||
    value.modelVersion !== ROOM_MODEL_VERSION ||
    !isNonNegativeInteger(value.roomRevision) ||
    !(
      value.phase === "LOBBY" ||
      value.phase === "RUNNING" ||
      value.phase === "FINISHED"
    ) ||
    !Array.isArray(value.participants) ||
    !Array.isArray(value.pendingAdmissions) ||
    !isBoolean(value.adminConnected) ||
    !(
      value.adminHoldExpiresAt === null ||
      isPositiveTimestamp(value.adminHoldExpiresAt)
    )
  ) {
    return null;
  }
  const participants: Participant[] = [];
  for (const unknownParticipant of value.participants) {
    const participant = parseParticipant(unknownParticipant);
    if (participant === null) {
      return null;
    }
    participants.push(participant);
  }
  const pendingAdmissions: PendingAdmission[] = [];
  for (const unknownAdmission of value.pendingAdmissions) {
    const admission = parsePendingAdmission(unknownAdmission);
    if (admission === null) {
      return null;
    }
    pendingAdmissions.push(admission);
  }
  const match = value.match === null ? null : parseMatchState(value.match);
  if (value.match !== null && match === null) {
    return null;
  }
  const participantIds = participants.map((participant) => participant.id);
  const usernameKeys = participants.map(
    (participant) => participant.usernameKey,
  );
  const admins = participants.filter((participant) => participant.isAdmin);
  const pendingAdmissionIds = pendingAdmissions.map(
    (admission) => admission.id,
  );
  const pendingUsernameKeys = pendingAdmissions.map(
    (admission) => admission.usernameKey,
  );
  if (
    participants.length > MAX_APPROVED_PARTICIPANTS ||
    pendingAdmissions.length > MAX_PENDING_ADMISSIONS ||
    new Set(participantIds).size !== participantIds.length ||
    new Set(usernameKeys).size !== usernameKeys.length ||
    admins.length > 1 ||
    value.adminConnected !== (admins[0]?.connected ?? false) ||
    new Set(pendingAdmissionIds).size !== pendingAdmissionIds.length ||
    new Set(pendingUsernameKeys).size !== pendingUsernameKeys.length ||
    pendingUsernameKeys.some((key) => usernameKeys.includes(key))
  ) {
    return null;
  }
  if (match !== null) {
    const matchPlayerIds = match.players.map((player) => player.participantId);
    const matchColours = match.players.map((player) => player.colour);
    const activeOwnerIds = new Set(matchPlayerIds);
    const matchWinnerId =
      match.outcome?.type === "VICTORY" ? match.outcome.winnerPlayerId : null;
    if (
      matchPlayerIds.some(
        (participantId) => !participantIds.includes(participantId),
      ) ||
      !admins.some((admin) => activeOwnerIds.has(admin.id)) ||
      new Set(matchColours).size !== matchColours.length ||
      (matchWinnerId !== null && !activeOwnerIds.has(matchWinnerId)) ||
      match.board.some((row) =>
        row.some(
          (cell) =>
            cell.ownerPlayerId !== null &&
            !activeOwnerIds.has(cell.ownerPlayerId),
        ),
      )
    ) {
      return null;
    }
    const pendingPlayers = match.pendingResolution?.finalEngineState.players;
    if (
      pendingPlayers !== undefined &&
      (pendingPlayers.length !== match.players.length ||
        pendingPlayers.some((enginePlayer, index) => {
          const matchPlayer = match.players[index];
          return (
            enginePlayer.id !== matchPlayer?.participantId ||
            enginePlayer.hasCompletedFirstMove !==
              matchPlayer.hasCompletedFirstMove ||
            enginePlayer.eliminated !== matchPlayer.eliminated
          );
        }))
    ) {
      return null;
    }
    const pending = match.pendingResolution;
    if (pending !== null) {
      const technicalOutcome =
        pending.outcome.type === "TECHNICAL_DRAW" ||
        pending.outcome.type === "TECHNICAL_ERROR";
      const pendingWinnerId =
        pending.outcome.type === "VICTORY"
          ? pending.outcome.winnerPlayerId
          : null;
      const sourceExplosionCount = pending.waves.reduce(
        (total, wave) => total + wave.sources.length,
        0,
      );
      if (
        !activeOwnerIds.has(pending.actingPlayerId) ||
        (pendingWinnerId !== null && !activeOwnerIds.has(pendingWinnerId)) ||
        technicalOutcome !== (pending.diagnosticId !== null) ||
        pending.diagnostics.waveCount !== pending.waves.length ||
        pending.diagnostics.explosionCount !== sourceExplosionCount ||
        pending.diagnostics.finalBoardHash !==
          hashBoard(pending.finalEngineState.board) ||
        pending.waves.some(
          (wave) =>
            wave.sources.some(
              (source) => !activeOwnerIds.has(source.ownerPlayerId),
            ) ||
            wave.resultingBoardSnapshot.some((row) =>
              row.some(
                (cell) =>
                  cell.ownerPlayerId !== null &&
                  !activeOwnerIds.has(cell.ownerPlayerId),
              ),
            ) ||
            (wave.decisiveWinnerPlayerId !== null &&
              !activeOwnerIds.has(wave.decisiveWinnerPlayerId)),
        )
      ) {
        return null;
      }
    }
  }
  if (
    (value.phase === "LOBBY" &&
      (match !== null || value.adminHoldExpiresAt !== null)) ||
    ((value.phase === "RUNNING" || value.phase === "FINISHED") &&
      match === null) ||
    (value.phase === "FINISHED" && value.adminHoldExpiresAt !== null) ||
    (value.phase === "RUNNING" &&
      ((value.adminConnected && value.adminHoldExpiresAt !== null) ||
        (!value.adminConnected && value.adminHoldExpiresAt === null)))
  ) {
    return null;
  }
  if (
    value.phase === "RUNNING" &&
    match !== null &&
    ((match.substate === "AWAITING_INPUT" &&
      match.pendingResolution !== null) ||
      (match.substate === "RESOLVING_CASCADE" &&
        match.pendingResolution === null) ||
      match.outcome !== null)
  ) {
    return null;
  }
  if (
    value.phase === "FINISHED" &&
    match !== null &&
    (match.pendingResolution !== null || match.outcome === null)
  ) {
    return null;
  }
  if (
    match?.pendingResolution !== null &&
    match?.pendingResolution !== undefined
  ) {
    const pending = match.pendingResolution;
    if (
      pending.matchId !== match.matchId ||
      canonicalSerialize(pending.finalEngineState.board) !==
        canonicalSerialize(match.board) ||
      pending.finalEngineState.currentTurnOrderIndex !==
        match.currentTurnOrderIndex ||
      pending.finalEngineState.turnNumber !== match.turnNumber ||
      pending.finalEngineState.openingRoundComplete !==
        match.openingRoundComplete
    ) {
      return null;
    }
  }
  return {
    modelVersion: value.modelVersion,
    roomRevision: value.roomRevision,
    phase: value.phase,
    participants,
    pendingAdmissions,
    adminConnected: value.adminConnected,
    adminHoldExpiresAt: value.adminHoldExpiresAt,
    match,
  };
}

export function parseDeadline(value: unknown): Deadline | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.id) ||
    !isPositiveTimestamp(value.dueAt) ||
    !isString(value.kind)
  ) {
    return null;
  }
  if (value.kind === "ADMIN_DISCONNECT_TIMEOUT" && isOpaqueId(value.matchId)) {
    return {
      id: value.id,
      kind: value.kind,
      dueAt: value.dueAt,
      matchId: value.matchId,
    };
  }
  if (
    value.kind === "LOBBY_PARTICIPANT_EXPIRY" &&
    isOpaqueId(value.participantId)
  ) {
    return {
      id: value.id,
      kind: value.kind,
      dueAt: value.dueAt,
      participantId: value.participantId,
    };
  }
  if (
    value.kind === "RESOLUTION_COMPLETE" &&
    isOpaqueId(value.matchId) &&
    isOpaqueId(value.moveId) &&
    isNonNegativeInteger(value.turnNumber) &&
    value.turnNumber >= 1
  ) {
    return {
      id: value.id,
      kind: value.kind,
      dueAt: value.dueAt,
      matchId: value.matchId,
      moveId: value.moveId,
      turnNumber: value.turnNumber,
    };
  }
  if (
    value.kind === "PENDING_ADMISSION_EXPIRY" &&
    isOpaqueId(value.pendingAdmissionId)
  ) {
    return {
      id: value.id,
      kind: value.kind,
      dueAt: value.dueAt,
      pendingAdmissionId: value.pendingAdmissionId,
    };
  }
  return null;
}

export function parseExceptionalDiagnostic(
  value: unknown,
): ExceptionalDiagnostic | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.diagnosticId) ||
    !(value.matchId === null || isOpaqueId(value.matchId)) ||
    !(value.moveId === null || isOpaqueId(value.moveId)) ||
    !(value.actingPlayerId === null || isOpaqueId(value.actingPlayerId)) ||
    !(value.turnNumber === null || isNonNegativeInteger(value.turnNumber)) ||
    !isString(value.outcomeCode) ||
    !(value.preMoveBoardHash === null || isString(value.preMoveBoardHash)) ||
    !(
      value.lastProcessedBoardHash === null ||
      isString(value.lastProcessedBoardHash)
    ) ||
    !isNonNegativeInteger(value.waveCount) ||
    !isNonNegativeInteger(value.explosionCount) ||
    !isPositiveTimestamp(value.timestamp)
  ) {
    return null;
  }
  return {
    diagnosticId: value.diagnosticId,
    matchId: value.matchId,
    moveId: value.moveId,
    actingPlayerId: value.actingPlayerId,
    turnNumber: value.turnNumber,
    outcomeCode: value.outcomeCode,
    preMoveBoardHash: value.preMoveBoardHash,
    lastProcessedBoardHash: value.lastProcessedBoardHash,
    waveCount: value.waveCount,
    explosionCount: value.explosionCount,
    timestamp: value.timestamp,
  };
}

export function validateAggregateParts(
  room: RoomState,
  deadlines: readonly Deadline[],
  diagnostics: readonly ExceptionalDiagnostic[],
): boolean {
  if (diagnostics.length > MAX_EXCEPTIONAL_DIAGNOSTICS) {
    return false;
  }
  const deadlineIds = deadlines.map((deadline) => deadline.id);
  const diagnosticIds = diagnostics.map(
    (diagnostic) => diagnostic.diagnosticId,
  );
  if (
    new Set(deadlineIds).size !== deadlineIds.length ||
    new Set(diagnosticIds).size !== diagnosticIds.length
  ) {
    return false;
  }
  const matchId = room.match?.matchId;
  for (const deadline of deadlines) {
    if (
      (deadline.kind === "ADMIN_DISCONNECT_TIMEOUT" ||
        deadline.kind === "RESOLUTION_COMPLETE") &&
      deadline.matchId !== matchId
    ) {
      return false;
    }
    if (
      deadline.kind === "LOBBY_PARTICIPANT_EXPIRY" &&
      !room.participants.some(
        (participant) => participant.id === deadline.participantId,
      )
    ) {
      return false;
    }
    if (
      deadline.kind === "PENDING_ADMISSION_EXPIRY" &&
      !room.pendingAdmissions.some(
        (admission) =>
          admission.id === deadline.pendingAdmissionId &&
          admission.expiresAt === deadline.dueAt,
      )
    ) {
      return false;
    }
  }
  if (
    room.adminHoldExpiresAt !== null &&
    !deadlines.some(
      (deadline) =>
        deadline.kind === "ADMIN_DISCONNECT_TIMEOUT" &&
        deadline.matchId === matchId &&
        deadline.dueAt === room.adminHoldExpiresAt,
    )
  ) {
    return false;
  }
  const pending = room.match?.pendingResolution;
  if (
    pending !== null &&
    pending !== undefined &&
    !deadlines.some(
      (deadline) =>
        deadline.kind === "RESOLUTION_COMPLETE" &&
        deadline.matchId === pending.matchId &&
        deadline.moveId === pending.moveId &&
        deadline.turnNumber === pending.turnNumber &&
        deadline.dueAt === pending.presentationEndsAt,
    )
  ) {
    return false;
  }
  for (const admission of room.pendingAdmissions) {
    if (
      !deadlines.some(
        (deadline) =>
          deadline.kind === "PENDING_ADMISSION_EXPIRY" &&
          deadline.pendingAdmissionId === admission.id &&
          deadline.dueAt === admission.expiresAt,
      )
    ) {
      return false;
    }
  }
  if (room.phase === "LOBBY") {
    for (const participant of room.participants) {
      if (
        !participant.isAdmin &&
        !participant.connected &&
        !deadlines.some(
          (deadline) =>
            deadline.kind === "LOBBY_PARTICIPANT_EXPIRY" &&
            deadline.participantId === participant.id,
        )
      ) {
        return false;
      }
    }
  }
  const requiredDiagnosticIds = [
    room.match?.pendingResolution?.diagnosticId,
    room.match?.outcome?.type === "TECHNICAL_DRAW" ||
    room.match?.outcome?.type === "TECHNICAL_ERROR"
      ? room.match.outcome.diagnosticId
      : null,
  ].filter(
    (diagnosticId): diagnosticId is string =>
      diagnosticId !== null && diagnosticId !== undefined,
  );
  if (
    requiredDiagnosticIds.some(
      (diagnosticId) => !diagnosticIds.includes(diagnosticId),
    )
  ) {
    return false;
  }
  return true;
}

function parseActor(value: unknown): InternalActor | null {
  if (!isRecord(value) || !isString(value.type)) {
    return null;
  }
  if (value.type === "SYSTEM") {
    return { type: "SYSTEM" };
  }
  if (
    (value.type === "ADMIN" || value.type === "PARTICIPANT") &&
    isOpaqueId(value.participantId)
  ) {
    return { type: value.type, participantId: value.participantId };
  }
  return null;
}

function parseCommandBase(
  value: Record<string, unknown>,
): Readonly<{ clientActionId: string; actor: InternalActor }> | null {
  const actor = parseActor(value.actor);
  if (!isOpaqueId(value.clientActionId) || actor === null) {
    return null;
  }
  return { clientActionId: value.clientActionId, actor };
}

export function parseRoomCommand(value: unknown): RoomCommand | null {
  if (!isRecord(value) || !isString(value.type)) {
    return null;
  }
  const base = parseCommandBase(value);
  if (base === null) {
    return null;
  }
  switch (value.type) {
    case "REGISTER_APPROVED_PARTICIPANT": {
      if (!isRecord(value.participant)) {
        return null;
      }
      const participant = value.participant;
      if (
        !isOpaqueId(participant.id) ||
        !isBoolean(participant.isAdmin) ||
        !isString(participant.username) ||
        participant.username.length === 0 ||
        !isString(participant.usernameKey) ||
        participant.usernameKey.length === 0 ||
        !isPositiveTimestamp(participant.approvedAt)
      ) {
        return null;
      }
      return {
        ...base,
        type: value.type,
        participant: {
          id: participant.id,
          isAdmin: participant.isAdmin,
          username: participant.username,
          usernameKey: participant.usernameKey,
          approvedAt: participant.approvedAt,
        },
      };
    }
    case "SET_READY":
      return isOpaqueId(value.participantId) && isBoolean(value.ready)
        ? {
            ...base,
            type: value.type,
            participantId: value.participantId,
            ready: value.ready,
          }
        : null;
    case "SET_LOBBY_ROLE":
      return isOpaqueId(value.participantId) &&
        (value.lobbyRole === "PLAYING" || value.lobbyRole === "SPECTATING")
        ? {
            ...base,
            type: value.type,
            participantId: value.participantId,
            lobbyRole: value.lobbyRole,
          }
        : null;
    case "SET_PARTICIPANT_CONNECTION":
      return isOpaqueId(value.participantId) && isBoolean(value.connected)
        ? {
            ...base,
            type: value.type,
            participantId: value.participantId,
            connected: value.connected,
          }
        : null;
    case "SUBMIT_ADMISSION": {
      const admission = parsePendingAdmission(value.admission);
      return admission === null
        ? null
        : { ...base, type: value.type, admission };
    }
    case "ACCEPT_ADMISSION":
      return isOpaqueId(value.pendingAdmissionId) &&
        isOpaqueId(value.participantId) &&
        isPositiveTimestamp(value.approvedAt)
        ? {
            ...base,
            type: value.type,
            pendingAdmissionId: value.pendingAdmissionId,
            participantId: value.participantId,
            approvedAt: value.approvedAt,
          }
        : null;
    case "DENY_ADMISSION":
      return isOpaqueId(value.pendingAdmissionId)
        ? {
            ...base,
            type: value.type,
            pendingAdmissionId: value.pendingAdmissionId,
          }
        : null;
    case "REMOVE_APPROVED_GUEST":
      return isOpaqueId(value.participantId)
        ? {
            ...base,
            type: value.type,
            participantId: value.participantId,
          }
        : null;
    case "EDIT_PARTICIPANT_USERNAME":
      return isOpaqueId(value.participantId) &&
        isString(value.username) &&
        isString(value.usernameKey)
        ? {
            ...base,
            type: value.type,
            participantId: value.participantId,
            username: value.username,
            usernameKey: value.usernameKey,
          }
        : null;
    case "START_GAME":
    case "PROCESS_DUE_DEADLINES":
      return { ...base, type: value.type };
    case "PLACE_ORB":
      return isOpaqueId(value.matchId) &&
        isNonNegativeInteger(value.turnNumber) &&
        value.turnNumber >= 1 &&
        Number.isInteger(value.row) &&
        typeof value.row === "number" &&
        Number.isInteger(value.column) &&
        typeof value.column === "number"
        ? {
            ...base,
            type: value.type,
            matchId: value.matchId,
            turnNumber: value.turnNumber,
            row: value.row,
            column: value.column,
          }
        : null;
    case "COMPLETE_RESOLUTION":
      return isOpaqueId(value.matchId) &&
        isOpaqueId(value.moveId) &&
        isNonNegativeInteger(value.turnNumber) &&
        value.turnNumber >= 1
        ? {
            ...base,
            type: value.type,
            matchId: value.matchId,
            moveId: value.moveId,
            turnNumber: value.turnNumber,
          }
        : null;
    case "END_GAME":
    case "RETURN_TO_LOBBY":
      return isOpaqueId(value.matchId) &&
        isNonNegativeInteger(value.turnNumber) &&
        value.turnNumber >= 1
        ? {
            ...base,
            type: value.type,
            matchId: value.matchId,
            turnNumber: value.turnNumber,
          }
        : null;
    default:
      return null;
  }
}

const REJECTION_CODES: readonly CommandRejectionCode[] = [
  "ADMIN_HOLD_ACTIVE",
  "ADMIN_MUST_PLAY",
  "ADMIN_NOT_CONNECTED",
  "ADMIN_REQUIRED",
  "ADMIN_CANNOT_BE_REMOVED",
  "DUPLICATE_ADMIN",
  "DUPLICATE_PARTICIPANT",
  "DUPLICATE_PENDING_ADMISSION",
  "DUPLICATE_USERNAME",
  "ILLEGAL_MOVE",
  "INVALID_COMMAND",
  "INVALID_PHASE",
  "INVALID_PLAYER_COUNT",
  "INVALID_SUBSTATE",
  "INVALID_USERNAME",
  "NO_DUE_DEADLINE",
  "NO_STATE_CHANGE",
  "PARTICIPANT_NOT_FOUND",
  "PENDING_ADMISSION_QUEUE_FULL",
  "PENDING_ADMISSION_NOT_FOUND",
  "PLAYER_NOT_CONNECTED",
  "PLAYER_NOT_READY",
  "ROOM_FULL",
  "STALE_MATCH_ID",
  "STALE_MOVE_ID",
  "STALE_TURN_NUMBER",
  "UNAUTHORIZED",
];

const COMMAND_TYPES: readonly RoomCommand["type"][] = [
  "REGISTER_APPROVED_PARTICIPANT",
  "SET_READY",
  "SET_LOBBY_ROLE",
  "SET_PARTICIPANT_CONNECTION",
  "SUBMIT_ADMISSION",
  "ACCEPT_ADMISSION",
  "DENY_ADMISSION",
  "REMOVE_APPROVED_GUEST",
  "EDIT_PARTICIPANT_USERNAME",
  "START_GAME",
  "PLACE_ORB",
  "COMPLETE_RESOLUTION",
  "END_GAME",
  "RETURN_TO_LOBBY",
  "PROCESS_DUE_DEADLINES",
];

export function parseRoomCommandResult(
  value: unknown,
): RoomCommandResult | null {
  if (!isRecord(value) || !isString(value.status)) {
    return null;
  }
  if (
    value.status === "REJECTED" &&
    isString(value.code) &&
    REJECTION_CODES.includes(value.code as CommandRejectionCode) &&
    isNonNegativeInteger(value.roomRevision)
  ) {
    return {
      status: value.status,
      code: value.code as CommandRejectionCode,
      roomRevision: value.roomRevision,
    } satisfies RejectedCommandResult;
  }
  if (
    value.status === "TECHNICAL_UNAVAILABLE" &&
    (value.code === "PERSISTED_ACTION_RESULT_INVALID" ||
      value.code === "PERSISTED_STATE_INVALID" ||
      value.code === "SCHEMA_VERSION_UNSUPPORTED") &&
    isNonNegativeInteger(value.roomRevision) &&
    isOpaqueId(value.diagnosticId)
  ) {
    return {
      status: value.status,
      code: value.code,
      roomRevision: value.roomRevision,
      diagnosticId: value.diagnosticId,
    } satisfies TechnicalUnavailableResult;
  }
  if (
    value.status === "APPLIED" &&
    isString(value.commandType) &&
    COMMAND_TYPES.includes(value.commandType as RoomCommand["type"]) &&
    isNonNegativeInteger(value.roomRevision) &&
    (value.matchId === null || isOpaqueId(value.matchId)) &&
    (value.moveId === null || isOpaqueId(value.moveId))
  ) {
    if (
      !(
        value.participantId === undefined ||
        value.participantId === null ||
        isOpaqueId(value.participantId)
      ) ||
      !(
        value.pendingAdmissionId === undefined ||
        value.pendingAdmissionId === null ||
        isOpaqueId(value.pendingAdmissionId)
      ) ||
      !(
        value.revokedParticipantId === undefined ||
        value.revokedParticipantId === null ||
        isOpaqueId(value.revokedParticipantId)
      )
    ) {
      return null;
    }
    const outcome =
      value.outcome === null ? null : parseMatchOutcome(value.outcome);
    if (value.outcome !== null && outcome === null) {
      return null;
    }
    return {
      status: value.status,
      commandType: value.commandType as RoomCommand["type"],
      roomRevision: value.roomRevision,
      matchId: value.matchId,
      moveId: value.moveId,
      outcome,
      participantId: value.participantId ?? null,
      pendingAdmissionId: value.pendingAdmissionId ?? null,
      revokedParticipantId: value.revokedParticipantId ?? null,
    } satisfies AppliedCommandResult;
  }
  return null;
}

export function parseJson(text: string): unknown {
  return JSON.parse(text) as unknown;
}
