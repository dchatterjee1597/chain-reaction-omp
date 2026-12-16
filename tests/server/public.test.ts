import { env } from "cloudflare:workers";
import {
  runInDurableObject,
  runDurableObjectAlarm,
  evictDurableObject,
} from "cloudflare:test";
import { it, expect } from "vitest";
import {
  active,
  GRACE_MS,
  TURN_MS,
  type Command,
} from "../../src/shared/public";
import {
  command,
  locate,
  nextDeadline,
  presence,
  sweep,
  view,
  type Directory,
} from "../../src/server/public-domain";
import worker from "../../src/server/worker";

function setup(keys = ["Alice", "Ben", "Cora"]) {
  const rooms: Directory = [];
  function send(key: string, c: Command) {
    expect(command(rooms, key, c, 0)).toBe("");
  }
  send("Alice", { type: "create", name: "Alice" });
  const room = rooms[0];
  if (!room) throw Error();
  const code = room.code;
  for (const name of keys.slice(1))
    send(name, { type: "join", code, name, watching: false });
  for (const name of keys) send(name, { type: "ready", code });
  const round = room.round;
  if (!round) throw Error();
  return { rooms, code, room, round, send };
}

it("restricts a table's moves to the current player and revision, including across rooms", () => {
  const { rooms, code, round, send } = setup();
  send("watch", { type: "join", code, name: "Guest", watching: true });
  send("other", { type: "create", name: "Alice" });
  expect(view(rooms, "other", 0).table?.round).toBeNull();
  expect(JSON.stringify(view(rooms, "watch", 0))).not.toContain('"key"');
  const move = {
    type: "move",
    match: round.id,
    revision: 0,
    code,
    row: 0,
    column: 0,
  } as const;
  for (const key of ["other", "watch", "Ben"])
    expect(command(rooms, key, move, 0)).toBeTruthy();
  send("Alice", move);
  expect(command(rooms, "Ben", move, 1)).toBeTruthy();
  expect(round.game.turnNumber).toBe(2);
});

it("keeps the match running when the creator leaves before completing the opening", () => {
  const { rooms, room, round, code, send } = setup();
  send("Alice", { type: "leave", code });
  expect(room.seats).toHaveLength(2);
  expect(active(round.game)).toBe(locate(rooms, "Ben").seat?.id);
  send("Ben", {
    type: "move",
    match: round.id,
    revision: 1,
    code,
    row: 0,
    column: 0,
  });
  send("Cora", {
    type: "move",
    match: round.id,
    revision: 2,
    code,
    row: 5,
    column: 10,
  });
  expect(round.game.openingRoundComplete).toBe(true);
  expect(round.result).toBeNull();
  expect(active(round.game)).toBe(locate(rooms, "Ben").seat?.id);
});

it("reserves a seat for 90 seconds, restores it on reconnect and clears orbs on expiry", () => {
  const { rooms, round, code, send } = setup();
  send("Alice", {
    type: "move",
    match: round.id,
    revision: 0,
    code,
    row: 0,
    column: 0,
  });
  presence(rooms, "Alice", false, 1);
  expect(nextDeadline(rooms)).toBe(1 + GRACE_MS);
  sweep(rooms, GRACE_MS);
  presence(rooms, "Alice", true, GRACE_MS);
  expect(nextDeadline(rooms)).toBe(TURN_MS);
  presence(rooms, "Alice", false, GRACE_MS + 1);
  sweep(rooms, 2 * GRACE_MS + 1);
  expect(round.game.board[0]?.[0]?.orbCount).toBe(0);
  expect(round.deadline).toBe(TURN_MS);
  expect(locate(rooms, "Alice").seat).toBeUndefined();
  expect(round.result).toBeNull();
});

it("forfeits idle turns even with a live connection and releases idle rooms", () => {
  const { rooms, round } = setup();
  sweep(rooms, TURN_MS - 1);
  expect(round.revision).toBe(0);
  sweep(rooms, TURN_MS);
  expect(round.revision).toBe(1);
  expect(round.deadline).toBe(2 * TURN_MS);
  sweep(rooms, 2 * TURN_MS);
  expect(round.result).toBe("Cora wins");
  sweep(rooms, 2 * TURN_MS + 20 * 60_000);
  expect(rooms).toHaveLength(0);
});

it("rejects cross-site public session requests and issues an HttpOnly cookie same-origin", async () => {
  for (const origin of ["https://other.example", "https://game.example"]) {
    const res = await worker.fetch(
      new Request("https://game.example/api/public", {
        method: "POST",
        headers: { Origin: origin },
      }),
      env,
    );
    if (origin.includes("other")) expect(res.status).toBe(403);
    else
      expect(res.headers.get("Set-Cookie")).toContain(
        "Secure; HttpOnly; SameSite=Strict",
      );
  }
});

it("processes overdue turns through the real alarm after eviction", async () => {
  const stub = env.PUBLIC_LOBBY.getByName("test-alarm");
  const { rooms, round } = setup(["Alice", "Ben"]);
  round.deadline = Date.now() - 1;
  await runInDurableObject(stub, async (_, ctx) => {
    ctx.storage.kv.put("rooms-v1", rooms);
    await ctx.storage.setAlarm(Date.now() + 60_000);
  });
  await evictDurableObject(stub);
  expect(await runDurableObjectAlarm(stub)).toBe(true);
  await runInDurableObject(stub, (_, ctx) => {
    expect(ctx.storage.kv.get<Directory>("rooms-v1")?.[0]?.round?.result).toBe(
      "Ben wins",
    );
  });
});

it("waits for player readiness, transfers the listing and starts without a creator", () => {
  const rooms: Directory = [];
  command(rooms, "host", { type: "create", name: "Host" }, 0);
  const code = rooms[0]?.code ?? "";
  for (const name of ["Red", "Blue", "Watch"]) {
    expect(
      command(
        rooms,
        name,
        { type: "join", name, code, watching: name === "Watch" },
        0,
      ),
    ).toBe("");
  }
  for (const key of ["Red", "Blue"])
    command(rooms, key, { type: "ready", code }, 0);
  expect(rooms[0]?.round).toBeNull();
  command(rooms, "host", { type: "leave", code }, 0);
  expect(view(rooms, "visitor", 0).rooms[0]?.creator).toBe("Red");
  expect(rooms[0]?.round?.names).toEqual(["Red", "Blue"]);
});

it("does not auto-start an idle lobby during simultaneous seat cleanup", () => {
  const rooms: Directory = [];
  command(rooms, "host", { type: "create", name: "Host" }, 0);
  const code = rooms[0]?.code ?? "";
  for (const name of ["Red", "Blue"]) {
    command(rooms, name, { type: "join", name, code, watching: false }, 0);
    command(rooms, name, { type: "ready", code }, 0);
  }
  sweep(rooms, 20 * 60_000);
  expect(rooms).toHaveLength(0);
});

it("enforces directory and seat limits and keeps guest names unique within each room", () => {
  const rooms: Directory = [];
  for (let i = 0; i < 12; i++)
    expect(
      command(rooms, String(i), { type: "create", name: "Creator" }, 0),
    ).toBe("");
  expect(
    command(rooms, "extra", { type: "create", name: "Extra" }, 0),
  ).toContain("busy");
  const code = rooms[0]?.code ?? "";
  const join = (name: string) =>
    command(rooms, name, { type: "join", name, code, watching: false }, 0);
  expect(join(" creator ")).toContain("taken");
  for (let i = 0; i < 7; i++) expect(join("P" + String(i))).toBe("");
  expect(join("Ninth")).toContain("No seats");
  expect(rooms[0]?.seats).toHaveLength(8);
});
