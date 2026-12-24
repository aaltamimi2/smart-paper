/** The speeds that are one tap away */
export const SPEEDS = [0.85, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];

const STEP = 0.05;
export const SLOWEST = 0.5;
export const FASTEST = 3;

/** One small step slower or faster, on a multiple of the step. Counted in whole steps, so that 1.35 doesn't become 1.3500000000000003. */
export function stepSpeed(rate: number, by: 1 | -1): number {
  const steps = Math.round(rate / STEP) + by;
  return withinSpeeds(Math.round(steps * STEP * 100) / 100);
}

export const withinSpeeds = (rate: number) => Math.min(FASTEST, Math.max(SLOWEST, rate));
