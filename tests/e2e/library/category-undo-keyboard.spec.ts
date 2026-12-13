/**
 * E2E: where the keyboard goes when Undo, in the Notification of a deleted Category, is pressed from the
 * keyboard (My-Prompt-Manager-zqfe), on the built extension. Undo leaves with its Notification at once,
 * while the Category comes back; the keyboard it had lands in the commit that removes it:
 *
 * - In Categories: on the list of Categories, "Your Categories", :focus-visible, its ring drawn outside
 *   the card, while the Category comes back (the restore's write held from an init script of the
 *   popup); the write let go, on the Category's row, :focus-visible.
 * - In the Library: on its active Library filter's pill, All, :focus-visible; the Category's pill back.
 * - Over a Category sheet, Undo clicked (the Notification shows above the sheet, which keeps Tab
 *   inside): back in the sheet, on its control that had the keyboard (Writing's sheet), or on the name
 *   with typing going on there (the New category sheet).
 * - Enter held on Undo: its repeats press nothing, neither the Category's row (its sheet) nor the
 *   editor's Content (a line break).
 *
 * In each, an in-page probe (tests/e2e/utils/keyboardProbe.ts) reads document.activeElement at every
 * frame and every change of the document from the press of Undo, and never finds it on the document.
 * It sees a landing put back in a passive effect only when its commit comes from a write that settles
 * (the row, here); the unit tests of src/components/__tests__/App.undo.test.tsx read every commit.
 * An Undo whose read fails, and Try again, are in tests/e2e/library/load-error-focus.spec.ts.
 *
 * Light and dark, popup 400 x 500. Screenshots in UNDO_KEYBOARD_SCREENSHOTS
 * (test-results/undo-keyboard when unset): undo-list-waiting-<theme>.png (the list with the keyboard
 * while the Category comes back), undo-row-back-<theme>.png (its row with the keyboard),
 * undo-library-<theme>.png (All with the keyboard, Work's pill back), undo-over-edit-sheet-<theme>.png
 * (Writing's sheet, its first color with the keyboard, Work back behind) and
 * undo-over-new-sheet-<theme>.png (the New category sheet, "Idea" in its name).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/animations';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.UNDO_KEYBOARD_SCREENSHOTS ?? 'test-results/undo-keyboard';

const WIDTH = 400;
const HEIGHT = 500;

const CATEGORIES = [
  createCategorySeed({ id: 'cat-work', name: 'Work', color: '#3B82F6' }),
  createCategorySeed({ id: 'cat-writing', name: 'Writing', color: '#10B981' })
];
const PROMPTS = [
  createPromptSeed({ id: 'draft-email', title: 'Draft email', category: 'Work' }),
  createPromptSeed({ id: 'summarize', title: 'Summarize', category: 'Writing' })
];

/** What the patch of the page holds: armed or not, the write of the Categories it waits on, and the way to let it go */
interface HeldWrite {
  armed: boolean;
  held: boolean;
  release?: () => void;
}

/** In the page, before its own scripts: once armed, the next write of the Categories waits until the test lets it go */
const holdTheNextCategoriesWrite = (): void => {
  const state: HeldWrite = { armed: false, held: false };
  (window as Window & { __heldWrite?: HeldWrite }).__heldWrite = state;
  const local = chrome.storage.local;
  const set = local.set.bind(local) as (items: Record<string, unknown>) => Promise<void>;
  (local as unknown as { set: (items: Record<string, unknown>) => Promise<void> }).set = (items) => {
    if (!state.armed || state.held || !Object.keys(items).includes('categories')) {
      return set(items);
    }
    state.held = true;
    return new Promise((resolve, reject) => {
      state.release = () => { set(items).then(resolve, reject); };
    });
  };
};

const armTheHold = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const state = (window as Window & { __heldWrite?: HeldWrite }).__heldWrite;
    if (state) { state.armed = true; }
  });

const writeHeld = (page: Page): Promise<boolean> =>
  page.evaluate(() => (window as Window & { __heldWrite?: HeldWrite }).__heldWrite?.held === true);

const releaseTheHeldWrite = (page: Page): Promise<void> =>
  page.evaluate(() => { (window as Window & { __heldWrite?: HeldWrite }).__heldWrite?.release?.(); });

/** Opens the popup at 400 x 500, its writes patched from the first script, and waits for the Library in the theme */
const openPopup = async (page: Page, extensionId: string, theme: 'light' | 'dark'): Promise<void> => {
  await page.addInitScript(holdTheNextCategoriesWrite);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
  if (theme === 'dark') {
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  } else {
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  }
  await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
};

/** Work deleted from its Category sheet with the keyboard: Enter on the Categories tab, on Work's row, then on Delete */
const deleteWorkFromTheKeyboard = async (page: Page): Promise<void> => {
  await page.getByTestId('tab-categories').press('Enter');
  await page.getByRole('button', { name: 'Edit category Work', exact: true }).press('Enter');
  const del = page.getByRole('dialog', { name: 'Edit category', exact: true }).getByRole('button', { name: /delete/i });
  await expect(del).toBeVisible();
  await del.press('Enter');
  await expect(page.getByTestId('toast')).toContainText('Category deleted');
  // The deletion's own landing: the row that took Work's place
  await expect(page.getByRole('button', { name: 'Edit category Writing', exact: true })).toBeFocused();
};

