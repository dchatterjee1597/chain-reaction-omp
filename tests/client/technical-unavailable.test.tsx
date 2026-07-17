import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TechnicalUnavailablePage } from "../../src/client/views/static-pages";

describe("safe technical-unavailable presentation", () => {
  it("shows administrator-safe labels and only Retry and Reload actions", () => {
    const retry = vi.fn();
    const reload = vi.fn();
    render(
      <TechnicalUnavailablePage
        session={{
          category: "TECHNICAL_UNAVAILABLE",
          code: "PERSISTED_STATE_INVALID",
          diagnosticId: "diagnostic-admin-1",
        }}
        onRetry={retry}
        onReload={reload}
      />,
    );
    expect(
      screen.getByRole("heading", {
        name: "The private room is temporarily unavailable.",
      }),
    ).toBeTruthy();
    expect(screen.getByText("No game action was applied.")).toBeTruthy();
    expect(screen.getByText("Safe error code")).toBeTruthy();
    expect(screen.getByText("PERSISTED_STATE_INVALID")).toBeTruthy();
    expect(screen.getByText("Diagnostic ID")).toBeTruthy();
    expect(screen.getByText("diagnostic-admin-1")).toBeTruthy();
    expect(screen.queryByText("Return to Lobby")).toBeNull();
    expect(screen.queryByText("Continue")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(retry).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("keeps the generic form free of codes and diagnostic identifiers", () => {
    const { container } = render(
      <TechnicalUnavailablePage
        session={{ category: "TECHNICAL_UNAVAILABLE" }}
        onRetry={() => undefined}
        onReload={() => undefined}
      />,
    );
    expect(container.textContent).not.toMatch(
      /PERSISTED_STATE_INVALID|diagnostic-admin-1/iu,
    );
    expect(screen.queryByText("Safe error code")).toBeNull();
    expect(screen.queryByText("Diagnostic ID")).toBeNull();
  });
});
