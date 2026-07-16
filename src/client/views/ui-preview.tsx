import type { LobbySnapshot } from "../api/types";
import { PageLayout, SectionCard } from "../components/layout";
import { StatusBanner } from "../components/status";
import { LobbyView } from "../lobby/lobby-view";

const PREVIEW_LOBBY: LobbySnapshot = {
  phase: "LOBBY",
  roomRevision: 42,
  currentParticipantId: "preview-admin",
  adminConnected: true,
  roster: [
    {
      id: "preview-admin",
      username: "Morgan Demo",
      isAdmin: true,
      connected: true,
      lobbyRole: "PLAYING",
      ready: true,
    },
    {
      id: "preview-guest",
      username: "Riley Sample",
      isAdmin: false,
      connected: true,
      lobbyRole: "PLAYING",
      ready: true,
    },
    {
      id: "preview-spectator",
      username: "Casey Fixture",
      isAdmin: false,
      connected: false,
      lobbyRole: "SPECTATING",
      ready: false,
    },
  ],
  prerequisites: {
    adminConnectedAndReady: true,
    playingParticipantCountValid: true,
    usernamesUnique: true,
    allPlayingParticipantsReady: true,
    allSatisfied: true,
  },
};

export function UiPreviewPage() {
  return (
    <PageLayout
      eyebrow="Development only"
      title="Milestone 5 UI preview"
      description="Static fictional fixtures only. Every mutation control is disabled and no network request is made."
      wide
    >
      <div className="preview-grid">
        <SectionCard title="Realtime — connecting">
          <StatusBanner tone="neutral">Connecting…</StatusBanner>
        </SectionCard>
        <SectionCard title="Realtime — connected">
          <StatusBanner tone="success">Connected</StatusBanner>
        </SectionCard>
        <SectionCard title="Realtime — reconnecting">
          <StatusBanner tone="warning">Reconnecting…</StatusBanner>
        </SectionCard>
        <SectionCard title="Realtime — duplicate tab">
          <StatusBanner tone="danger">
            Duplicate tab — This game session is already open in another tab.
          </StatusBanner>
        </SectionCard>
        <SectionCard title="Realtime — session invalidated">
          <StatusBanner tone="danger">Session invalidated</StatusBanner>
        </SectionCard>
        <SectionCard title="Realtime — protocol update">
          <StatusBanner tone="danger">Protocol update required</StatusBanner>
        </SectionCard>
        <SectionCard title="Invitation — host offline">
          <StatusBanner tone="warning">
            The host is currently offline. Admission submission is unavailable.
          </StatusBanner>
        </SectionCard>
        <SectionCard title="Invitation — room full">
          <StatusBanner tone="neutral">
            This private room is full. No admission form is available.
          </StatusBanner>
        </SectionCard>
        <SectionCard title="Admission pending">
          <StatusBanner tone="neutral">
            Waiting for host approval for “Taylor Example”.
          </StatusBanner>
        </SectionCard>
        <SectionCard title="Admission denied">
          <StatusBanner tone="neutral">
            The request was not approved. Resubmission is available later.
          </StatusBanner>
        </SectionCard>
        <SectionCard title="Administrator request">
          <div className="pending-item">
            <div>
              <strong>Jordan Fiction</strong>
              <p>Expires in about 8 minutes.</p>
            </div>
            <div className="button-row button-row--compact">
              <button className="button button--success" type="button" disabled>
                Accept
              </button>
              <button
                className="button button--danger-quiet"
                type="button"
                disabled
              >
                Deny
              </button>
            </div>
          </div>
        </SectionCard>
      </div>
      <LobbyView
        key={PREVIEW_LOBBY.roomRevision}
        snapshot={PREVIEW_LOBBY}
        administratorView
        onRefresh={() => undefined}
        preview
      />
    </PageLayout>
  );
}
