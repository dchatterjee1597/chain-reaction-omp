import { AppFooter, PageLayout } from "../components/layout";
import { StatusBanner } from "../components/status";
import type { SessionSummary } from "../api/types";

export function LandingPage() {
  return (
    <PageLayout
      eyebrow="Private multiplayer"
      title="Chain Reaction"
      description="A private, server-authoritative strategy game for a small group of friends."
    >
      <div className="landing-actions">
        <a className="button button--primary" href="/admin">
          Administrator entry
        </a>
        <p>
          Guests join only through a private invitation supplied by the host.
        </p>
      </div>
    </PageLayout>
  );
}

export function NotFoundPage() {
  return (
    <PageLayout
      eyebrow="Unknown route"
      title="Page not found"
      description="This address is not part of the private game application."
    >
      <a className="button button--primary" href="/">
        Return home
      </a>
    </PageLayout>
  );
}

export function LoadingPage() {
  return (
    <PageLayout
      eyebrow="Private room"
      title="Loading your session"
      description="Checking the secure browser session and current room state."
    >
      <StatusBanner tone="neutral" live>
        Loading…
      </StatusBanner>
    </PageLayout>
  );
}

export function SessionErrorPage({
  onRetry,
}: Readonly<{ onRetry: () => void }>) {
  return (
    <PageLayout
      eyebrow="Private room"
      title="Unable to refresh"
      description="The application could not safely load the latest room state."
    >
      <StatusBanner tone="danger" live>
        No action was applied. Check your connection and try again.
      </StatusBanner>
      <button
        className="button button--primary"
        type="button"
        onClick={onRetry}
      >
        Retry
      </button>
      <AppFooter />
    </PageLayout>
  );
}

export function TechnicalUnavailablePage({
  session,
  onRetry,
  onReload = () => {
    window.location.reload();
  },
}: Readonly<{
  session: Extract<SessionSummary, { category: "TECHNICAL_UNAVAILABLE" }>;
  onRetry: () => void;
  onReload?: () => void;
}>) {
  return (
    <PageLayout
      eyebrow="Private room"
      title="The private room is temporarily unavailable."
      description="No game action was applied."
    >
      <StatusBanner tone="danger" live>
        Mutable controls are disabled until the server can safely load the
        authoritative room state.
      </StatusBanner>
      {"code" in session ? (
        <dl
          className="technical-details"
          aria-label="Administrator technical details"
        >
          <div>
            <dt>Safe error code</dt>
            <dd>
              <code>{session.code}</code>
            </dd>
          </div>
          <div>
            <dt>Diagnostic ID</dt>
            <dd>
              <code>{session.diagnosticId}</code>
            </dd>
          </div>
        </dl>
      ) : null}
      <div className="button-row">
        <button
          className="button button--primary"
          type="button"
          onClick={onRetry}
        >
          Retry
        </button>
        <button
          className="button button--secondary"
          type="button"
          onClick={onReload}
        >
          Reload
        </button>
      </div>
      <AppFooter />
    </PageLayout>
  );
}
