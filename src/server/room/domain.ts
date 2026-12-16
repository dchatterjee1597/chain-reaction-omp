import { createInitialGameState } from "../../engine";
import type {
  EnginePlayer,
  GameState as EngineGameState,
  MoveOutcome,
} from "../../engine";
import {
  ADMIN_DISCONNECT_TIMEOUT_MS,
  LOBBY_PARTICIPANT_RETENTION_MS,
  MAX_APPROVED_PARTICIPANTS,
  MAX_EXCEPTIONAL_DIAGNOSTICS,
  MAX_MATCH_PLAYERS,
  MAX_PENDING_ADMISSIONS,
  MIN_MATCH_PLAYERS,
  PENDING_ADMISSION_RETENTION_MS,
  RESOLUTION_BASE_PRESENTATION_MS,
  RESOLUTION_WAVE_PRESENTATION_MS,
  ROOM_MODEL_VERSION,
  VERSION_ONE_PALETTE,
} from "./constants";
import { unbiasedShuffle } from "./randomization";
import { normalizeUsername } from "./usernames";
import type {
  CommandRejectionCode,
  Deadline,
  DomainServices,
  DomainTransition,
  ExceptionalDiagnostic,
  InternalActor,
  MatchOutcome,
  MatchParticipant,
  MatchState,
  Participant,
  PendingResolution,
  RoomAggregate,
  RoomCommand,
  RoomState,
} from "./types";

type MutationMetadata = Readonly<{
  matchId?: string | null;
  moveId?: string | null;
  outcome?: MatchOutcome | null;
  participantId?: string | null;
  pendingAdmissionId?: string | null;
  revokedParticipantId?: string | null;
}>;

function sortDeadlines(deadlines: readonly Deadline[]): Deadline[] {
  const priority = {
    RESOLUTION_COMPLETE: 0,
    ADMIN_DISCONNECT_TIMEOUT: 1,
    LOBBY_PARTICIPANT_EXPIRY: 2,
    PENDING_ADMISSION_EXPIRY: 3,
  } as const;

  return [...deadlines].sort(
    (left, right) =>
      left.dueAt - right.dueAt ||
      priority[left.kind] - priority[right.kind] ||
      left.id.localeCompare(right.id),
  );
}

export function createEmptyRoomAggregate(): RoomAggregate {
  return {
    room: {
      modelVersion: ROOM_MODEL_VERSION,
      roomRevision: 0,
      phase: "LOBBY",
      participants: [],
      pendingAdmissions: [],
      adminConnected: false,
      adminHoldExpiresAt: null,
      match: null,
    },
    deadlines: [],
    exceptionalDiagnostics: [],
  };
}

function rejected(
  aggregate: RoomAggregate,
  code: CommandRejectionCode,
): DomainTransition {
  return {
    aggregate,
    result: {
      status: "REJECTED",
      code,
      roomRevision: aggregate.room.roomRevision,
    },
    mutated: false,
  };
}

function applied(
  previous: RoomAggregate,
  commandType: RoomCommand["type"],
  next: RoomAggregate,
  metadata: MutationMetadata = {},
): DomainTransition {
  const roomRevision = previous.room.roomRevision + 1;
  const aggregate: RoomAggregate = {
    room: { ...next.room, roomRevision },
    deadlines: sortDeadlines(next.deadlines),
    exceptionalDiagnostics: next.exceptionalDiagnostics.slice(
      -MAX_EXCEPTIONAL_DIAGNOSTICS,
    ),
  };
  return {
    aggregate,
    result: {
      status: "APPLIED",
      commandType,
      roomRevision,
      matchId: metadata.matchId ?? aggregate.room.match?.matchId ?? null,
      moveId: metadata.moveId ?? null,
      outcome: metadata.outcome ?? null,
      participantId: metadata.participantId ?? null,
      pendingAdmissionId: metadata.pendingAdmissionId ?? null,
      revokedParticipantId: metadata.revokedParticipantId ?? null,
    },
    mutated: true,
  };
}

function isSystem(actor: InternalActor): boolean {
  return actor.type === "SYSTEM";
}

function isAuthorizedAdmin(room: RoomState, actor: InternalActor): boolean {
  return (
    actor.type === "ADMIN" &&
    room.participants.some(
      (participant) =>
        participant.isAdmin && participant.id === actor.participantId,
    )
  );
}

function isAuthorizedParticipant(
  room: RoomState,
  actor: InternalActor,
  participantId: string,
): boolean {
  if (
    (actor.type !== "ADMIN" && actor.type !== "PARTICIPANT") ||
    actor.participantId !== participantId
  ) {
    return false;
  }
  return room.participants.some(
    (participant) => participant.id === participantId,
  );
}

function replaceParticipant(
  room: RoomState,
  participantId: string,
  update: (participant: Participant) => Participant,
): readonly Participant[] {
  return room.participants.map((participant) =>
    participant.id === participantId ? update(participant) : participant,
  );
}

function withoutDeadline(
  deadlines: readonly Deadline[],
  deadlineId: string,
): readonly Deadline[] {
  return deadlines.filter((deadline) => deadline.id !== deadlineId);
}

function upsertDeadline(
  deadlines: readonly Deadline[],
  nextDeadline: Deadline,
): readonly Deadline[] {
  return [
    ...deadlines.filter((deadline) => deadline.id !== nextDeadline.id),
    nextDeadline,
  ];
}

