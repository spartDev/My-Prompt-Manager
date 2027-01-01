/**
 * E2E: the motion of the Prompt editor (My-Prompt-Manager-8kh, Atelier 1C)
 *
 * The editor rises as a sheet over the Library (sheet-in), which waits inert beneath it and
 * recedes under a scrim (My-Prompt-Manager-ozy); Cancel sends it down (sheet-out), brings the
 * Library back and unmounts the sheet after; Save shows "Saved", then the sheet leaves and
 * the Notification appears; a new Variable and the check of a chosen chip pop in. Under
 * prefers-reduced-motion everything is near instant. Also captures light/dark screenshots as
 * visual proof (test-results/editor-motion/).
 */

import type { Page } from '@playwright/test';

import { EASE, MOTION } from '../../../src/theme/motion';
import type { Category } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOT_DIR = 'test-results/editor-motion';

const categories: Category[] = [{ id: 'writing', name: 'Rédaction', color: '#2563EB' }];
const prompt = createPromptSeed({
  id: 'meeting',
  title: 'Résumé de réunion',
  content: 'Résume la transcription ci-dessous en 5 points clés.',
  category: 'Rédaction'
});

const seconds = (ms: number): string => `${ms / 1000}s`;

/** When, on the page's clock, the click on Save landed and the editor's sheet was taken out */
interface SaveSpan {
  clickedAt?: number;
  goneAt?: number;
}

const openPopup = async (page: Page, storage: ExtensionStorage, extensionId: string, theme: 'light' | 'dark') => {
  await seedLibrary(storage, { prompts: [prompt], categories, settings: { theme } });
  await page.setViewportSize({ width: 400, height: 600 });
  await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
  await expect(page.getByTestId('prompt-card').first()).toBeVisible();
  await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
};

