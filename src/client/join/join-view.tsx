import { useState } from "react";

import { submitAdmission } from "../api/client";
import type { SessionSummary } from "../api/types";
import { AppFooter, PageLayout } from "../components/layout";
import { ActionError, StatusBanner } from "../components/status";
import { useActionRequest } from "../hooks/use-action-request";
import { LobbyView } from "../lobby/lobby-view";
import { formatDuration } from "../utils/format";

export function GenericUnavailableInvitation() {
  return (
    <PageLayout
      eyebrow="Private invitation"
      title="Invitation unavailable"
      description="This private invitation is invalid, expired, or no longer available."
    >
      <StatusBanner tone="neutral">
        Ask the person who shared this game for a current invitation.
      </StatusBanner>
      <AppFooter />
    </PageLayout>
  );
}

export function JoinView({
  session,
  onRefresh,
  interactionDisabled = false,
}: Readonly<{
  session: SessionSummary;
  onRefresh: () => void;
  interactionDisabled?: boolean;
}>) {
  if (session.category === "INVITATION_ACCESS") {
    return (
      <InvitationAccessView
        session={session}
        onRefresh={onRefresh}
        interactionDisabled={interactionDisabled}
      />
    );
  }
  if (session.category === "PENDING_ADMISSION") {
    return (
      <PageLayout
        eyebrow="Admission pending"
        title="Waiting for host approval"
        description={`Your request for “${session.proposedUsername}” is still pending.`}
      >
        <StatusBanner tone="neutral" live>
          Keep this page open or return in the same browser. Your request will
          restore automatically while it remains active.
        </StatusBanner>
        <AppFooter />
      </PageLayout>
    );
  }
  if (session.category === "DENIED_ADMISSION") {
    return (
      <PageLayout
        eyebrow="Admission update"
        title="Request not approved"
        description="The host did not approve this admission request."
      >
        <StatusBanner tone="neutral" live>
          You may try again in about {formatDuration(session.retryAfterSeconds)}
          if your invitation access is still valid.
        </StatusBanner>
        <AppFooter />
      </PageLayout>
    );
  }
  if (session.category === "GUEST") {
    return (
      <PageLayout
        eyebrow="Private room"
        title={`Hello, ${session.participant.username}`}
        description="Your approved identity has been restored in this browser."
        wide
      >
        <LobbyView
          key={JSON.stringify([
            session.participant.id,
            session.participant.username,
          ])}
          snapshot={session.lobby}
          administratorView={false}
          onRefresh={onRefresh}
          interactionDisabled={interactionDisabled}
        />
        <AppFooter />
      </PageLayout>
    );
  }
  if (session.category === "ADMIN") {
    return (
      <PageLayout
        eyebrow="Administrator session"
        title="Open the administrator room"
        description="This browser is authenticated as the administrator."
      >
        <a className="button button--primary" href="/private-host">
          Continue to administrator view
        </a>
        <AppFooter />
      </PageLayout>
    );
  }
  return <GenericUnavailableInvitation />;
}

function InvitationAccessView({
  session,
  onRefresh,
  interactionDisabled,
}: Readonly<{
  session: Extract<SessionSummary, { category: "INVITATION_ACCESS" }>;
  onRefresh: () => void;
  interactionDisabled: boolean;
}>) {
  const [username, setUsername] = useState("");
  const action = useActionRequest(onRefresh);

  if (!session.hostAvailable) {
    return (
      <PageLayout
        eyebrow="Private invitation"
        title="The host is offline"
        description="Admission requests open only while the administrator has a live realtime connection."
      >
        <StatusBanner tone="warning" live>
          This page will refresh automatically. You can submit a username when
          the host comes online.
        </StatusBanner>
        <button
          className="button button--primary button--full"
          type="button"
          disabled
        >
          Admission unavailable while host is offline
        </button>
        <AppFooter />
      </PageLayout>
    );
  }

  if (session.roomFull) {
    return (
      <PageLayout
        eyebrow="Private invitation"
        title="The room is full"
        description="All eight approved positions are currently occupied."
      >
        <StatusBanner tone="neutral" live>
          Admission is unavailable until the host frees a room position.
        </StatusBanner>
        <button
          className="button button--primary button--full"
          type="button"
          disabled
        >
          Room full
        </button>
        <AppFooter />
      </PageLayout>
    );
  }

  return (
    <PageLayout
      eyebrow="Private invitation"
      title="Request admission"
      description="Choose the plain-text name your friends will see in this room."
    >
      <form
        className="form-stack"
        onSubmit={(event) => {
          event.preventDefault();
          action.run((clientActionId, signal) =>
            submitAdmission({ clientActionId, username }, signal),
          );
        }}
      >
        <label htmlFor="admission-username">Username</label>
        <input
          id="admission-username"
          name="username"
          value={username}
          maxLength={256}
          autoComplete="nickname"
          required
          disabled={action.pending || interactionDisabled}
          onChange={(event) => {
            setUsername(event.currentTarget.value);
          }}
        />
        <p className="field-help">
          Use 1–20 visible characters. The server applies trimming,
          normalization, and uniqueness checks.
        </p>
        <button
          className="button button--primary button--full"
          type="submit"
          disabled={action.pending || interactionDisabled}
        >
          {action.pending ? "Sending request…" : "Ask to join"}
        </button>
      </form>
      {action.error === null ? null : (
        <ActionError
          retryAfterSeconds={action.error.retryAfterSeconds}
          onRetry={action.retry}
          onDismiss={action.clearError}
        />
      )}
      <AppFooter />
    </PageLayout>
  );
}
