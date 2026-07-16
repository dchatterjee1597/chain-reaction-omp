import type { DomainServices, EntropyChannel } from "./types";

const UINT32_RANGE = 0x1_0000_0000;

export function unbiasedShuffle<T>(
  values: readonly T[],
  channel: EntropyChannel,
  nextUint32: DomainServices["nextUint32"],
): T[] {
  const shuffled = [...values];

  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const upperExclusive = index + 1;
    const acceptanceLimit =
      Math.floor(UINT32_RANGE / upperExclusive) * upperExclusive;
    let sample = nextUint32(channel);
    while (sample >= acceptanceLimit) {
      sample = nextUint32(channel);
    }

    const swapIndex = sample % upperExclusive;
    const current = shuffled[index];
    const replacement = shuffled[swapIndex];
    if (current === undefined || replacement === undefined) {
      throw new Error("Shuffle indices must refer to existing elements.");
    }
    shuffled[index] = replacement;
    shuffled[swapIndex] = current;
  }

  return shuffled;
}
