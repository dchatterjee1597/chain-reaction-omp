import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  GameInterface,
  type GameController,
} from "../../src/client/game/game-view";
import {
  CASCADE_TIMINGS,
  type MovePresentationInput,
} from "../../src/client/game/presentation";
import {
  PROTOCOL_VERSION,
  type ProtocolBoard,
  type ProtocolCascadeWave,
} from "../../src/shared/protocol";
import { GAME_ADMIN, createGameSnapshot } from "./game-fixtures";

function controller(overrides: Partial<GameController> = {}): GameController {
  return {
    connectionState: "CONNECTED",
    synchronizationState: "SYNCHRONIZED",
    lastActionResult: null,
    sendAction: () => true,
    ...overrides,
  };
}

function emptyBoard(): ProtocolBoard {
  return Array.from({ length: 6 }, () =>
    Array.from({ length: 11 }, () => ({
      ownerPlayerId: null,
      orbCount: 0,
    })),
  );
}

function withCells(
  cells: readonly Readonly<{
    row: number;
    column: number;
    ownerPlayerId: string;
    orbCount: number;
  }>[],
): ProtocolBoard {
  const board = emptyBoard().map((row) => [...row]);
  for (const value of cells) {
    const row = board[value.row];
    if (row === undefined) throw new Error("Missing fixture row.");
    row[value.column] = {
      ownerPlayerId: value.ownerPlayerId,
      orbCount: value.orbCount,
    };
  }
  return board;
}

function fixtureWaves(): readonly ProtocolCascadeWave[] {
  const afterFirst = withCells([
    { row: 0, column: 1, ownerPlayerId: GAME_ADMIN.id, orbCount: 3 },
    { row: 1, column: 0, ownerPlayerId: GAME_ADMIN.id, orbCount: 1 },
  ]);
  const afterSecond = withCells([
    { row: 0, column: 0, ownerPlayerId: GAME_ADMIN.id, orbCount: 1 },
    { row: 0, column: 2, ownerPlayerId: GAME_ADMIN.id, orbCount: 1 },
    { row: 1, column: 0, ownerPlayerId: GAME_ADMIN.id, orbCount: 1 },
    { row: 1, column: 1, ownerPlayerId: GAME_ADMIN.id, orbCount: 1 },
  ]);
  return [
    {
      waveIndex: 0,
      sources: [
        {
          row: 0,
          column: 0,
          criticalMass: 2,
          ownerPlayerId: GAME_ADMIN.id,
          destinations: [
            { row: 0, column: 1 },
            { row: 1, column: 0 },
          ],
        },
      ],
      resultingBoardSnapshot: afterFirst,
      eliminatedPlayerIds: [],
      decisiveWinnerPlayerId: null,
    },
    {
      waveIndex: 1,
      sources: [
        {
          row: 0,
          column: 1,
          criticalMass: 3,
          ownerPlayerId: GAME_ADMIN.id,
          destinations: [
            { row: 0, column: 0 },
            { row: 0, column: 2 },
            { row: 1, column: 1 },
          ],
        },
      ],
      resultingBoardSnapshot: afterSecond,
      eliminatedPlayerIds: [],
      decisiveWinnerPlayerId: null,
    },
  ];
}

function presentationFixture(
  options: Readonly<{
    waves?: readonly ProtocolCascadeWave[];
    moveId?: string;
    localSequence?: number;
    matchId?: string;
    roomRevision?: number;
    finalBoard?: ProtocolBoard;
  }> = {},
) {
  const waves = options.waves ?? fixtureWaves();
  const finalBoard =
    options.finalBoard ?? waves.at(-1)?.resultingBoardSnapshot ?? emptyBoard();
  const matchId = options.matchId ?? "presentation-match";
  const roomRevision = options.roomRevision ?? 22;
  const snapshot = createGameSnapshot({
    matchId,
    roomRevision,
    board: finalBoard,
    substate: "RESOLVING_CASCADE",
  });
  if (snapshot.match === null) throw new Error("Expected fixture match.");
  const startingBoard = withCells([
    { row: 0, column: 0, ownerPlayerId: GAME_ADMIN.id, orbCount: 1 },
  ]);
  const input: MovePresentationInput = {
    event: {
      protocolVersion: PROTOCOL_VERSION,
      type: "MOVE_RESOLUTION",
      roomRevision,
      matchId,
      payload: {
        moveId: options.moveId ?? "move-presentation-1",
        actingParticipantId: GAME_ADMIN.id,
        turnNumber: snapshot.match.turnNumber,
        waves,
        match: snapshot.match,
      },
    },
    startingBoard,
    matchId,
    roomRevision,
    localSequence: options.localSequence ?? 1,
  };
  return { snapshot, input, finalBoard };
}

function phase(container: HTMLElement): string | null {
  return (
    container
      .querySelector("[data-cascade-phase]")
      ?.getAttribute("data-cascade-phase") ?? null
  );
}

