import { useState } from "react";

import {
  editUsername,
  removeParticipant,
  setLobbyRole,
  setReady,
  startGame,
} from "../api/client";
import type { LobbyRole, LobbySnapshot, PublicParticipant } from "../api/types";
import { ConfirmDialog } from "../components/confirm-dialog";
import { SectionCard } from "../components/layout";
import {
  ActionError,
  ConnectionStatus,
  StatusBanner,
} from "../components/status";
import { useActionRequest } from "../hooks/use-action-request";
import { PrerequisiteChecklist } from "./prerequisite-checklist";

export function LobbyView({
  snapshot,
  administratorView,
  onRefresh,
  preview = false,
  interactionDisabled = false,
}: Readonly<{
  snapshot: LobbySnapshot;
  administratorView: boolean;
  onRefresh: () => void;
  preview?: boolean;
  interactionDisabled?: boolean;
}>) {
  const action = useActionRequest(onRefresh);
  const currentParticipant = snapshot.roster.find(
    ({ id }) => id === snapshot.currentParticipantId,
  );
  const [username, setUsername] = useState(currentParticipant?.username ?? "");
  const [removalTarget, setRemovalTarget] = useState<PublicParticipant | null>(
    null,
  );

  if (currentParticipant === undefined) {
    return (
      <StatusBanner tone="danger">
        Your participant identity is no longer available. Refresh this page to
        continue safely.
      </StatusBanner>
    );
  }

  if (snapshot.phase !== "LOBBY") {
    return (
      <PhasePlaceholder
        phase={snapshot.phase}
        username={currentParticipant.username}
      />
    );
  }

  const playing = snapshot.roster.filter(
    ({ lobbyRole }) => lobbyRole === "PLAYING",
  );
  const spectating = snapshot.roster.filter(
    ({ lobbyRole }) => lobbyRole === "SPECTATING",
  );
  const controlsDisabled = action.pending || preview || interactionDisabled;

  const changeRole = (lobbyRole: LobbyRole): void => {
    action.run((clientActionId, signal) =>
      setLobbyRole({ clientActionId, lobbyRole }, signal),
    );
  };

  return (
    <div className="lobby-layout">
      {!snapshot.adminConnected ? (
        <StatusBanner tone="warning" live>
          Waiting for the realtime administrator connection. HTTP login alone
          does not make the host live.
        </StatusBanner>
      ) : null}

      <div className="lobby-grid">
        <div className="lobby-main">
          <SectionCard
            title="Playing"
            description="Selected participants must be connected and ready before the match can start."
          >
            <RosterList
              participants={playing}
              currentParticipantId={snapshot.currentParticipantId}
              administratorView={administratorView}
              canRemove={!controlsDisabled}
              onRemove={setRemovalTarget}
            />
          </SectionCard>

          {spectating.length === 0 ? null : (
            <SectionCard
              title="Spectating"
              description="Spectators do not need to become ready and will not enter the active match roster."
              tone="quiet"
            >
              <RosterList
                participants={spectating}
                currentParticipantId={snapshot.currentParticipantId}
                administratorView={administratorView}
                canRemove={!controlsDisabled}
                onRemove={setRemovalTarget}
              />
            </SectionCard>
          )}

          <SectionCard title="Your lobby settings">
            <form
              className="form-stack"
              onSubmit={(event) => {
                event.preventDefault();
                action.run((clientActionId, signal) =>
                  editUsername({ clientActionId, username }, signal),
                );
              }}
            >
              <label htmlFor="lobby-username">Username</label>
              <div className="field-row">
                <input
                  id="lobby-username"
                  name="username"
                  value={username}
                  maxLength={256}
                  autoComplete="off"
                  disabled={controlsDisabled}
                  onChange={(event) => {
                    setUsername(event.currentTarget.value);
                  }}
                />
                <button
                  className="button button--secondary"
                  type="submit"
                  disabled={
                    controlsDisabled || username === currentParticipant.username
                  }
                >
                  Save name
                </button>
              </div>
              <p className="field-help">
                The server trims, normalizes, and verifies 1–20 visible
                characters. A saved change resets Ready.
              </p>
            </form>

            {currentParticipant.isAdmin ? (
              <p className="locked-setting">
                <span aria-hidden="true">🔒</span> Administrator role: Playing
              </p>
            ) : (
              <div className="form-stack">
                <label htmlFor="lobby-role">Role for the next match</label>
                <select
                  id="lobby-role"
                  value={currentParticipant.lobbyRole}
                  disabled={controlsDisabled}
                  onChange={(event) => {
                    changeRole(event.currentTarget.value as LobbyRole);
                  }}
                >
                  <option value="PLAYING">Playing</option>
                  <option value="SPECTATING">Spectating</option>
                </select>
                <p className="field-help">Changing role resets Ready.</p>
              </div>
            )}

            {currentParticipant.lobbyRole === "PLAYING" ? (
              <div className="ready-control">
                <div>
                  <strong>
                    {currentParticipant.ready ? "Ready to play" : "Not ready"}
                  </strong>
                  <p>
                    {currentParticipant.connected
                      ? "Set your status for the next match."
                      : "Reconnect through the realtime channel before becoming ready."}
                  </p>
                </div>
                <button
                  className={
                    currentParticipant.ready
                      ? "button button--secondary"
                      : "button button--success"
                  }
                  type="button"
                  disabled={controlsDisabled || !currentParticipant.connected}
                  onClick={() => {
                    action.run((clientActionId, signal) =>
                      setReady(
                        {
                          clientActionId,
                          ready: !currentParticipant.ready,
                        },
                        signal,
                      ),
                    );
                  }}
                >
                  {currentParticipant.ready ? "Set Not Ready" : "Set Ready"}
                </button>
              </div>
            ) : null}
          </SectionCard>
        </div>

        <aside className="lobby-sidebar" aria-label="Game start">
          <SectionCard
            title="Start requirements"
            description={`Authoritative room revision ${String(snapshot.roomRevision)}`}
          >
            <PrerequisiteChecklist prerequisites={snapshot.prerequisites} />
            {administratorView ? (
              <button
                className="button button--primary button--full"
                type="button"
                disabled={
                  controlsDisabled || !snapshot.prerequisites.allSatisfied
                }
                onClick={() => {
                  action.run((clientActionId, signal) =>
                    startGame({ clientActionId }, signal),
                  );
                }}
              >
                {action.pending ? "Working…" : "Start Game"}
              </button>
            ) : (
              <p className="field-help">
                The administrator starts the match after every requirement is
                satisfied.
              </p>
            )}
          </SectionCard>
        </aside>
      </div>

      {action.error === null ? null : (
        <ActionError
          retryAfterSeconds={action.error.retryAfterSeconds}
          onRetry={action.retry}
          onDismiss={action.clearError}
        />
      )}

      {removalTarget === null ? null : (
        <ConfirmDialog
          title={`Remove ${removalTarget.username}?`}
          description="Their approved room position and guest sessions will be revoked. They will need a new admission request to return."
          confirmLabel="Remove guest"
          pending={action.pending}
          onCancel={() => {
            setRemovalTarget(null);
          }}
          onConfirm={() => {
            action.run((clientActionId, signal) =>
              removeParticipant(removalTarget.id, { clientActionId }, signal),
            );
            setRemovalTarget(null);
          }}
        />
      )}
    </div>
  );
}

