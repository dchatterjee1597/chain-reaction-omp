import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  GameInterface,
  type GameController,
} from "../../src/client/game/game-view";
import {
  PROTOCOL_VERSION,
  type ClientAction,
  type ServerEvent,
} from "../../src/shared/protocol";
import {
  GAME_ADMIN,
  GAME_ELIMINATED,
  GAME_GUEST,
  GAME_SPECTATOR,
  createGameBoard,
  createGameSnapshot,
} from "./game-fixtures";

function controller(overrides: Partial<GameController> = {}): GameController {
  return {
    connectionState: "CONNECTED",
    synchronizationState: "SYNCHRONIZED",
    lastActionResult: null,
    sendAction: () => true,
    ...overrides,
  };
}

function renderGame(
  snapshot = createGameSnapshot(),
  overrides: Partial<GameController> = {},
) {
  const props = controller(overrides);
  return {
    ...render(<GameInterface snapshot={snapshot} {...props} />),
    controller: props,
  };
}

function cell(row: number, column: number): HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>("button", {
    name: new RegExp(
      `^Row ${String(row + 1)}, column ${String(column + 1)}\\.`,
      "u",
    ),
  });
}

function boardWireframeColour(container: HTMLElement): string {
  const board = container.querySelector<HTMLElement>(".game-board");
  if (board === null) {
    throw new Error("Expected game board.");
  }
  return board.style.getPropertyValue("--player-colour");
}

function createAdminEliminatedSnapshot() {
  const snapshot = createGameSnapshot();
  if (snapshot.match === null) {
    throw new Error("Expected game fixture match.");
  }
  return createGameSnapshot({
    players: snapshot.match.players.map((player) =>
      player.participantId === GAME_ADMIN.id
        ? { ...player, eliminated: true }
        : player,
    ),
  });
}

