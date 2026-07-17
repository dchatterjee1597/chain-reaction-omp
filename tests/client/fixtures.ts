import type {
  LobbySnapshot,
  PublicParticipant,
  SessionSummary,
} from "../../src/client/api/types";

export const ADMIN: PublicParticipant = {
  id: "admin-fixture",
  username: "Admin Example",
  isAdmin: true,
  connected: true,
  lobbyRole: "PLAYING",
  ready: true,
};

export const GUEST: PublicParticipant = {
  id: "guest-fixture",
  username: "Guest Example",
  isAdmin: false,
  connected: true,
  lobbyRole: "PLAYING",
  ready: true,
};

export const SPECTATOR: PublicParticipant = {
  id: "spectator-fixture",
  username: "Spectator Example",
  isAdmin: false,
  connected: false,
  lobbyRole: "SPECTATING",
  ready: false,
};

export function createLobby(
  overrides: Partial<LobbySnapshot> = {},
): LobbySnapshot {
  return {
    adminHoldExpiresAt: null,
    phase: "LOBBY",
    roomRevision: 9,
    currentParticipantId: ADMIN.id,
    adminConnected: true,
    roster: [ADMIN, GUEST, SPECTATOR],
    prerequisites: {
      adminConnectedAndReady: true,
      playingParticipantCountValid: true,
      usernamesUnique: true,
      allPlayingParticipantsReady: true,
      allSatisfied: true,
    },
    ...overrides,
  };
}

export function createAdminSession(
  lobby = createLobby(),
): Extract<SessionSummary, { category: "ADMIN" }> {
  return {
    category: "ADMIN",
    participant: ADMIN,
    phase: lobby.phase,
    roomRevision: lobby.roomRevision,
    roster: lobby.roster,
    lobby,
    pendingAdmissions: [
      {
        id: "pending-fixture",
        proposedUsername: "Waiting Example",
        requestedAt: Date.now() - 30_000,
        expiresAt: Date.now() + 480_000,
      },
    ],
  };
}

export function createGuestSession(
  lobby = createLobby({ currentParticipantId: GUEST.id }),
): Extract<SessionSummary, { category: "GUEST" }> {
  return {
    category: "GUEST",
    participant: GUEST,
    phase: lobby.phase,
    roomRevision: lobby.roomRevision,
    lobby,
  };
}
