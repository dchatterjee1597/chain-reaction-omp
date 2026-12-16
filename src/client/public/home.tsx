import { useEffect, useState } from "react";
import { SoloGame } from "./match";
import { Rooms } from "./rooms";
import { OrbFormation } from "../game/orb-formation";

function Rules() {
  return (
    <details>
      <summary>How to play</summary>
      <p>
        Place one orb on an empty cell or your own colour. Corners burst at two
        orbs, edges at three and interior cells at four. Each burst sends an orb
        to every adjacent square horizontally and vertically, capturing it for
        your colour.
      </p>
      <p>
        After everyone has played once, losing your last orb knocks you out. Be
        the last colour on the board to win.
      </p>
    </details>
  );
}

export function LandingPage() {
  const [route, setRoute] = useState(() => location.hash);
  useEffect(() => {
    const change = () => {
      setRoute(location.hash);
    };
    window.addEventListener("hashchange", change);
    return () => {
      window.removeEventListener("hashchange", change);
    };
  }, []);
  return (
    <main className="public-game">
      {route === "#rooms" ? (
        <Rooms />
      ) : route === "#solo" ? (
        <>
          <div className="public-top">
            <h1>Chain Reaction</h1>
            <span>Versus Ion</span>
          </div>
          <SoloGame />
        </>
      ) : (
        <section className="start-game">
          <div className="orb-banner" aria-hidden="true">
            {[1, 2, 3].map((count, i) => (
              <OrbFormation
                key={count}
                count={count}
                colour={["#56aeff", "#ff5d73", "#41db94"][i] ?? "#fff"}
                critical={false}
                motionStopped
              />
            ))}
          </div>
          <p className="eyebrow">Turn-based strategy · 2–8 players</p>
          <h1>Chain Reaction</h1>
          <p>
            Build a chain, capture your rivals’ orbs and be the last colour
            standing.
          </p>
          <div className="button-row">
            <a className="button button--primary" href="#rooms">
              Public rooms
            </a>
            <a className="button button--secondary" href="#solo">
              Single player
            </a>
          </div>
          <p className="fine">
            Join a live game or play Ion instantly in this browser.
          </p>
          <a href="/admin">Administrator entry</a>
        </section>
      )}
      <Rules />
      <footer className="app-footer">
        <a href="/privacy.html" target="_blank" rel="noopener">
          Privacy
        </a>{" "}
        ·{" "}
        <a href="/notices.txt" target="_blank" rel="noopener">
          Licenses
        </a>
      </footer>
    </main>
  );
}
