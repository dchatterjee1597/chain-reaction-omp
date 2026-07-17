import type { CSSProperties } from "react";

type OrbStyle = CSSProperties & Readonly<{ "--orb-colour": string }>;
type OrbMotionStyle = CSSProperties &
  Readonly<{
    "--orb-motion-cycle": string;
    "--orb-motion-delay": string;
  }>;

type OrbMotion = Readonly<{
  path: string;
  cycleMs: number;
  delayMs: number;
}>;

// Stable formation timings live beside the DOM contract so they remain easy to
// compare and tune. Every three-orb path is faster than every two-orb path.
const STABLE_ORB_MOTION = {
  two: [
    { path: "two-a", cycleMs: 2_800, delayMs: -210 },
    { path: "two-b", cycleMs: 3_050, delayMs: -1_530 },
  ],
  three: [
    { path: "three-a", cycleMs: 2_050, delayMs: -110 },
    { path: "three-b", cycleMs: 2_140, delayMs: -800 },
    { path: "three-c", cycleMs: 1_980, delayMs: -1_450 },
  ],
} as const satisfies Readonly<{
  two: readonly OrbMotion[];
  three: readonly OrbMotion[];
}>;

export function OrbFormation({
  count,
  colour,
  critical = false,
  motionStopped = false,
}: Readonly<{
  count: number;
  colour: string;
  critical?: boolean;
  motionStopped?: boolean;
}>) {
  const style: OrbStyle = { "--orb-colour": colour };
  const boundedCount = critical ? Math.min(4, Math.max(1, count)) : count;
  const stoppedClass = motionStopped ? " orb-formation--stopped" : "";

  if (!critical && (count < 1 || count > 3)) {
    return (
      <span
        className="orb-formation orb-formation--fallback"
        style={style}
        aria-hidden="true"
        data-orb-count={count}
      >
        <span className="orb-formation__fallback-marker">×{count}</span>
      </span>
    );
  }

  if (critical) {
    return (
      <span
        className={`orb-formation orb-formation--critical orb-formation--critical-${String(boundedCount)}${stoppedClass}`}
        style={style}
        aria-hidden="true"
        data-orb-count={count}
      >
        {Array.from({ length: boundedCount }, (_, index) => (
          <Orb key={index} index={index} />
        ))}
      </span>
    );
  }

  if (count === 1) {
    return (
      <span
        className="orb-formation orb-formation--one"
        style={style}
        aria-hidden="true"
        data-orb-count="1"
      >
        <Orb index={0} />
      </span>
    );
  }

  return (
    <span
      className={`orb-formation orb-formation--${count === 2 ? "two" : "three"}${stoppedClass}`}
      style={style}
      aria-hidden="true"
      data-orb-count={count}
      data-motion-model="independent-pseudo-3d"
    >
      {(count === 2 ? STABLE_ORB_MOTION.two : STABLE_ORB_MOTION.three).map(
        (motion, index) => {
          const motionStyle: OrbMotionStyle = {
            "--orb-motion-cycle": `${String(motion.cycleMs)}ms`,
            "--orb-motion-delay": `${String(motion.delayMs)}ms`,
          };
          return (
            <span
              className={`orb-motion orb-motion--${String(index + 1)} orb-motion--${motion.path}`}
              style={motionStyle}
              data-orb-motion
              data-motion-path={motion.path}
              data-cycle-ms={motion.cycleMs}
              data-phase-offset-ms={motion.delayMs}
              key={motion.path}
            >
              <Orb index={index} />
            </span>
          );
        },
      )}
    </span>
  );
}

function Orb({ index }: Readonly<{ index: number }>) {
  return (
    <span
      className={`orb-sphere orb-sphere--${String(index + 1)}`}
      aria-hidden="true"
    />
  );
}
