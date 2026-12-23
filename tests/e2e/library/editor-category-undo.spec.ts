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
 * A Save pressed after Undo, before the restore's read lands, came too soon for the chip to follow, and stored
 * Draft email back in Uncategorized (My-Prompt-Manager-s4jk). With no chip picked, Save leaves the Category out:
 *
 * - AC1, in the two moments it can be pressed: the restore's write held, Save pressed, then the write let go; and
 *   the write landed, the Undo's read of the Prompts held, then Save. As the editor says Saved, read and shot with
 *   the page's timers stopped, Work's chip is chosen; storage holds Draft email in Work with its change, and its
 *   card shows Work.
 * - AC2, Writing picked, the write held: Save writes it.
 * - Work renamed Projects from the side panel while the popup's editor is open on Draft email: Save keeps it in
 *   Projects, whose chip is there and chosen as the editor says Saved, where it was refused on main ("Category
 *   "Work" does not exist").
 * - Work deleted from the side panel, the keyboard on its chip in the popup's editor, not picked, as Cmd+S saves:
 *   the save's read of the Categories takes that chip away, and Uncategorized's, chosen, has the keyboard as the
 *   editor says Saved, never the document until the editor closes and Edit, which opened it, takes it back.
 * - Two panels, Draft email, Agenda and Minutes in Work: the popup's Library filter on Work and its editor on Draft
 *   email, Work renamed Projects, or deleted, from the side panel, then Save with no chip picked. The save's read
 *   of the Library is of its Prompts too: the filter, on Projects, lists the three ("3 of 4 prompts") and the
 *   Category sheet says "Used by 3 prompts"; deleted, the filter goes back to All and the three show Uncategorized.
 *   The filter's pill has the keyboard once the editor has closed, Draft email's card having left it meanwhile.
 *
 * Light and dark, in the popup (400 x 500) and the side panel at 320 x 600 (the first case and the Save before the
 * read), the popup for the others. Screenshots in EDITOR_CATEGORY_UNDO_SCREENSHOTS (test-results/editor-category-undo when
 * unset): restore-held-<surface>-<theme>.png (the editor on Draft email in Uncategorized while the restore
 * is held), restore-landed-<surface>-<theme>.png (Work's chip chosen once it has landed),
 * undo-in-editor-<theme>.png (the same after Undo from the editor's room), picked-<theme>.png (Writing
 * still chosen once the restore has landed), saved-write-held-<surface>-<theme>.png and
 * saved-read-held-<surface>-<theme>.png (Saved, Work's chip chosen, after a Save pressed at each moment),
 * saved-renamed-<theme>.png (Saved, Projects' chip chosen), saved-deleted-<theme>.png (Saved, Uncategorized's
 * chip chosen, with the keyboard) and library-<renamed or deleted>-<theme>.png (the Library once the editor has closed,
 * the three Prompts of that Category in it).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { CategoryManagerPage } from '../pages/CategoryManagerPage';
import { animationsDone } from '../utils/animations';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { stopPageTimers } from '../utils/pageClock';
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

/**
 * What the patch of the page holds: armed or not, the write of the Categories it waits on, and the way to let it go;
 * then the read of the Prompts that follows it, held too when asked as the write is let go
 */
interface HeldWrite {
  armed: boolean;
  held: boolean;
  release?: () => void;
  readArmed: boolean;
  releaseRead?: () => void;
}

/**
 * In the page, before its own scripts: once armed, the next write of the Categories waits until the test lets it go,
 * and so does, once armed, the next read of the Prompts, which has read them by then
 */
const holdTheNextCategoriesWrite = (): void => {
  const state: HeldWrite = { armed: false, held: false, readArmed: false };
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
  const get = local.get.bind(local) as (keys: unknown) => Promise<Record<string, unknown>>;
  (local as unknown as { get: (keys: unknown) => Promise<Record<string, unknown>> }).get = async (keys) => {
    const holds = state.readArmed && String(keys) === 'prompts';
    if (holds) { state.readArmed = false; }
    const read = await get(keys);
    if (holds) {
      await new Promise<void>((resolve) => { state.releaseRead = resolve; });
      state.releaseRead = undefined;
    }
    return read;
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

/** The write let go, the next read of the Prompts, the Undo's own, held in its turn */
const releaseTheHeldWriteHoldingTheRead = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const state = (window as Window & { __heldWrite?: HeldWrite }).__heldWrite;
    if (state) {
      state.readArmed = true;
      state.release?.();
    }
  });

const readHeld = (page: Page): Promise<boolean> =>
  page.evaluate(() => (window as Window & { __heldWrite?: HeldWrite }).__heldWrite?.releaseRead !== undefined);

const releaseTheHeldRead = (page: Page): Promise<void> =>
  page.evaluate(() => { (window as Window & { __heldWrite?: HeldWrite }).__heldWrite?.releaseRead?.(); });

/** Opens the surface in the theme, its writes patched from the first script, and waits for its `cards` cards */
const openSurface = async (page: Page, extensionId: string, surface: Surface, theme: Theme, cards = PROMPTS.length): Promise<void> => {
  await page.addInitScript(holdTheNextCategoriesWrite);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
  if (theme === 'dark') {
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  } else {
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  }
  await expect(page.getByTestId('prompt-card')).toHaveCount(cards);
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

/** Saved, the page's timers stopped so it stays: the chip chosen is `category`'s, alone, and shot as it is */
const expectSavedIn = async (page: Page, category: string, screenshot?: string): Promise<void> => {
  await expect(editorSheet(page).getByRole('button', { name: 'Saved', exact: true })).toBeVisible();
  await expect(editorSheet(page).getByRole('radiogroup', { name: 'Category' }).getByRole('radio', { checked: true })).toHaveAccessibleName(category);
  if (screenshot !== undefined) {
    await shoot(page, screenshot);
  }
};

/** The editor closed on its own once the timers run on, Draft email stored in `category` with its change, as its card says */
const expectClosedAndStoredIn = async (page: Page, storage: ExtensionStorage, category: string): Promise<void> => {
  await page.clock.resume();
  await expect(editorSheet(page)).toHaveCount(0);
  await expect(page.getByTestId('toast')).toContainText('Prompt saved');
  await expect(page.getByTestId('prompt-card').filter({ hasText: 'Draft email' })).toContainText(category);
  expect(await storedDraftEmail(storage)).toMatchObject({ title: 'Draft email', content: 'Write a short email to the team. more', category });
};

test.describe('A Save pressed after Undo, before the restore\'s read lands (My-Prompt-Manager-s4jk)', () => {
  /** The editor open on Draft email in Uncategorized, a change typed, `pick` made, then Undo from its room, the restore's write held */
  const undoHeldUnderAChange = async (page: Page, storage: ExtensionStorage, extensionId: string, surface: Surface, theme: Theme, pick?: string): Promise<void> => {
    await page.clock.install();
    await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
    await openSurface(page, extensionId, surface, theme);
    await deleteWorkThenBackToTheLibrary(page, storage);
    await editDraftEmail(page);
    if (pick !== undefined) {
      await chip(page, pick).click();
    }
    await typeAChange(page);
    await armTheHold(page);
    await undoFromTheEditor(page);
    await expect.poll(() => writeHeld(page)).toBe(true);
  };

  /** Save from the keyboard, the page's timers stopped first, so that "Saved" stays while it is read */
  const pressSaveAndStop = async (page: Page): Promise<void> => {
    await stopPageTimers(page);
    await editorSheet(page).getByRole('button', { name: 'Save', exact: true }).press('Enter');
  };

  for (const surface of SURFACES) {
    for (const theme of ['light', 'dark'] as const) {
      test(`AC1, the restore's write held, Save, then the write let go (${surface.name}, ${theme}): Draft email stays in Work, whose chip is chosen as the editor says Saved`, async ({ page, storage, extensionId }) => {
        await undoHeldUnderAChange(page, storage, extensionId, surface, theme);

        await pressSaveAndStop(page);
        await expect(editorSheet(page).getByRole('button', { name: 'Saving…', exact: true })).toBeVisible();
        await expect(chip(page, DEFAULT_CATEGORY)).toHaveAttribute('aria-checked', 'true');
        await releaseTheHeldWrite(page);

        await expectSavedIn(page, 'Work', `saved-write-held-${surface.name}-${theme}.png`);
        await expectClosedAndStoredIn(page, storage, 'Work');
      });

      test(`AC1, the restore's write landed, its read held, then Save (${surface.name}, ${theme}): Draft email stays in Work, whose chip is chosen as the editor says Saved`, async ({ page, storage, extensionId }) => {
        await undoHeldUnderAChange(page, storage, extensionId, surface, theme);
        await releaseTheHeldWriteHoldingTheRead(page);
        await expect.poll(() => readHeld(page)).toBe(true);
        expect(await storedCategoryOfDraftEmail(storage)).toBe('Work');
        await expect(chip(page, DEFAULT_CATEGORY)).toHaveAttribute('aria-checked', 'true');

        await pressSaveAndStop(page);

        await expectSavedIn(page, 'Work', `saved-read-held-${surface.name}-${theme}.png`);
        await releaseTheHeldRead(page);
        await expectClosedAndStoredIn(page, storage, 'Work');
      });
    }
  }

  test('AC2, Writing picked, the restore\'s write held, Save, then the write let go (popup, light): Save writes Writing, its chip still chosen', async ({ page, storage, extensionId }) => {
    await undoHeldUnderAChange(page, storage, extensionId, POPUP, 'light', 'Writing');

    await pressSaveAndStop(page);
    await expect(editorSheet(page).getByRole('button', { name: 'Saving…', exact: true })).toBeVisible();
    await releaseTheHeldWrite(page);

    await expectSavedIn(page, 'Writing');
    await expectClosedAndStoredIn(page, storage, 'Writing');
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`Work renamed Projects from the side panel while the popup's editor is open on Draft email (${theme}): Save keeps it in Projects, whose chip is chosen as the editor says Saved`, async ({ page, storage, extensionId, context }) => {
      await page.clock.install();
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openSurface(page, extensionId, POPUP, theme);
      await page.getByRole('button', { name: 'Edit Draft email', exact: true }).press('Enter');
      await expect(chip(page, 'Work')).toHaveAttribute('aria-checked', 'true');
      await typeAChange(page);

      const sidePanel = await context.newPage();
      await openSurface(sidePanel, extensionId, SURFACES[1], theme);
      const categories = new CategoryManagerPage(sidePanel);
      await categories.openFromLibrary();
      await categories.editCategory('Work', 'Projects');
      await expect.poll(() => storedCategoryOfDraftEmail(storage)).toBe('Projects');
      await sidePanel.close();
      await expect(chip(page, 'Work')).toHaveAttribute('aria-checked', 'true');

      await pressSaveAndStop(page);

      await expectSavedIn(page, 'Projects', `saved-renamed-${theme}.png`);
      await expect(chip(page, 'Work')).toHaveCount(0);
      await expectClosedAndStoredIn(page, storage, 'Projects');
    });

    test(`Work deleted from the side panel, the keyboard on its chip in the popup's editor, not picked, as Cmd+S saves (${theme}): Uncategorized's chip, chosen, has the keyboard as the editor says Saved, never the document`, async ({ page, storage, extensionId, context }) => {
      await page.clock.install();
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openSurface(page, extensionId, POPUP, theme);
      const edit = page.getByRole('button', { name: 'Edit Draft email', exact: true });
      await edit.press('Enter');
      await expect(chip(page, 'Work')).toHaveAttribute('aria-checked', 'true');
      await typeAChange(page);

      const sidePanel = await context.newPage();
      await openSurface(sidePanel, extensionId, SURFACES[1], theme);
      const categories = new CategoryManagerPage(sidePanel);
      await categories.openFromLibrary();
      await categories.deleteCategory('Work');
      await expect.poll(() => storedCategoryOfDraftEmail(storage)).toBe(DEFAULT_CATEGORY);
      await sidePanel.close();
      await page.bringToFront();
      await editorSheet(page).getByRole('textbox', { name: 'Title', exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(chip(page, 'Work')).toBeFocused();
      await watchTheKeyboard(page);

      await stopPageTimers(page);
      await page.keyboard.press('ControlOrMeta+s');

      await expectSavedIn(page, DEFAULT_CATEGORY);
      await expect(chip(page, 'Work')).toHaveCount(0);
      await expect(chip(page, DEFAULT_CATEGORY)).toBeFocused();
      await shoot(page, `saved-deleted-${theme}.png`);
      await expectClosedAndStoredIn(page, storage, DEFAULT_CATEGORY);
      await expect(edit).toBeFocused();
      await expectNeverOnTheDocument(page, 'Edit, which opened the editor');
    });
  }

  const THREE_IN_WORK = [
    ...PROMPTS,
    createPromptSeed({ id: 'agenda', title: 'Agenda', category: 'Work' }),
    createPromptSeed({ id: 'minutes', title: 'Minutes', category: 'Work' })
  ];
  const CHANGES = [
    {
      name: 'renamed',
      change: 'renamed Projects',
      apply: (categories: CategoryManagerPage) => categories.editCategory('Work', 'Projects'),
      category: 'Projects',
      after: { filter: 'Projects', count: '3 of 4 prompts', cards: 3 }
    },
    {
      name: 'deleted',
      change: 'deleted',
      apply: (categories: CategoryManagerPage) => categories.deleteCategory('Work'),
      category: DEFAULT_CATEGORY,
      after: { filter: 'All', count: '4 prompts', cards: 4 }
    }
  ] as const;
  for (const { name, change, apply, category, after } of CHANGES) {
    for (const theme of ['light', 'dark'] as const) {
      test(`Work ${change} from the side panel, the popup's Library filter on Work and its editor on one of its three Prompts, then Save (${theme}): the three are in ${category}, the filter on ${after.filter}; never on the document`, async ({ page, storage, extensionId, context }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: THREE_IN_WORK, settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, POPUP, theme, THREE_IN_WORK.length);
        const filter = page.getByRole('radiogroup', { name: 'Library filter' });
        const cards = page.getByTestId('prompt-card');
        await filter.getByRole('radio', { name: 'Work', exact: true }).click();
        await expect(cards).toHaveCount(3);
        await page.getByRole('button', { name: 'Edit Draft email', exact: true }).press('Enter');
        await expect(chip(page, 'Work')).toHaveAttribute('aria-checked', 'true');
        await typeAChange(page);
        const sidePanel = await context.newPage();
        await openSurface(sidePanel, extensionId, SURFACES[1], theme, THREE_IN_WORK.length);
        const elsewhere = new CategoryManagerPage(sidePanel);
        await elsewhere.openFromLibrary();
        await apply(elsewhere);
        await expect.poll(() => storedCategoryOfDraftEmail(storage)).toBe(category);
        await sidePanel.close();
        await page.bringToFront();
        await watchTheKeyboard(page);

        await save(page, storage);

        await shoot(page, `library-${name}-${theme}.png`);
        await expect(filter.getByRole('radio', { name: after.filter, exact: true })).toBeChecked();
        // Draft email's card left the filter as the save landed, before the read that brings it back
        await expect(filter.getByRole('radio', { name: after.filter, exact: true })).toBeFocused();
        await expectNeverOnTheDocument(page, 'the Library once the editor has closed');
        await expect(page.getByText(after.count, { exact: true })).toBeVisible();
        await expect(cards).toHaveCount(after.cards);
        for (const title of ['Draft email', 'Agenda', 'Minutes']) {
          await expect(cards.filter({ hasText: title })).toContainText(category);
        }
        // Uncategorized has no sheet to say it
        if (name === 'renamed') {
          await page.getByTestId('tab-categories').press('Enter');
          await page.getByRole('button', { name: 'Edit category Projects', exact: true }).press('Enter');
          await expect(page.getByRole('dialog', { name: 'Edit category', exact: true })).toContainText('Used by 3 prompts');
        }
      });
    }
  }
});
