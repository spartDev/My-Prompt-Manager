/**
 * What forced colors do with a shape filled in a Category's color (My-Prompt-Manager-pvb5): a Category's own
 * color, user data, is kept; the grey of a Category with no color, a token, is forced as every token is.
 */
import { describe, expect, it } from 'vitest';

import { NO_CATEGORY_COLOR } from '../categoryChip';
import { CATEGORY_COLOR_FORCED_COLORS, categoryColorForcedColors, NO_CATEGORY_COLOR_FORCED_COLORS } from '../forcedColors';

describe('categoryColorForcedColors', () => {
  it("keeps a Category's own color in forced colors, inside a CanvasText edge", () => {
    expect(categoryColorForcedColors('#0F766E')).toBe(CATEGORY_COLOR_FORCED_COLORS);
    expect(CATEGORY_COLOR_FORCED_COLORS.split(' ')).toContain('forced-color-adjust-none');
  });

  it('forces the grey of a Category with no color, a token: only its CanvasText edge is drawn, an empty ring as in the Prompt selector', () => {
    expect(categoryColorForcedColors(NO_CATEGORY_COLOR)).toBe(NO_CATEGORY_COLOR_FORCED_COLORS);
    expect(NO_CATEGORY_COLOR_FORCED_COLORS.split(' ')).toEqual(['forced-colors:border', 'forced-colors:border-[CanvasText]']);
  });
});
