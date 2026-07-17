import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  useReducedMotion,
  type MotionPreferenceSource,
} from "../../src/client/game/use-reduced-motion";

class MotionSource implements MotionPreferenceSource {
  matches = false;
  readonly listeners = new Set<() => void>();

  addEventListener(_type: "change", listener: () => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: "change", listener: () => void): void {
    this.listeners.delete(listener);
  }

  set(matches: boolean): void {
    this.matches = matches;
    for (const listener of this.listeners) listener();
  }
}

describe("reduced-motion preference", () => {
  it("detects the initial preference and responds to changes", () => {
    const source = new MotionSource();
    source.matches = true;
    const { result } = renderHook(() => useReducedMotion(undefined, source));
    expect(result.current).toBe(true);
    act(() => {
      source.set(false);
    });
    expect(result.current).toBe(false);
  });

  it("cleans up its media-query listener", () => {
    const source = new MotionSource();
    const remove = vi.spyOn(source, "removeEventListener");
    const view = renderHook(() => useReducedMotion(undefined, source));
    expect(source.listeners.size).toBe(1);
    view.unmount();
    expect(remove).toHaveBeenCalledOnce();
    expect(source.listeners.size).toBe(0);
  });

  it("supports a controlled preview/test override without a listener", () => {
    const source = new MotionSource();
    const { result, rerender } = renderHook(
      ({ override }: { override: boolean }) =>
        useReducedMotion(override, source),
      { initialProps: { override: false } },
    );
    expect(result.current).toBe(false);
    expect(source.listeners.size).toBe(0);
    rerender({ override: true });
    expect(result.current).toBe(true);
    expect(source.listeners.size).toBe(0);
  });
});
