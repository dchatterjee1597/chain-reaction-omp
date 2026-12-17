import { AdminConsole } from "./admin/console";
import { AdminDashboard, AdminLoginView } from "./admin/admin-view";
import { RealtimeStatus, StatusBanner } from "./components/status";
import { useSession } from "./hooks/use-session";
import { GenericUnavailableInvitation, JoinView } from "./join/join-view";
import { GameLoadingView, GameView } from "./game/game-view";
import { resolveAppRoute } from "./routing";
import {
  LandingPage,
  LoadingPage,
  NotFoundPage,
  SessionErrorPage,
  TechnicalUnavailablePage,
} from "./views/static-pages";
import { UiPreviewPage } from "./views/ui-preview";

export function App() {
  const route = resolveAppRoute(window.location.pathname, import.meta.env.DEV);

  if (route === "admin") return <AdminConsole />;
  if (route === "landing") return <LandingPage />;
  return (
    <>
      <div className="desktop-notice" role="status">
        <strong>Desktop browser required</strong>
        <p>This version needs a browser window at least 900 pixels wide.</p>
      </div>
      <div className="application-root">
        {route === "private-host" ? <PrivateHostRoute /> : null}
        {route === "join" ? (
          window.location.search === "?state=unavailable" ? (
            <GenericUnavailableInvitation />
          ) : (
            <JoinRoute />
          )
        ) : null}
        {route === "ui-preview" ? <UiPreviewPage /> : null}
        {route === "not-found" ? <NotFoundPage /> : null}
      </div>
    </>
  );
}

function PrivateHostRoute() {
  const state = useSession();
  if (state.loading && state.session === null) {
    return <LoadingPage />;
  }
  if (state.session === null) {
    return <SessionErrorPage onRetry={state.refresh} />;
  }
  if (state.session.category === "TECHNICAL_UNAVAILABLE") {
    return (
      <TechnicalUnavailablePage
        session={state.session}
        onRetry={state.refresh}
      />
    );
  }
  return (
    <>
      <RealtimeStatus
        state={state.connectionState}
        onRetry={state.retryConnection}
      />
      {state.refreshError ? <RefreshWarning onRetry={state.refresh} /> : null}
      {state.session.category === "ADMIN" ? (
        state.session.phase === "LOBBY" ? (
          <AdminDashboard
            session={state.session}
            onRefresh={state.refresh}
            interactionDisabled={state.mutableControlsDisabled}
          />
        ) : (
          <AuthenticatedGameRoute state={state} category="ADMIN" />
        )
      ) : (
        <AdminLoginView onAuthenticated={state.refresh} />
      )}
    </>
  );
}

function JoinRoute() {
  const state = useSession();
  if (state.loading && state.session === null) {
    return <LoadingPage />;
  }
  if (state.session === null) {
    return <SessionErrorPage onRetry={state.refresh} />;
  }
  if (state.session.category === "TECHNICAL_UNAVAILABLE") {
    return (
      <TechnicalUnavailablePage
        session={state.session}
        onRetry={state.refresh}
      />
    );
  }
  return (
    <>
      <RealtimeStatus
        state={state.connectionState}
        onRetry={state.retryConnection}
      />
      {state.refreshError ? <RefreshWarning onRetry={state.refresh} /> : null}
      {state.session.category === "GUEST" && state.session.phase !== "LOBBY" ? (
        <AuthenticatedGameRoute state={state} category="GUEST" />
      ) : (
        <JoinView
          session={state.session}
          onRefresh={state.refresh}
          interactionDisabled={state.mutableControlsDisabled}
        />
      )}
    </>
  );
}

function AuthenticatedGameRoute({
  state,
  category,
}: Readonly<{
  state: ReturnType<typeof useSession>;
  category: "ADMIN" | "GUEST";
}>) {
  const snapshot = state.realtimeSnapshot;
  if (
    snapshot?.category !== category ||
    snapshot.match === null ||
    snapshot.lobby.phase === "LOBBY"
  ) {
    return <GameLoadingView username={authenticatedUsername(state)} />;
  }
  return (
    <GameView
      key={snapshot.match.matchId}
      snapshot={snapshot}
      connectionState={state.connectionState}
      synchronizationState={state.synchronizationState}
      lastActionResult={state.lastActionResult}
      movePresentation={state.movePresentation ?? null}
      sendAction={state.sendRealtimeAction}
    />
  );
}

function authenticatedUsername(state: ReturnType<typeof useSession>): string {
  switch (state.session?.category) {
    case "ADMIN":
    case "GUEST":
      return state.session.participant.username;
    default:
      return "participant";
  }
}

function RefreshWarning({ onRetry }: Readonly<{ onRetry: () => void }>) {
  return (
    <div className="refresh-warning">
      <StatusBanner tone="warning" live>
        The last refresh failed. Displaying the most recent safe snapshot.
        <button className="button button--text" type="button" onClick={onRetry}>
          Retry now
        </button>
      </StatusBanner>
    </div>
  );
}
