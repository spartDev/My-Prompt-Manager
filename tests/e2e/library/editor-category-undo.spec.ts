/**
 * E2E: the editor on a Prompt whose deleted Category the Undo brings back (My-Prompt-Manager-nvfi), on the
 * built extension. Work deleted, Draft email moves to Uncategorized and the Notification offers Undo.
 *
 * - AC1 and AC3, Undo then Edit while its restore runs: Undo pressed from the keyboard, the restore's write
 *   of the Categories held from an init script of the page; Draft email's card stays (My-Prompt-Manager-21d9)
 *   and its Edit opens the editor on it in Uncategorized, Work not among the chips; a change typed. The
 *   write let go, the restore and the Undo's read land: Work's chip is back and chosen, and Save, the
 *   Category untouched, keeps Draft email in Work. On main the chip stayed on Uncategorized and Save
 *   stored Draft email back there, the Undo undone for it.
 * - AC1 and AC3, Edit then Undo: the editor open on Draft email in Uncategorized, a change typed, Undo
 *   reached by Shift+Tab from the title (the Notification is in the room under the editor's bar,
 *   My-Prompt-Manager-apyz) and pressed: Work's chip is back and chosen, and Save keeps Draft email in Work.
 * - AC2, a chip the user picked: Writing picked in the editor, then Undo from the editor's room; the
 *   restore and its read land and the chip stays on Writing, which Save writes.
 *
 * Light and dark, in the popup (400 x 500) and the side panel at 320 x 600 (the first case), the popup for
 * the others. Screenshots in EDITOR_CATEGORY_UNDO_SCREENSHOTS (test-results/editor-category-undo when
 * unset): restore-held-<surface>-<theme>.png (the editor on Draft email in Uncategorized while the restore
 * is held), restore-landed-<surface>-<theme>.png (Work's chip chosen once it has landed),
 * undo-in-editor-<theme>.png (the same after Undo from the editor's room) and picked-<theme>.png (Writing
 * still chosen once the restore has landed).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/animations';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.EDITOR_CATEGORY_UNDO_SCREENSHOTS ?? 'test-results/editor-category-undo';

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;
const POPUP = SURFACES[0];

type Surface = (typeof SURFACES)[number];
type Theme = 'light' | 'dark';

const CATEGORIES = [
  createCategorySeed({ id: 'cat-work', name: 'Work', color: '#3B82F6' }),
  createCategorySeed({ id: 'cat-writing', name: 'Writing', color: '#10B981' })
];
const PROMPTS = [
  createPromptSeed({ id: 'draft-email', title: 'Draft email', content: 'Write a short email to the team.', category: 'Work' }),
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

/** Opens the surface in the theme, its writes patched from the first script, and waits for the cards */
const openSurface = async (page: Page, extensionId: string, surface: Surface, theme: Theme): Promise<void> => {
  await page.addInitScript(holdTheNextCategoriesWrite);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
  if (theme === 'dark') {
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  } else {
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  }
  await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
};

/** Work deleted from its Category sheet with the keyboard, then the Library from the tab bar's arrow keys, Draft email in Uncategorized */
const deleteWorkThenBackToTheLibrary = async (page: Page, storage: ExtensionStorage): Promise<void> => {
  await page.getByTestId('tab-categories').press('Enter');
  await page.getByRole('button', { name: 'Edit category Work', exact: true }).press('Enter');
  const del = page.getByRole('dialog', { name: 'Edit category', exact: true }).getByRole('button', { name: /delete/i });
  await expect(del).toBeVisible();
  await del.press('Enter');
  await expect(page.getByTestId('toast')).toContainText('Category deleted');
  await page.getByTestId('tab-categories').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('tab-library')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('radiogroup', { name: 'Library filter' }).getByRole('radio', { name: 'Work' })).toHaveCount(0);
  await expect.poll(() => storedCategoryOfDraftEmail(storage)).toBe(DEFAULT_CATEGORY);
};

const storedDraftEmail = async (storage: ExtensionStorage) =>
  (await storage.getPrompts()).find((prompt) => prompt.id === 'draft-email');

const storedCategoryOfDraftEmail = async (storage: ExtensionStorage): Promise<string | undefined> =>
  (await storedDraftEmail(storage))?.category;

const editorSheet = (page: Page): Locator => page.getByTestId('editor-sheet');

/** A chip of the editor's Category radio group */
const chip = (page: Page, name: string): Locator =>
  editorSheet(page).getByRole('radiogroup', { name: 'Category' }).getByRole('radio', { name, exact: true });

/** Enter on Draft email's Edit: the editor opens on it, in Uncategorized */
const editDraftEmail = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: 'Edit Draft email', exact: true }).press('Enter');
  await expect(chip(page, DEFAULT_CATEGORY)).toHaveAttribute('aria-checked', 'true');
};

/** " more" typed at the end of the editor's text */
const typeAChange = async (page: Page): Promise<void> => {
  const content = editorSheet(page).getByRole('textbox', { name: 'Content', exact: true });
  await content.focus();
  await content.evaluate((element) => {
    const field = element as HTMLTextAreaElement;
    field.setSelectionRange(field.value.length, field.value.length);
  });
  await page.keyboard.type(' more');
};

