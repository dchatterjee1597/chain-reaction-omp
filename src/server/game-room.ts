import { DurableObject } from "cloudflare:workers";

import { MILESTONE_ZERO } from "../shared/constants";
import { applyRoomCommand, getEarliestDeadline } from "./room/domain";
import { createProductionDomainServices } from "./room/entropy";
import {
  RoomSqlRepository,
  UnsupportedSqlSchemaError,
  migrateSqlSchema,
} from "./room/persistence";
import type {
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

const UNAVAILABLE_RESULT_KEY = "milestone-2:unavailable-result";
const UNAVAILABLE_DIAGNOSTIC_KEY = "milestone-2:unavailable-diagnostic";
const VERIFIER_PATTERN = /^[A-Za-z0-9_-]{43}$/u;

interface ConnectionAttachment {
  connectionId: string;
  milestone: typeof MILESTONE_ZERO;
  protocolVersion: 0;
}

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

const PLACEHOLDER_EVENT = JSON.stringify({
  type: "MILESTONE_0_PLACEHOLDER",
  milestone: MILESTONE_ZERO,
  protocolVersion: 0,
  message: "The real-time game protocol is deferred to Milestone 5.",
});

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

  getSessionSummary(
    value: unknown,
  ): SessionSummary | TechnicalUnavailableResult {
    const loaded = this.loadSecureAggregate();
    if (loaded.status === "TECHNICAL_UNAVAILABLE") {
      return loaded;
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
    await this.synchronizeAlarm(loaded.aggregate.deadlines);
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
    const earliestDueAt =
      roomDueAt === null
        ? securityDueAt
        : securityDueAt === null
          ? roomDueAt
          : Math.min(roomDueAt, securityDueAt);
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

  override fetch(request: Request): Response {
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

    const webSocketPair = new WebSocketPair();
    const client = webSocketPair[0];
    const server = webSocketPair[1];

    this.ctx.acceptWebSocket(server);

    const attachment: ConnectionAttachment = {
      connectionId: crypto.randomUUID(),
      milestone: MILESTONE_ZERO,
      protocolVersion: 0,
    };
    server.serializeAttachment(attachment);
    server.send(PLACEHOLDER_EVENT);

    return new Response(null, { status: 101, webSocket: client });
  }

  override webSocketMessage(
    webSocket: WebSocket,
    _message: string | ArrayBuffer,
  ): void {
    webSocket.send(PLACEHOLDER_EVENT);
  }

  override webSocketClose(
    _webSocket: WebSocket,
    _code: number,
    _reason: string,
    _wasClean: boolean,
  ): void {
    // Cloudflare auto-replies to Close frames for this compatibility date.
  }

  override webSocketError(_webSocket: WebSocket, error: unknown): void {
    console.error(
      JSON.stringify({
        event: "milestone_zero_websocket_error",
        errorType: error instanceof Error ? error.name : typeof error,
      }),
    );
  }
}
