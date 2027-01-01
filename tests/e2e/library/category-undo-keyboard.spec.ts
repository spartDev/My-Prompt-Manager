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
 *   editor's title (a save: Enter in a field submits the form). Over the editor the Notification is in
 *   the room under its bar (My-Prompt-Manager-apyz), so Undo comes right before the title in the reading
 *   order, reached by Shift+Tab from it, and right after Save.
 * - An Undo that merges the deleted Category into the Category holding its name (My-Prompt-Manager-yqhd:
 *   Drafts and a zero-width space deleted beside drafts): the list waits with the keyboard while the
 *   Prompts go back, then drafts' row, the Category they went into, has it, :focus-visible; the landing
 *   ends there, so the next Undo, of Writing, has its keyboard wait on the list again, then on
 *   Writing's row. In the popup and in the side panel at 320 x 600.
 * - An Undo that merges into the Default Category (Uncategorized and a zero-width space deleted), whose
 *   row takes no keyboard (My-Prompt-Manager-yqhd): beside Work, the list keeps the keyboard and the
 *   landing ends, the next Undo, of Work, waiting on "Create a category" then on Work's row; over Error
 *   Loading Data (the read after the deletion refused from an init script), Try again, then the list as
 *   the Categories come back; from the empty Categories, "Create a category" keeps it, and a starter
 *   pressed then gives it to "Add category", as with no Undo (the control); over Error Loading Data from
 *   the empty Categories, "Create a category" takes it from Try again, then a starter gives it to "Add
 *   category". Popup and side panel 320.
 * - Escape on Undo (My-Prompt-Manager-3k82), which brings nothing back: in Categories, the list of
 *   Categories takes the keyboard, :focus-visible, and Work stays deleted; in the editor on a new Prompt,
 *   a change typed, an Escape held on Undo gives the title the keyboard back, and its repeats neither ask
 *   "Discard changes?" nor close the editor, while a fresh Escape asks.
 * - Undo pressed while the editor saves (My-Prompt-Manager-b9y9), the write of the Prompts held from an
 *   init script, Undo reached by Tab from Save: Save, "Saving…", the editor's control that had the
 *   keyboard before Undo, aria-disabled while the save runs, takes it back; the write let go, the editor
 *   closes and its way back gives the keyboard to Edit, which opened it: the Undo's write and read run
 *   behind the cards, which stay (My-Prompt-Manager-21d9); the write refused, the failure shows and Save
 *   keeps it.
 *
 * In each, an in-page probe (tests/e2e/utils/keyboardProbe.ts) reads document.activeElement at every
 * frame and every change of the document from the press of Undo, and never finds it on the document.
 * It sees a landing put back in a passive effect only when its commit comes from a write that settles
 * (the row, here); the unit tests of src/components/__tests__/App.undo.test.tsx read every commit.
 * An Undo whose read fails, and Try again, are in tests/e2e/library/load-error-focus.spec.ts.
 *
 * Light and dark, popup 400 x 500 (the merge in the side panel at 320 x 600 too). Screenshots in
 * UNDO_KEYBOARD_SCREENSHOTS (test-results/undo-keyboard when unset): undo-list-waiting-<theme>.png (the
 * list with the keyboard while the Category comes back), undo-row-back-<theme>.png (its row with the
 * keyboard), undo-library-<theme>.png (All with the keyboard, Work's pill back),
 * undo-over-edit-sheet-<theme>.png (Writing's sheet, its first color with the keyboard, Work back
 * behind), undo-over-new-sheet-<theme>.png (the New category sheet, "Idea" in its name),
 * undo-merge-row-<surface>-<width>-<theme>.png (drafts' row with the keyboard after the merge) and
 * undo-after-merge-list-waiting-<surface>-<width>-<theme>.png (the list with the keyboard of the next
 * Undo while Writing comes back), and for the Default Category, each <surface>-<width>-<theme>:
 * undo-into-default-list (the list keeping the keyboard beside Work), undo-into-default-after-error (the
 * list with it after Error Loading Data), undo-into-default-empty ("Create a category" keeping it),
 * undo-into-default-empty-then-starter ("Add category" with it after a starter) and
 * undo-into-default-empty-after-error ("Create a category" with it after Error Loading Data); for Escape on
 * Undo, undo-escape-list-<theme>.png (the list with the keyboard) and undo-escape-editor-<theme>.png (the
 * title with it, the editor open); for Undo while the editor saves, undo-while-saving-<theme>.png (Save,
 * "Saving…", with the keyboard) and undo-while-saving-failed-<theme>.png (the failure shown, Save with
 * the keyboard).
 *
 * The tests that read nothing drawn in the colors of a theme run in light alone (ONE_THEME,
 * tests/e2e/utils/themes.ts), whatever the surfaces above say.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/animations';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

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

/**
 * In the page, before its own scripts: once armed, the next write of the Categories waits until the test
 * lets it go. Let go, the hold is disarmed and can be armed again for a later write
 */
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
      state.release = () => {
        state.armed = false;
        state.held = false;
        state.release = undefined;
        set(items).then(resolve, reject);
      };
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

/** Where the extension shows: the popup, or the side panel at its narrowest */
interface Surface {
  name: 'popup' | 'sidepanel';
  width: number;
  height: number;
}

const POPUP: Surface = { name: 'popup', width: WIDTH, height: HEIGHT };
const SIDE_PANEL_320: Surface = { name: 'sidepanel', width: 320, height: 600 };

/** Opens the surface (the popup at 400 x 500), its writes patched from the first script, and waits for the Library in the theme */
const openSurface = async (
  page: Page,
  extensionId: string,
  theme: 'light' | 'dark',
  { surface = POPUP, prompts = PROMPTS.length }: { surface?: Surface; prompts?: number } = {}
): Promise<void> => {
  await page.addInitScript(holdTheNextCategoriesWrite);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.name}.html`);
  if (theme === 'dark') {
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  } else {
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  }
  await expect(page.getByTestId('prompt-card')).toHaveCount(prompts);
};

const openPopup = (page: Page, extensionId: string, theme: 'light' | 'dark'): Promise<void> =>
  openSurface(page, extensionId, theme);

/** The row of a Category of the user's, which opens its sheet */
const rowOf = (page: Page, name: string): Locator => page.getByRole('button', { name: `Edit category ${name}`, exact: true });

/** The main action of the empty Categories */
const createACategory = (page: Page): Locator => page.getByRole('button', { name: 'Create a category', exact: true });

/** Enter on a Category's row, then on Delete in its sheet */
const pressDelete = async (page: Page, name: string): Promise<void> => {
  await rowOf(page, name).press('Enter');
  const del = page.getByRole('dialog', { name: 'Edit category', exact: true }).getByRole('button', { name: /delete/i });
  await expect(del).toBeVisible();
  await del.press('Enter');
};

/**
 * A Category deleted from its sheet with the keyboard, in Categories: Enter on its row, then on Delete;
 * `landing`, the deletion's own (the row that took its place, or "Create a category"), takes the keyboard
 */
const deleteFromTheKeyboard = async (page: Page, name: string, landing: Locator): Promise<void> => {
  await pressDelete(page, name);
  await expect(page.getByTestId('toast')).toContainText('Category deleted');
  await expect(landing).toBeFocused();
};

/** Work deleted from its Category sheet with the keyboard: Enter on the Categories tab, on Work's row, then on Delete */
const deleteWorkFromTheKeyboard = async (page: Page): Promise<void> => {
  await page.getByTestId('tab-categories').press('Enter');
  await deleteFromTheKeyboard(page, 'Work', rowOf(page, 'Writing'));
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
  await page.mouse.move(2, (page.viewportSize()?.height ?? HEIGHT) - 2);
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
  }

  for (const theme of ONE_THEME) {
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

    test(`in the editor on a new Prompt, Enter held on Undo (${theme}): the title takes the keyboard back, and the repeats neither save the Prompt nor change it`, async ({ page, storage, extensionId }) => {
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
      // Undo, in the room under the editor's bar, comes right before the title
      await title.focus();
      await page.keyboard.press('Shift+Tab');
      await expect(undoButton(page)).toBeFocused();

      await page.keyboard.down('Enter');
      await expect(page.getByTestId('toast')).toHaveCount(0);
      await expect(title).toBeFocused();
      // Enter in the title submits the form: a repeat that reached it would save the Prompt
      await page.keyboard.down('Enter');
      await page.keyboard.down('Enter');
      await page.keyboard.up('Enter');
      await page.waitForTimeout(500);

      await expect(page.getByTestId('editor-sheet')).toHaveCount(1);
      await expect(page.getByTestId('editor-sheet').getByRole('button', { name: 'Save', exact: true })).toBeVisible();
      await expect(title).toBeFocused();
      await expect(title).toHaveValue('My draft');
      await expect(content).toHaveValue('Line one');
      expect(await storage.getPrompts()).toHaveLength(PROMPTS.length);
    });
  }
});

/** To the Library from the keyboard: the tab bar, then its Library tab, the arrow keys selecting */
const toTheLibraryFromTheKeyboard = async (page: Page): Promise<void> => {
  await page.getByTestId('tab-categories').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('tab-library')).toBeFocused();
  await expect(page.getByTestId('tab-library')).toHaveAttribute('aria-selected', 'true');
};

// My-Prompt-Manager-3k82: Escape on Undo closes the Notification and brings nothing back; the keyboard Undo
// had lands where a pressed Undo's does, in the commit that removes Undo, and waits for no row
test.describe('Escape on Undo of a deleted Category: the keyboard (My-Prompt-Manager-3k82)', () => {
  for (const theme of ONE_THEME) {
    test(`in Categories (${theme}): the list of Categories takes the keyboard, its ring drawn, and Work stays deleted; never on the document`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme);
      await deleteWorkFromTheKeyboard(page);
      await tabToUndo(page);
      await watchTheKeyboard(page);

      await page.keyboard.press('Escape');

      await expect(page.getByTestId('toast')).toHaveCount(0);
      // Shot before the assertions, so a build that leaves the keyboard on the document still shows it
      await shoot(page, `undo-escape-list-${theme}.png`);
      const list = page.getByRole('region', { name: 'Your Categories' });
      await expect(list).toBeFocused();
      expect(await isFocusVisible(list)).toBe(true);
      await expect(rowOf(page, 'Work')).toHaveCount(0);
      expect((await storage.getCategories()).map((category) => category.name)).not.toContain('Work');
      await expectNeverOnTheDocument(page, `the list of Categories, Escape on Undo (${theme})`);
    });

    test(`in the editor on a new Prompt, Escape held on Undo (${theme}): the title takes the keyboard back, and the repeats neither ask "Discard changes?" nor close the editor; a fresh Escape asks`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme);
      await deleteWorkFromTheKeyboard(page);
      await toTheLibraryFromTheKeyboard(page);
      await page.getByRole('button', { name: 'Add new prompt' }).press('Enter');
      const title = page.getByLabel('Title', { exact: true });
      await expect(title).toBeFocused();
      await page.keyboard.type('My draft');
      const content = page.getByRole('textbox', { name: 'Content', exact: true });
      await content.focus();
      await page.keyboard.type('Line one');
      // Undo, in the room under the editor's bar, comes right before the title
      await title.focus();
      await page.keyboard.press('Shift+Tab');
      await expect(undoButton(page)).toBeFocused();
      await watchTheKeyboard(page);
      // Any dialog that shows from here, even one a later repeat closes again (Escape on "Discard changes?")
      await page.evaluate(() => {
        const seen = window as Window & { __dialogSeen?: boolean };
        seen.__dialogSeen = false;
        new MutationObserver(() => {
          if (document.querySelector('[role="dialog"]')) { seen.__dialogSeen = true; }
        }).observe(document.body, { childList: true, subtree: true });
      });

      await page.keyboard.down('Escape');
      await expect(page.getByTestId('toast')).toHaveCount(0);
      await expect(title).toBeFocused();
      // The key's auto-repeat, on the title now, then the key let go. One repeat: a second would press
      // Escape on the "Discard changes?" a first one opened, and close it again
      await page.keyboard.down('Escape');
      await page.keyboard.up('Escape');
      // Long enough for a dialog the repeat would have opened, or the editor's exit, to show
      await page.waitForTimeout(500);

      expect(await page.evaluate(() => (window as Window & { __dialogSeen?: boolean }).__dialogSeen)).toBe(false);
      await expect(page.getByRole('dialog', { name: 'Discard changes?' })).toHaveCount(0);
      await expect(page.getByTestId('editor-sheet')).toHaveCount(1);
      await expect(title).toBeFocused();
      await expect(content).toHaveValue('Line one');
      await shoot(page, `undo-escape-editor-${theme}.png`);
      await expectNeverOnTheDocument(page, `the title, Escape held on Undo (${theme})`);

      await page.keyboard.press('Escape');

      await expect(page.getByRole('dialog', { name: 'Discard changes?' })).toBeVisible();
    });
  }
});

/** What the patch of the page holds for the Prompts: armed or not, the write it waits on, and the way to let it go or refuse it */
interface HeldPromptsWrite {
  armed: boolean;
  held: boolean;
  settle?: (refuse: boolean) => void;
}

/**
 * In the page, before its own scripts: once armed, the next write of the Prompts (a save of the editor)
 * waits until the test lets it go, or refuses it as a storage that fails would
 */
const holdTheNextPromptsWrite = (): void => {
  const state: HeldPromptsWrite = { armed: false, held: false };
  (window as Window & { __heldPromptsWrite?: HeldPromptsWrite }).__heldPromptsWrite = state;
  const local = chrome.storage.local;
  const set = local.set.bind(local) as (items: Record<string, unknown>) => Promise<void>;
  (local as unknown as { set: (items: Record<string, unknown>) => Promise<void> }).set = (items) => {
    if (!state.armed || state.held || !Object.keys(items).includes('prompts')) {
      return set(items);
    }
    state.held = true;
    return new Promise((resolve, reject) => {
      state.settle = (refuse) => {
        state.armed = false;
        state.held = false;
        state.settle = undefined;
        if (refuse) {
          reject(new Error('Storage unavailable'));
        } else {
          set(items).then(resolve, reject);
        }
      };
    });
  };
};

/**
 * A keyboard user's way to Undo, as tabToUndo, noting the control that had the keyboard just before it
 * (`data-before-undo`): the one Undo's landing gives it back to in the editor
 */
const tabToUndoNotingTheControlBefore = async (page: Page): Promise<Locator> => {
  const undo = undoButton(page);
  await expect(undo).toBeVisible();
  for (let presses = 0; presses < 25 && !(await undo.evaluate((element) => element === document.activeElement)); presses++) {
    await page.evaluate(() => {
      document.querySelector('[data-before-undo]')?.removeAttribute('data-before-undo');
      document.activeElement?.setAttribute('data-before-undo', '');
    });
    await page.keyboard.press('Tab');
  }
  await expect(undo).toBeFocused();
  return page.locator('[data-before-undo]');
};

// My-Prompt-Manager-b9y9, part 1: Undo pressed while the editor saves. Since My-Prompt-Manager-9lfg the
// editor's controls wait aria-disabled while it saves, never disabled, so the one that had the keyboard
// before Undo takes it back, whether the save then works or fails
test.describe('Undo pressed while the editor saves: the keyboard (My-Prompt-Manager-b9y9)', () => {
  for (const theme of ONE_THEME) {
    for (const outcome of ['works', 'fails'] as const) {
      test(`the save ${outcome} (${theme}): the editor's control that had the keyboard before Undo takes it back as Undo leaves and keeps it while the save runs; never on the document`, async ({ page, storage, extensionId, extensionErrors }) => {
        if (outcome === 'fails') {
          extensionErrors.allow('Failed to save prompt', 'the test refuses the held write of the Prompts');
          extensionErrors.allow('Failed to submit prompt form', 'the same refusal, as the editor form reports it');
        }
        await page.addInitScript(holdTheNextPromptsWrite);
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
        await openPopup(page, extensionId, theme);
        await deleteWorkFromTheKeyboard(page);
        await toTheLibraryFromTheKeyboard(page);
        const edit = page.getByRole('button', { name: 'Edit Summarize', exact: true });
        // The element that opens the editor, which its way back looks for as it closes
        await edit.evaluate((element) => { element.setAttribute('data-opener', ''); });
        await edit.press('Enter');
        const content = page.getByRole('textbox', { name: 'Content', exact: true });
        await content.focus();
        await content.evaluate((element) => {
          const field = element as HTMLTextAreaElement;
          field.setSelectionRange(field.value.length, field.value.length);
        });
        await page.keyboard.type(' more');
        // Enter on Save, its write held: "Saving…", Save with the keyboard
        await page.evaluate(() => { const state = (window as Window & { __heldPromptsWrite?: HeldPromptsWrite }).__heldPromptsWrite; if (state) { state.armed = true; } });
        const save = page.getByTestId('editor-sheet').getByRole('button', { name: 'Save', exact: true });
        await save.press('Enter');
        await expect.poll(() => page.evaluate(() => (window as Window & { __heldPromptsWrite?: HeldPromptsWrite }).__heldPromptsWrite?.held === true)).toBe(true);
        const saving = page.getByTestId('editor-sheet').getByRole('button', { name: 'Saving…', exact: true });
        await expect(saving).toBeFocused();
        // Tab to Undo, right after Save in the room under the editor's bar (My-Prompt-Manager-apyz)
        const before = await tabToUndoNotingTheControlBefore(page);
        await expect(before).toHaveText('Saving…');
        await expect(before).toHaveAttribute('aria-disabled', 'true');
        await watchTheKeyboard(page);

        await page.keyboard.press('Enter');

        await expect(page.getByTestId('toast')).toHaveCount(0);
        await expect(saving).toBeVisible();
        await shoot(page, `undo-while-saving-${theme}.png`);
        await expect(before).toBeFocused();
        expect(await isFocusVisible(before)).toBe(true);

        await page.evaluate((refuse) => { (window as Window & { __heldPromptsWrite?: HeldPromptsWrite }).__heldPromptsWrite?.settle?.(refuse); }, outcome === 'fails');

        if (outcome === 'fails') {
          // The failure said once its hold has passed; the controls live again, the keyboard where it was
          await expect(page.getByTestId('editor-sheet').getByRole('alert')).toBeVisible();
          await expect(page.getByTestId('editor-sheet').getByRole('button', { name: 'Save', exact: true })).toBeVisible();
          await expect(before).toBeFocused();
          await expect(before).not.toHaveAttribute('aria-disabled', 'true');
          // Save, in the bar, never scrolls away
          await shoot(page, `undo-while-saving-failed-${theme}.png`);
          await expectNeverOnTheDocument(page, `the editor's control before Undo, the save refused (${theme})`);
        } else {
          // Saved, then the editor closes, Work back. Its way back (My-Prompt-Manager-dfai): Edit, which opened
          // it. The Undo's write and read, let go with the save's write, run behind the cards, which stay the
          // same elements (My-Prompt-Manager-21d9); before, they showed the Library's loading state in place
          // of the cards, its Edit was a new element by then, and All took the keyboard
          await expect(page.getByTestId('editor-sheet')).toHaveCount(0);
          await expect.poll(async () => (await storage.getCategories()).map((category) => category.name)).toContain('Work');
          await expect(page.getByRole('radiogroup', { name: 'Library filter' }).getByRole('radio', { name: 'Work' })).toBeVisible();
          await expect.poll(async () => (await storage.getPrompts()).find((prompt) => prompt.id === 'summarize')?.content).toContain(' more');
          const wayBack = page.locator('[data-opener]');
          await expect(wayBack).toHaveCount(1);
          await expect(wayBack).toBeFocused();
          expect(await isFocusVisible(wayBack)).toBe(true);
          await expectNeverOnTheDocument(page, `the editor's control before Undo, then the editor's way back (${theme})`);
        }
      });
    }
  }
});

