import type { ReactNode } from "react";

import type { RealtimeConnectionState } from "../transport/realtime-transport";
import { formatDuration } from "../utils/format";

export function StatusBanner({
  tone,
  children,
  live = false,
}: Readonly<{
  tone: "neutral" | "success" | "danger" | "warning";
  children: ReactNode;
  live?: boolean;
}>) {
  return (
    <div
      className={`status-banner status-banner--${tone}`}
      role={tone === "danger" ? "alert" : "status"}
      aria-live={live ? "polite" : "off"}
    >
      {children}
    </div>
  );
}

export function ConnectionStatus({
  connected,
}: Readonly<{ connected: boolean }>) {
  return (
    <span
      className={connected ? "connection connection--online" : "connection"}
    >
      <span className="connection__marker" aria-hidden="true" />
      {connected ? "Connected" : "Disconnected"}
    </span>
  );
}

export function RealtimeStatus({
  state,
  onRetry,
}: Readonly<{
  state: RealtimeConnectionState | null;
  onRetry: () => void;
}>) {
  if (state === null) {
    return null;
  }
  if (state === "CONNECTED") {
    return <StatusBanner tone="success">Connected</StatusBanner>;
  }
  if (state === "CONNECTING") {
    return (
      <StatusBanner tone="neutral" live>
        Connecting…
      </StatusBanner>
    );
  }
  if (state === "RECONNECTING") {
    return (
      <StatusBanner tone="warning" live>
        Reconnecting…
      </StatusBanner>
    );
  }
  if (state === "RETRY_REQUIRED") {
    return (
      <StatusBanner tone="warning" live>
        Reconnecting… Automatic attempts paused.
        <button className="button button--text" type="button" onClick={onRetry}>
          Retry connection
        </button>
      </StatusBanner>
    );
  }
  if (state === "DUPLICATE_TAB") {
    return (
      <StatusBanner tone="danger" live>
        <strong>Duplicate tab</strong>
        <span>This game session is already open in another tab.</span>
      </StatusBanner>
    );
  }
  if (state === "SESSION_INVALIDATED") {
    return (
      <StatusBanner tone="danger" live>
        <strong>Session invalidated</strong>
        <span>Sign in or join again to continue.</span>
      </StatusBanner>
    );
  }
  if (state === "TECHNICAL_UNAVAILABLE") {
    return null;
  }
  return (
    <StatusBanner tone="danger" live>
      <strong>Protocol update required</strong>
      <span>Reload this page to use the current game protocol.</span>
    </StatusBanner>
  );
}

export function ActionError({
  retryAfterSeconds,
  onRetry,
  onDismiss,
}: Readonly<{
  retryAfterSeconds: number | null;
  onRetry: () => void;
  onDismiss: () => void;
}>) {
  const rateLimited = retryAfterSeconds !== null;
  return (
    <div className="action-error" role="alert">
      <div>
        <strong>
          {rateLimited
            ? "This action is temporarily unavailable."
            : "That action could not be completed."}
        </strong>
        <p>
          {rateLimited
            ? `Try again in about ${formatDuration(retryAfterSeconds)}.`
            : "Your current room state was not changed."}
        </p>
      </div>
      <div className="button-row button-row--compact">
        <button
          className="button button--secondary"
          type="button"
          onClick={onRetry}
        >
          Retry
        </button>
        <button
          className="button button--text"
          type="button"
          onClick={onDismiss}
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
