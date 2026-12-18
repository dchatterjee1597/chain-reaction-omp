import { env } from "cloudflare:workers";
import {
  runInDurableObject,
  runDurableObjectAlarm,
  evictDurableObject,
} from "cloudflare:test";
import { it, expect } from "vitest";
import { active, GRACE_MS, TURN_MS } from "../../src/shared/public";
import {
  command,
  empty,
  nextDeadline,
  presence,
  sweep,
  view,
  type Directory,
} from "../../src/server/public-domain";
import worker from "../../src/server/worker";
function fill(n = 2) {
  const d = empty();
  for (let i = 0; i < n; i++) {
    const key = String(i);
    expect(command(d, key, { type: "enter", name: "P" + key }, 0)).toBe("");
    command(d, key, { type: "ready" }, 0);
  }
  return d;
}
function pair(d: Directory, i = 0) {
  const target = d.users[i + 1]?.id ?? "";
  expect(command(d, String(i), { type: "challenge", target }, 0)).toBe("");
  const id = d.offers[0]?.id ?? "";
  expect(command(d, String(i), { type: "accept", target: id }, 0)).toBeTruthy();
  expect(command(d, String(i + 1), { type: "accept", target: id }, 0)).toBe("");
  const m = d.matches.at(-1);
  if (!m) throw Error();
  return m;
}
it("expires challenges, readiness and idle seats", () => {
  const d = fill();
  command(d, "0", { type: "challenge", target: d.users[1]?.id ?? "" }, 0);
  expect(nextDeadline(d)).toBe(45000);
  sweep(d, 45000);
  expect(d.offers).toHaveLength(0);
  sweep(d, 1200000);
  expect(d.users.some((u) => u.ready)).toBe(false);
  sweep(d, 3600000);
  expect(d.users).toHaveLength(0);
});
it("isolates simultaneous games and spectators", () => {
  const d = fill(5);
  const m = pair(d);
  pair(d, 2);
  expect(view(d, "4", 0).matches).toHaveLength(2);
  command(d, "4", { type: "watch", target: m.id }, 1);
  const move = {
    type: "move",
    match: m.id,
    code: m.id,
    revision: 0,
    row: 0,
    column: 0,
  } as const;
  for (const key of ["2", "4"]) expect(command(d, key, move, 2)).toBeTruthy();
  const id = d.users.find((u) => u.id === active(m.game))?.key ?? "";
  expect(command(d, id, move, 2)).toBe("");
  expect(command(d, id, move, 2)).toBeTruthy();
  command(d, "0", { type: "back", target: m.id }, 3);
  expect(m.result).toBe("P1 wins");
  command(d, "1", { type: "back", target: m.id }, 4);
  expect(view(d, "4", 4).table).toBeNull();
  expect(d.matches).toHaveLength(1);
});
it("restores a seat without extending turn clocks", () => {
  const d = fill();
  const m = pair(d);
  presence(d, "0", false, 0);
  sweep(d, GRACE_MS - 1);
  presence(d, "0", true, GRACE_MS - 1);
  expect(nextDeadline(d)).toBe(TURN_MS);
  presence(d, "0", false, GRACE_MS);
  sweep(d, 2 * GRACE_MS);
  expect(m.result).toBe("P1 wins");
});
it("handles overdue turns on alarm after eviction", async () => {
  const stub = env.PUBLIC_LOBBY.getByName("stage-alarm");
  const d = fill();
  const m = pair(d);
  m.deadline = Date.now() - 1;
  await runInDurableObject(stub, async (_, ctx) => {
    ctx.storage.kv.put("lobby-v2", d);
    await ctx.storage.setAlarm(Date.now() + 60000);
  });
  await evictDurableObject(stub);
  await runDurableObjectAlarm(stub);
  await runInDurableObject(stub, (_, ctx) => {
    expect(
      ctx.storage.kv.get<Directory>("lobby-v2")?.matches[0]?.notice,
    ).toContain("ran out");
  });
});
it("holds 64 users with 12 concurrent matches and rejects overflow", () => {
  const d = fill(64);
  for (let i = 0; i < 24; i += 2) pair(d, i);
  expect(command(d, "more", { type: "enter", name: "Extra" }, 1)).toContain(
    "full",
  );
  expect(
    command(d, "24", { type: "challenge", target: d.users[25]?.id ?? "" }, 1),
  ).toContain("busy");
  for (const m of d.matches) {
    for (let n = 0; n < 20; n++) {
      const key = d.users.find((u) => u.id === active(m.game))?.key ?? "";
      expect(
        command(
          d,
          key,
          {
            type: "move",
            match: m.id,
            code: m.id,
            row: Math.floor(n / 11),
            column: n % 11,
            revision: n,
          },
          n,
        ),
      ).toBe("");
    }
    expect(m.game.turnNumber).toBe(21);
  }
  for (const u of d.users)
    expect(JSON.stringify(view(d, u.key, 1))).not.toContain('"key"');
});
it("protects the console and public entry", async () => {
  expect(
    (
      await worker.fetch(
        new Request("https://game.example/api/admin/overview"),
        env,
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await worker.fetch(
        new Request("https://game.example/api/public", {
          method: "POST",
          headers: { Origin: "https://other.example" },
        }),
        env,
      )
    ).status,
  ).toBe(403);
});

it("reserves ongoing games when the daily start budget is exhausted", () => {
  const d = fill(4);
  d.budget = { day: 0, starts: 499 };
  pair(d);
  const c = { type: "challenge", target: d.users[3]?.id ?? "" } as const;
  expect(command(d, "2", c, 10)).toContain("midnight");
  expect(d.matches).toHaveLength(1);
  expect(command(d, "2", c, 86400000)).toBe("");
});

it("restores a serialized lobby backup into independent storage after eviction", async () => {
  const source = env.PUBLIC_LOBBY.getByName("backup-source");
  const target = env.PUBLIC_LOBBY.getByName("restore-target");
  const d = fill(4);
  const m = pair(d);
  const key = d.users.find((u) => u.id === active(m.game))?.key ?? "";
  expect(
    command(
      d,
      key,
      { type: "move", match: m.id, code: m.id, revision: 0, row: 0, column: 0 },
      1,
    ),
  ).toBe("");
  d.snapshots = { day: 0, count: 10000 };
  const backup = await runInDurableObject(source, (_, ctx) => {
    ctx.storage.kv.put("lobby-v2", d);
    return JSON.stringify(ctx.storage.kv.get("lobby-v2"));
  });
  await runInDurableObject(target, async (_, ctx) => {
    const restored = JSON.parse(backup) as Directory;
    ctx.storage.kv.put("lobby-v2", restored);
    await ctx.storage.setAlarm(Date.now() + nextDeadline(restored) - 1);
  });
  await evictDurableObject(target);
  await runInDurableObject(target, async (_, ctx) => {
    const restored = ctx.storage.kv.get<Directory>("lobby-v2");
    if (!restored) throw Error("Missing backup");
    expect(restored).toEqual(d);
    expect(await ctx.storage.getAlarm()).toBeTruthy();
    const challenge = {
      type: "challenge",
      target: restored.users[3]?.id ?? "",
    } as const;
    expect(command(restored, "2", challenge, 2)).toContain("budget full");
    const next = restored.users.find((u) => u.id === active(m.game))?.key ?? "";
    expect(
      command(
        restored,
        next,
        {
          type: "move",
          match: m.id,
          code: m.id,
          revision: 1,
          row: 1,
          column: 1,
        },
        2,
      ),
    ).toBe("");
    expect(command(restored, "2", challenge, 86400000)).toBe("");
  });
});
