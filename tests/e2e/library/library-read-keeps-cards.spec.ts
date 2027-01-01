/**
 * E2E: the Library's cards while a read or a write of the Library runs (My-Prompt-Manager-21d9), on the
 * built extension. The loading state, "Loading your prompts...", shows only while the Library has no Prompt
 * to show; a read or a write of a Library that has Prompts runs behind its cards, which stay, the same
 * elements, until what it brings shows.
 *
 * - AC1, the Undo of a deleted Category in the Library, from the keyboard, the restore's write of the
 *   Categories held from an init script of the page: All takes the keyboard (the Undo's landing), the cards
 *   stay, and Tab reaches Draft email's Copy; the write let go, the restore and the Undo's read of the
 *   Prompts land, Work's pill is back, and that same Copy keeps the keyboard, :focus-visible. On main the
 *   loading state took the cards' place as Undo was pressed, so there was no card to Tab to.
 * - AC2, the editor's way back after a save that the Undo's read crosses: Summarize opened from its Edit
 *   with the keyboard, a change, Enter on Save, its write of the Prompts held; Tab to Undo, Enter; the write
 *   let go, the save lands and "Saved" shows while the Undo's restore and read run, then the editor closes
 *   and the card's Edit that opened it takes the keyboard, :focus-visible. On main the Undo's write and
 *   read put the loading state in place of the cards, the Edit was a removed element by the close, and
 *   All took the keyboard.
 *
 * - A read that takes the card whose control has the keyboard out of the active Library filter: Notes in
 *   Uncategorized besides, the Library on Uncategorized after Work's deletion, holding Draft email and Notes.
 *   The Undo's restore held, from the keyboard, then either Tab on to Draft email's Copy, or, Undo pressed
 *   over the editor opened from Draft email's Edit, Escape, whose way back gives that Edit the keyboard; the
 *   write let go, the Undo's read takes Draft email back to Work and its card out of the list, and
 *   Uncategorized's pill takes the keyboard, :focus-visible. Before, the keyboard went to the document with
 *   the card.
 * - A card moved within the list, not taken out of it: under All, Alpha, pinned and the oldest, unpinned
 *   from the keyboard, its card's node moves from first to last (an in-page MutationObserver sees it leave
 *   and come back); its Pin keeps the keyboard, :focus-visible, and no pill takes it (a focusin listener on
 *   the Library filter). React gives the keyboard back to the moved control before the layout effects run,
 *   so the handoff above, which acts only on a keyboard on no element, moves nothing. The list then scrolls
 *   until the Pin is in view (My-Prompt-Manager-5pz8, its own spec card-moved-keyboard-in-view.spec.ts).
 *
 * The probe of tests/e2e/utils/keyboardProbe.ts, started before the press that lets the write go (AC1, the
 * Copy taken out) or Undo (AC2, the Edit taken out), never finds the keyboard on the document.
 *
 * In light, in the popup (400 x 500) and the side panel at 320 x 600. Screenshots in
 * LIBRARY_READ_SCREENSHOTS (test-results/library-read when unset): read-held-<surface>-<theme>.png (the
 * cards and Draft email's Copy with the keyboard while the restore is held), read-landed-<surface>-<theme>.png
 * (the same Copy with it, Work's pill back), way-back-<surface>-<theme>.png (Summarize's Edit with the
 * keyboard after the editor has closed), card-left-copy-<surface>-<theme>.png and
 * card-left-edit-<surface>-<theme>.png (Uncategorized's pill with the keyboard once Draft email's card has
 * left its list), and card-moved-<surface>-<theme>.png (Alpha's Pin with the keyboard, its card last, in view).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { DEFAULT_SETTINGS } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/animations';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOTS_DIR = process.env.LIBRARY_READ_SCREENSHOTS ?? 'test-results/library-read';

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

type Surface = (typeof SURFACES)[number];
type Theme = 'light' | 'dark';

const CATEGORIES = [
  createCategorySeed({ id: 'cat-work', name: 'Work', color: '#3B82F6' }),
  createCategorySeed({ id: 'cat-writing', name: 'Writing', color: '#10B981' })
];
const PROMPTS = [
  createPromptSeed({ id: 'draft-email', title: 'Draft email', category: 'Work' }),
  createPromptSeed({ id: 'summarize', title: 'Summarize', category: 'Writing' })
];
const WITH_NOTES = [...PROMPTS, createPromptSeed({ id: 'notes', title: 'Notes', category: 'Uncategorized' })];

/** What the patch of the page holds: the key whose next write it holds once armed, and the way to let it go */
interface HeldWrite {
  armed: string | null;
  held: boolean;
  release?: () => void;
}

