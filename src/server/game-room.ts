import { DurableObject } from "cloudflare:workers";

import { MILESTONE_ZERO } from "../shared/constants";

const CURRENT_SQL_SCHEMA_VERSION = 1;

interface ConnectionAttachment {
  connectionId: string;
  milestone: typeof MILESTONE_ZERO;
  protocolVersion: 0;
}

const PLACEHOLDER_EVENT = JSON.stringify({
  type: "MILESTONE_0_PLACEHOLDER",
  milestone: MILESTONE_ZERO,
  protocolVersion: 0,
  message: "The real-time game protocol is deferred to Milestone 5.",
});

export class GameRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);

    void ctx.blockConcurrencyWhile(() => {
      this.migrateSqlSchema();
      return Promise.resolve();
    });

    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair("ping", "pong"),
    );
  }

  private migrateSqlSchema(): void {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS _sql_schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at INTEGER NOT NULL
      );
    `);

    const { version } = this.ctx.storage.sql
      .exec<{ version: number }>(
        "SELECT COALESCE(MAX(version), 0) AS version FROM _sql_schema_migrations",
      )
      .one();

    if (version > CURRENT_SQL_SCHEMA_VERSION) {
      throw new Error("Durable Object SQL schema is newer than this Worker");
    }

    if (version < 1) {
      this.ctx.storage.sql.exec(`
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
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}
