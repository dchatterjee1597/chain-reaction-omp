import { useEffect, useRef, useState } from "react";
import {
  SEATS,
  type Round,
  type Update,
  type Command,
} from "../../shared/public";
import { seconds } from "./time";
import { Match } from "./match";

interface Snapshot {
  update: Update;
  previous: Round | null;
  offset: number;
}
function useLobby() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState("Connecting…");
  const [pending, setPending] = useState(false);
  const socket = useRef<WebSocket | null>(null);
  useEffect(() => {
    let stopped = false;
    let retry: number | undefined;
    let heartbeat: number | undefined;
    let attempts = 0;
    const abort = new AbortController();
    function reconnect() {
      if (stopped) return;
      setStatus(
        "Reconnecting… Your seat is held for 90 seconds after disconnect.",
      );
      retry = window.setTimeout(
        () => {
          void connect();
        },
        Math.min(1000 * 2 ** attempts++, 12000),
      );
    }
    async function connect() {
      try {
        const res = await fetch("/api/public", {
          method: "POST",
          signal: abort.signal,
        });
        if (!res.ok) throw Error();
        if (stopped) return;
        const ws = new WebSocket(
          (location.protocol === "https:" ? "wss://" : "ws://") +
            location.host +
            "/api/public",
        );
        socket.current = ws;
        let last = Date.now();
        heartbeat = window.setInterval(() => {
          if (Date.now() - last > 45000) ws.close();
          else if (ws.readyState === WebSocket.OPEN) ws.send("ping");
        }, 15000);
        ws.onmessage = (e) => {
          if (stopped || typeof e.data !== "string") return;
          last = Date.now();
          if (e.data === "pong") return;
          const update = JSON.parse(e.data) as Update;
          attempts = 0;
          setSnapshot((old) => ({
            update,
            previous: old?.update.table?.round ?? null,
            offset: update.now - last,
          }));
          setPending(false);
          setStatus("");
        };
        ws.onclose = (e) => {
          window.clearInterval(heartbeat);
          if (stopped) return;
          socket.current = null;
          if (e.code === 4001)
            setStatus("Another tab has control. Reload to take over.");
          else reconnect();
        };
      } catch {
        reconnect();
      }
    }
    void connect();
    return () => {
      stopped = true;
      abort.abort();
      window.clearTimeout(retry);
      window.clearInterval(heartbeat);
      socket.current?.close();
      socket.current = null;
    };
  }, []);
  const enabled = !status && !pending;
  function send(c: Command) {
    if (enabled && socket.current?.readyState === WebSocket.OPEN) {
      socket.current.send(JSON.stringify(c));
      setPending(true);
    }
  }
  return { snapshot, status, enabled, send };
}