// My-Prompt-Manager-yqhd: the Undo merges the deleted Category into the Category that held its name at the
// deletion, where only cleaning made the names meet (My-Prompt-Manager-7aim), and resolves to that one
test.describe('Undo that merges the deleted Category into the Category holding its name: the keyboard (My-Prompt-Manager-yqhd)', () => {
  // Drafts and a zero-width space, which a hand edit can leave, beside drafts: cleaned, the names meet
  const TO_CLEAN = 'Drafts\u{200B}';
  const MERGE_CATEGORIES = [
    createCategorySeed({ id: 'cat-drafts', name: 'drafts', color: '#0F766E' }),
    createCategorySeed({ id: 'cat-drafts-to-clean', name: TO_CLEAN, color: '#2563EB' }),
    createCategorySeed({ id: 'cat-writing', name: 'Writing', color: '#10B981' })
  ];
  const MERGE_PROMPTS = [
    createPromptSeed({ id: 'outline', title: 'Outline', category: TO_CLEAN }),
    createPromptSeed({ id: 'notes', title: 'Notes', category: 'drafts' }),
    createPromptSeed({ id: 'summarize', title: 'Summarize', category: 'Writing' })
  ];

  for (const surface of [POPUP, SIDE_PANEL_320]) {
    for (const theme of ONE_THEME) {
      const at = `${surface.name}-${String(surface.width)}-${theme}`;

      test(`in Categories (${surface.name} ${String(surface.width)}px, ${theme}): Enter on Undo, the list of Categories waits with the keyboard while the Prompts go back, then drafts' row, the Category they went into, takes it; the landing ends there, so the next Undo's keyboard waits on the list again; never on the document`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: MERGE_CATEGORIES, prompts: MERGE_PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, theme, { surface, prompts: MERGE_PROMPTS.length });
        await page.getByTestId('tab-categories').press('Enter');
        await deleteFromTheKeyboard(page, TO_CLEAN, rowOf(page, 'Writing'));
        await tabToUndo(page);
        await armTheHold(page);
        await watchTheKeyboard(page);

        await page.keyboard.press('Enter');

        await expect.poll(() => writeHeld(page)).toBe(true);
        await expect(page.getByTestId('toast')).toHaveCount(0);
        const list = page.getByRole('region', { name: 'Your Categories' });
        await expect(list).toBeFocused();
        expect(await isFocusVisible(list)).toBe(true);

        await releaseTheHeldWrite(page);

        // The Prompts went into drafts, and Drafts with its zero-width space is not back
        await expect.poll(async () => (await storage.getPrompts()).find((prompt) => prompt.id === 'outline')?.category).toBe('drafts');
        await expect.poll(async () => (await storage.getCategories()).map((category) => category.name)).not.toContain(TO_CLEAN);
        await expect(page.getByRole('button', { name: `Edit category ${TO_CLEAN}`, exact: true })).toHaveCount(0);
        const drafts = page.getByRole('button', { name: 'Edit category drafts', exact: true });
        await expect(drafts).toBeFocused();
        await shoot(page, `undo-merge-row-${at}.png`);
        expect(await isFocusVisible(drafts)).toBe(true);
        await expectNeverOnTheDocument(page, `drafts' row, after the list of Categories (${at})`);

        // The landing ended on drafts' row: the next Undo, of Writing, has its keyboard wait on the list
        // again, then go to Writing's row
        await deleteFromTheKeyboard(page, 'Writing', rowOf(page, 'drafts'));
        await tabToUndo(page);
        await armTheHold(page);
        await watchTheKeyboard(page);

        await page.keyboard.press('Enter');

        await expect.poll(() => writeHeld(page)).toBe(true);
        await expect(page.getByTestId('toast')).toHaveCount(0);
        await shoot(page, `undo-after-merge-list-waiting-${at}.png`);
        await expect(list).toBeFocused();
        expect(await isFocusVisible(list)).toBe(true);

        await releaseTheHeldWrite(page);

        const writing = page.getByRole('button', { name: 'Edit category Writing', exact: true });
        await expect(writing).toBeFocused();
        expect(await isFocusVisible(writing)).toBe(true);
        await expectNeverOnTheDocument(page, `Writing's row, the Undo after the merge (${at})`);
      });
    }
  }
});