function participantRetentionDeadline(
  participantId: string,
  dueAt: number,
): Deadline {
  return {
    id: `participant-retention:${participantId}`,
    kind: "LOBBY_PARTICIPANT_EXPIRY",
    dueAt,
    participantId,
  };
}

function adminHoldDeadline(matchId: string, dueAt: number): Deadline {
  return {
    id: `admin-hold:${matchId}`,
    kind: "ADMIN_DISCONNECT_TIMEOUT",
    dueAt,
    matchId,
  };
}

function resolutionDeadline(pending: PendingResolution): Deadline {
  return {
    id: `resolution:${pending.matchId}:${pending.moveId}`,
    kind: "RESOLUTION_COMPLETE",
    dueAt: pending.presentationEndsAt,
    matchId: pending.matchId,
    moveId: pending.moveId,
    turnNumber: pending.turnNumber,
  };
}

function pendingAdmissionDeadline(
  pendingAdmissionId: string,
  dueAt: number,
): Deadline {
  return {
    id: `pending-admission:${pendingAdmissionId}`,
    kind: "PENDING_ADMISSION_EXPIRY",
    dueAt,
    pendingAdmissionId,
  };
}

function createLobbyRetentionDeadlines(
  participants: readonly Participant[],
  now: number,
): readonly Deadline[] {
  return participants
    .filter((participant) => !participant.isAdmin && !participant.connected)
    .map((participant) =>
      participantRetentionDeadline(
        participant.id,
        now + LOBBY_PARTICIPANT_RETENTION_MS,
      ),
    );
}

function resetToLobby(room: RoomState, now: number): RoomAggregate {
  const participants = room.participants.map((participant) => ({
    ...participant,
    ready: false,
  }));
  return {
    room: {
      ...room,
      phase: "LOBBY",
      participants,
      adminHoldExpiresAt: null,
      match: null,
    },
    deadlines: [
      ...createLobbyRetentionDeadlines(participants, now),
      ...room.pendingAdmissions.map((admission) =>
        pendingAdmissionDeadline(admission.id, admission.expiresAt),
      ),
    ],
    exceptionalDiagnostics: [],
  };
}

function matchScopeRejection(
  match: MatchState,
  matchId: string,
  turnNumber: number,
): CommandRejectionCode | null {
  if (match.matchId !== matchId) {
    return "STALE_MATCH_ID";
  }
  if (match.turnNumber !== turnNumber) {
    return "STALE_TURN_NUMBER";
  }
  return null;
}

function toEngineState(match: MatchState): EngineGameState {
  return {
    board: match.board,
    players: match.players.map((player): EnginePlayer => ({
      id: player.participantId,
      hasCompletedFirstMove: player.hasCompletedFirstMove,
      eliminated: player.eliminated,
    })),
    currentTurnOrderIndex: match.currentTurnOrderIndex,
    turnNumber: match.turnNumber,
    openingRoundComplete: match.openingRoundComplete,
  };
}

function mergeEnginePlayers(
  matchPlayers: readonly MatchParticipant[],
  enginePlayers: EngineGameState["players"],
): readonly MatchParticipant[] {
  return matchPlayers.map((matchPlayer) => {
    const enginePlayer = enginePlayers.find(
      (player) => player.id === matchPlayer.participantId,
    );
    if (enginePlayer === undefined) {
      throw new Error("Engine result omitted an active match participant.");
    }
    return {
      ...matchPlayer,
      hasCompletedFirstMove: enginePlayer.hasCompletedFirstMove,
      eliminated: enginePlayer.eliminated,
    };
  });
}

function toMatchOutcome(
  outcome: MoveOutcome,
  diagnosticId: string | null,
): MatchOutcome | null {
  if (outcome.type === "CONTINUE") {
    return null;
  }
  if (outcome.type === "VICTORY") {
    return { type: "VICTORY", winnerPlayerId: outcome.winnerPlayerId };
  }
  if (diagnosticId === null) {
    throw new Error("A technical outcome requires a diagnostic ID.");
  }
  if (outcome.type === "TECHNICAL_DRAW") {
    return { ...outcome, diagnosticId };
  }
  return { ...outcome, diagnosticId };
}

function createExceptionalDiagnostic(
  diagnosticId: string,
  matchId: string,
  moveId: string,
  actingPlayerId: string,
  turnNumber: number,
  outcome: Exclude<MoveOutcome, { type: "CONTINUE" } | { type: "VICTORY" }>,
  diagnostics: PendingResolution["diagnostics"],
  timestamp: number,
): ExceptionalDiagnostic {
  return {
    diagnosticId,
    matchId,
    moveId,
    actingPlayerId,
    turnNumber,
    outcomeCode: outcome.code,
    preMoveBoardHash: diagnostics.preMoveBoardHash,
    lastProcessedBoardHash: diagnostics.finalBoardHash,
    waveCount: diagnostics.waveCount,
    explosionCount: diagnostics.explosionCount,
    timestamp,
  };
}

function completeResolutionRoom(room: RoomState): Readonly<{
  room: RoomState;
  outcome: MatchOutcome | null;
}> | null {
  const match = room.match;
  const pending = match?.pendingResolution;
  if (
    room.phase !== "RUNNING" ||
    match === null ||
    pending === null ||
    pending === undefined ||
    match.substate !== "RESOLVING_CASCADE"
  ) {
    return null;
  }
  const outcome = toMatchOutcome(pending.outcome, pending.diagnosticId);
  if (outcome === null) {
    return {
      room: {
        ...room,
        match: {
          ...match,
          substate: "AWAITING_INPUT",
          pendingResolution: null,
        },
      },
      outcome: null,
    };
  }
  return {
    room: {
      ...room,
      phase: "FINISHED",
      adminHoldExpiresAt: null,
      match: { ...match, pendingResolution: null, outcome },
    },
    outcome,
  };
}

