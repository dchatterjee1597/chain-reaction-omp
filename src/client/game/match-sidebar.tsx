import type { CSSProperties, ReactNode } from "react";

import type {
  AdministratorSnapshot,
  GuestSnapshot,
  PublicMatchParticipant,
} from "../../shared/protocol";
import { ConnectionStatus } from "../components/status";
import { AdminHoldStatus } from "./admin-hold-status";

type GameSnapshot = AdministratorSnapshot | GuestSnapshot;
type PlayerColourStyle = CSSProperties &
  Readonly<{ "--player-colour": string }>;

export function MatchSidebar({
  snapshot,
  statusText,
  endGamePending,
  endGameDisabled,
  admissionPendingId,
  admissionControlsDisabled,
  onAdmissionDecision,
  onEndGame,
  holdNowOverride,
}: Readonly<{
  snapshot: GameSnapshot;
  statusText: string;
  endGamePending: boolean;
  endGameDisabled: boolean;
  admissionPendingId: string | null;
  admissionControlsDisabled: boolean;
  onAdmissionDecision: (
    pendingAdmissionId: string,
    decision: "ACCEPT" | "DENY",
  ) => void;
  onEndGame: () => void;
  holdNowOverride?: number | undefined;
}>) {
  const match = snapshot.match;
  if (match === null) {
    return null;
  }
  const players = [...match.players].sort(
    (left, right) => left.turnOrderIndex - right.turnOrderIndex,
  );
  const playerIds = new Set(players.map(({ participantId }) => participantId));
  const spectators = snapshot.lobby.roster.filter(
    ({ id }) => !playerIds.has(id),
  );
  const roomFull = snapshot.lobby.roster.length >= 8;

  return (
    <aside className="match-sidebar" aria-label="Match details">
      <section className="match-status" aria-labelledby="match-status-title">
        <p className="eyebrow">Match status</p>
        <h2 id="match-status-title">
          {snapshot.lobby.phase === "FINISHED" ? "Finished" : "In progress"}
        </h2>
        <p
          className="match-status__message"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {statusText}
        </p>
        {snapshot.lobby.adminHoldExpiresAt === null ? null : (
          <AdminHoldStatus
            expiresAt={snapshot.lobby.adminHoldExpiresAt}
            nowOverride={holdNowOverride}
          />
        )}
      </section>

      <section className="match-roster" aria-labelledby="active-players-title">
        <h2 id="active-players-title">Turn order</h2>
        <ol className="match-player-list">
          {players.map((player) => (
            <MatchPlayerRow
              key={player.participantId}
              player={player}
              connected={
                snapshot.lobby.roster.find(
                  ({ id }) => id === player.participantId,
                )?.connected ?? false
              }
              isCurrent={player.turnOrderIndex === match.currentTurnOrderIndex}
              isLocal={player.participantId === snapshot.participant.id}
              isAdmin={
                snapshot.lobby.roster.find(
                  ({ id }) => id === player.participantId,
                )?.isAdmin ?? false
              }
            />
          ))}
        </ol>
      </section>

      {spectators.length === 0 ? null : (
        <section
          className="match-roster match-roster--spectators"
          aria-labelledby="spectators-title"
        >
          <h2 id="spectators-title">Spectating</h2>
          <ul className="spectator-list">
            {spectators.map((spectator) => (
              <li key={spectator.id} className="spectator-row">
                <div>
                  <strong>{spectator.username}</strong>
                  <div className="badge-row">
                    {spectator.isAdmin ? (
                      <span className="badge">Administrator</span>
                    ) : null}
                    {spectator.id === snapshot.participant.id ? (
                      <span className="badge badge--quiet">You</span>
                    ) : null}
                  </div>
                </div>
                <div className="spectator-row__status">
                  <span>Spectator</span>
                  <ConnectionStatus connected={spectator.connected} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {snapshot.category === "ADMIN" && snapshot.lobby.phase === "RUNNING" ? (
        <>
          {snapshot.pendingAdmissions.length === 0 ? null : (
            <section
              className="match-roster"
              aria-labelledby="match-pending-admissions-title"
            >
              <h2 id="match-pending-admissions-title">
                Pending admission requests
              </h2>
              <ul className="pending-list">
                {snapshot.pendingAdmissions.map((pending) => (
                  <li key={pending.id} className="pending-item">
                    <strong>{pending.proposedUsername}</strong>
                    <div className="button-row button-row--compact">
                      <button
                        className="button button--success"
                        type="button"
                        disabled={
                          admissionControlsDisabled ||
                          roomFull ||
                          admissionPendingId === pending.id
                        }
                        title={
                          roomFull ? "The approved room is full" : undefined
                        }
                        onClick={() => {
                          onAdmissionDecision(pending.id, "ACCEPT");
                        }}
                      >
                        Accept
                      </button>
                      <button
                        className="button button--danger-quiet"
                        type="button"
                        disabled={
                          admissionControlsDisabled ||
                          admissionPendingId === pending.id
                        }
                        onClick={() => {
                          onAdmissionDecision(pending.id, "DENY");
                        }}
                      >
                        Deny
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="match-admin-control" aria-label="Administrator">
            <button
              className="button button--danger button--full game-end-button"
              type="button"
              disabled={endGameDisabled}
              onClick={onEndGame}
            >
              {endGamePending ? "Ending game…" : "End Game"}
            </button>
          </section>
        </>
      ) : null}
    </aside>
  );
}

function MatchPlayerRow({
  player,
  connected,
  isCurrent,
  isLocal,
  isAdmin,
}: Readonly<{
  player: PublicMatchParticipant;
  connected: boolean;
  isCurrent: boolean;
  isLocal: boolean;
  isAdmin: boolean;
}>) {
  const colourStyle: PlayerColourStyle = {
    "--player-colour": player.colour,
  };
  const identity: ReactNode = isCurrent ? (
    <strong>{player.usernameAtStart}</strong>
  ) : (
    <span>{player.usernameAtStart}</span>
  );

  return (
    <li
      className={
        player.eliminated
          ? "match-player-row match-player-row--eliminated"
          : "match-player-row"
      }
      data-current-turn={isCurrent || undefined}
    >
      <span
        className="match-player-row__colour"
        style={colourStyle}
        aria-hidden="true"
      />
      <div className="match-player-row__body">
        <div className="match-player-row__identity">
          {identity}
          <div className="badge-row">
            {isAdmin ? <span className="badge">Administrator</span> : null}
            {isLocal ? <span className="badge badge--quiet">You</span> : null}
          </div>
        </div>
        <div className="match-player-row__states">
          {isCurrent ? <span>Current turn</span> : null}
          <ConnectionStatus connected={connected} />
          {player.eliminated ? (
            <span className="eliminated-state">
              <span aria-hidden="true">×</span> Eliminated
            </span>
          ) : null}
        </div>
      </div>
    </li>
  );
}