function cellLabel(row: number, column: number): string {
  return (
    screen
      .getByRole("button", {
        name: new RegExp(
          `^Row ${String(row + 1)}, column ${String(column + 1)}\\.`,
          "u",
        ),
      })
      .getAttribute("aria-label") ?? ""
  );
}

function advance(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});

describe("deterministic cascade sequencing", () => {
  it("pulses, departs, travels, arrives atomically, settles, then begins the next wave", () => {
    const fixture = presentationFixture();
    const view = render(
      <GameInterface
        snapshot={fixture.snapshot}
        {...controller()}
        movePresentation={fixture.input}
        reducedMotionOverride={false}
      />,
    );
    expect(phase(view.container)).toBe("CRITICAL_PULSE");
    expect(cellLabel(0, 0)).toContain("2 orbs");
    expect(screen.getByText("Resolving cascade wave 1 of 2.")).toBeTruthy();
    expect(
      [
        ...view.container.querySelectorAll<HTMLButtonElement>(
          "[data-game-cell]",
        ),
      ].every(({ disabled }) => disabled),
    ).toBe(true);

    advance(CASCADE_TIMINGS.standard.pulseMs);
    expect(phase(view.container)).toBe("TRAVELLING");
    expect(cellLabel(0, 0)).toContain("Empty");
    expect(cellLabel(0, 1)).toContain("Empty");
    expect(view.container.querySelectorAll(".cascade-traveller")).toHaveLength(
      2,
    );
    expect(
      view.container
        .querySelector("[data-cascade-overlay]")
        ?.getAttribute("aria-hidden"),
    ).toBe("true");

    advance(CASCADE_TIMINGS.standard.travelMs);
    expect(phase(view.container)).toBe("SETTLING");
    expect(cellLabel(0, 1)).toContain("3 orbs");
    expect(view.container.querySelectorAll(".cascade-traveller")).toHaveLength(
      0,
    );

    advance(CASCADE_TIMINGS.standard.settleMs - 1);
    expect(phase(view.container)).toBe("SETTLING");
    advance(1);
    expect(phase(view.container)).toBe("CRITICAL_PULSE");
    expect(screen.getByText("Resolving cascade wave 2 of 2.")).toBeTruthy();
    expect(cellLabel(0, 1)).toContain("3 orbs");
  });

  it("reconciles to the latest same-revision authoritative target without cancelling", () => {
    const fixture = presentationFixture();
    const view = render(
      <GameInterface
        snapshot={createGameSnapshot({
          matchId: "presentation-match",
          roomRevision: 21,
          board: fixture.input.startingBoard,
        })}
        {...controller()}
        movePresentation={fixture.input}
      />,
    );
    expect(phase(view.container)).toBe("CRITICAL_PULSE");
    const latestBoard = withCells([
      { row: 5, column: 10, ownerPlayerId: GAME_ADMIN.id, orbCount: 1 },
    ]);
    view.rerender(
      <GameInterface
        snapshot={createGameSnapshot({
          matchId: "presentation-match",
          roomRevision: 22,
          board: latestBoard,
          substate: "RESOLVING_CASCADE",
        })}
        {...controller()}
        movePresentation={fixture.input}
      />,
    );
    expect(phase(view.container)).toBe("CRITICAL_PULSE");
    advance(2 * 210);
    expect(phase(view.container)).toBe("IDLE");
    expect(cellLabel(5, 10)).toContain("1 orb");
  });

  it("reconciles a no-cascade move directly without fabricating travellers", () => {
    const finalBoard = withCells([
      { row: 3, column: 3, ownerPlayerId: GAME_ADMIN.id, orbCount: 1 },
    ]);
    const fixture = presentationFixture({ waves: [], finalBoard });
    const view = render(
      <GameInterface
        snapshot={fixture.snapshot}
        {...controller()}
        movePresentation={fixture.input}
      />,
    );
    expect(phase(view.container)).toBe("IDLE");
    expect(view.container.querySelectorAll(".cascade-traveller")).toHaveLength(
      0,
    );
    expect(cellLabel(3, 3)).toContain("1 orb");
    expect(
      [
        ...view.container.querySelectorAll<HTMLButtonElement>(
          "[data-game-cell]",
        ),
      ].every(({ disabled }) => disabled),
    ).toBe(true);
  });

  it("renders a decisive wave fully and never starts later supplied waves", () => {
    const [first, second] = fixtureWaves();
    if (first === undefined || second === undefined)
      throw new Error("Missing waves.");
    const decisive = { ...first, decisiveWinnerPlayerId: GAME_ADMIN.id };
    const fixture = presentationFixture({
      waves: [decisive, second],
      finalBoard: decisive.resultingBoardSnapshot,
    });
    const view = render(
      <GameInterface
        snapshot={fixture.snapshot}
        {...controller()}
        movePresentation={fixture.input}
      />,
    );
    expect(screen.getByText("Resolving cascade wave 1 of 1.")).toBeTruthy();
    advance(210);
    expect(phase(view.container)).toBe("IDLE");
    expect(cellLabel(0, 1)).toContain("3 orbs");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("Return to Lobby")).toBeNull();
  });

  it("uses shorter reduced timings while preserving resulting boards", () => {
    const [first] = fixtureWaves();
    if (first === undefined) throw new Error("Missing wave.");
    const fixture = presentationFixture({ waves: [first] });
    const view = render(
      <GameInterface
        snapshot={fixture.snapshot}
        {...controller()}
        movePresentation={fixture.input}
        reducedMotionOverride
      />,
    );
    expect(
      view.container.querySelector(".orb-formation--stopped"),
    ).not.toBeNull();
    advance(4);
    expect(phase(view.container)).toBe("TRAVELLING");
    advance(8);
    expect(phase(view.container)).toBe("SETTLING");
    advance(4);
    expect(phase(view.container)).toBe("IDLE");
    expect(cellLabel(0, 1)).toContain("3 orbs");
  });
});