function registerParticipant(
  aggregate: RoomAggregate,
  command: Extract<RoomCommand, { type: "REGISTER_APPROVED_PARTICIPANT" }>,
  services: DomainServices,
): DomainTransition {
  const room = aggregate.room;
  if (!isSystem(command.actor)) {
    return rejected(aggregate, "UNAUTHORIZED");
  }
  if (room.phase !== "LOBBY") {
    return rejected(aggregate, "INVALID_PHASE");
  }
  if (room.participants.length >= MAX_APPROVED_PARTICIPANTS) {
    return rejected(aggregate, "ROOM_FULL");
  }
  if (
    room.participants.some(
      (participant) => participant.id === command.participant.id,
    )
  ) {
    return rejected(aggregate, "DUPLICATE_PARTICIPANT");
  }
  if (
    room.participants.some(
      (participant) =>
        participant.usernameKey === command.participant.usernameKey,
    )
  ) {
    return rejected(aggregate, "DUPLICATE_USERNAME");
  }
  if (
    command.participant.isAdmin &&
    room.participants.some((participant) => participant.isAdmin)
  ) {
    return rejected(aggregate, "DUPLICATE_ADMIN");
  }
  const normalizedUsername = normalizeUsername(command.participant.username);
  if (
    normalizedUsername?.username !== command.participant.username ||
    normalizedUsername.usernameKey !== command.participant.usernameKey
  ) {
    return rejected(aggregate, "INVALID_USERNAME");
  }
  const participant: Participant = {
    ...command.participant,
    connected: false,
    lobbyRole: "PLAYING",
    ready: false,
  };
  const deadlines = participant.isAdmin
    ? aggregate.deadlines
    : upsertDeadline(
        aggregate.deadlines,
        participantRetentionDeadline(
          participant.id,
          services.now + LOBBY_PARTICIPANT_RETENTION_MS,
        ),
      );
  return applied(
    aggregate,
    command.type,
    {
      ...aggregate,
      room: {
        ...room,
        participants: [...room.participants, participant],
      },
      deadlines,
    },
    { participantId: participant.id },
  );
}

function setReady(
  aggregate: RoomAggregate,
  command: Extract<RoomCommand, { type: "SET_READY" }>,
): DomainTransition {
  const room = aggregate.room;
  if (room.phase !== "LOBBY") {
    return rejected(aggregate, "INVALID_PHASE");
  }
  const participant = room.participants.find(
    (candidate) => candidate.id === command.participantId,
  );
  if (participant === undefined) {
    return rejected(aggregate, "PARTICIPANT_NOT_FOUND");
  }
  if (!isAuthorizedParticipant(room, command.actor, participant.id)) {
    return rejected(aggregate, "UNAUTHORIZED");
  }
  if (participant.lobbyRole !== "PLAYING") {
    return rejected(aggregate, "PLAYER_NOT_READY");
  }
  if (command.ready && !participant.connected) {
    return rejected(aggregate, "PLAYER_NOT_CONNECTED");
  }
  if (participant.ready === command.ready) {
    return rejected(aggregate, "NO_STATE_CHANGE");
  }
  return applied(aggregate, command.type, {
    ...aggregate,
    room: {
      ...room,
      participants: replaceParticipant(room, participant.id, (current) => ({
        ...current,
        ready: command.ready,
      })),
    },
  });
}

function setLobbyRole(
  aggregate: RoomAggregate,
  command: Extract<RoomCommand, { type: "SET_LOBBY_ROLE" }>,
): DomainTransition {
  const room = aggregate.room;
  if (room.phase !== "LOBBY") {
    return rejected(aggregate, "INVALID_PHASE");
  }
  const participant = room.participants.find(
    (candidate) => candidate.id === command.participantId,
  );
  if (participant === undefined) {
    return rejected(aggregate, "PARTICIPANT_NOT_FOUND");
  }
  if (!isAuthorizedParticipant(room, command.actor, participant.id)) {
    return rejected(aggregate, "UNAUTHORIZED");
  }
  if (participant.isAdmin && command.lobbyRole !== "PLAYING") {
    return rejected(aggregate, "ADMIN_MUST_PLAY");
  }
  if (participant.lobbyRole === command.lobbyRole) {
    return rejected(aggregate, "NO_STATE_CHANGE");
  }
  return applied(aggregate, command.type, {
    ...aggregate,
    room: {
      ...room,
      participants: replaceParticipant(room, participant.id, (current) => ({
        ...current,
        lobbyRole: command.lobbyRole,
        ready: false,
      })),
    },
  });
}

