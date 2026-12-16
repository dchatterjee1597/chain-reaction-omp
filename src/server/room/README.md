# Authoritative room domain and persistence

`domain.ts` is the platform-independent room state machine. It accepts typed
internal commands plus injected time, identifiers, entropy, and the accepted
engine resolver. It is responsible for principal phase transitions, exact
room revisions, match initialization, resolution locks, holds, deadlines, and
bounded diagnostic state.

`game-room.ts` is the Cloudflare transport adapter. It runtime-validates RPC
commands, checks durable idempotency, applies the domain transition, persists
it through `RoomSqlRepository`, synchronizes the single Durable Object alarm,
and only then returns the logical result. The adapter restores WebSocket
attachments after hibernation and revalidates persisted state on startup.

Application SQL schema version 3 stores security sessions, rate limits,
security action results, the room singleton, normalized
deadlines, bounded processed-action results, bounded exceptional diagnostics,
and a quarantine health record. State, deadlines, diagnostics, and the command
result are written in one synchronous SQLite transaction. The existing
Wrangler v1 `new_sqlite_classes` migration remains unchanged because it is
separate from these application-level schema migrations.