/** What the patch of the page holds: armed or not, whether the next read of the Prompts is refused, and how many it refused */
interface RefusedRead {
  armed: boolean;
  refusing: boolean;
  refused: number;
}

/**
 * In the page, before its own scripts, as tests/e2e/library/load-error-focus.spec.ts does: once armed, the
 * next write of the Categories (a deletion's) lands, then the next read of the Prompts is refused, once
 */
const refuseTheReadAfterTheNextCategoriesWrite = (): void => {
  const state: RefusedRead = { armed: false, refusing: false, refused: 0 };
  (window as Window & { __refusedRead?: RefusedRead }).__refusedRead = state;
  const local = chrome.storage.local;
  const get = local.get.bind(local) as (keys?: unknown) => Promise<Record<string, unknown>>;
  const set = local.set.bind(local) as (items: Record<string, unknown>) => Promise<void>;
  const patched = local as unknown as { get: typeof get; set: typeof set };
  patched.set = (items) => {
    const written = set(items);
    if (state.armed && Object.keys(items).includes('categories')) {
      state.armed = false;
      written.then(() => { state.refusing = true; }, () => undefined);
    }
    return written;
  };
  patched.get = (keys) => {
    const names = keys === null || keys === undefined ? [] : Array.isArray(keys) ? keys.map(String) : typeof keys === 'string' ? [keys] : Object.keys(keys as object);
    if (state.refusing && names.includes('prompts')) {
      state.refusing = false;
      state.refused += 1;
      return Promise.reject(new Error('Storage unavailable'));
    }
    return get(keys);
  };
};

