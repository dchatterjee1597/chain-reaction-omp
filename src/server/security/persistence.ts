import {
  MAX_ACTIVE_ADMIN_SESSIONS,
  MAX_ACTIVE_INVITATION_SESSIONS,
  MAX_RATE_LIMIT_RECORDS,
  MAX_RETAINED_INACTIVE_SESSIONS,
} from "./constants";
import type {
  RateLimitDecision,
  RateLimitRecord,
  RateLimitScope,
  SecuritySession,
  SecuritySessionKind,
} from "./types";
import type { RoomState } from "../room/types";
import {
  parseStoredSecurityMutationResult,
  type SecurityMutationResult,
} from "./rpc";

type SessionRow = Readonly<{
  session_id: string;
  kind: string;
  credential_verifier: string;
  participant_id: string | null;
  pending_admission_id: string | null;
  status: string;
  created_at: number;
  expires_at: number;
  revoked_at: number | null;
  denied_until: number | null;
}>;

type RateLimitRow = Readonly<{
  scope: string;
  privacy_key: string;
  window_started_at: number;
  attempt_count: number;
  blocked_until: number | null;
  expires_at: number;
}>;
type SecurityActionRow = Readonly<{
  client_action_id: string;
  result_json: string;
  processed_at: number;
}>;

const SESSION_KINDS: readonly SecuritySessionKind[] = [
  "ADMIN",
  "GUEST",
  "INVITATION",
  "PENDING",
];
const SESSION_STATUSES = ["ACTIVE", "DENIED", "REVOKED"] as const;
const RATE_LIMIT_SCOPES: readonly RateLimitScope[] = [
  "ADMIN_LOGIN",
  "ADMISSION_SUBMISSION",
  "DENIAL_COOLDOWN",
];

export class SecurityPersistenceError extends Error {
  constructor() {
    super("Security persistence failed runtime validation.");
    this.name = "SecurityPersistenceError";
  }
}

