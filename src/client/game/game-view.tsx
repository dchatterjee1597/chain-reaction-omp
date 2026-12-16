import { useMemo, useState } from "react";

import {
  PROTOCOL_VERSION,
  type AdministratorSnapshot,
  type ClientAction,
  type GuestSnapshot,
  type ServerEvent,
} from "../../shared/protocol";
import { createClientActionId } from "../api/client";
import { ConfirmDialog } from "../components/confirm-dialog";
import { AppFooter, PageLayout } from "../components/layout";
import type {
  RealtimeConnectionState,
  RealtimeSynchronizationState,
} from "../transport/realtime-transport";
import { GameBoard } from "./game-board";
import { MatchSidebar } from "./match-sidebar";
import { ResultDialog } from "./result-dialog";
import type { MovePresentationInput } from "./presentation";
import { useCascadePresentation } from "./use-cascade-presentation";
import { useReducedMotion } from "./use-reduced-motion";

type GameSnapshot = AdministratorSnapshot | GuestSnapshot;
type ActionResult = Extract<
  ServerEvent,
  { type: "ACTION_ACCEPTED" | "ACTION_REJECTED" }
>;

type PendingAction =
  | Readonly<{
      type: "PLACE_ORB";
      clientActionId: string;
      matchId: string;
      turnNumber: number;
      substate: "AWAITING_INPUT" | "RESOLVING_CASCADE";
      boardKey: string;
    }>
  | Readonly<{
      type: "ADMIN_END_GAME";
      clientActionId: string;
      matchId: string;
    }>
  | Readonly<{
      type: "ADMIN_RETURN_TO_LOBBY";
      clientActionId: string;
      matchId: string;
    }>
  | Readonly<{
      type: "ADMIN_ACCEPT_REQUEST" | "ADMIN_DENY_REQUEST";
      clientActionId: string;
      matchId: string;
      pendingAdmissionId: string;
    }>;

export type GameController = Readonly<{
  connectionState: RealtimeConnectionState | null;
  synchronizationState: RealtimeSynchronizationState | null;
  lastActionResult: ActionResult | null;
  sendAction: (action: ClientAction) => boolean;
}>;

type PresentationOptions = Readonly<{
  movePresentation?: MovePresentationInput | null;
  reducedMotionOverride?: boolean;
  holdNowOverride?: number | undefined;
  confirmEndGameInitially?: boolean;
}>;

export function GameLoadingView({ username }: Readonly<{ username: string }>) {
  return (
    <PageLayout
      eyebrow="Private match"
      title="Synchronizing the game"
      description={`Signed in as ${username}. Waiting for the first authoritative realtime match snapshot.`}
      wide
    >
      <p className="game-loading-status" role="status" aria-live="polite">
        Loading the current board…
      </p>
    </PageLayout>
  );
}

export function GameView({
  snapshot,
  connectionState,
  synchronizationState,
  lastActionResult,
  movePresentation,
  sendAction,
}: Readonly<
  {
    snapshot: GameSnapshot;
    movePresentation: MovePresentationInput | null;
  } & GameController
>) {
  return (
    <main className="game-page-shell">
      <header className="game-page-header">
        <div>
          <p className="eyebrow">Private match</p>
          <h1>Chain Reaction</h1>
        </div>
        <p>
          Signed in as <strong>{snapshot.participant.username}</strong>
        </p>
      </header>
      <GameInterface
        snapshot={snapshot}
        connectionState={connectionState}
        synchronizationState={synchronizationState}
        lastActionResult={lastActionResult}
        movePresentation={movePresentation}
        sendAction={sendAction}
      />
      <AppFooter />
    </main>
  );
}

