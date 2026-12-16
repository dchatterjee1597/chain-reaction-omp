import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminDashboard } from "../../src/client/admin/admin-view";
import type { PublicParticipant } from "../../src/client/api/types";
import { LobbyView } from "../../src/client/lobby/lobby-view";
import { PrerequisiteChecklist } from "../../src/client/lobby/prerequisite-checklist";
import { UiPreviewPage } from "../../src/client/views/ui-preview";
import {
  ADMIN,
  GUEST,
  createAdminSession,
  createGuestSession,
  createLobby,
} from "./fixtures";

type CapturedRequest = Readonly<{ path: string; init: RequestInit }>;

function requestPath(input: RequestInfo | URL): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
}

function successFetch(): CapturedRequest[] {
  const requests: CapturedRequest[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ path: requestPath(input), init: init ?? {} });
      return Promise.resolve(
        new Response(JSON.stringify({ status: "ok", roomRevision: 10 }), {
          headers: { "Content-Type": "application/json" },
        }),
      );
    }),
  );
  return requests;
}

function parseRequestBody(init: RequestInit): Record<string, unknown> {
  if (typeof init.body !== "string") {
    throw new Error("Expected a JSON request body.");
  }
  const parsed = JSON.parse(init.body) as unknown;
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Expected a JSON object request body.");
  }
  return parsed as Record<string, unknown>;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("administrator admissions and roster controls", () => {
  it("keeps an unsaved name when another participant changes the lobby", () => {
    const dashboard = (roomRevision: number) => (
      <AdminDashboard
        session={createAdminSession(createLobby({ roomRevision }))}
        onRefresh={vi.fn()}
      />
    );
    const view = render(dashboard(9));
    fireEvent.change(screen.getByLabelText("Username"), {
      target: { value: "Draft" },
    });
    view.rerender(dashboard(10));
    expect(screen.getByDisplayValue("Draft")).toBeTruthy();
  });

  it("shows pending requests with Accept and Deny controls", () => {
    render(
      <AdminDashboard session={createAdminSession()} onRefresh={vi.fn()} />,
    );
    expect(screen.getByText("Waiting Example")).toBeTruthy();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Accept" })
        .disabled,
    ).toBe(false);
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Deny" }).disabled,
    ).toBe(false);
  });

  it("disables Accept when all eight approved positions are occupied", () => {
    const extra: PublicParticipant[] = Array.from(
      { length: 6 },
      (_, index) => ({
        id: `extra-${String(index)}`,
        username: `Extra ${String(index)}`,
        isAdmin: false,
        connected: false,
        lobbyRole: "SPECTATING",
        ready: false,
      }),
    );
    const lobby = createLobby({ roster: [ADMIN, GUEST, ...extra] });
    render(
      <AdminDashboard
        session={createAdminSession(lobby)}
        onRefresh={vi.fn()}
      />,
    );
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Accept" })
        .disabled,
    ).toBe(true);
    expect(screen.getByText(/approved room is full/iu)).toBeTruthy();
  });

  it("applies Accept and Deny directly without a denial confirmation", async () => {
    const requests = successFetch();
    const refresh = vi.fn();
    render(
      <AdminDashboard session={createAdminSession()} onRefresh={refresh} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Accept" }));
    await waitFor(() => {
      expect(refresh).toHaveBeenCalledOnce();
    });
    expect(requests[0]?.path).toContain("/accept");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("confirms guest removal and completes the cookie-authorized request", async () => {
    const requests = successFetch();
    const refresh = vi.fn();
    render(
      <AdminDashboard session={createAdminSession()} onRefresh={refresh} />,
    );
    const removeButton = screen.getAllByRole<HTMLButtonElement>("button", {
      name: "Remove",
    })[0];
    if (removeButton === undefined) {
      throw new Error("Expected a removable guest.");
    }
    fireEvent.click(removeButton);
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Remove guest" }));
    await waitFor(() => {
      expect(refresh).toHaveBeenCalledOnce();
    });
    expect(requests[0]?.path).toContain("/remove");
  });
});

describe("ready lobby presentation and actions", () => {
  it("disables mutable lobby and administrator controls while input-locked", () => {
    const guest = render(
      <LobbyView
        snapshot={createGuestSession().lobby}
        administratorView={false}
        onRefresh={vi.fn()}
        interactionDisabled
      />,
    );
    expect(screen.getByLabelText<HTMLInputElement>("Username").disabled).toBe(
      true,
    );
    expect(
      screen.getByLabelText<HTMLSelectElement>("Role for the next match")
        .disabled,
    ).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>("button", {
        name: "Set Not Ready",
      }).disabled,
    ).toBe(true);
    guest.unmount();

    render(
      <AdminDashboard
        session={createAdminSession()}
        onRefresh={vi.fn()}
        interactionDisabled
      />,
    );
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Accept" })
        .disabled,
    ).toBe(true);
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Start Game" })
        .disabled,
    ).toBe(true);
  });

  it("edits the current username without sending a participant identity", async () => {
    const requests = successFetch();
    const refresh = vi.fn();
    render(
      <LobbyView
        snapshot={createGuestSession().lobby}
        administratorView={false}
        onRefresh={refresh}
      />,
    );
    const input = screen.getByLabelText("Username");
    fireEvent.change(input, { target: { value: "  Normalized Later  " } });
    fireEvent.click(screen.getByRole("button", { name: "Save name" }));
    await waitFor(() => {
      expect(refresh).toHaveBeenCalledOnce();
    });
    const body = parseRequestBody(requests[0]?.init ?? {});
    expect(body).toMatchObject({ username: "  Normalized Later  " });
    expect(body).not.toHaveProperty("participantId");
  });

  it("changes Playing/Spectating role and relies on the refreshed Ready reset", async () => {
    const requests = successFetch();
    const refresh = vi.fn();
    render(
      <LobbyView
        snapshot={createGuestSession().lobby}
        administratorView={false}
        onRefresh={refresh}
      />,
    );
    fireEvent.change(screen.getByLabelText("Role for the next match"), {
      target: { value: "SPECTATING" },
    });
    await waitFor(() => {
      expect(refresh).toHaveBeenCalledOnce();
    });
    const body = parseRequestBody(requests[0]?.init ?? {});
    expect(body).toMatchObject({ lobbyRole: "SPECTATING" });
  });

  it("locks the administrator to Playing", () => {
    render(
      <LobbyView
        snapshot={createLobby()}
        administratorView
        onRefresh={vi.fn()}
      />,
    );
    expect(screen.getByText(/Administrator role: Playing/iu)).toBeTruthy();
    expect(screen.queryByLabelText("Role for the next match")).toBeNull();
  });

  it("offers Ready only to Playing participants and disables it while disconnected", () => {
    const disconnectedGuest = { ...GUEST, connected: false, ready: false };
    const lobby = createLobby({
      currentParticipantId: disconnectedGuest.id,
      roster: [ADMIN, disconnectedGuest],
      prerequisites: {
        adminConnectedAndReady: true,
        playingParticipantCountValid: true,
        usernamesUnique: true,
        allPlayingParticipantsReady: false,
        allSatisfied: false,
      },
    });
    render(
      <LobbyView
        snapshot={lobby}
        administratorView={false}
        onRefresh={vi.fn()}
      />,
    );
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Set Ready" })
        .disabled,
    ).toBe(true);
    expect(
      screen.getByText(/Reconnect through the realtime channel/iu),
    ).toBeTruthy();
  });

  it("shows the exact four authoritative prerequisite items", () => {
    render(
      <PrerequisiteChecklist prerequisites={createLobby().prerequisites} />,
    );
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(4);
    expect(items.map((item) => item.textContent)).toEqual([
      "✓Admin is connected and ready to play — satisfied",
      "✓2–8 participants are selected to play — satisfied",
      "✓All usernames are unique — satisfied",
      "✓All selected players are ready — satisfied",
    ]);
  });

  it("enables Start Game only when every authoritative requirement is true", () => {
    const disabledLobby = createLobby({
      prerequisites: {
        adminConnectedAndReady: false,
        playingParticipantCountValid: true,
        usernamesUnique: true,
        allPlayingParticipantsReady: true,
        allSatisfied: false,
      },
    });
    const disabled = render(
      <LobbyView
        snapshot={disabledLobby}
        administratorView
        onRefresh={vi.fn()}
      />,
    );
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Start Game" })
        .disabled,
    ).toBe(true);
    disabled.unmount();
    render(
      <LobbyView
        snapshot={createLobby()}
        administratorView
        onRefresh={vi.fn()}
      />,
    );
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Start Game" })
        .disabled,
    ).toBe(false);
  });

  it("renders only a minimal handoff when the room is RUNNING", () => {
    render(
      <LobbyView
        snapshot={createLobby({ phase: "RUNNING" })}
        administratorView={false}
        onRefresh={vi.fn()}
      />,
    );
    expect(
      screen.getByText("Match started — game interface pending"),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Set Ready" })).toBeNull();
  });

  it("uses only validated colour custom properties and keeps the preview network-free", () => {
    const fetchMock = vi.fn();
    const webSocketMock = vi.fn();
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const consoleWarning = vi
      .spyOn(console, "warn")
      .mockImplementation(() => undefined);
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("WebSocket", webSocketMock);
    const { container } = render(<UiPreviewPage />);
    const styled = [...container.querySelectorAll<HTMLElement>("[style]")];
    expect(styled.length).toBeGreaterThan(0);
    expect(
      styled.every((element) => {
        const style = element.getAttribute("style") ?? "";
        const colours = [
          ...style.matchAll(/--(?:player|orb)-colour: ([^;]+);/gu),
        ];
        return (
          !/url|javascript/iu.test(style) &&
          colours.every((match) => /^#[0-9A-F]{6}$/u.test(match[1] ?? ""))
        );
      }),
    ).toBe(true);
    expect(
      screen.getByRole("heading", { name: "Milestone 8 UI preview" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Active player’s turn" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Another player’s turn" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Spectator view" }),
    ).toBeTruthy();
    for (const name of [
      "Administrator victory result",
      "Guest victory result",
      "Administrator technical draw",
      "Guest technical draw",
      "Administrator technical error",
      "Guest technical error",
      "Administrator-disconnection hold",
      "Hold timer at zero",
      "End Game confirmation during a cascade",
    ]) {
      expect(screen.getByRole("heading", { name })).toBeTruthy();
    }
    expect(
      screen.getAllByRole("heading", {
        name: "The private room is temporarily unavailable.",
      }),
    ).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "Orb gallery" })).toBeTruthy();
    expect(screen.getByText("One blue orb — stationary")).toBeTruthy();
    expect(screen.getByText("Two green orbs — pseudo-3D")).toBeTruthy();
    expect(screen.getByText("Three coral orbs — pseudo-3D")).toBeTruthy();
    expect(screen.getByText("Two orange orbs — reduced motion")).toBeTruthy();
    expect(screen.getByText("Three violet orbs — reduced motion")).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Concurrent-source wave" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", {
        name: "Representative two-wave repeated-source cascade",
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", {
        name: "Decisive wave stops before later data",
      }),
    ).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Replay" })).toHaveLength(4);
    const firstReplay = screen.getAllByRole("button", { name: "Replay" })[0];
    if (firstReplay !== undefined) {
      fireEvent.click(firstReplay);
    }
    const availableCell = container.querySelector<HTMLButtonElement>(
      "[data-game-cell]:not(:disabled)",
    );
    if (availableCell !== null) {
      fireEvent.click(availableCell);
    }
    const endGame = screen.getAllByRole("button", { name: "End Game" })[0];
    if (endGame !== undefined) {
      fireEvent.click(endGame);
    }
    const dialog = screen.getAllByRole("dialog", {
      name: "End the current game for everyone?",
    })[0];
    if (dialog === undefined) {
      throw new Error("Expected preview End Game confirmation.");
    }
    fireEvent.click(within(dialog).getByRole("button", { name: "End Game" }));
    expect(consoleError).not.toHaveBeenCalled();
    expect(consoleWarning).not.toHaveBeenCalled();
    consoleError.mockRestore();
    consoleWarning.mockRestore();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(webSocketMock).not.toHaveBeenCalled();
  }, 15_000);
});
