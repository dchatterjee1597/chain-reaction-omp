import { useState } from "react";

import type { LobbySnapshot } from "../api/types";
import { PageLayout, SectionCard } from "../components/layout";
import { StatusBanner } from "../components/status";
import { TechnicalUnavailablePage } from "./static-pages";
import { GameInterface } from "../game/game-view";
import { OrbFormation } from "../game/orb-formation";
import type { MovePresentationInput } from "../game/presentation";
import { LobbyView } from "../lobby/lobby-view";
import type {
  AdministratorSnapshot,
  GuestSnapshot,
  ProtocolBoard,
  ProtocolCascadeWave,
  PublicMatchParticipant,
  PublicMatchOutcome,
  PublicParticipant,
} from "../../shared/protocol";
import { PROTOCOL_VERSION } from "../../shared/protocol";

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

const PREVIEW_NOW = 1_800_000_000_000;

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
  adminHoldExpiresAt: null,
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
  board?: ProtocolBoard;
  matchId?: string;
  roomRevision?: number;
  outcome?: PublicMatchOutcome | null;
  technicalDiagnostic?: Readonly<{ code: string; diagnosticId: string }> | null;
  adminHoldExpiresAt?: number | null;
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
      roomRevision: options.roomRevision ?? PREVIEW_LOBBY.roomRevision,
      phase: options.phase ?? "RUNNING",
      currentParticipantId,
      adminConnected: options.adminConnected ?? true,
      adminHoldExpiresAt:
        options.adminHoldExpiresAt ??
        (options.adminConnected === false ? PREVIEW_NOW + 179_000 : null),
      roster:
        options.adminConnected === false
          ? PREVIEW_ROSTER.map((entry) =>
              entry.isAdmin ? { ...entry, connected: false } : entry,
            )
          : PREVIEW_ROSTER,
    },
    match: {
      matchId:
        options.matchId ??
        `preview-match-${currentParticipantId}-${String(options.currentTurnOrderIndex ?? 0)}-${options.substate ?? "AWAITING_INPUT"}`,
      board: options.board ?? previewBoard(),
      players: PREVIEW_PLAYERS,
      currentTurnOrderIndex: options.currentTurnOrderIndex ?? 0,
      turnNumber: 12,
      substate: options.substate ?? "AWAITING_INPUT",
      openingRoundComplete: true,
      outcome: options.outcome ?? null,
    },
  } as const;
  return category === "ADMIN"
    ? {
        category: "ADMIN",
        ...common,
        pendingAdmissions: [],
        technicalDiagnostic: options.technicalDiagnostic ?? null,
      }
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
    title: "Administrator End Game control",
    snapshot: previewGameSnapshot({ currentTurnOrderIndex: 1 }),
  },
] as const;

const RESULT_PREVIEWS = [
  {
    title: "Administrator victory result",
    snapshot: previewGameSnapshot({
      phase: "FINISHED",
      outcome: { type: "VICTORY", winnerPlayerId: "preview-riley" },
    }),
  },
  {
    title: "Guest victory result",
    snapshot: previewGameSnapshot({
      category: "GUEST",
      currentParticipantId: "preview-casey",
      phase: "FINISHED",
      outcome: { type: "VICTORY", winnerPlayerId: "preview-riley" },
    }),
  },
  {
    title: "Administrator technical draw",
    snapshot: previewGameSnapshot({
      phase: "FINISHED",
      outcome: { type: "TECHNICAL_DRAW" },
      technicalDiagnostic: {
        code: "CASCADE_CYCLE_DETECTED",
        diagnosticId: "preview-diagnostic-draw-001",
      },
    }),
  },
  {
    title: "Guest technical draw",
    snapshot: previewGameSnapshot({
      category: "GUEST",
      currentParticipantId: "preview-casey",
      phase: "FINISHED",
      outcome: { type: "TECHNICAL_DRAW" },
    }),
  },
  {
    title: "Administrator technical error",
    snapshot: previewGameSnapshot({
      phase: "FINISHED",
      outcome: { type: "TECHNICAL_ERROR" },
      technicalDiagnostic: {
        code: "CASCADE_SAFETY_LIMIT_EXCEEDED",
        diagnosticId: "preview-diagnostic-error-001",
      },
    }),
  },
  {
    title: "Guest technical error",
    snapshot: previewGameSnapshot({
      category: "GUEST",
      currentParticipantId: "preview-casey",
      phase: "FINISHED",
      outcome: { type: "TECHNICAL_ERROR" },
    }),
  },
] as const;

