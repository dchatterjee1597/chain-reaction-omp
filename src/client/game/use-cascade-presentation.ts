import { useEffect, useRef, useState } from "react";

import type { ProtocolBoard, ProtocolCascadeWave } from "../../shared/protocol";
import {
  CASCADE_TIMINGS,
  constructCriticalDisplay,
  constructSourceDeparture,
  createTravellingOrbs,
  truncateAtDecisiveWave,
  waveSourceKeys,
  type CascadePhase,
  type MovePresentationInput,
  type TravellingOrb,
} from "./presentation";

export type CascadePresentation = Readonly<{
  phase: CascadePhase;
  displayedBoard: ProtocolBoard;
  travellers: readonly TravellingOrb[];
  criticalSourceKeys: ReadonlySet<string>;
  active: boolean;
  waveIndex: number | null;
  totalWaves: number;
  travelMs: number;
}>;

type ActivePresentation = Readonly<{
  moveId: string;
  matchId: string;
  roomRevision: number;
}>;

const MAX_CONSUMED_MOVE_IDS = 16;

export function useCascadePresentation({
  authoritativeBoard,
  matchId,
  roomRevision,
  input,
  healthy,
  reducedMotion,
  cancellationGeneration,
}: Readonly<{
  authoritativeBoard: ProtocolBoard;
  matchId: string;
  roomRevision: number;
  input:
    | (Pick<
        MovePresentationInput,
        "startingBoard" | "matchId" | "roomRevision" | "localSequence"
      > & {
        event: {
          matchId: string | null;
          roomRevision: number;
          payload: {
            moveId: string;
            waves: readonly ProtocolCascadeWave[];
            match: { matchId: string; board: ProtocolBoard };
          };
        };
      })
    | null;
  healthy: boolean;
  reducedMotion: boolean;
  cancellationGeneration: number;
}>): CascadePresentation {
  const [presentation, setPresentation] = useState<CascadePresentation>(() =>
    idlePresentation(authoritativeBoard, reducedMotion),
  );
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generationRef = useRef(0);
  const mountedRef = useRef(true);
  const activeRef = useRef<ActivePresentation | null>(null);
  const targetRef = useRef<
    Readonly<{
      board: ProtocolBoard;
      matchId: string;
      roomRevision: number;
    }>
  >({ board: authoritativeBoard, matchId, roomRevision });
  const consumedRef = useRef<Readonly<{ matchId: string; ids: string[] }>>({
    matchId,
    ids: [],
  });
  const reducedRef = useRef(reducedMotion);

  useEffect(() => {
    mountedRef.current = true;
    reducedRef.current = reducedMotion;
  }, [reducedMotion]);

  const clearTimer = (): void => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const publish = (next: CascadePresentation): void => {
    if (mountedRef.current) {
      setPresentation(next);
    }
  };

  const cancel = (board: ProtocolBoard): void => {
    generationRef.current += 1;
    clearTimer();
    activeRef.current = null;
    publish(idlePresentation(board, reducedRef.current));
  };

  useEffect(() => {
    if (consumedRef.current.matchId !== matchId) {
      consumedRef.current = { matchId, ids: [] };
    }
    const active = activeRef.current;
    if (active === null) {
      targetRef.current = { board: authoritativeBoard, matchId, roomRevision };
      publish(idlePresentation(authoritativeBoard, reducedRef.current));
      return;
    }
    if (
      !healthy ||
      active.matchId !== matchId ||
      roomRevision > active.roomRevision
    ) {
      targetRef.current = { board: authoritativeBoard, matchId, roomRevision };
      cancel(authoritativeBoard);
      return;
    }
    if (roomRevision === active.roomRevision) {
      targetRef.current = { board: authoritativeBoard, matchId, roomRevision };
    }
    // The cancellation helpers intentionally close over refs and are not part
    // of the authoritative input identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authoritativeBoard, healthy, matchId, roomRevision]);

  useEffect(() => {
    if (activeRef.current !== null) {
      cancel(authoritativeBoard);
    }
    // cancellationGeneration is an explicit imperative boundary (for example,
    // administrator-confirmed End Game); other cancellation inputs are handled
    // by the authoritative-state effect above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cancellationGeneration]);

  useEffect(() => {
    if (input === null) {
      return;
    }
    const { event } = input;
    const moveId = event.payload.moveId;
    if (
      input.matchId !== matchId ||
      event.matchId !== matchId ||
      event.payload.match.matchId !== matchId ||
      input.roomRevision !== event.roomRevision ||
      roomRevision > event.roomRevision ||
      !healthy ||
      consumedRef.current.ids.includes(moveId)
    ) {
      return;
    }

    const ids = [...consumedRef.current.ids, moveId].slice(
      -MAX_CONSUMED_MOVE_IDS,
    );
    consumedRef.current = { matchId, ids };
    generationRef.current += 1;
    const generation = generationRef.current;
    clearTimer();
    activeRef.current = {
      moveId,
      matchId,
      roomRevision: event.roomRevision,
    };
    targetRef.current = {
      board: event.payload.match.board,
      matchId,
      roomRevision: event.roomRevision,
    };
    const waves = truncateAtDecisiveWave(event.payload.waves);

    const schedule = (delay: number, callback: () => void): void => {
      clearTimer();
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (
          mountedRef.current &&
          generationRef.current === generation &&
          activeRef.current?.moveId === moveId
        ) {
          callback();
        }
      }, delay);
    };

    const complete = (): void => {
      const target = targetRef.current;
      activeRef.current = null;
      publish(
        idlePresentation(
          target.matchId === matchId ? target.board : event.payload.match.board,
          reducedRef.current,
        ),
      );
    };

    const beginWave = (
      wavePosition: number,
      baseBoard: ProtocolBoard,
    ): void => {
      const wave: ProtocolCascadeWave | undefined = waves[wavePosition];
      if (wave === undefined) {
        complete();
        return;
      }
      const criticalBoard = constructCriticalDisplay(baseBoard, wave);
      const timing = reducedRef.current
        ? CASCADE_TIMINGS.reduced
        : CASCADE_TIMINGS.standard;
      publish({
        phase: "CRITICAL_PULSE",
        displayedBoard: criticalBoard,
        travellers: [],
        criticalSourceKeys: waveSourceKeys(wave),
        active: true,
        waveIndex: wavePosition,
        totalWaves: waves.length,
        travelMs: timing.travelMs,
      });
      schedule(timing.pulseMs, () => {
        const travelTiming = reducedRef.current
          ? CASCADE_TIMINGS.reduced
          : CASCADE_TIMINGS.standard;
        publish({
          phase: "TRAVELLING",
          displayedBoard: constructSourceDeparture(criticalBoard, wave),
          travellers: createTravellingOrbs(moveId, wave),
          criticalSourceKeys: new Set(),
          active: true,
          waveIndex: wavePosition,
          totalWaves: waves.length,
          travelMs: travelTiming.travelMs,
        });
        schedule(travelTiming.travelMs, () => {
          const settleTiming = reducedRef.current
            ? CASCADE_TIMINGS.reduced
            : CASCADE_TIMINGS.standard;
          publish({
            phase: "SETTLING",
            displayedBoard: wave.resultingBoardSnapshot,
            travellers: [],
            criticalSourceKeys: new Set(),
            active: true,
            waveIndex: wavePosition,
            totalWaves: waves.length,
            travelMs: settleTiming.travelMs,
          });
          schedule(settleTiming.settleMs, () => {
            beginWave(wavePosition + 1, wave.resultingBoardSnapshot);
          });
        });
      });
    };

    if (waves.length === 0) {
      complete();
    } else {
      beginWave(0, input.startingBoard);
    }
    // localSequence is the explicit delivery identity; the remaining values are
    // validated within the effect so a same event cannot replay on board renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input?.localSequence]);

  useEffect(
    () => () => {
      mountedRef.current = false;
      generationRef.current += 1;
      clearTimer();
      activeRef.current = null;
    },
    [],
  );

  return presentation;
}

function idlePresentation(
  board: ProtocolBoard,
  reducedMotion: boolean,
): CascadePresentation {
  return {
    phase: "IDLE",
    displayedBoard: board,
    travellers: [],
    criticalSourceKeys: new Set(),
    active: false,
    waveIndex: null,
    totalWaves: 0,
    travelMs: reducedMotion
      ? CASCADE_TIMINGS.reduced.travelMs
      : CASCADE_TIMINGS.standard.travelMs,
  };
}