/** In the page, before its own scripts: once armed with a key, the next write of that key waits until the test lets it go */
const holdTheNextWrite = (): void => {
  const state: HeldWrite = { armed: null, held: false };
  (window as Window & { __heldWrite?: HeldWrite }).__heldWrite = state;
  const local = chrome.storage.local;
  const set = local.set.bind(local) as (items: Record<string, unknown>) => Promise<void>;
  (local as unknown as { set: (items: Record<string, unknown>) => Promise<void> }).set = (items) => {
    if (state.armed === null || state.held || !Object.keys(items).includes(state.armed)) {
      return set(items);
    }
    state.held = true;
    return new Promise((resolve, reject) => {
      state.release = () => {
        state.armed = null;
        state.held = false;
        state.release = undefined;
        set(items).then(resolve, reject);
      };
    });
  };
};

const armTheHold = (page: Page, key: 'categories' | 'prompts'): Promise<void> =>
  page.evaluate((armed) => {
    const state = (window as Window & { __heldWrite?: HeldWrite }).__heldWrite;
    if (state) { state.armed = armed; }
  }, key);

const writeHeld = (page: Page): Promise<boolean> =>
  page.evaluate(() => (window as Window & { __heldWrite?: HeldWrite }).__heldWrite?.held === true);

const releaseTheHeldWrite = (page: Page): Promise<void> =>
  page.evaluate(() => { (window as Window & { __heldWrite?: HeldWrite }).__heldWrite?.release?.(); });

/** Opens the surface in the theme, its writes patched from the first script, and waits for the cards */
const openSurface = async (page: Page, extensionId: string, surface: Surface, theme: Theme, cards: number = PROMPTS.length): Promise<void> => {
  await page.addInitScript(holdTheNextWrite);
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

/** Work deleted from its Category sheet with the keyboard, then the Library from the tab bar's arrow keys */
const deleteWorkThenBackToTheLibrary = async (page: Page): Promise<void> => {
  await page.getByTestId('tab-categories').press('Enter');
  await page.getByRole('button', { name: 'Edit category Work', exact: true }).press('Enter');
  const del = page.getByRole('dialog', { name: 'Edit category', exact: true }).getByRole('button', { name: /delete/i });
  await expect(del).toBeVisible();
  await del.press('Enter');
  await expect(page.getByTestId('toast')).toContainText('Category deleted');
  await page.getByTestId('tab-categories').focus();
  await page.keyboard.press('ArrowLeft');
  const libraryTab = page.getByTestId('tab-library');
  await expect(libraryTab).toBeFocused();
  await expect(libraryTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('radiogroup', { name: 'Library filter' }).getByRole('radio', { name: 'Work' })).toHaveCount(0);
};

/** Tab, from where the keyboard is, until `target` has it */
const tabTo = async (page: Page, target: Locator): Promise<void> => {
  await expect(target).toBeVisible();
  for (let presses = 0; presses < 25 && !(await target.evaluate((element) => element === document.activeElement)); presses++) {
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
};

const undoButton = (page: Page): Locator => page.getByRole('button', { name: 'Undo', exact: true });

const libraryFilterPill = (page: Page, name: string): Locator =>
  page.getByRole('radiogroup', { name: 'Library filter' }).getByRole('radio', { name, exact: true });

/** Work deleted, then the Library on Uncategorized from its pill: Draft email, moved there by the deletion, and Notes */
const deleteWorkThenUncategorized = async (page: Page): Promise<void> => {
  await deleteWorkThenBackToTheLibrary(page);
  const uncategorized = libraryFilterPill(page, 'Uncategorized');
  await uncategorized.press('Enter');
  await expect(uncategorized).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('prompt-card')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Edit Draft email', exact: true })).toBeVisible();
};

/** The cards' titles, in the order the list shows them */
const cardTitles = (page: Page): Promise<string[]> =>
  page.getByTestId('prompt-card').evaluateAll((cards) => cards.map((card) => card.querySelector('h3')?.textContent ?? ''));

/** What the page noted since `watchTheMoveAndThePills`: each removal of the marked control's item from the list (a move), and each pill that took the keyboard */
interface MoveAndPills {
  moves: number;
  pillsFocused: string[];
}

/** In the page: notes each time the list takes out the item holding `[data-moved]` (a move of its node), and every focusin on a pill */
const watchTheMoveAndThePills = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const noted: MoveAndPills = { moves: 0, pillsFocused: [] };
    (window as Window & { __moveAndPills?: MoveAndPills }).__moveAndPills = noted;
    const list = document.querySelector('[role="list"]');
    if (list === null) { throw new Error('No list of cards'); }
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of Array.from(record.removedNodes)) {
          if (node instanceof Element && node.querySelector('[data-moved]') !== null) { noted.moves += 1; }
        }
      }
    }).observe(list, { childList: true });
    document.querySelector('[role="radiogroup"]')?.addEventListener('focusin', (event) => {
      noted.pillsFocused.push((event.target as Element).textContent ?? '');
    });
  });

