/**
 * E2E: where the keyboard goes as the Prompt editor closes (My-Prompt-Manager-dfai), on the built
 * extension. The commit that closes the editor makes its sheet inert for the 340 ms of its exit, and
 * Chrome takes the keyboard off an inert control at its next frame: the way back hands it on in that same
 * commit. Before, it ran in a passive effect once the sheet had left, and the keyboard was on the document
 * from the first frame after the press to about 350 ms after it (21 frames).
 *
 * From the keyboard, each in the Library on All:
 * - Delete prompt, then Delete in its confirmation: the card leaves with its Prompt, and All, the active
 *   Library filter's pill, has the keyboard;
 * - Escape, the editor unchanged: the card's Edit that opened it has the keyboard back;
 * - Save, pressed with Enter after an edit, the editor closing once "Saved" has shown: the card's Edit;
 * and in Analytics, Delete prompt on the Prompt opened from the first Most used row: the first row left.
 * Enter held on Cancel: the card's Edit has the keyboard before the key is let go, and the key's repeats
 * do not press it, so the editor does not open again; a fresh Enter on Edit opens it.
 *
 * In each, the probe of tests/e2e/utils/keyboardProbe.ts, started before the last press, reads the
 * keyboard at every animation frame and every change of the document until the sheet has left (and the
 * Notification shows, after Delete and Save), and never finds it on the document. An in-page observer notes where the keyboard is
 * as the sheet turns inert, a microtask after the commit that closes the editor: the landing already has
 * it there. The landing matches :focus-visible.
 *
 * In light, in the popup (400 x 500) and a side panel 320 x 600. Screenshots in
 * EDITOR_WAY_BACK_SCREENSHOTS (test-results/editor-way-back when unset): after-delete-<surface>-<theme>.png,
 * after-escape-<surface>-<theme>.png, after-save-<surface>-<theme>.png,
 * analytics-after-delete-<surface>-<theme>.png and after-held-enter-<surface>-<theme>.png.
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

const SCREENSHOTS_DIR = process.env.EDITOR_WAY_BACK_SCREENSHOTS ?? 'test-results/editor-way-back';

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

type Surface = (typeof SURFACES)[number];
type Theme = 'light' | 'dark';

const CATEGORIES = [createCategorySeed({ id: 'cat-work', name: 'Work', color: '#3B82F6' })];

const PROMPTS = [
  createPromptSeed({ id: 'code-review', title: 'Code review', category: 'Work' }),
  createPromptSeed({ id: 'bug-report', title: 'Bug report', category: 'Work' }),
  createPromptSeed({ id: 'meeting-notes', title: 'Meeting notes', category: 'Uncategorized' })
];

/** Code review used three times, Bug report twice, Meeting notes once: Most used lists them in that order */
const USAGE = [
  ...Array.from({ length: 3 }, () => createUsageEventSeed({ promptId: 'code-review', platform: 'claude' })),
  ...Array.from({ length: 2 }, () => createUsageEventSeed({ promptId: 'bug-report', platform: 'claude' })),
  createUsageEventSeed({ promptId: 'meeting-notes', platform: 'claude' })
];

/** Where the keyboard was as the editor's sheet turned inert */
interface AsTheSheetTurnedInert {
  keyboard: string;
  at: number;
}

/**
 * In the page: notes where the keyboard is the first time the editor's sheet is inert, from the change of
 * the document that makes it so, a microtask after the commit that closes the editor
 */
const noteTheKeyboardAsTheSheetTurnsInert = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const describe = (element: Element | null): string => {
      if (element === null || element === document.body) { return 'the document'; }
      return element.getAttribute('aria-label') ?? element.textContent?.trim() ?? element.tagName;
    };
    const observer = new MutationObserver(() => {
      if (document.querySelector('[data-testid="editor-sheet"][inert]') === null) { return; }
      observer.disconnect();
      (window as Window & { __asTheSheetTurnedInert?: AsTheSheetTurnedInert }).__asTheSheetTurnedInert = {
        keyboard: describe(document.activeElement),
        at: Math.round(performance.now())
      };
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['inert'] });
  });

