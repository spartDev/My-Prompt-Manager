/**
 * E2E: a Prompt deleted from the editor while its write runs (My-Prompt-Manager-y1k1), on the built
 * extension. The deletion's write of the Prompts is held from an init script of the page, armed just before
 * Delete: chrome.storage.local.set waits until the test lets it go, or refuses it as a storage that fails
 * would.
 *
 * - In the Library on Research, Paper summary, its one Prompt, deleted from its editor from the keyboard:
 *   while the write is held, the Library shows the Prompts left, not its loading state
 *   (My-Prompt-Manager-21d9), Research's pill has gone and All is checked with the keyboard, :focus-visible;
 *   the write let go, Paper summary is gone from the storage and All keeps the keyboard.
 * - In Analytics, Code review deleted from the editor opened from the first Most used row: its row has gone
 *   while the write is held, the next row with the keyboard, :focus-visible; the write let go, it stays gone.
 * - The write refused, in the Library on Research: Paper summary's card and Research's pill come back with
 *   "Couldn't delete Prompt", Research checked and with the keyboard again, :focus-visible.
 *
 * An in-page probe, started before Delete in the confirmation, reads at every animation frame and every
 * change of the document from the commit that closes the editor, and never sees the deleted Prompt's card,
 * Research's pill or the Most used row while the write runs nor once it has landed; refused, only with the
 * failure Notification. On main the pill and the row came back in the commit after the one that closes the
 * editor and stayed until the write landed. The probe of tests/e2e/utils/keyboardProbe.ts, started with it,
 * never finds the keyboard on the document.
 *
 * In light, in the popup (400 x 500) and a side panel 320 x 600. Screenshots in
 * PROMPT_DELETION_SCREENSHOTS (test-results/prompt-deletion when unset): library-write-held-<surface>-<theme>.png,
 * analytics-write-held-<surface>-<theme>.png and library-write-refused-<surface>-<theme>.png.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { expect, test } from '../fixtures/extension';
import { LibraryPage } from '../pages/LibraryPage';
import { animationsDone } from '../utils/animations';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { createCategorySeed, createPromptSeed, createUsageEventSeed, seedLibrary, seedUsageHistory } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';
import { analyticsWorkflows } from '../utils/workflows';

const SCREENSHOTS_DIR = process.env.PROMPT_DELETION_SCREENSHOTS ?? 'test-results/prompt-deletion';

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

type Surface = (typeof SURFACES)[number];
type Theme = 'light' | 'dark';

const CATEGORIES = [
  createCategorySeed({ id: 'cat-work', name: 'Work', color: '#3B82F6' }),
  createCategorySeed({ id: 'cat-research', name: 'Research', color: '#F59E0B' })
];

const PROMPTS = [
  createPromptSeed({ id: 'code-review', title: 'Code review', category: 'Work' }),
  createPromptSeed({ id: 'bug-report', title: 'Bug report', category: 'Work' }),
  createPromptSeed({ id: 'paper-summary', title: 'Paper summary', category: 'Research' }),
  createPromptSeed({ id: 'meeting-notes', title: 'Meeting notes', category: 'Uncategorized' })
];

/** Code review used three times, Bug report twice: Most used lists them in that order */
const USAGE = [
  ...Array.from({ length: 3 }, () => createUsageEventSeed({ promptId: 'code-review', platform: 'claude' })),
  ...Array.from({ length: 2 }, () => createUsageEventSeed({ promptId: 'bug-report', platform: 'claude' }))
];

const FAILURE = "Couldn't delete Prompt";

/** What of the deleted Prompt the probe looks for, by name */
const PAPER_SUMMARY = {
  card: '[aria-label="Edit Paper summary"]',
  "Research's pill": '[data-testid="library-filter-category:cat-research"]'
};
const CODE_REVIEW = { 'Most used row': '[aria-label="Code review, 3 uses. Open"]' };

/** What the patch of the page holds: armed or not, the write of the Prompts it waits on, and the ways to settle it */
interface HeldWrite {
  armed: boolean;
  held: boolean;
  release?: () => void;
  refuse?: () => void;
}

/**
 * In the page, before its own scripts: once armed, the next write of the Prompts waits until the test lets
 * it go or refuses it. Armed just before Delete, so it is the deletion's, not one that follows the load
 */
