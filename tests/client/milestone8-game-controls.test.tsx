import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PROTOCOL_VERSION, type ClientAction } from "../../src/shared/protocol";
import { GameInterface } from "../../src/client/game/game-view";
import { AdminHoldStatus } from "../../src/client/game/admin-hold-status";
import type { MovePresentationInput } from "../../src/client/game/presentation";
import {
  createGameBoard,
  createGameSnapshot,
  GAME_ADMIN,
  GAME_GUEST,
} from "./game-fixtures";

afterEach(() => {
  vi.useRealTimers();
});

function renderGame(
  snapshot = createGameSnapshot(),
  options: Readonly<{
    sendAction?: (action: ClientAction) => boolean;
    lastActionResult?: Parameters<typeof GameInterface>[0]["lastActionResult"];
    movePresentation?: MovePresentationInput | null;
    holdNowOverride?: number;
  }> = {},
) {
  return render(
    <GameInterface
      snapshot={snapshot}
      connectionState="CONNECTED"
      synchronizationState="SYNCHRONIZED"
      lastActionResult={options.lastActionResult ?? null}
      movePresentation={options.movePresentation ?? null}
      holdNowOverride={options.holdNowOverride}
      sendAction={options.sendAction ?? (() => true)}
    />,
  );
}

describe("Milestone 8 authoritative result presentation", () => {
  it("resolves victory from usernameAtStart and exposes Return to Lobby only to the administrator", () => {
    const sourceMatch = createGameSnapshot().match;
    if (sourceMatch === null) {
      throw new Error("Expected match fixture.");
    }
    const players = sourceMatch.players.map((player) =>
      player.participantId === GAME_GUEST.id
        ? { ...player, usernameAtStart: "Winner At Start" }
        : player,
    );
    const roster = createGameSnapshot().lobby.roster.map((participant) =>
      participant.id === GAME_GUEST.id
        ? { ...participant, username: "Edited Later" }
        : participant,
    );
    renderGame(
      createGameSnapshot({
        phase: "FINISHED",
        players,
        roster,
        outcome: { type: "VICTORY", winnerPlayerId: GAME_GUEST.id },
      }),
    );
    const dialog = screen.getByRole("dialog", {
      name: "Winner At Start wins!",
    });
    expect(
      within(dialog).getByRole("button", { name: "Return to Lobby" }),
    ).toBeTruthy();
    expect(screen.queryByText("Edited Later wins!")).toBeNull();
    expect(document.activeElement).toBe(within(dialog).getByRole("button"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("shows a guest the same authoritative winner and only the accessible waiting state", () => {
    renderGame(
      createGameSnapshot({
        category: "GUEST",
        localParticipantId: GAME_GUEST.id,
        phase: "FINISHED",
        outcome: { type: "VICTORY", winnerPlayerId: GAME_ADMIN.id },
      }),
    );
    expect(
      screen.getByRole("dialog", { name: "Avery Admin wins!" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Return to Lobby" }),
    ).toBeNull();
    expect(
      screen.getByText(
        "Waiting for the administrator to return everyone to the lobby.",
      ),
    ).toBeTruthy();
  });

  it("separates administrator and guest technical-draw diagnostics", () => {
    const admin = createGameSnapshot({
      phase: "FINISHED",
      outcome: { type: "TECHNICAL_DRAW" },
      technicalDiagnostic: {
        code: "CASCADE_CYCLE_DETECTED",
        diagnosticId: "diagnostic-draw-1",
      },
    });
    const view = renderGame(admin);
    expect(screen.getByRole("dialog", { name: "Technical draw" })).toBeTruthy();
    expect(
      screen.getByText("This cascade entered a repeating loop."),
    ).toBeTruthy();
    expect(screen.getByText("CASCADE_CYCLE_DETECTED")).toBeTruthy();
    expect(screen.getByText("diagnostic-draw-1")).toBeTruthy();

    view.rerender(
      <GameInterface
        snapshot={createGameSnapshot({
          category: "GUEST",
          localParticipantId: GAME_GUEST.id,
          phase: "FINISHED",
          outcome: { type: "TECHNICAL_DRAW" },
        })}
        connectionState="CONNECTED"
        synchronizationState="SYNCHRONIZED"
        lastActionResult={null}
        sendAction={() => true}
      />,
    );
    expect(screen.getByText("Technical draw")).toBeTruthy();
    expect(screen.queryByText("CASCADE_CYCLE_DETECTED")).toBeNull();
    expect(screen.queryByText("diagnostic-draw-1")).toBeNull();
  });

  it("shows the exact technical-error text and keeps guest diagnostics absent", () => {
    renderGame(
      createGameSnapshot({
        category: "GUEST",
        localParticipantId: GAME_GUEST.id,
        phase: "FINISHED",
        outcome: { type: "TECHNICAL_ERROR" },
      }),
    );
    expect(
      screen.getByRole("dialog", {
        name: "The match was halted because of a technical error.",
      }),
    ).toBeTruthy();
    expect(screen.queryByText(/diagnostic/iu)).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Return to Lobby" }),
    ).toBeNull();
    expect(
      screen
        .getAllByRole("button")
        .every((button) => button.hasAttribute("disabled")),
    ).toBe(true);
  });

  it("keeps Return to Lobby authority for an eliminated administrator", () => {
    const sourceMatch = createGameSnapshot().match;
    if (sourceMatch === null) {
      throw new Error("Expected match fixture.");
    }
    const players = sourceMatch.players.map((player) =>
      player.participantId === GAME_ADMIN.id
        ? { ...player, eliminated: true }
        : player,
    );
    renderGame(
      createGameSnapshot({
        phase: "FINISHED",
        players,
        outcome: { type: "VICTORY", winnerPlayerId: GAME_GUEST.id },
      }),
    );
    expect(screen.getByText("Blair Guest wins!")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Return to Lobby" }),
    ).toBeTruthy();
  });
});

describe("Return to Lobby action lifecycle", () => {
  it("sends one authoritative scoped action without optimistic clearing and permits retry after rejection", () => {
    const sent: ClientAction[] = [];
    const sendAction = (action: ClientAction): boolean => {
      sent.push(action);
      return true;
    };
    const snapshot = createGameSnapshot({ phase: "FINISHED" });
    const view = renderGame(snapshot, { sendAction });
    const button = screen.getByRole("button", { name: "Return to Lobby" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      protocolVersion: PROTOCOL_VERSION,
      type: "ADMIN_RETURN_TO_LOBBY",
      payload: {
        matchId: snapshot.match?.matchId,
        turnNumber: snapshot.match?.turnNumber,
      },
    });
    const first = sent[0];
    if (first?.type !== "ADMIN_RETURN_TO_LOBBY") {
      throw new Error("Expected Return to Lobby action.");
    }
    expect(screen.getByText("Avery Admin wins!")).toBeTruthy();
    expect(document.querySelectorAll("[data-game-cell]")).toHaveLength(66);

    view.rerender(
      <GameInterface
        snapshot={snapshot}
        connectionState="CONNECTED"
        synchronizationState="SYNCHRONIZED"
        lastActionResult={{
          protocolVersion: PROTOCOL_VERSION,
          type: "ACTION_REJECTED",
          roomRevision: snapshot.lobby.roomRevision,
          matchId: snapshot.match?.matchId ?? null,
          payload: {
            clientActionId: first.payload.clientActionId,
            actionType: "ADMIN_RETURN_TO_LOBBY",
            code: "STALE_TURN_NUMBER",
          },
        }}
        sendAction={sendAction}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Return to Lobby" }));
    expect(sent).toHaveLength(2);
    const second = sent[1];
    expect(second?.type).toBe("ADMIN_RETURN_TO_LOBBY");
    if (second?.type === "ADMIN_RETURN_TO_LOBBY") {
      expect(second.payload.clientActionId).not.toBe(
        first.payload.clientActionId,
      );
    }
  });

  it("is disabled while the snapshot is unsynchronized", () => {
    render(
      <GameInterface
        snapshot={createGameSnapshot({ phase: "FINISHED" })}
        connectionState="CONNECTED"
        synchronizationState="RECOVERING_GAP"
        lastActionResult={null}
        sendAction={() => true}
      />,
    );
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Return to Lobby" })
        .disabled,
    ).toBe(true);
  });
});

describe("running-match admission controls", () => {
  it("sends one authoritative approval without optimistically removing the request", () => {
    const sent: ClientAction[] = [];
    renderGame(createGameSnapshot(), {
      sendAction(action) {
        sent.push(action);
        return true;
      },
    });
    expect(
      screen.getByRole("heading", { name: "Pending admission requests" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      protocolVersion: PROTOCOL_VERSION,
      type: "ADMIN_ACCEPT_REQUEST",
      payload: { pendingAdmissionId: "pending-not-a-spectator" },
    });
    expect(screen.getByText("Pending Person")).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Accept" })
        .disabled,
    ).toBe(true);
  });

  it("does not disclose administrator admission controls to guests", () => {
    renderGame(
      createGameSnapshot({
        category: "GUEST",
        localParticipantId: GAME_GUEST.id,
      }),
    );
    expect(screen.queryByText("Pending Person")).toBeNull();
    expect(screen.queryByRole("button", { name: "Accept" })).toBeNull();
  });
});

describe("administrator hold and exceptional animation integration", () => {
  it("updates at one-second precision in a non-live region and cleans up its interval", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const view = render(<AdminHoldStatus expiresAt={1_061_000} />);
    const region = screen.getByText("1:01").closest("[aria-live]");
    expect(region?.getAttribute("aria-live")).toBe("off");
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(screen.getByText("1:00")).toBeTruthy();
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses the authoritative hold expiry, disables input, clamps at zero, and sends no action", () => {
    const sendAction = vi.fn(() => true);
    const expiresAt = 2_000_000;
    const view = renderGame(
      createGameSnapshot({
        adminConnected: false,
        adminHoldExpiresAt: expiresAt,
      }),
      { sendAction, holdNowOverride: expiresAt - 179_000 },
    );
    expect(screen.getByText("2:59")).toBeTruthy();
    expect(
      screen.getByText(
        "Game paused — waiting for the administrator to reconnect.",
      ),
    ).toBeTruthy();
    expect(
      screen
        .getAllByRole<HTMLButtonElement>("button")
        .filter((button) => button.hasAttribute("data-game-cell"))
        .every((button) => button.disabled),
    ).toBe(true);

    view.rerender(
      <GameInterface
        snapshot={createGameSnapshot({
          category: "GUEST",
          localParticipantId: GAME_GUEST.id,
          adminConnected: false,
          adminHoldExpiresAt: expiresAt,
        })}
        connectionState="CONNECTED"
        synchronizationState="SYNCHRONIZED"
        lastActionResult={null}
        holdNowOverride={expiresAt}
        sendAction={sendAction}
      />,
    );
    expect(
      screen.getByText(
        "Waiting for the server to return the room to the lobby…",
      ),
    ).toBeTruthy();
    expect(sendAction).not.toHaveBeenCalled();
  });

  it("waits for a normal decisive presentation before showing victory", async () => {
    vi.useFakeTimers();
    const running = createGameSnapshot({
      substate: "RESOLVING_CASCADE",
      roomRevision: 30,
    });
    const input = moveInput(running);
    const view = renderGame(running, { movePresentation: input });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(55);
    });
    expect(
      document.querySelectorAll(".cascade-traveller").length,
    ).toBeGreaterThan(0);

    view.rerender(
      <GameInterface
        snapshot={createGameSnapshot({
          phase: "FINISHED",
          roomRevision: 30,
          outcome: { type: "VICTORY", winnerPlayerId: GAME_GUEST.id },
        })}
        connectionState="CONNECTED"
        synchronizationState="SYNCHRONIZED"
        lastActionResult={null}
        movePresentation={input}
        sendAction={() => true}
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(
      screen.getByRole("dialog", { name: "Blair Guest wins!" }),
    ).toBeTruthy();
  });

  it("cancels travellers for a technical finish", async () => {
    vi.useFakeTimers();
    const running = createGameSnapshot({
      substate: "RESOLVING_CASCADE",
      roomRevision: 30,
    });
    const input = moveInput(running);
    const view = renderGame(running, { movePresentation: input });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(55);
    });
    expect(
      document.querySelectorAll(".cascade-traveller").length,
    ).toBeGreaterThan(0);

    view.rerender(
      <GameInterface
        snapshot={createGameSnapshot({
          phase: "FINISHED",
          roomRevision: 31,
          outcome: { type: "TECHNICAL_ERROR" },
          technicalDiagnostic: {
            code: "CASCADE_SAFETY_LIMIT_EXCEEDED",
            diagnosticId: "diagnostic-error-1",
          },
        })}
        connectionState="CONNECTED"
        synchronizationState="SYNCHRONIZED"
        lastActionResult={null}
        movePresentation={input}
        sendAction={() => true}
      />,
    );
    expect(document.querySelectorAll(".cascade-traveller")).toHaveLength(0);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

function moveInput(
  snapshot: ReturnType<typeof createGameSnapshot>,
): MovePresentationInput {
  if (snapshot.match === null) {
    throw new Error("Expected match fixture.");
  }
  const finalBoard = createGameBoard();
  return {
    event: {
      protocolVersion: PROTOCOL_VERSION,
      type: "MOVE_RESOLUTION",
      roomRevision: snapshot.lobby.roomRevision,
      matchId: snapshot.match.matchId,
      payload: {
        moveId: "milestone-8-move",
        actingParticipantId: GAME_ADMIN.id,
        turnNumber: snapshot.match.turnNumber,
        waves: [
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
            resultingBoardSnapshot: finalBoard,
            eliminatedPlayerIds: [],
            decisiveWinnerPlayerId: null,
          },
        ],
        match: { ...snapshot.match, board: finalBoard },
      },
    },
    startingBoard: snapshot.match.board,
    matchId: snapshot.match.matchId,
    roomRevision: snapshot.lobby.roomRevision,
    localSequence: 1,
  };
}
