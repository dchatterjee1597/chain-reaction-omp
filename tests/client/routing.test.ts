import { describe, expect, it } from "vitest";

import { resolveAppRoute } from "../../src/client/routing";

describe("browser routing", () => {
  it.each([
    ["/", "landing"],
    ["/admin", "admin"],
    ["/admin/", "admin"],
    ["/join", "join"],
    ["/join/", "join"],
    ["/not-a-route", "not-found"],
    ["/join/private-token-value", "not-found"],
  ] as const)("maps %s to %s", (path, expected) => {
    expect(resolveAppRoute(path, true)).toBe(expected);
  });

  it("exposes the static preview only in development routing", () => {
    expect(resolveAppRoute("/__ui-preview", true)).toBe("ui-preview");
    expect(resolveAppRoute("/__ui-preview", false)).toBe("not-found");
  });
});
