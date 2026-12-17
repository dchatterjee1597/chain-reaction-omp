import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "../../src/client/App";
import type { SessionSummary } from "../../src/client/api/types";
import type { SessionState } from "../../src/client/hooks/use-session";
import type {
  AdministratorSnapshot,
  GuestSnapshot,
} from "../../src/shared/protocol";
import {
  createAdminSession,
  createGuestSession,
  createLobby,
} from "./fixtures";
import { createGameSnapshot } from "./game-fixtures";

let currentState: SessionState;

vi.mock("../../src/client/hooks/use-session", () => ({
  useSession: () => currentState,
}));

function state(
  session: SessionSummary,
  realtimeSnapshot: SessionState["realtimeSnapshot"] = null,
): SessionState {
  return {
    session,
    realtimeSnapshot,
    lastActionResult: null,
    loading: false,
    refreshError: false,
    connectionState: "CONNECTED",
    synchronizationState: "SYNCHRONIZED",
    mutableControlsDisabled: false,
    refresh: vi.fn(),
    retryConnection: vi.fn(),
    sendRealtimeAction: vi.fn(() => true),
  };
}

function adminSessionFromSnapshot(
  snapshot: AdministratorSnapshot,
): Extract<SessionSummary, { category: "ADMIN" }> {
  return {
    category: "ADMIN",
    participant: snapshot.participant,
    phase: snapshot.lobby.phase,
    roomRevision: snapshot.lobby.roomRevision,
    roster: snapshot.lobby.roster,
    lobby: snapshot.lobby,
    pendingAdmissions: snapshot.pendingAdmissions,
  };
}

function guestSessionFromSnapshot(
  snapshot: GuestSnapshot,
): Extract<SessionSummary, { category: "GUEST" }> {
  return {
    category: "GUEST",
    participant: snapshot.participant,
    phase: snapshot.lobby.phase,
    roomRevision: snapshot.lobby.roomRevision,
    lobby: snapshot.lobby,
  };
}

beforeEach(() => {
  window.history.pushState({}, "", "/private-host");
  currentState = state({ category: "UNAUTHENTICATED" });
});

describe("authenticated game routing", () => {
  it("does not fabricate a board from an HTTP RUNNING bootstrap and installs the first full snapshot", () => {
    const running = createGameSnapshot() as AdministratorSnapshot;
    currentState = state(adminSessionFromSnapshot(running));
    const view = render(<App />);
    expect(screen.getByText("Synchronizing the game")).toBeTruthy();
    expect(view.container.querySelectorAll("[data-game-cell]")).toHaveLength(0);

    currentState = state(adminSessionFromSnapshot(running), running);
    view.rerender(<App />);
    expect(view.container.querySelectorAll("[data-game-cell]")).toHaveLength(
      66,
    );

    const lobbySession = createAdminSession(createLobby());
    const lobbySnapshot: AdministratorSnapshot = {
      category: "ADMIN",
      participant: lobbySession.participant,
      lobby: lobbySession.lobby,
      pendingAdmissions: lobbySession.pendingAdmissions,
      match: null,
      technicalDiagnostic: null,
    };
    currentState = state(lobbySession, lobbySnapshot);
    view.rerender(<App />);
    expect(view.container.querySelectorAll("[data-game-cell]")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Start Game" })).toBeTruthy();
  });

  it("renders administrator and guest games only from role-appropriate snapshots", () => {
    const admin = createGameSnapshot() as AdministratorSnapshot;
    currentState = state(adminSessionFromSnapshot(admin), admin);
    const view = render(<App />);
    expect(view.container.querySelectorAll("[data-game-cell]")).toHaveLength(
      66,
    );
    expect(screen.getByRole("button", { name: "End Game" })).toBeTruthy();

    window.history.pushState({}, "", "/join");
    const guest = createGameSnapshot({ category: "GUEST" }) as GuestSnapshot;
    currentState = state(guestSessionFromSnapshot(guest), guest);
    view.rerender(<App />);
    expect(view.container.querySelectorAll("[data-game-cell]")).toHaveLength(
      66,
    );
    expect(screen.queryByRole("button", { name: "End Game" })).toBeNull();

    currentState = state(guestSessionFromSnapshot(guest), admin);
    view.rerender(<App />);
    expect(screen.getByText("Synchronizing the game")).toBeTruthy();
    expect(view.container.querySelectorAll("[data-game-cell]")).toHaveLength(0);
  });

  it("never gives unauthenticated, invitation, or pending sessions a game interface", () => {
    window.history.pushState({}, "", "/join");
    const sessions: SessionSummary[] = [
      { category: "UNAUTHENTICATED" },
      {
        category: "INVITATION_ACCESS",
        expiresAt: Date.now() + 60_000,
        hostAvailable: true,
        roomFull: false,
      },
      {
        category: "PENDING_ADMISSION",
        requestId: "pending-1",
        proposedUsername: "Waiting Person",
        expiresAt: Date.now() + 60_000,
      },
    ];
    const view = render(<App />);
    for (const session of sessions) {
      currentState = state(session);
      view.rerender(<App />);
      expect(view.container.querySelectorAll("[data-game-cell]")).toHaveLength(
        0,
      );
    }
  });

  it("keeps the accepted lobby route unchanged", () => {
    window.history.pushState({}, "", "/join");
    const guest = createGuestSession();
    currentState = state(guest);
    render(<App />);
    expect(screen.getByRole("heading", { name: "Playing" })).toBeTruthy();
    expect(screen.queryByText("Synchronizing the game")).toBeNull();
  });
});
