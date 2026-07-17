import { useEffect, useState } from "react";

export function AdminHoldStatus({
  expiresAt,
  nowOverride,
}: Readonly<{
  expiresAt: number;
  nowOverride?: number | undefined;
}>) {
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (nowOverride !== undefined) {
      return;
    }
    const interval = setInterval(() => {
      setNow(Date.now());
    }, 1_000);
    return () => {
      clearInterval(interval);
    };
  }, [expiresAt, nowOverride]);

  const remainingSeconds = Math.max(
    0,
    Math.ceil((expiresAt - (nowOverride ?? now)) / 1_000),
  );
  return (
    <div className="admin-hold-status" aria-live="off">
      {remainingSeconds === 0 ? (
        <p>Waiting for the server to return the room to the lobby…</p>
      ) : (
        <p>
          The match will return to the lobby in{" "}
          <strong>{formatCountdown(remainingSeconds)}</strong> if the
          administrator does not reconnect.
        </p>
      )}
    </div>
  );
}

function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(clamped / 60);
  const seconds = clamped % 60;
  return `${String(minutes)}:${String(seconds).padStart(2, "0")}`;
}
