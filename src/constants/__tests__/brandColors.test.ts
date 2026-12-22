import { describe, expect, it } from 'vitest';

import { SUPPORTED_PLATFORMS } from '../../config/platforms';
import { PLATFORM_LOGO_FORCED_COLORS } from '../../theme/forcedColors';
import { getBrandColors } from '../brandColors';

describe('getBrandColors: the round a site logo is drawn on', () => {
  // My-Prompt-Manager-nrxd: forced to Canvas under the logo, the round lost ChatGPT's black on black
  it.each(Object.values(SUPPORTED_PLATFORMS).flatMap(({ hostname, brandColors }) => (brandColors ? [[hostname, brandColors.enabled] as const] : [])))(
    "keeps the brand color of %s in forced colors, inside a CanvasText edge",
    (hostname, brand) => {
      expect(getBrandColors(hostname).enabled).toBe(`${brand} ${PLATFORM_LOGO_FORCED_COLORS}`);
      expect(PLATFORM_LOGO_FORCED_COLORS.split(' ')).toEqual(expect.arrayContaining(['forced-color-adjust-none', 'forced-colors:border-[CanvasText]']));
    }
  );

  it("leaves a custom site's initial to forced colors: its round takes tokens, not a brand color", () => {
    expect(getBrandColors('notion.so').enabled).toBe('bg-accent-subtle text-accent');
  });
});
