import { useEffect, useRef, useState } from "react";

import { getSession } from "../api/client";
import type { SessionSummary } from "../api/types";
import type {
  ClientAction,
  FullSnapshot,
  ServerEvent,
} from "../../shared/protocol";
import {
  createRealtimeTransport,
  type RealtimeEventContext,
  type RealtimeConnectionState,
  type RealtimeSynchronizationState,
  type RealtimeTransport,
  type RealtimeTransportSnapshot,
} from "../transport/realtime-transport";
import type { MovePresentationInput } from "../game/presentation";
import {
  createSessionPoller,
  type SessionPoller,
} from "../transport/session-poller";

export type SessionState = Readonly<{
  session: SessionSummary | null;
  realtimeSnapshot: FullSnapshot | null;
  movePresentation?: MovePresentationInput | null;
  lastActionResult: Extract<
    ServerEvent,
    { type: "ACTION_ACCEPTED" | "ACTION_REJECTED" }
  > | null;
  loading: boolean;
  refreshError: boolean;
  connectionState: RealtimeConnectionState | null;
  synchronizationState: RealtimeSynchronizationState | null;
  mutableControlsDisabled: boolean;
  refresh: () => void;
  retryConnection: () => void;
  sendRealtimeAction: (action: ClientAction) => boolean;
}>;

function sessionFromSnapshot(
  snapshot: FullSnapshot,
  previous: SessionSummary | null,
): SessionSummary | null {
  if (snapshot.category === "ADMIN") {
    return {
      category: "ADMIN",
      participant: snapshot.participant,
      phase: snapshot.lobby.phase,
      roomRevision: snapshot.lobby.roomRevision,
      roster: snapshot.lobby.roster,
      lobby: snapshot.lobby,
      pendingAdmissions: snapshot.pendingAdmissions,
    };
  }
  if (snapshot.category === "GUEST") {
    return {
      category: "GUEST",
      participant: snapshot.participant,
      phase: snapshot.lobby.phase,
      roomRevision: snapshot.lobby.roomRevision,
      lobby: snapshot.lobby,
    };
  }
  if (snapshot.category === "PENDING_ADMISSION") {
    return {
      category: "PENDING_ADMISSION",
      requestId: snapshot.request.id,
      proposedUsername: snapshot.request.proposedUsername,
      expiresAt: snapshot.request.expiresAt,
    };
  }
  if (previous?.category !== "INVITATION_ACCESS") {
    return previous;
  }
  return {
    category: "INVITATION_ACCESS",
    expiresAt: previous.expiresAt,
    hostAvailable: snapshot.hostAvailable,
    roomFull: snapshot.roomFull,
  };
}

function supportsRealtime(session: SessionSummary): boolean {
  return (
    session.category === "ADMIN" ||
    session.category === "GUEST" ||
    session.category === "PENDING_ADMISSION" ||
    session.category === "INVITATION_ACCESS"
  );
}

function realtimePrincipal(session: SessionSummary | null): string | null {
  return session !== null && supportsRealtime(session)
    ? session.category
    : null;
}

