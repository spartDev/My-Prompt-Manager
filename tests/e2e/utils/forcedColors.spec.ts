/**
 * E2E: holdForcedColors of tests/e2e/utils/forcedColors.ts (My-Prompt-Manager-bmrk), on the extension's
 * side panel, in Chrome's light and dark palettes. Forced colors emulated, then the page reloaded:
 * (forced-colors: active) still matches, but Chrome forces none of its colors, rgb(1, 2, 3) computing as
 * set. holdForcedColors emulates them again, once, and the page is forced as before the reload:
 * rgb(1, 2, 3) computes to the palette's CanvasText. systemColors, which holds them first, reads the
 * palette it read before the reload. On a page they force, holdForcedColors emulates nothing; on one
 * they are not emulated on, it throws.
 */
import type { Page } from '@playwright/test';

import { expect, test } from '../fixtures/extension';
import { emulateForcedColors, holdForcedColors, systemColors } from './forcedColors';

/** Whether (forced-colors: active) matches, and what rgb(1, 2, 3) and CanvasText, set on a probe, compute to */
const probe = (page: Page): Promise<{ media: boolean; set: string; canvasText: string }> =>
  page.evaluate(() => {
    const computed = (color: string): string => {
      const span = document.createElement('span');
      span.style.color = color;
      document.body.append(span);
      const value = getComputedStyle(span).color;
      span.remove();
      return value;
    };
    return { media: matchMedia('(forced-colors: active)').matches, set: computed('rgb(1, 2, 3)'), canvasText: computed('CanvasText') };
  });

const openSidePanel = async (page: Page, extensionId: string): Promise<void> => {
  await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
};

/** The page reloaded, with the state Chrome leaves it in noted: the reproduction of My-Prompt-Manager-bmrk */
const reload = async (page: Page): Promise<void> => {
  await page.reload();
  const reloaded = await probe(page);
  test.info().annotations.push({ type: 'reloaded', description: JSON.stringify(reloaded) });
  expect({ media: reloaded.media, set: reloaded.set }, 'reloaded: (forced-colors: active) matches, and rgb(1, 2, 3) is not forced').toEqual({ media: true, set: 'rgb(1, 2, 3)' });
};

test.describe('Forced colors held on the page (My-Prompt-Manager-bmrk)', () => {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`a page reloaded once they are emulated, which Chrome no longer forces, is forced again by holdForcedColors, which emulates them once more (${colorScheme} palette)`, async ({ page, extensionId }) => {
      await openSidePanel(page, extensionId);
      await emulateForcedColors(page, colorScheme);
      const forced = await probe(page);
      expect(forced.set, 'before the reload: rgb(1, 2, 3) forced to CanvasText').toBe(forced.canvasText);

      await reload(page);
      expect(await holdForcedColors(page), 'holdForcedColors: forced colors emulated again').toBe(1);
      expect(await probe(page), 'after holdForcedColors: forced as before the reload').toEqual(forced);
      expect(await holdForcedColors(page), 'held: nothing left to emulate').toBe(0);
    });

    test(`systemColors on a page reloaded once they are emulated reads the palette of forced colors, as before the reload (${colorScheme} palette)`, async ({ page, extensionId }) => {
      await openSidePanel(page, extensionId);
      await emulateForcedColors(page, colorScheme);
      const palette = await systemColors(page);

      await reload(page);
      expect(await systemColors(page)).toEqual(palette);
    });
  }

  test('holdForcedColors on a page where they are not emulated throws, and emulates nothing', async ({ page, extensionId }) => {
    await openSidePanel(page, extensionId);
    await expect(holdForcedColors(page)).rejects.toThrow(/^Forced colors are not emulated on /);
    expect((await probe(page)).media, '(forced-colors: active)').toBe(false);
  });
});
