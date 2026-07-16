import { env } from "cloudflare:workers";
import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { describe, expect, it } from "vitest";

import { createEmptyRoomAggregate } from "../../src/server/room/domain";
import { MAX_PENDING_ADMISSIONS } from "../../src/server/room/constants";
import {
  MAX_ACTIVE_ADMIN_SESSIONS,
  MAX_ACTIVE_INVITATION_SESSIONS,
  MAX_RATE_LIMIT_RECORDS,
  MAX_RETAINED_INACTIVE_SESSIONS,
} from "../../src/server/security/constants";
import { encodeBase64Url } from "../../src/server/security/encoding";
import { SecuritySqlRepository } from "../../src/server/security/persistence";
import type { SecuritySession } from "../../src/server/security/types";

function verifier(index: number): string {
  const bytes = new Uint8Array(32);
  bytes[0] = index & 0xff;
  bytes[1] = (index >> 8) & 0xff;
  bytes[2] = (index >> 16) & 0xff;
  return encodeBase64Url(bytes);
}

describe("Milestone 3 security persistence", () => {
  it("replays a security-only action after eviction without another mutation", async () => {
    const stub = env.GAME_ROOM.getByName("m3-security-action-replay");
    const input = {
      clientActionId: "stable-admin-session-action",
      credentialVerifier: verifier(1),
      privacyKey: verifier(2),
    };
    const first = await stub.createAdministratorSession(input);
    await evictDurableObject(stub);
    const replay = await stub.createAdministratorSession(input);

    expect(first).toMatchObject({
      status: "OK",
      roomRevision: 1,
      replayed: false,
    });
    expect(replay).toMatchObject({
      status: "OK",
      roomRevision: 1,
      replayed: true,
    });
    await runInDurableObject(stub, (_instance, state) => {
      expect(
        state.storage.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM security_sessions",
          )
          .one().count,
      ).toBe(1);
      expect(
        state.storage.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM security_action_results",
          )
          .one().count,
      ).toBe(1);
    });
  });

  it("restores an exact pending browser session across eviction", async () => {
    const stub = env.GAME_ROOM.getByName("m3-pending-restart");
    const admin = await stub.createAdministratorSession({
      clientActionId: "create-admin",
      credentialVerifier: verifier(10),
      privacyKey: verifier(11),
    });
    if (admin.status !== "OK" || admin.participantId === null) {
      throw new Error("Expected administrator fixture.");
    }
    await stub.executeCommand({
      type: "SET_PARTICIPANT_CONNECTION",
      clientActionId: "connect-admin",
      actor: { type: "SYSTEM" },
      participantId: admin.participantId,
      connected: true,
    });
    await stub.createInvitationSession({
      clientActionId: "create-invitation",
      credentialVerifier: verifier(12),
    });
    const submitted = await stub.submitAdmission({
      clientActionId: "submit-pending",
      username: "Pending Friend",
      privacyKey: verifier(13),
      invitationVerifier: verifier(12),
      guestVerifier: null,
      newGuestVerifier: verifier(14),
    });
    expect(submitted.status).toBe("OK");
    const before = await stub.getSessionSummary({
      adminVerifier: null,
      guestVerifier: verifier(14),
      invitationVerifier: null,
    });
    await evictDurableObject(stub);
    const after = await stub.getSessionSummary({
      adminVerifier: null,
      guestVerifier: verifier(14),
      invitationVerifier: null,
    });

    expect(after).toEqual(before);
    expect(after).toMatchObject({
      category: "PENDING_ADMISSION",
      proposedUsername: "Pending Friend",
    });
  });

  it("expires pending admission state and revokes its browser session through one alarm", async () => {
    const stub = env.GAME_ROOM.getByName("m3-pending-alarm");
    const admin = await stub.createAdministratorSession({
      clientActionId: "alarm-admin",
      credentialVerifier: verifier(20),
      privacyKey: verifier(21),
    });
    if (admin.status !== "OK" || admin.participantId === null) {
      throw new Error("Expected administrator fixture.");
    }
    await stub.executeCommand({
      type: "SET_PARTICIPANT_CONNECTION",
      clientActionId: "alarm-connect-admin",
      actor: { type: "SYSTEM" },
      participantId: admin.participantId,
      connected: true,
    });
    await stub.createInvitationSession({
      clientActionId: "alarm-invitation",
      credentialVerifier: verifier(22),
    });
    await stub.submitAdmission({
      clientActionId: "alarm-submit",
      username: "Expiring Friend",
      privacyKey: verifier(23),
      invitationVerifier: verifier(22),
      guestVerifier: null,
      newGuestVerifier: verifier(24),
    });
    await runInDurableObject(stub, async (_instance, state) => {
      const dueAt = Date.now() - 1;
      const roomRow = state.storage.sql
        .exec<{ state_json: string }>(
          "SELECT state_json FROM room_state WHERE singleton = 1",
        )
        .one();
      const room = JSON.parse(roomRow.state_json) as {
        pendingAdmissions: Record<string, unknown>[];
      };
      const pending = room.pendingAdmissions[0];
      if (pending === undefined) {
        throw new Error("Expected pending admission fixture.");
      }
      pending.requestedAt = dueAt - 1_000;
      pending.expiresAt = dueAt;
      state.storage.sql.exec(
        "UPDATE room_state SET state_json = ? WHERE singleton = 1",
        JSON.stringify(room),
      );
      const deadlineRow = state.storage.sql
        .exec<{ deadline_id: string; payload_json: string }>(
          "SELECT deadline_id, payload_json FROM room_deadlines WHERE kind = 'PENDING_ADMISSION_EXPIRY'",
        )
        .one();
      const deadline = JSON.parse(deadlineRow.payload_json) as Record<
        string,
        unknown
      >;
      deadline.dueAt = dueAt;
      state.storage.sql.exec(
        `UPDATE room_deadlines SET due_at = ?, payload_json = ?
         WHERE deadline_id = ?`,
        dueAt,
        JSON.stringify(deadline),
        deadlineRow.deadline_id,
      );
      await state.storage.setAlarm(Date.now() + 60_000);
    });

    await expect(runDurableObjectAlarm(stub)).resolves.toBe(true);
    const state = await stub.getAuthoritativeState();
    expect(state.status).toBe("AVAILABLE");
    if (state.status === "AVAILABLE") {
      expect(state.aggregate.room.pendingAdmissions).toEqual([]);
    }
    expect(
      await stub.getSessionSummary({
        adminVerifier: null,
        guestVerifier: verifier(24),
        invitationVerifier: null,
      }),
    ).toEqual({ category: "UNAUTHENTICATED" });
  });

  it("treats an expired administrator session as unauthenticated", async () => {
    const stub = env.GAME_ROOM.getByName("m3-session-expiry");
    await stub.createAdministratorSession({
      clientActionId: "expiry-admin",
      credentialVerifier: verifier(30),
      privacyKey: verifier(31),
    });
    await runInDurableObject(stub, (_instance, state) => {
      const now = Date.now();
      state.storage.sql.exec(
        `UPDATE security_sessions
         SET created_at = ?, expires_at = ?
         WHERE kind = 'ADMIN'`,
        now - 2_000,
        now - 1_000,
      );
    });
    expect(
      await stub.getSessionSummary({
        adminVerifier: verifier(30),
        guestVerifier: null,
        invitationVerifier: null,
      }),
    ).toEqual({ category: "UNAUTHENTICATED" });
  });

  it("bounds active invitation sessions independently from privacy-preserving rate-limit rows", async () => {
    const stub = env.GAME_ROOM.getByName("m3-security-bounds");
    await stub.getAuthoritativeState();
    await runInDurableObject(stub, (_instance, state) => {
      const repository = new SecuritySqlRepository(state.storage);
      const now = Date.now();
      for (let index = 0; index < 270; index += 1) {
        const session: SecuritySession = {
          sessionId: `bounded-session-${String(index)}`,
          kind: "INVITATION",
          credentialVerifier: verifier(1_000 + index),
          participantId: null,
          pendingAdmissionId: null,
          status: "ACTIVE",
          createdAt: now + index,
          expiresAt: now + 60_000 + index,
          revokedAt: null,
          deniedUntil: null,
        };
        repository.insertSession(session, createEmptyRoomAggregate().room);
        repository.recordRateLimitAttempt(
          "ADMIN_LOGIN",
          verifier(2_000 + index),
          now + index,
          60_000,
          5,
          60_000,
        );
      }
      expect(
        state.storage.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM security_sessions",
          )
          .one().count,
      ).toBe(MAX_ACTIVE_INVITATION_SESSIONS);
      expect(
        state.storage.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM security_rate_limits",
          )
          .one().count,
      ).toBe(MAX_RATE_LIMIT_RECORDS);
    });
  });

  it("keeps a referenced pending session restorable through 260 invitation exchanges and eviction", async () => {
    const stub = env.GAME_ROOM.getByName("m3-pending-invitation-churn");
    const admin = await stub.createAdministratorSession({
      clientActionId: "pending-churn-admin",
      credentialVerifier: verifier(3_000),
      privacyKey: verifier(3_001),
    });
    if (admin.status !== "OK" || admin.participantId === null) {
      throw new Error("Expected administrator fixture.");
    }
    await stub.executeCommand({
      type: "SET_PARTICIPANT_CONNECTION",
      clientActionId: "pending-churn-connect",
      actor: { type: "SYSTEM" },
      participantId: admin.participantId,
      connected: true,
    });
    await stub.createInvitationSession({
      clientActionId: "pending-churn-initial-invite",
      credentialVerifier: verifier(3_002),
    });
    await stub.submitAdmission({
      clientActionId: "pending-churn-submit",
      username: "Pending Churn",
      privacyKey: verifier(3_003),
      invitationVerifier: verifier(3_002),
      guestVerifier: null,
      newGuestVerifier: verifier(3_004),
    });

    for (let index = 0; index < 260; index += 1) {
      const result = await stub.createInvitationSession({
        clientActionId: `pending-churn-invite-${String(index)}`,
        credentialVerifier: verifier(4_000 + index),
      });
      expect(result.status).toBe("OK");
    }

    expect(
      await stub.getSessionSummary({
        adminVerifier: null,
        guestVerifier: verifier(3_004),
        invitationVerifier: null,
      }),
    ).toMatchObject({
      category: "PENDING_ADMISSION",
      proposedUsername: "Pending Churn",
    });
    await runInDurableObject(stub, (_instance, state) => {
      expect(
        state.storage.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM security_sessions WHERE kind = 'INVITATION' AND status = 'ACTIVE'",
          )
          .one().count,
      ).toBe(MAX_ACTIVE_INVITATION_SESSIONS);
      expect(
        state.storage.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM security_sessions WHERE kind = 'PENDING' AND status = 'ACTIVE'",
          )
          .one().count,
      ).toBe(1);
    });
    await evictDurableObject(stub);
    expect((await stub.getAuthoritativeState()).status).toBe("AVAILABLE");
    expect(
      await stub.getSessionSummary({
        adminVerifier: null,
        guestVerifier: verifier(3_004),
        invitationVerifier: null,
      }),
    ).toMatchObject({ category: "PENDING_ADMISSION" });
  }, 20_000);

  it("keeps an approved guest session restorable through 260 invitation exchanges and eviction", async () => {
    const stub = env.GAME_ROOM.getByName("m3-guest-invitation-churn");
    const admin = await stub.createAdministratorSession({
      clientActionId: "guest-churn-admin",
      credentialVerifier: verifier(5_000),
      privacyKey: verifier(5_001),
    });
    if (admin.status !== "OK" || admin.participantId === null) {
      throw new Error("Expected administrator fixture.");
    }
    await stub.executeCommand({
      type: "SET_PARTICIPANT_CONNECTION",
      clientActionId: "guest-churn-connect",
      actor: { type: "SYSTEM" },
      participantId: admin.participantId,
      connected: true,
    });
    await stub.createInvitationSession({
      clientActionId: "guest-churn-initial-invite",
      credentialVerifier: verifier(5_002),
    });
    const submitted = await stub.submitAdmission({
      clientActionId: "guest-churn-submit",
      username: "Approved Churn",
      privacyKey: verifier(5_003),
      invitationVerifier: verifier(5_002),
      guestVerifier: null,
      newGuestVerifier: verifier(5_004),
    });
    if (submitted.status !== "OK" || submitted.pendingAdmissionId === null) {
      throw new Error("Expected pending admission fixture.");
    }
    const accepted = await stub.acceptAdmission({
      clientActionId: "guest-churn-accept",
      adminVerifier: verifier(5_000),
      pendingAdmissionId: submitted.pendingAdmissionId,
    });
    expect(accepted.status).toBe("OK");

    for (let index = 0; index < 260; index += 1) {
      const result = await stub.createInvitationSession({
        clientActionId: `guest-churn-invite-${String(index)}`,
        credentialVerifier: verifier(6_000 + index),
      });
      expect(result.status).toBe("OK");
    }

    const before = await stub.getSessionSummary({
      adminVerifier: null,
      guestVerifier: verifier(5_004),
      invitationVerifier: null,
    });
    expect(before).toMatchObject({ category: "GUEST" });
    await evictDurableObject(stub);
    const after = await stub.getSessionSummary({
      adminVerifier: null,
      guestVerifier: verifier(5_004),
      invitationVerifier: null,
    });
    expect(after).toEqual(before);
    expect((await stub.getAuthoritativeState()).status).toBe("AVAILABLE");
  });

  it("caps active administrator sessions while preserving the newest session and stable identity", async () => {
    const stub = env.GAME_ROOM.getByName("m3-admin-session-bound");
    let participantId: string | null = null;
    for (let index = 0; index < MAX_ACTIVE_ADMIN_SESSIONS + 2; index += 1) {
      const created = await stub.createAdministratorSession({
        clientActionId: `admin-bound-${String(index)}`,
        credentialVerifier: verifier(7_000 + index),
        privacyKey: verifier(7_100 + index),
      });
      expect(created.status).toBe("OK");
      if (created.status === "OK") {
        participantId ??= created.participantId;
        expect(created.participantId).toBe(participantId);
      }
    }
    await runInDurableObject(stub, (_instance, state) => {
      expect(
        state.storage.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM security_sessions WHERE kind = 'ADMIN' AND status = 'ACTIVE'",
          )
          .one().count,
      ).toBe(MAX_ACTIVE_ADMIN_SESSIONS);
    });
    expect(
      await stub.getSessionSummary({
        adminVerifier: verifier(7_000 + MAX_ACTIVE_ADMIN_SESSIONS + 1),
        guestVerifier: null,
        invitationVerifier: null,
      }),
    ).toMatchObject({ category: "ADMIN" });
  });

  it("enforces the durable pending-admission queue cap without breaking session references", async () => {
    const stub = env.GAME_ROOM.getByName("m3-pending-queue-bound");
    const admin = await stub.createAdministratorSession({
      clientActionId: "queue-bound-admin",
      credentialVerifier: verifier(9_000),
      privacyKey: verifier(9_001),
    });
    if (admin.status !== "OK" || admin.participantId === null) {
      throw new Error("Expected administrator fixture.");
    }
    await stub.executeCommand({
      type: "SET_PARTICIPANT_CONNECTION",
      clientActionId: "queue-bound-connect",
      actor: { type: "SYSTEM" },
      participantId: admin.participantId,
      connected: true,
    });
    await stub.createInvitationSession({
      clientActionId: "queue-bound-invite",
      credentialVerifier: verifier(9_002),
    });

    for (let index = 0; index < MAX_PENDING_ADMISSIONS; index += 1) {
      const submitted = await stub.submitAdmission({
        clientActionId: `queue-bound-submit-${String(index)}`,
        username: `Queue Friend ${String(index)}`,
        privacyKey: verifier(9_100 + index),
        invitationVerifier: verifier(9_002),
        guestVerifier: null,
        newGuestVerifier: verifier(9_200 + index),
      });
      expect(submitted.status).toBe("OK");
    }
    const overflow = await stub.submitAdmission({
      clientActionId: "queue-bound-overflow",
      username: "Queue Overflow",
      privacyKey: verifier(9_500),
      invitationVerifier: verifier(9_002),
      guestVerifier: null,
      newGuestVerifier: verifier(9_501),
    });
    expect(overflow).toMatchObject({
      status: "REJECTED",
      code: "PENDING_ADMISSION_QUEUE_FULL",
    });

    const before = await stub.getAuthoritativeState();
    expect(before.status).toBe("AVAILABLE");
    if (before.status === "AVAILABLE") {
      expect(before.aggregate.room.pendingAdmissions).toHaveLength(
        MAX_PENDING_ADMISSIONS,
      );
    }
    await evictDurableObject(stub);
    const after = await stub.getAuthoritativeState();
    expect(after.status).toBe("AVAILABLE");
    if (after.status === "AVAILABLE") {
      expect(after.aggregate.room.pendingAdmissions).toHaveLength(
        MAX_PENDING_ADMISSIONS,
      );
    }
  });

  it("retains only the newest bounded inactive session records", async () => {
    const stub = env.GAME_ROOM.getByName("m3-inactive-session-bound");
    await stub.getAuthoritativeState();
    await runInDurableObject(stub, (_instance, state) => {
      const repository = new SecuritySqlRepository(state.storage);
      const room = createEmptyRoomAggregate().room;
      const now = Date.now();
      for (let index = 0; index < 270; index += 1) {
        repository.insertSession(
          {
            sessionId: `inactive-${String(index)}`,
            kind: "INVITATION",
            credentialVerifier: verifier(8_000 + index),
            participantId: null,
            pendingAdmissionId: null,
            status: "REVOKED",
            createdAt: now + index,
            expiresAt: now + 60_000 + index,
            revokedAt: now + index,
            deniedUntil: null,
          },
          room,
        );
      }
      expect(
        state.storage.sql
          .exec<{ count: number }>(
            "SELECT COUNT(*) AS count FROM security_sessions WHERE status IN ('REVOKED', 'DENIED')",
          )
          .one().count,
      ).toBe(MAX_RETAINED_INACTIVE_SESSIONS);
    });
  });
});
