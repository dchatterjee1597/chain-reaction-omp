import { describe, expect, it } from "vitest";

import { resolvePlaceholderRoute } from "../../src/client/routing";

describe("placeholder browser routing", () => {
  it.each([
    ["/", "landing"],
    ["/admin", "admin"],
    ["/admin/", "admin"],
    ["/join", "join"],
    ["/join/", "join"],
    ["/join/private-token-value", "invite"],
    ["/not-a-route", "not-found"],
  ] as const)("maps %s to %s", (path, expected) => {
    expect(resolvePlaceholderRoute(path)).toBe(expected);
  });

  it("does not treat a nested invitation path as valid", () => {
    expect(resolvePlaceholderRoute("/join/token/extra")).toBe("not-found");
  });
});
