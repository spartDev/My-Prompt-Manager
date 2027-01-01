/**
 * E2E: the ids of a Backup's Prompts and Categories, restored on the built extension (My-Prompt-Manager-86zn).
 *
 * - Two Categories of a Backup with one id, which a Backup taken before the read gave each Category an id of
 *   its own (My-Prompt-Manager-szi4) can hold: the restore matches a Category by its id (importCategory), so
 *   the second took the first's place. Over the Library, Work took Other's color; into an empty Library, Work
 *   was renamed Other, then made again by its Prompt, with no color, after Other. The restore now gives the
 *   later one an id of its own first, as the read does, and keeps both with their names, colors and order.
 * - An id that holds a lone surrogate, which only a hand edit of the Backup leaves: Chrome stores it with
 *   U+FFFD in its place, so the next restore of the same Backup did not find the Prompt by its id and added
 *   it a second time, under the same stored id; a Category renamed in between was not found by its id
 *   either, and came back beside itself. The restore now matches the id as Chrome stores it.
 * - A Category name that holds a lone surrogate, which Admission kept then: Chrome stores it with U+FFFD in
 *   its place too, so the restore did not find the Category its Prompt names, and made a second one of the
 *   same stored name, with no color, at each restore. The restore now matches the name as Chrome stores it,
 *   and Admission writes it so (My-Prompt-Manager-imoy, lone-surrogate.spec.ts).
 *
 * The Backup is read from a file, as Import reads it: JSON escapes each lone surrogate (`\ud800`), and
 * parsing the file gives it back. The stored ids and names are read as JSON inside the page, where a lone
 * surrogate stays escaped, so their way back to the test cannot change them.
 *
 * Popup 400 x 500, in light. Screenshots in BACKUP_RESTORE_IDS_SCREENSHOTS
 * (test-results/backup-restore-ids when unset): <case>-<theme>.png.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOTS_DIR = process.env.BACKUP_RESTORE_IDS_SCREENSHOTS ?? 'test-results/backup-restore-ids';

const PINK = '#DB2777';
const GREEN = '#10B981';
const TEAL = '#059669';

const openSettings = async (page: Page, extensionId: string, theme: 'light' | 'dark'): Promise<void> => {
  await page.setViewportSize({ width: 400, height: 500 });
  await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
  await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
  await page.getByTestId('tab-settings').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
};

/** Restores `backup` from Settings' Import, as a file, and waits for "Backup imported", then takes it away */
const restore = async (page: Page, backup: unknown): Promise<void> => {
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
  const notification = page.getByRole('status').filter({ hasText: 'Backup imported' });
  await expect(notification).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(notification).toHaveCount(0);
};

/** A field of each entry stored under `key`, as JSON written inside the page: a lone surrogate stays `\ud800` */
const storedField = (page: Page, key: 'prompts' | 'categories', field: 'id' | 'name' | 'category'): Promise<string[]> =>
  page.evaluate(async ([storageKey, entryField]) => {
    const stored = (await chrome.storage.local.get(storageKey))[storageKey] as Record<string, unknown>[];
    return stored.map((entry) => JSON.stringify(entry[entryField]));
  }, [key, field] as const);

/** The ids stored under `key`, each as JSON written inside the page */
const storedIds = (page: Page, key: 'prompts' | 'categories'): Promise<string[]> => storedField(page, key, 'id');

const shoot = async (page: Page, name: string): Promise<void> => {
  await page.mouse.move(1, 1);
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `${name}.png`), animations: 'disabled' });
};

const openCategories = async (page: Page, last: string): Promise<void> => {
  await page.getByTestId('tab-categories').click();
  const row = page.locator(`[data-testid="category-row"][data-category-name="${last}"]`);
  await expect(row).toBeVisible();
  await row.scrollIntoViewIfNeeded();
};

const fieldsOf = (categories: readonly Category[]) => categories.map(({ name, color }) => ({ name, ...(color !== undefined && { color }) }));

