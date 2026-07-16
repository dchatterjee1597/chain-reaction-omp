import { useEffect, useRef, useState } from "react";

import { getSession } from "../api/client";
import type { SessionSummary } from "../api/types";
import type { FullSnapshot } from "../../shared/protocol";
import {
  createRealtimeTransport,
  type RealtimeConnectionState,
  type RealtimeSynchronizationState,
  type RealtimeTransport,
  type RealtimeTransportSnapshot,
} from "../transport/realtime-transport";
import {
  createSessionPoller,
  type SessionPoller,
} from "../transport/session-poller";

export type SessionState = Readonly<{
  session: SessionSummary | null;
  loading: boolean;
  refreshError: boolean;
  connectionState: RealtimeConnectionState | null;
  synchronizationState: RealtimeSynchronizationState | null;
  mutableControlsDisabled: boolean;
  refresh: () => void;
  retryConnection: () => void;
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

export function useSession(): SessionState {
  const [session, setSession] = useState<SessionSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshError, setRefreshError] = useState(false);
  const [connectionState, setConnectionState] =
    useState<RealtimeConnectionState | null>(null);
  const [synchronizationState, setSynchronizationState] =
    useState<RealtimeSynchronizationState | null>(null);
  const pollerRef = useRef<SessionPoller | null>(null);
  const transportRef = useRef<RealtimeTransport | null>(null);
  const latestSessionRef = useRef<SessionSummary | null>(null);

  useEffect(() => {
    const poller = createSessionPoller({
      load: getSession,
      onSession(nextSession) {
        latestSessionRef.current = nextSession;
        setSession(nextSession);
        setLoading(false);
        setRefreshError(false);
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
              setRefreshError(false);
              poller.stop();
            },
            onEvent(event) {
              if (event.type !== "ADMISSION_DECIDED") {
                return;
              }
              if (event.payload.decision === "DENIED") {
                const denied: SessionSummary = {
                  category: "DENIED_ADMISSION",
                  retryAfterSeconds: event.payload.retryAfterSeconds ?? 1,
                };
                latestSessionRef.current = denied;
                setSession(denied);
                setConnectionState(null);
                setSynchronizationState(null);
                transportRef.current?.stop();
              } else if (event.payload.decision === "EXPIRED") {
                const unavailable: SessionSummary = {
                  category: "UNAUTHENTICATED",
                };
                latestSessionRef.current = unavailable;
                setSession(unavailable);
                setConnectionState(null);
                setSynchronizationState(null);
                transportRef.current?.stop();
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
  };
}