export function GameInterface({
  snapshot,
  connectionState,
  synchronizationState,
  lastActionResult,
  movePresentation = null,
  reducedMotionOverride,
  holdNowOverride,
  confirmEndGameInitially = false,
  sendAction,
}: Readonly<
  { snapshot: GameSnapshot } & GameController & PresentationOptions
>) {
  const match = snapshot.match;
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(
    null,
  );
  const [confirmEndGame, setConfirmEndGame] = useState(confirmEndGameInitially);
  const [
    presentationCancellationGeneration,
    setPresentationCancellationGeneration,
  ] = useState(0);
  const transportSafe =
    connectionState === "CONNECTED" && synchronizationState === "SYNCHRONIZED";
  // The next synchronized snapshot supersedes requests from the lost connection.
  if (!transportSafe && pendingAction !== null) {
    setPendingAction(null);
    setConfirmEndGame(false);
  }
  const reducedMotion = useReducedMotion(reducedMotionOverride);
  const technicalOutcome =
    match?.outcome?.type === "TECHNICAL_DRAW" ||
    match?.outcome?.type === "TECHNICAL_ERROR";
  const presentation = useCascadePresentation({
    authoritativeBoard: match?.board ?? [],
    matchId: match?.matchId ?? "",
    roomRevision: snapshot.lobby.roomRevision,
    input: movePresentation,
    healthy: transportSafe,
    reducedMotion,
    cancellationGeneration:
      presentationCancellationGeneration + (technicalOutcome ? 1 : 0),
  });
  const boardKey = useMemo(
    () => JSON.stringify(match?.board ?? null),
    [match?.board],
  );
  const pendingRejected =
    pendingAction !== null &&
    lastActionResult?.type === "ACTION_REJECTED" &&
    lastActionResult.payload.clientActionId === pendingAction.clientActionId;
  const pendingReconciled =
    pendingAction !== null &&
    (pendingAction.matchId !== match?.matchId ||
      (pendingAction.type === "PLACE_ORB"
        ? snapshot.lobby.phase !== "RUNNING" ||
          pendingAction.turnNumber !== match.turnNumber ||
          pendingAction.substate !== match.substate ||
          pendingAction.boardKey !== boardKey
        : pendingAction.type === "ADMIN_END_GAME"
          ? snapshot.lobby.phase !== "RUNNING"
          : pendingAction.type === "ADMIN_RETURN_TO_LOBBY"
            ? snapshot.lobby.phase !== "FINISHED"
            : snapshot.category !== "ADMIN" ||
              !snapshot.pendingAdmissions.some(
                ({ id }) => id === pendingAction.pendingAdmissionId,
              )));
  const activePendingAction =
    transportSafe && !pendingRejected && !pendingReconciled
      ? pendingAction
      : null;

  if (match === null) {
    return null;
  }

  const currentPlayer = match.players.find(
    ({ turnOrderIndex }) => turnOrderIndex === match.currentTurnOrderIndex,
  );
  if (currentPlayer === undefined) {
    return null;
  }
  const localPlayer = match.players.find(
    ({ participantId }) => participantId === snapshot.participant.id,
  );
  const currentPlayerConnected =
    snapshot.lobby.roster.find(({ id }) => id === currentPlayer.participantId)
      ?.connected ?? false;
  const localCanTakeTurn =
    snapshot.lobby.phase === "RUNNING" &&
    transportSafe &&
    snapshot.lobby.adminConnected &&
    snapshot.lobby.adminHoldExpiresAt === null &&
    snapshot.participant.connected &&
    currentPlayerConnected &&
    match.substate === "AWAITING_INPUT" &&
    localPlayer !== undefined &&
    !localPlayer.eliminated &&
    localPlayer.participantId === currentPlayer.participantId &&
    activePendingAction === null &&
    !presentation.active;
  const statusText = getMatchStatus({
    snapshot,
    currentPlayer,
    currentPlayerConnected,
    localPlayer,
    connectionState,
    synchronizationState,
    pendingAction: activePendingAction,
    presentationActive: presentation.active,
  });

  const placeOrb = (row: number, column: number): void => {
    const cell = match.board[row]?.[column];
    if (
      !localCanTakeTurn ||
      cell === undefined ||
      (cell.ownerPlayerId !== null &&
        cell.ownerPlayerId !== snapshot.participant.id)
    ) {
      return;
    }
    const clientActionId = createClientActionId();
    const action: ClientAction = {
      protocolVersion: PROTOCOL_VERSION,
      type: "PLACE_ORB",
      payload: {
        clientActionId,
        matchId: match.matchId,
        turnNumber: match.turnNumber,
        row,
        column,
      },
    };
    if (sendAction(action)) {
      setPendingAction({
        type: "PLACE_ORB",
        clientActionId,
        matchId: match.matchId,
        turnNumber: match.turnNumber,
        substate: match.substate,
        boardKey,
      });
    }
  };

  const endGame = (): void => {
    if (
      snapshot.category !== "ADMIN" ||
      snapshot.lobby.phase !== "RUNNING" ||
      !transportSafe ||
      activePendingAction !== null
    ) {
      return;
    }
    const clientActionId = createClientActionId();
    const action: ClientAction = {
      protocolVersion: PROTOCOL_VERSION,
      type: "ADMIN_END_GAME",
      payload: {
        clientActionId,
        matchId: match.matchId,
        turnNumber: match.turnNumber,
      },
    };
    if (sendAction(action)) {
      setPresentationCancellationGeneration((generation) => generation + 1);
      setPendingAction({
        type: "ADMIN_END_GAME",
        clientActionId,
        matchId: match.matchId,
      });
      setConfirmEndGame(false);
    }
  };

  const returnToLobby = (): void => {
    if (
      snapshot.category !== "ADMIN" ||
      snapshot.lobby.phase !== "FINISHED" ||
      !transportSafe ||
      activePendingAction !== null
    ) {
      return;
    }
    const clientActionId = createClientActionId();
    const action: ClientAction = {
      protocolVersion: PROTOCOL_VERSION,
      type: "ADMIN_RETURN_TO_LOBBY",
      payload: {
        clientActionId,
        matchId: match.matchId,
        turnNumber: match.turnNumber,
      },
    };
    if (sendAction(action)) {
      setPendingAction({
        type: "ADMIN_RETURN_TO_LOBBY",
        clientActionId,
        matchId: match.matchId,
      });
    }
  };

  const decideAdmission = (
    pendingAdmissionId: string,
    decision: "ACCEPT" | "DENY",
  ): void => {
    if (
      snapshot.category !== "ADMIN" ||
      snapshot.lobby.phase !== "RUNNING" ||
      !transportSafe ||
      activePendingAction !== null
    ) {
      return;
    }
    const clientActionId = createClientActionId();
    const type =
      decision === "ACCEPT" ? "ADMIN_ACCEPT_REQUEST" : "ADMIN_DENY_REQUEST";
    if (
      sendAction({
        protocolVersion: PROTOCOL_VERSION,
        type,
        payload: { clientActionId, pendingAdmissionId },
      })
    ) {
      setPendingAction({
        type,
        clientActionId,
        matchId: match.matchId,
        pendingAdmissionId,
      });
    }
  };

  return (
    <div className="game-layout">
      <MatchSidebar
        snapshot={snapshot}
        statusText={statusText}
        endGamePending={activePendingAction?.type === "ADMIN_END_GAME"}
        endGameDisabled={!transportSafe || activePendingAction !== null}
        admissionPendingId={
          activePendingAction?.type === "ADMIN_ACCEPT_REQUEST" ||
          activePendingAction?.type === "ADMIN_DENY_REQUEST"
            ? activePendingAction.pendingAdmissionId
            : null
        }
        admissionControlsDisabled={
          !transportSafe || activePendingAction !== null
        }
        onAdmissionDecision={decideAdmission}
        onEndGame={() => {
          setConfirmEndGame(true);
        }}
        holdNowOverride={holdNowOverride}
      />
      <GameBoard
        board={presentation.displayedBoard}
        players={match.players}
        localParticipantId={snapshot.participant.id}
        inputAvailable={localCanTakeTurn && !presentation.active}
        wireframeColour={currentPlayer.colour}
        criticalSourceKeys={presentation.criticalSourceKeys}
        travellers={presentation.travellers}
        travelMs={presentation.travelMs}
        cascadeStatus={
          presentation.active && presentation.waveIndex !== null
            ? `Resolving cascade wave ${String(presentation.waveIndex + 1)} of ${String(presentation.totalWaves)}.`
            : null
        }
        motionStopped={reducedMotion || snapshot.lobby.phase === "FINISHED"}
        presentationPhase={presentation.phase}
        onActivate={placeOrb}
      />
      {confirmEndGame && transportSafe && !pendingRejected ? (
        <ConfirmDialog
          title="End the current game for everyone?"
          description="The board will remain unchanged until the server authoritatively returns everyone to the lobby."
          confirmLabel="End Game"
          pendingLabel="Ending game…"
          pending={activePendingAction?.type === "ADMIN_END_GAME"}
          onCancel={() => {
            setConfirmEndGame(false);
          }}
          onConfirm={endGame}
        />
      ) : null}
      {snapshot.lobby.phase === "FINISHED" && !presentation.active ? (
        <ResultDialog
          snapshot={snapshot}
          pending={activePendingAction?.type === "ADMIN_RETURN_TO_LOBBY"}
          disabled={!transportSafe || activePendingAction !== null}
          onReturnToLobby={returnToLobby}
        />
      ) : null}
    </div>
  );
}