export function useSession(): SessionState {
  const [session, setSession] = useState<SessionSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshError, setRefreshError] = useState(false);
  const [connectionState, setConnectionState] =
    useState<RealtimeConnectionState | null>(null);
  const [synchronizationState, setSynchronizationState] =
    useState<RealtimeSynchronizationState | null>(null);
  const [realtimeSnapshot, setRealtimeSnapshot] = useState<FullSnapshot | null>(
    null,
  );
  const [movePresentation, setMovePresentation] =
    useState<MovePresentationInput | null>(null);
  const [lastActionResult, setLastActionResult] = useState<Extract<
    ServerEvent,
    { type: "ACTION_ACCEPTED" | "ACTION_REJECTED" }
  > | null>(null);
  const pollerRef = useRef<SessionPoller | null>(null);
  const transportRef = useRef<RealtimeTransport | null>(null);
  const latestSessionRef = useRef<SessionSummary | null>(null);
  const presentationSequenceRef = useRef(0);

  useEffect(() => {
    if (session?.category !== "DENIED_ADMISSION") return;
    const timer = setTimeout(
      () => pollerRef.current?.refresh(),
      session.retryAfterSeconds * 1_000,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [session]);

  useEffect(() => {
    const poller = createSessionPoller({
      load: getSession,
      onSession(nextSession) {
        if (
          realtimePrincipal(latestSessionRef.current) !==
          realtimePrincipal(nextSession)
        ) {
          transportRef.current?.stop();
          transportRef.current = null;
          setRealtimeSnapshot(null);
          setMovePresentation(null);
          setConnectionState(null);
          setSynchronizationState(null);
        }
        latestSessionRef.current = nextSession;
        setSession(nextSession);
        setLoading(false);
        setRefreshError(false);
        if (nextSession.category === "TECHNICAL_UNAVAILABLE") {
          transportRef.current?.stop();
          transportRef.current = null;
          setRealtimeSnapshot(null);
          setMovePresentation(null);
          setConnectionState(null);
          setSynchronizationState(null);
          poller.pause();
          return;
        }
        if (supportsRealtime(nextSession) && transportRef.current === null) {
          transportRef.current = createRealtimeTransport({
            onState(state: RealtimeTransportSnapshot) {
              setConnectionState(state.connectionState);
              setSynchronizationState(state.synchronizationState);
              if (state.connectionState === "SESSION_INVALIDATED") {
                const invalidated: SessionSummary = {
                  category: "UNAUTHENTICATED",
                };
                latestSessionRef.current = invalidated;
                setSession(invalidated);
                setRealtimeSnapshot(null);
                setMovePresentation(null);
                transportRef.current?.stop();
                transportRef.current = null;
              }
              if (state.connectionState === "TECHNICAL_UNAVAILABLE") {
                const unavailable: SessionSummary = {
                  category: "TECHNICAL_UNAVAILABLE",
                };
                latestSessionRef.current = unavailable;
                setSession(unavailable);
                setRealtimeSnapshot(null);
                setMovePresentation(null);
                poller.refresh();
              }
              if (
                state.connectionState !== "CONNECTED" ||
                state.synchronizationState !== "SYNCHRONIZED"
              ) {
                setMovePresentation(null);
              }
            },
            onSnapshot(snapshot) {
              const synchronizedSession = sessionFromSnapshot(
                snapshot,
                latestSessionRef.current,
              );
              if (synchronizedSession !== null) {
                latestSessionRef.current = synchronizedSession;
                setSession(synchronizedSession);
              }
              setRealtimeSnapshot(snapshot);
              setMovePresentation((current) => {
                if (current === null) {
                  return null;
                }
                const snapshotMatchId =
                  snapshot.category === "ADMIN" || snapshot.category === "GUEST"
                    ? (snapshot.match?.matchId ?? null)
                    : null;
                return snapshotMatchId === current.matchId ? current : null;
              });
              setRefreshError(false);
              poller.pause();
            },
            onEvent(event, context: RealtimeEventContext) {
              if (event.type === "MOVE_RESOLUTION") {
                const prior = context.fullSnapshotBeforeEvent;
                const priorMatch =
                  prior?.category === "ADMIN" || prior?.category === "GUEST"
                    ? prior.match
                    : null;
                if (
                  priorMatch?.matchId === event.matchId &&
                  priorMatch.matchId === event.payload.match.matchId &&
                  context.activeMatchIdBeforeEvent === event.matchId
                ) {
                  presentationSequenceRef.current += 1;
                  setMovePresentation({
                    event,
                    startingBoard: priorMatch.board,
                    matchId: priorMatch.matchId,
                    roomRevision: event.roomRevision,
                    localSequence: presentationSequenceRef.current,
                  });
                }
              }
              if (
                event.type === "ACTION_ACCEPTED" ||
                event.type === "ACTION_REJECTED"
              ) {
                setLastActionResult(event);
              }
              if (event.type !== "ADMISSION_DECIDED") {
                return;
              }
              transportRef.current?.stop();
              transportRef.current = null;
              if (event.payload.decision === "DENIED") {
                const denied: SessionSummary = {
                  category: "DENIED_ADMISSION",
                  retryAfterSeconds: event.payload.retryAfterSeconds ?? 1,
                };
                latestSessionRef.current = denied;
                setSession(denied);
                setConnectionState(null);
                setSynchronizationState(null);
                setRealtimeSnapshot(null);
                setMovePresentation(null);
              } else if (event.payload.decision === "EXPIRED") {
                const unavailable: SessionSummary = {
                  category: "UNAUTHENTICATED",
                };
                latestSessionRef.current = unavailable;
                setSession(unavailable);
                setConnectionState(null);
                setSynchronizationState(null);
                setRealtimeSnapshot(null);
                setMovePresentation(null);
              } else {
                setConnectionState(null);
                setSynchronizationState(null);
                setRealtimeSnapshot(null);
                setMovePresentation(null);
                poller.refresh();
              }
            },
          });
        }
      },
      onError() {
        setLoading(false);
        setRefreshError(true);
      },
    });
    pollerRef.current = poller;
    return () => {
      poller.stop();
      transportRef.current?.stop();
      transportRef.current = null;
      pollerRef.current = null;
    };
  }, []);

  return {
    session,
    realtimeSnapshot,
    movePresentation,
    lastActionResult,
    loading,
    refreshError,
    connectionState,
    synchronizationState,
    mutableControlsDisabled:
      connectionState !== null &&
      (connectionState !== "CONNECTED" ||
        synchronizationState !== "SYNCHRONIZED"),
    refresh: () => {
      pollerRef.current?.refresh();
    },
    retryConnection: () => {
      transportRef.current?.retry();
    },
    sendRealtimeAction: (action) => transportRef.current?.send(action) ?? false,
  };
}
