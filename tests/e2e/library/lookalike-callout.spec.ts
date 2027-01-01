/**
 * E2E: "This looks familiar" in the Prompt editor (My-Prompt-Manager-ge6, Atelier 1C)
 *
 * Writing a new Prompt whose text is 60% or more like a Prompt of the Library points that Prompt
 * out, with how alike they are and the first lines of both; Keep both hides it, and Save still
 * saves. Captures light/dark screenshots as visual proof (test-results/lookalike-callout/).
 *
 * Keep both leaves with the callout it hides (My-Prompt-Manager-3keq): Enter on it, reached with Tab
 * from the Content, or a press of the pointer, gives its keyboard to the Content, the field the callout
 * is about, with the caret where the user left it. The probe of
 * tests/e2e/utils/keyboardProbe.ts, started before the press, never finds the keyboard on the document;
 * the repeats of an Enter held on Keep both add no line break to the Content. The callout leaving with
 * no press lands the same way: Temp deleted, the editor opened with "Category deleted" in its room, Keep
 * both reached with Tab, the Prompt pointed out deleted from storage as another window would, then Undo
 * pressed with the pointer: its landing gives Keep both the keyboard back, its read finds the Prompt
 * gone, and the callout leaves 400 ms later, from a timer, where a landing left to a passive effect would
 * show the probe the document. In light, in the popup (400 x 500) and a side panel 320 x 600:
 * keep-both-<enter|pointer|read>-<surface>-<theme>.png.
 *
 * Screenshots in LOOKALIKE_CALLOUT_SCREENSHOTS (test-results/lookalike-callout when unset).
 */
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import type { Category } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { LibraryPage } from '../pages/LibraryPage';
import { PromptFormPage } from '../pages/PromptFormPage';
import { animationsDone } from '../utils/animations';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOT_DIR = process.env.LOOKALIKE_CALLOUT_SCREENSHOTS ?? 'test-results/lookalike-callout';

const categories: Category[] = [{ id: 'writing', name: 'Writing', color: '#2563EB' }];
const existing = createPromptSeed({
  id: 'summarize',
  title: 'Summarize an article',
  content: 'Summarize this article in three bullets.\nKeep each bullet under 15 words.',
  category: 'Writing'
});
const yours = 'Summarize this essay in three bullets.\nKeep each bullet short.';
/** A Category to delete, and its Prompt, so the Undo of its deletion reads the Library again */
const temp: Category = { id: 'temp', name: 'Temp', color: '#10B981' };
const translate = createPromptSeed({ id: 'translate', title: 'Translate', content: 'Translate this into French, please.', category: 'Temp' });

test.describe('This looks familiar', () => {
  for (const theme of ONE_THEME) {
    test(`points out the Prompt the new text looks like, Keep both hides it and Save still saves (${theme})`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { prompts: [existing], categories, settings: { theme } });
      await page.setViewportSize({ width: 400, height: 600 });
      await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
      await expect(page.getByTestId('prompt-card').first()).toBeVisible();
      await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);

      await page.getByTestId('new-prompt-button').click();
      await page.getByLabel('Title', { exact: true }).fill('Short summary');
      await page.getByLabel('Content', { exact: true }).fill(yours);

      const callout = page.getByRole('region', { name: 'This looks familiar' });
      await expect(callout).toContainText(/\d+% like “Summarize an article”/);
      await expect(callout).toContainText('Yours');
      await expect(callout).toContainText('Existing');
      await callout.scrollIntoViewIfNeeded();
      await page.evaluate(() => { for (const animation of document.getAnimations()) animation.finish(); });
      await page.screenshot({ path: `${SCREENSHOT_DIR}/editor-lookalike-${theme}.png` });

      await callout.getByRole('button', { name: 'Keep both' }).click();
      await expect(callout).toHaveCount(0);

      await page.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByTestId('prompt-card')).toHaveCount(2);
    });
  }
});

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

/** Opens the surface in the theme, on the Library */
const openTheSurface = async (page: Page, extensionId: string, surface: (typeof SURFACES)[number], theme: 'light' | 'dark'): Promise<void> => {
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
  if (theme === 'dark') {
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  } else {
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  }
};

/** From the Library, the editor on a new Prompt with a text "This looks familiar" points out */
const openTheEditorOnTheCallout = async (page: Page): Promise<{ content: Locator; callout: Locator; keepBoth: Locator }> => {
  await new LibraryPage(page).clickAddNewPrompt();
  const editor = new PromptFormPage(page);
  await editor.expectCreateMode();
  await editor.fillTitle('Short summary');
  const sheet = page.getByTestId('editor-sheet');
  const content = sheet.getByRole('textbox', { name: 'Content', exact: true });
  // Typed, so the caret is at the end of the text, where the user stops writing
  await content.focus();
  await page.keyboard.type(yours);
  const callout = sheet.getByRole('region', { name: 'This looks familiar' });
  const keepBoth = callout.getByRole('button', { name: 'Keep both', exact: true });
  await expect(keepBoth).toBeVisible();
  return { content, callout, keepBoth };
};