function setParticipantConnection(
  aggregate: RoomAggregate,
  command: Extract<RoomCommand, { type: "SET_PARTICIPANT_CONNECTION" }>,
  services: DomainServices,
): DomainTransition {
  if (!isSystem(command.actor)) {
    return rejected(aggregate, "UNAUTHORIZED");
  }
  const room = aggregate.room;
  const participant = room.participants.find(
    (candidate) => candidate.id === command.participantId,
  );
  if (participant === undefined) {
    return rejected(aggregate, "PARTICIPANT_NOT_FOUND");
  }
  if (participant.connected === command.connected) {
    return rejected(aggregate, "NO_STATE_CHANGE");
  }

  const participants = replaceParticipant(room, participant.id, (current) => ({
    ...current,
    connected: command.connected,
    ready: room.phase === "LOBBY" && !command.connected ? false : current.ready,
  }));
  let deadlines = aggregate.deadlines;
  let adminHoldExpiresAt = room.adminHoldExpiresAt;

  if (room.phase === "LOBBY" && !participant.isAdmin) {
    const deadlineId = `participant-retention:${participant.id}`;
    deadlines = command.connected
      ? withoutDeadline(deadlines, deadlineId)
      : upsertDeadline(
          deadlines,
          participantRetentionDeadline(
            participant.id,
            services.now + LOBBY_PARTICIPANT_RETENTION_MS,
          ),
        );
  }

  if (room.phase === "RUNNING" && participant.isAdmin) {
    const match = room.match;
    if (match === null) {
      return rejected(aggregate, "INVALID_PHASE");
    }
    const deadlineId = `admin-hold:${match.matchId}`;
    if (command.connected) {
      adminHoldExpiresAt = null;
      deadlines = withoutDeadline(deadlines, deadlineId);
    } else {
      adminHoldExpiresAt = services.now + ADMIN_DISCONNECT_TIMEOUT_MS;
      deadlines = upsertDeadline(
        deadlines,
        adminHoldDeadline(match.matchId, adminHoldExpiresAt),
      );
    }
  }

  return applied(aggregate, command.type, {
    ...aggregate,
    room: {
      ...room,
      participants,
      adminConnected: participant.isAdmin
        ? command.connected
        : room.adminConnected,
      adminHoldExpiresAt,
    },
    deadlines,
  });
}

function submitAdmission(
  aggregate: RoomAggregate,
  command: Extract<RoomCommand, { type: "SUBMIT_ADMISSION" }>,
  services: DomainServices,
): DomainTransition {
  const room = aggregate.room;
  if (!isSystem(command.actor)) {
    return rejected(aggregate, "UNAUTHORIZED");
  }
  if (!room.adminConnected) {
    return rejected(aggregate, "ADMIN_NOT_CONNECTED");
  }
  if (room.participants.length >= MAX_APPROVED_PARTICIPANTS) {
    return rejected(aggregate, "ROOM_FULL");
  }
  if (room.pendingAdmissions.length >= MAX_PENDING_ADMISSIONS) {
    return rejected(aggregate, "PENDING_ADMISSION_QUEUE_FULL");
  }
  if (
    room.pendingAdmissions.some(
      (admission) =>
        admission.id === command.admission.id ||
        admission.usernameKey === command.admission.usernameKey,
    )
  ) {
    return rejected(aggregate, "DUPLICATE_PENDING_ADMISSION");
  }
  if (
    room.participants.some(
      (participant) =>
        participant.usernameKey === command.admission.usernameKey,
    )
  ) {
    return rejected(aggregate, "DUPLICATE_USERNAME");
  }
  const normalized = normalizeUsername(command.admission.proposedUsername);
  if (
    normalized?.username !== command.admission.proposedUsername ||
    normalized.usernameKey !== command.admission.usernameKey ||
    command.admission.requestedAt !== services.now ||
    command.admission.expiresAt !==
      services.now + PENDING_ADMISSION_RETENTION_MS
  ) {
    return rejected(aggregate, "INVALID_COMMAND");
  }
  return applied(
    aggregate,
    command.type,
    {
      ...aggregate,
      room: {
        ...room,
        pendingAdmissions: [...room.pendingAdmissions, command.admission],
      },
      deadlines: upsertDeadline(
        aggregate.deadlines,
        pendingAdmissionDeadline(
          command.admission.id,
          command.admission.expiresAt,
        ),
      ),
    },
    { pendingAdmissionId: command.admission.id },
  );
}

function acceptAdmission(
  aggregate: RoomAggregate,
  command: Extract<RoomCommand, { type: "ACCEPT_ADMISSION" }>,
  services: DomainServices,
): DomainTransition {
  const room = aggregate.room;
  if (!isAuthorizedAdmin(room, command.actor)) {
    return rejected(aggregate, "ADMIN_REQUIRED");
  }
  const admission = room.pendingAdmissions.find(
    (candidate) => candidate.id === command.pendingAdmissionId,
  );
  if (admission === undefined) {
    return rejected(aggregate, "PENDING_ADMISSION_NOT_FOUND");
  }
  if (admission.expiresAt <= services.now) {
    return rejected(aggregate, "PENDING_ADMISSION_NOT_FOUND");
  }
  if (room.participants.length >= MAX_APPROVED_PARTICIPANTS) {
    return rejected(aggregate, "ROOM_FULL");
  }
  if (
    room.participants.some(
      (participant) => participant.id === command.participantId,
    )
  ) {
    return rejected(aggregate, "DUPLICATE_PARTICIPANT");
  }
  if (
    room.participants.some(
      (participant) => participant.usernameKey === admission.usernameKey,
    )
  ) {
    return rejected(aggregate, "DUPLICATE_USERNAME");
  }
  if (command.approvedAt !== services.now) {
    return rejected(aggregate, "INVALID_COMMAND");
  }
  const participant: Participant = {
    id: command.participantId,
    isAdmin: false,
    username: admission.proposedUsername,
    usernameKey: admission.usernameKey,
    connected: false,
    lobbyRole: room.phase === "LOBBY" ? "PLAYING" : "SPECTATING",
    ready: false,
    approvedAt: command.approvedAt,
  };
  let deadlines = withoutDeadline(
    aggregate.deadlines,
    `pending-admission:${admission.id}`,
  );
  if (room.phase === "LOBBY") {
    deadlines = upsertDeadline(
      deadlines,
      participantRetentionDeadline(
        participant.id,
        services.now + LOBBY_PARTICIPANT_RETENTION_MS,
      ),
    );
  }
  return applied(
    aggregate,
    command.type,
    {
      ...aggregate,
      room: {
        ...room,
        participants: [...room.participants, participant],
        pendingAdmissions: room.pendingAdmissions.filter(
          (candidate) => candidate.id !== admission.id,
        ),
      },
      deadlines,
    },
    { participantId: participant.id, pendingAdmissionId: admission.id },
  );
}