const keyboardAsTheSheetTurnedInert = (page: Page): Promise<AsTheSheetTurnedInert | undefined> =>
  page.evaluate(() => (window as Window & { __asTheSheetTurnedInert?: AsTheSheetTurnedInert }).__asTheSheetTurnedInert);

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

/** Starts both probes, then makes the press that closes the editor */
const closeTheEditor = async (page: Page, press: () => Promise<void>): Promise<void> => {
  await noteTheKeyboardAsTheSheetTurnsInert(page);
  await watchTheKeyboard(page);
  await press();
};

/**
 * Once the sheet has left and the Notification shows: the landing has the keyboard, :focus-visible, it had
 * it as the sheet turned inert, and the probe never found it on the document on the way
 */
const expectTheLanding = async (page: Page, landing: Locator, name: string, notification: string): Promise<void> => {
  await expect(page.getByTestId('editor-sheet')).toHaveCount(0);
  await expect(page.getByTestId('toast')).toContainText(notification);
  await expectNeverOnTheDocument(page, name);
  const asTheSheetTurnedInert = await keyboardAsTheSheetTurnedInert(page);
  test.info().annotations.push({ type: 'as the sheet turned inert', description: JSON.stringify(asTheSheetTurnedInert) });
  expect(asTheSheetTurnedInert?.keyboard, 'the keyboard as the sheet turned inert').toBe(name);
  await expect(landing).toBeFocused();
  expect(await landing.evaluate((element) => element.matches(':focus-visible')), `${name} matches :focus-visible`).toBe(true);
};

const shoot = async (page: Page, name: string): Promise<void> => {
  await animationsDone(page);
  await page.mouse.move(1, 1);
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, name) });
};

