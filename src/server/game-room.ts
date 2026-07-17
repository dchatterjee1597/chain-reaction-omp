import { DurableObject } from "cloudflare:workers";

import {
  DUPLICATE_SESSION_MESSAGE,
  HEARTBEAT_STALE_THRESHOLD_MS,
  INITIAL_HEARTBEAT_GRACE_MS,
  MAX_INBOUND_MESSAGE_BYTES,
  MAX_MESSAGES_PER_WINDOW,
  MAX_PROTOCOL_VIOLATIONS,
  MESSAGE_RATE_WINDOW_MS,
  PROTOCOL_VERSION,
  WEB_SOCKET_CLOSE_CODES,
  WEB_SOCKET_CLOSE_REASONS,
  parseClientAction,
  parseServerEvent,
  type ClientAction,
  type ServerEvent,
} from "../shared/protocol";
import { applyRoomCommand, getEarliestDeadline } from "./room/domain";
import { createProductionDomainServices } from "./room/entropy";
import {
  RoomSqlRepository,
  UnsupportedSqlSchemaError,
  migrateSqlSchema,
} from "./room/persistence";
import type {
  AppliedCommandResult,
  Deadline,
  ExceptionalDiagnostic,
  RoomAggregate,
  RoomCommand,
  RoomCommandResult,
  RoomSnapshotResult,
  TechnicalUnavailableResult,
} from "./room/types";
import { normalizeUsername } from "./room/usernames";
import {
  parseExceptionalDiagnostic,
  parseRoomCommand,
  parseRoomCommandResult,
} from "./room/validation";
import {
  ADMIN_LOGIN_BLOCK_MS,
  ADMIN_LOGIN_MAX_FAILURES,
  ADMIN_LOGIN_WINDOW_MS,
  ADMIN_SESSION_TTL_MS,
  ADMISSION_BLOCK_MS,
  ADMISSION_MAX_SUBMISSIONS,
  ADMISSION_WINDOW_MS,
  DENIAL_RESUBMISSION_COOLDOWN_MS,
  DENIED_STATUS_TTL_MS,
  GUEST_SESSION_TTL_MS,
  INVITATION_SESSION_TTL_MS,
  PENDING_ADMISSION_TTL_MS,
} from "./security/constants";
import {
  SecurityPersistenceError,
  SecuritySqlRepository,
} from "./security/persistence";
import type {
  RateLimitCheckResult,
  SecurityMutationResult,
  SessionSummary,
} from "./security/rpc";
import { toLobbySnapshot, toPublicParticipant } from "./security/rpc";
import type { SecuritySession } from "./security/types";
import {
  CONNECTION_ATTACHMENT_VERSION,
  connectionTags,
  getConnectionStaleAt,
  parseConnectionAttachment,
  type ConnectionAttachment,
} from "./realtime/attachment";
import {
  INTERNAL_ADMIN_VERIFIER_HEADER,
  INTERNAL_GUEST_VERIFIER_HEADER,
  INTERNAL_INVITATION_VERIFIER_HEADER,
} from "./realtime/internal-auth";
import {
  buildFullSnapshot,
  resolveConnectionIdentity,
  toPublicMatch,
  type ResolvedConnectionIdentity,
} from "./realtime/snapshots";

const UNAVAILABLE_RESULT_KEY = "milestone-2:unavailable-result";
const UNAVAILABLE_DIAGNOSTIC_KEY = "milestone-2:unavailable-diagnostic";
const VERIFIER_PATTERN = /^[A-Za-z0-9_-]{43}$/u;

type CredentialVerifiers = Readonly<{
  adminVerifier: string | null;
  guestVerifier: string | null;
  invitationVerifier: string | null;
}>;

type AdminSessionInput = Readonly<{
  clientActionId: string;
  credentialVerifier: string;
  privacyKey: string;
}>;

type InvitationSessionInput = Readonly<{
  clientActionId: string;
  credentialVerifier: string;
}>;

type AdmissionSubmissionInput = Readonly<{
  clientActionId: string;
  username: string;
  privacyKey: string;
  invitationVerifier: string | null;
  guestVerifier: string | null;
  newGuestVerifier: string;
}>;

type AdminAdmissionInput = Readonly<{
  clientActionId: string;
  adminVerifier: string;
  pendingAdmissionId: string;
}>;

type AdminRemovalInput = Readonly<{
  clientActionId: string;
  adminVerifier: string;
  participantId: string;
}>;

type UsernameEditInput = Readonly<{
  clientActionId: string;
  adminVerifier: string | null;
  guestVerifier: string | null;
  username: string;
}>;

type LobbyRoleInput = Readonly<{
  clientActionId: string;
  adminVerifier: string | null;
  guestVerifier: string | null;
  lobbyRole: "PLAYING" | "SPECTATING";
}>;

type ReadyInput = Readonly<{
  clientActionId: string;
  adminVerifier: string | null;
  guestVerifier: string | null;
  ready: boolean;
}>;

type AdminStartGameInput = Readonly<{
  clientActionId: string;
  adminVerifier: string;
}>;

type ActiveParticipantSession = SecuritySession &
  Readonly<{
    kind: "ADMIN" | "GUEST";
    status: "ACTIVE";
    participantId: string;
  }>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOpaqueId(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= 128;
}

function isVerifier(value: unknown): value is string {
  return typeof value === "string" && VERIFIER_PATTERN.test(value);
}

function nullableVerifier(value: unknown): value is string | null {
  return value === null || isVerifier(value);
}

function parseCredentialVerifiers(value: unknown): CredentialVerifiers | null {
  if (
    !isRecord(value) ||
    !nullableVerifier(value.adminVerifier) ||
    !nullableVerifier(value.guestVerifier) ||
    !nullableVerifier(value.invitationVerifier)
  ) {
    return null;
  }
  return {
    adminVerifier: value.adminVerifier,
    guestVerifier: value.guestVerifier,
    invitationVerifier: value.invitationVerifier,
  };
}

function parseAdminSessionInput(value: unknown): AdminSessionInput | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.clientActionId) ||
    !isVerifier(value.credentialVerifier) ||
    !isVerifier(value.privacyKey)
  ) {
    return null;
  }
  return {
    clientActionId: value.clientActionId,
    credentialVerifier: value.credentialVerifier,
    privacyKey: value.privacyKey,
  };
}

function parseInvitationSessionInput(
  value: unknown,
): InvitationSessionInput | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.clientActionId) ||
    !isVerifier(value.credentialVerifier)
  ) {
    return null;
  }
  return {
    clientActionId: value.clientActionId,
    credentialVerifier: value.credentialVerifier,
  };
}

function parseAdmissionSubmissionInput(
  value: unknown,
): AdmissionSubmissionInput | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.clientActionId) ||
    typeof value.username !== "string" ||
    value.username.length > 256 ||
    !isVerifier(value.privacyKey) ||
    !nullableVerifier(value.invitationVerifier) ||
    !nullableVerifier(value.guestVerifier) ||
    !isVerifier(value.newGuestVerifier)
  ) {
    return null;
  }
  return {
    clientActionId: value.clientActionId,
    username: value.username,
    privacyKey: value.privacyKey,
    invitationVerifier: value.invitationVerifier,
    guestVerifier: value.guestVerifier,
    newGuestVerifier: value.newGuestVerifier,
  };
}

function parseAdminAdmissionInput(value: unknown): AdminAdmissionInput | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.clientActionId) ||
    !isVerifier(value.adminVerifier) ||
    !isOpaqueId(value.pendingAdmissionId)
  ) {
    return null;
  }
  return {
    clientActionId: value.clientActionId,
    adminVerifier: value.adminVerifier,
    pendingAdmissionId: value.pendingAdmissionId,
  };
}

function parseAdminRemovalInput(value: unknown): AdminRemovalInput | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.clientActionId) ||
    !isVerifier(value.adminVerifier) ||
    !isOpaqueId(value.participantId)
  ) {
    return null;
  }
  return {
    clientActionId: value.clientActionId,
    adminVerifier: value.adminVerifier,
    participantId: value.participantId,
  };
}

function parseUsernameEditInput(value: unknown): UsernameEditInput | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.clientActionId) ||
    !nullableVerifier(value.adminVerifier) ||
    !nullableVerifier(value.guestVerifier) ||
    typeof value.username !== "string" ||
    value.username.length > 256
  ) {
    return null;
  }
  return {
    clientActionId: value.clientActionId,
    adminVerifier: value.adminVerifier,
    guestVerifier: value.guestVerifier,
    username: value.username,
  };
}

function parseLobbyRoleInput(value: unknown): LobbyRoleInput | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.clientActionId) ||
    !nullableVerifier(value.adminVerifier) ||
    !nullableVerifier(value.guestVerifier) ||
    !(value.lobbyRole === "PLAYING" || value.lobbyRole === "SPECTATING")
  ) {
    return null;
  }
  return {
    clientActionId: value.clientActionId,
    adminVerifier: value.adminVerifier,
    guestVerifier: value.guestVerifier,
    lobbyRole: value.lobbyRole,
  };
}

function parseReadyInput(value: unknown): ReadyInput | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.clientActionId) ||
    !nullableVerifier(value.adminVerifier) ||
    !nullableVerifier(value.guestVerifier) ||
    typeof value.ready !== "boolean"
  ) {
    return null;
  }
  return {
    clientActionId: value.clientActionId,
    adminVerifier: value.adminVerifier,
    guestVerifier: value.guestVerifier,
    ready: value.ready,
  };
}

function parseAdminStartGameInput(value: unknown): AdminStartGameInput | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.clientActionId) ||
    !isVerifier(value.adminVerifier)
  ) {
    return null;
  }
  return {
    clientActionId: value.clientActionId,
    adminVerifier: value.adminVerifier,
  };
}

function parseLogoutInput(
  value: unknown,
): Readonly<{ clientActionId: string; adminVerifier: string }> | null {
  if (
    !isRecord(value) ||
    !isOpaqueId(value.clientActionId) ||
    !isVerifier(value.adminVerifier)
  ) {
    return null;
  }
  return {
    clientActionId: value.clientActionId,
    adminVerifier: value.adminVerifier,
  };
}

function sessionIsActive<Kind extends SecuritySession["kind"]>(
  session: SecuritySession | null,
  kind: Kind,
  now: number,
): session is SecuritySession & { kind: Kind; status: "ACTIVE" } {
  return (
    session?.kind === kind &&
    session.status === "ACTIVE" &&
    session.expiresAt > now
  );
}

function invalidMutation(roomRevision: number): SecurityMutationResult {
  return {
    status: "REJECTED",
    code: "INVALID_REQUEST",
    roomRevision,
    retryAfterSeconds: 0,
  };
}

function commandMutation(
  result: RoomCommandResult,
  replayed: boolean,
  expiresAt: number | null = null,
  sessionDisposition: Extract<
    SecurityMutationResult,
    { status: "OK" }
  >["sessionDisposition"] = null,
): SecurityMutationResult {
  if (result.status !== "APPLIED") {
    return result.status === "TECHNICAL_UNAVAILABLE"
      ? result
      : {
          status: "REJECTED",
          code: result.code,
          roomRevision: result.roomRevision,
          retryAfterSeconds: 0,
        };
  }
  return {
    status: "OK",
    roomRevision: result.roomRevision,
    participantId: result.participantId,
    pendingAdmissionId: result.pendingAdmissionId,
    revokedParticipantId: result.revokedParticipantId,
    expiresAt,
    replayed,
    sessionDisposition,
  };
}

