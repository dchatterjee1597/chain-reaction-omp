import { describe, expect, it, vi } from "vitest";

import type { SessionSummary } from "../../src/client/api/types";
import {
  createSessionPoller,
  type VisibilitySource,
} from "../../src/client/transport/session-poller";

class TestVisibility implements VisibilitySource {
  hidden = false;
  private listener: (() => void) | null = null;

  addEventListener(_type: "visibilitychange", listener: () => void): void {
    this.listener = listener;
  }

  removeEventListener(_type: "visibilitychange", listener: () => void): void {
    if (this.listener === listener) {
      this.listener = null;
    }
  }

  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    this.listener?.();
  }
}

const UNAUTHENTICATED: SessionSummary = { category: "UNAUTHENTICATED" };

describe("temporary session polling transport", () => {
  it("never overlaps requests and coalesces an immediate refresh", async () => {
    vi.useFakeTimers();
    const visibility = new TestVisibility();
    const resolvers: ((value: SessionSummary) => void)[] = [];
    const load = vi.fn(
      () =>
        new Promise<SessionSummary>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const poller = createSessionPoller({
      load,
      onSession: vi.fn(),
      onError: vi.fn(),
      visibility,
      intervalMs: 5_000,
    });
    expect(load).toHaveBeenCalledTimes(1);
    poller.refresh();
    poller.refresh();
    expect(load).toHaveBeenCalledTimes(1);
    resolvers[0]?.(UNAUTHENTICATED);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(2);
    poller.stop();
    vi.useRealTimers();
  });

  it("pauses while hidden and resumes immediately when visible", async () => {
    vi.useFakeTimers();
    const visibility = new TestVisibility();
    const load = vi.fn(() => Promise.resolve(UNAUTHENTICATED));
    const poller = createSessionPoller({
      load,
      onSession: vi.fn(),
      onError: vi.fn(),
      visibility,
      intervalMs: 5_000,
    });
    await Promise.resolve();
    visibility.setHidden(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(load).toHaveBeenCalledTimes(1);
    visibility.setHidden(false);
    expect(load).toHaveBeenCalledTimes(2);
    poller.stop();
    vi.useRealTimers();
  });

  it("aborts and removes its listener on stop", () => {
    const visibility = new TestVisibility();
    const capturedSignals: AbortSignal[] = [];
    const poller = createSessionPoller({
      load(signal) {
        capturedSignals.push(signal);
        return new Promise(() => undefined);
      },
      onSession: vi.fn(),
      onError: vi.fn(),
      visibility,
    });
    poller.stop();
    expect(capturedSignals[0]?.aborted).toBe(true);
    visibility.setHidden(false);
  });
});
