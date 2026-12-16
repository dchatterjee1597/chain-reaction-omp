import type { GameState } from "../engine";

export const SEATS = 8;
export const TURN_MS = 300_000;
export const GRACE_MS = 90_000;
export const colours = [
  "#FF5D73",
  "#56AEFF",
  "#41DB94",
  "#FACC15",
  "#B990FF",
  "#22D3EE",
  "#FB923C",
  "#F472B6",
];

export interface Seat {
  id: string;
  name: string;
  ready: boolean;
  watching: boolean;
  awayUntil: number | null;
}
export interface Round {
  id: string;
  names: string[];
  game: GameState;
  deadline: number;
  result: string | null;
  notice: string;
  revision: number;
  lastMove: { row: number; column: number } | null;
}
export interface Table {
  code: string;
  seats: Seat[];
  round: Round | null;
}
export interface Update {
  now: number;
  me: string | null;
  table: Table | null;
  rooms: { code: string; creator: string; players: number; playing: boolean }[];
  error: string;
}
export type Command =
  | { type: "create"; name: string }
  | { type: "join"; code: string; name: string; watching: boolean }
  | { type: "leave" | "ready" | "switch" | "again"; code: string }
  | {
      type: "move";
      code: string;
      match: string;
      revision: number;
      row: number;
      column: number;
    };

export function active(game: GameState) {
  return game.players[game.currentTurnOrderIndex]?.id;
}