export function UiPreviewPage() {
  return (
    <PageLayout
      eyebrow="Development only"
      title="Milestone 8 UI preview"
      description="Fictional socket-free fixtures using production match, result, hold, and unavailable components. Preview controls mutate local state only."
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

      <section
        className="preview-orb-gallery"
        aria-labelledby="orb-gallery-title"
      >
        <div>
          <p className="eyebrow">Stable formations</p>
          <h2 id="orb-gallery-title">Orb gallery</h2>
        </div>
        {[
          {
            label: "One blue orb — stationary",
            count: 1,
            colour: "#3B82F6",
            motionStopped: false,
          },
          {
            label: "Two green orbs — pseudo-3D",
            count: 2,
            colour: "#22C55E",
            motionStopped: false,
          },
          {
            label: "Three coral orbs — pseudo-3D",
            count: 3,
            colour: "#FF5D73",
            motionStopped: false,
          },
          {
            label: "Two orange orbs — reduced motion",
            count: 2,
            colour: "#FB923C",
            motionStopped: true,
          },
          {
            label: "Three violet orbs — reduced motion",
            count: 3,
            colour: "#A855F7",
            motionStopped: true,
          },
        ].map(({ label, count, colour, motionStopped }) => (
          <div className="preview-orb-swatch" key={label}>
            <OrbFormation
              count={count}
              colour={colour}
              motionStopped={motionStopped}
            />
            <span>{label}</span>
          </div>
        ))}
      </section>

      <section className="preview-cascade-list" aria-label="Cascade fixtures">
        <CascadePreview
          title="Representative two-wave repeated-source cascade"
          kind="repeated"
        />
        <CascadePreview title="Concurrent-source wave" kind="concurrent" />
        <CascadePreview
          title="Decisive wave stops before later data"
          kind="decisive"
        />
        <CascadePreview
          title="Reduced-motion cascade"
          kind="repeated"
          reducedMotion
        />
      </section>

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

      <section
        className="preview-game-list"
        aria-label="Milestone 8 result fixtures"
      >
        {RESULT_PREVIEWS.map(({ title, snapshot }) => (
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
        <article className="preview-game-fixture">
          <h2>Administrator-disconnection hold</h2>
          <GameInterface
            snapshot={previewGameSnapshot({ adminConnected: false })}
            connectionState="CONNECTED"
            synchronizationState="SYNCHRONIZED"
            lastActionResult={null}
            holdNowOverride={PREVIEW_NOW}
            sendAction={() => false}
          />
        </article>
        <article className="preview-game-fixture">
          <h2>Hold timer at zero</h2>
          <GameInterface
            snapshot={previewGameSnapshot({
              category: "GUEST",
              currentParticipantId: "preview-riley",
              adminConnected: false,
              adminHoldExpiresAt: PREVIEW_NOW,
            })}
            connectionState="CONNECTED"
            synchronizationState="SYNCHRONIZED"
            lastActionResult={null}
            holdNowOverride={PREVIEW_NOW}
            sendAction={() => false}
          />
        </article>
        <article className="preview-game-fixture">
          <h2>End Game confirmation during a cascade</h2>
          <GameInterface
            snapshot={previewGameSnapshot({ substate: "RESOLVING_CASCADE" })}
            connectionState="CONNECTED"
            synchronizationState="SYNCHRONIZED"
            lastActionResult={null}
            confirmEndGameInitially
            sendAction={() => false}
          />
        </article>
      </section>

      <section
        className="preview-unavailable-list"
        aria-label="Technical unavailable fixtures"
      >
        <TechnicalUnavailablePage
          session={{
            category: "TECHNICAL_UNAVAILABLE",
            code: "PERSISTED_STATE_INVALID",
            diagnosticId: "preview-unavailable-admin-001",
          }}
          onRetry={() => undefined}
          onReload={() => undefined}
        />
        <TechnicalUnavailablePage
          session={{ category: "TECHNICAL_UNAVAILABLE" }}
          onRetry={() => undefined}
          onReload={() => undefined}
        />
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

type CascadePreviewKind = "repeated" | "concurrent" | "decisive";

function CascadePreview({
  title,
  kind,
  reducedMotion = false,
}: Readonly<{
  title: string;
  kind: CascadePreviewKind;
  reducedMotion?: boolean;
}>) {
  const [replay, setReplay] = useState(0);
  const fixture = previewCascade(kind);
  const roomRevision = 70 + replay;
  const matchId = `preview-cascade-${kind}`;
  const snapshot = previewGameSnapshot({
    substate: "RESOLVING_CASCADE",
    board: fixture.finalBoard,
    matchId,
    roomRevision,
  });
  if (snapshot.match === null) return null;
  const input: MovePresentationInput = {
    event: {
      protocolVersion: PROTOCOL_VERSION,
      type: "MOVE_RESOLUTION",
      roomRevision,
      matchId,
      payload: {
        moveId: `preview-${kind}-move-${String(replay)}`,
        actingParticipantId: "preview-admin",
        turnNumber: snapshot.match.turnNumber,
        waves: fixture.waves,
        match: snapshot.match,
      },
    },
    startingBoard: fixture.startingBoard,
    matchId,
    roomRevision,
    localSequence: replay + 1,
  };
  return (
    <article className="preview-game-fixture">
      <div className="preview-fixture-heading">
        <h2>{title}</h2>
        <button
          className="button button--secondary"
          type="button"
          onClick={() => {
            setReplay((value) => value + 1);
          }}
        >
          Replay
        </button>
      </div>
      <GameInterface
        snapshot={snapshot}
        connectionState="CONNECTED"
        synchronizationState="SYNCHRONIZED"
        lastActionResult={null}
        movePresentation={input}
        reducedMotionOverride={reducedMotion}
        sendAction={() => false}
      />
    </article>
  );
}

function previewCascade(kind: CascadePreviewKind): Readonly<{
  startingBoard: ProtocolBoard;
  waves: readonly ProtocolCascadeWave[];
  finalBoard: ProtocolBoard;
}> {
  if (kind === "concurrent") {
    const startingBoard = blankPreviewBoard();
    setPreviewCell(startingBoard, 0, 0, "preview-admin", 1);
    setPreviewCell(startingBoard, 5, 10, "preview-riley", 1);
    const finalBoard = blankPreviewBoard();
    setPreviewCell(finalBoard, 0, 1, "preview-admin", 1);
    setPreviewCell(finalBoard, 1, 0, "preview-admin", 1);
    setPreviewCell(finalBoard, 5, 9, "preview-riley", 1);
    setPreviewCell(finalBoard, 4, 10, "preview-riley", 1);
    return {
      startingBoard,
      finalBoard,
      waves: [
        previewWave(
          0,
          [
            previewSource(0, 0, 2, "preview-admin", [
              [0, 1],
              [1, 0],
            ]),
            previewSource(5, 10, 2, "preview-riley", [
              [5, 9],
              [4, 10],
            ]),
          ],
          finalBoard,
        ),
      ],
    };
  }

  const startingBoard = blankPreviewBoard();
  setPreviewCell(startingBoard, 2, 5, "preview-admin", 3);
  const afterFirst = blankPreviewBoard();
  setPreviewCell(afterFirst, 2, 5, "preview-admin", 4);
  setPreviewCell(afterFirst, 1, 5, "preview-admin", 1);
  setPreviewCell(afterFirst, 2, 6, "preview-admin", 1);
  setPreviewCell(afterFirst, 3, 5, "preview-admin", 1);
  setPreviewCell(afterFirst, 2, 4, "preview-admin", 1);
  const finalBoard = blankPreviewBoard();
  setPreviewCell(finalBoard, 1, 5, "preview-admin", 2);
  setPreviewCell(finalBoard, 2, 6, "preview-admin", 2);
  setPreviewCell(finalBoard, 3, 5, "preview-admin", 2);
  setPreviewCell(finalBoard, 2, 4, "preview-admin", 2);
  const source = previewSource(2, 5, 4, "preview-admin", [
    [1, 5],
    [2, 6],
    [3, 5],
    [2, 4],
  ]);
  const first = previewWave(
    0,
    [source],
    kind === "decisive" ? finalBoard : afterFirst,
    kind === "decisive" ? "preview-admin" : null,
  );
  const second = previewWave(1, [source], finalBoard);
  return { startingBoard, waves: [first, second], finalBoard };
}

function blankPreviewBoard(): {
  ownerPlayerId: string | null;
  orbCount: number;
}[][] {
  return Array.from({ length: 6 }, () =>
    Array.from({ length: 11 }, () => ({ ownerPlayerId: null, orbCount: 0 })),
  );
}

function previewSource(
  row: number,
  column: number,
  criticalMass: number,
  ownerPlayerId: string,
  destinations: readonly (readonly [number, number])[],
): ProtocolCascadeWave["sources"][number] {
  return {
    row,
    column,
    criticalMass,
    ownerPlayerId,
    destinations: destinations.map(([destinationRow, destinationColumn]) => ({
      row: destinationRow,
      column: destinationColumn,
    })),
  };
}

function previewWave(
  waveIndex: number,
  sources: ProtocolCascadeWave["sources"],
  resultingBoardSnapshot: ProtocolBoard,
  decisiveWinnerPlayerId: string | null = null,
): ProtocolCascadeWave {
  return {
    waveIndex,
    sources,
    resultingBoardSnapshot,
    eliminatedPlayerIds: [],
    decisiveWinnerPlayerId,
  };
}
