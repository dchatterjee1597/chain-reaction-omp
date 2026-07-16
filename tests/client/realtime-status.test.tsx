import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { RealtimeStatus } from "../../src/client/components/status";

describe("realtime connection presentation", () => {
  it("shows the exact duplicate-tab message", () => {
    render(<RealtimeStatus state="DUPLICATE_TAB" onRetry={() => undefined} />);
    expect(
      screen.getByText("This game session is already open in another tab."),
    ).toBeTruthy();
  });

  it("offers a manual retry after bounded automatic attempts", () => {
    const retry = vi.fn();
    render(<RealtimeStatus state="RETRY_REQUIRED" onRetry={retry} />);
    fireEvent.click(screen.getByRole("button", { name: "Retry connection" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it.each([
    ["CONNECTING" as const, "Connecting…"],
    ["CONNECTED" as const, "Connected"],
    ["RECONNECTING" as const, "Reconnecting…"],
    ["SESSION_INVALIDATED" as const, "Session invalidated"],
    ["PROTOCOL_MISMATCH" as const, "Protocol update required"],
  ])("renders %s", (state, text) => {
    render(<RealtimeStatus state={state} onRetry={() => undefined} />);
    expect(screen.getByText(text, { exact: false })).toBeTruthy();
  });
});
