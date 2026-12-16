import { createInitialGameState, resolveMove } from "../engine";
import { advanceTurn } from "../engine/rules";
import { normalizeUsername } from "./room/usernames";
import {
  active,
  GRACE_MS,
  SEATS,
  TURN_MS,
  type Command,
  type Seat,
  type Table,
  type Update,
} from "../shared/public";

export interface Member extends Seat {
  key: string;
  idleAt: number;
}
export interface Room extends Table {
  seats: Member[];
}
export type Directory = Room[];
const IDLE_MS = 20 * 60_000;

export function locate(rooms: Directory, key: string) {
  const room = rooms.find((r) => r.seats.some((s) => s.key === key));
  return { room, seat: room?.seats.find((s) => s.key === key) };
}

export function view(
  rooms: Directory,
  key: string,
  now: number,
  error = "",
): Update {
  const { room, seat } = locate(rooms, key);
  return {
    now,
    error,
    me: seat?.id ?? null,
    table: room
      ? {
          code: room.code,
          round: room.round,
          seats: room.seats.map(({ id, name, ready, watching, awayUntil }) => ({
            id,
            name,
            ready,
            watching,
            awayUntil,
          })),
        }
      : null,
    rooms: room
      ? []
      : rooms.flatMap((r) => {
          const first = r.seats.find((s) => !s.watching);
          return first && r.round?.result == null
            ? [
                {
                  code: r.code,
                  creator: first.name,
                  players: r.seats.filter((s) => !s.watching).length,
                  playing: !!r.round,
                },
              ]
            : [];
        }),
  };
}

function startIfReady(room: Room, now: number) {
  const players = room.seats.filter((s) => !s.watching);
  if (
    room.round ||
    players.length < 2 ||
    players.some((s) => !s.ready || s.awayUntil !== null || s.idleAt <= now)
  )
    return;
  room.round = {
    id: crypto.randomUUID(),
    names: players.map((s) => s.name),
    game: createInitialGameState(players.map((s) => s.id)),
    deadline: now + TURN_MS,
    result: null,
    notice: "",
    revision: 0,
    lastMove: null,
  };
  for (const s of room.seats) s.ready = false;
}

function forfeit(room: Room, id: string, reason: string, now: number) {
  const round = room.round;
  if (!round) return;
  const game = round.game;
  if (round.result || !game.players.some((p) => p.id === id && !p.eliminated))
    return;
  const players = game.players.map((p) =>
    p.id === id ? { ...p, eliminated: true, hasCompletedFirstMove: true } : p,
  );
  const next = {
    ...game,
    players,
    openingRoundComplete: players.every((p) => p.hasCompletedFirstMove),
    board: game.board.map((row) =>
      row.map((c) =>
        c.ownerPlayerId === id ? { ownerPlayerId: null, orbCount: 0 } : c,
      ),
    ),
  };
  round.notice = reason;
  round.lastMove = null;
  round.revision++;
  const survivor = players.findIndex((p) => !p.eliminated);
  if (players.filter((p) => !p.eliminated).length === 1) {
    for (const s of room.seats) s.idleAt = now + IDLE_MS;
    round.result = String(round.names[survivor]) + " wins";
    round.game = next;
  } else if (active(game) === id) {
    round.game = advanceTurn(next);
    round.deadline = now + TURN_MS;
  } else round.game = next;
}

function remove(
  rooms: Directory,
  room: Room,
  seat: Member,
  now: number,
  why: string,
) {
  if (room.round) forfeit(room, seat.id, seat.name + " " + why, now);
  room.seats = room.seats.filter((s) => s !== seat);
  if (!room.seats.some((s) => !s.watching))
    rooms.splice(rooms.indexOf(room), 1);
  else startIfReady(room, now);
}

export function presence(
  rooms: Directory,
  key: string,
  online: boolean,
  now: number,
) {
  const { room, seat } = locate(rooms, key);
  if (!seat || !room) return;
  if (!online && seat.awayUntil === null) {
    seat.awayUntil = now + GRACE_MS;
    seat.ready = false;
  } else if (online) seat.awayUntil = null;
}

function expiry(room: Room, s: Member) {
  return Math.min(
    s.awayUntil ?? Infinity,
    room.round && !room.round.result ? Infinity : s.idleAt,
  );
}

