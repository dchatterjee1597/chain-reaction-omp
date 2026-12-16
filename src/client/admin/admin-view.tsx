import { useEffect, useState } from "react";

import {
  acceptAdmission,
  denyAdmission,
  loginAdministrator,
  logoutAdministrator,
} from "../api/client";
import type { SessionSummary } from "../api/types";
import { AppFooter, PageLayout, SectionCard } from "../components/layout";
import {
  ActionError,
  ConnectionStatus,
  StatusBanner,
} from "../components/status";
import { useActionRequest } from "../hooks/use-action-request";
import { LobbyView } from "../lobby/lobby-view";
import { formatDuration } from "../utils/format";

export function AdminLoginView({
  onAuthenticated,
}: Readonly<{ onAuthenticated: () => void }>) {
  const [passphrase, setPassphrase] = useState("");
  const [showPassphrase, setShowPassphrase] = useState(false);
  const action = useActionRequest(onAuthenticated);

  return (
    <PageLayout
      eyebrow="Administrator"
      title="Open the private room"
      description="Use the generated administrator credential saved in your password manager."
    >
      <form
        className="form-stack auth-form"
        onSubmit={(event) => {
          event.preventDefault();
          action.run((clientActionId, signal) =>
            loginAdministrator({ clientActionId, passphrase }, signal),
          );
        }}
      >
        <label htmlFor="admin-passphrase">Administrator passphrase</label>
        <div className="field-row">
          <input
            id="admin-passphrase"
            name="passphrase"
            type={showPassphrase ? "text" : "password"}
            value={passphrase}
            autoComplete="current-password"
            minLength={43}
            maxLength={43}
            pattern="[A-Za-z0-9_\-]{43}"
            required
            disabled={action.pending}
            onChange={(event) => {
              setPassphrase(event.currentTarget.value);
            }}
          />
          <button
            className="button button--secondary"
            type="button"
            aria-pressed={showPassphrase}
            disabled={action.pending}
            onClick={() => {
              setShowPassphrase((visible) => !visible);
            }}
          >
            {showPassphrase ? "Hide" : "Show"}
          </button>
        </div>
        <p className="field-help">Password-manager paste is supported.</p>
        <button
          className="button button--primary button--full"
          type="submit"
          disabled={action.pending}
        >
          {action.pending ? "Signing in…" : "Sign in"}
        </button>
      </form>

      {action.error === null ? null : (
        <div className="auth-error" role="alert">
          <strong>
            {action.error.retryAfterSeconds === null
              ? "Administrator sign-in failed."
              : "Administrator sign-in is temporarily unavailable."}
          </strong>
          <p>
            {action.error.retryAfterSeconds === null
              ? "Try again with the saved administrator credential."
              : `Try again in about ${formatDuration(action.error.retryAfterSeconds)}.`}
          </p>
          <button
            className="button button--secondary"
            type="button"
            disabled={action.pending}
            onClick={action.retry}
          >
            Retry sign-in
          </button>
        </div>
      )}
      <AppFooter />
    </PageLayout>
  );
}

export function AdminDashboard({
  session,
  onRefresh,
  preview = false,
  interactionDisabled = false,
}: Readonly<{
  session: Extract<SessionSummary, { category: "ADMIN" }>;
  onRefresh: () => void;
  preview?: boolean;
  interactionDisabled?: boolean;
}>) {
  const action = useActionRequest(onRefresh);
  const roomFull = session.lobby.roster.length >= 8;

  return (
    <PageLayout
      eyebrow="Administrator room"
      title={`Welcome, ${session.participant.username}`}
      description="Approve guests and prepare the authoritative ready lobby."
      wide
    >
      <div className="admin-toolbar">
        <div>
          <ConnectionStatus connected={session.participant.connected} />
          {!session.participant.connected ? (
            <p className="field-help">
              Waiting for realtime connection. This HTTP session does not count
              as live presence.
            </p>
          ) : null}
        </div>
        <button
          className="button button--secondary"
          type="button"
          disabled={action.pending || preview || interactionDisabled}
          onClick={() => {
            action.run((clientActionId, signal) =>
              logoutAdministrator({ clientActionId }, signal),
            );
          }}
        >
          Logout
        </button>
      </div>

      <SectionCard
        title="Pending admission requests"
        description="Pending requests do not consume approved room positions."
      >
        {session.pendingAdmissions.length === 0 ? (
          <p className="empty-state">No one is waiting for approval.</p>
        ) : (
          <ul className="pending-list">
            {session.pendingAdmissions.map((pending) => {
              return (
                <li key={pending.id} className="pending-item">
                  <div>
                    <strong>{pending.proposedUsername}</strong>
                    <PendingExpiry expiresAt={pending.expiresAt} />
                  </div>
                  <div className="button-row button-row--compact">
                    <button
                      className="button button--success"
                      type="button"
                      disabled={
                        action.pending ||
                        roomFull ||
                        preview ||
                        interactionDisabled
                      }
                      title={roomFull ? "The approved room is full" : undefined}
                      onClick={() => {
                        action.run((clientActionId, signal) =>
                          acceptAdmission(
                            pending.id,
                            { clientActionId },
                            signal,
                          ),
                        );
                      }}
                    >
                      Accept
                    </button>
                    <button
                      className="button button--danger-quiet"
                      type="button"
                      disabled={
                        action.pending || preview || interactionDisabled
                      }
                      onClick={() => {
                        action.run((clientActionId, signal) =>
                          denyAdmission(pending.id, { clientActionId }, signal),
                        );
                      }}
                    >
                      Deny
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {roomFull && session.pendingAdmissions.length > 0 ? (
          <StatusBanner tone="warning">
            The approved room is full. Acceptance remains unavailable until a
            lobby guest is removed.
          </StatusBanner>
        ) : null}
      </SectionCard>

      {action.error === null ? null : (
        <ActionError
          retryAfterSeconds={action.error.retryAfterSeconds}
          onRetry={action.retry}
          onDismiss={action.clearError}
        />
      )}

      <LobbyView
        key={JSON.stringify([
          session.participant.id,
          session.participant.username,
        ])}
        snapshot={session.lobby}
        administratorView
        onRefresh={onRefresh}
        preview={preview}
        interactionDisabled={interactionDisabled}
      />
      <AppFooter />
    </PageLayout>
  );
}

function PendingExpiry({ expiresAt }: Readonly<{ expiresAt: number }>) {
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null);

  useEffect(() => {
    const update = (): void => {
      setRemainingSeconds(
        Math.max(0, Math.ceil((expiresAt - Date.now()) / 1_000)),
      );
    };
    const initialTimer = setTimeout(update, 0);
    const interval = setInterval(update, 5_000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [expiresAt]);

  return (
    <p>
      {remainingSeconds === null
        ? "Checking remaining validity…"
        : `Expires in about ${formatDuration(remainingSeconds)}.`}
    </p>
  );
}
