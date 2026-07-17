import {
  PROTOCOL_BOARD_COLUMNS,
  PROTOCOL_BOARD_ROWS,
  PROTOCOL_VERSION,
} from "./constants";
import type {
  ClientAction,
  ClientActionType,
  FullSnapshot,
  AdministratorTechnicalDiagnostic,
  LobbyPrerequisites,
  PendingAdmissionSummary,
  PublicLobbySnapshot,
  PublicMatchOutcome,
  PublicMatchSnapshot,
  PublicParticipant,
  ServerEvent,
} from "./types";

type RecordValue = Record<string, unknown>;

const OPAQUE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const COLOUR_PATTERN = /^#[0-9A-Fa-f]{6}$/u;

function isRecord(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: RecordValue, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return (
    actual.length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function exactRecord(
  value: unknown,
  keys: readonly string[],
): RecordValue | null {
  return isRecord(value) && hasExactKeys(value, keys) ? value : null;
}

export function isProtocolIdentifier(value: unknown): boolean {
  return value === PROTOCOL_VERSION;
}

export function isOpaqueProtocolId(value: unknown): value is string {
  return typeof value === "string" && OPAQUE_ID_PATTERN.test(value);
}

function isRevision(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function isTimestamp(value: unknown): value is number {
  return isPositiveInteger(value);
}

function isPhase(value: unknown): value is "LOBBY" | "RUNNING" | "FINISHED" {
  return value === "LOBBY" || value === "RUNNING" || value === "FINISHED";
}

function isParticipant(value: unknown): value is PublicParticipant {
  const record = exactRecord(value, [
    "id",
    "username",
    "isAdmin",
    "connected",
    "lobbyRole",
    "ready",
  ]);
  return (
    record !== null &&
    isOpaqueProtocolId(record.id) &&
    typeof record.username === "string" &&
    record.username.length >= 1 &&
    record.username.length <= 64 &&
    typeof record.isAdmin === "boolean" &&
    typeof record.connected === "boolean" &&
    (record.lobbyRole === "PLAYING" || record.lobbyRole === "SPECTATING") &&
    typeof record.ready === "boolean"
  );
}

function isPrerequisites(value: unknown): value is LobbyPrerequisites {
  const record = exactRecord(value, [
    "adminConnectedAndReady",
    "playingParticipantCountValid",
    "usernamesUnique",
    "allPlayingParticipantsReady",
    "allSatisfied",
  ]);
  if (
    record === null ||
    typeof record.adminConnectedAndReady !== "boolean" ||
    typeof record.playingParticipantCountValid !== "boolean" ||
    typeof record.usernamesUnique !== "boolean" ||
    typeof record.allPlayingParticipantsReady !== "boolean" ||
    typeof record.allSatisfied !== "boolean"
  ) {
    return false;
  }
  return (
    record.allSatisfied ===
    (record.adminConnectedAndReady &&
      record.playingParticipantCountValid &&
      record.usernamesUnique &&
      record.allPlayingParticipantsReady)
  );
}

function isRoster(value: unknown): value is readonly PublicParticipant[] {
  if (
    !Array.isArray(value) ||
    value.length > 8 ||
    !value.every(isParticipant)
  ) {
    return false;
  }
  return new Set(value.map(({ id }) => id)).size === value.length;
}

function isLobby(value: unknown): value is PublicLobbySnapshot {
  const record = exactRecord(value, [
    "phase",
    "roomRevision",
    "currentParticipantId",
    "adminConnected",
    "adminHoldExpiresAt",
    "roster",
    "prerequisites",
  ]);
  return (
    record !== null &&
    isPhase(record.phase) &&
    isRevision(record.roomRevision) &&
    isOpaqueProtocolId(record.currentParticipantId) &&
    typeof record.adminConnected === "boolean" &&
    (record.adminHoldExpiresAt === null ||
      (isTimestamp(record.adminHoldExpiresAt) &&
        record.phase === "RUNNING" &&
        !record.adminConnected)) &&
    !(
      record.phase === "RUNNING" &&
      !record.adminConnected &&
      record.adminHoldExpiresAt === null
    ) &&
    isRoster(record.roster) &&
    record.roster.some(({ id }) => id === record.currentParticipantId) &&
    isPrerequisites(record.prerequisites)
  );
}

function isPendingAdmission(value: unknown): value is PendingAdmissionSummary {
  const record = exactRecord(value, [
    "id",
    "proposedUsername",
    "requestedAt",
    "expiresAt",
  ]);
  return (
    record !== null &&
    isOpaqueProtocolId(record.id) &&
    typeof record.proposedUsername === "string" &&
    record.proposedUsername.length >= 1 &&
    record.proposedUsername.length <= 64 &&
    isTimestamp(record.requestedAt) &&
    isTimestamp(record.expiresAt) &&
    record.expiresAt > record.requestedAt
  );
}

function isBoard(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length === PROTOCOL_BOARD_ROWS &&
    value.every(
      (row) =>
        Array.isArray(row) &&
        row.length === PROTOCOL_BOARD_COLUMNS &&
        row.every((cell) => {
          const record = exactRecord(cell, ["ownerPlayerId", "orbCount"]);
          return (
            record !== null &&
            (record.ownerPlayerId === null ||
              isOpaqueProtocolId(record.ownerPlayerId)) &&
            typeof record.orbCount === "number" &&
            Number.isSafeInteger(record.orbCount) &&
            record.orbCount >= 0 &&
            record.orbCount <= 164 &&
            ((record.orbCount === 0 && record.ownerPlayerId === null) ||
              (record.orbCount > 0 && record.ownerPlayerId !== null))
          );
        }),
    )
  );
}

function isMatchOutcome(value: unknown): value is PublicMatchOutcome {
  if (!isRecord(value) || typeof value.type !== "string") {
    return false;
  }
  if (value.type === "VICTORY") {
    return (
      hasExactKeys(value, ["type", "winnerPlayerId"]) &&
      isOpaqueProtocolId(value.winnerPlayerId)
    );
  }
  if (value.type === "TECHNICAL_DRAW") {
    return hasExactKeys(value, ["type"]);
  }
  return value.type === "TECHNICAL_ERROR" && hasExactKeys(value, ["type"]);
}

function isAdministratorTechnicalDiagnostic(
  value: unknown,
): value is AdministratorTechnicalDiagnostic {
  const record = exactRecord(value, ["code", "diagnosticId"]);
  return (
    record !== null &&
    typeof record.code === "string" &&
    record.code.length >= 1 &&
    record.code.length <= 64 &&
    isOpaqueProtocolId(record.diagnosticId)
  );
}

function isPhaseMatchConsistent(
  lobby: PublicLobbySnapshot,
  match: PublicMatchSnapshot | null,
): boolean {
  if (lobby.phase === "LOBBY") {
    return match === null;
  }
  if (match === null) {
    return false;
  }
  return lobby.phase === "FINISHED"
    ? match.outcome !== null
    : match.outcome === null;
}

function isMatch(value: unknown): value is PublicMatchSnapshot {
  const record = exactRecord(value, [
    "matchId",
    "board",
    "players",
    "currentTurnOrderIndex",
    "turnNumber",
    "substate",
    "openingRoundComplete",
    "outcome",
  ]);
  if (
    record === null ||
    !isOpaqueProtocolId(record.matchId) ||
    !isBoard(record.board) ||
    !Array.isArray(record.players) ||
    record.players.length < 2 ||
    record.players.length > 8 ||
    !isPositiveInteger(record.turnNumber) ||
    !(
      record.substate === "AWAITING_INPUT" ||
      record.substate === "RESOLVING_CASCADE"
    ) ||
    typeof record.openingRoundComplete !== "boolean" ||
    !(record.outcome === null || isMatchOutcome(record.outcome))
  ) {
    return false;
  }
  const participantIds = new Set<string>();
  const orderIndices = new Set<number>();
  for (const candidate of record.players) {
    const player = exactRecord(candidate, [
      "participantId",
      "usernameAtStart",
      "colour",
      "turnOrderIndex",
      "hasCompletedFirstMove",
      "eliminated",
    ]);
    if (
      player === null ||
      !isOpaqueProtocolId(player.participantId) ||
      participantIds.has(player.participantId) ||
      typeof player.usernameAtStart !== "string" ||
      player.usernameAtStart.length < 1 ||
      player.usernameAtStart.length > 64 ||
      typeof player.colour !== "string" ||
      !COLOUR_PATTERN.test(player.colour) ||
      typeof player.turnOrderIndex !== "number" ||
      !Number.isSafeInteger(player.turnOrderIndex) ||
      player.turnOrderIndex < 0 ||
      player.turnOrderIndex >= record.players.length ||
      orderIndices.has(player.turnOrderIndex) ||
      typeof player.hasCompletedFirstMove !== "boolean" ||
      typeof player.eliminated !== "boolean"
    ) {
      return false;
    }
    participantIds.add(player.participantId);
    orderIndices.add(player.turnOrderIndex);
  }
  return (
    typeof record.currentTurnOrderIndex === "number" &&
    Number.isSafeInteger(record.currentTurnOrderIndex) &&
    record.currentTurnOrderIndex >= 0 &&
    record.currentTurnOrderIndex < record.players.length &&
    (record.outcome?.type !== "VICTORY" ||
      participantIds.has(record.outcome.winnerPlayerId))
  );
}

function isFullSnapshot(value: unknown): value is FullSnapshot {
  if (!isRecord(value) || typeof value.category !== "string") {
    return false;
  }
  if (value.category === "ADMIN") {
    return (
      hasExactKeys(value, [
        "category",
        "participant",
        "lobby",
        "pendingAdmissions",
        "match",
        "technicalDiagnostic",
      ]) &&
      isParticipant(value.participant) &&
      value.participant.isAdmin &&
      isLobby(value.lobby) &&
      value.lobby.currentParticipantId === value.participant.id &&
      Array.isArray(value.pendingAdmissions) &&
      value.pendingAdmissions.length <= 32 &&
      value.pendingAdmissions.every(isPendingAdmission) &&
      (value.match === null || isMatch(value.match)) &&
      isPhaseMatchConsistent(value.lobby, value.match) &&
      (value.match?.outcome?.type === "TECHNICAL_DRAW" ||
      value.match?.outcome?.type === "TECHNICAL_ERROR"
        ? isAdministratorTechnicalDiagnostic(value.technicalDiagnostic) &&
          (value.match.outcome.type !== "TECHNICAL_DRAW" ||
            value.technicalDiagnostic.code === "CASCADE_CYCLE_DETECTED")
        : value.technicalDiagnostic === null)
    );
  }
  if (value.category === "GUEST") {
    return (
      hasExactKeys(value, ["category", "participant", "lobby", "match"]) &&
      isParticipant(value.participant) &&
      !value.participant.isAdmin &&
      isLobby(value.lobby) &&
      value.lobby.currentParticipantId === value.participant.id &&
      (value.match === null || isMatch(value.match)) &&
      isPhaseMatchConsistent(value.lobby, value.match)
    );
  }
  if (value.category === "PENDING_ADMISSION") {
    const request = exactRecord(value.request, [
      "id",
      "proposedUsername",
      "expiresAt",
      "status",
    ]);
    return (
      hasExactKeys(value, [
        "category",
        "request",
        "hostAvailable",
        "admissionAvailable",
        "roomFull",
        "roomPhase",
      ]) &&
      request !== null &&
      isOpaqueProtocolId(request.id) &&
      typeof request.proposedUsername === "string" &&
      request.proposedUsername.length >= 1 &&
      request.proposedUsername.length <= 64 &&
      isTimestamp(request.expiresAt) &&
      request.status === "PENDING" &&
      typeof value.hostAvailable === "boolean" &&
      typeof value.admissionAvailable === "boolean" &&
      typeof value.roomFull === "boolean" &&
      isPhase(value.roomPhase)
    );
  }
  return (
    value.category === "INVITATION_ACCESS" &&
    hasExactKeys(value, [
      "category",
      "hostAvailable",
      "admissionAvailable",
      "roomFull",
    ]) &&
    typeof value.hostAvailable === "boolean" &&
    typeof value.admissionAvailable === "boolean" &&
    typeof value.roomFull === "boolean"
  );
}

export type ClientActionParseResult =
  | Readonly<{ status: "OK"; action: ClientAction }>
  | Readonly<{ status: "PROTOCOL_MISMATCH" }>
  | Readonly<{ status: "INVALID" }>;

function actionEnvelope(value: unknown): RecordValue | null {
  return exactRecord(value, ["protocolVersion", "type", "payload"]);
}

function stateActionPayload(
  value: unknown,
  additionalKeys: readonly string[],
): RecordValue | null {
  const payload = exactRecord(value, ["clientActionId", ...additionalKeys]);
  return payload !== null && isOpaqueProtocolId(payload.clientActionId)
    ? payload
    : null;
}

export function parseClientAction(value: unknown): ClientActionParseResult {
  const envelope = actionEnvelope(value);
  if (envelope === null || typeof envelope.type !== "string") {
    return { status: "INVALID" };
  }
  if (envelope.protocolVersion !== PROTOCOL_VERSION) {
    return { status: "PROTOCOL_MISMATCH" };
  }
  if (envelope.type === "REQUEST_FULL_SNAPSHOT") {
    return exactRecord(envelope.payload, []) === null
      ? { status: "INVALID" }
      : {
          status: "OK",
          action: {
            protocolVersion: PROTOCOL_VERSION,
            type: envelope.type,
            payload: {},
          },
        };
  }
  if (envelope.type === "CLIENT_HEARTBEAT") {
    const payload = exactRecord(envelope.payload, ["clientTimestamp"]);
    return payload !== null && isTimestamp(payload.clientTimestamp)
      ? {
          status: "OK",
          action: {
            protocolVersion: PROTOCOL_VERSION,
            type: envelope.type,
            payload: { clientTimestamp: payload.clientTimestamp },
          },
        }
      : { status: "INVALID" };
  }
  if (envelope.type === "SET_USERNAME") {
    const payload = stateActionPayload(envelope.payload, ["username"]);
    return payload !== null &&
      typeof payload.username === "string" &&
      payload.username.length <= 256
      ? {
          status: "OK",
          action: {
            protocolVersion: PROTOCOL_VERSION,
            type: envelope.type,
            payload: {
              clientActionId: payload.clientActionId as string,
              username: payload.username,
            },
          },
        }
      : { status: "INVALID" };
  }
  if (envelope.type === "SET_ROLE") {
    const payload = stateActionPayload(envelope.payload, ["lobbyRole"]);
    return payload !== null &&
      (payload.lobbyRole === "PLAYING" || payload.lobbyRole === "SPECTATING")
      ? {
          status: "OK",
          action: {
            protocolVersion: PROTOCOL_VERSION,
            type: envelope.type,
            payload: {
              clientActionId: payload.clientActionId as string,
              lobbyRole: payload.lobbyRole,
            },
          },
        }
      : { status: "INVALID" };
  }
  if (envelope.type === "SET_READY") {
    const payload = stateActionPayload(envelope.payload, ["ready"]);
    return payload !== null && typeof payload.ready === "boolean"
      ? {
          status: "OK",
          action: {
            protocolVersion: PROTOCOL_VERSION,
            type: envelope.type,
            payload: {
              clientActionId: payload.clientActionId as string,
              ready: payload.ready,
            },
          },
        }
      : { status: "INVALID" };
  }
  if (envelope.type === "PLACE_ORB") {
    const payload = stateActionPayload(envelope.payload, [
      "matchId",
      "turnNumber",
      "row",
      "column",
    ]);
    return payload !== null &&
      isOpaqueProtocolId(payload.matchId) &&
      isPositiveInteger(payload.turnNumber) &&
      typeof payload.row === "number" &&
      Number.isSafeInteger(payload.row) &&
      payload.row >= 0 &&
      payload.row < PROTOCOL_BOARD_ROWS &&
      typeof payload.column === "number" &&
      Number.isSafeInteger(payload.column) &&
      payload.column >= 0 &&
      payload.column < PROTOCOL_BOARD_COLUMNS
      ? {
          status: "OK",
          action: {
            protocolVersion: PROTOCOL_VERSION,
            type: envelope.type,
            payload: {
              clientActionId: payload.clientActionId as string,
              matchId: payload.matchId,
              turnNumber: payload.turnNumber,
              row: payload.row,
              column: payload.column,
            },
          },
        }
      : { status: "INVALID" };
  }
  if (
    envelope.type === "ADMIN_ACCEPT_REQUEST" ||
    envelope.type === "ADMIN_DENY_REQUEST"
  ) {
    const payload = stateActionPayload(envelope.payload, [
      "pendingAdmissionId",
    ]);
    return payload !== null && isOpaqueProtocolId(payload.pendingAdmissionId)
      ? {
          status: "OK",
          action: {
            protocolVersion: PROTOCOL_VERSION,
            type: envelope.type,
            payload: {
              clientActionId: payload.clientActionId as string,
              pendingAdmissionId: payload.pendingAdmissionId,
            },
          },
        }
      : { status: "INVALID" };
  }
  if (envelope.type === "ADMIN_REMOVE_PARTICIPANT") {
    const payload = stateActionPayload(envelope.payload, ["participantId"]);
    return payload !== null && isOpaqueProtocolId(payload.participantId)
      ? {
          status: "OK",
          action: {
            protocolVersion: PROTOCOL_VERSION,
            type: envelope.type,
            payload: {
              clientActionId: payload.clientActionId as string,
              participantId: payload.participantId,
            },
          },
        }
      : { status: "INVALID" };
  }
  if (envelope.type === "ADMIN_START_GAME") {
    const payload = stateActionPayload(envelope.payload, []);
    return payload === null
      ? { status: "INVALID" }
      : {
          status: "OK",
          action: {
            protocolVersion: PROTOCOL_VERSION,
            type: envelope.type,
            payload: { clientActionId: payload.clientActionId as string },
          },
        };
  }
  if (
    envelope.type === "ADMIN_END_GAME" ||
    envelope.type === "ADMIN_RETURN_TO_LOBBY"
  ) {
    const payload = stateActionPayload(envelope.payload, [
      "matchId",
      "turnNumber",
    ]);
    return payload !== null &&
      isOpaqueProtocolId(payload.matchId) &&
      isPositiveInteger(payload.turnNumber)
      ? {
          status: "OK",
          action: {
            protocolVersion: PROTOCOL_VERSION,
            type: envelope.type,
            payload: {
              clientActionId: payload.clientActionId as string,
              matchId: payload.matchId,
              turnNumber: payload.turnNumber,
            },
          },
        }
      : { status: "INVALID" };
  }
  return { status: "INVALID" };
}

const CLIENT_ACTION_TYPES: readonly ClientActionType[] = [
  "REQUEST_FULL_SNAPSHOT",
  "SET_USERNAME",
  "SET_ROLE",
  "SET_READY",
  "PLACE_ORB",
  "ADMIN_ACCEPT_REQUEST",
  "ADMIN_DENY_REQUEST",
  "ADMIN_REMOVE_PARTICIPANT",
  "ADMIN_START_GAME",
  "ADMIN_END_GAME",
  "ADMIN_RETURN_TO_LOBBY",
  "CLIENT_HEARTBEAT",
];

function isActionType(value: unknown): value is ClientActionType {
  return CLIENT_ACTION_TYPES.includes(value as ClientActionType);
}

function isEmptyPayload(value: unknown): boolean {
  return exactRecord(value, []) !== null;
}

function isCascadeWaves(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > 2_000) {
    return false;
  }
  return value.every((candidate, waveIndex) => {
    const wave = exactRecord(candidate, [
      "waveIndex",
      "sources",
      "resultingBoardSnapshot",
      "eliminatedPlayerIds",
      "decisiveWinnerPlayerId",
    ]);
    return (
      wave !== null &&
      wave.waveIndex === waveIndex &&
      Array.isArray(wave.sources) &&
      wave.sources.length <= PROTOCOL_BOARD_ROWS * PROTOCOL_BOARD_COLUMNS &&
      wave.sources.every((sourceValue) => {
        const source = exactRecord(sourceValue, [
          "row",
          "column",
          "criticalMass",
          "ownerPlayerId",
          "destinations",
        ]);
        return (
          source !== null &&
          typeof source.row === "number" &&
          Number.isSafeInteger(source.row) &&
          source.row >= 0 &&
          source.row < PROTOCOL_BOARD_ROWS &&
          typeof source.column === "number" &&
          Number.isSafeInteger(source.column) &&
          source.column >= 0 &&
          source.column < PROTOCOL_BOARD_COLUMNS &&
          typeof source.criticalMass === "number" &&
          Number.isSafeInteger(source.criticalMass) &&
          source.criticalMass >= 2 &&
          source.criticalMass <= 4 &&
          isOpaqueProtocolId(source.ownerPlayerId) &&
          Array.isArray(source.destinations) &&
          source.destinations.length === source.criticalMass &&
          source.destinations.every((destinationValue) => {
            const destination = exactRecord(destinationValue, [
              "row",
              "column",
            ]);
            return (
              destination !== null &&
              typeof destination.row === "number" &&
              Number.isSafeInteger(destination.row) &&
              destination.row >= 0 &&
              destination.row < PROTOCOL_BOARD_ROWS &&
              typeof destination.column === "number" &&
              Number.isSafeInteger(destination.column) &&
              destination.column >= 0 &&
              destination.column < PROTOCOL_BOARD_COLUMNS
            );
          })
        );
      }) &&
      isBoard(wave.resultingBoardSnapshot) &&
      Array.isArray(wave.eliminatedPlayerIds) &&
      wave.eliminatedPlayerIds.every(isOpaqueProtocolId) &&
      (wave.decisiveWinnerPlayerId === null ||
        isOpaqueProtocolId(wave.decisiveWinnerPlayerId))
    );
  });
}

function isServerPayload(type: string, value: unknown): boolean {
  const payload = isRecord(value) ? value : null;
  if (payload === null) {
    return false;
  }
  switch (type) {
    case "FULL_SNAPSHOT":
      return (
        hasExactKeys(payload, ["snapshot"]) && isFullSnapshot(payload.snapshot)
      );
    case "HOST_PRESENCE_CHANGED":
      return (
        hasExactKeys(payload, ["connected"]) &&
        typeof payload.connected === "boolean"
      );
    case "ADMISSION_REQUESTED":
      return (
        hasExactKeys(payload, ["request"]) &&
        isPendingAdmission(payload.request)
      );
    case "ADMISSION_DECIDED":
      return (
        hasExactKeys(payload, [
          "pendingAdmissionId",
          "decision",
          "retryAfterSeconds",
        ]) &&
        isOpaqueProtocolId(payload.pendingAdmissionId) &&
        (payload.decision === "APPROVED" ||
          payload.decision === "DENIED" ||
          payload.decision === "EXPIRED") &&
        (payload.retryAfterSeconds === null ||
          (typeof payload.retryAfterSeconds === "number" &&
            Number.isSafeInteger(payload.retryAfterSeconds) &&
            payload.retryAfterSeconds >= 1 &&
            payload.retryAfterSeconds <= 3_600)) &&
        (payload.decision === "DENIED"
          ? payload.retryAfterSeconds !== null
          : payload.retryAfterSeconds === null)
      );
    case "LOBBY_UPDATED":
      return hasExactKeys(payload, ["lobby"]) && isLobby(payload.lobby);
    case "GAME_STARTED":
      return hasExactKeys(payload, ["match"]) && isMatch(payload.match);
    case "MOVE_RESOLUTION":
      return (
        hasExactKeys(payload, [
          "moveId",
          "actingParticipantId",
          "turnNumber",
          "waves",
          "match",
        ]) &&
        isOpaqueProtocolId(payload.moveId) &&
        isOpaqueProtocolId(payload.actingParticipantId) &&
        isPositiveInteger(payload.turnNumber) &&
        isCascadeWaves(payload.waves) &&
        isMatch(payload.match)
      );
    case "TURN_READY":
      return (
        hasExactKeys(payload, ["currentParticipantId", "turnNumber"]) &&
        isOpaqueProtocolId(payload.currentParticipantId) &&
        isPositiveInteger(payload.turnNumber)
      );
    case "PARTICIPANT_CONNECTION_CHANGED":
      return (
        hasExactKeys(payload, ["participantId", "connected"]) &&
        isOpaqueProtocolId(payload.participantId) &&
        typeof payload.connected === "boolean"
      );
    case "ADMIN_HOLD_STARTED":
      return (
        hasExactKeys(payload, ["expiresAt"]) && isTimestamp(payload.expiresAt)
      );
    case "ADMIN_HOLD_ENDED":
      return isEmptyPayload(payload);
    case "MATCH_FINISHED":
      return (
        hasExactKeys(payload, ["outcome"]) && isMatchOutcome(payload.outcome)
      );
    case "ROOM_RESET":
      return (
        hasExactKeys(payload, ["previousMatchId"]) &&
        (payload.previousMatchId === null ||
          isOpaqueProtocolId(payload.previousMatchId))
      );
    case "ACTION_ACCEPTED":
      return (
        hasExactKeys(payload, ["clientActionId", "actionType", "replayed"]) &&
        isOpaqueProtocolId(payload.clientActionId) &&
        isActionType(payload.actionType) &&
        typeof payload.replayed === "boolean"
      );
    case "ACTION_REJECTED":
      return (
        hasExactKeys(payload, ["clientActionId", "actionType", "code"]) &&
        (payload.clientActionId === null ||
          isOpaqueProtocolId(payload.clientActionId)) &&
        (payload.actionType === null || isActionType(payload.actionType)) &&
        typeof payload.code === "string" &&
        payload.code.length >= 1 &&
        payload.code.length <= 64
      );
    case "DUPLICATE_SESSION":
      return (
        hasExactKeys(payload, ["message"]) &&
        typeof payload.message === "string" &&
        payload.message.length >= 1 &&
        payload.message.length <= 128
      );
    case "SESSION_INVALIDATED":
      return (
        hasExactKeys(payload, ["reason"]) &&
        (payload.reason === "EXPIRED" ||
          payload.reason === "REVOKED" ||
          payload.reason === "REMOVED")
      );
    case "PROTOCOL_MISMATCH":
      return (
        hasExactKeys(payload, ["supportedProtocolVersion"]) &&
        payload.supportedProtocolVersion === PROTOCOL_VERSION
      );
    case "FATAL_PROTOCOL_ERROR":
      return (
        hasExactKeys(payload, ["code"]) &&
        (payload.code === "BINARY_NOT_SUPPORTED" ||
          payload.code === "MALFORMED_MESSAGE" ||
          payload.code === "MESSAGE_TOO_LARGE" ||
          payload.code === "TOO_MANY_MESSAGES" ||
          payload.code === "TOO_MANY_VIOLATIONS")
      );
    default:
      return false;
  }
}

export function parseServerEvent(value: unknown): ServerEvent | null {
  const event = exactRecord(value, [
    "protocolVersion",
    "type",
    "roomRevision",
    "matchId",
    "payload",
  ]);
  if (
    event?.protocolVersion !== PROTOCOL_VERSION ||
    typeof event.type !== "string" ||
    !isRevision(event.roomRevision) ||
    !(event.matchId === null || isOpaqueProtocolId(event.matchId)) ||
    !isServerPayload(event.type, event.payload)
  ) {
    return null;
  }
  const validated = event as ServerEvent;
  if (validated.type === "FULL_SNAPSHOT") {
    const snapshot = validated.payload.snapshot;
    if (snapshot.category === "ADMIN" || snapshot.category === "GUEST") {
      const snapshotMatchId = snapshot.match?.matchId ?? null;
      if (validated.matchId !== snapshotMatchId) {
        return null;
      }
    }
  }
  if (
    (validated.type === "GAME_STARTED" ||
      validated.type === "MOVE_RESOLUTION") &&
    validated.matchId !== validated.payload.match.matchId
  ) {
    return null;
  }
  if (validated.type === "ROOM_RESET" && validated.matchId !== null) {
    return null;
  }
  if (
    (validated.type === "TURN_READY" ||
      validated.type === "MATCH_FINISHED" ||
      validated.type === "ADMIN_HOLD_STARTED" ||
      validated.type === "ADMIN_HOLD_ENDED") &&
    validated.matchId === null
  ) {
    return null;
  }
  return validated;
}