export class GameRoom extends DurableObject<Env> {
  private readonly repository: RoomSqlRepository;
  private readonly securityRepository: SecuritySqlRepository;
  private unavailable: TechnicalUnavailableResult | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);

    this.repository = new RoomSqlRepository(
      ctx.storage,
      () => crypto.randomUUID(),
      () => Date.now(),
    );
    this.securityRepository = new SecuritySqlRepository(ctx.storage);

    void ctx.blockConcurrencyWhile(async () => {
      const storedUnavailable = parseRoomCommandResult(
        await this.ctx.storage.get(UNAVAILABLE_RESULT_KEY),
      );
      const storedDiagnostic = parseExceptionalDiagnostic(
        await this.ctx.storage.get(UNAVAILABLE_DIAGNOSTIC_KEY),
      );
      if (
        storedUnavailable?.status === "TECHNICAL_UNAVAILABLE" &&
        storedDiagnostic?.diagnosticId === storedUnavailable.diagnosticId
      ) {
        this.unavailable = storedUnavailable;
        return;
      }

      let loadedRoomRevision = 0;
      try {
        migrateSqlSchema(this.ctx.storage);
        const loaded = this.repository.load();
        if (loaded.status === "TECHNICAL_UNAVAILABLE") {
          this.unavailable = loaded;
          return;
        }
        loadedRoomRevision = loaded.aggregate.room.roomRevision;
        this.securityRepository.transaction(() => {
          this.securityRepository.cleanupExpired(
            Date.now(),
            loaded.aggregate.room,
          );
        });
        this.securityRepository.validateAll(loaded.aggregate.room);
        await this.synchronizeAlarm(loaded.aggregate.deadlines);
        await this.recoverAttachedSockets(loaded.aggregate);
      } catch (error) {
        const code =
          error instanceof UnsupportedSqlSchemaError
            ? "SCHEMA_VERSION_UNSUPPORTED"
            : "PERSISTED_STATE_INVALID";
        const quarantined =
          error instanceof SecurityPersistenceError
            ? this.repository.quarantinePersistedState(loadedRoomRevision)
            : null;
        const diagnosticId = quarantined?.diagnosticId ?? crypto.randomUUID();
        const result: TechnicalUnavailableResult =
          quarantined ??
          ({
            status: "TECHNICAL_UNAVAILABLE",
            code,
            roomRevision: loadedRoomRevision,
            diagnosticId,
          } satisfies TechnicalUnavailableResult);
        const diagnostic: ExceptionalDiagnostic = {
          diagnosticId,
          matchId: null,
          moveId: null,
          actingPlayerId: null,
          turnNumber: null,
          outcomeCode: result.code,
          preMoveBoardHash: null,
          lastProcessedBoardHash: null,
          waveCount: 0,
          explosionCount: 0,
          timestamp: Date.now(),
        };
        await this.ctx.storage.put({
          [UNAVAILABLE_RESULT_KEY]: result,
          [UNAVAILABLE_DIAGNOSTIC_KEY]: diagnostic,
        });
        console.error(
          JSON.stringify({
            event: "room_initialization_unavailable",
            code,
            diagnosticId,
          }),
        );
        this.unavailable = result;
      }
    });

    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair("ping", "pong"),
    );
  }

  getAuthoritativeState(): RoomSnapshotResult {
    if (this.unavailable !== null) {
      return this.unavailable;
    }
    const loaded = this.repository.load();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      this.unavailable = loaded;
      return loaded;
    }
    try {
      this.securityRepository.transaction(() => {
        this.securityRepository.cleanupExpired(
          Date.now(),
          loaded.aggregate.room,
        );
      });
      this.securityRepository.validateAll(loaded.aggregate.room);
    } catch (error) {
      if (error instanceof SecurityPersistenceError) {
        return this.quarantineSecurity(loaded.aggregate.room.roomRevision);
      }
      throw error;
    }
    return { status: "AVAILABLE", aggregate: loaded.aggregate };
  }

  async executeCommand(commandValue: unknown): Promise<RoomCommandResult> {
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return loaded;
    }

    const command = parseRoomCommand(commandValue);
    if (command === null) {
      return {
        status: "REJECTED",
        code: "INVALID_COMMAND",
        roomRevision: loaded.aggregate.room.roomRevision,
      };
    }

    const replay = this.repository.getProcessedAction(
      command.clientActionId,
      loaded.aggregate.room.roomRevision,
    );
    if (replay !== null) {
      if (replay.status === "TECHNICAL_UNAVAILABLE") {
        this.unavailable = replay;
        return replay;
      }
      await this.synchronizeAlarm(loaded.aggregate.deadlines);
      return replay;
    }

    const now = Date.now();
    const transition = applyRoomCommand(
      loaded.aggregate,
      command,
      createProductionDomainServices(now),
    );
    this.repository.persist(
      transition.aggregate,
      command.clientActionId,
      transition.result,
      now,
      () => {
        this.securityRepository.revokeMissingReferences(
          transition.aggregate.room,
          now,
        );
      },
    );
    await this.synchronizeAlarm(transition.aggregate.deadlines);
    if (transition.result.status === "APPLIED") {
      await this.broadcastRoomChange(
        loaded.aggregate,
        transition.aggregate,
        transition.result,
      );
    }
    return transition.result;
  }

  getAdminLoginRateLimit(privacyKeyValue: unknown): RateLimitCheckResult {
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return loaded;
    }
    if (!isVerifier(privacyKeyValue)) {
      return { status: "OK", allowed: false, retryAfterSeconds: 1 };
    }
    const decision = this.securityRepository.inspectRateLimit(
      "ADMIN_LOGIN",
      privacyKeyValue,
      Date.now(),
    );
    return { status: "OK", ...decision };
  }

  async recordAdminLoginFailure(value: unknown): Promise<RateLimitCheckResult> {
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return loaded;
    }
    if (
      !isRecord(value) ||
      !isOpaqueId(value.clientActionId) ||
      !isVerifier(value.privacyKey)
    ) {
      return { status: "OK", allowed: false, retryAfterSeconds: 1 };
    }
    const storedAction = this.securityRepository.getSecurityActionResult(
      value.clientActionId,
    );
    if (storedAction !== null) {
      return { status: "OK", allowed: true, retryAfterSeconds: 0 };
    }
    const clientActionId = value.clientActionId;
    const privacyKey = value.privacyKey;
    const now = Date.now();
    const admittedDecision = this.securityRepository.inspectRateLimit(
      "ADMIN_LOGIN",
      privacyKey,
      now,
    );
    if (!admittedDecision.allowed) {
      return { status: "OK", ...admittedDecision };
    }
    this.securityRepository.transaction(() => {
      this.securityRepository.cleanupExpired(now, loaded.aggregate.room);
      this.securityRepository.recordRateLimitAttempt(
        "ADMIN_LOGIN",
        privacyKey,
        now,
        ADMIN_LOGIN_WINDOW_MS,
        ADMIN_LOGIN_MAX_FAILURES,
        ADMIN_LOGIN_BLOCK_MS,
      );
      this.securityRepository.recordSecurityActionResult(
        clientActionId,
        {
          status: "OK",
          roomRevision: loaded.aggregate.room.roomRevision,
          participantId: null,
          pendingAdmissionId: null,
          revokedParticipantId: null,
          expiresAt: null,
          replayed: false,
          sessionDisposition: null,
        },
        now,
      );
    });
    await this.synchronizeAlarm(loaded.aggregate.deadlines);
    return { status: "OK", ...admittedDecision };
  }

  async createAdministratorSession(
    value: unknown,
  ): Promise<SecurityMutationResult> {
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return loaded;
    }
    const input = parseAdminSessionInput(value);
    if (input === null) {
      return invalidMutation(loaded.aggregate.room.roomRevision);
    }
    const now = Date.now();
    const storedAction = this.securityRepository.getSecurityActionResult(
      input.clientActionId,
    );
    const replaySession = this.securityRepository.getSessionByVerifier(
      input.credentialVerifier,
    );
    if (storedAction !== null) {
      const participant = loaded.aggregate.room.participants.find(
        (candidate) => candidate.id === replaySession?.participantId,
      );
      if (
        sessionIsActive(replaySession, "ADMIN", now) &&
        participant?.isAdmin === true &&
        storedAction.participantId === participant.id
      ) {
        return {
          ...storedAction,
          expiresAt: replaySession.expiresAt,
          replayed: true,
        };
      }
      return {
        status: "REJECTED",
        code: "ACTION_REPLAY_UNAVAILABLE",
        roomRevision: loaded.aggregate.room.roomRevision,
        retryAfterSeconds: 0,
      };
    }
    if (replaySession !== null) {
      const participant = loaded.aggregate.room.participants.find(
        (candidate) => candidate.id === replaySession.participantId,
      );
      if (
        sessionIsActive(replaySession, "ADMIN", now) &&
        participant?.isAdmin === true
      ) {
        return {
          status: "OK",
          roomRevision: loaded.aggregate.room.roomRevision,
          participantId: participant.id,
          pendingAdmissionId: null,
          revokedParticipantId: null,
          expiresAt: replaySession.expiresAt,
          replayed: true,
          sessionDisposition: null,
        };
      }
      return {
        status: "REJECTED",
        code: "ACTION_REPLAY_UNAVAILABLE",
        roomRevision: loaded.aggregate.room.roomRevision,
        retryAfterSeconds: 0,
      };
    }
    const expiresAt = now + ADMIN_SESSION_TTL_MS;
    const existingAdmin = loaded.aggregate.room.participants.find(
      (participant) => participant.isAdmin,
    );
    const sessionId = crypto.randomUUID();
    const session = this.createSessionRecord(
      sessionId,
      "ADMIN",
      input.credentialVerifier,
      existingAdmin?.id ?? null,
      null,
      now,
      expiresAt,
    );

    if (existingAdmin !== undefined) {
      const boundSession = { ...session, participantId: existingAdmin.id };
      const result: Extract<SecurityMutationResult, { status: "OK" }> = {
        status: "OK",
        roomRevision: loaded.aggregate.room.roomRevision,
        participantId: existingAdmin.id,
        pendingAdmissionId: null,
        revokedParticipantId: null,
        expiresAt,
        replayed: false,
        sessionDisposition: null,
      };
      this.securityRepository.transaction(() => {
        this.securityRepository.insertSession(
          boundSession,
          loaded.aggregate.room,
        );
        this.securityRepository.clearRateLimit("ADMIN_LOGIN", input.privacyKey);
        this.securityRepository.recordSecurityActionResult(
          input.clientActionId,
          result,
          now,
        );
      });
      await this.synchronizeAlarm(loaded.aggregate.deadlines);
      return result;
    }

    const participantId = crypto.randomUUID();
    const command: RoomCommand = {
      type: "REGISTER_APPROVED_PARTICIPANT",
      clientActionId: input.clientActionId,
      actor: { type: "SYSTEM" },
      participant: {
        id: participantId,
        isAdmin: true,
        username: "Admin",
        usernameKey: "admin",
        approvedAt: now,
      },
    };
    const transition = applyRoomCommand(
      loaded.aggregate,
      command,
      createProductionDomainServices(now),
    );
    const boundSession = { ...session, participantId };
    const result = commandMutation(transition.result, false, expiresAt);
    this.repository.persist(
      transition.aggregate,
      command.clientActionId,
      transition.result,
      now,
      () => {
        if (transition.result.status === "APPLIED") {
          this.securityRepository.insertSession(
            boundSession,
            transition.aggregate.room,
          );
          this.securityRepository.clearRateLimit(
            "ADMIN_LOGIN",
            input.privacyKey,
          );
          if (result.status === "OK") {
            this.securityRepository.recordSecurityActionResult(
              input.clientActionId,
              result,
              now,
            );
          }
        }
      },
    );
    await this.synchronizeAlarm(transition.aggregate.deadlines);
    return result;
  }

  async logoutAdministrator(value: unknown): Promise<SecurityMutationResult> {
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return loaded;
    }
    const input = parseLogoutInput(value);
    if (input === null) {
      return invalidMutation(loaded.aggregate.room.roomRevision);
    }
    const storedAction = this.securityRepository.getSecurityActionResult(
      input.clientActionId,
    );
    if (storedAction !== null) {
      return { ...storedAction, replayed: true };
    }
    const now = Date.now();
    const session = this.securityRepository.getSessionByVerifier(
      input.adminVerifier,
    );
    if (
      session?.kind !== "ADMIN" ||
      (session.status === "ACTIVE" && session.expiresAt <= now) ||
      session.status === "DENIED"
    ) {
      return {
        status: "REJECTED",
        code: "UNAUTHENTICATED",
        roomRevision: loaded.aggregate.room.roomRevision,
        retryAfterSeconds: 0,
      };
    }
    const result: Extract<SecurityMutationResult, { status: "OK" }> = {
      status: "OK",
      roomRevision: loaded.aggregate.room.roomRevision,
      participantId: session.participantId,
      pendingAdmissionId: null,
      revokedParticipantId: null,
      expiresAt: null,
      replayed: session.status === "REVOKED",
      sessionDisposition: null,
    };
    this.securityRepository.transaction(() => {
      this.securityRepository.revokeSession(input.adminVerifier, now);
      this.securityRepository.recordSecurityActionResult(
        input.clientActionId,
        result,
        now,
      );
    });
    await this.synchronizeAlarm(loaded.aggregate.deadlines);
    await this.invalidateSessionSockets(session.sessionId, "REVOKED");
    return result;
  }

  async createInvitationSession(
    value: unknown,
  ): Promise<SecurityMutationResult> {
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return loaded;
    }
    const input = parseInvitationSessionInput(value);
    if (input === null) {
      return invalidMutation(loaded.aggregate.room.roomRevision);
    }
    const storedAction = this.securityRepository.getSecurityActionResult(
      input.clientActionId,
    );
    if (storedAction !== null) {
      return { ...storedAction, replayed: true };
    }
    const now = Date.now();
    const expiresAt = now + INVITATION_SESSION_TTL_MS;
    const result: Extract<SecurityMutationResult, { status: "OK" }> = {
      status: "OK",
      roomRevision: loaded.aggregate.room.roomRevision,
      participantId: null,
      pendingAdmissionId: null,
      revokedParticipantId: null,
      expiresAt,
      replayed: false,
      sessionDisposition: null,
    };
    this.securityRepository.transaction(() => {
      this.securityRepository.insertSession(
        this.createSessionRecord(
          crypto.randomUUID(),
          "INVITATION",
          input.credentialVerifier,
          null,
          null,
          now,
          expiresAt,
        ),
        loaded.aggregate.room,
      );
      this.securityRepository.recordSecurityActionResult(
        input.clientActionId,
        result,
        now,
      );
    });
    await this.synchronizeAlarm(loaded.aggregate.deadlines);
    return result;
  }

  getSessionSummary(value: unknown): SessionSummary {
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      const verifiers = parseCredentialVerifiers(value);
      if (verifiers !== null && verifiers.adminVerifier !== null) {
        try {
          const session = this.securityRepository.getSessionByVerifier(
            verifiers.adminVerifier,
          );
          if (sessionIsActive(session, "ADMIN", Date.now())) {
            return {
              category: "TECHNICAL_UNAVAILABLE",
              code: loaded.code,
              diagnosticId: loaded.diagnosticId,
            };
          }
        } catch {
          // A quarantined security store cannot authorize detailed disclosure.
        }
      }
      return { category: "TECHNICAL_UNAVAILABLE" };
    }
    const verifiers = parseCredentialVerifiers(value);
    if (verifiers === null) {
      return { category: "UNAUTHENTICATED" };
    }
    const now = Date.now();
    const room = loaded.aggregate.room;
    if (verifiers.adminVerifier !== null) {
      const session = this.securityRepository.getSessionByVerifier(
        verifiers.adminVerifier,
      );
      if (sessionIsActive(session, "ADMIN", now)) {
        const participant = room.participants.find(
          (candidate) => candidate.id === session.participantId,
        );
        if (participant?.isAdmin === true) {
          return {
            category: "ADMIN",
            participant: toPublicParticipant(participant),
            phase: room.phase,
            roomRevision: room.roomRevision,
            roster: room.participants.map(toPublicParticipant),
            lobby: toLobbySnapshot(room, participant.id),
            pendingAdmissions: room.pendingAdmissions.map((admission) => ({
              id: admission.id,
              proposedUsername: admission.proposedUsername,
              requestedAt: admission.requestedAt,
              expiresAt: admission.expiresAt,
            })),
          };
        }
      }
    }
    if (verifiers.guestVerifier !== null) {
      const session = this.securityRepository.getSessionByVerifier(
        verifiers.guestVerifier,
      );
      if (session?.expiresAt !== undefined && session.expiresAt > now) {
        if (sessionIsActive(session, "GUEST", now)) {
          const participant = room.participants.find(
            (candidate) => candidate.id === session.participantId,
          );
          if (participant !== undefined && !participant.isAdmin) {
            return {
              category: "GUEST",
              participant: toPublicParticipant(participant),
              phase: room.phase,
              roomRevision: room.roomRevision,
              lobby: toLobbySnapshot(room, participant.id),
            };
          }
        }
        if (sessionIsActive(session, "PENDING", now)) {
          const admission = room.pendingAdmissions.find(
            (candidate) => candidate.id === session.pendingAdmissionId,
          );
          if (admission !== undefined) {
            return {
              category: "PENDING_ADMISSION",
              requestId: admission.id,
              proposedUsername: admission.proposedUsername,
              expiresAt: admission.expiresAt,
            };
          }
        }
        if (
          session.kind === "PENDING" &&
          session.status === "DENIED" &&
          session.deniedUntil !== null &&
          session.deniedUntil > now
        ) {
          return {
            category: "DENIED_ADMISSION",
            retryAfterSeconds: Math.max(
              1,
              Math.ceil((session.deniedUntil - now) / 1_000),
            ),
          };
        }
      }
    }
    if (verifiers.invitationVerifier !== null) {
      const session = this.securityRepository.getSessionByVerifier(
        verifiers.invitationVerifier,
      );
      if (sessionIsActive(session, "INVITATION", now)) {
        return {
          category: "INVITATION_ACCESS",
          expiresAt: session.expiresAt,
          hostAvailable: room.adminConnected,
          roomFull: room.participants.length >= 8,
        };
      }
    }
    return { category: "UNAUTHENTICATED" };
  }

  async submitAdmission(value: unknown): Promise<SecurityMutationResult> {
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return loaded;
    }
    const input = parseAdmissionSubmissionInput(value);
    if (input === null) {
      return invalidMutation(loaded.aggregate.room.roomRevision);
    }
    const now = Date.now();
    if (input.guestVerifier !== null) {
      const existing = this.securityRepository.getSessionByVerifier(
        input.guestVerifier,
      );
      if (sessionIsActive(existing, "GUEST", now)) {
        return {
          status: "OK",
          roomRevision: loaded.aggregate.room.roomRevision,
          participantId: existing.participantId,
          pendingAdmissionId: null,
          revokedParticipantId: null,
          expiresAt: existing.expiresAt,
          replayed: true,
          sessionDisposition: "EXISTING_GUEST",
        };
      }
      if (sessionIsActive(existing, "PENDING", now)) {
        return {
          status: "OK",
          roomRevision: loaded.aggregate.room.roomRevision,
          participantId: null,
          pendingAdmissionId: existing.pendingAdmissionId,
          revokedParticipantId: null,
          expiresAt: existing.expiresAt,
          replayed: true,
          sessionDisposition: "EXISTING_PENDING",
        };
      }
      if (existing?.kind === "PENDING" && existing.status === "DENIED") {
        const denialLimit = this.securityRepository.inspectRateLimit(
          "DENIAL_COOLDOWN",
          existing.credentialVerifier,
          now,
        );
        if (!denialLimit.allowed) {
          return {
            status: "REJECTED",
            code: "RESUBMISSION_COOLDOWN",
            roomRevision: loaded.aggregate.room.roomRevision,
            retryAfterSeconds: denialLimit.retryAfterSeconds,
          };
        }
      }
    }
    const invitation =
      input.invitationVerifier === null
        ? null
        : this.securityRepository.getSessionByVerifier(
            input.invitationVerifier,
          );
    if (!sessionIsActive(invitation, "INVITATION", now)) {
      return {
        status: "REJECTED",
        code: "UNAUTHENTICATED",
        roomRevision: loaded.aggregate.room.roomRevision,
        retryAfterSeconds: 0,
      };
    }
    const replay = this.repository.getProcessedAction(
      input.clientActionId,
      loaded.aggregate.room.roomRevision,
    );
    const recoverableSession = this.securityRepository.getSessionByVerifier(
      input.newGuestVerifier,
    );
    if (recoverableSession !== null) {
      if (replay !== null && replay.status !== "APPLIED") {
        return {
          status: "REJECTED",
          code: "ACTION_REPLAY_UNAVAILABLE",
          roomRevision: loaded.aggregate.room.roomRevision,
          retryAfterSeconds: 0,
        };
      }
      if (sessionIsActive(recoverableSession, "PENDING", now)) {
        const pendingAdmission = loaded.aggregate.room.pendingAdmissions.find(
          (candidate) => candidate.id === recoverableSession.pendingAdmissionId,
        );
        if (pendingAdmission !== undefined) {
          return {
            status: "OK",
            roomRevision:
              replay?.roomRevision ?? loaded.aggregate.room.roomRevision,
            participantId: null,
            pendingAdmissionId: pendingAdmission.id,
            revokedParticipantId: null,
            expiresAt: recoverableSession.expiresAt,
            replayed: true,
            sessionDisposition: "RECOVERED_PENDING",
          };
        }
      }
      if (sessionIsActive(recoverableSession, "GUEST", now)) {
        const participant = loaded.aggregate.room.participants.find(
          (candidate) => candidate.id === recoverableSession.participantId,
        );
        if (participant !== undefined && !participant.isAdmin) {
          return {
            status: "OK",
            roomRevision: loaded.aggregate.room.roomRevision,
            participantId: participant.id,
            pendingAdmissionId: null,
            revokedParticipantId: null,
            expiresAt: recoverableSession.expiresAt,
            replayed: true,
            sessionDisposition: "RECOVERED_GUEST",
          };
        }
      }
      if (
        recoverableSession.kind === "PENDING" &&
        recoverableSession.status === "DENIED" &&
        recoverableSession.expiresAt > now &&
        recoverableSession.deniedUntil !== null &&
        recoverableSession.deniedUntil > now
      ) {
        return {
          status: "OK",
          roomRevision: loaded.aggregate.room.roomRevision,
          participantId: null,
          pendingAdmissionId: recoverableSession.pendingAdmissionId,
          revokedParticipantId: null,
          expiresAt: recoverableSession.expiresAt,
          replayed: true,
          sessionDisposition: "RECOVERED_DENIED",
        };
      }
      return {
        status: "REJECTED",
        code: "ACTION_REPLAY_UNAVAILABLE",
        roomRevision: loaded.aggregate.room.roomRevision,
        retryAfterSeconds: 0,
      };
    }
    if (replay !== null) {
      return replay.status === "APPLIED"
        ? {
            status: "REJECTED",
            code: "ACTION_REPLAY_UNAVAILABLE",
            roomRevision: loaded.aggregate.room.roomRevision,
            retryAfterSeconds: 0,
          }
        : commandMutation(replay, true, null, null);
    }
    const rateDecision = this.securityRepository.inspectRateLimit(
      "ADMISSION_SUBMISSION",
      input.privacyKey,
      now,
    );
    if (!rateDecision.allowed) {
      return {
        status: "REJECTED",
        code: "RATE_LIMITED",
        roomRevision: loaded.aggregate.room.roomRevision,
        retryAfterSeconds: rateDecision.retryAfterSeconds,
      };
    }
    const normalized = normalizeUsername(input.username);
    if (normalized === null) {
      return {
        status: "REJECTED",
        code: "INVALID_USERNAME",
        roomRevision: loaded.aggregate.room.roomRevision,
        retryAfterSeconds: 0,
      };
    }
    const pendingAdmissionId = crypto.randomUUID();
    const expiresAt = now + PENDING_ADMISSION_TTL_MS;
    const command: RoomCommand = {
      type: "SUBMIT_ADMISSION",
      clientActionId: input.clientActionId,
      actor: { type: "SYSTEM" },
      admission: {
        id: pendingAdmissionId,
        proposedUsername: normalized.username,
        usernameKey: normalized.usernameKey,
        requestedAt: now,
        expiresAt,
      },
    };
    const transition = applyRoomCommand(
      loaded.aggregate,
      command,
      createProductionDomainServices(now),
    );
    this.repository.persist(
      transition.aggregate,
      command.clientActionId,
      transition.result,
      now,
      () => {
        this.securityRepository.recordRateLimitAttempt(
          "ADMISSION_SUBMISSION",
          input.privacyKey,
          now,
          ADMISSION_WINDOW_MS,
          ADMISSION_MAX_SUBMISSIONS,
          ADMISSION_BLOCK_MS,
        );
        if (transition.result.status === "APPLIED") {
          this.securityRepository.insertSession(
            this.createSessionRecord(
              crypto.randomUUID(),
              "PENDING",
              input.newGuestVerifier,
              null,
              pendingAdmissionId,
              now,
              expiresAt,
            ),
            transition.aggregate.room,
          );
        }
      },
    );
    await this.synchronizeAlarm(transition.aggregate.deadlines);
    if (transition.result.status === "APPLIED") {
      await this.broadcastRoomChange(
        loaded.aggregate,
        transition.aggregate,
        transition.result,
      );
      this.closeSessionSocketsForBootstrap(invitation.sessionId);
    }
    return commandMutation(
      transition.result,
      false,
      transition.result.status === "APPLIED" ? expiresAt : null,
      transition.result.status === "APPLIED" ? "NEW_PENDING" : null,
    );
  }

  async acceptAdmission(value: unknown): Promise<SecurityMutationResult> {
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return loaded;
    }
    const input = parseAdminAdmissionInput(value);
    if (input === null) {
      return invalidMutation(loaded.aggregate.room.roomRevision);
    }
    const now = Date.now();
    const admin = this.securityRepository.getSessionByVerifier(
      input.adminVerifier,
    );
    if (!sessionIsActive(admin, "ADMIN", now) || admin.participantId === null) {
      return {
        status: "REJECTED",
        code: "UNAUTHENTICATED",
        roomRevision: loaded.aggregate.room.roomRevision,
        retryAfterSeconds: 0,
      };
    }
    const replay = this.repository.getProcessedAction(
      input.clientActionId,
      loaded.aggregate.room.roomRevision,
    );
    if (replay !== null) {
      return commandMutation(replay, true);
    }
    const pendingSession =
      this.securityRepository.getSessionByPendingAdmissionId(
        input.pendingAdmissionId,
      );
    if (!sessionIsActive(pendingSession, "PENDING", now)) {
      return {
        status: "REJECTED",
        code: "PENDING_ADMISSION_NOT_FOUND",
        roomRevision: loaded.aggregate.room.roomRevision,
        retryAfterSeconds: 0,
      };
    }
    const participantId = crypto.randomUUID();
    const command: RoomCommand = {
      type: "ACCEPT_ADMISSION",
      clientActionId: input.clientActionId,
      actor: { type: "ADMIN", participantId: admin.participantId },
      pendingAdmissionId: input.pendingAdmissionId,
      participantId,
      approvedAt: now,
    };
    const transition = applyRoomCommand(
      loaded.aggregate,
      command,
      createProductionDomainServices(now),
    );
    const expiresAt = now + GUEST_SESSION_TTL_MS;
    this.repository.persist(
      transition.aggregate,
      command.clientActionId,
      transition.result,
      now,
      () => {
        if (transition.result.status === "APPLIED") {
          this.securityRepository.promotePendingSession(
            input.pendingAdmissionId,
            participantId,
            expiresAt,
          );
        }
      },
    );
    await this.synchronizeAlarm(transition.aggregate.deadlines);
    if (transition.result.status === "APPLIED") {
      await this.broadcastRoomChange(
        loaded.aggregate,
        transition.aggregate,
        transition.result,
      );
    }
    return commandMutation(transition.result, false, expiresAt);
  }

  async denyAdmission(value: unknown): Promise<SecurityMutationResult> {
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return loaded;
    }
    const input = parseAdminAdmissionInput(value);
    if (input === null) {
      return invalidMutation(loaded.aggregate.room.roomRevision);
    }
    const now = Date.now();
    const admin = this.securityRepository.getSessionByVerifier(
      input.adminVerifier,
    );
    if (!sessionIsActive(admin, "ADMIN", now) || admin.participantId === null) {
      return {
        status: "REJECTED",
        code: "UNAUTHENTICATED",
        roomRevision: loaded.aggregate.room.roomRevision,
        retryAfterSeconds: 0,
      };
    }
    const replay = this.repository.getProcessedAction(
      input.clientActionId,
      loaded.aggregate.room.roomRevision,
    );
    if (replay !== null) {
      return commandMutation(replay, true);
    }
    const pendingSession =
      this.securityRepository.getSessionByPendingAdmissionId(
        input.pendingAdmissionId,
      );
    if (!sessionIsActive(pendingSession, "PENDING", now)) {
      return {
        status: "REJECTED",
        code: "PENDING_ADMISSION_NOT_FOUND",
        roomRevision: loaded.aggregate.room.roomRevision,
        retryAfterSeconds: 0,
      };
    }
    const command: RoomCommand = {
      type: "DENY_ADMISSION",
      clientActionId: input.clientActionId,
      actor: { type: "ADMIN", participantId: admin.participantId },
      pendingAdmissionId: input.pendingAdmissionId,
    };
    const transition = applyRoomCommand(
      loaded.aggregate,
      command,
      createProductionDomainServices(now),
    );
    const deniedUntil = now + DENIAL_RESUBMISSION_COOLDOWN_MS;
    const deniedStatusExpiresAt = now + DENIED_STATUS_TTL_MS;
    this.repository.persist(
      transition.aggregate,
      command.clientActionId,
      transition.result,
      now,
      () => {
        if (transition.result.status === "APPLIED") {
          this.securityRepository.denyPendingSession(
            input.pendingAdmissionId,
            now,
            deniedUntil,
            deniedStatusExpiresAt,
          );
          this.securityRepository.setCooldown(
            "DENIAL_COOLDOWN",
            pendingSession.credentialVerifier,
            now,
            DENIAL_RESUBMISSION_COOLDOWN_MS,
          );
        }
      },
    );
    await this.synchronizeAlarm(transition.aggregate.deadlines);
    if (transition.result.status === "APPLIED") {
      await this.broadcastRoomChange(
        loaded.aggregate,
        transition.aggregate,
        transition.result,
      );
    }
    return commandMutation(transition.result, false, deniedUntil);
  }

  async removeApprovedGuest(value: unknown): Promise<SecurityMutationResult> {
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return loaded;
    }
    const input = parseAdminRemovalInput(value);
    if (input === null) {
      return invalidMutation(loaded.aggregate.room.roomRevision);
    }
    const now = Date.now();
    const admin = this.securityRepository.getSessionByVerifier(
      input.adminVerifier,
    );
    if (!sessionIsActive(admin, "ADMIN", now) || admin.participantId === null) {
      return {
        status: "REJECTED",
        code: "UNAUTHENTICATED",
        roomRevision: loaded.aggregate.room.roomRevision,
        retryAfterSeconds: 0,
      };
    }
    const command: RoomCommand = {
      type: "REMOVE_APPROVED_GUEST",
      clientActionId: input.clientActionId,
      actor: { type: "ADMIN", participantId: admin.participantId },
      participantId: input.participantId,
    };
    const replay = this.repository.getProcessedAction(
      command.clientActionId,
      loaded.aggregate.room.roomRevision,
    );
    if (replay !== null) {
      return commandMutation(replay, true);
    }
    const transition = applyRoomCommand(
      loaded.aggregate,
      command,
      createProductionDomainServices(now),
    );
    this.repository.persist(
      transition.aggregate,
      command.clientActionId,
      transition.result,
      now,
      () => {
        if (transition.result.status === "APPLIED") {
          this.securityRepository.revokeParticipantSessions(
            input.participantId,
            now,
          );
        }
      },
    );
    await this.synchronizeAlarm(transition.aggregate.deadlines);
    if (transition.result.status === "APPLIED") {
      await this.invalidateParticipantSockets(input.participantId, "REMOVED");
      await this.broadcastRoomChange(
        loaded.aggregate,
        transition.aggregate,
        transition.result,
      );
    }
    return commandMutation(transition.result, false);
  }

  async editOwnUsername(value: unknown): Promise<SecurityMutationResult> {
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return loaded;
    }
    const input = parseUsernameEditInput(value);
    if (input === null) {
      return invalidMutation(loaded.aggregate.room.roomRevision);
    }
    const now = Date.now();
    const admin =
      input.adminVerifier === null
        ? null
        : this.securityRepository.getSessionByVerifier(input.adminVerifier);
    const guest =
      input.guestVerifier === null
        ? null
        : this.securityRepository.getSessionByVerifier(input.guestVerifier);
    const authenticated = sessionIsActive(admin, "ADMIN", now)
      ? admin
      : sessionIsActive(guest, "GUEST", now)
        ? guest
        : null;
    if (authenticated?.participantId === null || authenticated === null) {
      return {
        status: "REJECTED",
        code: "UNAUTHENTICATED",
        roomRevision: loaded.aggregate.room.roomRevision,
        retryAfterSeconds: 0,
      };
    }
    const normalized = normalizeUsername(input.username);
    if (normalized === null) {
      return {
        status: "REJECTED",
        code: "INVALID_USERNAME",
        roomRevision: loaded.aggregate.room.roomRevision,
        retryAfterSeconds: 0,
      };
    }
    const command: RoomCommand = {
      type: "EDIT_PARTICIPANT_USERNAME",
      clientActionId: input.clientActionId,
      actor:
        authenticated.kind === "ADMIN"
          ? { type: "ADMIN", participantId: authenticated.participantId }
          : {
              type: "PARTICIPANT",
              participantId: authenticated.participantId,
            },
      participantId: authenticated.participantId,
      username: normalized.username,
      usernameKey: normalized.usernameKey,
    };
    const replay = this.repository.getProcessedAction(
      command.clientActionId,
      loaded.aggregate.room.roomRevision,
    );
    if (replay !== null) {
      return commandMutation(replay, true);
    }
    const transition = applyRoomCommand(
      loaded.aggregate,
      command,
      createProductionDomainServices(now),
    );
    this.repository.persist(
      transition.aggregate,
      command.clientActionId,
      transition.result,
      now,
    );
    await this.synchronizeAlarm(transition.aggregate.deadlines);
    if (transition.result.status === "APPLIED") {
      await this.broadcastRoomChange(
        loaded.aggregate,
        transition.aggregate,
        transition.result,
      );
    }
    return commandMutation(transition.result, false);
  }

  async setOwnLobbyRole(value: unknown): Promise<SecurityMutationResult> {
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return loaded;
    }
    const input = parseLobbyRoleInput(value);
    if (input === null) {
      return invalidMutation(loaded.aggregate.room.roomRevision);
    }
    const now = Date.now();
    const authenticated = this.getActiveParticipantSession(
      input.adminVerifier,
      input.guestVerifier,
      now,
    );
    if (authenticated === null) {
      return this.unauthenticatedMutation(loaded.aggregate.room.roomRevision);
    }
    return this.applyAuthenticatedRoomCommand(
      loaded.aggregate,
      {
        type: "SET_LOBBY_ROLE",
        clientActionId: input.clientActionId,
        actor:
          authenticated.kind === "ADMIN"
            ? { type: "ADMIN", participantId: authenticated.participantId }
            : {
                type: "PARTICIPANT",
                participantId: authenticated.participantId,
              },
        participantId: authenticated.participantId,
        lobbyRole: input.lobbyRole,
      },
      now,
    );
  }

  async setOwnReady(value: unknown): Promise<SecurityMutationResult> {
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return loaded;
    }
    const input = parseReadyInput(value);
    if (input === null) {
      return invalidMutation(loaded.aggregate.room.roomRevision);
    }
    const now = Date.now();
    const authenticated = this.getActiveParticipantSession(
      input.adminVerifier,
      input.guestVerifier,
      now,
    );
    if (authenticated === null) {
      return this.unauthenticatedMutation(loaded.aggregate.room.roomRevision);
    }
    return this.applyAuthenticatedRoomCommand(
      loaded.aggregate,
      {
        type: "SET_READY",
        clientActionId: input.clientActionId,
        actor:
          authenticated.kind === "ADMIN"
            ? { type: "ADMIN", participantId: authenticated.participantId }
            : {
                type: "PARTICIPANT",
                participantId: authenticated.participantId,
              },
        participantId: authenticated.participantId,
        ready: input.ready,
      },
      now,
    );
  }

  async startGameAsAdministrator(
    value: unknown,
  ): Promise<SecurityMutationResult> {
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return loaded;
    }
    const input = parseAdminStartGameInput(value);
    if (input === null) {
      return invalidMutation(loaded.aggregate.room.roomRevision);
    }
    const now = Date.now();
    const session = this.securityRepository.getSessionByVerifier(
      input.adminVerifier,
    );
    if (
      !sessionIsActive(session, "ADMIN", now) ||
      session.participantId === null
    ) {
      return this.unauthenticatedMutation(loaded.aggregate.room.roomRevision);
    }
    return this.applyAuthenticatedRoomCommand(
      loaded.aggregate,
      {
        type: "START_GAME",
        clientActionId: input.clientActionId,
        actor: { type: "ADMIN", participantId: session.participantId },
      },
      now,
    );
  }

  override async alarm(): Promise<void> {
    if (this.unavailable !== null) {
      return;
    }
    const result = await this.executeCommand({
      type: "PROCESS_DUE_DEADLINES",
      clientActionId: crypto.randomUUID(),
      actor: { type: "SYSTEM" },
    });
    if (result.status === "TECHNICAL_UNAVAILABLE") {
      this.unavailable = result;
      return;
    }
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return;
    }
    const now = Date.now();
    this.securityRepository.transaction(() => {
      this.securityRepository.cleanupExpired(now, loaded.aggregate.room);
      this.securityRepository.revokeMissingReferences(
        loaded.aggregate.room,
        now,
      );
    });
    await this.invalidateExpiredSockets(now);
    await this.closeStaleSockets(now);
    const current = this.loadSecureAggregate();
    if (current.status === "AVAILABLE") {
      await this.synchronizeAlarm(current.aggregate.deadlines);
    }
  }

  private loadSecureAggregate():
    | Readonly<{ status: "AVAILABLE"; aggregate: RoomAggregate }>
    | TechnicalUnavailableResult {
    if (this.unavailable !== null) {
      return this.unavailable;
    }
    const loaded = this.repository.load();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      this.unavailable = loaded;
      return loaded;
    }
    try {
      this.securityRepository.transaction(() => {
        this.securityRepository.cleanupExpired(
          Date.now(),
          loaded.aggregate.room,
        );
      });
      this.securityRepository.validateAll(loaded.aggregate.room);
      return loaded;
    } catch (error) {
      if (error instanceof SecurityPersistenceError) {
        return this.quarantineSecurity(loaded.aggregate.room.roomRevision);
      }
      throw error;
    }
  }

  private getActiveParticipantSession(
    adminVerifier: string | null,
    guestVerifier: string | null,
    now: number,
  ): ActiveParticipantSession | null {
    const admin =
      adminVerifier === null
        ? null
        : this.securityRepository.getSessionByVerifier(adminVerifier);
    if (sessionIsActive(admin, "ADMIN", now) && admin.participantId !== null) {
      return { ...admin, participantId: admin.participantId };
    }
    const guest =
      guestVerifier === null
        ? null
        : this.securityRepository.getSessionByVerifier(guestVerifier);
    if (sessionIsActive(guest, "GUEST", now) && guest.participantId !== null) {
      return { ...guest, participantId: guest.participantId };
    }
    return null;
  }

  private unauthenticatedMutation(
    roomRevision: number,
  ): SecurityMutationResult {
    return {
      status: "REJECTED",
      code: "UNAUTHENTICATED",
      roomRevision,
      retryAfterSeconds: 0,
    };
  }

  private async applyAuthenticatedRoomCommand(
    aggregate: RoomAggregate,
    command: RoomCommand,
    now: number,
  ): Promise<SecurityMutationResult> {
    const replay = this.repository.getProcessedAction(
      command.clientActionId,
      aggregate.room.roomRevision,
    );
    if (replay !== null) {
      await this.synchronizeAlarm(aggregate.deadlines);
      return commandMutation(replay, true);
    }
    const transition = applyRoomCommand(
      aggregate,
      command,
      createProductionDomainServices(now),
    );
    this.repository.persist(
      transition.aggregate,
      command.clientActionId,
      transition.result,
      now,
      () => {
        this.securityRepository.revokeMissingReferences(
          transition.aggregate.room,
          now,
        );
      },
    );
    await this.synchronizeAlarm(transition.aggregate.deadlines);
    if (transition.result.status === "APPLIED") {
      await this.broadcastRoomChange(
        aggregate,
        transition.aggregate,
        transition.result,
      );
    }
    return commandMutation(transition.result, false);
  }

  private quarantineSecurity(roomRevision: number): TechnicalUnavailableResult {
    const result = this.repository.quarantinePersistedState(roomRevision);
    this.unavailable = result;
    console.error(
      JSON.stringify({
        event: "security_persistence_unavailable",
        code: result.code,
        diagnosticId: result.diagnosticId,
      }),
    );
    return result;
  }

  private createSessionRecord(
    sessionId: string,
    kind: SecuritySession["kind"],
    credentialVerifier: string,
    participantId: string | null,
    pendingAdmissionId: string | null,
    createdAt: number,
    expiresAt: number,
  ): SecuritySession {
    return {
      sessionId,
      kind,
      credentialVerifier,
      participantId,
      pendingAdmissionId,
      status: "ACTIVE",
      createdAt,
      expiresAt,
      revokedAt: null,
      deniedUntil: null,
    };
  }

  private async synchronizeAlarm(
    deadlines: readonly Deadline[],
  ): Promise<void> {
    const roomDueAt = getEarliestDeadline(deadlines)?.dueAt ?? null;
    const securityDueAt = this.securityRepository.getEarliestExpiry();
    let socketDueAt: number | null = null;
    for (const webSocket of this.ctx.getWebSockets()) {
      const attachment = parseConnectionAttachment(
        webSocket.deserializeAttachment(),
      );
      if (attachment === null || webSocket.readyState !== 1) {
        continue;
      }
      const dueAt = getConnectionStaleAt(
        attachment,
        INITIAL_HEARTBEAT_GRACE_MS,
        HEARTBEAT_STALE_THRESHOLD_MS,
      );
      socketDueAt = socketDueAt === null ? dueAt : Math.min(socketDueAt, dueAt);
    }
    const candidates = [roomDueAt, securityDueAt, socketDueAt].filter(
      (value): value is number => value !== null,
    );
    const earliestDueAt =
      candidates.length === 0 ? null : Math.min(...candidates);
    const currentAlarm = await this.ctx.storage.getAlarm();
    if (earliestDueAt === null) {
      if (currentAlarm !== null) {
        await this.ctx.storage.deleteAlarm();
      }
      return;
    }
    if (currentAlarm !== earliestDueAt) {
      await this.ctx.storage.setAlarm(earliestDueAt);
    }
  }

  private sendEvent(webSocket: WebSocket, event: ServerEvent): boolean {
    const validated = parseServerEvent(event);
    if (validated === null) {
      throw new TypeError("Server event failed runtime validation.");
    }
    try {
      webSocket.send(JSON.stringify(validated));
      return true;
    } catch {
      return false;
    }
  }

  private sendFullSnapshot(
    webSocket: WebSocket,
    aggregate: RoomAggregate,
    identity: ResolvedConnectionIdentity,
  ): boolean {
    const snapshot = buildFullSnapshot(aggregate, identity);
    return snapshot === null
      ? false
      : this.sendEvent(webSocket, {
          protocolVersion: PROTOCOL_VERSION,
          type: "FULL_SNAPSHOT",
          roomRevision: aggregate.room.roomRevision,
          matchId: aggregate.room.match?.matchId ?? null,
          payload: { snapshot },
        });
  }

  private sendToCategories(
    event: ServerEvent,
    categories: readonly ConnectionAttachment["category"][],
  ): void {
    for (const webSocket of this.ctx.getWebSockets()) {
      const attachment = parseConnectionAttachment(
        webSocket.deserializeAttachment(),
      );
      if (
        attachment !== null &&
        categories.includes(attachment.category) &&
        webSocket.readyState === 1
      ) {
        this.sendEvent(webSocket, event);
      }
    }
  }

  private sendLobbyUpdates(aggregate: RoomAggregate): void {
    for (const webSocket of this.ctx.getWebSockets()) {
      const attachment = parseConnectionAttachment(
        webSocket.deserializeAttachment(),
      );
      if (
        !attachment?.participantId ||
        !(attachment.category === "ADMIN" || attachment.category === "GUEST") ||
        webSocket.readyState !== 1
      ) {
        continue;
      }
      const participant = aggregate.room.participants.find(
        ({ id }) => id === attachment.participantId,
      );
      if (participant !== undefined) {
        this.sendEvent(webSocket, {
          protocolVersion: PROTOCOL_VERSION,
          type: "LOBBY_UPDATED",
          roomRevision: aggregate.room.roomRevision,
          matchId: aggregate.room.match?.matchId ?? null,
          payload: {
            lobby: toLobbySnapshot(aggregate.room, participant.id),
          },
        });
      }
    }
  }

  private sendAdmissionDecision(
    aggregate: RoomAggregate,
    pendingAdmissionId: string,
    decision: "APPROVED" | "DENIED" | "EXPIRED",
  ): void {
    for (const webSocket of this.ctx.getWebSockets()) {
      const attachment = parseConnectionAttachment(
        webSocket.deserializeAttachment(),
      );
      if (
        attachment?.category !== "PENDING_ADMISSION" ||
        attachment.pendingAdmissionId !== pendingAdmissionId ||
        webSocket.readyState !== 1
      ) {
        continue;
      }
      this.sendEvent(webSocket, {
        protocolVersion: PROTOCOL_VERSION,
        type: "ADMISSION_DECIDED",
        roomRevision: aggregate.room.roomRevision,
        matchId: aggregate.room.match?.matchId ?? null,
        payload: {
          pendingAdmissionId,
          decision,
          retryAfterSeconds:
            decision === "DENIED"
              ? Math.ceil(DENIAL_RESUBMISSION_COOLDOWN_MS / 1_000)
              : null,
        },
      });
      webSocket.close(
        WEB_SOCKET_CLOSE_CODES.NORMAL_CLIENT_SHUTDOWN,
        WEB_SOCKET_CLOSE_REASONS.NORMAL_CLIENT_SHUTDOWN,
      );
    }
  }

  private async sendSnapshotsToAll(aggregate: RoomAggregate): Promise<void> {
    const now = Date.now();
    for (const webSocket of this.ctx.getWebSockets()) {
      if (webSocket.readyState !== 1) {
        continue;
      }
      const attachment = parseConnectionAttachment(
        webSocket.deserializeAttachment(),
      );
      if (attachment === null) {
        webSocket.close(
          WEB_SOCKET_CLOSE_CODES.PROTOCOL_VIOLATION,
          WEB_SOCKET_CLOSE_REASONS.PROTOCOL_VIOLATION,
        );
        continue;
      }
      const identity = resolveConnectionIdentity(
        aggregate,
        this.securityRepository.getSessionById(attachment.sessionId),
        now,
      );
      if (identity === null) {
        await this.invalidateSocket(webSocket, "REVOKED");
        continue;
      }
      if (
        identity.category === attachment.category &&
        identity.participantId === attachment.participantId &&
        identity.pendingAdmissionId === attachment.pendingAdmissionId
      ) {
        this.sendFullSnapshot(webSocket, aggregate, identity);
      }
    }
  }

  private async broadcastRoomChange(
    previous: RoomAggregate,
    next: RoomAggregate,
    result: AppliedCommandResult,
  ): Promise<void> {
    if (this.ctx.getWebSockets().length === 0) {
      return;
    }
    const roomRevision = next.room.roomRevision;
    const matchId = next.room.match?.matchId ?? result.matchId;
    const connectionChange = next.room.participants.find((participant) => {
      const before = previous.room.participants.find(
        ({ id }) => id === participant.id,
      );
      return before !== undefined && before.connected !== participant.connected;
    });
    if (connectionChange !== undefined) {
      this.sendToCategories(
        {
          protocolVersion: PROTOCOL_VERSION,
          type: "PARTICIPANT_CONNECTION_CHANGED",
          roomRevision,
          matchId,
          payload: {
            participantId: connectionChange.id,
            connected: connectionChange.connected,
          },
        },
        ["ADMIN", "GUEST"],
      );
      if (connectionChange.isAdmin) {
        this.sendToCategories(
          {
            protocolVersion: PROTOCOL_VERSION,
            type: "HOST_PRESENCE_CHANGED",
            roomRevision,
            matchId,
            payload: { connected: connectionChange.connected },
          },
          ["ADMIN", "GUEST", "PENDING_ADMISSION", "INVITATION_ACCESS"],
        );
      }
    }

    if (
      previous.room.adminHoldExpiresAt === null &&
      next.room.adminHoldExpiresAt !== null
    ) {
      this.sendToCategories(
        {
          protocolVersion: PROTOCOL_VERSION,
          type: "ADMIN_HOLD_STARTED",
          roomRevision,
          matchId,
          payload: { expiresAt: next.room.adminHoldExpiresAt },
        },
        ["ADMIN", "GUEST"],
      );
    } else if (
      previous.room.adminHoldExpiresAt !== null &&
      next.room.adminHoldExpiresAt === null &&
      next.room.phase === "RUNNING"
    ) {
      this.sendToCategories(
        {
          protocolVersion: PROTOCOL_VERSION,
          type: "ADMIN_HOLD_ENDED",
          roomRevision,
          matchId,
          payload: {},
        },
        ["ADMIN", "GUEST"],
      );
    }

    if (result.commandType === "SUBMIT_ADMISSION") {
      const request = next.room.pendingAdmissions.find(
        ({ id }) => id === result.pendingAdmissionId,
      );
      if (request !== undefined) {
        this.sendToCategories(
          {
            protocolVersion: PROTOCOL_VERSION,
            type: "ADMISSION_REQUESTED",
            roomRevision,
            matchId,
            payload: {
              request: {
                id: request.id,
                proposedUsername: request.proposedUsername,
                requestedAt: request.requestedAt,
                expiresAt: request.expiresAt,
              },
            },
          },
          ["ADMIN"],
        );
      }
    }
    if (
      (result.commandType === "ACCEPT_ADMISSION" ||
        result.commandType === "DENY_ADMISSION") &&
      result.pendingAdmissionId !== null
    ) {
      this.sendAdmissionDecision(
        next,
        result.pendingAdmissionId,
        result.commandType === "ACCEPT_ADMISSION" ? "APPROVED" : "DENIED",
      );
    }
    if (result.commandType === "PROCESS_DUE_DEADLINES") {
      for (const admission of previous.room.pendingAdmissions) {
        if (
          !next.room.pendingAdmissions.some(({ id }) => id === admission.id)
        ) {
          this.sendAdmissionDecision(next, admission.id, "EXPIRED");
        }
      }
    }

    const publicMatch = toPublicMatch(next.room.match);
    if (result.commandType === "START_GAME" && publicMatch !== null) {
      this.sendToCategories(
        {
          protocolVersion: PROTOCOL_VERSION,
          type: "GAME_STARTED",
          roomRevision,
          matchId: publicMatch.matchId,
          payload: { match: publicMatch },
        },
        ["ADMIN", "GUEST"],
      );
    }
    if (
      result.commandType === "PLACE_ORB" &&
      publicMatch !== null &&
      next.room.match?.pendingResolution !== null &&
      next.room.match?.pendingResolution !== undefined
    ) {
      const pending = next.room.match.pendingResolution;
      this.sendToCategories(
        {
          protocolVersion: PROTOCOL_VERSION,
          type: "MOVE_RESOLUTION",
          roomRevision,
          matchId: publicMatch.matchId,
          payload: {
            moveId: pending.moveId,
            actingParticipantId: pending.actingPlayerId,
            turnNumber: pending.turnNumber,
            waves: pending.waves,
            match: publicMatch,
          },
        },
        ["ADMIN", "GUEST"],
      );
    }
    if (
      previous.room.phase === "RUNNING" &&
      next.room.phase === "RUNNING" &&
      previous.room.match?.substate === "RESOLVING_CASCADE" &&
      next.room.match?.substate === "AWAITING_INPUT"
    ) {
      const current =
        next.room.match.players[next.room.match.currentTurnOrderIndex];
      if (current !== undefined) {
        this.sendToCategories(
          {
            protocolVersion: PROTOCOL_VERSION,
            type: "TURN_READY",
            roomRevision,
            matchId: next.room.match.matchId,
            payload: {
              currentParticipantId: current.participantId,
              turnNumber: next.room.match.turnNumber,
            },
          },
          ["ADMIN", "GUEST"],
        );
      }
    }
    if (
      previous.room.phase === "RUNNING" &&
      next.room.phase === "FINISHED" &&
      publicMatch?.outcome !== null &&
      publicMatch?.outcome !== undefined
    ) {
      this.sendToCategories(
        {
          protocolVersion: PROTOCOL_VERSION,
          type: "MATCH_FINISHED",
          roomRevision,
          matchId: publicMatch.matchId,
          payload: { outcome: publicMatch.outcome },
        },
        ["ADMIN", "GUEST"],
      );
    }
    if (previous.room.match !== null && next.room.match === null) {
      this.sendToCategories(
        {
          protocolVersion: PROTOCOL_VERSION,
          type: "ROOM_RESET",
          roomRevision,
          matchId: null,
          payload: { previousMatchId: previous.room.match.matchId },
        },
        ["ADMIN", "GUEST"],
      );
    }

    this.sendLobbyUpdates(next);
    await this.sendSnapshotsToAll(next);
  }

  override async fetch(request: Request): Promise<Response> {
    const upgradeHeader = request.headers.get("Upgrade");

    if (
      request.method !== "GET" ||
      upgradeHeader?.toLowerCase() !== "websocket"
    ) {
      return Response.json(
        { error: "WebSocket upgrade required" },
        { status: 426, headers: { "Cache-Control": "no-store" } },
      );
    }

    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return Response.json(
        { error: "Service temporarily unavailable" },
        { status: 503, headers: { "Cache-Control": "no-store" } },
      );
    }
    const now = Date.now();
    const authenticated = this.authenticateUpgrade(
      request,
      loaded.aggregate,
      now,
    );
    if (authenticated === null) {
      return Response.json(
        { error: "Authentication required" },
        { status: 401, headers: { "Cache-Control": "no-store" } },
      );
    }

    const webSocketPair = new WebSocketPair();
    const client = webSocketPair[0];
    const server = webSocketPair[1];

    const initialAttachment: ConnectionAttachment = {
      attachmentVersion: CONNECTION_ATTACHMENT_VERSION,
      protocolVersion: PROTOCOL_VERSION,
      connectionId: crypto.randomUUID(),
      sessionId: authenticated.identity.sessionId,
      category: authenticated.identity.category,
      participantId: authenticated.identity.participantId,
      pendingAdmissionId: authenticated.identity.pendingAdmissionId,
      acceptedAt: now,
      lastHeartbeatAt: null,
      controlling: false,
      connectionEpoch: crypto.randomUUID(),
      protocolViolationCount: 0,
      messageWindowStartedAt: now,
      messageCount: 0,
    };
    const participantId = authenticated.identity.participantId;
    const duplicate =
      participantId !== null &&
      this.supersedeStaleControllers(participantId, now);
    const attachment: ConnectionAttachment = {
      ...initialAttachment,
      controlling: participantId !== null && !duplicate,
    };
    this.ctx.acceptWebSocket(server, connectionTags(attachment));
    server.serializeAttachment(attachment);

    if (duplicate) {
      this.sendEvent(server, {
        protocolVersion: PROTOCOL_VERSION,
        type: "DUPLICATE_SESSION",
        roomRevision: loaded.aggregate.room.roomRevision,
        matchId: loaded.aggregate.room.match?.matchId ?? null,
        payload: { message: DUPLICATE_SESSION_MESSAGE },
      });
      server.close(
        WEB_SOCKET_CLOSE_CODES.DUPLICATE_ACTIVE_CONTROLLER,
        WEB_SOCKET_CLOSE_REASONS.DUPLICATE_ACTIVE_CONTROLLER,
      );
      return new Response(null, { status: 101, webSocket: client });
    }

    let synchronizedAggregate = loaded.aggregate;
    const presenceTransition =
      participantId === null
        ? null
        : this.persistPresenceOnAcceptance(loaded.aggregate, participantId);
    if (presenceTransition !== null) {
      synchronizedAggregate = presenceTransition.next;
    }
    this.sendFullSnapshot(
      server,
      synchronizedAggregate,
      authenticated.identity,
    );
    await this.synchronizeAlarm(synchronizedAggregate.deadlines);
    if (presenceTransition !== null) {
      await this.broadcastRoomChange(
        presenceTransition.previous,
        presenceTransition.next,
        presenceTransition.result,
      );
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(
    webSocket: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    const initialAttachment = parseConnectionAttachment(
      webSocket.deserializeAttachment(),
    );
    if (initialAttachment === null) {
      webSocket.close(
        WEB_SOCKET_CLOSE_CODES.PROTOCOL_VIOLATION,
        WEB_SOCKET_CLOSE_REASONS.PROTOCOL_VIOLATION,
      );
      return;
    }
    const now = Date.now();
    const windowExpired =
      now - initialAttachment.messageWindowStartedAt >= MESSAGE_RATE_WINDOW_MS;
    const attachment: ConnectionAttachment = {
      ...initialAttachment,
      messageWindowStartedAt: windowExpired
        ? now
        : initialAttachment.messageWindowStartedAt,
      messageCount: (windowExpired ? 0 : initialAttachment.messageCount) + 1,
    };
    webSocket.serializeAttachment(attachment);
    if (attachment.messageCount > MAX_MESSAGES_PER_WINDOW) {
      await this.fatalProtocolClose(webSocket, attachment, "TOO_MANY_MESSAGES");
      return;
    }
    if (message instanceof ArrayBuffer) {
      await this.recordProtocolViolation(
        webSocket,
        attachment,
        "BINARY_NOT_SUPPORTED",
      );
      return;
    }
    if (
      new TextEncoder().encode(message).byteLength > MAX_INBOUND_MESSAGE_BYTES
    ) {
      await this.fatalProtocolClose(webSocket, attachment, "MESSAGE_TOO_LARGE");
      return;
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(message) as unknown;
    } catch {
      await this.recordProtocolViolation(
        webSocket,
        attachment,
        "MALFORMED_MESSAGE",
      );
      return;
    }
    const parsed = parseClientAction(parsedJson);
    if (parsed.status === "PROTOCOL_MISMATCH") {
      const aggregate = this.repository.load();
      this.sendEvent(webSocket, {
        protocolVersion: PROTOCOL_VERSION,
        type: "PROTOCOL_MISMATCH",
        roomRevision:
          aggregate.status === "AVAILABLE"
            ? aggregate.aggregate.room.roomRevision
            : aggregate.roomRevision,
        matchId:
          aggregate.status === "AVAILABLE"
            ? (aggregate.aggregate.room.match?.matchId ?? null)
            : null,
        payload: { supportedProtocolVersion: PROTOCOL_VERSION },
      });
      await this.handleSocketEnd(webSocket);
      webSocket.close(
        WEB_SOCKET_CLOSE_CODES.PROTOCOL_MISMATCH,
        WEB_SOCKET_CLOSE_REASONS.PROTOCOL_MISMATCH,
      );
      return;
    }
    if (parsed.status === "INVALID") {
      await this.recordProtocolViolation(
        webSocket,
        attachment,
        "MALFORMED_MESSAGE",
      );
      return;
    }

    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      webSocket.close(
        WEB_SOCKET_CLOSE_CODES.TECHNICAL_UNAVAILABLE,
        WEB_SOCKET_CLOSE_REASONS.TECHNICAL_UNAVAILABLE,
      );
      return;
    }
    const session = this.securityRepository.getSessionById(
      attachment.sessionId,
    );
    const identity = resolveConnectionIdentity(loaded.aggregate, session, now);
    if (
      !session ||
      identity?.category !== attachment.category ||
      identity.participantId !== attachment.participantId ||
      identity.pendingAdmissionId !== attachment.pendingAdmissionId
    ) {
      await this.invalidateSocket(webSocket, "EXPIRED");
      return;
    }
    if (parsed.action.type === "CLIENT_HEARTBEAT") {
      webSocket.serializeAttachment({
        ...attachment,
        lastHeartbeatAt: now,
      } satisfies ConnectionAttachment);
      await this.synchronizeAlarm(loaded.aggregate.deadlines);
      return;
    }
    if (parsed.action.type === "REQUEST_FULL_SNAPSHOT") {
      this.sendFullSnapshot(webSocket, loaded.aggregate, identity);
      return;
    }
    if (identity.participantId !== null && !attachment.controlling) {
      this.sendEvent(webSocket, {
        protocolVersion: PROTOCOL_VERSION,
        type: "DUPLICATE_SESSION",
        roomRevision: loaded.aggregate.room.roomRevision,
        matchId: loaded.aggregate.room.match?.matchId ?? null,
        payload: { message: DUPLICATE_SESSION_MESSAGE },
      });
      webSocket.close(
        WEB_SOCKET_CLOSE_CODES.DUPLICATE_ACTIVE_CONTROLLER,
        WEB_SOCKET_CLOSE_REASONS.DUPLICATE_ACTIVE_CONTROLLER,
      );
      return;
    }
    const result = await this.executeSocketAction(
      parsed.action,
      identity,
      session,
    );
    if (result.status === "REJECTED" && result.code === "ILLEGAL_MOVE") {
      return;
    }
    const current = this.repository.load();
    const currentMatchId =
      current.status === "AVAILABLE"
        ? (current.aggregate.room.match?.matchId ?? null)
        : null;
    if (result.status === "OK") {
      this.sendEvent(webSocket, {
        protocolVersion: PROTOCOL_VERSION,
        type: "ACTION_ACCEPTED",
        roomRevision: result.roomRevision,
        matchId: currentMatchId,
        payload: {
          clientActionId: parsed.action.payload.clientActionId,
          actionType: parsed.action.type,
          replayed: result.replayed,
        },
      });
      return;
    }
    this.sendEvent(webSocket, {
      protocolVersion: PROTOCOL_VERSION,
      type: "ACTION_REJECTED",
      roomRevision: result.roomRevision,
      matchId: currentMatchId,
      payload: {
        clientActionId: parsed.action.payload.clientActionId,
        actionType: parsed.action.type,
        code:
          result.status === "TECHNICAL_UNAVAILABLE"
            ? "TECHNICAL_UNAVAILABLE"
            : result.code,
      },
    });
  }

  override async webSocketClose(
    webSocket: WebSocket,
    _code: number,
    _reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    await this.handleSocketEnd(webSocket);
  }

  override async webSocketError(
    webSocket: WebSocket,
    error: unknown,
  ): Promise<void> {
    await this.handleSocketEnd(webSocket);
    console.error(
      JSON.stringify({
        event: "websocket_error",
        errorType: error instanceof Error ? error.name : typeof error,
      }),
    );
  }

  private authenticateUpgrade(
    request: Request,
    aggregate: RoomAggregate,
    now: number,
  ): Readonly<{
    session: SecuritySession;
    identity: ResolvedConnectionIdentity;
  }> | null {
    const verifiers = [
      request.headers.get(INTERNAL_ADMIN_VERIFIER_HEADER),
      request.headers.get(INTERNAL_GUEST_VERIFIER_HEADER),
      request.headers.get(INTERNAL_INVITATION_VERIFIER_HEADER),
    ];
    for (const verifier of verifiers) {
      if (verifier === null) {
        continue;
      }
      if (!isVerifier(verifier)) {
        return null;
      }
      const session = this.securityRepository.getSessionByVerifier(verifier);
      const identity = resolveConnectionIdentity(aggregate, session, now);
      if (session !== null && identity !== null) {
        return { session, identity };
      }
      return null;
    }
    return null;
  }

  private supersedeStaleControllers(
    participantId: string,
    now: number,
  ): boolean {
    let healthyControllerExists = false;
    for (const webSocket of this.ctx.getWebSockets(
      `participant:${participantId}`,
    )) {
      const attachment = parseConnectionAttachment(
        webSocket.deserializeAttachment(),
      );
      if (!attachment?.controlling) {
        continue;
      }
      if (
        webSocket.readyState === 1 &&
        getConnectionStaleAt(
          attachment,
          INITIAL_HEARTBEAT_GRACE_MS,
          HEARTBEAT_STALE_THRESHOLD_MS,
        ) > now
      ) {
        healthyControllerExists = true;
      } else {
        webSocket.serializeAttachment({ ...attachment, controlling: false });
        webSocket.close(
          WEB_SOCKET_CLOSE_CODES.STALE_CONNECTION,
          WEB_SOCKET_CLOSE_REASONS.STALE_CONNECTION,
        );
      }
    }
    return healthyControllerExists;
  }

  private persistPresenceOnAcceptance(
    aggregate: RoomAggregate,
    participantId: string,
  ): Readonly<{
    previous: RoomAggregate;
    next: RoomAggregate;
    result: AppliedCommandResult;
  }> | null {
    const participant = aggregate.room.participants.find(
      ({ id }) => id === participantId,
    );
    if (participant?.connected !== false) {
      return null;
    }
    const now = Date.now();
    const command: RoomCommand = {
      type: "SET_PARTICIPANT_CONNECTION",
      clientActionId: `connection:${crypto.randomUUID()}`,
      actor: { type: "SYSTEM" },
      participantId,
      connected: true,
    };
    const transition = applyRoomCommand(
      aggregate,
      command,
      createProductionDomainServices(now),
    );
    if (transition.result.status !== "APPLIED") {
      return null;
    }
    this.repository.persist(
      transition.aggregate,
      command.clientActionId,
      transition.result,
      now,
    );
    return {
      previous: aggregate,
      next: transition.aggregate,
      result: transition.result,
    };
  }

  private async recoverAttachedSockets(
    aggregate: RoomAggregate,
  ): Promise<void> {
    const now = Date.now();
    const malformedControllerParticipants = new Set<string>();
    for (const webSocket of this.ctx.getWebSockets()) {
      const attachment = parseConnectionAttachment(
        webSocket.deserializeAttachment(),
      );
      if (attachment === null) {
        for (const participant of aggregate.room.participants) {
          if (
            this.ctx
              .getWebSockets(`participant:${participant.id}`)
              .includes(webSocket)
          ) {
            malformedControllerParticipants.add(participant.id);
          }
        }
        webSocket.close(
          WEB_SOCKET_CLOSE_CODES.PROTOCOL_VIOLATION,
          WEB_SOCKET_CLOSE_REASONS.PROTOCOL_VIOLATION,
        );
        continue;
      }
      const identity = resolveConnectionIdentity(
        aggregate,
        this.securityRepository.getSessionById(attachment.sessionId),
        now,
      );
      if (identity === null) {
        await this.invalidateSocket(webSocket, "EXPIRED");
        continue;
      }
      if (
        identity.category !== attachment.category ||
        identity.participantId !== attachment.participantId ||
        identity.pendingAdmissionId !== attachment.pendingAdmissionId
      ) {
        await this.handleSocketEnd(webSocket);
        webSocket.close(
          WEB_SOCKET_CLOSE_CODES.NORMAL_CLIENT_SHUTDOWN,
          WEB_SOCKET_CLOSE_REASONS.NORMAL_CLIENT_SHUTDOWN,
        );
      }
    }

    let current = this.repository.load();
    if (current.status !== "AVAILABLE") {
      return;
    }
    for (const participantId of malformedControllerParticipants) {
      const participant = current.aggregate.room.participants.find(
        ({ id }) => id === participantId,
      );
      if (participant?.connected && !this.hasHealthyController(participantId)) {
        await this.executeCommand({
          type: "SET_PARTICIPANT_CONNECTION",
          clientActionId: `reconstruct-disconnect:${crypto.randomUUID()}`,
          actor: { type: "SYSTEM" },
          participantId,
          connected: false,
        });
      }
    }

    current = this.repository.load();
    if (current.status !== "AVAILABLE") {
      return;
    }
    for (const webSocket of this.ctx.getWebSockets()) {
      if (webSocket.readyState !== 1) {
        continue;
      }
      const attachment = parseConnectionAttachment(
        webSocket.deserializeAttachment(),
      );
      if (attachment === null) {
        continue;
      }
      const identity = resolveConnectionIdentity(
        current.aggregate,
        this.securityRepository.getSessionById(attachment.sessionId),
        now,
      );
      if (
        identity !== null &&
        identity.category === attachment.category &&
        identity.participantId === attachment.participantId &&
        identity.pendingAdmissionId === attachment.pendingAdmissionId
      ) {
        this.sendFullSnapshot(webSocket, current.aggregate, identity);
      }
    }
  }

  private async executeSocketAction(
    action: Exclude<
      ClientAction,
      { type: "CLIENT_HEARTBEAT" | "REQUEST_FULL_SNAPSHOT" }
    >,
    identity: ResolvedConnectionIdentity,
    session: SecuritySession,
  ): Promise<SecurityMutationResult> {
    const adminVerifier =
      identity.category === "ADMIN" ? session.credentialVerifier : null;
    const guestVerifier =
      identity.category === "GUEST" ? session.credentialVerifier : null;
    if (action.type === "SET_USERNAME") {
      return this.editOwnUsername({
        clientActionId: action.payload.clientActionId,
        adminVerifier,
        guestVerifier,
        username: action.payload.username,
      });
    }
    if (action.type === "SET_ROLE") {
      return this.setOwnLobbyRole({
        clientActionId: action.payload.clientActionId,
        adminVerifier,
        guestVerifier,
        lobbyRole: action.payload.lobbyRole,
      });
    }
    if (action.type === "SET_READY") {
      return this.setOwnReady({
        clientActionId: action.payload.clientActionId,
        adminVerifier,
        guestVerifier,
        ready: action.payload.ready,
      });
    }
    if (identity.category !== "ADMIN" && action.type.startsWith("ADMIN_")) {
      return this.socketRejection("ADMIN_REQUIRED");
    }
    if (action.type === "ADMIN_ACCEPT_REQUEST") {
      return this.acceptAdmission({
        clientActionId: action.payload.clientActionId,
        adminVerifier: session.credentialVerifier,
        pendingAdmissionId: action.payload.pendingAdmissionId,
      });
    }
    if (action.type === "ADMIN_DENY_REQUEST") {
      return this.denyAdmission({
        clientActionId: action.payload.clientActionId,
        adminVerifier: session.credentialVerifier,
        pendingAdmissionId: action.payload.pendingAdmissionId,
      });
    }
    if (action.type === "ADMIN_REMOVE_PARTICIPANT") {
      return this.removeApprovedGuest({
        clientActionId: action.payload.clientActionId,
        adminVerifier: session.credentialVerifier,
        participantId: action.payload.participantId,
      });
    }
    if (action.type === "ADMIN_START_GAME") {
      return this.startGameAsAdministrator({
        clientActionId: action.payload.clientActionId,
        adminVerifier: session.credentialVerifier,
      });
    }
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return loaded;
    }
    if (identity.participantId === null) {
      return this.socketRejection(
        "UNAUTHORIZED",
        loaded.aggregate.room.roomRevision,
      );
    }
    const actor =
      identity.category === "ADMIN"
        ? { type: "ADMIN" as const, participantId: identity.participantId }
        : {
            type: "PARTICIPANT" as const,
            participantId: identity.participantId,
          };
    const now = Date.now();
    if (action.type === "PLACE_ORB") {
      return this.applyAuthenticatedRoomCommand(
        loaded.aggregate,
        {
          type: "PLACE_ORB",
          clientActionId: action.payload.clientActionId,
          actor,
          matchId: action.payload.matchId,
          turnNumber: action.payload.turnNumber,
          row: action.payload.row,
          column: action.payload.column,
        },
        now,
      );
    }
    if (action.type === "ADMIN_END_GAME") {
      return this.applyAuthenticatedRoomCommand(
        loaded.aggregate,
        {
          type: "END_GAME",
          clientActionId: action.payload.clientActionId,
          actor,
          matchId: action.payload.matchId,
          turnNumber: action.payload.turnNumber,
        },
        now,
      );
    }
    return this.applyAuthenticatedRoomCommand(
      loaded.aggregate,
      {
        type: "RETURN_TO_LOBBY",
        clientActionId: action.payload.clientActionId,
        actor,
        matchId: action.payload.matchId,
        turnNumber: action.payload.turnNumber,
      },
      now,
    );
  }

  private socketRejection(
    code: string,
    roomRevision?: number,
  ): SecurityMutationResult {
    const loaded = this.repository.load();
    return {
      status: "REJECTED",
      code,
      roomRevision:
        roomRevision ??
        (loaded.status === "AVAILABLE"
          ? loaded.aggregate.room.roomRevision
          : loaded.roomRevision),
      retryAfterSeconds: 0,
    };
  }

  private async recordProtocolViolation(
    webSocket: WebSocket,
    attachment: ConnectionAttachment,
    code: "BINARY_NOT_SUPPORTED" | "MALFORMED_MESSAGE",
  ): Promise<void> {
    const next: ConnectionAttachment = {
      ...attachment,
      protocolViolationCount: attachment.protocolViolationCount + 1,
    };
    webSocket.serializeAttachment(next);
    if (next.protocolViolationCount >= MAX_PROTOCOL_VIOLATIONS) {
      await this.fatalProtocolClose(webSocket, next, "TOO_MANY_VIOLATIONS");
      return;
    }
    const loaded = this.repository.load();
    this.sendEvent(webSocket, {
      protocolVersion: PROTOCOL_VERSION,
      type: "ACTION_REJECTED",
      roomRevision:
        loaded.status === "AVAILABLE"
          ? loaded.aggregate.room.roomRevision
          : loaded.roomRevision,
      matchId:
        loaded.status === "AVAILABLE"
          ? (loaded.aggregate.room.match?.matchId ?? null)
          : null,
      payload: { clientActionId: null, actionType: null, code },
    });
  }

  private async fatalProtocolClose(
    webSocket: WebSocket,
    attachment: ConnectionAttachment,
    code: "MESSAGE_TOO_LARGE" | "TOO_MANY_MESSAGES" | "TOO_MANY_VIOLATIONS",
  ): Promise<void> {
    const loaded = this.repository.load();
    this.sendEvent(webSocket, {
      protocolVersion: PROTOCOL_VERSION,
      type: "FATAL_PROTOCOL_ERROR",
      roomRevision:
        loaded.status === "AVAILABLE"
          ? loaded.aggregate.room.roomRevision
          : loaded.roomRevision,
      matchId:
        loaded.status === "AVAILABLE"
          ? (loaded.aggregate.room.match?.matchId ?? null)
          : null,
      payload: { code },
    });
    webSocket.serializeAttachment({ ...attachment, controlling: false });
    await this.handleControllerGone(attachment.participantId);
    webSocket.close(
      WEB_SOCKET_CLOSE_CODES.PROTOCOL_VIOLATION,
      WEB_SOCKET_CLOSE_REASONS.PROTOCOL_VIOLATION,
    );
  }

  private async handleSocketEnd(webSocket: WebSocket): Promise<void> {
    const attachment = parseConnectionAttachment(
      webSocket.deserializeAttachment(),
    );
    if (!attachment?.controlling) {
      return;
    }
    webSocket.serializeAttachment({ ...attachment, controlling: false });
    await this.handleControllerGone(attachment.participantId);
  }

  private async handleControllerGone(
    participantId: string | null,
  ): Promise<void> {
    if (participantId === null || this.hasHealthyController(participantId)) {
      return;
    }
    const result = await this.executeCommand({
      type: "SET_PARTICIPANT_CONNECTION",
      clientActionId: `disconnect:${crypto.randomUUID()}`,
      actor: { type: "SYSTEM" },
      participantId,
      connected: false,
    });
    if (result.status === "TECHNICAL_UNAVAILABLE") {
      this.unavailable = result;
    }
  }

  private hasHealthyController(participantId: string): boolean {
    const now = Date.now();
    return this.ctx
      .getWebSockets(`participant:${participantId}`)
      .some((webSocket) => {
        const attachment = parseConnectionAttachment(
          webSocket.deserializeAttachment(),
        );
        return (
          webSocket.readyState === 1 &&
          attachment?.controlling === true &&
          attachment.participantId === participantId &&
          getConnectionStaleAt(
            attachment,
            INITIAL_HEARTBEAT_GRACE_MS,
            HEARTBEAT_STALE_THRESHOLD_MS,
          ) > now
        );
      });
  }

  private async invalidateSocket(
    webSocket: WebSocket,
    reason: "EXPIRED" | "REVOKED" | "REMOVED",
  ): Promise<void> {
    const loaded = this.repository.load();
    this.sendEvent(webSocket, {
      protocolVersion: PROTOCOL_VERSION,
      type: "SESSION_INVALIDATED",
      roomRevision:
        loaded.status === "AVAILABLE"
          ? loaded.aggregate.room.roomRevision
          : loaded.roomRevision,
      matchId:
        loaded.status === "AVAILABLE"
          ? (loaded.aggregate.room.match?.matchId ?? null)
          : null,
      payload: { reason },
    });
    await this.handleSocketEnd(webSocket);
    webSocket.close(
      reason === "EXPIRED"
        ? WEB_SOCKET_CLOSE_CODES.UNAUTHENTICATED_SESSION
        : WEB_SOCKET_CLOSE_CODES.REVOKED_PARTICIPANT,
      reason === "EXPIRED"
        ? WEB_SOCKET_CLOSE_REASONS.UNAUTHENTICATED_SESSION
        : WEB_SOCKET_CLOSE_REASONS.REVOKED_PARTICIPANT,
    );
  }

  private async invalidateSessionSockets(
    sessionId: string,
    reason: "REVOKED" | "REMOVED",
  ): Promise<void> {
    for (const webSocket of this.ctx.getWebSockets(`session:${sessionId}`)) {
      await this.invalidateSocket(webSocket, reason);
    }
  }

  private closeSessionSocketsForBootstrap(sessionId: string): void {
    for (const webSocket of this.ctx.getWebSockets(`session:${sessionId}`)) {
      webSocket.close(
        WEB_SOCKET_CLOSE_CODES.NORMAL_CLIENT_SHUTDOWN,
        WEB_SOCKET_CLOSE_REASONS.NORMAL_CLIENT_SHUTDOWN,
      );
    }
  }

  private async invalidateParticipantSockets(
    participantId: string,
    reason: "REMOVED",
  ): Promise<void> {
    for (const webSocket of this.ctx.getWebSockets(
      `participant:${participantId}`,
    )) {
      await this.invalidateSocket(webSocket, reason);
    }
  }

  private async invalidateExpiredSockets(now: number): Promise<void> {
    const loaded = this.repository.load();
    if (loaded.status !== "AVAILABLE") {
      return;
    }
    for (const webSocket of this.ctx.getWebSockets()) {
      const attachment = parseConnectionAttachment(
        webSocket.deserializeAttachment(),
      );
      if (attachment === null) {
        continue;
      }
      const session = this.securityRepository.getSessionById(
        attachment.sessionId,
      );
      if (resolveConnectionIdentity(loaded.aggregate, session, now) === null) {
        await this.invalidateSocket(
          webSocket,
          session?.status === "REVOKED" ? "REVOKED" : "EXPIRED",
        );
      }
    }
  }

  private async closeStaleSockets(now: number): Promise<void> {
    for (const webSocket of this.ctx.getWebSockets()) {
      const attachment = parseConnectionAttachment(
        webSocket.deserializeAttachment(),
      );
      if (
        attachment === null ||
        getConnectionStaleAt(
          attachment,
          INITIAL_HEARTBEAT_GRACE_MS,
          HEARTBEAT_STALE_THRESHOLD_MS,
        ) > now
      ) {
        continue;
      }
      await this.handleSocketEnd(webSocket);
      webSocket.close(
        WEB_SOCKET_CLOSE_CODES.STALE_CONNECTION,
        WEB_SOCKET_CLOSE_REASONS.STALE_CONNECTION,
      );
    }
  }
}