function denyAdmission(
  aggregate: RoomAggregate,
  command: Extract<RoomCommand, { type: "DENY_ADMISSION" }>,
): DomainTransition {
  const room = aggregate.room;
  if (!isAuthorizedAdmin(room, command.actor)) {
    return rejected(aggregate, "ADMIN_REQUIRED");
  }
  if (
    !room.pendingAdmissions.some(
      (admission) => admission.id === command.pendingAdmissionId,
    )
  ) {
    return rejected(aggregate, "PENDING_ADMISSION_NOT_FOUND");
  }
  return applied(
    aggregate,
    command.type,
    {
      ...aggregate,
      room: {
        ...room,
        pendingAdmissions: room.pendingAdmissions.filter(
          (admission) => admission.id !== command.pendingAdmissionId,
        ),
      },
      deadlines: withoutDeadline(
        aggregate.deadlines,
        `pending-admission:${command.pendingAdmissionId}`,
      ),
    },
    { pendingAdmissionId: command.pendingAdmissionId },
  );
}

function removeApprovedGuest(
  aggregate: RoomAggregate,
  command: Extract<RoomCommand, { type: "REMOVE_APPROVED_GUEST" }>,
): DomainTransition {
  const room = aggregate.room;
  if (room.phase !== "LOBBY") {
    return rejected(aggregate, "INVALID_PHASE");
  }
  if (!isAuthorizedAdmin(room, command.actor)) {
    return rejected(aggregate, "ADMIN_REQUIRED");
  }
  const participant = room.participants.find(
    (candidate) => candidate.id === command.participantId,
  );
  if (participant === undefined) {
    return rejected(aggregate, "PARTICIPANT_NOT_FOUND");
  }
  if (participant.isAdmin) {
    return rejected(aggregate, "ADMIN_CANNOT_BE_REMOVED");
  }
  return applied(
    aggregate,
    command.type,
    {
      ...aggregate,
      room: {
        ...room,
        participants: room.participants.filter(
          (candidate) => candidate.id !== participant.id,
        ),
      },
      deadlines: withoutDeadline(
        aggregate.deadlines,
        `participant-retention:${participant.id}`,
      ),
    },
    { revokedParticipantId: participant.id },
  );
}

function editParticipantUsername(
  aggregate: RoomAggregate,
  command: Extract<RoomCommand, { type: "EDIT_PARTICIPANT_USERNAME" }>,
): DomainTransition {
  const room = aggregate.room;
  if (room.phase !== "LOBBY") {
    return rejected(aggregate, "INVALID_PHASE");
  }
  const participant = room.participants.find(
    (candidate) => candidate.id === command.participantId,
  );
  if (participant === undefined) {
    return rejected(aggregate, "PARTICIPANT_NOT_FOUND");
  }
  if (!isAuthorizedParticipant(room, command.actor, participant.id)) {
    return rejected(aggregate, "UNAUTHORIZED");
  }
  const normalized = normalizeUsername(command.username);
  if (
    normalized?.username !== command.username ||
    normalized.usernameKey !== command.usernameKey
  ) {
    return rejected(aggregate, "INVALID_USERNAME");
  }
  if (
    room.participants.some(
      (candidate) =>
        candidate.id !== participant.id &&
        candidate.usernameKey === command.usernameKey,
    ) ||
    room.pendingAdmissions.some(
      (request) => request.usernameKey === command.usernameKey,
    )
  ) {
    return rejected(aggregate, "DUPLICATE_USERNAME");
  }
  if (
    participant.username === command.username &&
    participant.usernameKey === command.usernameKey
  ) {
    return rejected(aggregate, "NO_STATE_CHANGE");
  }
  return applied(
    aggregate,
    command.type,
    {
      ...aggregate,
      room: {
        ...room,
        participants: replaceParticipant(room, participant.id, (current) => ({
          ...current,
          username: command.username,
          usernameKey: command.usernameKey,
          ready: false,
        })),
      },
    },
    { participantId: participant.id },
  );
}