describe("authoritative board rendering", () => {
  it("renders exactly 66 row-major cells as an 11 by 6 board", () => {
    const { container } = renderGame();
    const cells = container.querySelectorAll("[data-game-cell]");
    expect(cells).toHaveLength(66);
    expect(container.querySelectorAll('[data-row="0"]')).toHaveLength(11);
    expect(container.querySelectorAll('[data-row="5"]')).toHaveLength(11);
    expect(container.querySelectorAll('[data-column="0"]')).toHaveLength(6);
    expect(container.querySelectorAll('[data-column="10"]')).toHaveLength(6);
    expect(cell(1, 2).getAttribute("aria-label")).toContain(
      "Owned by Blair Guest, 2 orbs",
    );
    expect(cell(1, 2).textContent).toBe("2");
    expect(cell(0, 1).textContent).toBe("");
  });

  it("updates only when a replacement authoritative snapshot changes the board", async () => {
    const sent: ClientAction[] = [];
    const initial = createGameSnapshot();
    const view = renderGame(initial, {
      sendAction(action) {
        sent.push(action);
        return true;
      },
    });
    fireEvent.click(cell(0, 0));
    fireEvent.click(cell(0, 0));
    expect(sent).toHaveLength(1);
    expect(cell(0, 0).textContent).toBe("");
    expect(screen.getByText("Move sent — waiting for server…")).toBeTruthy();

    const nextBoard = createGameBoard().map((row) => [...row]);
    const firstRow = nextBoard[0];
    if (firstRow === undefined) {
      throw new Error("Expected first board row.");
    }
    firstRow[0] = { ownerPlayerId: GAME_ADMIN.id, orbCount: 1 };
    const next = createGameSnapshot({
      roomRevision: 22,
      board: nextBoard,
      substate: "RESOLVING_CASCADE",
    });
    view.rerender(<GameInterface snapshot={next} {...view.controller} />);
    expect(cell(0, 0).textContent).toBe("1");
    expect(cell(0, 0).disabled).toBe(true);

    const ready = createGameSnapshot({
      roomRevision: 23,
      board: nextBoard,
      turnNumber: 9,
    });
    view.rerender(<GameInterface snapshot={ready} {...view.controller} />);
    await waitFor(() => {
      expect(cell(0, 1).disabled).toBe(false);
    });
  });

  it("sends exact scoped intent for empty and locally owned cells without optimistic authority", () => {
    const sent: ClientAction[] = [];
    const view = renderGame(createGameSnapshot(), {
      sendAction(action) {
        sent.push(action);
        return true;
      },
    });
    fireEvent.click(cell(3, 4));
    expect(sent).toHaveLength(1);
    const placed = sent[0];
    if (placed?.type !== "PLACE_ORB") {
      throw new Error("Expected PLACE_ORB action.");
    }
    const { clientActionId, ...payload } = placed.payload;
    expect(placed.protocolVersion).toBe(PROTOCOL_VERSION);
    expect(placed.type).toBe("PLACE_ORB");
    expect(payload).toEqual({
      matchId: "game-match-1",
      turnNumber: 8,
      row: 3,
      column: 4,
    });
    expect(clientActionId).not.toBe("");
    expect(sent[0]).toMatchObject({
      protocolVersion: PROTOCOL_VERSION,
      type: "PLACE_ORB",
    });
    const action = sent[0];
    expect(
      action?.type === "PLACE_ORB" && action.payload.clientActionId,
    ).not.toBe("");
    expect(cell(3, 4).textContent).toBe("3");
    expect(
      screen.getByText(GAME_ADMIN.username).closest("li")?.textContent,
    ).toContain("Current turn");
    expect(screen.getByText("Move sent — waiting for server…")).toBeTruthy();
    view.unmount();
  });

  it("silently disables opponent-owned cells", () => {
    const sendAction = vi.fn(() => true);
    renderGame(createGameSnapshot(), { sendAction });
    const opponentCell = cell(1, 2);
    expect(opponentCell.disabled).toBe(true);
    fireEvent.click(opponentCell);
    expect(sendAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/belongs|invalid|rejected/iu)).toBeNull();
  });

  it("clears a rejected attempt silently and restores only authoritative availability", async () => {
    const sent: ClientAction[] = [];
    const snapshot = createGameSnapshot();
    const view = renderGame(snapshot, {
      sendAction(action) {
        sent.push(action);
        return true;
      },
    });
    fireEvent.click(cell(0, 0));
    const action = sent[0];
    if (action?.type !== "PLACE_ORB") {
      throw new Error("Expected PLACE_ORB.");
    }
    const rejection: Extract<ServerEvent, { type: "ACTION_REJECTED" }> = {
      protocolVersion: PROTOCOL_VERSION,
      type: "ACTION_REJECTED",
      roomRevision: 21,
      matchId: "game-match-1",
      payload: {
        clientActionId: action.payload.clientActionId,
        actionType: "PLACE_ORB",
        code: "STALE_TURN_NUMBER",
      },
    };
    view.rerender(
      <GameInterface
        snapshot={snapshot}
        {...view.controller}
        lastActionResult={rejection}
      />,
    );
    await waitFor(() => {
      expect(cell(0, 0).disabled).toBe(false);
    });
    expect(screen.queryByText("STALE_TURN_NUMBER")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("allows a lost move to be retried after resynchronizing the same turn", () => {
    const snapshot = createGameSnapshot();
    const view = renderGame(snapshot);
    fireEvent.click(cell(0, 0));
    expect(cell(0, 1).disabled).toBe(true);
    view.rerender(
      <GameInterface
        snapshot={snapshot}
        {...view.controller}
        connectionState="RECONNECTING"
        synchronizationState="AWAITING_SNAPSHOT"
      />,
    );
    view.rerender(
      <GameInterface
        snapshot={createGameSnapshot({ roomRevision: 23 })}
        {...view.controller}
      />,
    );
    expect(cell(0, 1).disabled).toBe(false);
  });

  it("discards stale pending interaction state when the match ID changes", async () => {
    const view = renderGame(createGameSnapshot(), {
      sendAction: () => true,
    });
    fireEvent.click(cell(0, 0));
    expect(cell(0, 1).disabled).toBe(true);
    view.rerender(
      <GameInterface
        snapshot={createGameSnapshot({ matchId: "game-match-2" })}
        {...view.controller}
      />,
    );
    await waitFor(() => {
      expect(cell(0, 1).disabled).toBe(false);
    });
  });
});

describe("turn, roster, and lock presentation", () => {
  it("sorts fixed turn order and distinguishes current, eliminated, disconnected, and spectator states", () => {
    const { container } = renderGame();
    const turnOrderElement = screen.getByRole("heading", {
      name: "Turn order",
    }).parentElement;
    if (turnOrderElement === null) {
      throw new Error("Expected turn order section.");
    }
    const turnOrder = within(turnOrderElement);
    const rows = turnOrder.getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining(GAME_ADMIN.username),
      expect.stringContaining(GAME_GUEST.username),
      expect.stringContaining(GAME_ELIMINATED.username),
    ]);
    const colourMarkers = Array.from(
      container.querySelectorAll(".match-player-row__colour"),
    );
    expect(colourMarkers).toHaveLength(3);
    expect(
      colourMarkers.every(
        (marker) =>
          marker.getAttribute("aria-hidden") === "true" &&
          !marker.hasAttribute("aria-label"),
      ),
    ).toBe(true);
    expect(
      colourMarkers.map((marker) =>
        (marker as HTMLElement).style.getPropertyValue("--player-colour"),
      ),
    ).toEqual(["#3B82F6", "#22C55E", "#FF5D73"]);
    const currentRow = container.querySelector('[data-current-turn="true"]');
    expect(currentRow?.textContent).toContain("Current turn");
    expect(currentRow?.querySelector("strong")?.textContent).toBe(
      GAME_ADMIN.username,
    );
    expect(currentRow?.textContent).toContain("Administrator");
    expect(currentRow?.textContent).toContain("You");
    expect(
      screen.getByText(GAME_ELIMINATED.username).closest("li")?.textContent,
    ).toContain("Eliminated");
    expect(
      screen.getByText(GAME_ELIMINATED.username).closest("li")?.textContent,
    ).toContain("Disconnected");
    const spectatorSection = screen
      .getByRole("heading", { name: "Spectating" })
      .closest("section");
    expect(spectatorSection?.textContent).toContain("Devon Spectator");
    expect(spectatorSection?.textContent).toContain("Emery Late");
    expect(spectatorSection?.textContent).not.toContain("Pending Person");
    expect(boardWireframeColour(container)).toBe("#3B82F6");
  });

  it("retains the authoritative acting player colour while resolving", () => {
    const { container } = renderGame(
      createGameSnapshot({
        currentTurnOrderIndex: 1,
        substate: "RESOLVING_CASCADE",
      }),
    );
    expect(boardWireframeColour(container)).toBe("#22C55E");
    expect(screen.getByText("Resolving Blair Guest’s move…")).toBeTruthy();
  });

  it("keeps connected elimination distinct from disconnected elimination", () => {
    const connectedEliminated = {
      ...GAME_ELIMINATED,
      connected: true,
    };
    renderGame(
      createGameSnapshot({
        roster: [GAME_ADMIN, GAME_GUEST, connectedEliminated, GAME_SPECTATOR],
      }),
    );
    const row = screen.getByText(GAME_ELIMINATED.username).closest("li");
    expect(row?.textContent).toContain("Connected");
    expect(row?.textContent).toContain("Eliminated");
    expect(row?.textContent).not.toContain("Disconnected");
  });

  it.each([
    [
      "spectator",
      createGameSnapshot({
        category: "GUEST",
        localParticipantId: GAME_SPECTATOR.id,
      }),
      {},
    ],
    [
      "wrong turn",
      createGameSnapshot({
        category: "GUEST",
        currentTurnOrderIndex: 0,
      }),
      {},
    ],
    [
      "eliminated",
      createGameSnapshot({
        category: "GUEST",
        localParticipantId: GAME_ELIMINATED.id,
        currentTurnOrderIndex: 0,
      }),
      {},
    ],
    [
      "local disconnect",
      createGameSnapshot({
        roster: [
          { ...GAME_ADMIN, connected: false },
          GAME_GUEST,
          GAME_ELIMINATED,
          GAME_SPECTATOR,
        ],
      }),
      {},
    ],
    ["administrator hold", createGameSnapshot({ adminConnected: false }), {}],
    ["resolving", createGameSnapshot({ substate: "RESOLVING_CASCADE" }), {}],
    ["finished", createGameSnapshot({ phase: "FINISHED" }), {}],
    [
      "reconnecting",
      createGameSnapshot(),
      { connectionState: "RECONNECTING" as const },
    ],
    [
      "revision gap",
      createGameSnapshot(),
      { synchronizationState: "RECOVERING_GAP" as const },
    ],
  ])("locks every board cell for %s", (_label, snapshot, overrides) => {
    const sendAction = vi.fn(() => true);
    const view = renderGame(snapshot, { ...overrides, sendAction });
    expect(
      [
        ...view.container.querySelectorAll<HTMLButtonElement>(
          "[data-game-cell]",
        ),
      ].every(({ disabled }) => disabled),
    ).toBe(true);
    fireEvent.click(cell(0, 0));
    expect(sendAction).not.toHaveBeenCalled();
    view.unmount();
  });

  it.each([
    [createGameSnapshot(), "Your turn — choose an empty cell or one you own."],
    [createGameSnapshot({ currentTurnOrderIndex: 1 }), "Blair Guest’s turn."],
    [
      createGameSnapshot({
        category: "GUEST",
        localParticipantId: GAME_SPECTATOR.id,
      }),
      "Spectating — Avery Admin’s turn.",
    ],
    [
      createGameSnapshot({
        currentTurnOrderIndex: 1,
        roster: [
          GAME_ADMIN,
          { ...GAME_GUEST, connected: false },
          GAME_ELIMINATED,
          GAME_SPECTATOR,
        ],
      }),
      "Waiting for Blair Guest to reconnect.",
    ],
    [
      createGameSnapshot({ substate: "RESOLVING_CASCADE" }),
      "Resolving Avery Admin’s move…",
    ],
    [
      createGameSnapshot({ adminConnected: false }),
      "Game paused — waiting for the administrator to reconnect.",
    ],
    [createGameSnapshot({ phase: "FINISHED" }), "Match finished."],
  ])("announces %s", (snapshot, expected) => {
    renderGame(snapshot);
    const status = screen.getByRole("status");
    expect(status.textContent).toBe(expected);
    expect(status.getAttribute("aria-live")).toBe("polite");
  });

  it("uses native semantic buttons with complete accessible cell names", () => {
    renderGame();
    const empty = cell(0, 0);
    expect(empty.tagName).toBe("BUTTON");
    expect(empty.getAttribute("aria-label")).toBe(
      "Row 1, column 1. Empty. Available to you.",
    );
    expect(cell(1, 2).getAttribute("aria-label")).toBe(
      "Row 2, column 3. Owned by Blair Guest, 2 orbs. Not available to you.",
    );
  });
});