describe("cascade cancellation and stale protection", () => {
  it.each([
    ["critical pulse", 0],
    ["travel", CASCADE_TIMINGS.standard.pulseMs],
    [
      "settle",
      CASCADE_TIMINGS.standard.pulseMs + CASCADE_TIMINGS.standard.travelMs,
    ],
  ])(
    "cancels during %s and invalidates every later callback",
    (_label, elapsed) => {
      const fixture = presentationFixture();
      const view = render(
        <GameInterface
          snapshot={fixture.snapshot}
          {...controller()}
          movePresentation={fixture.input}
        />,
      );
      advance(elapsed);
      view.rerender(
        <GameInterface
          snapshot={fixture.snapshot}
          {...controller({ connectionState: "RECONNECTING" })}
          movePresentation={fixture.input}
        />,
      );
      expect(phase(view.container)).toBe("IDLE");
      expect(
        view.container.querySelectorAll(".cascade-traveller"),
      ).toHaveLength(0);
      expect(
        view.container.querySelector(".orb-formation--critical"),
      ).toBeNull();
      const settledLabel = cellLabel(0, 1);
      advance(2_000);
      expect(phase(view.container)).toBe("IDLE");
      expect(cellLabel(0, 1)).toBe(settledLabel);
    },
  );

  it("cancels on a newer revision and ignores an older or stale-match event", () => {
    const fixture = presentationFixture();
    const view = render(
      <GameInterface
        snapshot={fixture.snapshot}
        {...controller()}
        movePresentation={fixture.input}
      />,
    );
    const replacement = withCells([
      { row: 4, column: 4, ownerPlayerId: GAME_ADMIN.id, orbCount: 2 },
    ]);
    view.rerender(
      <GameInterface
        snapshot={createGameSnapshot({
          matchId: "presentation-match",
          roomRevision: 23,
          board: replacement,
        })}
        {...controller()}
        movePresentation={fixture.input}
      />,
    );
    expect(phase(view.container)).toBe("IDLE");
    expect(cellLabel(4, 4)).toContain("2 orbs");

    const stale = presentationFixture({
      matchId: "old-match",
      roomRevision: 20,
      localSequence: 2,
    });
    view.rerender(
      <GameInterface
        snapshot={createGameSnapshot({
          matchId: "presentation-match",
          roomRevision: 23,
          board: replacement,
        })}
        {...controller()}
        movePresentation={stale.input}
      />,
    );
    expect(phase(view.container)).toBe("IDLE");
  });

  it("does not replay a duplicate move ID", () => {
    const [first] = fixtureWaves();
    if (first === undefined) throw new Error("Missing wave.");
    const fixture = presentationFixture({ waves: [first] });
    const view = render(
      <GameInterface
        snapshot={fixture.snapshot}
        {...controller()}
        movePresentation={fixture.input}
      />,
    );
    advance(210);
    const duplicate = { ...fixture.input, localSequence: 2 };
    view.rerender(
      <GameInterface
        snapshot={fixture.snapshot}
        {...controller()}
        movePresentation={duplicate}
      />,
    );
    expect(phase(view.container)).toBe("IDLE");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels immediately when the administrator confirms End Game", () => {
    const fixture = presentationFixture();
    const sendAction = vi.fn(() => true);
    const view = render(
      <GameInterface
        snapshot={fixture.snapshot}
        {...controller({ sendAction })}
        movePresentation={fixture.input}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "End Game" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "End Game",
      }),
    );
    expect(phase(view.container)).toBe("IDLE");
    expect(view.container.querySelectorAll(".cascade-traveller")).toHaveLength(
      0,
    );
    expect(sendAction).toHaveBeenCalledWith(
      expect.objectContaining({ type: "ADMIN_END_GAME" }),
    );
  });

  it("cleans every timer on unmount", () => {
    const fixture = presentationFixture();
    const view = render(
      <GameInterface
        snapshot={fixture.snapshot}
        {...controller()}
        movePresentation={fixture.input}
      />,
    );
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
