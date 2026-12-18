/**
 * A span of time a test compares with a timer's delay is read on the clock of the page or worker that
 * runs the timer, `performance.now()`: it is monotonic, as the clock of its timers is. `Date.now()`, in
 * the page or in the test, follows the system clock, which can step back: around a wait of 8 s, a span of
 * it once read 7936 ms (My-Prompt-Manager-3n11).
 */

import type { Page } from '@playwright/test';

/** The page's clock now, `performance.now()` read in the page: the clock its timers run on */
export const pageNow = (page: Page): Promise<number> => page.evaluate(() => performance.now());

/**
 * How much shorter than the time that passed a span of `performance.now()` may read: Chrome coarsens it
 * to 100 µs at most
 */
export const CLOCK_TOLERANCE_MS = 1;

/**
 * Stops the page's timers, on the clock installed before it opened (`page.clock.install()`), so that a
 * state a timer ends stays while it is read: a Notification, 6 s for the Undo of a deleted Category
 * (My-Prompt-Manager-3l5a); `page.clock.resume()` lets them run on. `pauseAt` jumps to a time to come,
 * and fires what falls due before it: 50 ms past the page's now, which runs on meanwhile, so the jump
 * takes little of a Notification's time. On a machine so slow that this time is past when `pauseAt`
 * runs, it throws, having stopped the clock first: the page's now stands still from then, so a second
 * try from it cannot be past, whatever its lead of 0 or more. It takes 200 ms, a margin should a later
 * Playwright check for the past before it stops the clock. The same as `stopTimers` of
 * tests/e2e/theme/forced-colors.spec.ts
 */
export const stopPageTimers = async (page: Page): Promise<void> => {
  const pauseAfter = async (lead: number): Promise<void> => {
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + lead);
  };
  try {
    await pauseAfter(50);
  } catch (error) {
    if (!String(error).includes('Cannot fast-forward to the past')) {
      throw error;
    }
    await pauseAfter(200);
  }
};
