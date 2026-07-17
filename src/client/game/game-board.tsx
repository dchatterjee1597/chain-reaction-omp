import type { CSSProperties } from "react";

import type {
  ProtocolBoard,
  PublicMatchParticipant,
} from "../../shared/protocol";

type PlayerColourStyle = CSSProperties &
  Readonly<{ "--player-colour": string }>;

export function GameBoard({
  board,
  players,
  localParticipantId,
  inputAvailable,
  wireframeColour,
  onActivate,
}: Readonly<{
  board: ProtocolBoard;
  players: readonly PublicMatchParticipant[];
  localParticipantId: string;
  inputAvailable: boolean;
  wireframeColour: string;
  onActivate: (row: number, column: number) => void;
}>) {
  const playersById = new Map(
    players.map((player) => [player.participantId, player] as const),
  );
  const boardStyle: PlayerColourStyle = {
    "--player-colour": wireframeColour,
  };

  return (
    <section className="game-board-panel" aria-labelledby="game-board-title">
      <div className="game-board-heading">
        <div>
          <p className="eyebrow">Authoritative board</p>
          <h2 id="game-board-title">11 × 6 grid</h2>
        </div>
        <p>Rows 1–6 · Columns 1–11</p>
      </div>
      <div
        className="game-board"
        style={boardStyle}
        aria-label="Chain Reaction game board"
      >
        {board.flatMap((rowCells, row) =>
          rowCells.map((cell, column) => {
            const owner =
              cell.ownerPlayerId === null
                ? null
                : (playersById.get(cell.ownerPlayerId) ?? null);
            const available =
              inputAvailable &&
              (cell.ownerPlayerId === null ||
                cell.ownerPlayerId === localParticipantId);
            const occupancy =
              owner === null
                ? "Empty"
                : `Owned by ${owner.usernameAtStart}, ${String(cell.orbCount)} ${cell.orbCount === 1 ? "orb" : "orbs"}`;
            const ownerStyle: PlayerColourStyle | undefined =
              owner === null ? undefined : { "--player-colour": owner.colour };

            return (
              <button
                key={`${String(row)}:${String(column)}`}
                className={
                  owner === null ? "game-cell" : "game-cell game-cell--occupied"
                }
                type="button"
                data-game-cell
                data-row={row}
                data-column={column}
                aria-label={`Row ${String(row + 1)}, column ${String(column + 1)}. ${occupancy}. ${available ? "Available to you" : "Not available to you"}.`}
                disabled={!available}
                onClick={() => {
                  onActivate(row, column);
                }}
              >
                {owner === null ? null : (
                  <span
                    className="game-cell__count"
                    style={ownerStyle}
                    aria-hidden="true"
                  >
                    {cell.orbCount}
                  </span>
                )}
              </button>
            );
          }),
        )}
      </div>
    </section>
  );
}
