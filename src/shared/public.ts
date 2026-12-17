import type { GameState } from "../engine";

export const MATCH_LIMIT = 12;
export const DAILY_STARTS = 500;
export const SEATS = 64;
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
export interface Challenge {
  id: string;
  from: string;
  to: string;
  until: number;
}
export interface Update {
  now: number;
  me: string | null;
  table: Table | null;
  error: string;
  idleAt: number;
  lobby: Seat[];
  offers: Challenge[];
  matches: { code: string; names: string[]; watchers: number }[];
}
export type Command =
  | { type: "enter"; name: string }
  | { type: "ready" | "stay" | "leave" }
  | {
      type: "challenge" | "accept" | "cancel" | "watch" | "back";
      target: string;
    }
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
