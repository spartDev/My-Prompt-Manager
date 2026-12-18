/**
 * A test of a cost asserts a ratio to a baseline timed in the same run, never a time in milliseconds:
 * a busy machine slows both sides alike (docs/testing/unit.md, "Time and load"; My-Prompt-Manager-lb0v).
 */
import { expect } from 'vitest';

/** One side of a ratio: `run` is timed, `before` readies it untimed (a new page, a Library in storage). */
export interface CostSide {
  run: () => unknown;
  before?: () => unknown;
}

const ROUNDS = 20;
const ATTEMPTS = 3;

/**
 * Times `measured` against `baseline` and expects the ratio under `limit`. Each side is the fastest of
 * 20 runs, the two taken in turns. Under heavy load a measure is now and then off by up to 3 times
 * (seen at loads over 250, under coverage), where a slower algorithm is off at every measure: a ratio
 * over its limit is measured again, up to three times in all, and the lowest counts. Returns it.
 */
export const expectCostRatioUnder = async (
  limit: number,
  measured: CostSide | (() => unknown),
  baseline: CostSide | (() => unknown)
): Promise<number> => {
  const sides = [measured, baseline].map((side) => (typeof side === 'function' ? { run: side } : side));
  let lowest = Infinity;
  for (let attempt = 0; attempt < ATTEMPTS && lowest >= limit; attempt++) {
    const fastest = [Infinity, Infinity];
    for (let round = 0; round < ROUNDS; round++) {
      for (const [index, { run, before }] of sides.entries()) {
        await before?.();
        const start = performance.now();
        await run();
        fastest[index] = Math.min(fastest[index], performance.now() - start);
      }
    }
    lowest = Math.min(lowest, fastest[0] / fastest[1]);
  }
  expect(lowest).toBeLessThan(limit);
  return lowest;
};
