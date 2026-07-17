import type { LobbySnapshot } from "../api/types";
import { PageLayout, SectionCard } from "../components/layout";
import { StatusBanner } from "../components/status";
import { GameInterface } from "../game/game-view";
import { LobbyView } from "../lobby/lobby-view";
import type {
  AdministratorSnapshot,
  GuestSnapshot,
  ProtocolBoard,
  PublicMatchParticipant,
  PublicParticipant,
} from "../../shared/protocol";

const PREVIEW_ROSTER: readonly PublicParticipant[] = [
  {
    id: "preview-admin",
    username: "Morgan Demo",
    isAdmin: true,
    connected: true,
    lobbyRole: "PLAYING",
    ready: true,
  },
  {
    id: "preview-riley",
    username: "Riley Sample",
    isAdmin: false,
    connected: true,
    lobbyRole: "PLAYING",
    ready: true,
  },
  {
    id: "preview-jordan",
    username: "Jordan Fiction",
    isAdmin: false,
    connected: false,
    lobbyRole: "PLAYING",
    ready: true,
  },
  {
    id: "preview-casey",
    username: "Casey Fixture",
    isAdmin: false,
    connected: true,
    lobbyRole: "SPECTATING",
    ready: false,
  },
  {
    id: "preview-taylor",
    username: "Taylor Example",
    isAdmin: false,
    connected: false,
    lobbyRole: "SPECTATING",
    ready: false,
  },
];

const PREVIEW_PLAYERS: readonly PublicMatchParticipant[] = [
  {
    participantId: "preview-admin",
    usernameAtStart: "Morgan Demo",
    colour: "#3B82F6",
    turnOrderIndex: 0,
    hasCompletedFirstMove: true,
    eliminated: false,
  },
  {
    participantId: "preview-riley",
    usernameAtStart: "Riley Sample",
    colour: "#22C55E",
    turnOrderIndex: 1,
    hasCompletedFirstMove: true,
    eliminated: false,
  },
  {
    participantId: "preview-jordan",
    usernameAtStart: "Jordan Fiction",
    colour: "#FF5D73",
    turnOrderIndex: 2,
    hasCompletedFirstMove: true,
    eliminated: true,
  },
];

const PREVIEW_LOBBY: LobbySnapshot = {
  phase: "LOBBY",
  roomRevision: 42,
  currentParticipantId: "preview-admin",
  adminConnected: true,
  roster: PREVIEW_ROSTER,
  prerequisites: {
    adminConnectedAndReady: true,
    playingParticipantCountValid: true,
    usernamesUnique: true,
    allPlayingParticipantsReady: true,
    allSatisfied: true,
  },
};

function previewBoard(): ProtocolBoard {
  const board = Array.from({ length: 6 }, () =>
    Array.from({ length: 11 }, () => ({
      ownerPlayerId: null as string | null,
      orbCount: 0,
    })),
  );
  setPreviewCell(board, 0, 0, "preview-admin", 1);
  setPreviewCell(board, 1, 3, "preview-riley", 2);
  setPreviewCell(board, 2, 7, "preview-admin", 3);
  setPreviewCell(board, 4, 4, "preview-riley", 1);
  setPreviewCell(board, 5, 10, "preview-jordan", 1);
  return board;
}

function setPreviewCell(
  board: { ownerPlayerId: string | null; orbCount: number }[][],
  row: number,
  column: number,
  ownerPlayerId: string,
  orbCount: number,
): void {
  const boardRow = board[row];
  if (boardRow?.[column] === undefined) {
    throw new Error("Preview board coordinate is unavailable.");
  }
  boardRow[column] = { ownerPlayerId, orbCount };
}

type PreviewOptions = Readonly<{
  category?: "ADMIN" | "GUEST";
  currentParticipantId?: string;
  currentTurnOrderIndex?: number;
  substate?: "AWAITING_INPUT" | "RESOLVING_CASCADE";
  phase?: "RUNNING" | "FINISHED";
  adminConnected?: boolean;
}>;

