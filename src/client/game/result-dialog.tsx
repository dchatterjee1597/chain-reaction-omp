import { useEffect, useId, useRef } from "react";

import type {
  AdministratorSnapshot,
  GuestSnapshot,
  PublicMatchOutcome,
} from "../../shared/protocol";

type GameSnapshot = AdministratorSnapshot | GuestSnapshot;

export function ResultDialog({
  snapshot,
  pending,
  disabled,
  onReturnToLobby,
}: Readonly<{
  snapshot: GameSnapshot;
  pending: boolean;
  disabled: boolean;
  onReturnToLobby: () => void;
}>) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const outcome = snapshot.match?.outcome;

  useEffect(() => {
    const previouslyFocused = document.activeElement;
    const dialog = dialogRef.current;
    const button = dialog?.querySelector<HTMLButtonElement>(
      "button:not([disabled])",
    );
    (button ?? dialog)?.focus();

    const preventDismissal = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
      }
      if (event.key === "Tab" && button !== null && button !== undefined) {
        event.preventDefault();
        button.focus();
      }
    };
    document.addEventListener("keydown", preventDismissal);
    return () => {
      document.removeEventListener("keydown", preventDismissal);
      if (
        previouslyFocused instanceof HTMLElement &&
        previouslyFocused.isConnected
      ) {
        previouslyFocused.focus();
      }
    };
  }, []);

  if (outcome === null || outcome === undefined || snapshot.match === null) {
    return null;
  }

  const content = resultContent(snapshot, outcome);
  return (
    <div className="modal-backdrop result-backdrop">
      <div
        ref={dialogRef}
        className={`modal-dialog result-dialog result-dialog--${content.tone}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={
          content.description === null ? undefined : descriptionId
        }
        tabIndex={-1}
      >
        <p className="eyebrow">Authoritative match result</p>
        <h2 id={titleId}>{content.title}</h2>
        {content.description === null ? null : (
          <p id={descriptionId}>{content.description}</p>
        )}
        {snapshot.category === "ADMIN" &&
        snapshot.technicalDiagnostic !== null ? (
          <dl
            className="technical-details"
            aria-label="Administrator technical details"
          >
            <div>
              <dt>Outcome code</dt>
              <dd>
                <code>{snapshot.technicalDiagnostic.code}</code>
              </dd>
            </div>
            <div>
              <dt>Diagnostic ID</dt>
              <dd>
                <code>{snapshot.technicalDiagnostic.diagnosticId}</code>
              </dd>
            </div>
          </dl>
        ) : null}
        {snapshot.category === "ADMIN" ? (
          <button
            className="button button--primary button--full"
            type="button"
            disabled={disabled || pending}
            onClick={onReturnToLobby}
          >
            {pending ? "Returning to lobby…" : "Return to Lobby"}
          </button>
        ) : (
          <p className="result-dialog__waiting" role="status">
            Waiting for the administrator to return everyone to the lobby.
          </p>
        )}
      </div>
    </div>
  );
}

function resultContent(
  snapshot: GameSnapshot,
  outcome: PublicMatchOutcome,
): Readonly<{
  title: string;
  description: string | null;
  tone: "victory" | "technical" | "error";
}> {
  if (outcome.type === "VICTORY") {
    const winner = snapshot.match?.players.find(
      ({ participantId }) => participantId === outcome.winnerPlayerId,
    );
    return {
      title: `${winner?.usernameAtStart ?? "The winning player"} wins!`,
      description: null,
      tone: "victory",
    };
  }
  if (outcome.type === "TECHNICAL_DRAW") {
    return {
      title: "Technical draw",
      description: "This cascade entered a repeating loop.",
      tone: "technical",
    };
  }
  return {
    title: "The match was halted because of a technical error.",
    description: null,
    tone: "error",
  };
}
