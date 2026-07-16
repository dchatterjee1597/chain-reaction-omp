import type { ReactNode } from "react";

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
