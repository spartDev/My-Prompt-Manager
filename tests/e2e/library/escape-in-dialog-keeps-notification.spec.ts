/**
 * E2E: one Escape, one layer (My-Prompt-Manager-lvsq), on the built extension. The Notification of a deleted
 * Category shows above a Category sheet and the confirmations, and closes on an Escape that reaches the window
 * (ToastContainer). The Escape that closed a dialog from inside it went on to the window, and closed the
 * Notification with it: the Undo of the deletion was lost. The dialog keeps an Escape from inside it
 * (useModalFocus), so it closes alone:
 *
 * - AC1, AC2: Operations deleted from its sheet with the keyboard, the keyboard lands on Research's row; Enter
 *   there opens Research's sheet, the keyboard in its name. Escape closes the sheet, whose way back gives
 *   Research's row the keyboard, and "Category deleted" stays, its Undo with it: an in-page probe reads, after
 *   every change of the document from the Escape on, whether the Notification is on screen, and never finds it
 *   gone (in a side panel under 360px it moves into the Section's room as the sheet closes, taken away and put
 *   back in one commit). Research's sheet opened again, an Escape held there, down twice (Playwright sends the
 *   second as an auto-repeat) then let go, closes it the same: the repeat, from Research's row outside every
 *   dialog, and the key's release leave the Notification. A second Escape, the keyboard on Research's row, closes
 *   the Notification, as with no dialog, and moves nothing; Operations stays deleted.
 * - AC3: the confirmations of the editor, the Notification in the room under its bar. "Discard changes?" on a new
 *   Prompt: Escape on Keep editing closes the confirmation alone, the keyboard back on the title, and the
 *   Notification stays; asked again, an Escape held on Keep editing closes it the same, and its repeat, from the
 *   title, does not ask again. "Delete Prompt" on Summarize: Escape on Cancel closes the confirmation alone, the
 *   keyboard back on Delete prompt, and the Notification stays; asked again, an Escape held on Cancel closes it
 *   the same, and its repeat, from Delete prompt, does not close the editor.
 *
 * An Escape held where the editor or the search field keeps it (My-Prompt-Manager-yvip), outside every dialog:
 * the layer that keeps the Escape holds its repeats back too, until it is let go. They reached the control the
 * Escape gave the keyboard to, or the window, where the Notification closes:
 *
 * - AC1: "Discard changes?" on a new Prompt, Escape held in the title, a title typed: the keydown asks, and the
 *   repeat, from Keep editing, leaves the confirmation open with the keyboard there until the key is let go; it
 *   closed it, the keyboard back in the title. The next Escape closes it alone.
 * - The editor of Summarize, nothing changed, Escape held in its title: the editor closes, the keyboard on
 *   Summarize's Edit, and neither the repeat from there nor the release closes the Notification; the next
 *   Escape does.
 * - AC2: "Draft" in the search field, Escape held: the field clears and keeps the keyboard through the repeat
 *   and the release, and the Notification stays; the repeat found the field empty and let go of the keyboard,
 *   then went on to the window.
 *
 * One Escape where a layer outside every dialog uses it (My-Prompt-Manager-rwsc): the empty search field, which
 * lets go of the keyboard, and a custom site's ⋯ menu in Settings, which closes, its button taking the keyboard
 * back. The Escape went on to the window, and closed the Notification with its Undo in the same press. Each keeps
 * it, and its repeat when it is held; the next Escape closes the Notification. The menu prevents its Escape, so a
 * real popup stays open, the Notification with it, as with a dialog; the empty field leaves its own to the browser,
 * which closes a real popup. Here popup.html is a page in a tab, which no Escape closes: the test reads whether
 * each Escape was prevented (`defaultPrevented`).
 *
 * Popup 400 x 500 and side panel 320 x 600, light and dark. The Notification lasts 6 s: the page's clock is
 * installed before it opens, and its timers stopped from the deletion on (stopPageTimers), let run only for the
 * exit of a sheet or of the editor. Screenshots in ESCAPE_LAYERS_SCREENSHOTS (test-results/escape-layers when
 * unset): escape-sheet-<surface>-<width>-<theme>.png (Research's row with the keyboard, the sheet gone, the
 * Notification still showing), escape-discard-<surface>-<width>-<theme>.png (the editor, its title with the
 * keyboard, the Notification in its room), escape-delete-<surface>-<width>-<theme>.png (the editor of Summarize,
 * Delete prompt with the keyboard, the Notification in its room), and for an Escape held,
 * held-discard-<surface>-<width>-<theme>.png ("Discard changes?" still open, Keep editing with the keyboard),
 * held-close-<surface>-<width>-<theme>.png (the Library, Summarize's Edit with the keyboard, the Notification
 * showing) and held-search-<surface>-<width>-<theme>.png (the search field empty with the keyboard, the
 * Notification showing). For rwsc, escape-search-<surface>-<width>-<theme>.png (the empty search field without the
 * keyboard, the Notification showing) and escape-menu-<surface>-<width>-<theme>.png (the menu closed, its ⋯ button
 * with the keyboard, the Notification showing).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { giveAccessToSites } from '../fixtures/site-access';
import { animationsDone } from '../utils/animations';
import { stopPageTimers } from '../utils/pageClock';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.ESCAPE_LAYERS_SCREENSHOTS ?? 'test-results/escape-layers';

const CATEGORIES = [
  createCategorySeed({ id: 'cat-operations', name: 'Operations', color: '#3B82F6' }),
  createCategorySeed({ id: 'cat-research', name: 'Research', color: '#10B981' }),
  createCategorySeed({ id: 'cat-writing', name: 'Writing', color: '#DB2777' })
];
const PROMPTS = [
  createPromptSeed({ id: 'runbook', title: 'Runbook', category: 'Operations' }),
  createPromptSeed({ id: 'summarize', title: 'Summarize', category: 'Research' }),
  createPromptSeed({ id: 'draft-email', title: 'Draft email', category: 'Writing' })
];

/** Where the extension shows: the popup, or the side panel at its narrowest */
interface Surface {
  name: 'popup' | 'sidepanel';
  width: number;
  height: number;
}