const armTheRefusal = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const state = (window as Window & { __refusedRead?: RefusedRead }).__refusedRead;
    if (state) { state.armed = true; }
  });

// My-Prompt-Manager-yqhd: Uncategorized and a zero-width space, which a hand edit can leave, holds its name
// cleaned with the Default Category, so the Undo merges its Prompts into the Default Category and resolves
// to it (Admission reserves no name). The Default Category's row takes no keyboard, as it is neither
// renamed, recolored nor deleted, and the empty Categories show no row: the landing ends where the
// keyboard waited, the list of Categories or "Create a category", which takes it when it is on no element
test.describe('Undo that merges the deleted Category into the Default Category: the keyboard (My-Prompt-Manager-yqhd)', () => {
  const TO_CLEAN = `${DEFAULT_CATEGORY}\u{200B}`;
  const DELETED = createCategorySeed({ id: 'cat-default-to-clean', name: TO_CLEAN, color: '#2563EB' });
  const WORK = createCategorySeed({ id: 'cat-work', name: 'Work', color: '#DB2777' });
  const OUTLINE = createPromptSeed({ id: 'outline', title: 'Outline', category: TO_CLEAN });
  const MAIL = createPromptSeed({ id: 'mail', title: 'Mail', category: 'Work' });

  for (const surface of [POPUP, SIDE_PANEL_320]) {
    for (const theme of ONE_THEME) {
      const at = `${surface.name}-${String(surface.width)}-${theme}`;
      const where = `${surface.name} ${String(surface.width)}px, ${theme}`;

      test(`beside Work (${where}): Enter on Undo, the list of Categories waits with the keyboard while the Prompts go into Uncategorized, and keeps it; the landing ends there, so the next Undo, of Work, waits on "Create a category" then Work's row; never on the document`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: [DELETED, WORK], prompts: [OUTLINE, MAIL], settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, theme, { surface, prompts: 2 });
        await page.getByTestId('tab-categories').press('Enter');
        await deleteFromTheKeyboard(page, TO_CLEAN, rowOf(page, 'Work'));
        await tabToUndo(page);
        await armTheHold(page);
        await watchTheKeyboard(page);

        await page.keyboard.press('Enter');

        await expect.poll(() => writeHeld(page)).toBe(true);
        await expect(page.getByTestId('toast')).toHaveCount(0);
        const list = page.getByRole('region', { name: 'Your Categories' });
        await expect(list).toBeFocused();

        await releaseTheHeldWrite(page);

        await expect.poll(async () => (await storage.getPrompts()).find((prompt) => prompt.id === 'outline')?.category).toBe(DEFAULT_CATEGORY);
        await expect.poll(async () => (await storage.getCategories()).map((category) => category.name)).not.toContain(TO_CLEAN);
        await expect(rowOf(page, TO_CLEAN)).toHaveCount(0);
        await shoot(page, `undo-into-default-list-${at}.png`);
        await expect(list).toBeFocused();
        expect(await isFocusVisible(list)).toBe(true);
        await expectNeverOnTheDocument(page, `the list of Categories, the Prompts back in Uncategorized (${at})`);

        // Work, the last Category of the user's, deleted: its deletion's landing is "Create a category"
        await deleteFromTheKeyboard(page, 'Work', createACategory(page));
        await tabToUndo(page);
        await armTheHold(page);
        await watchTheKeyboard(page);

        await page.keyboard.press('Enter');

        await expect.poll(() => writeHeld(page)).toBe(true);
        await expect(page.getByTestId('toast')).toHaveCount(0);
        await expect(createACategory(page)).toBeFocused();

        await releaseTheHeldWrite(page);

        await expect(rowOf(page, 'Work')).toBeFocused();
        expect(await isFocusVisible(rowOf(page, 'Work'))).toBe(true);
        await expectNeverOnTheDocument(page, `Work's row, the Undo after the merge into Uncategorized (${at})`);
      });

      test(`over Error Loading Data (${where}): the read after the deletion refused, Enter on Undo, Try again has the keyboard, then the list of Categories as they come back with the Undo's read; never on the document`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: [DELETED, WORK], prompts: [OUTLINE, MAIL], settings: { ...DEFAULT_SETTINGS, theme } });
        await page.addInitScript(refuseTheReadAfterTheNextCategoriesWrite);
        await openSurface(page, extensionId, theme, { surface, prompts: 2 });
        await page.getByTestId('tab-categories').press('Enter');
        await armTheRefusal(page);
        await pressDelete(page, TO_CLEAN);
        const error = page.getByRole('heading', { name: 'Error Loading Data' });
        await expect(error).toBeVisible();
        await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeFocused();
        await tabToUndo(page);
        await watchTheKeyboard(page);

        await page.keyboard.press('Enter');

        await expect(error).toHaveCount(0);
        await expect.poll(async () => (await storage.getPrompts()).find((prompt) => prompt.id === 'outline')?.category).toBe(DEFAULT_CATEGORY);
        const list = page.getByRole('region', { name: 'Your Categories' });
        await expect(list).toBeVisible();
        await shoot(page, `undo-into-default-after-error-${at}.png`);
        await expect(list).toBeFocused();
        expect(await isFocusVisible(list)).toBe(true);
        await expectNeverOnTheDocument(page, `the list of Categories, back after Error Loading Data (${at})`);
      });

      test(`from the empty Categories (${where}): Enter on Undo, "Create a category" waits with the keyboard and keeps it as the Prompts go into Uncategorized; a starter pressed then from the keyboard, "Add category" has it`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: [DELETED], prompts: [OUTLINE], settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, theme, { surface, prompts: 1 });
        await page.getByTestId('tab-categories').press('Enter');
        await deleteFromTheKeyboard(page, TO_CLEAN, createACategory(page));
        await tabToUndo(page);
        await armTheHold(page);
        await watchTheKeyboard(page);

        await page.keyboard.press('Enter');

        await expect.poll(() => writeHeld(page)).toBe(true);
        await expect(page.getByTestId('toast')).toHaveCount(0);
        await expect(createACategory(page)).toBeFocused();

        await releaseTheHeldWrite(page);

        await expect.poll(async () => (await storage.getPrompts()).find((prompt) => prompt.id === 'outline')?.category).toBe(DEFAULT_CATEGORY);
        await shoot(page, `undo-into-default-empty-${at}.png`);
        await expect(createACategory(page)).toBeFocused();
        expect(await isFocusVisible(createACategory(page))).toBe(true);
        await expectNeverOnTheDocument(page, `"Create a category", the Prompts back in Uncategorized (${at})`);

        // The landing ended: the first Category of the user's, made by a starter, gives the keyboard to
        // "Add category" as the empty Categories leave
        await page.getByRole('button', { name: 'Create category Work', exact: true }).focus();
        await page.keyboard.press('Enter');

        await expect(rowOf(page, 'Work')).toBeVisible();
        const add = page.getByRole('button', { name: 'Add category', exact: true });
        await expect(add).toBeFocused();
        await shoot(page, `undo-into-default-empty-then-starter-${at}.png`);
        expect(await isFocusVisible(add)).toBe(true);
      });

      test(`over Error Loading Data from the empty Categories (${where}): the read after the deletion refused, Enter on Undo, Try again has the keyboard, then "Create a category" as the empty Categories come back with the Undo's read; a starter pressed then gives it to "Add category"; never on the document`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: [DELETED], prompts: [OUTLINE], settings: { ...DEFAULT_SETTINGS, theme } });
        await page.addInitScript(refuseTheReadAfterTheNextCategoriesWrite);
        await openSurface(page, extensionId, theme, { surface, prompts: 1 });
        await page.getByTestId('tab-categories').press('Enter');
        await armTheRefusal(page);
        await pressDelete(page, TO_CLEAN);
        const error = page.getByRole('heading', { name: 'Error Loading Data' });
        await expect(error).toBeVisible();
        await expect(page.getByRole('button', { name: 'Try again', exact: true })).toBeFocused();
        await tabToUndo(page);
        await watchTheKeyboard(page);

        await page.keyboard.press('Enter');

        await expect(error).toHaveCount(0);
        await expect.poll(async () => (await storage.getPrompts()).find((prompt) => prompt.id === 'outline')?.category).toBe(DEFAULT_CATEGORY);
        await expect(createACategory(page)).toBeVisible();
        await shoot(page, `undo-into-default-empty-after-error-${at}.png`);
        await expect(createACategory(page)).toBeFocused();
        expect(await isFocusVisible(createACategory(page))).toBe(true);
        await expectNeverOnTheDocument(page, `"Create a category", back after Error Loading Data (${at})`);

        // The landing ended: the first Category of the user's, made by a starter, gives the keyboard to
        // "Add category" as the empty Categories leave
        await page.getByRole('button', { name: 'Create category Work', exact: true }).focus();
        await page.keyboard.press('Enter');

        await expect(rowOf(page, 'Work')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Add category', exact: true })).toBeFocused();
      });

      test(`control, with no Undo (${where}): the empty Categories, a starter pressed from the keyboard, "Add category" has the keyboard`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: [createPromptSeed({ id: 'outline', title: 'Outline' })], settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, theme, { surface, prompts: 1 });
        await page.getByTestId('tab-categories').press('Enter');
        await page.getByRole('button', { name: 'Create category Work', exact: true }).focus();

        await page.keyboard.press('Enter');

        await expect(rowOf(page, 'Work')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Add category', exact: true })).toBeFocused();
      });
    }
  }
});
