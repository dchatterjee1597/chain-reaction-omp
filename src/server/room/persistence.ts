import {
  MAX_EXCEPTIONAL_DIAGNOSTICS,
  MAX_PROCESSED_ACTIONS,
  ROOM_MODEL_VERSION,
} from "./constants";
import { createEmptyRoomAggregate } from "./domain";
import type {
  Deadline,
  ExceptionalDiagnostic,
  RoomAggregate,
  RoomCommandResult,
  TechnicalUnavailableResult,
} from "./types";
import {
  parseDeadline,
  parseExceptionalDiagnostic,
  parseJson,
  parseRoomCommandResult,
  parseRoomState,
  validateAggregateParts,
} from "./validation";

export const CURRENT_SQL_SCHEMA_VERSION = 3;

export class UnsupportedSqlSchemaError extends Error {
  constructor() {
    super("Durable Object SQL schema is newer than this Worker");
    this.name = "UnsupportedSqlSchemaError";
  }
}

type HealthRow = Readonly<{
  status: string;
  code: string | null;
  diagnostic_id: string | null;
  room_revision: number;
}>;

type StateRow = Readonly<{ state_json: string }>;
type DeadlineRow = Readonly<{
  deadline_id: string;
  kind: string;
  due_at: number;
  payload_json: string;
}>;
type DiagnosticRow = Readonly<{ diagnostic_json: string }>;
type ActionRow = Readonly<{ result_json: string }>;

export type RepositoryLoadResult =
  | Readonly<{ status: "AVAILABLE"; aggregate: RoomAggregate }>
  | TechnicalUnavailableResult;

function serialize(value: unknown): string {
  return JSON.stringify(value);
}

export function migrateSqlSchema(storage: DurableObjectStorage): void {
  storage.transactionSync(() => {
    storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS _sql_schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at INTEGER NOT NULL
      );
    `);

    const { version } = storage.sql
      .exec<{ version: number }>(
        "SELECT COALESCE(MAX(version), 0) AS version FROM _sql_schema_migrations",
      )
      .one();

    if (version > CURRENT_SQL_SCHEMA_VERSION) {
      throw new UnsupportedSqlSchemaError();
    }

    if (version < 1) {
      storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_metadata (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        INSERT INTO room_metadata (key, value)
        VALUES ('bootstrap_status', 'milestone-0');

        INSERT INTO _sql_schema_migrations (version, applied_at)
        VALUES (1, unixepoch() * 1000);
      `);
    }

    if (version < 2) {
      storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_state (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          state_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS room_deadlines (
          deadline_id TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          due_at INTEGER NOT NULL,
          payload_json TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_room_deadlines_due_at
        ON room_deadlines (due_at, deadline_id);

        CREATE TABLE IF NOT EXISTS processed_actions (
          sequence INTEGER PRIMARY KEY AUTOINCREMENT,
          client_action_id TEXT NOT NULL UNIQUE,
          result_json TEXT NOT NULL,
          processed_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_processed_actions_sequence
        ON processed_actions (sequence);

        CREATE TABLE IF NOT EXISTS exceptional_diagnostics (
          sequence INTEGER PRIMARY KEY AUTOINCREMENT,
          diagnostic_id TEXT NOT NULL UNIQUE,
          diagnostic_json TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS room_health (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          status TEXT NOT NULL,
          code TEXT,
          diagnostic_id TEXT,
          room_revision INTEGER NOT NULL
        );

        INSERT INTO room_state (singleton, state_json)
        VALUES (1, '${serialize(createEmptyRoomAggregate().room)}')
        ON CONFLICT(singleton) DO NOTHING;

        INSERT INTO room_health (
          singleton,
          status,
          code,
          diagnostic_id,
          room_revision
        ) VALUES (1, 'HEALTHY', NULL, NULL, 0)
        ON CONFLICT(singleton) DO NOTHING;

        INSERT INTO room_metadata (key, value)
        VALUES ('bootstrap_status', 'milestone-2')
        ON CONFLICT(key) DO UPDATE SET value = excluded.value;

        INSERT INTO _sql_schema_migrations (version, applied_at)
        VALUES (2, unixepoch() * 1000);
      `);
    }

    if (version < 3) {
      storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS security_sessions (
          session_id TEXT PRIMARY KEY,
          kind TEXT NOT NULL CHECK (
            kind IN ('ADMIN', 'GUEST', 'INVITATION', 'PENDING')
          ),
          credential_verifier TEXT NOT NULL UNIQUE,
          participant_id TEXT,
          pending_admission_id TEXT,
          status TEXT NOT NULL CHECK (
            status IN ('ACTIVE', 'DENIED', 'REVOKED')
          ),
          created_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          revoked_at INTEGER,
          denied_until INTEGER
        );

        CREATE INDEX IF NOT EXISTS idx_security_sessions_expiry
        ON security_sessions (expires_at, session_id);

        CREATE INDEX IF NOT EXISTS idx_security_sessions_participant
        ON security_sessions (participant_id, status);

        CREATE INDEX IF NOT EXISTS idx_security_sessions_pending
        ON security_sessions (pending_admission_id, status);

        CREATE TABLE IF NOT EXISTS security_rate_limits (
          scope TEXT NOT NULL,
          privacy_key TEXT NOT NULL,
          window_started_at INTEGER NOT NULL,
          attempt_count INTEGER NOT NULL,
          blocked_until INTEGER,
          expires_at INTEGER NOT NULL,
          PRIMARY KEY (scope, privacy_key)
        );

        CREATE INDEX IF NOT EXISTS idx_security_rate_limits_expiry
        ON security_rate_limits (expires_at, scope, privacy_key);

        CREATE TABLE IF NOT EXISTS security_action_results (
          sequence INTEGER PRIMARY KEY AUTOINCREMENT,
          client_action_id TEXT NOT NULL UNIQUE,
          result_json TEXT NOT NULL,
          processed_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_security_action_results_sequence
        ON security_action_results (sequence);

        INSERT INTO room_metadata (key, value)
        VALUES ('bootstrap_status', 'milestone-3')
        ON CONFLICT(key) DO UPDATE SET value = excluded.value;

        INSERT INTO _sql_schema_migrations (version, applied_at)
        VALUES (3, unixepoch() * 1000);
      `);
    }
  });
}