/** Undo in the room under the editor's bar, reached by Shift+Tab from the title, then Enter */
const undoFromTheEditor = async (page: Page): Promise<void> => {
  const undo = page.getByTestId('editor-notification').getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeVisible();
  await editorSheet(page).getByRole('textbox', { name: 'Title', exact: true }).focus();
  await page.keyboard.press('Shift+Tab');
  await expect(undo).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(undo).toHaveCount(0);
};

/** The Undo's restore and its read of the Prompts landed: Draft email in Work, in storage and on its card behind the editor */
const waitForTheUndoToLand = async (page: Page, storage: ExtensionStorage): Promise<void> => {
  await expect.poll(() => storedCategoryOfDraftEmail(storage)).toBe('Work');
  await expect(page.getByTestId('prompt-card').filter({ hasText: 'Draft email' })).toContainText('Work');
};

/** Save pressed: the editor closes with "Prompt saved", the change stored */
const save = async (page: Page, storage: ExtensionStorage): Promise<void> => {
  await editorSheet(page).getByRole('button', { name: 'Save', exact: true }).press('Enter');
  await expect(editorSheet(page)).toHaveCount(0);
  await expect(page.getByTestId('toast')).toContainText('Prompt saved');
  await expect.poll(async () => (await storedDraftEmail(storage))?.content).toBe('Write a short email to the team. more');
};

/** The pointer moved off the controls first, so no hover, nor the transition of one ending, shows */
const shoot = async (page: Page, name: string): Promise<void> => {
  await page.mouse.move(2, (page.viewportSize()?.height ?? 500) - 2);
  await animationsDone(page);
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, name) });
};

test.describe('The editor on a Prompt whose deleted Category the Undo brings back (My-Prompt-Manager-nvfi)', () => {
  for (const surface of SURFACES) {
    for (const theme of ['light', 'dark'] as const) {
      test(`AC1, Undo then Edit while its restore is held (${surface.name}, ${theme}): the editor opens on Draft email in Uncategorized; the write let go, its chip follows it into Work, and Save, the Category untouched, keeps it there`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, surface, theme);
        await deleteWorkThenBackToTheLibrary(page, storage);
        const undo = page.getByTestId('toast').getByRole('button', { name: 'Undo', exact: true });
        await undo.focus();
        await armTheHold(page);

        await page.keyboard.press('Enter');

        // The restore's write held: Draft email's card still in Uncategorized, its Edit opens the editor there
        await expect.poll(() => writeHeld(page)).toBe(true);
        await editDraftEmail(page);
        await expect(chip(page, 'Work')).toHaveCount(0);
        await typeAChange(page);
        await shoot(page, `restore-held-${surface.name}-${theme}.png`);

        await releaseTheHeldWrite(page);

        await waitForTheUndoToLand(page, storage);
        await expect(chip(page, 'Work')).toHaveAttribute('aria-checked', 'true');
        await expect(chip(page, DEFAULT_CATEGORY)).toHaveAttribute('aria-checked', 'false');
        await shoot(page, `restore-landed-${surface.name}-${theme}.png`);
        await save(page, storage);
        expect(await storedCategoryOfDraftEmail(storage)).toBe('Work');
      });
    }
  }

  for (const theme of ['light', 'dark'] as const) {
    test(`AC1, Edit then Undo from the editor's room (popup, ${theme}): Work's chip comes back chosen, and Save, the Category untouched, keeps Draft email in Work`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openSurface(page, extensionId, POPUP, theme);
      await deleteWorkThenBackToTheLibrary(page, storage);
      await editDraftEmail(page);
      await typeAChange(page);

      await undoFromTheEditor(page);

      await waitForTheUndoToLand(page, storage);
      await expect(chip(page, 'Work')).toHaveAttribute('aria-checked', 'true');
      await shoot(page, `undo-in-editor-${theme}.png`);
      await save(page, storage);
      expect(await storedCategoryOfDraftEmail(storage)).toBe('Work');
    });

    test(`AC2, a chip the user picked (popup, ${theme}): Writing picked, then Undo from the editor's room; the chip stays on Writing as the restore lands, and Save writes it`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openSurface(page, extensionId, POPUP, theme);
      await deleteWorkThenBackToTheLibrary(page, storage);
      await editDraftEmail(page);
      await chip(page, 'Writing').click();
      await expect(chip(page, 'Writing')).toHaveAttribute('aria-checked', 'true');
      await typeAChange(page);

      await undoFromTheEditor(page);

      await waitForTheUndoToLand(page, storage);
      await expect(chip(page, 'Work')).toBeVisible();
      await expect(chip(page, 'Writing')).toHaveAttribute('aria-checked', 'true');
      await expect(chip(page, 'Work')).toHaveAttribute('aria-checked', 'false');
      await shoot(page, `picked-${theme}.png`);
      await save(page, storage);
      expect(await storedCategoryOfDraftEmail(storage)).toBe('Writing');
    });
  }
});
