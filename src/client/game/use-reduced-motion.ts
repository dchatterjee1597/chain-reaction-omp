import { useEffect, useState } from "react";

export type MotionPreferenceSource = Readonly<{
  matches: boolean;
  addEventListener: (type: "change", listener: () => void) => void;
  removeEventListener: (type: "change", listener: () => void) => void;
}>;

const NO_REDUCED_MOTION: MotionPreferenceSource = {
  matches: false,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
};

function defaultMotionSource(): MotionPreferenceSource {
  return typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : NO_REDUCED_MOTION;
}

export function useReducedMotion(
  override?: boolean,
  source?: MotionPreferenceSource,
): boolean {
  const [reduced, setReduced] = useState(() => {
    if (override !== undefined) {
      return override;
    }
    const query = source ?? defaultMotionSource();
    return query.matches;
  });

  useEffect(() => {
    if (override !== undefined) {
      return;
    }
    const query = source ?? defaultMotionSource();
    const update = (): void => {
      setReduced(query.matches);
    };
    query.addEventListener("change", update);
    return () => {
      query.removeEventListener("change", update);
    };
  }, [override, source]);

  return override ?? reduced;
}
