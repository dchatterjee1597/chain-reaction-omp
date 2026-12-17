import { useEffect, useState } from "react";
import { DAILY_STARTS, MATCH_LIMIT, SEATS } from "../../shared/public";
import { getSession, logoutAdministrator } from "../api/client";
import { AppFooter, PageLayout } from "../components/layout";
import { useActionRequest } from "../hooks/use-action-request";
import { AdminLoginView } from "./admin-view";

interface Stats {
  guests: number;
  ready: number;
  playing: number;
  watching: number;
  offers: number;
  startsToday: number;
}

export function AdminConsole() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void getSession(controller.signal)
      .then((session) => {
        if (!controller.signal.aborted)
          setSignedIn(session.category === "ADMIN");
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
    };
  }, []);
  if (failed)
    return (
      <PageLayout eyebrow="Chain Reaction" title="Session unavailable">
        <a href="/admin">Try again</a>
        <AppFooter />
      </PageLayout>
    );
  if (signedIn === null) return <p role="status">Checking session…</p>;
  if (!signedIn)
    return (
      <AdminLoginView
        onAuthenticated={() => {
          setSignedIn(true);
        }}
      />
    );
  return (
    <Activity
      onExit={() => {
        setSignedIn(false);
      }}
    />
  );
}

function Activity({ onExit }: { onExit: () => void }) {
  const [stats, setStats] = useState<Stats | null>(null);
  const [failed, setFailed] = useState(false);
  const [updated, setUpdated] = useState("");
  const signOut = useActionRequest(onExit);
  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      try {
        const res = await fetch("/api/admin/overview", {
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(10000),
          ]),
          cache: "no-store",
        });
        if (controller.signal.aborted) return;
        if (res.status === 403) {
          onExit();
          return;
        }
        if (!res.ok) throw Error();
        const data = (await res.json()) as Stats;
        controller.signal.throwIfAborted();
        setStats(data);
        setUpdated(new Date().toLocaleTimeString());
        setFailed(false);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
      if (!controller.signal.aborted)
        timer = window.setTimeout(() => {
          void refresh();
        }, 15000);
    }
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [onExit]);
  return (
    <PageLayout eyebrow="Chain Reaction · Admin" title="Multiplayer">
      <div className="activity-head">
        <span>{updated ? "Updated " + updated : "Loading activity…"}</span>
        <button
          className="button button--secondary"
          disabled={signOut.pending}
          onClick={() => {
            signOut.run((clientActionId, signal) =>
              logoutAdministrator({ clientActionId }, signal),
            );
          }}
        >
          Sign out
        </button>
      </div>
      {signOut.error ? <p role="alert">Sign out failed. Try again.</p> : null}
      {failed ? (
        <p role="alert">Activity unavailable. Retrying automatically.</p>
      ) : null}
      {stats ? (
        <>
          <dl className="activity-grid">
            <div>
              <dt>Seats in use</dt>
              <dd>
                {stats.guests} <small>/ {SEATS}</small>
              </dd>
            </div>
            <div>
              <dt>Live matches</dt>
              <dd>
                {stats.playing} <small>/ {MATCH_LIMIT}</small>
              </dd>
            </div>
            <div>
              <dt>Ready to play</dt>
              <dd>{stats.ready}</dd>
            </div>
            <div>
              <dt>Pending challenges</dt>
              <dd>{stats.offers}</dd>
            </div>
            <div>
              <dt>Spectators</dt>
              <dd>{stats.watching}</dd>
            </div>
            <div>
              <dt>Matches started today</dt>
              <dd>
                {stats.startsToday} <small>/ {DAILY_STARTS}</small>
              </dd>
            </div>
          </dl>
          <p className="field-help">Daily limit resets at midnight UTC.</p>
        </>
      ) : null}
      <AppFooter />
    </PageLayout>
  );
}