const undoButton = (page: Page): Locator => page.getByTestId('toast').getByRole('button', { name: 'Undo', exact: true });

/** A keyboard user's way to the Notification's Undo: Tab, from where the keyboard is, until Undo has it */
const tabToUndo = async (page: Page): Promise<Locator> => {
  const undo = undoButton(page);
  await expect(undo).toBeVisible();
  for (let presses = 0; presses < 25 && !(await undo.evaluate((element) => element === document.activeElement)); presses++) {
    await page.keyboard.press('Tab');
  }
  await expect(undo).toBeFocused();
  return undo;
};

const isFocusVisible = (locator: Locator): Promise<boolean> => locator.evaluate((element) => element.matches(':focus-visible'));

const shoot = async (page: Page, name: string): Promise<void> => {
  await animationsDone(page);
  await page.mouse.move(2, HEIGHT - 2);
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, name) });
};

test.describe('Undo of a deleted Category: the keyboard (My-Prompt-Manager-zqfe)', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`in Categories (${theme}): Enter on Undo, the list of Categories takes the keyboard while the Category comes back, its ring drawn; the write let go, the Category's row has it; never on the document`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme);
      await deleteWorkFromTheKeyboard(page);
      await tabToUndo(page);
      await armTheHold(page);
      await watchTheKeyboard(page);

      await page.keyboard.press('Enter');

      // The restore's write held: Undo gone, the list with the keyboard. Shot before the assertions, so
      // a build that leaves the keyboard on the document still shows it
      await expect.poll(() => writeHeld(page)).toBe(true);
      await expect(page.getByTestId('toast')).toHaveCount(0);
      await shoot(page, `undo-list-waiting-${theme}.png`);
      const list = page.getByRole('region', { name: 'Your Categories' });
      await expect(list).toBeFocused();
      expect(await isFocusVisible(list)).toBe(true);
      const ring = await list.evaluate((element) => {
        const style = getComputedStyle(element);
        return { style: style.outlineStyle, width: style.outlineWidth, offset: style.outlineOffset };
      });
      test.info().annotations.push({ type: 'list ring', description: JSON.stringify({ theme, ring }) });
      expect(ring).toEqual({ style: 'solid', width: '2px', offset: '2px' });
      await expect(page.getByRole('button', { name: 'Edit category Work', exact: true })).toHaveCount(0);

      await releaseTheHeldWrite(page);

      const row = page.getByRole('button', { name: 'Edit category Work', exact: true });
      await expect(row).toBeFocused();
      expect(await isFocusVisible(row)).toBe(true);
      await expect.poll(async () => (await storage.getCategories()).map((category) => category.name)).toContain('Work');
      await expectNeverOnTheDocument(page, `Work's row, after the list of Categories (${theme})`);
      await shoot(page, `undo-row-back-${theme}.png`);
    });

    test(`in the Library (${theme}): Enter on Undo, its active Library filter's pill, All, takes the keyboard, :focus-visible, and keeps it as Work's pill comes back; never on the document`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme);
      await deleteWorkFromTheKeyboard(page);
      // To the Library from the keyboard: the tab bar, then its Library tab, the arrow keys selecting
      const categoriesTab = page.getByTestId('tab-categories');
      await categoriesTab.focus();
      await page.keyboard.press('ArrowLeft');
      const libraryTab = page.getByTestId('tab-library');
      await expect(libraryTab).toBeFocused();
      await expect(libraryTab).toHaveAttribute('aria-selected', 'true');
      const pills = page.getByRole('radiogroup', { name: 'Library filter' });
      await expect(pills.getByRole('radio', { name: 'Writing' })).toBeVisible();
      await expect(pills.getByRole('radio', { name: 'Work' })).toHaveCount(0);
      await tabToUndo(page);
      await watchTheKeyboard(page);

      await page.keyboard.press('Enter');

      await expect(page.getByTestId('toast')).toHaveCount(0);
      await expect(pills.getByRole('radio', { name: 'Work' })).toBeVisible();
      await shoot(page, `undo-library-${theme}.png`);
      const all = pills.getByRole('radio', { name: 'All' });
      await expect(all).toBeFocused();
      await expect(all).toBeChecked();
      expect(await isFocusVisible(all)).toBe(true);
      await expect.poll(async () => (await storage.getCategories()).map((category) => category.name)).toContain('Work');
      await expectNeverOnTheDocument(page, `All, Work's pill back (${theme})`);
    });

    // Above a Category sheet: the Notification (z-50) shows over the sheet (z-40), and the sheet keeps
    // Tab inside it, so Undo is reached with the pointer there
    test(`over Writing's Category sheet (${theme}): Undo clicked, the keyboard goes back into the sheet, on the control that had it, as Work comes back behind; Escape gives it to Writing's row; never on the document`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme);
      await deleteWorkFromTheKeyboard(page);
      // Enter on Writing's row, which has the keyboard: its sheet opens on the name; Tab, to the first color
      await page.keyboard.press('Enter');
      const sheet = page.getByRole('dialog', { name: 'Edit category', exact: true });
      await expect(sheet.getByRole('textbox', { name: 'Category name' })).toBeFocused();
      await page.keyboard.press('Tab');
      const heldLabel = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '');
      const held = sheet.getByRole('button', { name: heldLabel, exact: true });
      await expect(held).toBeFocused();
      await watchTheKeyboard(page);

      await undoButton(page).click();

      await expect(page.getByTestId('toast')).toHaveCount(0);
      await expect.poll(async () => (await storage.getCategories()).map((category) => category.name)).toContain('Work');
      await expect(page.getByRole('button', { name: 'Edit category Work', exact: true })).toHaveCount(1);
      await shoot(page, `undo-over-edit-sheet-${theme}.png`);
      await expect(held).toBeFocused();
      await expectNeverOnTheDocument(page, `the sheet's control that had the keyboard (${theme})`);

      await page.keyboard.press('Escape');

      await expect(sheet).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Edit category Writing', exact: true })).toBeFocused();
    });

    test(`over the New category sheet, "Ide" typed (${theme}): Undo clicked, the keyboard goes back to the name, and typing goes on there; never on the document`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme);
      await deleteWorkFromTheKeyboard(page);
      await page.getByRole('button', { name: 'Add category' }).press('Enter');
      const sheet = page.getByRole('dialog', { name: 'New category', exact: true });
      const name = sheet.getByRole('textbox', { name: 'Category name' });
      await expect(name).toBeFocused();
      await page.keyboard.type('Ide');
      await watchTheKeyboard(page);

      await undoButton(page).click();

      await expect(page.getByTestId('toast')).toHaveCount(0);
      await expect.poll(async () => (await storage.getCategories()).map((category) => category.name)).toContain('Work');
      await expect(name).toBeFocused();
      await page.keyboard.type('a');
      await expect(name).toHaveValue('Idea');
      await shoot(page, `undo-over-new-sheet-${theme}.png`);
      await expectNeverOnTheDocument(page, `the name of the New category sheet (${theme})`);
    });

    // A held Enter: its auto-repeat must not press the place Undo hands the keyboard to
    test(`in Categories, Enter held on Undo (${theme}): Work's row takes the keyboard, and the repeats do not open its sheet; a fresh Enter does`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme);
      await deleteWorkFromTheKeyboard(page);
      await tabToUndo(page);
      const row = page.getByRole('button', { name: 'Edit category Work', exact: true });

      await page.keyboard.down('Enter');
      await expect(row).toBeFocused();
      // Any sheet that shows from here, even one a second repeat closes again (Enter in its name saves)
      await page.evaluate(() => {
        const seen = window as Window & { __dialogSeen?: boolean };
        seen.__dialogSeen = false;
        new MutationObserver(() => {
          if (document.querySelector('[role="dialog"]')) { seen.__dialogSeen = true; }
        }).observe(document.body, { childList: true, subtree: true });
      });
      // The key's auto-repeat, on the row now, then the key let go
      await page.keyboard.down('Enter');
      await page.keyboard.down('Enter');
      await page.keyboard.up('Enter');
      // Long enough for a sheet the repeats would have opened to show
      await page.waitForTimeout(500);

      expect(await page.evaluate(() => (window as Window & { __dialogSeen?: boolean }).__dialogSeen)).toBe(false);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(row).toBeFocused();

      await page.keyboard.press('Enter');

      await expect(page.getByRole('dialog', { name: 'Edit category', exact: true })).toBeVisible();
    });

    test(`in the editor on a new Prompt, Enter held on Undo (${theme}): the Content takes the keyboard back, and the repeats add no line break to it`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme);
      await deleteWorkFromTheKeyboard(page);
      const categoriesTab = page.getByTestId('tab-categories');
      await categoriesTab.focus();
      await page.keyboard.press('ArrowLeft');
      await expect(page.getByTestId('tab-library')).toBeFocused();
      await page.getByRole('button', { name: 'Add new prompt' }).press('Enter');
      const title = page.getByLabel('Title', { exact: true });
      await expect(title).toBeFocused();
      await page.keyboard.type('My draft');
      const content = page.getByRole('textbox', { name: 'Content', exact: true });
      await content.focus();
      await page.keyboard.type('Line one');
      await tabToUndo(page);

      await page.keyboard.down('Enter');
      await expect(page.getByTestId('toast')).toHaveCount(0);
      await expect(content).toBeFocused();
      await page.keyboard.down('Enter');
      await page.keyboard.down('Enter');
      await page.keyboard.up('Enter');
      await page.waitForTimeout(500);

      await expect(page.getByTestId('editor-sheet')).toHaveCount(1);
      await expect(content).toBeFocused();
      await expect(content).toHaveValue('Line one');
    });
  }
});
