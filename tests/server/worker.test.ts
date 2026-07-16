import { env, exports } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { PRIMARY_ROOM_NAME } from "../../src/shared/constants";

describe("Milestone 0 Worker", () => {
  it("returns a non-sensitive health response", async () => {
    const response = await exports.default.fetch(
      "https://example.com/api/health",
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      status: "ok",
      service: "chain-reaction-omp",
      milestone: 0,
    });
  });

  it("rejects unknown API routes", async () => {
    const response = await exports.default.fetch(
      "https://example.com/api/unknown",
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: "API route not found",
    });
  });

  it("requires a WebSocket upgrade on the room route", async () => {
    const response = await exports.default.fetch("https://example.com/api/ws");

    expect(response.status).toBe(426);
    await expect(response.json()).resolves.toEqual({
      error: "WebSocket upgrade required",
    });
  });

  it("rejects cross-origin WebSocket upgrades", async () => {
    const response = await exports.default.fetch(
      new Request("https://example.com/api/ws", {
        headers: {
          Origin: "https://not-example.com",
          Upgrade: "websocket",
        },
      }),
    );

    expect(response.status).toBe(403);
  });

  it("accepts a same-origin hibernation-ready WebSocket", async () => {
    const response = await exports.default.fetch(
      new Request("https://example.com/api/ws", {
        headers: {
          Origin: "https://example.com",
          Upgrade: "websocket",
        },
      }),
    );

    expect(response.status).toBe(101);

    const webSocket = response.webSocket;
    if (webSocket === null) {
      throw new Error("WebSocket response did not include a client socket");
    }

    webSocket.accept();
    webSocket.close(1000, "test complete");
  });

  it("migrates the named GameRoom through application SQL schema version 3", async () => {
    const room = env.GAME_ROOM.getByName(PRIMARY_ROOM_NAME);

    const response = await room.fetch("https://room.internal/");
    expect(response.status).toBe(426);

    await runInDurableObject(room, (_instance, state) => {
      const migrations = state.storage.sql
        .exec<{ version: number }>(
          "SELECT version FROM _sql_schema_migrations ORDER BY version",
        )
        .toArray();
      const metadata = state.storage.sql
        .exec<{ value: string }>(
          "SELECT value FROM room_metadata WHERE key = 'bootstrap_status'",
        )
        .one();

      expect(migrations).toEqual([
        { version: 1 },
        { version: 2 },
        { version: 3 },
      ]);
      expect(metadata.value).toBe("milestone-3");
    });
  });
});
