/**
 * E2E: a lone surrogate (half of a pair, alone, which no character is) in the text of a Prompt or in a
 * Category name, on the built extension (My-Prompt-Manager-imoy).
 *
 * Chrome stores each lone surrogate as U+FFFD, the one drawn as a question mark in a diamond, and Admission
 * writes it so first (promptAdmission.ts, asStored). Before, Admission kept it:
 *
 * - what a save returned was not what the Library gave back, and storedSize counted 6 bytes where Chrome
 *   stores 3;
 * - a Category name typed or pasted with one was compared with the stored names as it was given, so it made a
 *   second Category of the same stored name;
 * - a Share code naming such a Category had Uncategorized chosen for it, not the Category.
 *
 * A lone surrogate does not go through Playwright's protocol, nor back: text is typed from its UTF-16 code
 * units, and what is stored is read as JSON written inside the page, where a lone surrogate stays escaped.
 *
 * Popup 400 x 500, light and dark. Screenshots in LONE_SURROGATE_SCREENSHOTS (test-results/lone-surrogate
 * when unset): <case>-<theme>.png.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';
import LZString from 'lz-string';

import { admit, PROMPT_LIMITS, type PromptText } from '../../../src/services/promptAdmission';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../../src/types';
import { storedSize } from '../../../src/utils/storageQuota';
import { expect, test } from '../fixtures/extension';
import { CategoryManagerPage } from '../pages/CategoryManagerPage';
import { PromptFormPage } from '../pages/PromptFormPage';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.LONE_SURROGATE_SCREENSHOTS ?? 'test-results/lone-surrogate';

const uncategorized: Category = { id: 'default-category', name: DEFAULT_CATEGORY };
// The name as Chrome stored it, and as it is typed, pasted or shared
const work: Category = createCategorySeed({ id: 'work', name: 'Work\uFFFD', color: '#DB2777' });
const NAME = 'Work\uD800';
const notes: Category = createCategorySeed({ id: 'notes', name: 'Notes', color: '#059669' });

// A lone high half, a lone low half, an emoji (a pair), one split by U+200B, U+FFFD itself, a high half last
const TEXT: PromptText = {
  title: 'Weekly \uD800 report \uD83D\uDE00',
  content: ' a\uD800b \uDC00 \uD83D\uDE00 \uD83D\u200B\uDE00 \uFFFD\n\uDBFF',
  category: NAME
};

// The editor gives Admission the FormData of its form, in which the browser has written each lone surrogate as
// U+FFFD already: an emoji split by a Hidden character arrives as two of them, and Admission cannot join it
const TYPED: PromptText = { ...TEXT, content: ' a\uD800b \uDC00 \uD83D\uDE00 \uFFFD\n\uDBFF' };

/** What Admission returns for `text`: what the Library must give back */
const admittedOf = (text: PromptText): PromptText => {
  const admission = admit(text);
  if (!admission.ok) {
    throw new Error('Admission refuses the text of the test');
  }
  return admission.text;
};

const openPopup = async (page: Page, extensionId: string, theme: 'light' | 'dark'): Promise<void> => {
  await page.setViewportSize({ width: 400, height: 500 });
  await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
  await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
};

/** Types `text` into an empty `field` at once, as a paste does, from its code units; the field holds each of them */
const typeInto = async (field: Locator, text: string): Promise<void> => {
  const held = await field.evaluate((element: HTMLInputElement | HTMLTextAreaElement, units) => {
    element.focus();
    element.select();
    document.execCommand('insertText', false, String.fromCharCode(...units));
    return JSON.stringify(element.value);
  }, text.split('').map((unit) => unit.charCodeAt(0)));
  expect(held).toBe(JSON.stringify(text));
};

/** The fields of each entry stored under `key`, each as JSON written inside the page: a lone surrogate stays `\ud800` */
const storedFields = (page: Page, key: 'prompts' | 'categories', fields: readonly string[]): Promise<string[][]> =>
  page.evaluate(async ([storageKey, names]) => {
    const stored = (await chrome.storage.local.get(storageKey))[storageKey] as Record<string, unknown>[];
    return stored.map((entry) => names.map((name) => JSON.stringify(entry[name])));
  }, [key, fields] as const);

const storedNames = async (page: Page): Promise<string[]> => (await storedFields(page, 'categories', ['name'])).flat();

const TEXT_FIELDS = ['title', 'content', 'category'] as const;
const asJson = (text: PromptText): string[] => TEXT_FIELDS.map((field) => JSON.stringify(text[field]));

const bytesOfPrompts = (page: Page): Promise<number> => page.evaluate(() => chrome.storage.local.getBytesInUse('prompts'));

const shoot = async (page: Page, name: string): Promise<void> => {
  await page.mouse.move(1, 1);
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `${name}.png`), animations: 'disabled' });
};