function startGame(
  aggregate: RoomAggregate,
  command: Extract<RoomCommand, { type: "START_GAME" }>,
  services: DomainServices,
): DomainTransition {
  const room = aggregate.room;
  if (room.phase !== "LOBBY") {
    return rejected(aggregate, "INVALID_PHASE");
  }
  if (!isAuthorizedAdmin(room, command.actor)) {
    return rejected(aggregate, "ADMIN_REQUIRED");
  }
  if (!room.adminConnected) {
    return rejected(aggregate, "ADMIN_NOT_CONNECTED");
  }
  const playingParticipants = room.participants.filter(
    (participant) => participant.lobbyRole === "PLAYING",
  );
  if (!playingParticipants.some((participant) => participant.isAdmin)) {
    return rejected(aggregate, "ADMIN_MUST_PLAY");
  }
  if (
    playingParticipants.length < MIN_MATCH_PLAYERS ||
    playingParticipants.length > MAX_MATCH_PLAYERS
  ) {
    return rejected(aggregate, "INVALID_PLAYER_COUNT");
  }
  if (playingParticipants.some((participant) => !participant.connected)) {
    return rejected(aggregate, "PLAYER_NOT_CONNECTED");
  }
  if (playingParticipants.some((participant) => !participant.ready)) {
    return rejected(aggregate, "PLAYER_NOT_READY");
  }
  const usernameKeys = room.participants.map(
    (participant) => participant.usernameKey,
  );
  if (
    room.participants.some((participant) => {
      const normalized = normalizeUsername(participant.username);
      return (
        normalized?.username !== participant.username ||
        normalized.usernameKey !== participant.usernameKey
      );
    })
  ) {
    return rejected(aggregate, "INVALID_USERNAME");
  }
  if (new Set(usernameKeys).size !== usernameKeys.length) {
    return rejected(aggregate, "DUPLICATE_USERNAME");
  }

  const turnOrder = unbiasedShuffle(
    playingParticipants,
    "TURN_ORDER",
    services.nextUint32,
  );
  const colourOrder = unbiasedShuffle(
    VERSION_ONE_PALETTE,
    "COLOUR",
    services.nextUint32,
  );
  const engineState = createInitialGameState(
    turnOrder.map((participant) => participant.id),
  );
  const matchId = services.createOpaqueId("MATCH");
  const players: MatchParticipant[] = turnOrder.map((participant, index) => {
    const colour = colourOrder[index];
    if (colour === undefined) {
      throw new Error("The colour palette must cover every active player.");
    }
    return {
      participantId: participant.id,
      usernameAtStart: participant.username,
      colour,
      turnOrderIndex: index,
      hasCompletedFirstMove: false,
      eliminated: false,
    };
  });
  const match: MatchState = {
    matchId,
    board: engineState.board,
    players,
    currentTurnOrderIndex: 0,
    turnNumber: 1,
    substate: "AWAITING_INPUT",
    openingRoundComplete: false,
    pendingResolution: null,
    outcome: null,
  };

  return applied(
    aggregate,
    command.type,
    {
      ...aggregate,
      room: {
        ...room,
        phase: "RUNNING",
        adminHoldExpiresAt: null,
        match,
      },
      deadlines: aggregate.deadlines.filter(
        (deadline) => deadline.kind === "PENDING_ADMISSION_EXPIRY",
      ),
    },
    { matchId },
  );
}

function placeOrb(
  aggregate: RoomAggregate,
  command: Extract<RoomCommand, { type: "PLACE_ORB" }>,
  services: DomainServices,
): DomainTransition {
  const room = aggregate.room;
  const match = room.match;
  if (room.phase !== "RUNNING" || match === null) {
    return rejected(aggregate, "INVALID_PHASE");
  }
  if (match.substate !== "AWAITING_INPUT") {
    return rejected(aggregate, "INVALID_SUBSTATE");
  }
  if (room.adminHoldExpiresAt !== null) {
    return rejected(aggregate, "ADMIN_HOLD_ACTIVE");
  }
  const scopeRejection = matchScopeRejection(
    match,
    command.matchId,
    command.turnNumber,
  );
  if (scopeRejection !== null) {
    return rejected(aggregate, scopeRejection);
  }
  const actorId =
    command.actor.type === "ADMIN" || command.actor.type === "PARTICIPANT"
      ? command.actor.participantId
      : null;
  if (
    actorId === null ||
    !isAuthorizedParticipant(room, command.actor, actorId) ||
    !match.players.some((player) => player.participantId === actorId)
  ) {
    return rejected(aggregate, "UNAUTHORIZED");
  }
  const participant = room.participants.find(
    (candidate) => candidate.id === actorId,
  );
  if (participant?.connected !== true) {
    return rejected(aggregate, "PLAYER_NOT_CONNECTED");
  }

  const resolution = services.resolveEngineMove(
    toEngineState(match),
    actorId,
    command.row,
    command.column,
  );
  if (!resolution.accepted) {
    return rejected(aggregate, "ILLEGAL_MOVE");
  }

  const moveId = services.createOpaqueId("MOVE");
  const diagnosticId =
    resolution.outcome.type === "TECHNICAL_DRAW" ||
    resolution.outcome.type === "TECHNICAL_ERROR"
      ? services.createOpaqueId("DIAGNOSTIC")
      : null;
  const presentationEndsAt =
    services.now +
    RESOLUTION_BASE_PRESENTATION_MS +
    resolution.waves.length * RESOLUTION_WAVE_PRESENTATION_MS;
  const pendingResolution: PendingResolution = {
    matchId: match.matchId,
    moveId,
    actingPlayerId: actorId,
    turnNumber: command.turnNumber,
    waves: resolution.waves,
    finalEngineState: resolution.finalState,
    outcome: resolution.outcome,
    diagnostics: resolution.diagnostics,
    diagnosticId,
    presentationEndsAt,
  };
  const nextMatch: MatchState = {
    ...match,
    board: resolution.finalState.board,
    players: mergeEnginePlayers(match.players, resolution.finalState.players),
    currentTurnOrderIndex: resolution.finalState.currentTurnOrderIndex,
    turnNumber: resolution.finalState.turnNumber,
    substate: "RESOLVING_CASCADE",
    openingRoundComplete: resolution.finalState.openingRoundComplete,
    pendingResolution,
  };
  let diagnostics = aggregate.exceptionalDiagnostics;
  if (
    diagnosticId !== null &&
    (resolution.outcome.type === "TECHNICAL_DRAW" ||
      resolution.outcome.type === "TECHNICAL_ERROR")
  ) {
    diagnostics = [
      ...diagnostics,
      createExceptionalDiagnostic(
        diagnosticId,
        match.matchId,
        moveId,
        actorId,
        command.turnNumber,
        resolution.outcome,
        resolution.diagnostics,
        services.now,
      ),
    ];
  }
  const predictedOutcome = toMatchOutcome(resolution.outcome, diagnosticId);

  return applied(
    aggregate,
    command.type,
    {
      room: { ...room, match: nextMatch },
      deadlines: upsertDeadline(
        aggregate.deadlines,
        resolutionDeadline(pendingResolution),
      ),
      exceptionalDiagnostics: diagnostics,
    },
    { matchId: match.matchId, moveId, outcome: predictedOutcome },
  );
}

