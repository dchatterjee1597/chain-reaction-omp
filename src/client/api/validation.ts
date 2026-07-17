import type {
  AdmissionResult,
  CommandResult,
  LobbyPrerequisites,
  LobbySnapshot,
  PendingAdmissionSummary,
  PublicParticipant,
  RoomPhase,
  SessionSummary,
} from "./types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value);
  return (
    actual.length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

function isOpaqueId(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= 128;
}

function isTimestamp(value: unknown): value is number {
  return Number.isSafeInteger(value) && typeof value === "number" && value > 0;
}

function isRevision(value: unknown): value is number {
  return Number.isSafeInteger(value) && typeof value === "number" && value >= 0;
}

function parsePhase(value: unknown): RoomPhase | null {
  return value === "LOBBY" || value === "RUNNING" || value === "FINISHED"
    ? value
    : null;
}

function parseParticipant(value: unknown): PublicParticipant | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      "id",
      "username",
      "isAdmin",
      "connected",
      "lobbyRole",
      "ready",
    ]) ||
    !isOpaqueId(value.id) ||
    typeof value.username !== "string" ||
    value.username.length < 1 ||
    value.username.length > 256 ||
    typeof value.isAdmin !== "boolean" ||
    typeof value.connected !== "boolean" ||
    !(value.lobbyRole === "PLAYING" || value.lobbyRole === "SPECTATING") ||
    typeof value.ready !== "boolean"
  ) {
    return null;
  }
  return {
    id: value.id,
    username: value.username,
    isAdmin: value.isAdmin,
    connected: value.connected,
    lobbyRole: value.lobbyRole,
    ready: value.ready,
  };
}

function parseRoster(value: unknown): readonly PublicParticipant[] | null {
  if (!Array.isArray(value) || value.length > 8) {
    return null;
  }
  const roster: PublicParticipant[] = [];
  for (const candidate of value) {
    const participant = parseParticipant(candidate);
    if (participant === null) {
      return null;
    }
    roster.push(participant);
  }
  return new Set(roster.map(({ id }) => id)).size === roster.length
    ? roster
    : null;
}

function parsePrerequisites(value: unknown): LobbyPrerequisites | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      "adminConnectedAndReady",
      "playingParticipantCountValid",
      "usernamesUnique",
      "allPlayingParticipantsReady",
      "allSatisfied",
    ]) ||
    typeof value.adminConnectedAndReady !== "boolean" ||
    typeof value.playingParticipantCountValid !== "boolean" ||
    typeof value.usernamesUnique !== "boolean" ||
    typeof value.allPlayingParticipantsReady !== "boolean" ||
    typeof value.allSatisfied !== "boolean"
  ) {
    return null;
  }
  if (
    value.allSatisfied !==
    (value.adminConnectedAndReady &&
      value.playingParticipantCountValid &&
      value.usernamesUnique &&
      value.allPlayingParticipantsReady)
  ) {
    return null;
  }
  return {
    adminConnectedAndReady: value.adminConnectedAndReady,
    playingParticipantCountValid: value.playingParticipantCountValid,
    usernamesUnique: value.usernamesUnique,
    allPlayingParticipantsReady: value.allPlayingParticipantsReady,
    allSatisfied: value.allSatisfied,
  };
}

function parseLobby(value: unknown): LobbySnapshot | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      "phase",
      "roomRevision",
      "currentParticipantId",
      "adminConnected",
      "adminHoldExpiresAt",
      "roster",
      "prerequisites",
    ])
  ) {
    return null;
  }
  const phase = parsePhase(value.phase);
  const roster = parseRoster(value.roster);
  const prerequisites = parsePrerequisites(value.prerequisites);
  if (
    phase === null ||
    !isRevision(value.roomRevision) ||
    !isOpaqueId(value.currentParticipantId) ||
    typeof value.adminConnected !== "boolean" ||
    !(
      value.adminHoldExpiresAt === null ||
      (isTimestamp(value.adminHoldExpiresAt) &&
        phase === "RUNNING" &&
        !value.adminConnected)
    ) ||
    (phase === "RUNNING" &&
      !value.adminConnected &&
      value.adminHoldExpiresAt === null) ||
    roster === null ||
    prerequisites === null ||
    !roster.some(({ id }) => id === value.currentParticipantId)
  ) {
    return null;
  }
  return {
    phase,
    roomRevision: value.roomRevision,
    currentParticipantId: value.currentParticipantId,
    adminConnected: value.adminConnected,
    adminHoldExpiresAt: value.adminHoldExpiresAt,
    roster,
    prerequisites,
  };
}

function parsePendingAdmission(value: unknown): PendingAdmissionSummary | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      "id",
      "proposedUsername",
      "requestedAt",
      "expiresAt",
    ]) ||
    !isOpaqueId(value.id) ||
    typeof value.proposedUsername !== "string" ||
    value.proposedUsername.length < 1 ||
    value.proposedUsername.length > 256 ||
    !isTimestamp(value.requestedAt) ||
    !isTimestamp(value.expiresAt) ||
    value.expiresAt <= value.requestedAt
  ) {
    return null;
  }
  return {
    id: value.id,
    proposedUsername: value.proposedUsername,
    requestedAt: value.requestedAt,
    expiresAt: value.expiresAt,
  };
}

function sameRoster(
  first: readonly PublicParticipant[],
  second: readonly PublicParticipant[],
): boolean {
  return JSON.stringify(first) === JSON.stringify(second);
}

