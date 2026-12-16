import { useEffect, useMemo, useState, type ReactNode } from "react";
import { seconds } from "./time";
import { resolveMove } from "../../engine";
import { active, colours, type Round, type Seat } from "../../shared/public";
import { GameBoard } from "../game/game-board";
import { useCascadePresentation } from "../game/use-cascade-presentation";
import { useReducedMotion } from "../game/use-reduced-motion";
import { chooseMove, fresh, play, restore, SAVE } from "./solo";

export function SoloGame() {
  const [state, setState] = useState(restore);
  const [version, restart] = useState(0);
  useEffect(() => {
    try {
      sessionStorage.setItem(SAVE, JSON.stringify(state.moves));
    } catch {
      /* Storage is optional. */
    }
  }, [state]);
  return (
    <Match
      key={version}
      round={state.round}
      previous={state.previous}
      me="you"
      enabled
      seats={[]}
      now={0}
      onMove={(row, column) => {
        setState((s) => play(s, { row, column }));
      }}
    >
      <button
        className="button button--primary"
        onClick={() => {
          setState(fresh());
          restart((n) => n + 1);
        }}
      >
        {state.round.result ? "Play again" : "Restart"}
      </button>
      <a
        className="button button--secondary"
        href="#"
        onClick={() => {
          try {
            sessionStorage.removeItem(SAVE);
          } catch {
            /* No saved game. */
          }
        }}
      >
        Home
      </a>
    </Match>
  );
}

export function Match({
  round,
  previous,
  me,
  enabled,
  seats,
  now,
  onMove,
  children,
}: {
  round: Round;
  previous: Round | null;
  me: string;
  enabled: boolean;
  seats: Seat[];
  now: number;
  onMove: (row: number, column: number) => void;
  children: ReactNode;
}) {
  const { game, id, revision, lastMove, result } = round;
  const reduced = useReducedMotion();
  const solo = me === "you";
  const turn = active(game);
  const mine = turn === me;
  const input = useMemo(() => {
    if (
      !previous ||
      !lastMove ||
      previous.id !== id ||
      previous.revision !== revision - 1
    )
      return null;
    const move = resolveMove(
      previous.game,
      active(previous.game) ?? "",
      lastMove.row,
      lastMove.column,
    );
    if (!move.accepted || !move.waves.length || move.waves.length > 32)
      return null;
    return {
      startingBoard: previous.game.board,
      matchId: id,
      roomRevision: revision,
      localSequence: revision,
      event: {
        matchId: id,
        roomRevision: revision,
        payload: {
          match: { matchId: id, board: game.board },
          moveId: String(revision),
          waves: move.waves,
        },
      },
    };
  }, [previous, lastMove, id, revision, game.board]);
  const animation = useCascadePresentation({
    authoritativeBoard: game.board,
    matchId: id,
    roomRevision: revision,
    input,
    healthy: enabled,
    reducedMotion: reduced,
    cancellationGeneration: 0,
  });
  const players = game.players.map((p, i) => ({
    ...p,
    participantId: p.id,
    usernameAtStart: round.names[i] ?? "Player",
    colour: colours[i] ?? "#fff",
    turnOrderIndex: i,
  }));
  const current = players[game.currentTurnOrderIndex];
  const busy = animation.active;
  useEffect(() => {
    if (!solo || turn !== "ion" || result || busy) return;
    const timer = setTimeout(() => {
      const move = chooseMove(game);
      if (move) onMove(move.row, move.column);
    }, 650);
    return () => {
      clearTimeout(timer);
    };
  }, [game, turn, result, solo, busy, onMove]);
  return (
    <div className="arena">
      <aside>
        <p className="eyebrow">
          {solo ? "Single player" : "Multiplayer"} · Turn {game.turnNumber}
        </p>
        <h2 role="status">
          {busy
            ? "Chain reaction"
            : (result ??
              (mine
                ? "Your turn"
                : solo
                  ? "Ion is thinking…"
                  : String(current?.usernameAtStart) + "’s turn"))}
        </h2>
        {!solo && !result ? (
          <p className="turn-clock">{seconds(round.deadline, now)} left</p>
        ) : null}
        {round.notice ? <p>{round.notice}</p> : null}
        <ul>
          {players.map((p) => {
            const seat = seats.find((s) => s.id === p.id);
            return (
              <li key={p.id} style={{ borderLeftColor: p.colour }}>
                <strong>
                  {p.usernameAtStart}
                  {!solo && p.id === me ? " (you)" : ""}
                </strong>
                <span>
                  {p.eliminated
                    ? "Out"
                    : seat?.awayUntil
                      ? "Offline " + seconds(seat.awayUntil, now)
                      : String(
                          game.board
                            .flat()
                            .reduce(
                              (n, c) =>
                                n + (c.ownerPlayerId === p.id ? c.orbCount : 0),
                              0,
                            ),
                        ) + " orbs"}
                </span>
              </li>
            );
          })}
        </ul>
        <div className="button-row">{children}</div>
      </aside>
      <GameBoard
        board={animation.displayedBoard}
        players={players}
        localParticipantId={me}
        inputAvailable={enabled && mine && !busy && !result}
        wireframeColour={current?.colour ?? "#fff"}
        criticalSourceKeys={animation.criticalSourceKeys}
        travellers={animation.travellers}
        travelMs={animation.travelMs}
        motionStopped={reduced}
        presentationPhase={animation.phase}
        onActivate={onMove}
      />
    </div>
  );
}
