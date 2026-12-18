import { createInitialGameState, resolveMove } from "../engine";
import { normalizeUsername } from "./room/usernames";
import {
  active,
  GRACE_MS,
  TURN_MS,
  SEATS,
  MATCH_LIMIT,
  DAILY_STARTS,
  type Challenge,
  type Seat,
  type Command,
  type Round,
  type Update,
} from "../shared/public";

interface Member extends Seat {
  key: string;
  match: string | null;
  idleAt: number;
  readyUntil: number;
}
export const SNAPSHOT_LIMIT = 10000;
export interface Directory {
  snapshots?: { day: number; count: number };
  budget?: { day: number; starts: number };
  users: Member[];
  matches: Round[];
  offers: Challenge[];
}
export function empty(): Directory {
  return { users: [], matches: [], offers: [] };
}
export function locate(d: Directory, key: string) {
  return { seat: d.users.find((u) => u.key === key) };
}
const HOUR = 3600000;
function seat({ id, name, ready, watching, awayUntil }: Member): Seat {
  return { id, name, ready, watching, awayUntil };
}
export function view(
  d: Directory,
  key: string,
  now: number,
  error = "",
): Update {
  const u = locate(d, key).seat;
  const round = d.matches.find((m) => m.id === u?.match);
  return {
    now,
    error,
    me: u?.id ?? null,
    idleAt: u?.idleAt ?? 0,
    table: round
      ? {
          code: round.id,
          round,
          seats: d.users.filter((p) => p.match === round.id).map(seat),
        }
      : null,
    lobby: u && !round ? d.users.filter((p) => !p.match).map(seat) : [],
    offers: u ? d.offers.filter((o) => o.from === u.id || o.to === u.id) : [],
    matches:
      u && !round
        ? d.matches
            .filter((m) => !m.result)
            .map((m) => ({
              code: m.id,
              names: m.names,
              watchers: d.users.filter((p) => p.watching && p.match === m.id)
                .length,
            }))
        : [],
  };
}
function cancel(d: Directory, u: Member) {
  d.offers = d.offers.filter((o) => o.from !== u.id && o.to !== u.id);
}
function reset(d: Directory, u: Member, now: number) {
  cancel(d, u);
  u.match = null;
  u.watching = false;
  u.ready = false;
  u.idleAt = now + HOUR;
}
function finish(d: Directory, m: Round, result: string, now: number) {
  m.result = result;
  for (const p of d.users) if (p.match === m.id) p.idleAt = now + 20 * 60000;
}
function forfeit(d: Directory, m: Round, id: string, now: number, why: string) {
  if (m.result) return;
  const i = m.game.players.findIndex((p) => p.id === id);
  if (i < 0) return;
  m.notice = String(m.names[i]) + " " + why;
  finish(d, m, String(m.names[1 - i]) + " wins", now);
}
function leave(d: Directory, u: Member, now: number, drop: boolean) {
  const m = d.matches.find((x) => x.id === u.match);
  if (m && !u.watching) forfeit(d, m, u.id, now, "left the match.");
  reset(d, u, now);
  if (drop) d.users = d.users.filter((p) => p !== u);
  if (m && !d.users.some((p) => p.match === m.id && !p.watching)) {
    for (const p of d.users) if (p.match === m.id) reset(d, p, now);
    d.matches = d.matches.filter((x) => x !== m);
  }
}
export function presence(
  d: Directory,
  key: string,
  online: boolean,
  now: number,
) {
  const u = locate(d, key).seat;
  if (!u) return;
  if (online) u.awayUntil = null;
  else {
    u.awayUntil ??= now + GRACE_MS;
    u.ready = false;
    cancel(d, u);
  }
}
export function sweep(d: Directory, now: number) {
  d.offers = d.offers.filter((o) => o.until > now);
  for (const m of d.matches) {
    if (m.result) continue;
    const offline = d.users
      .filter((u) => u.match === m.id && !u.watching && u.awayUntil !== null)
      .sort((a, b) => (a.awayUntil ?? 0) - (b.awayUntil ?? 0))[0];
    if (offline?.awayUntil && offline.awayUntil <= Math.min(now, m.deadline))
      forfeit(d, m, offline.id, now, "disconnected.");
    else if (m.deadline <= now)
      forfeit(d, m, active(m.game) ?? "", now, "ran out of time.");
  }
  for (const u of [...d.users]) {
    if (u.ready && u.readyUntil <= now) {
      u.ready = false;
      cancel(d, u);
    }
    if (u.awayUntil !== null && u.awayUntil <= now) leave(d, u, now, true);
    else if (u.idleAt <= now) leave(d, u, now, !u.match);
  }
}
export function nextDeadline(d: Directory) {
  return Math.min(
    ...d.offers.map((o) => o.until),
    ...d.matches.filter((m) => !m.result).map((m) => m.deadline),
    ...d.users.map((u) =>
      Math.min(
        u.awayUntil ?? Infinity,
        u.idleAt,
        u.ready ? u.readyUntil : Infinity,
      ),
    ),
  );
}
export function command(
  d: Directory,
  key: string,
  c: Command,
  now: number,
): string {
  const u = locate(d, key).seat;
  if (c.type === "enter") {
    if (u) return "";
    if (d.users.length >= SEATS) return "Lobby full. Try single player.";
    const id = crypto.randomUUID();
    const n = normalizeUsername(c.name.trim() || "Player " + id.slice(0, 6));
    if (!n) return "Choose a nickname up to 20 characters.";
    if (
      d.users.some(
        (p) => normalizeUsername(p.name)?.usernameKey === n.usernameKey,
      )
    )
      return "Nickname already taken.";
    d.users.push({
      id,
      key,
      name: n.username,
      ready: false,
      watching: false,
      match: null,
      awayUntil: null,
      idleAt: now + HOUR,
      readyUntil: 0,
    });
    return "";
  }
  if (u?.awayUntil !== null) return "Enter the lobby again.";
  if (c.type === "leave") {
    leave(d, u, now, true);
    return "";
  }
  if (u.match) {
    const m = d.matches.find((x) => x.id === u.match);
    if (c.type === "back" && c.target === u.match) {
      leave(d, u, now, false);
      return "";
    }
    if (
      !m ||
      c.type !== "move" ||
      u.watching ||
      m.result ||
      c.match !== m.id ||
      m.revision !== c.revision ||
      active(m.game) !== u.id
    )
      return "Wait for your turn.";
    const move = resolveMove(m.game, u.id, c.row, c.column);
    if (!move.accepted) return "Choose your own or an empty cell.";
    m.game = move.finalState;
    m.revision++;
    m.lastMove = { row: c.row, column: c.column };
    m.deadline = now + TURN_MS;
    if (move.outcome.type !== "CONTINUE")
      finish(
        d,
        m,
        move.outcome.type === "VICTORY" ? u.name + " wins" : "Technical draw",
        now,
      );
    return "";
  }
  if (c.type === "stay" || c.type === "ready") {
    if (c.type === "ready") {
      u.ready = !u.ready;
      cancel(d, u);
    }
    u.idleAt = now + HOUR;
    u.readyUntil = now + 1200000;
    return "";
  }
  if (!("target" in c)) return "No active match.";
  if (c.type === "watch") {
    if (!d.matches.some((m) => m.id === c.target && !m.result))
      return "Match ended.";
    reset(d, u, now);
    u.match = c.target;
    u.watching = true;
    return "";
  }
  const offer = d.offers.find(
    (o) => o.id === c.target && (o.from === u.id || o.to === u.id),
  );
  if (c.type === "cancel" && offer) {
    cancel(d, u);
    return "";
  }
  const p = d.users.find(
    (x) => x.id === (c.type === "challenge" ? c.target : offer?.from),
  );
  if (!p || p === u || !u.ready || !p.ready || p.match || p.awayUntil !== null)
    return "Challenge no longer available.";
  const day = Math.floor(now / 86400000);
  if (
    (d.budget?.day === day && d.budget.starts >= DAILY_STARTS) ||
    (d.snapshots?.day === day && d.snapshots.count >= SNAPSHOT_LIMIT)
  )
    return "Daily match budget full. New games resume at midnight UTC.";
  if (d.matches.filter((m) => !m.result).length >= MATCH_LIMIT)
    return "All 12 matches are busy.";
  if (c.type === "challenge") {
    if (
      d.offers.some((o) =>
        [u.id, p.id].some((id) => o.from === id || o.to === id),
      )
    )
      return "Challenge already pending.";
    d.offers.push({
      id: crypto.randomUUID(),
      from: u.id,
      to: p.id,
      until: now + 45000,
    });
    return "";
  }
  if (c.type !== "accept" || offer?.to !== u.id) return "Challenge expired.";
  const id = crypto.randomUUID();
  d.budget = { day, starts: (d.budget?.day === day ? d.budget.starts : 0) + 1 };
  const pair =
    (crypto.getRandomValues(new Uint8Array(1))[0] ?? 0) % 2 ? [u, p] : [p, u];
  for (const player of pair) {
    reset(d, player, now);
    player.match = id;
    player.idleAt = Number.MAX_SAFE_INTEGER;
  }
  d.matches.push({
    id,
    names: pair.map((x) => x.name),
    game: createInitialGameState(pair.map((x) => x.id)),
    deadline: now + TURN_MS,
    result: null,
    notice: "",
    revision: 0,
    lastMove: null,
  });
  return "";
}
