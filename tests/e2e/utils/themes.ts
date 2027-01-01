/**
 * The theme of a test whose result does not depend on it: where the keyboard goes, what is stored, what is
 * announced, how the layout fits. It runs once, in light. A test that reads what is drawn in a token's color
 * (a color, a contrast, a focus ring, forced colors) loops over ['light', 'dark'] instead.
 *
 * Many of these tests also save screenshots, which no assertion reads. `E2E_BOTH_THEMES=1` runs them in dark
 * too, for the dark pictures of a pull request.
 */
export const ONE_THEME: readonly ('light' | 'dark')[] = process.env.E2E_BOTH_THEMES === '1' ? ['light', 'dark'] : ['light'];
