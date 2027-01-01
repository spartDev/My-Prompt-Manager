/**
 * E2E: a Prompt restored from a Backup with line breaks the editor's fields cannot hold, opened in the editor,
 * on the built extension (My-Prompt-Manager-9ss1).
 *
 * Admission keeps \r\n and \r in a content, and a line break inside a title. Chrome's textarea reads each of
 * them as \n, and its input removes them. Save wrote what the fields showed: with no edit at all, the title
 * "Weekly\nreport" became "Weeklyreport", every line break of the content \n, and the last edit now. The editor
 * now writes a part as stored unless its field holds another text than the one it showed as the editor opened;
 * an edited part is what its field holds.
 *
 * The text drawn under the Content follows the field too: it was the stored text, in which a \r alone breaks no
 * line, so two lines were drawn as one until the content was edited.
 *
 * Popup 400 x 500, and a side panel 320 x 600 for the text drawn, in light. Screenshots in
 * LINE_BREAKS_SCREENSHOTS (test-results/unedited-line-breaks when unset): popup-<theme>.png and
 * sidepanel-320-<theme>.png, the Prompt as the editor opens it, and nothing-to-save-<theme>.png.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { LibraryPage } from '../pages/LibraryPage';
import { PromptFormPage } from '../pages/PromptFormPage';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOTS_DIR = process.env.LINE_BREAKS_SCREENSHOTS ?? 'test-results/unedited-line-breaks';

const uncategorized: Category = { id: 'default-category', name: DEFAULT_CATEGORY };
const work: Category = createCategorySeed({ id: 'work', name: 'Work', color: '#DB2777' });
const notes: Category = createCategorySeed({ id: 'notes', name: 'Notes', color: '#059669' });

const LAST_EDIT = 1_797_000_000_000;
const weekly: Prompt = createPromptSeed({
  id: 'weekly',
  title: 'Weekly\nreport',
  content: 'Write to {{team}}.\r\nSay what was done\rand what comes next\n\r\nKeep it short\r',
  category: work.name,
  createdAt: LAST_EDIT
});
/** What Chrome's input and textarea hold of it */
const SHOWN = {
  title: 'Weeklyreport',
  content: 'Write to {{team}}.\nSay what was done\nand what comes next\n\nKeep it short\n'
};

const storedPrompts = (page: Page): Promise<Prompt[]> =>
  page.evaluate(async () => (await chrome.storage.local.get('prompts')).prompts as Prompt[]);

/** Restores `weekly` from Settings' Import, as a file, and comes back to the Library */
const restore = async (page: Page, storage: ExtensionStorage, extensionId: string, theme: 'light' | 'dark') => {
  await seedLibrary(storage, { categories: [uncategorized, work, notes], settings: { theme } });
  await page.setViewportSize({ width: 400, height: 500 });
  await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
  await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
  await page.getByTestId('tab-settings').click();

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: '1.0', prompts: [weekly], categories: [] })) });
  await expect(page.getByRole('status').filter({ hasText: 'Backup imported' })).toBeVisible();
  expect(await storedPrompts(page)).toEqual([weekly]);

  await page.keyboard.press('Escape');
  await page.getByTestId('tab-library').click();
  return { library: new LibraryPage(page), form: new PromptFormPage(page) };
};

/** Types `text` at the end of `field`, whatever the platform's key for the end of a field is */
const typeAtTheEnd = async (field: Locator, text: string): Promise<void> => {
  const held = await field.inputValue();
  await field.press('ControlOrMeta+a');
  await field.press('ArrowRight');
  await field.pressSequentially(text);
  await expect(field).toHaveValue(`${held}${text}`);
};

/** The text the mirror draws under the transparent Content, but the U+200B it ends with, which keeps a last empty line */
const textDrawn = async (page: Page): Promise<string> =>
  (await page.getByTestId('variable-mirror').evaluate((mirror) => mirror.textContent)).replace(/\u200b$/, '');

const shoot = async (page: Page, name: string): Promise<void> => {
  await page.mouse.move(1, 1);
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `${name}.png`), animations: 'disabled' });
};

test.describe('Line breaks the editor\'s fields cannot hold', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ONE_THEME) {
    test(`a Prompt opened and saved with no edit stays as stored, its last edit included, with nothing to discard (${theme})`, async ({ page, storage, extensionId }) => {
      const { library, form } = await restore(page, storage, extensionId, theme);

      await library.editPrompt('Weekly report');
      await form.expectFormValues(SHOWN);
      await form.getSaveButton().click();
      await expect(page.getByRole('alert')).toHaveText('No changes to save');
      await shoot(page, `nothing-to-save-${theme}`);
      expect(await storedPrompts(page)).toEqual([weekly]);

      // Typed in, then put back by hand: as not edited
      await typeAtTheEnd(form.getContentInput(), '!');
      await page.keyboard.press('Backspace');
      await form.expectFormValues(SHOWN);

      // Cancel closes the editor at once: "Discard changes?" would keep it open
      await form.cancel();
      expect(await storedPrompts(page)).toEqual([weekly]);
    });

    test(`the text drawn under the Content breaks where the Content does (${theme})`, async ({ page, storage, extensionId }) => {
      const { library, form } = await restore(page, storage, extensionId, theme);

      await library.editPrompt('Weekly report');
      await form.expectFormValues(SHOWN);
      await shoot(page, `popup-${theme}`);
      expect(await textDrawn(page)).toBe(SHOWN.content);

      await page.setViewportSize({ width: 320, height: 600 });
      await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
      await library.editPrompt('Weekly report');
      await form.expectFormValues(SHOWN);
      await shoot(page, `sidepanel-320-${theme}`);
      expect(await textDrawn(page)).toBe(SHOWN.content);
    });

    test(`a Prompt edited in one part keeps the others as stored, and the part edited is what its field holds (${theme})`, async ({ page, storage, extensionId }) => {
      const { library, form } = await restore(page, storage, extensionId, theme);
      let expected = weekly;

      const saveAndCompare = async (written: Partial<Prompt>): Promise<void> => {
        await form.saveChanges();
        const [prompt] = await storedPrompts(page);
        expect(prompt.updatedAt).toBeGreaterThan(expected.updatedAt);
        expected = { ...expected, ...written, updatedAt: prompt.updatedAt };
        expect(prompt).toEqual(expected);
      };

      await library.editPrompt('Weekly report');
      await form.selectCategory(notes.name);
      await saveAndCompare({ category: notes.name });

      // The title's line break is not kept once the title is edited
      await library.editPrompt('Weekly report');
      await typeAtTheEnd(form.getTitleInput(), ' 12');
      await saveAndCompare({ title: `${SHOWN.title} 12` });

      // Every line break of the content is \n once the content is edited
      await library.editPrompt(`${SHOWN.title} 12`);
      await typeAtTheEnd(form.getContentInput(), 'Ana');
      await saveAndCompare({ content: `${SHOWN.content}Ana` });
    });

    test(`a content edited leaves the title as stored, its line break included (${theme})`, async ({ page, storage, extensionId }) => {
      const { library, form } = await restore(page, storage, extensionId, theme);

      await library.editPrompt('Weekly report');
      await typeAtTheEnd(form.getContentInput(), 'Ana');
      await form.saveChanges();

      const [prompt] = await storedPrompts(page);
      expect(prompt).toEqual({ ...weekly, content: `${SHOWN.content}Ana`, updatedAt: prompt.updatedAt });
      await library.expectPromptVisible('Weekly report');
    });
  }
});