const movesAndPills = (page: Page): Promise<MoveAndPills | undefined> =>
  page.evaluate(() => (window as Window & { __moveAndPills?: MoveAndPills }).__moveAndPills);

/** The held restore let go: Work back, Draft email in it, and its card out of Uncategorized's list */
const releaseUntilDraftEmailLeaves = async (page: Page, storage: ExtensionStorage): Promise<void> => {
  await releaseTheHeldWrite(page);
  await expect(libraryFilterPill(page, 'Work')).toBeVisible();
  await expect.poll(async () => (await storage.getPrompts()).find((prompt) => prompt.id === 'draft-email')?.category).toBe('Work');
  await expect(page.getByTestId('prompt-card')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Edit Notes', exact: true })).toBeVisible();
};

const isFocusVisible = (locator: Locator): Promise<boolean> => locator.evaluate((element) => element.matches(':focus-visible'));

const shoot = async (page: Page, name: string): Promise<void> => {
  await animationsDone(page);
  await page.mouse.move(2, (page.viewportSize()?.height ?? 500) - 2);
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, name) });
};

test.describe('The Library\'s cards while a read or a write of the Library runs (My-Prompt-Manager-21d9)', () => {
  for (const surface of SURFACES) {
    for (const theme of ONE_THEME) {
      test(`AC1, Undo in the Library, its restore held (${surface.name}, ${theme}): the cards stay, Tab reaches Draft email's Copy, and that Copy keeps the keyboard as the restore and the Undo's read land; never on the document`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, surface, theme);
        await deleteWorkThenBackToTheLibrary(page);
        await tabTo(page, undoButton(page));
        await armTheHold(page, 'categories');

        await page.keyboard.press('Enter');

        // The restore's write held: Undo gone, All with the keyboard, and the cards still there
        await expect.poll(() => writeHeld(page)).toBe(true);
        await expect(page.getByTestId('toast')).toHaveCount(0);
        const all = page.getByRole('radiogroup', { name: 'Library filter' }).getByRole('radio', { name: 'All' });
        await expect(all).toBeFocused();
        await expect(page.getByText('Loading your prompts...')).toHaveCount(0);
        await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
        const copy = page.getByRole('button', { name: 'Copy content of Draft email to clipboard', exact: true });
        await tabTo(page, copy);
        // The element itself, to find it again once the read has landed
        await copy.evaluate((element) => { element.setAttribute('data-copy-before-the-read', ''); });
        expect(await isFocusVisible(copy)).toBe(true);
        await shoot(page, `read-held-${surface.name}-${theme}.png`);
        await watchTheKeyboard(page);

        await releaseTheHeldWrite(page);

        // Work back, its Prompt with it: the restore and the Undo's read of the Prompts have landed
        await expect(page.getByRole('radiogroup', { name: 'Library filter' }).getByRole('radio', { name: 'Work' })).toBeVisible();
        await expect.poll(async () => (await storage.getPrompts()).find((prompt) => prompt.id === 'draft-email')?.category).toBe('Work');
        const same = page.locator('[data-copy-before-the-read]');
        await expect(same).toHaveCount(1);
        await expect(same).toBeFocused();
        expect(await isFocusVisible(same)).toBe(true);
        await expectNeverOnTheDocument(page, `Draft email's Copy, through the restore and the Undo's read (${surface.name}, ${theme})`);
        await shoot(page, `read-landed-${surface.name}-${theme}.png`);
      });

      test(`AC2, the editor's way back after a save that the Undo's read crosses (${surface.name}, ${theme}): the card's Edit that opened the editor takes the keyboard as it closes; never on the document`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, surface, theme);
        await deleteWorkThenBackToTheLibrary(page);
        const edit = page.getByRole('button', { name: 'Edit Summarize', exact: true });
        // The element that opens the editor, which its way back looks for as it closes
        await edit.evaluate((element) => { element.setAttribute('data-opener', ''); });
        await edit.press('Enter');
        const sheet = page.getByTestId('editor-sheet');
        const content = sheet.getByRole('textbox', { name: 'Content', exact: true });
        await content.focus();
        await content.evaluate((element) => {
          const field = element as HTMLTextAreaElement;
          field.setSelectionRange(field.value.length, field.value.length);
        });
        await page.keyboard.type(' more');
        // Enter on Save, its write held: "Saving…", Save with the keyboard
        await armTheHold(page, 'prompts');
        await sheet.getByRole('button', { name: 'Save', exact: true }).press('Enter');
        await expect.poll(() => writeHeld(page)).toBe(true);
        await expect(sheet.getByRole('button', { name: 'Saving…', exact: true })).toBeFocused();
        await tabTo(page, undoButton(page));
        await watchTheKeyboard(page);

        // Undo while the save runs: its restore and read cross the save, and the "Saved" that follows
        await page.keyboard.press('Enter');
        await expect(undoButton(page)).toHaveCount(0);
        await releaseTheHeldWrite(page);

        await expect(sheet).toHaveCount(0);
        await expect(page.getByTestId('toast')).toContainText('Prompt saved');
        await expect(page.getByRole('radiogroup', { name: 'Library filter' }).getByRole('radio', { name: 'Work' })).toBeVisible();
        await expect.poll(async () => (await storage.getCategories()).map((category) => category.name)).toContain('Work');
        await expect.poll(async () => (await storage.getPrompts()).find((prompt) => prompt.id === 'summarize')?.content).toContain(' more');
        const opener = page.locator('[data-opener]');
        await expect(opener).toHaveCount(1);
        await expect(opener).toBeFocused();
        expect(await isFocusVisible(opener)).toBe(true);
        await expectNeverOnTheDocument(page, `the editor's control before Undo, then the card's Edit (${surface.name}, ${theme})`);
        await shoot(page, `way-back-${surface.name}-${theme}.png`);
      });

      test(`A read that takes the card with the keyboard out of the active filter, from its Copy (${surface.name}, ${theme}): the Library on Uncategorized, Undo, its restore held, Tab to Draft email's Copy; the Undo's read takes Draft email back to Work, and Uncategorized's pill takes the keyboard; never on the document`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: WITH_NOTES, settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, surface, theme, WITH_NOTES.length);
        await deleteWorkThenUncategorized(page);
        await tabTo(page, undoButton(page));
        await armTheHold(page, 'categories');

        await page.keyboard.press('Enter');

        // The restore's write held: the Undo's landing, the active filter's pill, and the cards still there
        await expect.poll(() => writeHeld(page)).toBe(true);
        const uncategorized = libraryFilterPill(page, 'Uncategorized');
        await expect(uncategorized).toBeFocused();
        await expect(page.getByTestId('prompt-card')).toHaveCount(2);
        const copy = page.getByRole('button', { name: 'Copy content of Draft email to clipboard', exact: true });
        await tabTo(page, copy);
        await watchTheKeyboard(page);

        await releaseUntilDraftEmailLeaves(page, storage);

        await expect(copy).toHaveCount(0);
        await expect(uncategorized).toBeFocused();
        await expect(uncategorized).toHaveAttribute('aria-checked', 'true');
        expect(await isFocusVisible(uncategorized)).toBe(true);
        await expectNeverOnTheDocument(page, `Draft email's Copy, then Uncategorized's pill as the Undo's read takes the card away (${surface.name}, ${theme})`);
        await shoot(page, `card-left-copy-${surface.name}-${theme}.png`);
      });

      test(`A read that takes the card with the keyboard out of the active filter, after the editor's way back (${surface.name}, ${theme}): the Library on Uncategorized, Draft email's Edit opens the editor, Undo over it, its restore held, Escape; the way back gives the Edit the keyboard, and the Undo's read, which takes Draft email back to Work, gives it to Uncategorized's pill; never on the document`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: WITH_NOTES, settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, surface, theme, WITH_NOTES.length);
        await deleteWorkThenUncategorized(page);
        const edit = page.getByRole('button', { name: 'Edit Draft email', exact: true });
        // The element that opens the editor, which its way back looks for as it closes
        await edit.evaluate((element) => { element.setAttribute('data-opener', ''); });
        await edit.press('Enter');
        const sheet = page.getByTestId('editor-sheet');
        await expect(sheet).toBeVisible();
        await tabTo(page, undoButton(page));
        await armTheHold(page, 'categories');
        await watchTheKeyboard(page);

        // Undo over the editor, its restore held, then Escape on the unchanged editor: its way back
        await page.keyboard.press('Enter');
        await expect.poll(() => writeHeld(page)).toBe(true);
        // Undo's landing over the editor: back into it, so Escape reaches it
        await expect.poll(() => sheet.evaluate((element) => element.contains(document.activeElement))).toBe(true);
        await page.keyboard.press('Escape');
        await expect(sheet).toHaveCount(0);
        const opener = page.locator('[data-opener]');
        await expect(opener).toBeFocused();

        await releaseUntilDraftEmailLeaves(page, storage);

        await expect(opener).toHaveCount(0);
        const uncategorized = libraryFilterPill(page, 'Uncategorized');
        await expect(uncategorized).toBeFocused();
        await expect(uncategorized).toHaveAttribute('aria-checked', 'true');
        expect(await isFocusVisible(uncategorized)).toBe(true);
        await expectNeverOnTheDocument(page, `the editor, Draft email's Edit by its way back, then Uncategorized's pill as the Undo's read takes the card away (${surface.name}, ${theme})`);
        await shoot(page, `card-left-edit-${surface.name}-${theme}.png`);
      });

      // A change that moves the card whose control has the keyboard within the list, without taking it out,
      // leaves the keyboard there: Chrome takes it off the node as React moves it, and React gives it back
      // to that control before the layout effects run, so the handoff to the active pill, which acts only on
      // a keyboard on no element, moves nothing (review of round 2)
      test(`A card moved within the list keeps its control's keyboard (${surface.name}, ${theme}): under All, Alpha, pinned and the oldest, unpinned from the keyboard, its card moves from first to last; its Pin keeps the keyboard and no pill takes it; never on the document`, async ({ page, storage, extensionId }) => {
        const now = Date.now();
        const prompts = [
          createPromptSeed({ id: 'alpha', title: 'Alpha', pinned: true, createdAt: now - 30_000, updatedAt: now - 30_000 }),
          createPromptSeed({ id: 'bravo', title: 'Bravo', createdAt: now - 20_000, updatedAt: now - 10_000 }),
          createPromptSeed({ id: 'charlie', title: 'Charlie', createdAt: now - 20_000, updatedAt: now - 20_000 })
        ];
        await seedLibrary(storage, { categories: CATEGORIES, prompts, settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, surface, theme, prompts.length);
        await expect(libraryFilterPill(page, 'All')).toHaveAttribute('aria-checked', 'true');
        expect(await cardTitles(page)).toEqual(['Alpha', 'Bravo', 'Charlie']);
        const unpin = page.getByRole('button', { name: 'Unpin Alpha', exact: true });
        // The element itself, to find it again once its card has moved
        await unpin.evaluate((element) => { element.setAttribute('data-moved', ''); });
        await tabTo(page, unpin);
        await watchTheMoveAndThePills(page);
        await watchTheKeyboard(page);

        await page.keyboard.press('Enter');

        // Unpinned, the oldest goes last: its card's node moved to the end of the list, the Pin with it
        await expect.poll(() => cardTitles(page)).toEqual(['Bravo', 'Charlie', 'Alpha']);
        const pin = page.locator('[data-moved]');
        await expect(pin).toHaveAttribute('aria-label', 'Pin Alpha');
        const noted = await movesAndPills(page);
        test.info().annotations.push({ type: 'move and pills', description: JSON.stringify({ surface: surface.name, theme, ...noted }) });
        expect(noted?.moves).toBeGreaterThan(0);
        await expect(pin).toBeFocused();
        expect(await isFocusVisible(pin)).toBe(true);
        expect(noted?.pillsFocused).toEqual([]);
        await expectNeverOnTheDocument(page, `Alpha's Pin, its card moved from first to last (${surface.name}, ${theme})`);
        // React gives the moved Pin the keyboard back but keeps the list's scroll; the Library then scrolls
        // the list until the Pin is in view (My-Prompt-Manager-5pz8), with no scroll of the test's own
        await expect.poll(() => pin.evaluate((element) => {
          const list = element.closest('[data-scroll-container]');
          if (list === null) { return false; }
          const box = element.getBoundingClientRect();
          const view = list.getBoundingClientRect();
          return box.top >= view.top && box.bottom <= view.bottom;
        })).toBe(true);
        // The smooth scroll ended, the list at rest five frames, for the screenshot
        await pin.evaluate((element) => new Promise<void>((resolve) => {
          const list = element.closest('[data-scroll-container]');
          let last = list?.scrollTop;
          let still = 0;
          const frame = (): void => {
            still = list?.scrollTop === last ? still + 1 : 0;
            last = list?.scrollTop;
            if (still >= 5) { resolve(); } else { requestAnimationFrame(frame); }
          };
          requestAnimationFrame(frame);
        }));
        await expect(pin).toBeFocused();
        await shoot(page, `card-moved-${surface.name}-${theme}.png`);
      });
    }
  }
});