function completeResolution(
  aggregate: RoomAggregate,
  command: Extract<RoomCommand, { type: "COMPLETE_RESOLUTION" }>,
  services: DomainServices,
): DomainTransition {
  if (!isSystem(command.actor)) {
    return rejected(aggregate, "UNAUTHORIZED");
  }
  const room = aggregate.room;
  const match = room.match;
  if (room.phase !== "RUNNING" || match === null) {
    return rejected(aggregate, "INVALID_PHASE");
  }
  if (
    match.substate !== "RESOLVING_CASCADE" ||
    match.pendingResolution === null
  ) {
    return rejected(aggregate, "INVALID_SUBSTATE");
  }
  const pending = match.pendingResolution;
  if (match.matchId !== command.matchId) {
    return rejected(aggregate, "STALE_MATCH_ID");
  }
  if (pending.turnNumber !== command.turnNumber) {
    return rejected(aggregate, "STALE_TURN_NUMBER");
  }
  if (pending.moveId !== command.moveId) {
    return rejected(aggregate, "STALE_MOVE_ID");
  }
  if (services.now < pending.presentationEndsAt) {
    return rejected(aggregate, "NO_DUE_DEADLINE");
  }
  const completion = completeResolutionRoom(room);
  if (completion === null) {
    return rejected(aggregate, "INVALID_SUBSTATE");
  }
  const deadlines = aggregate.deadlines.filter(
    (deadline) =>
      deadline.id !== `resolution:${match.matchId}:${pending.moveId}` &&
      !(
        completion.room.phase === "FINISHED" &&
        deadline.kind === "ADMIN_DISCONNECT_TIMEOUT"
      ),
  );
  return applied(
    aggregate,
    command.type,
    { ...aggregate, room: completion.room, deadlines },
    {
      matchId: match.matchId,
      moveId: pending.moveId,
      outcome: completion.outcome,
    },
  );
}

function endGame(
  aggregate: RoomAggregate,
  command: Extract<RoomCommand, { type: "END_GAME" }>,
  services: DomainServices,
): DomainTransition {
  const room = aggregate.room;
  const match = room.match;
  if (room.phase !== "RUNNING" || match === null) {
    return rejected(aggregate, "INVALID_PHASE");
  }
  if (!isAuthorizedAdmin(room, command.actor)) {
    return rejected(aggregate, "ADMIN_REQUIRED");
  }
  const scopeRejection = matchScopeRejection(
    match,
    command.matchId,
    command.turnNumber,
  );
  if (scopeRejection !== null) {
    return rejected(aggregate, scopeRejection);
  }
  const reset = resetToLobby(room, services.now);
  return applied(
    aggregate,
    command.type,
    { ...reset, exceptionalDiagnostics: aggregate.exceptionalDiagnostics },
    { matchId: command.matchId },
  );
}

function returnToLobby(
  aggregate: RoomAggregate,
  command: Extract<RoomCommand, { type: "RETURN_TO_LOBBY" }>,
  services: DomainServices,
): DomainTransition {
  const room = aggregate.room;
  const match = room.match;
  if (room.phase !== "FINISHED" || match === null) {
    return rejected(aggregate, "INVALID_PHASE");
  }
  if (!isAuthorizedAdmin(room, command.actor)) {
    return rejected(aggregate, "ADMIN_REQUIRED");
  }
  const scopeRejection = matchScopeRejection(
    match,
    command.matchId,
    command.turnNumber,
  );
  if (scopeRejection !== null) {
    return rejected(aggregate, scopeRejection);
  }
  const reset = resetToLobby(room, services.now);
  return applied(
    aggregate,
    command.type,
    { ...reset, exceptionalDiagnostics: aggregate.exceptionalDiagnostics },
    { matchId: command.matchId },
  );
}