function isTimestamp(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

function parseSessionRow(row: SessionRow): SecuritySession {
  if (
    row.session_id.length === 0 ||
    !SESSION_KINDS.includes(row.kind as SecuritySessionKind) ||
    row.credential_verifier.length < 32 ||
    !(row.participant_id === null || row.participant_id.length > 0) ||
    !(
      row.pending_admission_id === null || row.pending_admission_id.length > 0
    ) ||
    !SESSION_STATUSES.includes(
      row.status as (typeof SESSION_STATUSES)[number],
    ) ||
    !isTimestamp(row.created_at) ||
    !isTimestamp(row.expires_at) ||
    row.expires_at <= row.created_at ||
    !(row.revoked_at === null || isTimestamp(row.revoked_at)) ||
    !(row.denied_until === null || isTimestamp(row.denied_until))
  ) {
    throw new SecurityPersistenceError();
  }
  if (
    (row.kind === "ADMIN" &&
      (row.participant_id === null || row.pending_admission_id !== null)) ||
    (row.kind === "GUEST" &&
      (row.participant_id === null || row.pending_admission_id !== null)) ||
    (row.kind === "INVITATION" &&
      (row.participant_id !== null || row.pending_admission_id !== null)) ||
    (row.kind === "PENDING" &&
      (row.participant_id !== null || row.pending_admission_id === null)) ||
    (row.status === "ACTIVE" &&
      (row.revoked_at !== null || row.denied_until !== null)) ||
    (row.status === "DENIED" &&
      (row.revoked_at === null || row.denied_until === null)) ||
    (row.status === "REVOKED" && row.revoked_at === null)
  ) {
    throw new SecurityPersistenceError();
  }
  return {
    sessionId: row.session_id,
    kind: row.kind as SecuritySessionKind,
    credentialVerifier: row.credential_verifier,
    participantId: row.participant_id,
    pendingAdmissionId: row.pending_admission_id,
    status: row.status as SecuritySession["status"],
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    deniedUntil: row.denied_until,
  };
}

function parseRateLimitRow(row: RateLimitRow): RateLimitRecord {
  if (
    !RATE_LIMIT_SCOPES.includes(row.scope as RateLimitScope) ||
    row.privacy_key.length < 32 ||
    !isTimestamp(row.window_started_at) ||
    !Number.isSafeInteger(row.attempt_count) ||
    row.attempt_count < 0 ||
    !(row.blocked_until === null || isTimestamp(row.blocked_until)) ||
    !isTimestamp(row.expires_at) ||
    row.expires_at < row.window_started_at
  ) {
    throw new SecurityPersistenceError();
  }
  return {
    scope: row.scope as RateLimitScope,
    privacyKey: row.privacy_key,
    windowStartedAt: row.window_started_at,
    attemptCount: row.attempt_count,
    blockedUntil: row.blocked_until,
    expiresAt: row.expires_at,
  };
}

function sessionColumns(): string {
  return `session_id, kind, credential_verifier, participant_id,
          pending_admission_id, status, created_at, expires_at,
          revoked_at, denied_until`;
}

export class SecuritySqlRepository {
  constructor(private readonly storage: DurableObjectStorage) {}

  validateAll(room: RoomState): void {
    const participantIds = new Set(room.participants.map(({ id }) => id));
    const adminId =
      room.participants.find(({ isAdmin }) => isAdmin)?.id ?? null;
    const pendingIds = new Set(room.pendingAdmissions.map(({ id }) => id));
    const activePendingSessionIds = new Set<string>();
    const activeGuestParticipantIds = new Set<string>();
    let activeAdminSessionCount = 0;
    let activeInvitationSessionCount = 0;
    let inactiveSessionCount = 0;
    for (const row of this.storage.sql
      .exec<SessionRow>(`SELECT ${sessionColumns()} FROM security_sessions`)
      .toArray()) {
      const session = parseSessionRow(row);
      if (
        session.status === "ACTIVE" &&
        ((session.kind === "ADMIN" && session.participantId !== adminId) ||
          (session.kind === "GUEST" &&
            (session.participantId === null ||
              !participantIds.has(session.participantId))) ||
          (session.kind === "PENDING" &&
            (session.pendingAdmissionId === null ||
              !pendingIds.has(session.pendingAdmissionId))))
      ) {
        throw new SecurityPersistenceError();
      }
      if (session.status !== "ACTIVE") {
        inactiveSessionCount += 1;
      } else if (session.kind === "ADMIN") {
        activeAdminSessionCount += 1;
      } else if (session.kind === "INVITATION") {
        activeInvitationSessionCount += 1;
      } else if (session.kind === "GUEST" && session.participantId !== null) {
        if (activeGuestParticipantIds.has(session.participantId)) {
          throw new SecurityPersistenceError();
        }
        activeGuestParticipantIds.add(session.participantId);
      }
      if (
        session.status === "ACTIVE" &&
        session.kind === "PENDING" &&
        session.pendingAdmissionId !== null
      ) {
        if (activePendingSessionIds.has(session.pendingAdmissionId)) {
          throw new SecurityPersistenceError();
        }
        activePendingSessionIds.add(session.pendingAdmissionId);
      }
    }
    if (
      room.pendingAdmissions.some(
        ({ id }) => !activePendingSessionIds.has(id),
      ) ||
      activeAdminSessionCount > MAX_ACTIVE_ADMIN_SESSIONS ||
      activeInvitationSessionCount > MAX_ACTIVE_INVITATION_SESSIONS ||
      inactiveSessionCount > MAX_RETAINED_INACTIVE_SESSIONS
    ) {
      throw new SecurityPersistenceError();
    }
    for (const row of this.storage.sql
      .exec<RateLimitRow>(
        `SELECT scope, privacy_key, window_started_at, attempt_count,
                blocked_until, expires_at
         FROM security_rate_limits`,
      )
      .toArray()) {
      parseRateLimitRow(row);
    }
    for (const row of this.storage.sql
      .exec<SecurityActionRow>(
        `SELECT client_action_id, result_json, processed_at
         FROM security_action_results`,
      )
      .toArray()) {
      try {
        if (
          row.client_action_id.length < 1 ||
          row.client_action_id.length > 128 ||
          !isTimestamp(row.processed_at) ||
          parseStoredSecurityMutationResult(
            JSON.parse(row.result_json) as unknown,
          ) === null
        ) {
          throw new SecurityPersistenceError();
        }
      } catch (error) {
        if (error instanceof SecurityPersistenceError) {
          throw error;
        }
        throw new SecurityPersistenceError();
      }
    }
  }

  transaction<T>(callback: () => T): T {
    return this.storage.transactionSync(callback);
  }

  getSessionByVerifier(verifier: string): SecuritySession | null {
    const rows = this.storage.sql
      .exec<SessionRow>(
        `SELECT ${sessionColumns()}
         FROM security_sessions
         WHERE credential_verifier = ?`,
        verifier,
      )
      .toArray();
    return rows[0] === undefined ? null : parseSessionRow(rows[0]);
  }

  getSessionById(sessionId: string): SecuritySession | null {
    const rows = this.storage.sql
      .exec<SessionRow>(
        `SELECT ${sessionColumns()}
         FROM security_sessions
         WHERE session_id = ?`,
        sessionId,
      )
      .toArray();
    return rows[0] === undefined ? null : parseSessionRow(rows[0]);
  }

  getSecurityActionResult(
    clientActionId: string,
  ): Extract<SecurityMutationResult, { status: "OK" }> | null {
    const rows = this.storage.sql
      .exec<SecurityActionRow>(
        `SELECT client_action_id, result_json, processed_at
         FROM security_action_results
         WHERE client_action_id = ?`,
        clientActionId,
      )
      .toArray();
    if (rows[0] === undefined) {
      return null;
    }
    try {
      const parsed = parseStoredSecurityMutationResult(
        JSON.parse(rows[0].result_json) as unknown,
      );
      if (parsed !== null) {
        return parsed;
      }
    } catch {
      // Converted to the security persistence error below.
    }
    throw new SecurityPersistenceError();
  }

  recordSecurityActionResult(
    clientActionId: string,
    result: Extract<SecurityMutationResult, { status: "OK" }>,
    processedAt: number,
  ): void {
    if (parseStoredSecurityMutationResult(result) === null) {
      throw new SecurityPersistenceError();
    }
    this.storage.sql.exec(
      `INSERT INTO security_action_results (
         client_action_id, result_json, processed_at
       ) VALUES (?, ?, ?)`,
      clientActionId,
      JSON.stringify(result),
      processedAt,
    );
    this.storage.sql.exec(
      `DELETE FROM security_action_results
       WHERE sequence NOT IN (
         SELECT sequence FROM security_action_results
         ORDER BY sequence DESC LIMIT 512
       )`,
    );
  }

  insertSession(session: SecuritySession, room: RoomState): void {
    parseSessionRow({
      session_id: session.sessionId,
      kind: session.kind,
      credential_verifier: session.credentialVerifier,
      participant_id: session.participantId,
      pending_admission_id: session.pendingAdmissionId,
      status: session.status,
      created_at: session.createdAt,
      expires_at: session.expiresAt,
      revoked_at: session.revokedAt,
      denied_until: session.deniedUntil,
    });
    this.cleanupExpired(session.createdAt, room);
    this.storage.sql.exec(
      `INSERT INTO security_sessions (
         session_id, kind, credential_verifier, participant_id,
         pending_admission_id, status, created_at, expires_at,
         revoked_at, denied_until
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      session.sessionId,
      session.kind,
      session.credentialVerifier,
      session.participantId,
      session.pendingAdmissionId,
      session.status,
      session.createdAt,
      session.expiresAt,
      session.revokedAt,
      session.deniedUntil,
    );
    this.trimInactiveSessions();
    if (session.kind === "INVITATION") {
      this.trimActiveSessions(
        "INVITATION",
        MAX_ACTIVE_INVITATION_SESSIONS,
        session.sessionId,
      );
    } else if (session.kind === "ADMIN") {
      this.trimActiveSessions(
        "ADMIN",
        MAX_ACTIVE_ADMIN_SESSIONS,
        session.sessionId,
      );
    }
  }

  getSessionByPendingAdmissionId(
    pendingAdmissionId: string,
  ): SecuritySession | null {
    const rows = this.storage.sql
      .exec<SessionRow>(
        `SELECT ${sessionColumns()}
         FROM security_sessions
         WHERE pending_admission_id = ?`,
        pendingAdmissionId,
      )
      .toArray();
    return rows[0] === undefined ? null : parseSessionRow(rows[0]);
  }

  promotePendingSession(
    pendingAdmissionId: string,
    participantId: string,
    expiresAt: number,
  ): void {
    const existing = this.getSessionByPendingAdmissionId(pendingAdmissionId);
    if (existing?.status !== "ACTIVE") {
      throw new SecurityPersistenceError();
    }
    this.storage.sql.exec(
      `UPDATE security_sessions
       SET kind = 'GUEST', participant_id = ?, pending_admission_id = NULL,
           status = 'ACTIVE', expires_at = ?, revoked_at = NULL,
           denied_until = NULL
       WHERE kind = 'PENDING' AND pending_admission_id = ?
         AND status = 'ACTIVE'`,
      participantId,
      expiresAt,
      pendingAdmissionId,
    );
    const updated = this.getSessionByVerifier(existing.credentialVerifier);
    if (
      updated?.kind !== "GUEST" ||
      updated.status !== "ACTIVE" ||
      updated.participantId !== participantId ||
      updated.pendingAdmissionId !== null ||
      updated.expiresAt !== expiresAt
    ) {
      throw new SecurityPersistenceError();
    }
    this.trimInactiveSessions();
  }

  denyPendingSession(
    pendingAdmissionId: string,
    now: number,
    deniedUntil: number,
    expiresAt: number,
  ): void {
    const existing = this.getSessionByPendingAdmissionId(pendingAdmissionId);
    if (existing?.status !== "ACTIVE") {
      throw new SecurityPersistenceError();
    }
    this.storage.sql.exec(
      `UPDATE security_sessions
       SET status = 'DENIED', revoked_at = ?, denied_until = ?, expires_at = ?
       WHERE kind = 'PENDING' AND pending_admission_id = ?
         AND status = 'ACTIVE'`,
      now,
      deniedUntil,
      expiresAt,
      pendingAdmissionId,
    );
    const updated = this.getSessionByVerifier(existing.credentialVerifier);
    if (
      updated?.kind !== "PENDING" ||
      updated.status !== "DENIED" ||
      updated.deniedUntil !== deniedUntil ||
      updated.expiresAt !== expiresAt
    ) {
      throw new SecurityPersistenceError();
    }
    this.trimInactiveSessions();
  }

  revokeSession(verifier: string, now: number): boolean {
    const session = this.getSessionByVerifier(verifier);
    if (session === null) {
      return false;
    }
    if (session.status !== "ACTIVE") {
      this.trimInactiveSessions();
      return true;
    }
    this.storage.sql.exec(
      `UPDATE security_sessions
       SET status = 'REVOKED', revoked_at = ?, denied_until = NULL
       WHERE credential_verifier = ?`,
      now,
      verifier,
    );
    this.trimInactiveSessions();
    return true;
  }

  revokeParticipantSessions(participantId: string, now: number): void {
    this.storage.sql.exec(
      `UPDATE security_sessions
       SET status = 'REVOKED', revoked_at = ?, denied_until = NULL
       WHERE participant_id = ? AND status = 'ACTIVE'`,
      now,
      participantId,
    );
    this.trimInactiveSessions();
  }

  revokeMissingReferences(room: RoomState, now: number): void {
    const participantIds = new Set(room.participants.map(({ id }) => id));
    const pendingIds = new Set(room.pendingAdmissions.map(({ id }) => id));
    for (const row of this.storage.sql
      .exec<SessionRow>(
        `SELECT ${sessionColumns()} FROM security_sessions
         WHERE status = 'ACTIVE' AND kind IN ('GUEST', 'PENDING')`,
      )
      .toArray()) {
      const session = parseSessionRow(row);
      const missing =
        (session.kind === "GUEST" &&
          (session.participantId === null ||
            !participantIds.has(session.participantId))) ||
        (session.kind === "PENDING" &&
          (session.pendingAdmissionId === null ||
            !pendingIds.has(session.pendingAdmissionId)));
      if (missing) {
        this.storage.sql.exec(
          `UPDATE security_sessions
           SET status = 'REVOKED', revoked_at = ?, denied_until = NULL
           WHERE session_id = ?`,
          now,
          session.sessionId,
        );
      }
    }
    this.trimInactiveSessions();
  }

  inspectRateLimit(
    scope: RateLimitScope,
    privacyKey: string,
    now: number,
  ): RateLimitDecision {
    const record = this.getRateLimit(scope, privacyKey);
    if (record === null || record.expiresAt <= now) {
      return { allowed: true, retryAfterSeconds: 0 };
    }
    if (record.blockedUntil !== null && record.blockedUntil > now) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((record.blockedUntil - now) / 1_000),
        ),
      };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  }

  recordRateLimitAttempt(
    scope: RateLimitScope,
    privacyKey: string,
    now: number,
    windowMs: number,
    maximumAttempts: number,
    blockMs: number,
  ): RateLimitDecision {
    const existing = this.getRateLimit(scope, privacyKey);
    const current =
      existing === null || existing.expiresAt <= now ? null : existing;
    const attemptCount = (current?.attemptCount ?? 0) + 1;
    const windowStartedAt = current?.windowStartedAt ?? now;
    const blockedUntil = attemptCount >= maximumAttempts ? now + blockMs : null;
    const expiresAt = Math.max(windowStartedAt + windowMs, blockedUntil ?? 0);
    this.storage.sql.exec(
      `INSERT INTO security_rate_limits (
         scope, privacy_key, window_started_at, attempt_count,
         blocked_until, expires_at
       ) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(scope, privacy_key) DO UPDATE SET
         window_started_at = excluded.window_started_at,
         attempt_count = excluded.attempt_count,
         blocked_until = excluded.blocked_until,
         expires_at = excluded.expires_at`,
      scope,
      privacyKey,
      windowStartedAt,
      attemptCount,
      blockedUntil,
      expiresAt,
    );
    this.trimRateLimits();
    return blockedUntil === null
      ? { allowed: true, retryAfterSeconds: 0 }
      : {
          allowed: false,
          retryAfterSeconds: Math.max(1, Math.ceil(blockMs / 1_000)),
        };
  }

  clearRateLimit(scope: RateLimitScope, privacyKey: string): void {
    this.storage.sql.exec(
      `DELETE FROM security_rate_limits WHERE scope = ? AND privacy_key = ?`,
      scope,
      privacyKey,
    );
  }

  setCooldown(
    scope: RateLimitScope,
    privacyKey: string,
    now: number,
    durationMs: number,
  ): void {
    this.storage.sql.exec(
      `INSERT INTO security_rate_limits (
         scope, privacy_key, window_started_at, attempt_count,
         blocked_until, expires_at
       ) VALUES (?, ?, ?, 1, ?, ?)
       ON CONFLICT(scope, privacy_key) DO UPDATE SET
         window_started_at = excluded.window_started_at,
         attempt_count = 1,
         blocked_until = excluded.blocked_until,
         expires_at = excluded.expires_at`,
      scope,
      privacyKey,
      now,
      now + durationMs,
      now + durationMs,
    );
    this.trimRateLimits();
  }

  cleanupExpired(now: number, room: RoomState): void {
    const referencedPendingIds = new Set(
      room.pendingAdmissions.map(({ id }) => id),
    );
    for (const row of this.storage.sql
      .exec<SessionRow>(
        `SELECT ${sessionColumns()} FROM security_sessions
         WHERE expires_at <= ?`,
        now,
      )
      .toArray()) {
      const session = parseSessionRow(row);
      const isReferencedPending =
        session.kind === "PENDING" &&
        session.status === "ACTIVE" &&
        session.pendingAdmissionId !== null &&
        referencedPendingIds.has(session.pendingAdmissionId);
      if (!isReferencedPending) {
        this.storage.sql.exec(
          "DELETE FROM security_sessions WHERE session_id = ?",
          session.sessionId,
        );
      }
    }
    this.trimInactiveSessions();
    this.storage.sql.exec(
      `DELETE FROM security_rate_limits WHERE expires_at <= ?`,
      now,
    );
  }

  getEarliestExpiry(): number | null {
    const row = this.storage.sql
      .exec<{ due_at: number | null }>(
        `SELECT MIN(due_at) AS due_at FROM (
           SELECT MIN(expires_at) AS due_at FROM security_sessions
           UNION ALL
           SELECT MIN(expires_at) AS due_at FROM security_rate_limits
         )`,
      )
      .one();
    return row.due_at;
  }

  private getRateLimit(
    scope: RateLimitScope,
    privacyKey: string,
  ): RateLimitRecord | null {
    const rows = this.storage.sql
      .exec<RateLimitRow>(
        `SELECT scope, privacy_key, window_started_at, attempt_count,
                blocked_until, expires_at
         FROM security_rate_limits
         WHERE scope = ? AND privacy_key = ?`,
        scope,
        privacyKey,
      )
      .toArray();
    return rows[0] === undefined ? null : parseRateLimitRow(rows[0]);
  }

  private trimActiveSessions(
    kind: "ADMIN" | "INVITATION",
    maximum: number,
    preservedSessionId: string,
  ): void {
    const { count } = this.storage.sql
      .exec<{ count: number }>(
        `SELECT COUNT(*) AS count FROM security_sessions
         WHERE kind = ? AND status = 'ACTIVE'`,
        kind,
      )
      .one();
    const excess = Math.max(0, count - maximum);
    if (excess === 0) {
      return;
    }
    this.storage.sql.exec(
      `DELETE FROM security_sessions
       WHERE session_id IN (
         SELECT session_id FROM security_sessions
         WHERE kind = ? AND status = 'ACTIVE' AND session_id <> ?
         ORDER BY created_at, session_id
         LIMIT ?
       )`,
      kind,
      preservedSessionId,
      excess,
    );
  }

  private trimInactiveSessions(): void {
    const { count } = this.storage.sql
      .exec<{ count: number }>(
        `SELECT COUNT(*) AS count FROM security_sessions
         WHERE status IN ('REVOKED', 'DENIED')`,
      )
      .one();
    const excess = Math.max(0, count - MAX_RETAINED_INACTIVE_SESSIONS);
    if (excess === 0) {
      return;
    }
    this.storage.sql.exec(
      `DELETE FROM security_sessions
       WHERE session_id IN (
         SELECT session_id FROM security_sessions
         WHERE status IN ('REVOKED', 'DENIED')
         ORDER BY COALESCE(revoked_at, created_at), created_at, session_id
         LIMIT ?
       )`,
      excess,
    );
  }

  private trimRateLimits(): void {
    this.storage.sql.exec(
      `DELETE FROM security_rate_limits
       WHERE (scope, privacy_key) NOT IN (
         SELECT scope, privacy_key FROM security_rate_limits
         ORDER BY window_started_at DESC, scope, privacy_key LIMIT ?
       )`,
      MAX_RATE_LIMIT_RECORDS,
    );
  }
}