const SURFACES: readonly Surface[] = [
  { name: 'popup', width: 400, height: 500 },
  { name: 'sidepanel', width: 320, height: 600 }
];

/** Opens the surface on its clock, installed first, and waits for the Library in the theme */
const openSurface = async (page: Page, extensionId: string, theme: 'light' | 'dark', surface: Surface): Promise<void> => {
  await page.clock.install();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.name}.html`);
  if (theme === 'dark') {
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  } else {
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  }
  await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
};

/** The row of a Category of the user's, which opens its sheet */
const rowOf = (page: Page, name: string): Locator => page.getByRole('button', { name: `Edit category ${name}`, exact: true });

const undoButton = (page: Page): Locator => page.getByTestId('toast').getByRole('button', { name: 'Undo', exact: true });

/**
 * Operations deleted from its sheet with the keyboard, in Categories: Enter on the Categories tab, on its row,
 * then on Delete. "Category deleted" shows with Undo, Research's row takes the keyboard, and the page's timers
 * stop, so the Notification stays while the test reads it
 */
const deleteOperationsFromTheKeyboard = async (page: Page): Promise<void> => {
  await page.getByTestId('tab-categories').press('Enter');
  await rowOf(page, 'Operations').press('Enter');
  const del = page.getByRole('dialog', { name: 'Edit category', exact: true }).getByRole('button', { name: 'Delete', exact: true });
  await expect(del).toBeVisible();
  await del.press('Enter');
  await expect(page.getByTestId('toast')).toContainText('Category deleted');
  await expect(undoButton(page)).toBeVisible();
  await expect(rowOf(page, 'Research')).toBeFocused();
  await stopPageTimers(page);
};

/** What the probe of the Notification saw: how many changes of the document it read, and which found none */
interface NotificationProbe {
  reads: number;
  missing: number[];
  stop?: () => void;
}

/**
 * In the page, from now on: after every change of the document, whether a Notification saying `message` is on
 * screen; the reads that find none are noted. A Notification that moves to another place in one commit is never
 * found missing
 */
const watchTheNotification = (page: Page, message: string): Promise<void> =>
  page.evaluate((text) => {
    const probe: NotificationProbe = { reads: 0, missing: [] };
    (window as Window & { __notificationProbe?: NotificationProbe }).__notificationProbe = probe;
    const observer = new MutationObserver(() => {
      probe.reads += 1;
      const shown = [...document.querySelectorAll('[data-testid="toast"]')].some((pill) => pill.textContent.includes(text));
      if (!shown) {
        probe.missing.push(probe.reads);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
    probe.stop = () => { observer.disconnect(); };
  }, message);

/** Stops the probe, and expects it to have read some changes of the document and found the Notification at each */
const expectNeverMissing = async (page: Page, label: string): Promise<void> => {
  const probe = await page.evaluate(() => {
    const seen = (window as Window & { __notificationProbe?: NotificationProbe }).__notificationProbe;
    seen?.stop?.();
    return seen === undefined ? undefined : { reads: seen.reads, missing: seen.missing };
  });
  test.info().annotations.push({ type: 'notification', description: JSON.stringify({ label, ...probe }) });
  expect(probe?.reads, `${label}: the changes of the document read`).toBeGreaterThan(0);
  expect(probe?.missing, `${label}: the reads that found the Notification gone`).toEqual([]);
};

/** What the probe of a held Escape's repeat saw: what the repeat did, in the order it did it */
interface RepeatProbe {
  seen: string[];
  stop?: () => void;
}

/**
 * In the page, from now on, what the repeat of an Escape held would do, read after every change of the document:
 * the confirmation titled `title` asked again, or the Prompt editor leaving, its sheet gone or inert for its exit
 */
const watchTheRepeat = (page: Page, title: string): Promise<void> =>
  page.evaluate((text) => {
    const probe: RepeatProbe = { seen: [] };
    (window as Window & { __repeatProbe?: RepeatProbe }).__repeatProbe = probe;
    const note = (what: string): void => {
      if (!probe.seen.includes(what)) {
        probe.seen.push(what);
      }
    };
    const look = (): void => {
      const asked = [...document.querySelectorAll('[role="dialog"]')]
        .some((dialog) => document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')?.textContent.trim() === text);
      if (asked) {
        note(`"${text}" asked again`);
      }
      if (document.querySelector('[data-testid="editor-sheet"]:not([inert])') === null) {
        note('the editor leaving');
      }
    };
    look();
    const observer = new MutationObserver(look);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
    probe.stop = () => { observer.disconnect(); };
  }, title);

/**
 * Long enough for what the repeat would do to show, then stops the probe, and expects it to have seen nothing.
 * The page's timers are stopped: a confirmation asked shows, and the editor turns inert, without them
 */
const expectTheRepeatDidNothing = async (page: Page, label: string): Promise<void> => {
  await page.waitForTimeout(500);
  const seen = await page.evaluate(() => {
    const probe = (window as Window & { __repeatProbe?: RepeatProbe }).__repeatProbe;
    probe?.stop?.();
    return probe?.seen;
  });
  test.info().annotations.push({ type: 'repeat', description: JSON.stringify({ label, seen }) });
  expect(seen, `${label}: what the repeat did`).toEqual([]);
};

/**
 * Escape held down: its keydown, `betweenFirstAndRepeat`, one auto-repeat (Playwright sends a second keydown of a
 * key still down as one), then the key let go
 */
const holdEscape = async (page: Page, betweenFirstAndRepeat: () => Promise<void>): Promise<void> => {
  await page.keyboard.down('Escape');
  await betweenFirstAndRepeat();
  await page.keyboard.down('Escape');
  await page.keyboard.up('Escape');
};

/** What the probe of a confirmation saw: each time it showed, or left once shown, in order */
interface ConfirmationProbe {
  seen: string[];
  stop?: () => void;
}

/**
 * In the page, from now on, read after every change of the document: each time the confirmation titled `title`
 * shows, or leaves once shown
 */
const watchTheConfirmation = (page: Page, title: string): Promise<void> =>
  page.evaluate((text) => {
    const probe: ConfirmationProbe = { seen: [] };
    (window as Window & { __confirmationProbe?: ConfirmationProbe }).__confirmationProbe = probe;
    let shown = false;
    const look = (): void => {
      const now = [...document.querySelectorAll('[role="dialog"]')]
        .some((dialog) => document.getElementById(dialog.getAttribute('aria-labelledby') ?? '')?.textContent.trim() === text);
      if (now !== shown) {
        probe.seen.push(`"${text}" ${now ? 'shown' : 'gone'}`);
        shown = now;
      }
    };
    look();
    const observer = new MutationObserver(look);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
    probe.stop = () => { observer.disconnect(); };
  }, title);

/** Stops the probe of the confirmation, and returns what it saw; in the test's `confirmation` annotation */
const confirmationSeen = async (page: Page, label: string): Promise<string[] | undefined> => {
  const seen = await page.evaluate(() => {
    const probe = (window as Window & { __confirmationProbe?: ConfirmationProbe }).__confirmationProbe;
    probe?.stop?.();
    return probe?.seen;
  });
  test.info().annotations.push({ type: 'confirmation', description: JSON.stringify({ label, seen }) });
  return seen;
};

/** To the Library from the keyboard, from Categories: the tab bar, then its Library tab, the arrow keys selecting */
const toTheLibraryFromTheKeyboard = async (page: Page): Promise<void> => {
  await page.getByTestId('tab-categories').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('tab-library')).toHaveAttribute('aria-selected', 'true');
};

const shoot = async (page: Page, name: string): Promise<void> => {
  await animationsDone(page);
  await page.mouse.move(2, (page.viewportSize()?.height ?? 500) - 2);
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, name) });
};

test.describe('Escape in a dialog under the Notification of a deleted Category: one Escape, one layer (My-Prompt-Manager-lvsq)', () => {
  for (const surface of SURFACES) {
    for (const theme of ['light', 'dark'] as const) {
      const where = `${surface.name} ${String(surface.width)}px, ${theme}`;

      test(`in Research's Category sheet (${where}): Escape closes the sheet alone, Research's row has the keyboard, and "Category deleted" stays with its Undo; a second Escape closes it and moves nothing`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, theme, surface);
        await deleteOperationsFromTheKeyboard(page);
        const research = rowOf(page, 'Research');
        await research.press('Enter');
        const sheet = page.getByRole('dialog', { name: 'Edit category', exact: true });
        const name = sheet.getByRole('textbox', { name: 'Category name', exact: true });
        await expect(name).toBeFocused();
        await expect(name).toHaveValue('Research');
        await watchTheNotification(page, 'Category deleted');

        await page.keyboard.press('Escape');

        // The sheet closes, and its way back gives Research's row the keyboard; its exit runs on the page's timers
        await expect(research).toBeFocused();
        await page.clock.resume();
        await expect(sheet).toHaveCount(0);
        await stopPageTimers(page);
        const notification = page.getByTestId('toast');
        await expect(notification).toContainText('Category deleted');
        await expect(undoButton(page)).toBeVisible();
        await expectNeverMissing(page, `Escape in Research's sheet (${where})`);
        await expect(research).toBeFocused();
        await shoot(page, `escape-sheet-${surface.name}-${String(surface.width)}-${theme}.png`);

        // Held: Research's sheet opened again, Escape closes it on its keydown, then repeats from Research's row,
        // outside every dialog, and is let go. Neither the repeat nor the release closes the Notification
        await research.press('Enter');
        await expect(name).toBeFocused();
        await watchTheNotification(page, 'Category deleted');

        await holdEscape(page, async () => {
          await expect(research).toBeFocused();
        });

        await page.clock.resume();
        await expect(sheet).toHaveCount(0);
        await stopPageTimers(page);
        await expect(notification).toContainText('Category deleted');
        await expect(undoButton(page)).toBeVisible();
        await expectNeverMissing(page, `Escape held in Research's sheet (${where})`);
        await expect(research).toBeFocused();

        // AC2: the next Escape, the keyboard on Research's row, outside every dialog, closes the Notification
        await page.keyboard.press('Escape');

        await expect(notification).toHaveCount(0);
        await expect(research).toBeFocused();
        expect((await storage.getCategories()).map((category) => category.name)).not.toContain('Operations');
      });

      test(`in "Discard changes?" over the editor on a new Prompt (${where}): Escape closes the confirmation alone, the title has the keyboard back, and "Category deleted" stays in the editor's room with its Undo`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, theme, surface);
        await deleteOperationsFromTheKeyboard(page);
        // To the Library from the keyboard: the tab bar, then its Library tab, the arrow keys selecting
        await page.getByTestId('tab-categories').focus();
        await page.keyboard.press('ArrowLeft');
        await expect(page.getByTestId('tab-library')).toHaveAttribute('aria-selected', 'true');
        await page.getByRole('button', { name: 'Add new prompt' }).press('Enter');
        const title = page.getByLabel('Title', { exact: true });
        await expect(title).toBeFocused();
        await page.keyboard.type('My draft');
        const room = page.getByTestId('editor-notification');
        await expect(room.getByTestId('toast')).toContainText('Category deleted');
        // The editor's own Escape asks, and goes no further (PromptEditor): the Notification stays
        await page.keyboard.press('Escape');
        const confirmation = page.getByRole('dialog', { name: 'Discard changes?' });
        const keepEditing = confirmation.getByRole('button', { name: 'Keep editing', exact: true });
        await expect(keepEditing).toBeFocused();
        await watchTheNotification(page, 'Category deleted');

        await page.keyboard.press('Escape');

        await expect(confirmation).toHaveCount(0);
        await expect(title).toBeFocused();
        await expect(title).toHaveValue('My draft');
        await expect(page.getByTestId('editor-sheet')).toHaveCount(1);
        await expect(room.getByTestId('toast')).toContainText('Category deleted');
        await expect(room.getByTestId('toast').getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
        await expectNeverMissing(page, `Escape in "Discard changes?" (${where})`);
        await shoot(page, `escape-discard-${surface.name}-${String(surface.width)}-${theme}.png`);

        // Held: "Discard changes?" asked again, Escape closes it on its keydown, then repeats from the title, which
        // the editor's own Escape would answer by asking again, and is let go
        await page.keyboard.press('Escape');
        await expect(keepEditing).toBeFocused();
        await watchTheNotification(page, 'Category deleted');

        await holdEscape(page, async () => {
          await expect(confirmation).toHaveCount(0);
          await expect(title).toBeFocused();
          await watchTheRepeat(page, 'Discard changes?');
        });

        await expectTheRepeatDidNothing(page, `Escape held in "Discard changes?" (${where})`);
        await expect(confirmation).toHaveCount(0);
        await expect(title).toBeFocused();
        await expect(room.getByTestId('toast')).toContainText('Category deleted');
        await expectNeverMissing(page, `Escape held in "Discard changes?" (${where})`);
      });

      test(`in "Delete Prompt" over the editor of Summarize (${where}): Escape closes the confirmation alone, Delete prompt has the keyboard back, and "Category deleted" stays in the editor's room with its Undo`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, theme, surface);
        await deleteOperationsFromTheKeyboard(page);
        // To the Library from the keyboard: the tab bar, then its Library tab, the arrow keys selecting
        await page.getByTestId('tab-categories').focus();
        await page.keyboard.press('ArrowLeft');
        await expect(page.getByTestId('tab-library')).toHaveAttribute('aria-selected', 'true');
        await page.getByRole('button', { name: 'Edit Summarize', exact: true }).press('Enter');
        const deletePrompt = page.getByRole('button', { name: 'Delete prompt', exact: true });
        await expect(deletePrompt).toBeVisible();
        const room = page.getByTestId('editor-notification');
        await expect(room.getByTestId('toast')).toContainText('Category deleted');
        await deletePrompt.press('Enter');
        const confirmation = page.getByRole('dialog', { name: 'Delete Prompt', exact: true });
        const cancel = confirmation.getByRole('button', { name: 'Cancel', exact: true });
        await expect(cancel).toBeFocused();
        await watchTheNotification(page, 'Category deleted');

        await page.keyboard.press('Escape');

        await expect(confirmation).toHaveCount(0);
        await expect(deletePrompt).toBeFocused();
        await expect(page.getByTestId('editor-sheet')).toHaveCount(1);
        await expect(room.getByTestId('toast')).toContainText('Category deleted');
        await expect(room.getByTestId('toast').getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
        await expectNeverMissing(page, `Escape in "Delete Prompt" (${where})`);
        await shoot(page, `escape-delete-${surface.name}-${String(surface.width)}-${theme}.png`);

        // Held: "Delete Prompt" asked again, Escape closes it on its keydown, then repeats from Delete prompt, which
        // the editor's own Escape would answer by closing the editor, nothing changed, and is let go
        await deletePrompt.press('Enter');
        await expect(cancel).toBeFocused();
        await watchTheNotification(page, 'Category deleted');

        await holdEscape(page, async () => {
          await expect(confirmation).toHaveCount(0);
          await expect(deletePrompt).toBeFocused();
          await watchTheRepeat(page, 'Delete Prompt');
        });

        await expectTheRepeatDidNothing(page, `Escape held in "Delete Prompt" (${where})`);
        await expect(page.getByTestId('editor-sheet')).toHaveCount(1);
        await expect(deletePrompt).toBeFocused();
        await expect(room.getByTestId('toast')).toContainText('Category deleted');
        await expectNeverMissing(page, `Escape held in "Delete Prompt" (${where})`);
        expect((await storage.getPrompts()).map((prompt) => prompt.title)).toContain('Summarize');
      });
    }
  }
});

