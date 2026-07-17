import type { SessionSummary } from "../api/types";

export const SESSION_POLL_INTERVAL_MS = 5_000;

export type VisibilitySource = Readonly<{
  hidden: boolean;
  addEventListener: (type: "visibilitychange", listener: () => void) => void;
  removeEventListener: (type: "visibilitychange", listener: () => void) => void;
}>;

export type SessionPoller = Readonly<{
  refresh: () => void;
  pause: () => void;
  stop: () => void;
}>;

type SessionPollerOptions = Readonly<{
  load: (signal: AbortSignal) => Promise<SessionSummary>;
  onSession: (session: SessionSummary) => void;
  onError: (error: unknown) => void;
  visibility?: VisibilitySource;
  intervalMs?: number;
}>;

/** Temporary HTTP transport. Milestone 5 replaces this boundary with snapshots. */
export function createSessionPoller(
  options: SessionPollerOptions,
): SessionPoller {
  const visibility = options.visibility ?? document;
  const intervalMs = options.intervalMs ?? SESSION_POLL_INTERVAL_MS;
  let stopped = false;
  let paused = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let controller: AbortController | null = null;
  let refreshRequested = false;

  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const schedule = (): void => {
    clearTimer();
    if (!stopped && !paused && !visibility.hidden) {
      timer = setTimeout(run, intervalMs);
    }
  };

  const run = (): void => {
    clearTimer();
    if (stopped || paused || visibility.hidden) {
      return;
    }
    if (controller !== null) {
      refreshRequested = true;
      return;
    }
    const requestController = new AbortController();
    controller = requestController;
    void options
      .load(requestController.signal)
      .then((session) => {
        if (!stopped && !requestController.signal.aborted) {
          options.onSession(session);
        }
      })
      .catch((error: unknown) => {
        if (!stopped && !requestController.signal.aborted) {
          options.onError(error);
        }
      })
      .finally(() => {
        if (controller === requestController) {
          controller = null;
        }
        if (stopped || paused || visibility.hidden) {
          return;
        }
        if (refreshRequested) {
          refreshRequested = false;
          run();
        } else {
          schedule();
        }
      });
  };

  const onVisibilityChange = (): void => {
    clearTimer();
    if (visibility.hidden) {
      controller?.abort();
      controller = null;
      refreshRequested = false;
      return;
    }
    run();
  };

  visibility.addEventListener("visibilitychange", onVisibilityChange);
  run();

  return {
    refresh(): void {
      if (stopped) {
        return;
      }
      paused = false;
      clearTimer();
      if (controller !== null) {
        refreshRequested = true;
      } else {
        run();
      }
    },
    pause(): void {
      if (stopped) {
        return;
      }
      paused = true;
      clearTimer();
      controller?.abort();
      controller = null;
      refreshRequested = false;
    },
    stop(): void {
      if (stopped) {
        return;
      }
      stopped = true;
      clearTimer();
      controller?.abort();
      controller = null;
      visibility.removeEventListener("visibilitychange", onVisibilityChange);
    },
  };
}