test.describe('Backup restore: the ids of its Prompts and Categories', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  // A Backup taken before the read gave each Category an id of its own: Other, Work's entry copied by hand
  // and renamed, kept Work's id
  const uncategorized: Category = { id: 'default-category', name: DEFAULT_CATEGORY };
  const work: Category = { id: 'work', name: 'Work', color: PINK };
  const other: Category = { id: 'work', name: 'Other', color: GREEN };
  const sharedIdBackup = {
    version: '1.0',
    prompts: [
      createPromptSeed({ id: 'in-work', title: 'Draft email', category: 'Work' }),
      createPromptSeed({ id: 'in-other', title: 'Summarize', category: 'Other' })
    ],
    categories: [uncategorized, work, other]
  };

  const expectBothCategories = async (page: Page, storage: { getCategories: () => Promise<Category[]>; getPrompts: () => Promise<Prompt[]> }) => {
    const categories = await storage.getCategories();
    expect(fieldsOf(categories)).toEqual([
      { name: DEFAULT_CATEGORY },
      { name: 'Work', color: PINK },
      { name: 'Other', color: GREEN }
    ]);
    expect(categories[1].id).toBe('work');
    expect(new Set(categories.map((category) => category.id)).size).toBe(3);
    const prompts = new Map((await storage.getPrompts()).map((prompt) => [prompt.id, prompt.category]));
    expect(prompts).toEqual(new Map([['in-work', 'Work'], ['in-other', 'Other']]));

    await openCategories(page, 'Other');
    await expect(page.getByTestId('category-row')).toHaveCount(3);
  };

  for (const theme of ONE_THEME) {
    test(`two Categories of a Backup with one id, restored over the Library: both keep their names, colors and order (${theme})`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { prompts: sharedIdBackup.prompts, categories: [uncategorized, work, other], settings: { theme } });
      await openSettings(page, extensionId, theme);

      await restore(page, sharedIdBackup);

      await expectBothCategories(page, storage);
      await shoot(page, `shared-id-over-the-library-${theme}`);
    });

    test(`two Categories of a Backup with one id, restored into an empty Library: both keep their names, colors and order (${theme})`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { settings: { theme } });
      await openSettings(page, extensionId, theme);

      await restore(page, sharedIdBackup);

      await expectBothCategories(page, storage);
      await shoot(page, `shared-id-into-an-empty-library-${theme}`);
    });

    test(`a Prompt and a Category whose ids hold a lone surrogate, restored twice: one of each, stored with U+FFFD in its place (${theme})`, async ({ page, storage, extensionId }) => {
      // A lone high half, a lone low half, a pair (an emoji), a low half after the pair, a high half at the end
      const promptId = 'restored-\uD800a\uDC00\uD83D\uDE00\uDFFF\uDBFF';
      const categoryId = 'work-\uDC00';
      const backup = {
        version: '1.0',
        prompts: [createPromptSeed({ id: promptId, title: 'Weekly report', category: 'Work' })],
        categories: [createCategorySeed({ id: categoryId, name: 'Work', color: TEAL })]
      };
      await seedLibrary(storage, { settings: { theme } });
      await openSettings(page, extensionId, theme);

      await restore(page, backup);
      // Chrome stored each lone surrogate as U+FFFD
      expect(await storedIds(page, 'prompts')).toEqual([JSON.stringify('restored-\uFFFDa\uFFFD\uD83D\uDE00\uFFFD\uFFFD')]);
      expect(await storedIds(page, 'categories')).toEqual([JSON.stringify('default-category'), JSON.stringify('work-\uFFFD')]);

      await restore(page, backup);

      expect(await storedIds(page, 'prompts')).toEqual([JSON.stringify('restored-\uFFFDa\uFFFD\uD83D\uDE00\uFFFD\uFFFD')]);
      expect(await storedIds(page, 'categories')).toEqual([JSON.stringify('default-category'), JSON.stringify('work-\uFFFD')]);
      expect(fieldsOf(await storage.getCategories())).toEqual([{ name: DEFAULT_CATEGORY }, { name: 'Work', color: TEAL }]);

      await page.getByTestId('tab-library').click();
      await expect(page.getByTestId('prompt-card').filter({ hasText: 'Weekly report' })).toHaveCount(1);
      await expect(page.getByTestId('prompt-card')).toHaveCount(1);
      await shoot(page, `lone-surrogate-restored-twice-${theme}`);
    });

    test(`a Category whose id holds a lone surrogate, renamed after a restore: the next restore finds it by its id (${theme})`, async ({ page, storage, extensionId }) => {
      const backup = {
        version: '1.0',
        prompts: [createPromptSeed({ id: 'weekly', title: 'Weekly report', category: 'Work' })],
        categories: [createCategorySeed({ id: 'work-\uDC00', name: 'Work', color: TEAL })]
      };
      await seedLibrary(storage, { settings: { theme } });
      await openSettings(page, extensionId, theme);
      await restore(page, backup);

      // The user renames Work to Job: the Category keeps its id, as Chrome stored it, and its Prompt moves with it
      const [stored] = (await storage.getCategories()).filter((category) => category.name === 'Work');
      await storage.seed({
        categories: [uncategorized, { ...stored, name: 'Job' }],
        prompts: (await storage.getPrompts()).map((prompt) => ({ ...prompt, category: 'Job' }))
      });
      await page.reload();
      await page.getByTestId('tab-settings').click();

      await restore(page, backup);

      // Found by its id, as any Category is: renamed Work again, its Prompt with it, and no other Category made
      expect(await storedIds(page, 'categories')).toEqual([JSON.stringify('default-category'), JSON.stringify('work-\uFFFD')]);
      expect(fieldsOf(await storage.getCategories())).toEqual([{ name: DEFAULT_CATEGORY }, { name: 'Work', color: TEAL }]);
      expect((await storage.getPrompts()).map((prompt) => prompt.category)).toEqual(['Work']);

      await openCategories(page, 'Work');
      await expect(page.getByTestId('category-row')).toHaveCount(2);
      await shoot(page, `lone-surrogate-renamed-then-restored-${theme}`);
    });

    test(`a Category whose name holds a lone surrogate, with its Prompt, restored into an empty Library and again: one Category, with its color, holding the Prompt (${theme})`, async ({ page, storage, extensionId }) => {
      const backup = {
        version: '1.0',
        prompts: [createPromptSeed({ id: 'weekly', title: 'Weekly report', category: 'Work\uD800' })],
        categories: [createCategorySeed({ id: 'w', name: 'Work\uD800', color: PINK })]
      };
      const expectOneCategory = async (): Promise<void> => {
        expect(await storedIds(page, 'categories')).toEqual([JSON.stringify('default-category'), JSON.stringify('w')]);
        expect(await storedField(page, 'categories', 'name')).toEqual([JSON.stringify(DEFAULT_CATEGORY), JSON.stringify('Work\uFFFD')]);
        expect((await storage.getCategories()).map((category) => category.color)).toEqual([undefined, PINK]);
        expect(await storedField(page, 'prompts', 'category')).toEqual([JSON.stringify('Work\uFFFD')]);
      };
      await seedLibrary(storage, { settings: { theme } });
      await openSettings(page, extensionId, theme);

      await restore(page, backup);
      await expectOneCategory();

      await restore(page, backup);
      await expectOneCategory();

      await openCategories(page, 'Work\uFFFD');
      await expect(page.getByTestId('category-row')).toHaveCount(2);
      await shoot(page, `lone-surrogate-name-restored-twice-${theme}`);
    });
  }
});
