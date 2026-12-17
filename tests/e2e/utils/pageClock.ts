/**
 * A span of time a test compares with a timer's delay is read on the clock of the page or worker that
 * runs the timer, `performance.now()`: it is monotonic, as the clock of its timers is. `Date.now()`, in
 * the page or in the test, follows the system clock, which can step back: around a wait of 8 s, a span of
 * it once read 7936 ms (My-Prompt-Manager-3n11).
 */

/**
 * How much shorter than the time that passed a span of `performance.now()` may read: Chrome coarsens it
 * to 100 µs at most
 */
export const CLOCK_TOLERANCE_MS = 1;