/** Opens the surface in the theme, then the editor on a new Prompt with a text "This looks familiar" points out */
const openTheCallout = async (page: Page, extensionId: string, surface: (typeof SURFACES)[number], theme: 'light' | 'dark'): Promise<{ content: Locator; callout: Locator; keepBoth: Locator }> => {
  await openTheSurface(page, extensionId, surface, theme);
  return openTheEditorOnTheCallout(page);
};

/** The Content with the keyboard, as Keep both left it: the callout gone, the text as typed, the caret at its end */
const expectTheContentWithTheKeyboard = async (page: Page, parts: { content: Locator; callout: Locator }, screenshot: string): Promise<void> => {
  await expect(parts.callout).toHaveCount(0);
  await expect(parts.content).toBeFocused();
  await expect(parts.content).toHaveValue(yours);
  await expectNeverOnTheDocument(page, 'the Content');
  await animationsDone(page);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, screenshot) });

  // The user writes on where they stopped
  await page.keyboard.type(' Done.');
  await expect(parts.content).toHaveValue(`${yours} Done.`);
};

test.describe('Keep both hands its keyboard to the Content', () => {
  for (const surface of SURFACES) {
    for (const theme of ONE_THEME) {
      test(`Enter on Keep both, held (${surface.name}, ${theme}): the Content takes the keyboard as the callout leaves, never on the document, and the repeats add no line break`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: [existing], categories, settings: { theme } });
        const parts = await openTheCallout(page, extensionId, surface, theme);
        // A keyboard user: Tab from the text reaches Keep both, right under it
        await page.keyboard.press('Tab');
        await expect(parts.keepBoth).toBeFocused();
        await watchTheKeyboard(page);

        await page.keyboard.down('Enter');
        await expect(parts.content).toBeFocused();
        // The key's auto-repeat, on the Content now, then the key let go
        await page.keyboard.down('Enter');
        await page.keyboard.down('Enter');
        await page.keyboard.up('Enter');

        await expectTheContentWithTheKeyboard(page, parts, `keep-both-enter-${surface.name}-${theme}.png`);
      });

      test(`a press of the pointer on Keep both (${surface.name}, ${theme}): the Content takes the keyboard as the callout leaves, never on the document`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: [existing], categories, settings: { theme } });
        const parts = await openTheCallout(page, extensionId, surface, theme);
        await watchTheKeyboard(page);

        await parts.keepBoth.click();

        await expectTheContentWithTheKeyboard(page, parts, `keep-both-pointer-${surface.name}-${theme}.png`);
      });

      // The callout leaves with no press of Keep both: the read of an Undo takes the Lookalike away
      test(`the read of an Undo that finds the Prompt pointed out deleted by another window, Keep both with the keyboard (${surface.name}, ${theme}): the Content takes it as the callout leaves, never on the document`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: [existing, translate], categories: [...categories, temp], settings: { theme } });
        await openTheSurface(page, extensionId, surface, theme);
        await expect(page.getByTestId('prompt-card')).toHaveCount(2);

        // Temp deleted from its sheet: "Category deleted", with Undo, which moves into the editor's room
        await page.getByTestId('tab-categories').press('Enter');
        await page.getByRole('button', { name: 'Edit category Temp', exact: true }).press('Enter');
        const del = page.getByRole('dialog', { name: 'Edit category', exact: true }).getByRole('button', { name: /delete/i });
        await expect(del).toBeVisible();
        await del.press('Enter');
        await expect(page.getByTestId('toast')).toContainText('Category deleted');
        await page.getByTestId('tab-library').click();
        await expect(page.getByTestId('tab-library')).toHaveAttribute('aria-selected', 'true');

        const parts = await openTheEditorOnTheCallout(page);
        await page.keyboard.press('Tab');
        await expect(parts.keepBoth).toBeFocused();

        // Another window deletes the Prompt pointed out: this surface sees it at its next read
        const left = (await storage.getPrompts()).filter((prompt) => prompt.id !== existing.id);
        expect(left.map((prompt) => prompt.id)).toEqual([translate.id]);
        await storage.seedPrompts(left);
        await watchTheKeyboard(page);

        // Undo with the pointer: its landing gives Keep both the keyboard back, then its read lands without
        // the Prompt pointed out, and the callout leaves once the text is compared again
        const undo = page.getByTestId('editor-notification').getByRole('button', { name: 'Undo', exact: true });
        await undo.click();
        await expect(parts.callout).toHaveCount(0);
        await expect.poll(async () => (await storage.getCategories()).map((category) => category.name)).toContain('Temp');
        await page.mouse.move(2, surface.height - 2);

        await expectTheContentWithTheKeyboard(page, parts, `keep-both-read-${surface.name}-${theme}.png`);
      });
    }
  }
});