test.describe('An Escape held where the editor or the search field keeps it, under the Notification of a deleted Category: its repeats reach nothing until it is let go (My-Prompt-Manager-yvip)', () => {
  for (const surface of SURFACES) {
    for (const theme of ['light', 'dark'] as const) {
      const where = `${surface.name} ${String(surface.width)}px, ${theme}`;

      test(`AC1: held in the title of a new Prompt, a title typed (${where}): "Discard changes?" shows once and stays, Keep editing with the keyboard, until the key is let go; the next Escape closes it alone, and "Category deleted" stays`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, theme, surface);
        await deleteOperationsFromTheKeyboard(page);
        await toTheLibraryFromTheKeyboard(page);
        await page.getByRole('button', { name: 'Add new prompt' }).press('Enter');
        const title = page.getByLabel('Title', { exact: true });
        await expect(title).toBeFocused();
        await page.keyboard.type('My draft');
        const room = page.getByTestId('editor-notification');
        await expect(room.getByTestId('toast')).toContainText('Category deleted');
        const confirmation = page.getByRole('dialog', { name: 'Discard changes?' });
        const keepEditing = confirmation.getByRole('button', { name: 'Keep editing', exact: true });
        await watchTheNotification(page, 'Category deleted');
        await watchTheConfirmation(page, 'Discard changes?');

        // The keydown asks; the repeat, from Keep editing, would close the confirmation, the keyboard back in the title
        await holdEscape(page, async () => {
          await expect(keepEditing).toBeFocused();
        });

        // Long enough for the confirmation the repeat would close to leave
        await page.waitForTimeout(500);
        expect(await confirmationSeen(page, `Escape held in the title (${where})`), 'what the confirmation did while Escape was held').toEqual(['"Discard changes?" shown']);
        await expect(confirmation).toHaveCount(1);
        await expect(keepEditing).toBeFocused();
        await expect(room.getByTestId('toast')).toContainText('Category deleted');
        await shoot(page, `held-discard-${surface.name}-${String(surface.width)}-${theme}.png`);

        // Let go, the next Escape is the confirmation's: it closes alone, and the title has the keyboard back
        await page.keyboard.press('Escape');

        await expect(confirmation).toHaveCount(0);
        await expect(title).toBeFocused();
        await expect(title).toHaveValue('My draft');
        await expect(page.getByTestId('editor-sheet')).toHaveCount(1);
        await expect(room.getByTestId('toast').getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
        await expectNeverMissing(page, `Escape held in the title, then Escape in "Discard changes?" (${where})`);
      });

      test(`held in the title of Summarize's editor, nothing changed (${where}): the editor closes, Summarize's Edit has the keyboard, and "Category deleted" stays with its Undo through the repeat and the release; the next Escape closes it`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, theme, surface);
        await deleteOperationsFromTheKeyboard(page);
        await toTheLibraryFromTheKeyboard(page);
        const edit = page.getByRole('button', { name: 'Edit Summarize', exact: true });
        await edit.press('Enter');
        const title = page.getByLabel('Title', { exact: true });
        await expect(title).toHaveValue('Summarize');
        await expect(page.getByTestId('editor-notification').getByTestId('toast')).toContainText('Category deleted');
        await title.focus();
        await watchTheNotification(page, 'Category deleted');

        // The keydown closes the editor, and the Library gives Summarize's Edit the keyboard; the repeat goes from there
        await holdEscape(page, async () => {
          await expect(edit).toBeFocused();
        });

        // The editor's exit runs on the page's timers
        await page.clock.resume();
        await expect(page.getByTestId('editor-sheet')).toHaveCount(0);
        await stopPageTimers(page);
        const notification = page.getByTestId('toast');
        await expect(notification).toContainText('Category deleted');
        await expect(undoButton(page)).toBeVisible();
        await expect(edit).toBeFocused();
        await expectNeverMissing(page, `Escape held in Summarize's editor (${where})`);
        await shoot(page, `held-close-${surface.name}-${String(surface.width)}-${theme}.png`);

        // Let go, the next Escape, the keyboard outside every layer that keeps it, closes the Notification
        await page.keyboard.press('Escape');

        await expect(notification).toHaveCount(0);
        await expect(edit).toBeFocused();
      });

      test(`AC2: held in the search field, "Draft" typed (${where}): the field clears and keeps the keyboard through the repeat and the release, and "Category deleted" stays with its Undo`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, theme, surface);
        await deleteOperationsFromTheKeyboard(page);
        await toTheLibraryFromTheKeyboard(page);
        const search = page.getByRole('searchbox', { name: 'Search prompts', exact: true });
        await search.focus();
        await page.keyboard.type('Draft');
        await expect(search).toHaveValue('Draft');
        const notification = page.getByTestId('toast');
        await expect(notification).toContainText('Category deleted');
        await watchTheNotification(page, 'Category deleted');

        // The keydown clears the field; the repeat would find it empty, let go of the keyboard and reach the window
        await holdEscape(page, async () => {
          await expect(search).toHaveValue('');
          await expect(search).toBeFocused();
        });

        // Long enough for what the repeat would do to show
        await page.waitForTimeout(500);
        await expect(search).toHaveValue('');
        await expect(search).toBeFocused();
        await expect(notification).toContainText('Category deleted');
        await expect(undoButton(page)).toBeVisible();
        await expectNeverMissing(page, `Escape held in the search field (${where})`);
        await shoot(page, `held-search-${surface.name}-${String(surface.width)}-${theme}.png`);
      });
    }
  }
});

