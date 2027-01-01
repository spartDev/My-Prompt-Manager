/**
 * E2E: two Categories stored under the very same name (My-Prompt-Manager-3dh7), on the built extension.
 * Before My-Prompt-Manager-86zn, restoring twice a Backup whose Category name holds a lone surrogate made a
 * second Category under the same stored name, as Chrome writes U+FFFD in its place; a hand edit can leave
 * the same. A Prompt names its Category by its name, so it sat in both, and the Categories Section listed
 * two rows of one name: deleting one moved every Prompt of that name to Uncategorized and left the other,
 * empty. The read merges them into the first:
 *
 * - the first read keeps the first, with its id and its color, and drops the second, in storage; the Prompts
 *   are not written;
 * - Categories lists one row of that name; the Library filter one pill, its Prompts in it;
 * - a pair that differs only by case, Notes and notes, stays apart.
 *
 * Popup 400 x 500, its fixed size (popup.css), and side panel 320 x 600, in light. Screenshots in
 * CATEGORY_SHARED_NAME_SCREENSHOTS (test-results/category-shared-name when unset):
 * categories-<surface>-<theme>.png, the Categories Section with one row of the name.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/animations';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOTS_DIR = process.env.CATEGORY_SHARED_NAME_SCREENSHOTS ?? 'test-results/category-shared-name';

const SURFACES = [
  { surface: 'popup', page: 'popup.html', width: 400, height: 500 },
  { surface: 'sidepanel', page: 'sidepanel.html', width: 320, height: 600 }
] as const;

// As Chrome stored a restore of 'Work' and a lone high half: U+FFFD in its place
const NAME = 'Work\uFFFD';
const FIRST = createCategorySeed({ id: 'cat-work', name: NAME, color: '#3B82F6' });
const SECOND = createCategorySeed({ id: 'cat-work-again', name: NAME, color: '#10B981' });
const NOTES = createCategorySeed({ id: 'cat-notes', name: 'Notes', color: '#F59E0B' });
const LOWER_NOTES = createCategorySeed({ id: 'cat-notes-lower', name: 'notes', color: '#DB2777' });
const CATEGORIES = [FIRST, NOTES, SECOND, LOWER_NOTES];
const PROMPTS = [
  createPromptSeed({ id: 'weekly', title: 'Weekly report', category: NAME }),
  createPromptSeed({ id: 'standup', title: 'Standup notes', category: NAME })
];

/** The names of the Categories the screen lists, in their order */
const onScreen = (page: Page): Promise<string[]> =>
  page.getByTestId('category-row').evaluateAll((rows) => rows.map((element) => element.getAttribute('data-category-name') ?? ''));

const shoot = async (page: Page, height: number, name: string): Promise<void> => {
  await animationsDone(page);
  await page.mouse.move(2, height - 2);
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, name) });
};

test.describe('Two Categories stored under one name (My-Prompt-Manager-3dh7)', () => {
  for (const { surface, page: entry, width, height } of SURFACES) {
    for (const theme of ONE_THEME) {
      test(`${surface} at ${String(width)} x ${String(height)} (${theme}): merged into the first, one row and one pill; a pair of case stays`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
        const seeded = await storage.getCategories();
        await page.setViewportSize({ width, height });
        await page.goto(`chrome-extension://${extensionId}/src/${entry}`);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
        await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);

        // The first read merged the second into the first, which keeps its id, its color and its place
        await expect.poll(async () => (await storage.getCategories()).length).toBe(seeded.length - 1);
        expect(await storage.getCategories()).toEqual(seeded.filter((category) => category.id !== SECOND.id));
        expect(await storage.getPrompts()).toEqual(PROMPTS);

        // One pill of the name in the Library filter, its Prompts in it
        const pill = page.getByRole('radiogroup', { name: 'Library filter' }).getByRole('radio', { name: NAME, exact: true });
        await expect(pill).toHaveCount(1);
        await pill.click();
        await expect(pill).toHaveAttribute('aria-checked', 'true');
        await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);

        await page.getByTestId('tab-categories').press('Enter');
        await expect(page.getByTestId('category-row')).toHaveCount(4);
        expect(await onScreen(page)).toEqual([DEFAULT_CATEGORY, NAME, 'Notes', 'notes']);
        await shoot(page, height, `categories-${surface}-${theme}.png`);
      });
    }
  }
});