export function sweep(rooms: Directory, now: number) {
  for (const room of [...rooms]) {
    // Apply an earlier disconnect before a later turn timeout even on delayed alarms.
    for (const seat of [...room.seats]) {
      if (!rooms.includes(room)) break;
      if (
        seat.awayUntil !== null &&
        seat.awayUntil <= now &&
        seat.awayUntil <= (room.round?.deadline ?? Infinity)
      )
        remove(rooms, room, seat, now, "disconnected.");
    }
    if (!rooms.includes(room)) continue;
    const round = room.round;
    if (round && !round.result && round.deadline <= now) {
      const id = active(round.game);
      if (id)
        forfeit(
          room,
          id,
          String(round.names[round.game.currentTurnOrderIndex]) +
            " ran out of time.",
          now,
        );
    }
    for (const seat of [...room.seats]) {
      if (!rooms.includes(room)) break;
      if (expiry(room, seat) <= now)
        remove(rooms, room, seat, now, "disconnected.");
    }
  }
}

export function nextDeadline(rooms: Directory) {
  let at = Infinity;
  for (const r of rooms) {
    if (r.round && !r.round.result) at = Math.min(at, r.round.deadline);
    for (const s of r.seats) at = Math.min(at, expiry(r, s));
  }
  return at;
}

export function command(
  rooms: Directory,
  key: string,
  c: Command,
  now: number,
): string {
  const { room, seat } = locate(rooms, key);
  if (c.type === "create" || c.type === "join") {
    if (room) return "Leave your current room first.";
    if (rooms.reduce((n, r) => n + r.seats.length, 0) >= 64)
      return "Multiplayer is full. Try single player.";
    const id = crypto.randomUUID();
    const name = normalizeUsername(c.name.trim() || "Player " + id.slice(0, 5));
    if (!name) return "Choose a visible nickname up to 20 characters.";
    let target: Room;
    const watching = c.type === "join" && c.watching;
    if (c.type === "create") {
      if (rooms.length >= 12)
        return "All rooms are busy. Join an existing room.";
      let code: string;
      do {
        code = crypto.randomUUID().slice(0, 6).toUpperCase();
      } while (rooms.some((r) => r.code === code));
      target = { code, seats: [], round: null };
      rooms.push(target);
    } else {
      const found = rooms.find((r) => r.code === c.code);
      if (!found || found.round?.result) return "This room has closed.";
      target = found;
      if (target.round && !watching) return "Already playing. Choose Spectate.";
      if (
        target.seats.some(
          (s) => normalizeUsername(s.name)?.usernameKey === name.usernameKey,
        ) ||
        target.round?.names.some(
          (n) => normalizeUsername(n)?.usernameKey === name.usernameKey,
        )
      )
        return "That nickname is taken.";
      if (target.seats.filter((s) => s.watching === watching).length >= SEATS)
        return "No seats left for that role.";
    }
    target.seats.push({
      key,
      id,
      name: name.username,
      ready: false,
      watching,
      awayUntil: null,
      idleAt: now + IDLE_MS,
    });
    return "";
  }
  if (!room || !seat || room.code !== c.code || seat.awayUntil !== null)
    return "You are no longer in this room.";
  const round = room.round;
  if (c.type === "leave") {
    remove(rooms, room, seat, now, "left the room.");
    return "";
  }
  if (c.type === "again" && round?.result && !seat.watching) {
    room.round = null;
    for (const s of room.seats) {
      s.idleAt = now + IDLE_MS;
      s.ready = false;
    }
    return "";
  }
  if (!round) {
    if (c.type === "switch") {
      if (
        room.seats.filter((s) => s.watching !== seat.watching).length >= SEATS
      )
        return "No seats left for that role.";
      if (!seat.watching && room.seats.every((s) => s === seat || s.watching))
        return "The last player must stay or leave the room.";
      seat.watching = !seat.watching;
      seat.ready = false;
    } else if (c.type === "ready" && !seat.watching) seat.ready = !seat.ready;
    else return "Choose a player seat to ready up.";
    seat.idleAt = now + IDLE_MS;
    startIfReady(room, now);
    return "";
  }
  if (
    c.type !== "move" ||
    round.result ||
    round.id !== c.match ||
    round.revision !== c.revision ||
    active(round.game) !== seat.id
  )
    return "Wait for your turn.";
  const move = resolveMove(round.game, seat.id, c.row, c.column);
  if (!move.accepted) return "Choose an empty cell or one of your own.";
  round.game = move.finalState;
  round.lastMove = { row: c.row, column: c.column };
  round.revision++;
  round.deadline = now + TURN_MS;
  if (move.outcome.type !== "CONTINUE") {
    round.result =
      move.outcome.type === "VICTORY" ? seat.name + " wins" : "Technical draw";
    for (const s of room.seats) s.idleAt = now + IDLE_MS;
  }
  return "";
}
