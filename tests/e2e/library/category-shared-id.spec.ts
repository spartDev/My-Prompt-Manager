/**
 * E2E: two Categories stored with one id, which only a hand edit leaves (My-Prompt-Manager-szi4), on the
 * built extension. Before the fix, the Categories Section stopped on "Too many re-renders": CategoryManager's
 * check for a Category that appears compared the number of the Categories' ids (3) with the size of the set
 * of the ids it knew (2), never equal, and set that set at every render. Deleting the first took both off
 * the screen, as useCategories takes off every Category with the deleted id, while the other stayed stored,
 * and its Undo was refused, the other holding its id. The read of the Categories now gives the second an id
 * of its own:
 *
 * - the first read keeps Work's id and gives Other a new one, in storage;
 * - Categories lists both rows;
 * - Work deleted from the keyboard: Other's row stays, as in storage, and takes the keyboard;
 * - Enter on Undo: Work's row is back above Other's, as in storage, with the keyboard, :focus-visible, and
 *   its Prompt back in it; no failure Notification; the probe of tests/e2e/utils/keyboardProbe.ts never
 *   finds the keyboard on the document from the press of Undo.
 *
 * Popup 400 x 500, its fixed size (popup.css), and side panel 320 x 600, light and dark. Screenshots in SHARED_CATEGORY_ID_SCREENSHOTS
 * (test-results/shared-category-id when unset): <step>-<surface>-<theme>.png, the steps being categories
 * (both rows), deleted (Other's row with the keyboard, the Notification with Undo) and undone (Work's row
 * back with the keyboard).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { type Category, DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/animations';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.SHARED_CATEGORY_ID_SCREENSHOTS ?? 'test-results/shared-category-id';

const SURFACES = [
  { surface: 'popup', page: 'popup.html', width: 400, height: 500 },
  { surface: 'sidepanel', page: 'sidepanel.html', width: 320, height: 600 }
] as const;

const WORK_ID = 'cat-work';
const CATEGORIES = [
  createCategorySeed({ id: WORK_ID, name: 'Work', color: '#3B82F6' }),
  // Work's entry copied by hand and renamed: it kept Work's id
  createCategorySeed({ id: WORK_ID, name: 'Other', color: '#10B981' })
];
const PROMPTS = [
  createPromptSeed({ id: 'draft-email', title: 'Draft email', category: 'Work' }),
  createPromptSeed({ id: 'summarize', title: 'Summarize', category: 'Other' })
];

const row = (page: Page, name: string): Locator => page.getByRole('button', { name: `Edit category ${name}`, exact: true });

/** The names of the Categories the screen lists, in their order */
const onScreen = (page: Page): Promise<string[]> =>
  page.getByTestId('category-row').evaluateAll((rows) => rows.map((element) => element.getAttribute('data-category-name') ?? ''));

const named = (categories: readonly Category[], name: string): Category | undefined => categories.find((category) => category.name === name);

const isFocusVisible = (locator: Locator): Promise<boolean> => locator.evaluate((element) => element.matches(':focus-visible'));

const shoot = async (page: Page, height: number, name: string): Promise<void> => {
  await animationsDone(page);
  await page.mouse.move(2, height - 2);
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, name) });
};

test.describe('Two Categories stored with one id (My-Prompt-Manager-szi4)', () => {
  for (const { surface, page: entry, width, height } of SURFACES) {
    for (const theme of ['light', 'dark'] as const) {
      test(`${surface} at ${String(width)} x ${String(height)} (${theme}): both listed; Work deleted, Other stays, as stored, with the keyboard; Enter on Undo puts Work back, with the keyboard`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.setViewportSize({ width, height });
        await page.goto(`chrome-extension://${extensionId}/src/${entry}`);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
        await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);

        // The first read gave Other an id of its own; Work keeps its id
        await expect.poll(async () => named(await storage.getCategories(), 'Other')?.id).not.toBe(WORK_ID);
        const read = await storage.getCategories();
        expect(named(read, 'Work')?.id).toBe(WORK_ID);
        expect(new Set(read.map((category) => category.id)).size).toBe(read.length);

        await page.getByTestId('tab-categories').press('Enter');
        await expect(row(page, 'Other')).toBeVisible();
        expect(await onScreen(page)).toEqual([DEFAULT_CATEGORY, 'Work', 'Other']);
        await shoot(page, height, `categories-${surface}-${theme}.png`);

        // Work deleted from the keyboard
        await row(page, 'Work').press('Enter');
        const del = page.getByRole('dialog', { name: 'Edit category', exact: true }).getByRole('button', { name: /delete/i });
        await expect(del).toBeVisible();
        await del.press('Enter');
        const notification = page.getByTestId('toast');
        await expect(notification).toContainText('Category deleted');
        await expect(row(page, 'Other')).toBeFocused();
        await expect(row(page, 'Work')).toHaveCount(0);
        expect(await onScreen(page)).toEqual([DEFAULT_CATEGORY, 'Other']);
        expect((await storage.getCategories()).map((category) => category.name)).toEqual([DEFAULT_CATEGORY, 'Other']);
        await shoot(page, height, `deleted-${surface}-${theme}.png`);

        // Tab to Undo, then Enter
        const undo = notification.getByRole('button', { name: 'Undo', exact: true });
        for (let presses = 0; presses < 25 && !(await undo.evaluate((element) => element === document.activeElement)); presses++) {
          await page.keyboard.press('Tab');
        }
        await expect(undo).toBeFocused();
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');

        const work = row(page, 'Work');
        await expect(work).toBeFocused();
        expect(await isFocusVisible(work)).toBe(true);
        await expect.poll(() => onScreen(page)).toEqual([DEFAULT_CATEGORY, 'Work', 'Other']);
        await expect.poll(async () => (await storage.getCategories()).map((category) => category.name)).toEqual([DEFAULT_CATEGORY, 'Work', 'Other']);
        expect(named(await storage.getCategories(), 'Work')?.id).toBe(WORK_ID);
        expect((await storage.getPrompts()).find((prompt) => prompt.id === 'draft-email')?.category).toBe('Work');
        await expect(page.getByText("Couldn't restore Category")).toHaveCount(0);
        await expectNeverOnTheDocument(page, `Work's row, after Undo (${surface}, ${theme})`);
        await shoot(page, height, `undone-${surface}-${theme}.png`);
      });
    }
  }
});
