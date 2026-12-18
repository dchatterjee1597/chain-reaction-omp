import { DurableObject } from "cloudflare:workers";
import { apiError, jsonResponse, validateSameOrigin } from "./http";
import { parseCookies, serializeSecureCookie } from "./security/cookies";
import { encodeBase64Url } from "./security/encoding";
import {
  SNAPSHOT_LIMIT,
  command,
  empty,
  locate,
  nextDeadline,
  presence,
  sweep,
  view,
  type Directory,
} from "./public-domain";
import type { Command } from "../shared/public";

const COOKIE = "__Host-chain-public";
const STALE = 65_000;
async function digest(value: string) {
  return encodeBase64Url(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
    ),
  );
}
export async function publicEndpoint(request: Request, env: Env) {
  const error = validateSameOrigin(request);
  if (error) return error;
  const token = parseCookies(request.headers.get("Cookie"))?.get(COOKIE);
  const valid = token && /^[\w-]{43}$/u.test(token);
  if (request.method === "POST") {
    return jsonResponse({ ok: true }, 200, {
      "Set-Cookie": serializeSecureCookie(
        COOKIE,
        valid
          ? token
          : encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))),
        86400,
      ),
    });
  }
  if (
    request.method !== "GET" ||
    request.headers.get("Upgrade")?.toLowerCase() !== "websocket" ||
    !valid
  )
    return apiError(403, "Public session required");
  const key = await digest(token);
  const network = await digest(
    request.headers.get("CF-Connecting-IP") ?? "local",
  );
  return env.PUBLIC_LOBBY.getByName("public-v1").fetch(
    "https://lobby.internal/",
    { headers: { Upgrade: "websocket", key, network } },
  );
}

