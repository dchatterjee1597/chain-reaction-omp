import { useEffect, useRef, useState } from "react";

import { getSession } from "../api/client";
import type { SessionSummary } from "../api/types";
import {
  createSessionPoller,
  type SessionPoller,
} from "../transport/session-poller";

export type SessionState = Readonly<{
  session: SessionSummary | null;
  loading: boolean;
  refreshError: boolean;
  refresh: () => void;
}>;

export function useSession(): SessionState {
  const [session, setSession] = useState<SessionSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshError, setRefreshError] = useState(false);
  const pollerRef = useRef<SessionPoller | null>(null);

  useEffect(() => {
    const poller = createSessionPoller({
      load: getSession,
      onSession(nextSession) {
        setSession(nextSession);
        setLoading(false);
        setRefreshError(false);
      },
      onError() {
        setLoading(false);
        setRefreshError(true);
      },
    });
    pollerRef.current = poller;
    return () => {
      poller.stop();
      pollerRef.current = null;
    };
  }, []);

  return {
    session,
    loading,
    refreshError,
    refresh: () => {
      pollerRef.current?.refresh();
    },
  };
}
