import {
  createInitialGameState,
  getCriticalMass,
  getOrthogonalNeighbours,
  resolveMove,
  type GameState,
  type Coordinate,
} from "../../engine";
import { active, type Round } from "../../shared/public";

export const SAVE = "chain.solo.v1";
export interface Solo {
  round: Round;
  moves: Coordinate[];
  previous: Round | null;
}
export function fresh(): Solo {
  return {
    round: {
      id: "solo",
      game: createInitialGameState(["you", "ion"]),
      names: ["You", "Ion"],
      deadline: 0,
      result: null,
      revision: 0,
      lastMove: null,
      notice: "",
    },
    moves: [],
    previous: null,
  };
}
export function play(state: Solo, cell: Coordinate): Solo {
  const round = state.round;
  const id = active(round.game);
  if (!id || round.result) return state;
  const move = resolveMove(round.game, id, cell.row, cell.column);
  if (!move.accepted) return state;
  const result =
    move.outcome.type === "CONTINUE"
      ? null
      : move.outcome.type === "VICTORY"
        ? id === "you"
          ? "You win"
          : "Ion wins"
        : "Technical draw";
  return {
    previous: round,
    moves: [...state.moves, cell],
    round: {
      ...round,
      revision: round.revision + 1,
      game: move.finalState,
      lastMove: cell,
      result,
    },
  };
}

export function restore(): Solo {
  try {
    const moves: unknown = JSON.parse(sessionStorage.getItem(SAVE) ?? "[]");
    if (!Array.isArray(moves) || moves.length > 256) return fresh();
    let state = fresh();
    for (const item of moves as unknown[]) {
      if (
        !item ||
        typeof item !== "object" ||
        !("row" in item) ||
        !("column" in item) ||
        typeof item.row !== "number" ||
        typeof item.column !== "number"
      )
        return fresh();
      const next = play(state, { row: item.row, column: item.column });
      if (state === next) return fresh();
      state = next;
    }
    return { ...state, previous: null };
  } catch {
    return fresh();
  }
}

// Favour low-capacity cells, avoid exposed stacks and compare actual cascade captures.
export function chooseMove(game: GameState) {
  const options: (Coordinate & { score: number })[] = [];
  game.board.forEach((cells, row) => {
    cells.forEach(({ ownerPlayerId, orbCount }, column) => {
      if (ownerPlayerId === "you") return;
      const capacity = getCriticalMass(row, column);
      let score = 4 - capacity + orbCount * 0.6 + Math.random();
      for (const p of getOrthogonalNeighbours(row, column)) {
        const other = game.board[p.row]?.[p.column];
        if (other?.ownerPlayerId !== "you") continue;
        if (other.orbCount === getCriticalMass(p.row, p.column) - 1) score -= 5;
        if (orbCount === capacity - 1) score += 7;
      }
      if (orbCount === capacity - 1) {
        const move = resolveMove(game, "ion", row, column);
        if (move.outcome.type === "VICTORY") score += 10000;
        else if (move.outcome.type !== "CONTINUE") score -= 100;
        else
          game.board.forEach((line, i) => {
            line.forEach((cell, j) => {
              if (
                cell.ownerPlayerId === "you" &&
                move.finalState.board[i]?.[j]?.ownerPlayerId !== "you"
              )
                score += 10 * cell.orbCount;
            });
          });
      }
      options.push({ row, column, score });
    });
  });
  const best = options.sort((a, b) => b.score - a.score)[0];
  return best ? { row: best.row, column: best.column } : null;
}