function parse(message: string): Command | null {
  let raw: unknown;
  try {
    raw = JSON.parse(message);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const { type, name, target, match, revision, row, column } = raw as Record<
    string,
    unknown
  >;
  if (type === "enter" && typeof name === "string") return { type, name };
  if (type === "ready" || type === "stay" || type === "leave") return { type };
  if (
    (type === "challenge" ||
      type === "accept" ||
      type === "cancel" ||
      type === "watch" ||
      type === "back") &&
    typeof target === "string"
  )
    return { type, target };
  if (
    type === "move" &&
    typeof match === "string" &&
    typeof revision === "number" &&
    typeof row === "number" &&
    typeof column === "number"
  )
    return { type, match, code: match, revision, row, column };
  return null;
}
interface Client {
  key: string;
  last: number;
  window: number;
  count: number;
  closed: boolean;
}
function info(ws: WebSocket) {
  return ws.deserializeAttachment() as Client;
}

export class PublicLobby extends DurableObject<Env> {
  overview() {
    const d = this.load();
    return {
      startsToday:
        d.budget?.day === Math.floor(Date.now() / 86400000)
          ? d.budget.starts
          : 0,
      guests: d.users.length,
      online: d.users.filter((u) => !u.awayUntil).length,
      ready: d.users.filter((u) => u.ready).length,
      watching: d.users.filter((u) => u.watching).length,
      offers: d.offers.length,
      playing: d.matches.filter((m) => !m.result).length,
      connections: this.ctx.getWebSockets().length,
    };
  }
  private load() {
    return this.ctx.storage.kv.get<Directory>("lobby-v2") ?? empty();
  }
  private sync(
    previous: Directory,
    rooms: Directory,
    now: number,
    actor?: WebSocket,
    error = "",
  ) {
    const changed = JSON.stringify(previous) !== JSON.stringify(rooms);
    if (changed) {
      const day = Math.floor(now / 86400000);
      const count =
        (previous.snapshots?.day === day ? previous.snapshots.count : 0) + 1;
      rooms.snapshots = { day, count };
      this.ctx.storage.kv.put("lobby-v2", rooms);
      if ([0.5, 0.8, 1].some((fraction) => count === SNAPSHOT_LIMIT * fraction))
        console.warn(
          JSON.stringify({
            event: "public_snapshot_budget",
            count,
            limit: SNAPSHOT_LIMIT,
          }),
        );
    }
    let deadline = nextDeadline(rooms);
    for (const socket of this.ctx.getWebSockets()) {
      const data = info(socket);
      if (data.closed) continue;
      deadline = Math.min(deadline, data.last + STALE);
      if (!changed && actor !== socket) continue;
      const update = view(rooms, data.key, now, actor === socket ? error : "");
      const payload = JSON.stringify(update);
      if (actor !== socket) {
        const old = view(previous, data.key, now);
        if (JSON.stringify(old) === payload) continue;
      }
      try {
        socket.send(payload);
      } catch {
        socket.close(4000, "Connection lost");
      }
    }
    if (Number.isFinite(deadline)) return this.ctx.storage.setAlarm(deadline);
    return this.ctx.storage.deleteAlarm();
  }
  override async fetch(request: Request) {
    const key = request.headers.get("key");
    const network = request.headers.get("network");
    if (!key || !network) return apiError(403, "Missing session");
    const now = Date.now();
    const previous = this.load();
    const rooms = structuredClone(previous);
    sweep(rooms, now);
    const older = this.ctx.getWebSockets(key);
    if (
      !older.length &&
      !locate(rooms, key).seat &&
      (this.ctx.getWebSockets().length >= 96 ||
        this.ctx.getWebSockets("net-" + network).length >= 16)
    )
      return apiError(429, "Lobby busy");
    for (const socket of older) {
      socket.serializeAttachment({ ...info(socket), closed: true });
      socket.close(4001, "Another tab has control");
    }
    const pair = new WebSocketPair();
    const ws = pair[1];
    this.ctx.acceptWebSocket(ws, [key, "net-" + network]);
    ws.serializeAttachment({
      key,
      last: now,
      window: now,
      count: 0,
      closed: false,
    });
    presence(rooms, key, true, now);
    await this.sync(previous, rooms, now, ws);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }
  override async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ) {
    const data = info(ws);
    if (data.closed) return;
    const now = Date.now();
    if (now - data.window >= 10_000) {
      data.count = 0;
      data.window = now;
    }
    if (
      ++data.count > 25 ||
      typeof message !== "string" ||
      message.length > 512 ||
      now - data.last >= STALE
    ) {
      ws.close(4000, "Reconnect required");
      await this.disconnect(ws);
      return;
    }
    data.last = now;
    ws.serializeAttachment(data);
    if (message === "ping") {
      ws.send("pong");
      return;
    }
    const c = parse(message);
    const previous = this.load();
    const rooms = structuredClone(previous);
    sweep(rooms, now);
    const error = c ? command(rooms, data.key, c, now) : "Invalid action.";
    if (!error && c?.type === "accept")
      console.log(
        JSON.stringify({
          event: "public_match_started",
          active: rooms.matches.filter((m) => !m.result).length,
        }),
      );
    if (error.includes("full") || error.includes("busy"))
      console.warn(JSON.stringify({ event: "public_capacity_reached" }));
    await this.sync(previous, rooms, now, ws, error);
  }
  private async disconnect(ws: WebSocket) {
    const data = info(ws);
    if (data.closed) return;
    ws.serializeAttachment({ ...data, closed: true });
    const previous = this.load();
    const rooms = structuredClone(previous);
    const now = Date.now();
    sweep(rooms, now);
    presence(rooms, data.key, false, now);
    await this.sync(previous, rooms, now);
  }
  override async webSocketClose(ws: WebSocket) {
    await this.disconnect(ws);
  }
  override async webSocketError(ws: WebSocket) {
    await this.disconnect(ws);
  }
  override async alarm() {
    const previous = this.load();
    const rooms = structuredClone(previous);
    const now = Date.now();
    const live = new Set<string>();
    for (const ws of this.ctx.getWebSockets()) {
      const data = info(ws);
      if (!data.closed && now - data.last >= STALE) {
        ws.serializeAttachment({ ...data, closed: true });
        ws.close(4000, "Heartbeat expired");
      } else if (!data.closed) live.add(data.key);
    }
    // Reconcile after a runtime restart where close callbacks may never arrive.
    for (const s of rooms.users)
      if (!live.has(s.key)) presence(rooms, s.key, false, now);
    sweep(rooms, now);
    await this.sync(previous, rooms, now);
  }
}
