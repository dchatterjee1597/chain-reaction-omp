import { useEffect, useRef, useState } from "react";
import { type Round, type Update, type Command } from "../../shared/public";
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
  const me = update?.me;
  const self = update?.lobby.find((s) => s.id === me);
  const now = time + (snapshot?.offset ?? 0);
  const round = room?.round;
  const offer = update?.offers[0];
  const action = (label: string, c: Command, primary = false) => (
    <button
      className={"button button--" + (primary ? "primary" : "secondary")}
      disabled={!enabled}
      onClick={() => {
        send(c);
      }}
    >
      {label}
    </button>
  );
  return (
    <>
      <div className="public-top">
        <h1>{round ? "Live match" : "Ready lobby"}</h1>
        {!me || status ? (
          <a href="#">Home</a>
        ) : !round ? (
          action("Leave lobby", { type: "leave" })
        ) : null}
      </div>
      {status ? (
        <p role="status">
          {status} <a href="#solo">Play solo</a>
        </p>
      ) : null}
      {update?.error ? <p role="alert">{update.error}</p> : null}
      {!me ? (
        <form
          className="room-card"
          onSubmit={(event) => {
            event.preventDefault();
            send({ type: "enter", name });
          }}
        >
          <label htmlFor="nickname">Public nickname</label>
          <div className="button-row">
            <input
              id="nickname"
              maxLength={20}
              value={name}
              placeholder="Automatic if blank"
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
            <button className="button button--primary" disabled={!enabled}>
              Enter lobby
            </button>
          </div>
          <p>
            Hang out, watch a match or get ready to play.{" "}
            <a href="#solo">Play solo</a>
          </p>
        </form>
      ) : round ? (
        <Match
          key={round.id}
          round={round}
          previous={snapshot?.previous ?? null}
          me={me}
          seats={room.seats}
          enabled={!status}
          now={now}
          onMove={(row, column) => {
            send({
              type: "move",
              code: round.id,
              match: round.id,
              revision: round.revision,
              row,
              column,
            });
          }}
        >
          {round.result || !round.game.players.some((p) => p.id === me) ? (
            action("Return to lobby", { type: "back", target: round.id })
          ) : (
            <button
              className="button button--secondary"
              disabled={!enabled}
              onClick={() => {
                if (window.confirm("Forfeit and return to the lobby?"))
                  send({ type: "back", target: round.id });
              }}
            >
              Forfeit
            </button>
          )}
          <p>
            Five minutes per turn · 90 seconds to reconnect. The earlier
            deadline applies.
          </p>
        </Match>
      ) : self ? (
        <section className="room-card">
          <p className="eyebrow">
            {self.name} · {self.ready ? "Ready" : "Not ready"}
          </p>
          {action(
            self.ready ? "Set not ready" : "Ready up",
            { type: "ready" },
            true,
          )}
          {update.idleAt - now <= 300000 ? (
            <p role="status">
              Seat expires in {seconds(update.idleAt, now)}{" "}
              {action("Stay in lobby", { type: "stay" })}
            </p>
          ) : null}
          {offer ? (
            <div role="status">
              <p>
                {offer.to === me ? "Challenge from " : "Waiting for "}
                {
                  update.lobby.find(
                    (s) => s.id === (offer.to === me ? offer.from : offer.to),
                  )?.name
                }{" "}
                · {seconds(offer.until, now)}
              </p>
              <div className="button-row">
                {offer.to === me
                  ? action("Accept", { type: "accept", target: offer.id }, true)
                  : null}
                {action(offer.to === me ? "Decline" : "Cancel", {
                  type: "cancel",
                  target: offer.id,
                })}
              </div>
            </div>
          ) : (
            <p>
              Ready players can challenge each other. A random player starts.
            </p>
          )}
          <h2>In the lobby · {update.lobby.length}</h2>
          <ul>
            {update.lobby.map((s) => (
              <li key={s.id}>
                <strong>
                  {s.name}
                  {s.id === me ? " (you)" : ""}
                </strong>
                <span>
                  {s.awayUntil ? "Offline" : s.ready ? "Ready" : "Not ready"}
                </span>
                {self.ready && s.ready && s.id !== me && !offer
                  ? action("Challenge", { type: "challenge", target: s.id })
                  : null}
              </li>
            ))}
          </ul>
          <h2>Live matches · {update.matches.length}/12</h2>
          <ul>
            {update.matches.map((m) => (
              <li key={m.code}>
                <strong>{m.names.join(" vs ")}</strong>
                <span>{m.watchers} watching</span>
                {action("Spectate", { type: "watch", target: m.code })}
              </li>
            ))}
          </ul>
          <p className="fine">
            Challenges expire in 45 seconds. After 20 idle minutes you become
            Not ready. Your seat expires after an hour.
          </p>
        </section>
      ) : null}
    </>
  );
}