function previewGameSnapshot(
  options: PreviewOptions = {},
): AdministratorSnapshot | GuestSnapshot {
  const category = options.category ?? "ADMIN";
  const currentParticipantId = options.currentParticipantId ?? "preview-admin";
  const participant = PREVIEW_ROSTER.find(
    ({ id }) => id === currentParticipantId,
  );
  if (participant === undefined) {
    throw new Error("Preview participant is missing.");
  }
  const common = {
    participant,
    lobby: {
      ...PREVIEW_LOBBY,
      phase: options.phase ?? "RUNNING",
      currentParticipantId,
      adminConnected: options.adminConnected ?? true,
      roster:
        options.adminConnected === false
          ? PREVIEW_ROSTER.map((entry) =>
              entry.isAdmin ? { ...entry, connected: false } : entry,
            )
          : PREVIEW_ROSTER,
    },
    match: {
      matchId: `preview-match-${currentParticipantId}-${String(options.currentTurnOrderIndex ?? 0)}-${options.substate ?? "AWAITING_INPUT"}`,
      board: previewBoard(),
      players: PREVIEW_PLAYERS,
      currentTurnOrderIndex: options.currentTurnOrderIndex ?? 0,
      turnNumber: 12,
      substate: options.substate ?? "AWAITING_INPUT",
      openingRoundComplete: true,
      outcome: null,
    },
  } as const;
  return category === "ADMIN"
    ? { category: "ADMIN", ...common, pendingAdmissions: [] }
    : { category: "GUEST", ...common };
}

const GAME_PREVIEWS = [
  {
    title: "Active player’s turn",
    snapshot: previewGameSnapshot(),
  },
  {
    title: "Another player’s turn",
    snapshot: previewGameSnapshot({ currentTurnOrderIndex: 1 }),
  },
  {
    title: "Spectator view",
    snapshot: previewGameSnapshot({
      category: "GUEST",
      currentParticipantId: "preview-casey",
      currentTurnOrderIndex: 1,
    }),
  },
  {
    title: "Eliminated and disconnected rows",
    snapshot: previewGameSnapshot({ currentTurnOrderIndex: 1 }),
  },
  {
    title: "Resolving cascade lock",
    snapshot: previewGameSnapshot({
      category: "GUEST",
      currentParticipantId: "preview-riley",
      currentTurnOrderIndex: 1,
      substate: "RESOLVING_CASCADE",
    }),
  },
  {
    title: "Administrator-disconnected hold",
    snapshot: previewGameSnapshot({
      category: "GUEST",
      currentParticipantId: "preview-riley",
      adminConnected: false,
    }),
  },
  {
    title: "Finished board",
    snapshot: previewGameSnapshot({
      category: "GUEST",
      currentParticipantId: "preview-riley",
      phase: "FINISHED",
    }),
  },
  {
    title: "Administrator End Game control",
    snapshot: previewGameSnapshot({ currentTurnOrderIndex: 1 }),
  },
] as const;

export function UiPreviewPage() {
  return (
    <PageLayout
      eyebrow="Development only"
      title="Milestone 6 UI preview"
      description="Static fictional fixtures only. Preview actions have no network controller and cannot mutate the room."
      wide
    >
      <div className="preview-grid">
        <SectionCard title="Realtime — connecting">
          <StatusBanner tone="neutral">Connecting…</StatusBanner>
        </SectionCard>
        <SectionCard title="Realtime — connected">
          <StatusBanner tone="success">Connected</StatusBanner>
        </SectionCard>
        <SectionCard title="Realtime — reconnecting">
          <StatusBanner tone="warning">Reconnecting…</StatusBanner>
        </SectionCard>
        <SectionCard title="Realtime — duplicate tab">
          <StatusBanner tone="danger">
            Duplicate tab — This game session is already open in another tab.
          </StatusBanner>
        </SectionCard>
      </div>

      <section className="preview-game-list" aria-label="Game fixtures">
        {GAME_PREVIEWS.map(({ title, snapshot }) => (
          <article className="preview-game-fixture" key={title}>
            <h2>{title}</h2>
            <GameInterface
              snapshot={snapshot}
              connectionState="CONNECTED"
              synchronizationState="SYNCHRONIZED"
              lastActionResult={null}
              sendAction={() => false}
            />
          </article>
        ))}
      </section>

      <LobbyView
        key={PREVIEW_LOBBY.roomRevision}
        snapshot={PREVIEW_LOBBY}
        administratorView
        onRefresh={() => undefined}
        preview
      />
    </PageLayout>
  );
}