export function parseSessionSummary(value: unknown): SessionSummary | null {
  if (!isRecord(value) || typeof value.category !== "string") {
    return null;
  }
  if (value.category === "UNAUTHENTICATED") {
    return hasExactKeys(value, ["category"])
      ? { category: "UNAUTHENTICATED" }
      : null;
  }
  if (value.category === "TECHNICAL_UNAVAILABLE") {
    if (hasExactKeys(value, ["category"])) {
      return { category: "TECHNICAL_UNAVAILABLE" };
    }
    return hasExactKeys(value, ["category", "code", "diagnosticId"]) &&
      typeof value.code === "string" &&
      value.code.length >= 1 &&
      value.code.length <= 64 &&
      isOpaqueId(value.diagnosticId)
      ? {
          category: "TECHNICAL_UNAVAILABLE",
          code: value.code,
          diagnosticId: value.diagnosticId,
        }
      : null;
  }
  if (value.category === "INVITATION_ACCESS") {
    return hasExactKeys(value, [
      "category",
      "expiresAt",
      "hostAvailable",
      "roomFull",
    ]) &&
      isTimestamp(value.expiresAt) &&
      typeof value.hostAvailable === "boolean" &&
      typeof value.roomFull === "boolean"
      ? {
          category: "INVITATION_ACCESS",
          expiresAt: value.expiresAt,
          hostAvailable: value.hostAvailable,
          roomFull: value.roomFull,
        }
      : null;
  }
  if (value.category === "PENDING_ADMISSION") {
    return hasExactKeys(value, [
      "category",
      "requestId",
      "proposedUsername",
      "expiresAt",
    ]) &&
      isOpaqueId(value.requestId) &&
      typeof value.proposedUsername === "string" &&
      value.proposedUsername.length >= 1 &&
      value.proposedUsername.length <= 256 &&
      isTimestamp(value.expiresAt)
      ? {
          category: "PENDING_ADMISSION",
          requestId: value.requestId,
          proposedUsername: value.proposedUsername,
          expiresAt: value.expiresAt,
        }
      : null;
  }
  if (value.category === "DENIED_ADMISSION") {
    return hasExactKeys(value, ["category", "retryAfterSeconds"]) &&
      Number.isSafeInteger(value.retryAfterSeconds) &&
      typeof value.retryAfterSeconds === "number" &&
      value.retryAfterSeconds >= 1
      ? {
          category: "DENIED_ADMISSION",
          retryAfterSeconds: value.retryAfterSeconds,
        }
      : null;
  }
  if (value.category === "GUEST") {
    const participant = parseParticipant(value.participant);
    const phase = parsePhase(value.phase);
    const lobby = parseLobby(value.lobby);
    return hasExactKeys(value, [
      "category",
      "participant",
      "phase",
      "roomRevision",
      "lobby",
    ]) &&
      participant !== null &&
      phase !== null &&
      isRevision(value.roomRevision) &&
      lobby !== null &&
      phase === lobby.phase &&
      value.roomRevision === lobby.roomRevision &&
      participant.id === lobby.currentParticipantId
      ? {
          category: "GUEST",
          participant,
          phase,
          roomRevision: value.roomRevision,
          lobby,
        }
      : null;
  }
  if (value.category === "ADMIN") {
    const participant = parseParticipant(value.participant);
    const phase = parsePhase(value.phase);
    const roster = parseRoster(value.roster);
    const lobby = parseLobby(value.lobby);
    const pending = Array.isArray(value.pendingAdmissions)
      ? value.pendingAdmissions.map(parsePendingAdmission)
      : null;
    return hasExactKeys(value, [
      "category",
      "participant",
      "phase",
      "roomRevision",
      "roster",
      "lobby",
      "pendingAdmissions",
    ]) &&
      participant?.isAdmin === true &&
      phase !== null &&
      isRevision(value.roomRevision) &&
      roster !== null &&
      lobby !== null &&
      pending !== null &&
      pending.length <= 32 &&
      pending.every((item): item is PendingAdmissionSummary => item !== null) &&
      phase === lobby.phase &&
      value.roomRevision === lobby.roomRevision &&
      participant.id === lobby.currentParticipantId &&
      sameRoster(roster, lobby.roster)
      ? {
          category: "ADMIN",
          participant,
          phase,
          roomRevision: value.roomRevision,
          roster,
          lobby,
          pendingAdmissions: pending,
        }
      : null;
  }
  return null;
}

export function parseCommandResult(value: unknown): CommandResult | null {
  if (
    !isRecord(value) ||
    value.status !== "ok" ||
    !isRevision(value.roomRevision)
  ) {
    return null;
  }
  return { status: "ok", roomRevision: value.roomRevision };
}

export function parseAdminLoginResult(value: unknown): CommandResult | null {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ["status", "role", "roomRevision"]) ||
    value.status !== "ok" ||
    value.role !== "ADMIN" ||
    !isRevision(value.roomRevision)
  ) {
    return null;
  }
  return { status: "ok", roomRevision: value.roomRevision };
}

export function parseAdmissionResult(value: unknown): AdmissionResult | null {
  if (
    !isRecord(value) ||
    !(
      value.status === "PENDING" ||
      value.status === "APPROVED" ||
      value.status === "DENIED"
    ) ||
    !isRevision(value.roomRevision)
  ) {
    return null;
  }
  return { status: value.status, roomRevision: value.roomRevision };
}