function getMatchStatus({
  snapshot,
  currentPlayer,
  currentPlayerConnected,
  localPlayer,
  connectionState,
  synchronizationState,
  pendingAction,
  presentationActive,
}: Readonly<{
  snapshot: GameSnapshot;
  currentPlayer: NonNullable<GameSnapshot["match"]>["players"][number];
  currentPlayerConnected: boolean;
  localPlayer:
    NonNullable<GameSnapshot["match"]>["players"][number] | undefined;
  connectionState: RealtimeConnectionState | null;
  synchronizationState: RealtimeSynchronizationState | null;
  pendingAction: PendingAction | null;
  presentationActive: boolean;
}>): string {
  const match = snapshot.match;
  if (match === null) {
    return "Synchronizing game state…";
  }
  if (snapshot.lobby.phase === "FINISHED") {
    return "Match finished.";
  }
  if (connectionState !== "CONNECTED") {
    if (connectionState === "DUPLICATE_TAB") {
      return "This game session is already open in another tab.";
    }
    if (connectionState === "SESSION_INVALIDATED") {
      return "Your session is no longer available.";
    }
    if (connectionState === "PROTOCOL_MISMATCH") {
      return "Reload to use the current game protocol.";
    }
    return connectionState === "RETRY_REQUIRED"
      ? "Connection retry required."
      : "Reconnecting to the game…";
  }
  if (synchronizationState === "RECOVERING_GAP") {
    return "Recovering the latest authoritative game state…";
  }
  if (synchronizationState !== "SYNCHRONIZED") {
    return "Synchronizing game state…";
  }
  if (!snapshot.lobby.adminConnected) {
    return "Game paused — waiting for the administrator to reconnect.";
  }
  if (match.substate === "RESOLVING_CASCADE" || presentationActive) {
    return `Resolving ${currentPlayer.usernameAtStart}’s move…`;
  }
  if (!currentPlayerConnected) {
    return `Waiting for ${currentPlayer.usernameAtStart} to reconnect.`;
  }
  if (pendingAction?.type === "PLACE_ORB") {
    return "Move sent — waiting for server…";
  }
  if (localPlayer === undefined) {
    return `Spectating — ${currentPlayer.usernameAtStart}’s turn.`;
  }
  if (localPlayer.eliminated) {
    return `You are eliminated — ${currentPlayer.usernameAtStart}’s turn.`;
  }
  if (localPlayer.participantId === currentPlayer.participantId) {
    return "Your turn — choose an empty cell or one you own.";
  }
  return `${currentPlayer.usernameAtStart}’s turn.`;
}