function processDueDeadlines(
  aggregate: RoomAggregate,
  command: Extract<RoomCommand, { type: "PROCESS_DUE_DEADLINES" }>,
  services: DomainServices,
): DomainTransition {
  if (!isSystem(command.actor)) {
    return rejected(aggregate, "UNAUTHORIZED");
  }
  const due = sortDeadlines(
    aggregate.deadlines.filter((deadline) => deadline.dueAt <= services.now),
  );
  if (due.length === 0) {
    return rejected(aggregate, "NO_DUE_DEADLINE");
  }

  let room = aggregate.room;
  let deadlines: readonly Deadline[] = aggregate.deadlines.filter(
    (deadline) => deadline.dueAt > services.now,
  );
  let authoritativeMutation = false;
  let outcome: MatchOutcome | null = null;
  let affectedMoveId: string | null = null;
  let affectedMatchId: string | null = room.match?.matchId ?? null;

  for (const deadline of due) {
    if (deadline.kind === "RESOLUTION_COMPLETE") {
      const pending = room.match?.pendingResolution;
      if (
        room.phase === "RUNNING" &&
        pending !== null &&
        pending !== undefined &&
        room.match?.matchId === deadline.matchId &&
        pending.moveId === deadline.moveId &&
        pending.turnNumber === deadline.turnNumber
      ) {
        const completion = completeResolutionRoom(room);
        if (completion !== null) {
          room = completion.room;
          outcome = completion.outcome;
          affectedMoveId = deadline.moveId;
          affectedMatchId = deadline.matchId;
          authoritativeMutation = true;
          if (room.phase === "FINISHED") {
            deadlines = deadlines.filter(
              (candidate) =>
                candidate.kind !== "ADMIN_DISCONNECT_TIMEOUT" &&
                candidate.kind !== "RESOLUTION_COMPLETE",
            );
          }
        }
      }
      continue;
    }

    if (deadline.kind === "ADMIN_DISCONNECT_TIMEOUT") {
      if (
        room.phase === "RUNNING" &&
        room.match?.matchId === deadline.matchId &&
        room.adminHoldExpiresAt !== null &&
        room.adminHoldExpiresAt <= services.now &&
        !room.adminConnected
      ) {
        const previousMatchId = room.match.matchId;
        const reset = resetToLobby(room, services.now);
        room = reset.room;
        deadlines = reset.deadlines;
        affectedMatchId = previousMatchId;
        affectedMoveId = null;
        outcome = null;
        authoritativeMutation = true;
      }
      continue;
    }

    if (deadline.kind === "PENDING_ADMISSION_EXPIRY") {
      const admission = room.pendingAdmissions.find(
        (candidate) => candidate.id === deadline.pendingAdmissionId,
      );
      if (admission !== undefined && admission.expiresAt <= services.now) {
        room = {
          ...room,
          pendingAdmissions: room.pendingAdmissions.filter(
            (candidate) => candidate.id !== admission.id,
          ),
        };
        authoritativeMutation = true;
      }
      continue;
    }

    const participant = room.participants.find(
      (candidate) => candidate.id === deadline.participantId,
    );
    if (
      room.phase === "LOBBY" &&
      participant !== undefined &&
      !participant.isAdmin &&
      !participant.connected
    ) {
      room = {
        ...room,
        participants: room.participants.filter(
          (candidate) => candidate.id !== participant.id,
        ),
      };
      authoritativeMutation = true;
    }
  }

  const cleanedAggregate: RoomAggregate = {
    room,
    deadlines,
    exceptionalDiagnostics: aggregate.exceptionalDiagnostics,
  };
  if (!authoritativeMutation) {
    return {
      aggregate: cleanedAggregate,
      result: {
        status: "REJECTED",
        code: "NO_DUE_DEADLINE",
        roomRevision: aggregate.room.roomRevision,
      },
      mutated: false,
    };
  }
  return applied(aggregate, command.type, cleanedAggregate, {
    matchId: affectedMatchId,
    moveId: affectedMoveId,
    outcome,
  });
}

export function applyRoomCommand(
  aggregate: RoomAggregate,
  command: RoomCommand,
  services: DomainServices,
): DomainTransition {
  switch (command.type) {
    case "REGISTER_APPROVED_PARTICIPANT":
      return registerParticipant(aggregate, command, services);
    case "SET_READY":
      return setReady(aggregate, command);
    case "SET_LOBBY_ROLE":
      return setLobbyRole(aggregate, command);
    case "SET_PARTICIPANT_CONNECTION":
      return setParticipantConnection(aggregate, command, services);
    case "SUBMIT_ADMISSION":
      return submitAdmission(aggregate, command, services);
    case "ACCEPT_ADMISSION":
      return acceptAdmission(aggregate, command, services);
    case "DENY_ADMISSION":
      return denyAdmission(aggregate, command);
    case "REMOVE_APPROVED_GUEST":
      return removeApprovedGuest(aggregate, command);
    case "EDIT_PARTICIPANT_USERNAME":
      return editParticipantUsername(aggregate, command);
    case "START_GAME":
      return startGame(aggregate, command, services);
    case "PLACE_ORB":
      return placeOrb(aggregate, command, services);
    case "COMPLETE_RESOLUTION":
      return completeResolution(aggregate, command, services);
    case "END_GAME":
      return endGame(aggregate, command, services);
    case "RETURN_TO_LOBBY":
      return returnToLobby(aggregate, command, services);
    case "PROCESS_DUE_DEADLINES":
      return processDueDeadlines(aggregate, command, services);
  }
}

export function getEarliestDeadline(
  deadlines: readonly Deadline[],
): Deadline | null {
  return sortDeadlines(deadlines)[0] ?? null;
}