test.describe('The keyboard as the Prompt editor closes', () => {
  for (const surface of SURFACES) {
    for (const theme of ONE_THEME) {
      test(`Delete prompt from the keyboard: All has it from the commit that closes the editor, never on the document (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { theme } });
        const library = await openLibrary(page, extensionId, surface, theme);

        await page.getByRole('button', { name: 'Edit Code review' }).press('Enter');
        await page.getByRole('button', { name: 'Delete prompt' }).press('Enter');
        const confirm = page.getByRole('button', { name: /^delete$/i });
        await confirm.focus();
        await closeTheEditor(page, () => page.keyboard.press('Enter'));

        const all = library.getLibraryFilterPill('All');
        await expectTheLanding(page, all, 'All', 'Prompt deleted');
        await expect(all).toHaveAttribute('aria-checked', 'true');
        await expect(page.getByRole('button', { name: 'Edit Code review' })).toHaveCount(0);
        expect((await storage.getPrompts()).map((prompt) => prompt.id)).not.toContain('code-review');
        await shoot(page, `after-delete-${surface.name}-${theme}.png`);
      });

      test(`Escape, the editor unchanged: the card's Edit has it back from the commit that closes the editor, never on the document (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { theme } });
        await openLibrary(page, extensionId, surface, theme);
        const edit = page.getByRole('button', { name: 'Edit Bug report' });

        await edit.press('Enter');
        await expect(page.getByRole('textbox', { name: 'Content' })).toBeVisible();
        await closeTheEditor(page, () => page.keyboard.press('Escape'));

        await expect(page.getByTestId('editor-sheet')).toHaveCount(0);
        await expectNeverOnTheDocument(page, 'Edit Bug report');
        const asTheSheetTurnedInert = await keyboardAsTheSheetTurnedInert(page);
        test.info().annotations.push({ type: 'as the sheet turned inert', description: JSON.stringify(asTheSheetTurnedInert) });
        expect(asTheSheetTurnedInert?.keyboard, 'the keyboard as the sheet turned inert').toBe('Edit Bug report');
        await expect(edit).toBeFocused();
        expect(await edit.evaluate((element) => element.matches(':focus-visible')), 'Edit Bug report matches :focus-visible').toBe(true);
        await shoot(page, `after-escape-${surface.name}-${theme}.png`);
      });

      test(`Enter held on Cancel: the card's Edit has it, and the key's repeats do not open the editor again; a fresh Enter does (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { theme } });
        await openLibrary(page, extensionId, surface, theme);
        const edit = page.getByRole('button', { name: 'Edit Bug report' });
        await edit.press('Enter');
        const cancel = page.getByRole('button', { name: 'Cancel' });
        await cancel.focus();

        await page.keyboard.down('Enter');
        await expect(edit).toBeFocused();
        // From here, an editor that shows again: a sheet that is not the one leaving, inert
        await page.evaluate(() => {
          const seen = window as Window & { __editorAgain?: boolean };
          const look = (): void => {
            if (document.querySelector('[data-testid="editor-sheet"]:not([inert])') !== null) { seen.__editorAgain = true; }
          };
          seen.__editorAgain = false;
          look();
          new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['inert'] });
        });
        // The key's auto-repeat, on Edit now, then the key let go
        await page.keyboard.down('Enter');
        await page.keyboard.down('Enter');
        await page.keyboard.up('Enter');
        // Long enough for an editor the repeats would have opened to show
        await page.waitForTimeout(500);

        expect(await page.evaluate(() => (window as Window & { __editorAgain?: boolean }).__editorAgain), 'the editor shown again').toBe(false);
        await expect(page.getByTestId('editor-sheet')).toHaveCount(0);
        await expect(edit).toBeFocused();
        expect(await edit.evaluate((element) => element.matches(':focus-visible')), 'Edit Bug report matches :focus-visible').toBe(true);
        await shoot(page, `after-held-enter-${surface.name}-${theme}.png`);

        await page.keyboard.press('Enter');

        await expect(page.getByRole('textbox', { name: 'Content' })).toBeVisible();
      });

      test(`Save after an edit, pressed with Enter: the card's Edit has it back as the editor closes after "Saved", never on the document (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { theme } });
        await openLibrary(page, extensionId, surface, theme);
        const edit = page.getByRole('button', { name: 'Edit Meeting notes' });

        await edit.press('Enter');
        await page.getByRole('textbox', { name: 'Content' }).fill('Decisions, owners, dates.');
        const save = page.getByRole('button', { name: 'Save' });
        await save.focus();
        await closeTheEditor(page, () => page.keyboard.press('Enter'));

        await expectTheLanding(page, edit, 'Edit Meeting notes', 'Prompt saved');
        expect((await storage.getPrompts()).find((prompt) => prompt.id === 'meeting-notes')?.content).toBe('Decisions, owners, dates.');
        await shoot(page, `after-save-${surface.name}-${theme}.png`);
      });

      test(`Delete prompt on a Prompt opened from Most used: the first row left has it from the commit that closes the editor, never on the document (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { theme } });
        await seedUsageHistory(storage, USAGE);
        await openLibrary(page, extensionId, surface, theme);
        await analyticsWorkflows.navigateToAnalyticsTab(page);

        await page.getByRole('button', { name: 'Code review, 3 uses. Open' }).press('Enter');
        await page.getByRole('button', { name: 'Delete prompt' }).press('Enter');
        const confirm = page.getByRole('button', { name: /^delete$/i });
        await confirm.focus();
        await closeTheEditor(page, () => page.keyboard.press('Enter'));

        const next = page.getByRole('button', { name: 'Bug report, 2 uses. Open' });
        await expectTheLanding(page, next, 'Bug report, 2 uses. Open', 'Prompt deleted');
        await expect(page.getByRole('button', { name: 'Code review, 3 uses. Open' })).toHaveCount(0);
        await shoot(page, `analytics-after-delete-${surface.name}-${theme}.png`);
      });
    }
  }
});