export class RoomSqlRepository {
  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly createDiagnosticId: () => string,
    private readonly now: () => number,
  ) {}

  load(): RepositoryLoadResult {
    const rows = this.storage.sql
      .exec<HealthRow>(
        `SELECT status, code, diagnostic_id, room_revision
           FROM room_health
           WHERE singleton = 1`,
      )
      .toArray();
    const row = rows[0];
    if (
      rows.length !== 1 ||
      row === undefined ||
      typeof row.status !== "string" ||
      !(row.code === null || typeof row.code === "string") ||
      !(row.diagnostic_id === null || typeof row.diagnostic_id === "string") ||
      !Number.isSafeInteger(row.room_revision) ||
      row.room_revision < 0
    ) {
      return this.quarantine("PERSISTED_STATE_INVALID", 0);
    }
    const health = row;
    if (health.status !== "HEALTHY") {
      const code =
        health.code === "PERSISTED_ACTION_RESULT_INVALID" ||
        health.code === "SCHEMA_VERSION_UNSUPPORTED"
          ? health.code
          : "PERSISTED_STATE_INVALID";
      if (
        health.status !== "UNAVAILABLE" ||
        health.diagnostic_id === null ||
        health.diagnostic_id.length === 0
      ) {
        return this.quarantine("PERSISTED_STATE_INVALID", health.room_revision);
      }
      return {
        status: "TECHNICAL_UNAVAILABLE",
        code,
        roomRevision: health.room_revision,
        diagnosticId: health.diagnostic_id,
      };
    }

    try {
      const [stateRow] = this.storage.sql
        .exec<StateRow>("SELECT state_json FROM room_state WHERE singleton = 1")
        .toArray();
      if (!stateRow)
        return this.quarantine("PERSISTED_STATE_INVALID", health.room_revision);
      const room = parseRoomState(parseJson(stateRow.state_json));
      if (room === null) {
        return this.quarantine("PERSISTED_STATE_INVALID", 0);
      }

      const deadlines: Deadline[] = [];
      for (const row of this.storage.sql
        .exec<DeadlineRow>(
          `SELECT deadline_id, kind, due_at, payload_json
           FROM room_deadlines
           ORDER BY due_at, deadline_id`,
        )
        .toArray()) {
        const deadline = parseDeadline(parseJson(row.payload_json));
        if (
          deadline?.id !== row.deadline_id ||
          deadline.kind !== row.kind ||
          deadline.dueAt !== row.due_at
        ) {
          return this.quarantine("PERSISTED_STATE_INVALID", room.roomRevision);
        }
        deadlines.push(deadline);
      }

      const exceptionalDiagnostics: ExceptionalDiagnostic[] = [];
      for (const row of this.storage.sql
        .exec<DiagnosticRow>(
          `SELECT diagnostic_json
           FROM exceptional_diagnostics
           ORDER BY sequence`,
        )
        .toArray()) {
        const diagnostic = parseExceptionalDiagnostic(
          parseJson(row.diagnostic_json),
        );
        if (diagnostic === null) {
          return this.quarantine("PERSISTED_STATE_INVALID", room.roomRevision);
        }
        exceptionalDiagnostics.push(diagnostic);
      }

      if (!validateAggregateParts(room, deadlines, exceptionalDiagnostics)) {
        return this.quarantine("PERSISTED_STATE_INVALID", room.roomRevision);
      }
      return {
        status: "AVAILABLE",
        aggregate: { room, deadlines, exceptionalDiagnostics },
      };
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return this.quarantine("PERSISTED_STATE_INVALID", health.room_revision);
    }
  }

  getProcessedAction(
    clientActionId: string,
    roomRevision: number,
  ): RoomCommandResult | null {
    const rows = this.storage.sql
      .exec<ActionRow>(
        `SELECT result_json
         FROM processed_actions
         WHERE client_action_id = ?`,
        clientActionId,
      )
      .toArray();
    const row = rows[0];
    if (row === undefined) {
      return null;
    }
    try {
      const result = parseRoomCommandResult(parseJson(row.result_json));
      if (result !== null) {
        return result;
      }
    } catch {
      // The action result is quarantined below.
    }
    return this.quarantine("PERSISTED_ACTION_RESULT_INVALID", roomRevision);
  }

  quarantinePersistedState(roomRevision: number): TechnicalUnavailableResult {
    return this.quarantine("PERSISTED_STATE_INVALID", roomRevision);
  }

  persist(
    aggregate: RoomAggregate,
    clientActionId: string,
    result: RoomCommandResult,
    processedAt: number,
    additionalWrites?: () => void,
  ): void {
    this.storage.transactionSync(() => {
      this.storage.sql.exec(
        `UPDATE room_state
         SET state_json = ?
         WHERE singleton = 1`,
        serialize(aggregate.room),
      );

      this.storage.sql.exec("DELETE FROM room_deadlines");
      for (const deadline of aggregate.deadlines) {
        this.storage.sql.exec(
          `INSERT INTO room_deadlines (
             deadline_id,
             kind,
             due_at,
             payload_json
           ) VALUES (?, ?, ?, ?)`,
          deadline.id,
          deadline.kind,
          deadline.dueAt,
          serialize(deadline),
        );
      }

      this.storage.sql.exec("DELETE FROM exceptional_diagnostics");
      for (const diagnostic of aggregate.exceptionalDiagnostics.slice(
        -MAX_EXCEPTIONAL_DIAGNOSTICS,
      )) {
        this.storage.sql.exec(
          `INSERT INTO exceptional_diagnostics (
             diagnostic_id,
             diagnostic_json,
             created_at
           ) VALUES (?, ?, ?)`,
          diagnostic.diagnosticId,
          serialize(diagnostic),
          diagnostic.timestamp,
        );
      }

      this.storage.sql.exec(
        `INSERT INTO processed_actions (
           client_action_id,
           result_json,
           processed_at
         ) VALUES (?, ?, ?)`,
        clientActionId,
        serialize(result),
        processedAt,
      );
      this.storage.sql.exec(
        `DELETE FROM processed_actions
         WHERE sequence NOT IN (
           SELECT sequence
           FROM processed_actions
           ORDER BY sequence DESC
           LIMIT ?
         )`,
        MAX_PROCESSED_ACTIONS,
      );

      this.storage.sql.exec(
        `UPDATE room_health
         SET status = 'HEALTHY',
             code = NULL,
             diagnostic_id = NULL,
             room_revision = ?
         WHERE singleton = 1`,
        aggregate.room.roomRevision,
      );
      additionalWrites?.();
    });
  }

  private quarantine(
    code: "PERSISTED_ACTION_RESULT_INVALID" | "PERSISTED_STATE_INVALID",
    roomRevision: number,
  ): TechnicalUnavailableResult {
    const diagnosticId = this.createDiagnosticId();
    const timestamp = this.now();
    const diagnostic: ExceptionalDiagnostic = {
      diagnosticId,
      matchId: null,
      moveId: null,
      actingPlayerId: null,
      turnNumber: null,
      outcomeCode: code,
      preMoveBoardHash: null,
      lastProcessedBoardHash: null,
      waveCount: 0,
      explosionCount: 0,
      timestamp,
    };
    this.storage.transactionSync(() => {
      this.storage.sql.exec(
        `INSERT INTO exceptional_diagnostics (
           diagnostic_id,
           diagnostic_json,
           created_at
         ) VALUES (?, ?, ?)`,
        diagnosticId,
        serialize(diagnostic),
        timestamp,
      );
      this.storage.sql.exec(
        `DELETE FROM exceptional_diagnostics
         WHERE sequence NOT IN (
           SELECT sequence
           FROM exceptional_diagnostics
           ORDER BY sequence DESC
           LIMIT 20
         )`,
      );
      this.storage.sql.exec(
        `INSERT INTO room_health (
           singleton,
           status,
           code,
           diagnostic_id,
           room_revision
         ) VALUES (1, 'UNAVAILABLE', ?, ?, ?)
         ON CONFLICT(singleton) DO UPDATE SET
           status = excluded.status,
           code = excluded.code,
           diagnostic_id = excluded.diagnostic_id,
           room_revision = excluded.room_revision`,
        code,
        diagnosticId,
        roomRevision,
      );
    });
    return {
      status: "TECHNICAL_UNAVAILABLE",
      code,
      roomRevision,
      diagnosticId,
    };
  }
}

export function isCompatibleRoomModelVersion(value: number): boolean {
  return value === ROOM_MODEL_VERSION;
}
