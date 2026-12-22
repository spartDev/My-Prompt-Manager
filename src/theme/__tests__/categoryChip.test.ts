// @vitest-environment node
/**
 * A Category with no color is grey (My-Prompt-Manager-pvb5): the tertiary text token, as the Prompt selector
 * draws it, never Ocean Blue. A Category with a color keeps it.
 */
import { describe, expect, it } from 'vitest';

import {
  categoryColorOf,
  DEFAULT_CATEGORY_COLOR,
  getCategoryChipColors,
  getSoftBadgeColors,
  NO_CATEGORY_COLOR,
  NO_CATEGORY_COLOR_TEXT
} from '../categoryChip';

describe('A Category with no color', () => {
  it('is drawn in the tertiary text token, which follows the theme, not in Ocean Blue', () => {
    expect(NO_CATEGORY_COLOR).toBe('var(--text-color-tertiary)');
    expect(NO_CATEGORY_COLOR).not.toBe(DEFAULT_CATEGORY_COLOR);
    expect(NO_CATEGORY_COLOR_TEXT).toBe('var(--background-color-card)');
  });

  it.each([
    ['stored without a color', undefined],
    ['stored with an empty color', '']
  ])('takes the grey when %s', (_case, color) => {
    expect(categoryColorOf(color)).toBe(NO_CATEGORY_COLOR);
  });

  it('keeps its own color when it has one', () => {
    expect(categoryColorOf('#0F766E')).toBe('#0F766E');
  });

  it('has a grey chip in both modes: the tertiary at the chip\'s 13%, its name in text-secondary', () => {
    const grey = { background: 'color-mix(in srgb, var(--text-color-tertiary) 13%, transparent)', text: 'var(--text-color-secondary)' };

    expect(getCategoryChipColors(undefined)).toEqual({ light: grey, dark: grey });
    expect(getCategoryChipColors('')).toEqual({ light: grey, dark: grey });
  });

  it('leaves the chip of a Category with a color to the chip rule', () => {
    expect(getCategoryChipColors('#DB2777')).toEqual({
      light: getSoftBadgeColors('#DB2777', 'light'),
      dark: getSoftBadgeColors('#DB2777', 'dark')
    });
  });
});