export function Rooms() {
  const { snapshot, status, enabled, send } = useLobby();
  const [name, setName] = useState("");
  const [time, setTime] = useState(Date.now);
  useEffect(() => {
    const tick = setInterval(() => {
      setTime(Date.now());
    }, 1000);
    return () => {
      clearInterval(tick);
    };
  }, []);
  const update = snapshot?.update;
  const room = update?.table;
  const me = room?.seats.find((s) => s.id === update?.me);
  const now = time + (snapshot?.offset ?? 0);
  const round = room?.round;
  const leave =
    room && me ? (
      <button
        className="button button--secondary"
        disabled={!enabled}
        onClick={() => {
          if (
            !round ||
            round.result ||
            !round.game.players.some((p) => p.id === me.id && !p.eliminated) ||
            window.confirm("Leave this match and forfeit your place?")
          )
            send({ type: "leave", code: room.code });
        }}
      >
        Leave room
      </button>
    ) : null;
  return (
    <>
      <div className="public-top">
        <h1>{room ? "Room " + room.code : "Public rooms"}</h1>
        {!room || status ? (
          <a href="#">Home</a>
        ) : (
          <span>{me?.watching ? "Spectating" : me?.name}</span>
        )}
      </div>
      {status ? (
        <p role="status">
          {status} <a href="#solo">Play solo</a>
        </p>
      ) : null}
      {update?.error ? <p role="alert">{update.error}</p> : null}
      {room && me ? (
        <>
          {round ? (
            <Match
              key={round.id}
              round={round}
              previous={snapshot?.previous ?? null}
              seats={room.seats}
              me={me.id}
              now={now}
              enabled={!status}
              onMove={(row, column) => {
                send({
                  type: "move",
                  code: room.code,
                  match: round.id,
                  revision: round.revision,
                  row,
                  column,
                });
              }}
            >
              {round.result && !me.watching ? (
                <button
                  className="button button--primary"
                  disabled={!enabled}
                  onClick={() => {
                    send({ type: "again", code: room.code });
                  }}
                >
                  Return to lobby
                </button>
              ) : null}
              {leave}
            </Match>
          ) : (
            <section className="room-card">
              <p className="eyebrow">Waiting room</p>
              <h2>Ready up to play</h2>
              <p>
                Share the room code. Play starts automatically when all players
                are ready. Anyone can join or watch.
              </p>
              <ul>
                {room.seats.map((s) => (
                  <li key={s.id}>
                    <strong>
                      {s.name}
                      {s.id === me.id ? " (you)" : ""}
                    </strong>
                    <span>
                      {s.awayUntil
                        ? "Offline " + seconds(s.awayUntil, now)
                        : s.watching
                          ? "Spectating"
                          : s.ready
                            ? "Ready"
                            : "Not ready"}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="button-row">
                {!me.watching ? (
                  <button
                    className="button button--primary"
                    disabled={!enabled}
                    onClick={() => {
                      send({ type: "ready", code: room.code });
                    }}
                  >
                    {me.ready ? "Cancel ready" : "Ready up"}
                  </button>
                ) : null}
                <button
                  className="button button--secondary"
                  disabled={!enabled}
                  onClick={() => {
                    send({ type: "switch", code: room.code });
                  }}
                >
                  {me.watching ? "Play" : "Spectate"}
                </button>
                {leave}
              </div>
            </section>
          )}
          <p className="fine">
            Five minutes per turn · Reconnect within 90 seconds · Leaving
            forfeits your place and clears your orbs.
          </p>
        </>
      ) : (
        <section className="room-card">
          <label htmlFor="nickname">Public nickname</label>
          <div className="button-row">
            <input
              id="nickname"
              value={name}
              maxLength={20}
              onChange={(e) => {
                setName(e.target.value);
              }}
              placeholder="Automatic if blank"
            />
            <button
              className="button button--primary"
              disabled={!enabled}
              onClick={() => {
                send({ type: "create", name });
              }}
            >
              Create room
            </button>
          </div>
          <p className="fine">
            Temporary nickname · One seat per browser · Up to eight players per
            room
          </p>
          <h2>Live rooms</h2>
          {!status && !update?.rooms.length ? (
            <p>
              No rooms yet. Create one or <a href="#solo">play single player</a>
              .
            </p>
          ) : null}
          <ul>
            {update?.rooms.map((r) => (
              <li key={r.code}>
                <div>
                  <strong>
                    {r.code} · {r.creator}
                  </strong>
                  <div>
                    {r.playing ? "In play" : "Waiting"} · {r.players}/{SEATS}
                  </div>
                </div>
                <div className="button-row">
                  {!r.playing && r.players < SEATS ? (
                    <button
                      className="button button--primary"
                      disabled={!enabled}
                      onClick={() => {
                        send({
                          type: "join",
                          name,
                          code: r.code,
                          watching: false,
                        });
                      }}
                    >
                      Join
                    </button>
                  ) : null}
                  <button
                    className="button button--secondary"
                    disabled={!enabled}
                    onClick={() => {
                      send({
                        type: "join",
                        name,
                        code: r.code,
                        watching: true,
                      });
                    }}
                  >
                    Spectate
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