const holdTheNextPromptsWrite = (): void => {
  const state: HeldWrite = { armed: false, held: false };
  (window as Window & { __heldWrite?: HeldWrite }).__heldWrite = state;
  const local = chrome.storage.local;
  const set = local.set.bind(local) as (items: Record<string, unknown>) => Promise<void>;
  (local as unknown as { set: (items: Record<string, unknown>) => Promise<void> }).set = (items) => {
    if (!state.armed || state.held || !Object.keys(items).includes('prompts')) {
      return set(items);
    }
    state.held = true;
    return new Promise((resolve, reject) => {
      state.release = () => { set(items).then(resolve, reject); };
      state.refuse = () => { reject(new Error('Storage unavailable')); };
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

const refuseTheHeldWrite = (page: Page): Promise<void> =>
  page.evaluate(() => { (window as Window & { __heldWrite?: HeldWrite }).__heldWrite?.refuse?.(); });

/** What the probe saw from the commit that closes the editor */
interface Sightings {
  reads: number;
  /** Each time it found the deleted Prompt shown with no failure Notification, the first 20 */
  withoutTheFailure: string[];
  /** How many times it found it shown with the failure Notification */
  withTheFailure: number;
}

/**
 * In the page: from now on, at every animation frame and every change of the document, notes where the
 * deleted Prompt shows, once the editor is closed (its sheet gone, or inert as it leaves): beneath the
 * open editor, all of it is still there
 */
const watchTheDeletedPrompt = (page: Page, selectors: Record<string, string>): Promise<void> =>
  page.evaluate(({ selectors, failure }) => {
    const sightings: Sightings = { reads: 0, withoutTheFailure: [], withTheFailure: 0 };
    (window as Window & { __sightings?: Sightings }).__sightings = sightings;
    const read = (when: string): void => {
      if (document.querySelector('[data-testid="editor-sheet"]:not([inert])') !== null) { return; }
      sightings.reads += 1;
      const withTheFailure = document.querySelector('[data-testid="toast-message"]')?.textContent === failure;
      for (const [name, selector] of Object.entries(selectors)) {
        if (document.querySelector(selector) === null) { continue; }
        if (withTheFailure) {
          sightings.withTheFailure += 1;
        } else if (sightings.withoutTheFailure.length < 20) {
          sightings.withoutTheFailure.push(`${name}, at ${when} at ${String(Math.round(performance.now()))}ms`);
        }
      }
    };
    new MutationObserver(() => { read('a change of the document'); }).observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
    const frame = (): void => {
      read('a frame');
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, { selectors, failure: FAILURE });

const sightings = async (page: Page): Promise<Sightings | undefined> => {
  const seen = await page.evaluate(() => (window as Window & { __sightings?: Sightings }).__sightings);
  test.info().annotations.push({ type: 'the deleted Prompt seen', description: JSON.stringify(seen) });
  return seen;
};

/** Opens the surface in the theme, on the Library */
const openLibrary = async (page: Page, extensionId: string, surface: Surface, theme: Theme): Promise<LibraryPage> => {
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
  if (theme === 'dark') {
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  } else {
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  }
  const library = new LibraryPage(page);
  await library.expectLibraryLoaded();
  return library;
};

/**
 * In the open editor, from the keyboard: Delete prompt, then Delete in its confirmation, the hold of the
 * Prompts' write armed and both probes started before that last press
 */
const deleteFromTheEditor = async (page: Page, selectors: Record<string, string>): Promise<void> => {
  await page.getByRole('button', { name: 'Delete prompt' }).press('Enter');
  const confirm = page.getByRole('button', { name: /^delete$/i });
  await confirm.focus();
  expect(await writeHeld(page), 'a write of the Prompts held before the deletion').toBe(false);
  await armTheHold(page);
  await watchTheDeletedPrompt(page, selectors);
  await watchTheKeyboard(page);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('editor-sheet')).toHaveCount(0);
};

/** In the Library on Research, Paper summary deleted from its editor: held, the write leaves Research's pill gone and All with the keyboard */
const deletePaperSummary = async (page: Page, library: LibraryPage): Promise<Locator> => {
  await library.selectLibraryFilter('Research');
  await expect(library.getPromptCards()).toHaveCount(1);
  await page.getByRole('button', { name: 'Edit Paper summary' }).press('Enter');
  await deleteFromTheEditor(page, PAPER_SUMMARY);

  expect(await writeHeld(page), 'the write of the deletion held').toBe(true);
  // The Prompts left, under All, stay listed while the write runs (My-Prompt-Manager-21d9)
  await expect(library.getPromptCards()).toHaveCount(PROMPTS.length - 1);
  await expect(page.getByText('Loading your prompts...')).toHaveCount(0);
  await expect(library.getLibraryFilterPill('Research')).toHaveCount(0);
  const all = library.getLibraryFilterPill('All');
  await expect(all).toHaveAttribute('aria-checked', 'true');
  await expect(all).toBeFocused();
  expect(await all.evaluate((element) => element.matches(':focus-visible')), 'All matches :focus-visible').toBe(true);
  return all;
};

const expectFocusVisible = async (landing: Locator, name: string): Promise<void> => {
  await expect(landing).toBeFocused();
  expect(await landing.evaluate((element) => element.matches(':focus-visible')), `${name} matches :focus-visible`).toBe(true);
};

const shoot = async (page: Page, name: string): Promise<void> => {
  await animationsDone(page);
  await page.mouse.move(1, 1);
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, name) });
};

test.describe('A Prompt deleted from the editor while its write runs', () => {
  for (const surface of SURFACES) {
    for (const theme of ONE_THEME) {
      test(`in the Library, the last Prompt of the active Category: its pill gone from the editor's close and never back, All with the keyboard (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { theme } });
        await page.addInitScript(holdTheNextPromptsWrite);
        const library = await openLibrary(page, extensionId, surface, theme);

        const all = await deletePaperSummary(page, library);
        await shoot(page, `library-write-held-${surface.name}-${theme}.png`);
        const whileHeld = await sightings(page);
        expect(whileHeld?.reads).toBeGreaterThan(0);
        expect(whileHeld?.withoutTheFailure, 'the deleted Prompt seen while its write is held').toEqual([]);

        await releaseTheHeldWrite(page);

        await expect(page.getByTestId('toast')).toContainText('Prompt deleted');
        await expect(library.getPromptCards()).toHaveCount(PROMPTS.length - 1);
        await expect(library.getLibraryFilterPill('Research')).toHaveCount(0);
        await expect(all).toHaveAttribute('aria-checked', 'true');
        await expectFocusVisible(all, 'All');
        expect((await storage.getPrompts()).map((prompt) => prompt.id)).not.toContain('paper-summary');
        const seen = await sightings(page);
        expect(seen?.reads).toBeGreaterThan(whileHeld?.reads ?? 0);
        expect(seen?.withoutTheFailure, 'the deleted Prompt seen').toEqual([]);
        expect(seen?.withTheFailure).toBe(0);
        await expectNeverOnTheDocument(page, `All, Research's pill gone as the editor closed (${surface.name}, ${theme})`);
      });

      test(`in Analytics, opened from Most used: its row gone from the editor's close and never back, the next row with the keyboard (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { theme } });
        await seedUsageHistory(storage, USAGE);
        await page.addInitScript(holdTheNextPromptsWrite);
        await openLibrary(page, extensionId, surface, theme);
        await analyticsWorkflows.navigateToAnalyticsTab(page);

        await page.getByRole('button', { name: 'Code review, 3 uses. Open' }).press('Enter');
        await deleteFromTheEditor(page, CODE_REVIEW);

        expect(await writeHeld(page), 'the write of the deletion held').toBe(true);
        await expect(page.getByRole('button', { name: 'Code review, 3 uses. Open' })).toHaveCount(0);
        const next = page.getByRole('button', { name: 'Bug report, 2 uses. Open' });
        await expectFocusVisible(next, 'Bug report, 2 uses. Open');
        await shoot(page, `analytics-write-held-${surface.name}-${theme}.png`);
        const whileHeld = await sightings(page);
        expect(whileHeld?.reads).toBeGreaterThan(0);
        expect(whileHeld?.withoutTheFailure, 'the deleted Prompt seen while its write is held').toEqual([]);

        await releaseTheHeldWrite(page);

        await expect(page.getByTestId('toast')).toContainText('Prompt deleted');
        await expect(page.getByRole('button', { name: 'Code review, 3 uses. Open' })).toHaveCount(0);
        await expectFocusVisible(next, 'Bug report, 2 uses. Open');
        expect((await storage.getPrompts()).map((prompt) => prompt.id)).not.toContain('code-review');
        const seen = await sightings(page);
        expect(seen?.reads).toBeGreaterThan(whileHeld?.reads ?? 0);
        expect(seen?.withoutTheFailure, 'the deleted Prompt seen').toEqual([]);
        await expectNeverOnTheDocument(page, `Bug report's row, Code review's gone as the editor closed (${surface.name}, ${theme})`);
      });

      test(`the write refused, in the Library on the active Category: the card and the pill back with the failure Notification, never before it, the pill with the keyboard again (${surface.name}, ${theme})`, async ({ page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Failed to delete prompt', 'the test refuses the held write of the deletion, as a storage that fails');
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { theme } });
        await page.addInitScript(holdTheNextPromptsWrite);
        const library = await openLibrary(page, extensionId, surface, theme);

        await deletePaperSummary(page, library);
        const whileHeld = await sightings(page);
        expect(whileHeld?.withoutTheFailure, 'the deleted Prompt seen while its write is held').toEqual([]);

        await refuseTheHeldWrite(page);

        await expect(page.getByRole('alert')).toContainText(FAILURE);
        const research = library.getLibraryFilterPill('Research');
        await expect(research).toHaveAttribute('aria-checked', 'true');
        await expectFocusVisible(research, 'Research');
        await expect(page.getByRole('button', { name: 'Edit Paper summary' })).toBeVisible();
        expect((await storage.getPrompts()).map((prompt) => prompt.id)).toContain('paper-summary');
        const seen = await sightings(page);
        expect(seen?.withoutTheFailure, 'the deleted Prompt seen without the failure Notification').toEqual([]);
        expect(seen?.withTheFailure).toBeGreaterThan(0);
        await expectNeverOnTheDocument(page, `Research's pill, back with the failure (${surface.name}, ${theme})`);
        await shoot(page, `library-write-refused-${surface.name}-${theme}.png`);
      });
    }
  }
});