/** In the page, from now on: every Escape pressed, its repeats left out, noted before any listener of the page's own handles it */
const noteTheEscapes = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const escapes: KeyboardEvent[] = [];
    (window as Window & { __escapes?: KeyboardEvent[] }).__escapes = escapes;
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !event.repeat) {
        escapes.push(event);
      }
    }, true);
  });

/** For each Escape noted since noteTheEscapes, whether the page prevented it: false leaves it to the browser, which closes a real popup */
const escapesPrevented = (page: Page): Promise<boolean[]> =>
  page.evaluate(() => ((window as Window & { __escapes?: KeyboardEvent[] }).__escapes ?? []).map((event) => event.defaultPrevented));

const keyboardOnTheDocument = (page: Page): Promise<boolean> => page.evaluate(() => document.activeElement === document.body);

test.describe('One Escape in the empty search field or in a ⋯ menu under the Notification of a deleted Category (My-Prompt-Manager-rwsc)', () => {
  for (const surface of SURFACES) {
    for (const theme of ['light', 'dark'] as const) {
      const where = `${surface.name} ${String(surface.width)}px, ${theme}`;

      test(`in the empty search field (${where}): the field lets go of the keyboard and "Category deleted" stays with its Undo, pressed or held; the next Escape closes it`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, theme, surface);
        await deleteOperationsFromTheKeyboard(page);
        await toTheLibraryFromTheKeyboard(page);
        const search = page.getByRole('searchbox', { name: 'Search prompts', exact: true });
        const notification = page.getByTestId('toast');
        await search.focus();
        await expect(search).toHaveValue('');
        await expect(notification).toContainText('Category deleted');
        await noteTheEscapes(page);

        await page.keyboard.press('Escape');

        await expect(search).not.toBeFocused();
        // Long enough for a Notification the Escape had closed to leave
        await page.waitForTimeout(500);
        await expect(notification).toContainText('Category deleted');
        await expect(undoButton(page)).toBeVisible();
        expect(await escapesPrevented(page), 'the Escape, left to the browser').toEqual([false]);
        await shoot(page, `escape-search-${surface.name}-${String(surface.width)}-${theme}.png`);

        // Held: the repeat comes from the document, where the field let go of the keyboard
        await search.focus();
        await holdEscape(page, async () => {
          await expect(search).not.toBeFocused();
        });
        await page.waitForTimeout(500);
        expect(await keyboardOnTheDocument(page)).toBe(true);
        await expect(notification).toContainText('Category deleted');
        await expect(undoButton(page)).toBeVisible();

        // The keyboard outside every layer that keeps it, the next Escape closes the Notification
        await page.keyboard.press('Escape');

        await expect(notification).toHaveCount(0);
      });

      test(`in a custom site's ⋯ menu (${where}): the menu closes alone, its button has the keyboard, and "Category deleted" stays with its Undo, pressed or held; the next Escape closes it`, async ({ context, page, storage, extensionId }) => {
        const wiki = { hostname: 'wiki.example.com', displayName: 'Wiki', enabled: true, dateAdded: Date.UTC(2026, 0, 10, 9) };
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
        await storage.seed({ promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [wiki] } });
        await giveAccessToSites(context, extensionId, [wiki]);
        await openSurface(page, extensionId, theme, surface);
        await deleteOperationsFromTheKeyboard(page);
        await page.getByTestId('tab-settings').press('Enter');
        const button = page.getByRole('button', { name: 'More actions for Wiki', exact: true });
        const menu = page.getByRole('menu', { name: 'Wiki actions' });
        const notification = page.getByTestId('toast');
        await button.press('Enter');
        await expect(menu.getByRole('menuitem', { name: 'Export configuration' })).toBeFocused();
        await expect(notification).toContainText('Category deleted');
        await noteTheEscapes(page);

        await page.keyboard.press('Escape');

        await expect(menu).toHaveCount(0);
        await expect(button).toBeFocused();
        // Long enough for a Notification the Escape had closed to leave
        await page.waitForTimeout(500);
        await expect(notification).toContainText('Category deleted');
        await expect(undoButton(page)).toBeVisible();
        expect(await escapesPrevented(page), 'the Escape, kept from the browser').toEqual([true]);
        await shoot(page, `escape-menu-${surface.name}-${String(surface.width)}-${theme}.png`);

        // Held: the repeat comes from the ⋯ button, which has the keyboard back
        await page.keyboard.press('Enter');
        await expect(menu.getByRole('menuitem', { name: 'Export configuration' })).toBeFocused();
        await holdEscape(page, async () => {
          await expect(button).toBeFocused();
        });
        await page.waitForTimeout(500);
        await expect(menu).toHaveCount(0);
        await expect(notification).toContainText('Category deleted');
        await expect(undoButton(page)).toBeVisible();

        // The menu closed, the next Escape, from its button, closes the Notification
        await page.keyboard.press('Escape');

        await expect(notification).toHaveCount(0);
        await expect(button).toBeFocused();
      });
    }
  }
});
