/**
 * The theme of a test whose result does not depend on it: where the keyboard goes, what is stored, what is
 * announced, how the layout fits. It runs once, in light. A test that reads what is drawn in a token's color
 * (a color, a contrast, a focus ring, forced colors), or that takes proof screenshots for a person to look at,
 * loops over ['light', 'dark'] instead.
 */
export const ONE_THEME: readonly ('light' | 'dark')[] = ['light'];
