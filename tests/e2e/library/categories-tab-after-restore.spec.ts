/**
 * E2E: where the keyboard is as Categories show, on the built extension (My-Prompt-Manager-4qxy).
 *
 * - A Backup restored into an empty Library from Settings' Import, then the Categories tab pressed, with a
 *   click or with Enter, the Notification "Backup imported" closed by Escape first or not: App reads the
 *   Categories again as it leaves Settings and shows Categories at once, so their first commit draws the
 *   empty Categories it still holds, then the read lands with the Categories restored. "Add category" took
 *   the keyboard from the tab there, as if the first Category of the user had taken "Create a category" or a
 *   starter away with it (seen in 86zn's shared-id-into-an-empty-library-*.png). The tab keeps it now.
 * - The case "Add category" takes it for (DESIGN_GUIDELINES, When the control with the keyboard leaves): the
 *   first Category of the user created from the empty Categories with the keyboard, a starter reached with
 *   Tab and pressed with Enter, or "Create a category" pressed with Enter and its sheet's name submitted with
 *   Enter. The starter, or the sheet, whose way back finds "Create a category" gone, leaves the keyboard to
 *   "Add category", `:focus-visible`, in the commit that shows the Category or closes the sheet: the probe
 *   (keyboardProbe.ts), started before Enter, never finds it on the document (My-Prompt-Manager-brkf).
 *
 * Each landing is read once the screen's animations have ended and two frames have passed, after the passive
 * effects of the commit that drew the Categories. In light, popup 400 x 500 and side panel 320 x 600.
 * Screenshots in CATEGORIES_AFTER_RESTORE_SCREENSHOTS (test-results/categories-after-restore when unset):
 * `after-restore-<press>-<surface>-<theme>.png` (the Categories tab with the keyboard, the restored
 * Categories listed), `first-from-starter-<surface>-<theme>.png` and
 * `first-from-create-a-category-<surface>-<theme>.png` ("Add category" with the keyboard).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { type Category, DEFAULT_CATEGORY } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/animations';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOTS_DIR = process.env.CATEGORIES_AFTER_RESTORE_SCREENSHOTS ?? 'test-results/categories-after-restore';

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;
type Surface = (typeof SURFACES)[number];
type Theme = 'light' | 'dark';

const BACKUP = {
  version: '1.0',
  prompts: [createPromptSeed({ id: 'in-work', title: 'Draft email', category: 'Work' })],
  categories: [
    { id: 'default-category', name: DEFAULT_CATEGORY },
    { id: 'work', name: 'Work', color: '#DB2777' },
    { id: 'other', name: 'Other', color: '#10B981' }
  ] satisfies Category[]
};

const open = async (page: Page, extensionId: string, surface: Surface, theme: Theme): Promise<void> => {
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
  await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
};

/** Restores BACKUP from Settings' Import, as a file, and waits for "Backup imported"; with `closeFirst`, Escape then closes it */
const restoreFromSettings = async (page: Page, { closeFirst }: { closeFirst: boolean }): Promise<void> => {
  await page.getByTestId('tab-settings').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await (await chooser).setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(BACKUP)) });
  const notification = page.getByRole('status').filter({ hasText: 'Backup imported' });
  await expect(notification).toBeVisible();
  if (closeFirst) {
    await page.keyboard.press('Escape');
    await expect(notification).toHaveCount(0);
  }
};

/** Once the screen's animations have ended and two frames have passed: the passive effects of its last commit have run */
const settled = async (page: Page): Promise<void> => {
  await animationsDone(page);
  await page.evaluate(() => new Promise<void>((done) => { requestAnimationFrame(() => { requestAnimationFrame(() => { done(); }); }); }));
};

/** The element with the keyboard, named for a failure message */
const withTheKeyboard = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const active = document.activeElement;
    if (active === null || active === document.body) {
      return 'the document';
    }
    return active.getAttribute('data-testid') ?? active.getAttribute('aria-label') ?? active.textContent?.trim() ?? active.tagName;
  });

const shoot = async (page: Page, name: string): Promise<void> => {
  await page.mouse.move(1, 1);
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `${name}.png`) });
};

