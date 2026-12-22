/**
 * E2E: what the user types while the Prompt selector closes (My-Prompt-Manager-kedx)
 *
 * Escape closes the selector with an animation of 180 ms. The input field has the focus back as it
 * starts, so a `//` typed at once opens the selector again and any other text lands in the field; both
 * used to go to the search field of the selector that was leaving, and were lost.
 *
 * Escape and what follows are sent together: a wait between them would let the animation end first and
 * prove nothing. A click on the close button or on the Prompts button returns before the next key is
 * sent, so on a slow machine those keys can come after the animation.
 */

import type { Page } from '@playwright/test';

import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { type EditorFixture, expectSelectorOpen, openPlatform, PLATFORM_FIELD, type PlatformFixture, promptSelector, promptsButton } from '../fixtures/platform-pages';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOT_DIR = 'test-results/selector-closing';
const prompt = createPromptSeed({ id: 'summary', title: 'Summarize', content: 'Summarize this thread.', category: DEFAULT_CATEGORY });
/** Past the closing animation: what it could still take away is gone by then */
const CLOSING_OVER_MS = 500;

/** Opens the Platform with a draft in its field and the Prompt selector opened by a `//` typed after it */
const openOverADraft = async (storage: ExtensionStorage, open: () => Promise<Page>, platform: PlatformFixture | EditorFixture, theme: 'light' | 'dark' = 'light') => {
  await seedLibrary(storage, { prompts: [prompt], settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup', theme } });
  const page = await open();
  await expect(promptsButton(page)).toHaveCount(1);
  const field = page.locator(PLATFORM_FIELD[platform]);
  await field.click();
  await page.keyboard.type('My draft //');
  await expectSelectorOpen(page);
  await expectText(page, platform, 'My draft');
  return { page, field };
};

/** What the field holds, without the spaces and the line an editor keeps at its end */
const expectText = (page: Page, platform: PlatformFixture | EditorFixture, text: string) =>
  expect.poll(() => page.locator(PLATFORM_FIELD[platform]).evaluate((element) =>
    (element instanceof HTMLTextAreaElement ? element.value : (element.textContent ?? '')).replace(/\u00a0/g, ' ').trim())).toBe(text);

/** One field of each kind: plain ones, and the editors of ChatGPT, Mistral, Perplexity and Microsoft 365 Copilot */
const FIELDS: readonly (PlatformFixture | EditorFixture)[] = ['claude', 'copilot', 'chatgpt-editor', 'mistral-editor', 'perplexity-editor', 'm365copilot-editor'];

test.describe('Typing while the Prompt selector closes', () => {
  for (const platform of FIELDS) {
    test(`${platform}: Escape then // at once opens the selector again, over the draft as it was`, async ({ context, storage }) => {
      const { page } = await openOverADraft(storage, () => openPlatform(context, platform), platform);

      await Promise.all([page.keyboard.press('Escape'), page.keyboard.type('//')]);
      await expectSelectorOpen(page);
      await page.waitForTimeout(CLOSING_OVER_MS);
      await expect(promptSelector(page)).toHaveAttribute('data-closing', 'false');
      await expectText(page, platform, 'My draft');
    });

    test(`${platform}: Escape then text at once keeps every character, after the draft`, async ({ context, storage }) => {
      const { page, field } = await openOverADraft(storage, () => openPlatform(context, platform), platform);

      await Promise.all([page.keyboard.press('Escape'), page.keyboard.type('goes on')]);
      await expectText(page, platform, 'My draft goes on');
      await expect(promptSelector(page)).toBeHidden();
      await page.waitForTimeout(CLOSING_OVER_MS);
      await expect(field).toBeFocused();
      // The caret has stayed after what was typed
      await page.keyboard.type(' and on');
      await expectText(page, platform, 'My draft goes on and on');
    });
  }

  for (const theme of ['light', 'dark'] as const) {
    test(`${theme}: closed from its close button or by a second click on the Prompts button, a // typed at once opens it again`, async ({ context, storage }) => {
      const { page } = await openOverADraft(storage, () => openPlatform(context, 'claude'), 'claude', theme);
      await expect(page.locator('#mpm-prompt-selector')).toHaveAttribute('data-theme', theme);

      for (const [closing, close] of [
        ['Escape', () => page.keyboard.press('Escape')],
        ['close-button', () => promptSelector(page).getByRole('button', { name: 'Close' }).click()],
        ['prompts-button', () => promptsButton(page).click()],
      ] as const) {
        await close();
        await page.keyboard.type('//');
        await expectSelectorOpen(page);
        await page.waitForTimeout(CLOSING_OVER_MS);
        await expect(promptSelector(page), closing).toHaveAttribute('data-closing', 'false');
        await expectText(page, 'claude', 'My draft');
        await page.screenshot({ path: `${SCREENSHOT_DIR}/${theme}-after-${closing}.png`, animations: 'disabled' });
      }
    });
  }

  test('Escape, a click in the field, then // at once opens it again', async ({ context, storage }) => {
    const { page, field } = await openOverADraft(storage, () => openPlatform(context, 'claude'), 'claude');
    const box = await field.boundingBox();
    if (!box) { throw new Error('the field is not laid out'); }

    await Promise.all([
      page.keyboard.press('Escape'),
      page.mouse.click(box.x + box.width - 5, box.y + 10),
      page.keyboard.type('//'),
    ]);
    await expectSelectorOpen(page);
    await page.waitForTimeout(CLOSING_OVER_MS);
    await expect(promptSelector(page)).toHaveAttribute('data-closing', 'false');
    await expectText(page, 'claude', 'My draft');
  });
});
