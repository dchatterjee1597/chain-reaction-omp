import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { OrbFormation } from "../../src/client/game/orb-formation";

const ORB_STYLES = readFileSync(
  resolve(process.cwd(), "src/client/styles/app.css"),
  "utf8",
);

function motionWrappers(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>("[data-orb-motion]")];
}

function motionConfiguration(wrapper: HTMLElement): string {
  return [
    wrapper.dataset.motionPath,
    wrapper.dataset.cycleMs,
    wrapper.dataset.phaseOffsetMs,
  ].join(":");
}

describe("orb formations", () => {
  it("renders one stationary centered sphere without a motion wrapper", () => {
    const { container } = render(<OrbFormation count={1} colour="#3B82F6" />);
    expect(container.querySelectorAll(".orb-sphere")).toHaveLength(1);
    expect(container.querySelector(".orb-formation--one")).not.toBeNull();
    expect(motionWrappers(container)).toHaveLength(0);
    expect(container.querySelector("[data-motion-model]")).toBeNull();
  });

  it("renders two independently configured sphere-level motion wrappers", () => {
    const { container } = render(<OrbFormation count={2} colour="#22C55E" />);
    const wrappers = motionWrappers(container);
    expect(container.querySelector(".orb-formation--two")).not.toBeNull();
    expect(
      container
        .querySelector(".orb-formation--two")
        ?.getAttribute("data-motion-model"),
    ).toBe("independent-pseudo-3d");
    expect(wrappers).toHaveLength(2);
    expect(
      wrappers.every(
        (wrapper) => wrapper.querySelectorAll(".orb-sphere").length === 1,
      ),
    ).toBe(true);
    expect(new Set(wrappers.map(motionConfiguration)).size).toBe(2);
    expect(
      new Set(wrappers.map((wrapper) => wrapper.dataset.motionPath)).size,
    ).toBe(2);
  });

  it("renders three independent paths with approximately one-third-cycle phases", () => {
    const { container } = render(<OrbFormation count={3} colour="#FF5D73" />);
    const wrappers = motionWrappers(container);
    const offsets = wrappers
      .map((wrapper) => Number(wrapper.dataset.phaseOffsetMs))
      .sort((left, right) => right - left);
    expect(container.querySelector(".orb-formation--three")).not.toBeNull();
    expect(wrappers).toHaveLength(3);
    expect(
      wrappers.every(
        (wrapper) => wrapper.querySelectorAll(".orb-sphere").length === 1,
      ),
    ).toBe(true);
    expect(new Set(wrappers.map(motionConfiguration)).size).toBe(3);
    const [first, second, third] = offsets;
    if (first === undefined || second === undefined || third === undefined) {
      throw new Error("Expected three phase offsets.");
    }
    expect(first - second).toBeGreaterThan(500);
    expect(second - third).toBeGreaterThan(500);
  });

  it("keeps every three-orb path faster than every two-orb path", () => {
    const two = render(<OrbFormation count={2} colour="#22C55E" />);
    const three = render(<OrbFormation count={3} colour="#FF5D73" />);
    const fastestTwoFloor = Math.min(
      ...motionWrappers(two.container).map((wrapper) =>
        Number(wrapper.dataset.cycleMs),
      ),
    );
    const slowestThree = Math.max(
      ...motionWrappers(three.container).map((wrapper) =>
        Number(wrapper.dataset.cycleMs),
      ),
    );
    expect(slowestThree).toBeLessThan(fastestTwoFloor);
  });

  it("defines perspective, preserve-3d, and distinct sphere-level 3D paths", () => {
    expect(ORB_STYLES).toMatch(
      /\.orb-formation--two,\s*\.orb-formation--three\s*\{[^}]*perspective:/su,
    );
    expect(ORB_STYLES).toMatch(
      /\.orb-motion\s*\{[^}]*transform-style:\s*preserve-3d;/su,
    );
    for (const path of [
      "orb-two-path-a",
      "orb-two-path-b",
      "orb-three-path-a",
      "orb-three-path-b",
      "orb-three-path-c",
    ]) {
      expect(ORB_STYLES).toMatch(
        new RegExp(`@keyframes ${path} \\{[\\s\\S]*?translate3d\\(`, "u"),
      );
    }
  });

  it("uses visible static arrangements for stopped and reduced motion", () => {
    const { container } = render(
      <OrbFormation count={3} colour="#FB923C" motionStopped />,
    );
    expect(container.querySelector(".orb-formation--stopped")).not.toBeNull();
    expect(motionWrappers(container)).toHaveLength(3);
    expect(container.querySelectorAll(".orb-sphere")).toHaveLength(3);
    expect(ORB_STYLES).toMatch(
      /\.orb-formation--stopped \.orb-motion\s*\{[^}]*animation:\s*none;[^}]*transform:\s*var\(--orb-static-transform\);/su,
    );
    const reducedMotionStyles = ORB_STYLES.slice(
      ORB_STYLES.indexOf("@media (prefers-reduced-motion: reduce)"),
    );
    expect(reducedMotionStyles).toMatch(
      /\.orb-motion\s*\{[^}]*animation:\s*none !important;[^}]*transform:\s*var\(--orb-static-transform\) !important;/su,
    );
  });

  it("derives sphere colour from the authoritative player colour and hides every visual", () => {
    const { container } = render(<OrbFormation count={2} colour="#FACC15" />);
    const formation = container.querySelector<HTMLElement>(".orb-formation");
    expect(formation?.style.getPropertyValue("--orb-colour")).toBe("#FACC15");
    expect(formation?.getAttribute("aria-hidden")).toBe("true");
    expect(
      [...container.querySelectorAll(".orb-sphere")].every(
        (sphere) => sphere.getAttribute("aria-hidden") === "true",
      ),
    ).toBe(true);
  });

  it("leaves transient critical-source cues outside stable motion wrappers", () => {
    const { container } = render(
      <OrbFormation count={4} colour="#A855F7" critical />,
    );
    expect(container.querySelectorAll(".orb-sphere")).toHaveLength(4);
    expect(
      container.querySelector(".orb-formation--critical-4"),
    ).not.toBeNull();
    expect(container.querySelector(".orb-formation--four")).toBeNull();
    expect(motionWrappers(container)).toHaveLength(0);
  });

  it("fails visually safe for an impossible high stable count", () => {
    const { container } = render(<OrbFormation count={9} colour="#22D3EE" />);
    expect(
      container.querySelector(".orb-formation--fallback")?.textContent,
    ).toBe("×9");
    expect(container.querySelectorAll(".orb-sphere")).toHaveLength(0);
    expect(motionWrappers(container)).toHaveLength(0);
  });
});