function RosterList({
  participants,
  currentParticipantId,
  administratorView,
  canRemove,
  onRemove,
}: Readonly<{
  participants: readonly PublicParticipant[];
  currentParticipantId: string;
  administratorView: boolean;
  canRemove: boolean;
  onRemove: (participant: PublicParticipant) => void;
}>) {
  return (
    <ul className="roster-list">
      {participants.map((participant) => (
        <li key={participant.id} className="roster-item">
          <div className="roster-item__identity">
            <strong>{participant.username}</strong>
            <div className="badge-row">
              {participant.isAdmin ? (
                <span className="badge">Administrator</span>
              ) : null}
              {participant.id === currentParticipantId ? (
                <span className="badge badge--quiet">You</span>
              ) : null}
            </div>
          </div>
          <div className="roster-item__status">
            <span>
              {participant.lobbyRole === "PLAYING" ? "Playing" : "Spectating"}
            </span>
            <span>
              {participant.lobbyRole === "PLAYING"
                ? participant.ready
                  ? "Ready"
                  : "Not Ready"
                : "Ready not required"}
            </span>
            <ConnectionStatus connected={participant.connected} />
          </div>
          {administratorView && !participant.isAdmin ? (
            <button
              className="button button--danger-quiet"
              type="button"
              disabled={!canRemove}
              onClick={() => {
                onRemove(participant);
              }}
            >
              Remove
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function PhasePlaceholder({
  phase,
  username,
}: Readonly<{ phase: "RUNNING" | "FINISHED"; username: string }>) {
  return (
    <SectionCard
      title={phase === "RUNNING" ? "Match started" : "Match finished"}
      description={`Signed in as ${username}. Lobby editing is unavailable during this phase.`}
    >
      <StatusBanner tone="neutral" live>
        {phase === "RUNNING"
          ? "Match started — game interface pending"
          : "Match finished — outcome interface pending"}
      </StatusBanner>
    </SectionCard>
  );
}
