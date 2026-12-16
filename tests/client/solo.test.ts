import { afterEach, expect, it } from "vitest";
import {
  chooseMove,
  fresh,
  play,
  restore,
  SAVE,
} from "../../src/client/public/solo";

afterEach(() => {
  sessionStorage.removeItem(SAVE);
});

it("Ion chooses an immediate capture and the completed game is replayable", () => {
  let s = fresh();
  for (const [row, column] of [
    [0, 1],
    [0, 0],
    [0, 1],
  ] as const)
    s = play(s, { row, column });
  const cell = chooseMove(s.round.game);
  expect(cell).toEqual({ row: 0, column: 0 });
  if (!cell) throw Error();
  s = play(s, cell);
  expect(s.round.result).toEqual("Ion wins");
  expect(play(s, { row: 1, column: 1 })).toBe(s);
  sessionStorage.setItem(SAVE, JSON.stringify(s.moves));
  expect(restore().round).toEqual(s.round);
});
it("rejects invalid saved coordinates and restores the human win", () => {
  sessionStorage.setItem(SAVE, '[{"row":0,"column":99}]');
  expect(restore()).toEqual(fresh());
  let s = fresh();
  for (const [row, column] of [
    [0, 0],
    [0, 1],
    [0, 0],
  ] as const)
    s = play(s, { row, column });
  expect(s.round.result).toEqual("You win");
  sessionStorage.setItem(SAVE, JSON.stringify(s.moves));
  expect(restore().round).toEqual(s.round);
});
