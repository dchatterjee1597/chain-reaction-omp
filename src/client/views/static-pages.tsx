import { AppFooter, PageLayout } from "../components/layout";
import { StatusBanner } from "../components/status";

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