test.describe('A lone surrogate', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`in a Prompt restored from a Backup: the Library gives back what Admission returned, and storedSize counts its bytes (${theme})`, async ({ page, storage, extensionId }) => {
      const atTheLimits: PromptText = {
        title: '\uD800'.repeat(PROMPT_LIMITS.title),
        content: '\uDC00'.repeat(PROMPT_LIMITS.content),
        category: '\uDBFF'.repeat(PROMPT_LIMITS.category)
      };
      // Every field a Prompt is stored with, so what Admission returns for the text makes the whole Prompt
      const backup: Prompt[] = [
        createPromptSeed({ id: 'weekly', createdAt: 1_797_000_000_000, ...TEXT }),
        createPromptSeed({ id: 'at-the-limits', createdAt: 1_797_000_000_000, ...atTheLimits })
      ];
      await seedLibrary(storage, { categories: [uncategorized, work], settings: { theme } });
      await openPopup(page, extensionId, theme);
      await page.getByTestId('tab-settings').click();

      const chooser = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: 'Import', exact: true }).click();
      // JSON escapes each lone surrogate, and reading the file gives it back
      await (await chooser).setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ version: '1.0', prompts: backup, categories: [] })) });
      await expect(page.getByRole('status').filter({ hasText: 'Backup imported' })).toBeVisible();

      const admitted = backup.map((prompt): Prompt => ({ ...prompt, ...admittedOf(prompt) }));
      expect(await storedFields(page, 'prompts', TEXT_FIELDS)).toEqual(admitted.map(asJson));
      expect(await storedNames(page)).toEqual([uncategorized, work, { name: admitted[1].category }].map(({ name }) => JSON.stringify(name)));
      // Chrome counts the key's name and its value
      expect('prompts'.length + storedSize(admitted)).toBe(await bytesOfPrompts(page));

      await page.keyboard.press('Escape');
      await page.getByTestId('tab-library').click();
      await expect(page.getByTestId('prompt-card').filter({ hasText: 'Weekly \uFFFD report \u{1F600}' })).toBeVisible();
      await shoot(page, `prompt-restored-${theme}`);
    });

    test(`in a Prompt typed in the editor: the Library gives back what Admission returned (${theme})`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: [uncategorized, work], settings: { theme } });
      await openPopup(page, extensionId, theme);
      const form = new PromptFormPage(page);

      await page.getByRole('button', { name: /^(Add new prompt|Write your first prompt)$/ }).click();
      await typeInto(form.getTitleInput(), TYPED.title);
      await typeInto(form.getContentInput(), TYPED.content);
      await form.selectCategory(work.name);
      await form.savePrompt();

      expect(await storedFields(page, 'prompts', TEXT_FIELDS)).toEqual([asJson(admittedOf(TYPED))]);
    });

    test(`in a Category name pasted in the Category sheet: no second Category of the name the Library holds, made or renamed (${theme})`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: [uncategorized, work, notes], settings: { theme } });
      await openPopup(page, extensionId, theme);
      await page.getByTestId('tab-categories').click();
      const categories = new CategoryManagerPage(page);
      const held = [uncategorized, work, notes].map(({ name }) => JSON.stringify(name));

      await categories.openCreateSheet();
      await typeInto(categories.getSheetNameInput(), NAME);
      await categories.submitSheet();
      await categories.expectRefusal('Category with name "Work\uFFFD" already exists');
      expect(await storedNames(page)).toEqual(held);
      await shoot(page, `category-refused-${theme}`);
      await categories.dismissSheet();

      await categories.openEditSheet('Notes');
      await typeInto(categories.getSheetNameInput(), 'work\uDC00');
      await categories.submitSheet();
      await categories.expectRefusal('Category with name "work\uFFFD" already exists');
      expect(await storedNames(page)).toEqual(held);
    });

    test(`in the Category name of a Share code: the Category the Library holds is chosen, and takes the Prompt (${theme})`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: [uncategorized, work], settings: { theme } });
      await openPopup(page, extensionId, theme);
      const code = LZString.compressToEncodedURIComponent(JSON.stringify(TEXT));

      await page.getByRole('button', { name: /^(Add new prompt|Write your first prompt)$/ }).click();
      await page.getByRole('button', { name: 'Paste a Share code' }).click();
      await page.getByLabel('Share code', { exact: true }).fill(code);
      await expect(page.getByText('Share code opened')).toBeVisible();
      const chip = page.getByRole('radio', { name: work.name, exact: true });
      await expect(chip).toBeChecked();
      await chip.scrollIntoViewIfNeeded();
      await shoot(page, `share-code-category-${theme}`);

      await page.getByRole('button', { name: 'Import', exact: true }).click();
      await expect(page.getByText('Prompt created', { exact: true }).first()).toBeVisible();

      expect(await storedFields(page, 'prompts', TEXT_FIELDS)).toEqual([asJson(admittedOf(TEXT))]);
      expect(await storedNames(page)).toEqual([uncategorized, work].map(({ name }) => JSON.stringify(name)));
    });
  }
});
