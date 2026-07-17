import { describe, expect, it } from "vitest";

import { parseSessionSummary } from "../../src/client/api/validation";
import { createAdminSession, createGuestSession } from "./fixtures";

describe("client API response validation", () => {
  it("accepts a complete sanitized administrator summary", () => {
    const session = createAdminSession();
    expect(parseSessionSummary(session)).toEqual(session);
  });

  it("accepts a guest lobby summary without administrator pending data", () => {
    const session = createGuestSession();
    expect(parseSessionSummary(session)).toEqual(session);
    expect(JSON.stringify(session)).not.toContain("pendingAdmissions");
  });

  it("accepts only exact generic and administrator technical-unavailable summaries", () => {
    expect(parseSessionSummary({ category: "TECHNICAL_UNAVAILABLE" })).toEqual({
      category: "TECHNICAL_UNAVAILABLE",
    });
    expect(
      parseSessionSummary({
        category: "TECHNICAL_UNAVAILABLE",
        code: "PERSISTED_STATE_INVALID",
        diagnosticId: "diagnostic-1",
      }),
    ).toEqual({
      category: "TECHNICAL_UNAVAILABLE",
      code: "PERSISTED_STATE_INVALID",
      diagnosticId: "diagnostic-1",
    });
    expect(
      parseSessionSummary({
        category: "TECHNICAL_UNAVAILABLE",
        diagnosticId: "diagnostic-1",
      }),
    ).toBeNull();
    expect(
      parseSessionSummary({
        category: "TECHNICAL_UNAVAILABLE",
        code: "PERSISTED_STATE_INVALID",
        diagnosticId: "diagnostic-1",
        persistedState: {},
      }),
    ).toBeNull();
  });

  it.each([
    { category: "GUEST", participant: { id: "forged" } },
    { category: "INVITATION_ACCESS", hostAvailable: "yes" },
    { category: "ADMIN", pendingAdmissions: "private" },
    { category: "UNAUTHENTICATED", roomRevision: 1 },
  ])("rejects malformed parsed JSON", (value) => {
    expect(parseSessionSummary(value)).toBeNull();
  });
});
