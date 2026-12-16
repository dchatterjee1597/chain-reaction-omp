import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AdminDashboard,
  AdminLoginView,
} from "../../src/client/admin/admin-view";
import type { SessionSummary } from "../../src/client/api/types";
import {
  GenericUnavailableInvitation,
  JoinView,
} from "../../src/client/join/join-view";
import { LandingPage, NotFoundPage } from "../../src/client/views/static-pages";
import { createAdminSession, createGuestSession } from "./fixtures";

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

type CapturedRequest = Readonly<{ path: string; init: RequestInit }>;

function requestPath(input: RequestInfo | URL): string {
  return typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
}

function mockFetch(response: Response): CapturedRequest[] {
  const requests: CapturedRequest[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ path: requestPath(input), init: init ?? {} });
      return Promise.resolve(response.clone());
    }),
  );
  return requests;
}

function containingForm(element: HTMLElement): HTMLFormElement {
  const form = element.closest("form");
  if (form === null) {
    throw new Error("Expected the control to belong to a form.");
  }
  return form;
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

describe("landing and administrator views", () => {
  it("renders the public landing and themed not-found views", () => {
    const landing = render(<LandingPage />);
    expect(
      screen.getByRole("heading", { name: "Chain Reaction" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "Administrator entry" }),
    ).toHaveProperty("pathname", "/admin");
    expect(screen.getByRole("link", { name: "Public rooms" })).toHaveProperty(
      "hash",
      "#rooms",
    );
    expect(screen.getByRole("link", { name: "Single player" })).toHaveProperty(
      "hash",
      "#solo",
    );
    landing.unmount();

    render(<NotFoundPage />);
    expect(
      screen.getByRole("heading", { name: "Page not found" }),
    ).toBeTruthy();
  });

  it("provides an accessible show/hide login form and generic failure", async () => {
    const requests = mockFetch(
      jsonResponse({ error: "Authentication failed" }, 401),
    );
    render(<AdminLoginView onAuthenticated={vi.fn()} />);
    const passphrase = screen.getByLabelText("Administrator passphrase");
    expect(passphrase).toHaveProperty("type", "password");
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(passphrase).toHaveProperty("type", "text");
    fireEvent.change(passphrase, { target: { value: "A".repeat(43) } });
    fireEvent.submit(containingForm(passphrase));
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Signing in…" })
        .disabled,
    ).toBe(true);
    expect(
      await screen.findByText("Administrator sign-in failed."),
    ).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/wrong|hash|secret/iu);

    fireEvent.click(screen.getByRole("button", { name: "Retry sign-in" }));
    await waitFor(() => {
      expect(requests).toHaveLength(2);
    });
    const firstAttempt = parseRequestBody(requests[0]?.init ?? {});
    const retryAttempt = parseRequestBody(requests[1]?.init ?? {});
    expect(retryAttempt.clientActionId).toBe(firstAttempt.clientActionId);
  });

  it("presents login rate limiting without exposing counters", async () => {
    mockFetch(
      jsonResponse({ error: "Authentication failed" }, 429, {
        "Retry-After": "900",
      }),
    );
    render(<AdminLoginView onAuthenticated={vi.fn()} />);
    const input = screen.getByLabelText("Administrator passphrase");
    fireEvent.change(input, { target: { value: "B".repeat(43) } });
    fireEvent.submit(containingForm(input));
    expect(
      await screen.findByText(
        "Administrator sign-in is temporarily unavailable.",
      ),
    ).toBeTruthy();
    expect(screen.getByText(/15 minutes/iu)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/attempt|counter/iu);
  });

  it("restores the administrator summary and logs out with an action ID", async () => {
    const requests = mockFetch(
      jsonResponse({ status: "ok", roomRevision: 10 }),
    );
    const refresh = vi.fn();
    render(
      <AdminDashboard session={createAdminSession()} onRefresh={refresh} />,
    );
    expect(screen.getByText("Welcome, Admin Example")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    await waitFor(() => {
      expect(refresh).toHaveBeenCalledOnce();
    });
    expect(requests[0]?.path).toBe("/api/admin/logout");
    const body = parseRequestBody(requests[0]?.init ?? {});
    expect(typeof body.clientActionId).toBe("string");
  });
});

describe("guest admission states", () => {
  it("renders a valid invitation admission form", () => {
    const session: SessionSummary = {
      category: "INVITATION_ACCESS",
      expiresAt: Date.now() + 60_000,
      hostAvailable: true,
      roomFull: false,
    };
    render(<JoinView session={session} onRefresh={vi.fn()} />);
    expect(
      screen.getByRole("heading", { name: "Request admission" }),
    ).toBeTruthy();
    expect(screen.getByLabelText("Username")).toBeTruthy();
  });

  it.each([
    [
      {
        category: "INVITATION_ACCESS",
        expiresAt: Date.now() + 60_000,
        hostAvailable: false,
        roomFull: false,
      } as const,
      "The host is offline",
    ],
    [
      {
        category: "INVITATION_ACCESS",
        expiresAt: Date.now() + 60_000,
        hostAvailable: true,
        roomFull: true,
      } as const,
      "The room is full",
    ],
  ])("renders invitation availability state %s", (session, title) => {
    render(<JoinView session={session} onRefresh={vi.fn()} />);
    expect(screen.getByRole("heading", { name: title })).toBeTruthy();
    expect(screen.queryByLabelText("Username")).toBeNull();
  });

  it("renders the exact generic unavailable invitation without room data", () => {
    render(<GenericUnavailableInvitation />);
    expect(
      screen.getByRole("heading", { name: "Invitation unavailable" }),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Username")).toBeNull();
    expect(document.body.textContent).not.toMatch(
      /host|capacity|roster|revision/iu,
    );
  });

  it("restores pending, denied, and approved guest states", () => {
    const pending: SessionSummary = {
      category: "PENDING_ADMISSION",
      requestId: "pending",
      proposedUsername: "Pending Example",
      expiresAt: Date.now() + 60_000,
    };
    const denied: SessionSummary = {
      category: "DENIED_ADMISSION",
      retryAfterSeconds: 120,
    };
    const pendingView = render(
      <JoinView session={pending} onRefresh={vi.fn()} />,
    );
    expect(screen.getByText(/Pending Example/iu)).toBeTruthy();
    pendingView.unmount();
    const deniedView = render(
      <JoinView session={denied} onRefresh={vi.fn()} />,
    );
    expect(
      screen.getByRole("heading", { name: "Request not approved" }),
    ).toBeTruthy();
    expect(screen.getByText(/2 minutes/iu)).toBeTruthy();
    deniedView.unmount();
    render(<JoinView session={createGuestSession()} onRefresh={vi.fn()} />);
    expect(screen.getByText("Hello, Guest Example")).toBeTruthy();
  });
});