describe("administrator End Game", () => {
  it("confirms exactly once, supports Cancel, and sends the accepted scoped action", () => {
    const sent: ClientAction[] = [];
    renderGame(createGameSnapshot(), {
      sendAction(action) {
        sent.push(action);
        return true;
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "End Game" }));
    expect(
      screen.getByRole("dialog", {
        name: "End the current game for everyone?",
      }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(sent).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "End Game" }));
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "End Game",
      }),
    );
    expect(sent).toHaveLength(1);
    const ended = sent[0];
    if (ended?.type !== "ADMIN_END_GAME") {
      throw new Error("Expected ADMIN_END_GAME action.");
    }
    const { clientActionId, ...payload } = ended.payload;
    expect(ended.protocolVersion).toBe(PROTOCOL_VERSION);
    expect(payload).toEqual({ matchId: "game-match-1", turnNumber: 8 });
    expect(clientActionId).not.toBe("");
    expect(sent[0]).toMatchObject({
      protocolVersion: PROTOCOL_VERSION,
      type: "ADMIN_END_GAME",
    });
    expect(screen.getAllByText("3")).toHaveLength(1);
    expect(screen.queryByText("Return to Lobby")).toBeNull();
  });

  it.each([
    createGameSnapshot({ substate: "RESOLVING_CASCADE" }),
    createAdminEliminatedSnapshot(),
    createGameSnapshot({
      roster: [
        GAME_ADMIN,
        { ...GAME_GUEST, connected: false },
        GAME_ELIMINATED,
        GAME_SPECTATOR,
      ],
    }),
  ])("keeps End Game visible throughout RUNNING", (snapshot) => {
    renderGame(snapshot);
    expect(screen.getByRole("button", { name: "End Game" })).toBeTruthy();
  });

  it("never exposes End Game to guests and disables it while unsynchronized", () => {
    const guest = renderGame(createGameSnapshot({ category: "GUEST" }));
    expect(screen.queryByRole("button", { name: "End Game" })).toBeNull();
    guest.unmount();
    renderGame(createGameSnapshot(), {
      synchronizationState: "RECOVERING_GAP",
    });
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "End Game" })
        .disabled,
    ).toBe(true);
  });

  it("replaces End Game with the authoritative result and Return to Lobby", () => {
    renderGame(createGameSnapshot({ phase: "FINISHED" }));
    expect(
      screen.getByRole("dialog", { name: "Avery Admin wins!" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Return to Lobby" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "End Game" })).toBeNull();
  });
});