const expectFocusVisible = async (locator: Locator, label: string): Promise<void> => {
  await expect(locator, `${label} has the keyboard`).toBeFocused();
  expect(await locator.evaluate((element) => element.matches(':focus-visible')), `${label}: focused as by the keyboard`).toBe(true);
};

test.describe('The keyboard as Categories show', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ONE_THEME) {
    for (const surface of SURFACES) {
      for (const { press, closeFirst } of [{ press: 'click', closeFirst: true }, { press: 'enter', closeFirst: false }] as const) {
        test(`a Backup restored into an empty Library, then the Categories tab pressed (${press}, the Notification ${closeFirst ? 'closed by Escape' : 'still shown'}): the tab keeps the keyboard as the restored Categories show (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
          await seedLibrary(storage, { settings: { theme } });
          await open(page, extensionId, surface, theme);
          await restoreFromSettings(page, { closeFirst });
          const tab = page.getByTestId('tab-categories');

          await watchTheKeyboard(page);
          if (press === 'click') {
            await tab.click();
          } else {
            await tab.focus();
            await page.keyboard.press('Enter');
          }

          await expect(page.getByTestId('category-row')).toHaveCount(3);
          await expect(page.getByTestId('category-row').last()).toHaveAttribute('data-category-name', 'Other');
          await settled(page);
          expect(await withTheKeyboard(page), 'where the keyboard is once the restored Categories show').toBe('tab-categories');
          await expect(tab).toBeFocused();
          await expect(page.getByRole('button', { name: 'Add category', exact: true })).not.toBeFocused();
          if (press === 'enter') {
            expect(await tab.evaluate((element) => element.matches(':focus-visible')), 'the tab, pressed with Enter: focused as by the keyboard').toBe(true);
          }
          await expectNeverOnTheDocument(page, 'the Categories tab');
          await shoot(page, `after-restore-${press}-${surface.name}-${theme}`);
        });
      }

      test(`the first Category of the user created from the empty Categories with the keyboard, from a starter, then from "Create a category": "Add category" has the keyboard (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { settings: { theme } });
        await open(page, extensionId, surface, theme);
        await page.getByTestId('tab-categories').click();
        const empty = page.getByTestId('categories-empty');
        await expect(empty).toBeVisible();
        const add = page.getByRole('button', { name: 'Add category', exact: true });

        // The Work starter, a Tab from "Create a category", pressed with Enter
        await empty.getByRole('button', { name: 'Create a category' }).focus();
        await page.keyboard.press('Tab');
        await expect(empty.getByRole('button', { name: 'Create category Work' })).toBeFocused();
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');
        await expect(page.getByTestId('category-row')).toHaveCount(2);
        await settled(page);
        expect(await withTheKeyboard(page), 'where the keyboard is once Work shows').toBe('Add category');
        await expectFocusVisible(add, '"Add category", after the starter');
        await expectNeverOnTheDocument(page, '"Add category", from a starter');
        await shoot(page, `first-from-starter-${surface.name}-${theme}`);

        // Again, from "Create a category": its sheet's name submitted with Enter
        await storage.seed({ categories: [{ id: 'default-category', name: DEFAULT_CATEGORY }], prompts: [] });
        await page.reload();
        await page.getByTestId('tab-categories').click();
        await expect(empty).toBeVisible();
        await empty.getByRole('button', { name: 'Create a category' }).focus();
        await page.keyboard.press('Enter');
        const sheet = page.getByRole('dialog', { name: 'New category', exact: true });
        await expect(sheet.getByRole('textbox', { name: 'Category name' })).toBeFocused();
        await page.keyboard.type('Research');
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        await expect(page.getByTestId('category-row')).toHaveCount(2);
        await settled(page);
        expect(await withTheKeyboard(page), 'where the keyboard is once the sheet has left').toBe('Add category');
        await expectFocusVisible(add, '"Add category", after the sheet');
        await expectNeverOnTheDocument(page, '"Add category", from the sheet');
        await shoot(page, `first-from-create-a-category-${surface.name}-${theme}`);
      });
    }
  }
});