test.describe('Prompt editor motion', () => {
  for (const theme of ONE_THEME) {
    test(`the editor rises as a sheet, leaves on Cancel and gives New the keyboard back (${theme})`, async ({ page, storage, extensionId }) => {
      await openPopup(page, storage, extensionId, theme);
      const newButton = page.getByTestId('new-prompt-button');
      await newButton.click();

      const sheet = page.getByTestId('editor-sheet');
      await expect(sheet).toHaveCSS('animation-name', 'sheet-in');
      await expect(sheet).toHaveCSS('animation-duration', seconds(MOTION.sheetIn));
      await expect(sheet).toHaveCSS('animation-timing-function', EASE.sheet);
      const beneath = page.getByTestId('editor-beneath');
      const scrim = page.getByTestId('editor-scrim');
      await expect(beneath).toHaveCSS('animation-name', 'recede-in');
      await expect(beneath).toHaveCSS('animation-duration', seconds(MOTION.sheetIn));
      await expect(scrim).toHaveCSS('animation-name', 'scrim-in');
      // Halfway up, as proof of the motion: the sheet rising, the Library receding under the scrim
      await page.evaluate((at) => {
        for (const animation of document.getAnimations()) {
          if (animation instanceof CSSAnimation && ['sheet-in', 'recede-in', 'scrim-in'].includes(animation.animationName)) {
            animation.pause();
            animation.currentTime = at;
          }
        }
      }, MOTION.sheetIn / 2);
      await page.screenshot({ path: `${SCREENSHOT_DIR}/editor-sheet-rising-${theme}.png` });
      await page.evaluate(() => {
        for (const animation of document.getAnimations()) {
          if (animation instanceof CSSAnimation && animation.playState === 'paused') animation.finish();
        }
      });
      await expect(page.getByLabel('Title', { exact: true })).toBeFocused();
      // The Library waits beneath, out of reach
      await expect(page.getByTestId('prompt-card').first().locator('xpath=ancestor::*[@inert]')).toHaveCount(1);
      await page.screenshot({ path: `${SCREENSHOT_DIR}/editor-sheet-${theme}.png` });

      await page.getByRole('button', { name: 'Cancel' }).click();

      await expect(sheet).toHaveCSS('animation-name', 'sheet-out');
      await expect(sheet).toHaveCSS('animation-duration', seconds(MOTION.sheetOut));
      await expect(sheet).toHaveCSS('animation-timing-function', EASE.sheetOut);
      await expect(beneath).toHaveCSS('animation-name', 'recede-out');
      await expect(sheet).toHaveCount(0);
      await expect(scrim).toHaveCount(0);
      await expect(newButton).toBeFocused();
    });

    test(`Save shows "Saved", then the sheet leaves with the Notification; chips and Variables pop (${theme})`, async ({ page, storage, extensionId }) => {
      await openPopup(page, storage, extensionId, theme);
      await page.getByTestId('new-prompt-button').click();
      const sheet = page.getByTestId('editor-sheet');

      const chip = sheet.getByRole('radio', { name: 'Rédaction', exact: true });
      await expect(chip).toHaveCSS('transition-duration', '0.25s, 0.25s, 0.25s, 0.25s');
      await chip.click();
      await expect(chip.locator('svg')).toHaveCSS('animation-name', 'pop');
      await expect(chip.locator('svg')).toHaveCSS('animation-duration', seconds(MOTION.popCheck));

      await page.getByLabel('Content', { exact: true }).fill('Résume pour {{audience}}.');
      const variable = page.getByRole('region', { name: 'Variables' }).getByRole('listitem');
      await expect(variable).toHaveText('audience');
      await expect(variable).toHaveCSS('animation-name', 'pop');
      await expect(variable).toHaveCSS('animation-duration', seconds(MOTION.pop));
      await expect(variable).toHaveCSS('animation-timing-function', EASE.spring);

      const save = page.getByRole('button', { name: 'Save', exact: true });
      await expect(save).toHaveCSS('transition-duration', '0.3s, 0.3s, 0.25s');
      // The exit can end before an assertion reads it in flight: record the animations the sheet starts
      await sheet.evaluate((element) => {
        const started: string[] = [];
        (window as unknown as { sheetAnimations: string[] }).sheetAnimations = started;
        element.addEventListener('animationstart', (event) => started.push((event as AnimationEvent).animationName));
      });
      await save.click();

      const saved = page.getByRole('button', { name: 'Saved', exact: true });
      await expect(saved).toBeDisabled();
      await expect(saved.locator('svg')).toHaveCSS('animation-name', 'pop');
      await page.screenshot({ path: `${SCREENSHOT_DIR}/saved-${theme}.png` });

      // The sheet leaves and the Notification comes with it
      const toast = page.getByTestId('toast');
      await expect(toast).toContainText('Prompt created');
      await expect.poll(() => page.evaluate(() => (window as unknown as { sheetAnimations: string[] }).sheetAnimations)).toContain('sheet-out');
      await expect(toast).toHaveCSS('animation-name', 'toast-in');
      await expect(toast).toHaveCSS('animation-timing-function', EASE.spring);
      await expect(toast.getByTestId('toast-mark')).toHaveCSS('animation-delay', seconds(MOTION.toastMarkDelay));
      await page.screenshot({ path: `${SCREENSHOT_DIR}/toast-${theme}.png` });
      await expect(sheet).toHaveCount(0);
    });
  }

  test('under prefers-reduced-motion the sheet and the Save sequence are near instant', async ({ page, storage, extensionId }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openPopup(page, storage, extensionId, 'light');
    await page.getByTestId('new-prompt-button').click();

    const sheet = page.getByTestId('editor-sheet');
    await expect(sheet).toHaveCSS('animation-duration', '0.001s');

    await page.getByLabel('Content', { exact: true }).fill('Résume.');
    // From the click on Save to the sheet's removal, noted on the page's own clock, which the two timers
    // of the Save sequence run on (tests/e2e/utils/pageClock.ts): a span of Date.now() in the test can be
    // fooled by a step of the system clock (My-Prompt-Manager-f6wk). Shorter than the shorter of the two,
    // so either one that ran in full, the Saved pause or the sheet's exit, fails it
    await page.evaluate(() => {
      const span: SaveSpan = {};
      (window as unknown as { __saveSpan: SaveSpan }).__saveSpan = span;
      document.addEventListener('click', () => { span.clickedAt = performance.now(); }, { capture: true, once: true });
      const removal = new MutationObserver(() => {
        if (span.clickedAt !== undefined && document.querySelector('[data-testid="editor-sheet"]') === null) {
          span.goneAt = performance.now();
          removal.disconnect();
        }
      });
      removal.observe(document.body, { childList: true, subtree: true });
    });
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(sheet).toHaveCount(0);

    const { clickedAt, goneAt } = await page.evaluate(() => (window as unknown as { __saveSpan: SaveSpan }).__saveSpan);
    expect(clickedAt, 'the click on Save noted').toBeDefined();
    expect(goneAt, 'the removal of the sheet noted').toBeDefined();
    expect((goneAt ?? Number.POSITIVE_INFINITY) - (clickedAt ?? 0), 'from the click on Save to the sheet removed, in ms').toBeLessThan(
      Math.min(MOTION.savedPause, MOTION.sheetOut),
    );
    await expect(page.getByTestId('toast')).toContainText('Prompt created');
  });
});
