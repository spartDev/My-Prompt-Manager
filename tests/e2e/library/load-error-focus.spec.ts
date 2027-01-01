/**
 * E2E: where the keyboard is after Try again on Error Loading Data (My-Prompt-Manager-ou48, AC1), on
 * the built extension. chrome.storage.local is patched from the page's first script: the next reads of
 * the Prompts reject, as many as the test says, from the opening or once a write the test names has
 * landed; then the reads go through. Each of the four places Try again gives the keyboard:
 *
 * - The Library, at an ordinary opening (a Library with Prompts, no Welcome under way):
 *   - Error Loading Data at the opening leaves the keyboard on no element, as a normal opening does
 *     (My-Prompt-Manager-648m, AC2): the first Tab reaches Try again;
 *   - read failing twice (the opening and the first Try again): Enter on Try again leaves the keyboard
 *     on Try again, its focus ring (focus-primary) drawn whole, read back from the pixels; the screen
 *     never gives way on the way. The next Try again brings the Library, the keyboard on All;
 *   - read failing once: Enter on Try again brings the Library, the keyboard on its active Library
 *     filter, All, drawn as :focus-visible.
 * - The empty Library (no Prompt stored, read failing once): the keyboard on "Write your first prompt".
 * - Another Section: Work deleted from its Category sheet with the keyboard, the read of the Prompts
 *   after the deletion failing. Error Loading Data shows with the keyboard on Try again, its ring drawn
 *   whole (My-Prompt-Manager-648m, AC1); Enter on it brings the Categories back, the keyboard on their
 *   tab, selected.
 * - An Undo of that deletion, from the keyboard (My-Prompt-Manager-zqfe, AC2): in Categories, the read
 *   of the Prompts after the Undo failing, Error Loading Data shows with the keyboard on Try again, its
 *   ring drawn whole; over Error Loading Data (the read after the deletion failing), Try again takes the
 *   keyboard as Undo leaves, and the Category's row as Categories come back with the Undo's read.
 * - The Welcome's exit with Packs (Skip, then Enter on "Add 9 prompts", the read of the Prompts after
 *   the add failing): Error Loading Data shows with the keyboard on Try again, its ring drawn whole
 *   (My-Prompt-Manager-648m, AC1); Enter on it brings the Library, the keyboard on the first card's
 *   Copy. With the Enter on "Add 9 prompts" held, its repeats that reach Try again press nothing.
 * - Review in Analytics' Tidy up, from the keyboard (My-Prompt-Manager-xhtx). Its read held: the
 *   Library shows with the keyboard on the review filter's pill, Never used, :focus-visible, while the
 *   read runs; no pill of the Library filter is disabled or dimmed (opacity 1 through every ancestor);
 *   the read let go, the Never used Prompts listed, the keyboard still on the pill. Its read refused:
 *   Error Loading Data shows with the keyboard on Try again, its ring drawn whole; Enter on it brings
 *   the Library on Never used, the keyboard on its pill. The reads are armed once Review has the
 *   keyboard, so the opening's and Analytics' reads go through.
 * - In each, the document never has the keyboard from the press of Try again on, and in the ones above
 *   from the press of Delete, "Add 9 prompts", Undo or Review on: an in-page probe (tests/e2e/utils/
 *   keyboardProbe.ts) reads document.activeElement at every animation frame and at every change of the
 *   document. The keyboard moves in the commit that shows its control (layout effects of App,
 *   LibraryFilterBar, LibraryView and TabBar). The probe sees a move put back in a passive effect only
 *   when its commit comes from a read that settles: React runs the passive effects of a commit that a
 *   keypress brought before the probe reads. So it catches those of the landings after Try again's
 *   read (LibraryFilterBar's, LibraryView's, TabBar's), and App's at the Welcome's arrival. It does not
 *   catch App's at the Category deleted, nor LibraryFilterBar's at Review, its read held: the pill
 *   takes the keyboard in the commit of the Enter. Review, its read refused, fails with
 *   LibraryFilterBar's passive, but on its Try again leg, the Library coming back as Try again's read
 *   settles, not on Review's. The unit tests read the keyboard at each commit
 *   (src/test/utils/keyboardAtCommits.tsx) and catch every one of those reverts: App.loadError,
 *   App.welcomeExit, App.analytics for Review.
 *
 * - Try again busy (My-Prompt-Manager-p4y9): the read it makes held until the test lets it go, the
 *   button shows the Loading State's spinner and "Trying again...", aria-disabled, the keyboard on it
 *   and its focus ring whole; the read let go, the Library on All, the role=status saying it is back.
 * - Try again whose read fails again at once (the owner's decision on PR #610, RETRY_FAILURE_HOLD_MS):
 *   read from the animation frames from the press, "Trying again..." on every frame for 300 ms, wider
 *   than the idle button and never back to its width before, the keyboard on it at every frame; then
 *   Try again at its idle width, no sooner than 300 ms after the press, and the role=status saying the
 *   read failed again.
 *
 * - A read that ends after a newer one has started (My-Prompt-Manager-7v5k): a Try again's read held
 *   past the 10 s bound, a later Try again bringing the Library back, then the held read refused. The
 *   Library stays, with no Error Loading Data, the role=status still saying it is back and the
 *   keyboard on All, never on the document.
 *
 * - The editor open as a read fails (My-Prompt-Manager-s4jk): Work deleted, then Undo from the editor's room,
 *   its read of the Prompts refused. The editor stays, with what was typed in it, over Draft email and over a
 *   new Prompt (on main Error Loading Data took its place, and Try again brought it back without what was
 *   typed). With Writing picked, Save stores the text there; the editor closes on Error Loading Data with
 *   "Prompt saved", the keyboard on Try again, its ring drawn whole; Enter on it brings the Library, and Edit the
 *   text as saved. With no Category picked, Save keeps Draft email in the Work the Undo gave back, its chip not
 *   yet, and reads the Library again, which works: the editor closes on the Library, Edit with the keyboard.
 *   Discard, from the new Prompt, shows the same screen, nothing stored. The document never has the keyboard,
 *   from the press of Undo to the Library back.
 *
 * Light and dark, popup 400 x 500. Screenshots in LOAD_ERROR_FOCUS_SCREENSHOTS
 * (test-results/load-error-focus when unset): try-again-failed-again-<theme>.png (the keyboard on Try
 * again after a Try again that failed), library-back-<theme>.png (the keyboard on All),
 * try-again-busy-<theme>.png (Try again while it reads), library-kept-after-late-failure-<theme>.png
 * (the Library after the held read was refused), try-again-after-category-deletion-<theme>.png and
 * try-again-after-welcome-exit-<theme>.png (Error Loading Data as the user's action brings it, the
 * keyboard on Try again), review-read-under-way-<theme>.png (the Library while Review's read runs, the
 * keyboard on the Never used pill), try-again-after-review-<theme>.png (Error Loading Data after
 * Review's read was refused, the keyboard on Try again), try-again-after-undo-<theme>.png (Error
 * Loading Data after an Undo's read was refused, the keyboard on Try again), editor-kept-<theme>.png (the
 * editor on what was typed, the read refused under it) and try-again-after-save-<theme>.png (Error Loading
 * Data as that editor closes, its save stored, the keyboard on Try again).
 *
 * The tests that read nothing drawn in the colors of a theme run in light alone (ONE_THEME,
 * tests/e2e/utils/themes.ts), whatever the surfaces above say.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { WELCOME_KEY } from '../../../src/welcome/storage';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { focusRingOf, RING_TOLERANCE, ringSides } from '../utils/focusRing';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOTS_DIR = process.env.LOAD_ERROR_FOCUS_SCREENSHOTS ?? 'test-results/load-error-focus';

const WIDTH = 400;
const HEIGHT = 500;

/** The ring of focus-primary: a 2px outline, 2px off the button */
const PRIMARY_RING = { width: 2, offset: 2 };

const ERROR_TITLE = 'Error Loading Data';
const READ_FAILURE = 'forced: the Prompts could not be read';

const PROMPTS = [
  createPromptSeed({ id: 'draft-email', title: 'Draft email', category: 'Work' }),
  createPromptSeed({ id: 'summarize', title: 'Summarize', category: 'Writing' }),
  createPromptSeed({ id: 'standup', title: 'Standup notes' })
];
const CATEGORIES = [
  createCategorySeed({ id: 'cat-work', name: 'Work', color: '#3B82F6' }),
  createCategorySeed({ id: 'cat-writing', name: 'Writing', color: '#10B981' })
];

/**
 * What the patch of the page records: whether its reads fail yet, how many reads of the Prompts it made
 * fail, and the read it holds, if any, with the way to let it go
 */
interface ReadFailure {
  failing: boolean;
  rejected: number;
  /** When each read was refused, by the page's performance.now() */
  rejectedAt: number[];
  held: boolean;
  release?: () => void;
  /** Ends the held read with a refusal instead (My-Prompt-Manager-7v5k) */
  refuse?: () => void;
}

/**
 * The reads of the Prompts to fail: how many, and from when, the opening, a resolved write carrying
 * `afterWriteOf` (the `afterWrites`-th one, the first when unset), or, `armed`, once the test arms them
 * (armTheReads); with `holdNext`, the read after them waits until the test lets it go
 */
interface ReadsToFail {
  message: string;
  count: number;
  afterWriteOf?: 'prompts' | 'categories';
  afterWrites?: number;
  armed?: boolean;
  holdNext?: boolean;
}

/**
 * In the page, before its own scripts: the next `count` reads of the Prompts reject, from the opening,
 * or once the `afterWrites`-th set carrying `afterWriteOf` has resolved (the Packs added, a Category
 * deleted, the Undo of that deletion). Every other read and write goes through
 */
const failThePromptsReads = ({ message, count, afterWriteOf, afterWrites = 1, armed = false, holdNext = false }: ReadsToFail): void => {
  const state: ReadFailure = { failing: afterWriteOf === undefined && !armed, rejected: 0, rejectedAt: [], held: false };
  let writes = 0;
  (window as Window & { __promptsReads?: ReadFailure }).__promptsReads = state;
  const local = chrome.storage.local;
  const get = local.get.bind(local) as (keys?: unknown) => Promise<Record<string, unknown>>;
  const set = local.set.bind(local) as (items: Record<string, unknown>) => Promise<void>;
  const patched = local as unknown as {
    get: (keys?: unknown) => Promise<Record<string, unknown>>;
    set: (items: Record<string, unknown>) => Promise<void>;
  };
  patched.set = (items) => {
    const written = set(items);
    if (afterWriteOf !== undefined && Object.keys(items).includes(afterWriteOf)) {
      writes += 1;
      if (writes === afterWrites) {
        written.then(() => { state.failing = true; }, () => undefined);
      }
    }
    return written;
  };
  patched.get = (keys) => {
    const names = keys === null || keys === undefined ? [] : Array.isArray(keys) ? keys.map(String) : typeof keys === 'string' ? [keys] : Object.keys(keys);
    if (state.failing && names.includes('prompts') && state.rejected < count) {
      state.rejected += 1;
      state.rejectedAt.push(performance.now());
      return Promise.reject(new Error(message));
    }
    if (state.failing && names.includes('prompts') && holdNext && !state.held) {
      state.held = true;
      return new Promise((resolve, reject) => {
        state.release = () => { get(keys).then(resolve, reject); };
        state.refuse = () => {
          state.rejectedAt.push(performance.now());
          reject(new Error(`${message}, too late`));
        };
      });
    }
    return get(keys);
  };
};

/** From now on, the reads of the Prompts fail (or the next is held) as the patch was told, for a patch made `armed` */
const armTheReads = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const state = (window as Window & { __promptsReads?: ReadFailure }).__promptsReads;
    if (state) { state.failing = true; }
  });

/** Lets go the read of the Prompts the patch holds */
const releaseTheHeldRead = (page: Page): Promise<void> =>
  page.evaluate(() => { (window as Window & { __promptsReads?: ReadFailure }).__promptsReads?.release?.(); });

/** Ends the read of the Prompts the patch holds with a refusal, then waits a few frames and a timer for the page to take it in */
const refuseTheHeldRead = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    (window as Window & { __promptsReads?: ReadFailure }).__promptsReads?.refuse?.();
    for (let frame = 0; frame < 5; frame++) {
      await new Promise((done) => { requestAnimationFrame(done); });
    }
    await new Promise((done) => { setTimeout(done, 200); });
  });

const rejectedReads = (page: Page): Promise<number | undefined> =>
  page.evaluate(() => (window as Window & { __promptsReads?: ReadFailure }).__promptsReads?.rejected);

const refusedAt = (page: Page): Promise<number[] | undefined> =>
  page.evaluate(() => (window as Window & { __promptsReads?: ReadFailure }).__promptsReads?.rejectedAt);

/**
 * How long Try again stays busy after its press when the read fails again: the owner's decision on PR
 * #610, about 300 ms (RETRY_FAILURE_HOLD_MS), written here as the number decided
 */
const FAILURE_HOLD_MS = 300;

/** What one animation frame showed of Try again: when, its label, busy or not, its width, and whether it has the keyboard */
interface TryAgainFrame {
  at: number;
  label: string;
  busy: boolean;
  width: number;
  keyboard: boolean;
}

/** The press of Try again, by the page's performance.now(), its width before, and the frames from the press on */
interface TryAgainFrames {
  idleWidth: number;
  pressedAt?: number;
  frames: TryAgainFrame[];
}

/**
 * In the page, the keyboard on Try again: notes the time of its press (the click Enter makes, caught
 * before the button's own handler), then what each animation frame shows of it for a second, timed
 * when the frame's callback runs, so after any commit the frame paints
 */
const watchTryAgain = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const button = document.activeElement as HTMLButtonElement;
    const watch: TryAgainFrames = { idleWidth: button.getBoundingClientRect().width, frames: [] };
    (window as Window & { __tryAgainFrames?: TryAgainFrames }).__tryAgainFrames = watch;
    window.addEventListener('click', () => { watch.pressedAt = performance.now(); }, { capture: true, once: true });
    const frame = (): void => {
      const now = performance.now();
      if (watch.pressedAt !== undefined) {
        watch.frames.push({
          at: now - watch.pressedAt,
          label: button.textContent ?? '',
          busy: button.getAttribute('aria-disabled') === 'true',
          width: button.getBoundingClientRect().width,
          keyboard: document.activeElement === button
        });
        if (now - watch.pressedAt > 1000) {
          return;
        }
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });

const tryAgainFrames = (page: Page): Promise<TryAgainFrames | undefined> =>
  page.evaluate(() => (window as Window & { __tryAgainFrames?: TryAgainFrames }).__tryAgainFrames);

/** Resolves once every finite animation of the page has ended */
const animationsDone = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.timeline instanceof DocumentTimeline && animation.effect?.getComputedTiming().endTime !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined))
    );
  });

/** Opens the popup at 400 x 500, its reads patched from the first script, and waits for the theme */
const openPopup = async (page: Page, extensionId: string, theme: 'light' | 'dark', reads: ReadsToFail): Promise<void> => {
  await page.addInitScript(failThePromptsReads, reads);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
  if (theme === 'dark') {
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  } else {
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  }
};

/** A keyboard user's way to Error Loading Data's Try again: Tab, from where the keyboard is, until Try again has it */
const tabToTryAgain = async (page: Page): Promise<Locator> => {
  const tryAgain = page.getByRole('button', { name: 'Try again' });
  await expect(tryAgain).toBeVisible();
  for (let presses = 0; presses < 6 && !(await tryAgain.evaluate((element) => element === document.activeElement)); presses++) {
    await page.keyboard.press('Tab');
  }
  await expect(tryAgain).toBeFocused();
  return tryAgain;
};

/** A keyboard user's way to the Notification's Undo: Tab, from where the keyboard is, until Undo has it */
const tabToUndo = async (page: Page): Promise<Locator> => {
  const undo = page.getByTestId('toast').getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeVisible();
  for (let presses = 0; presses < 8 && !(await undo.evaluate((element) => element === document.activeElement)); presses++) {
    await page.keyboard.press('Tab');
  }
  await expect(undo).toBeFocused();
  return undo;
};

/**
 * Analytics, the keyboard on Tidy up's Review of the Never used Prompts, as a keyboard user leaves it:
 * Enter on the Analytics tab, then Review focused. The reads of the patch are armed after it, so the
 * Library's and Analytics' own reads go through and the first read of the Prompts Review makes is the
 * one the patch fails or holds
 */
const focusReview = async (page: Page): Promise<Locator> => {
  await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
  await page.getByTestId('tab-analytics').press('Enter');
  const review = page.getByRole('button', { name: `Review the ${String(PROMPTS.length)} prompts never used` });
  await expect(review).toBeVisible();
  await review.focus();
  await armTheReads(page);
  return review;
};

/** Whether the keyboard is on no element of the page: on the body, as a normal opening leaves it */
const keyboardOnTheDocument = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.activeElement === null || document.activeElement === document.body);

/**
 * Try again with the keyboard, drawn as a keyboard user sees it: :focus-visible, and the ring of
 * focus-primary whole on its four sides, read back from the pixels once the Primary Button's
 * transition-all (200ms) has brought it in and with the pointer off the button
 */
const expectTryAgainRingWhole = async (page: Page, tryAgain: Locator, theme: 'light' | 'dark', when: string): Promise<void> => {
  await expect(tryAgain).toBeFocused();
  expect(await tryAgain.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
  await animationsDone(page);
  await page.mouse.move(2, HEIGHT - 2);
  const ring = await focusRingOf(tryAgain);
  expect({ style: ring.style, width: ring.width, reach: ring.reach }).toEqual({ style: 'solid', width: PRIMARY_RING.width, reach: PRIMARY_RING.width + PRIMARY_RING.offset });
  const sides = await ringSides(page, ring);
  test.info().annotations.push({ type: 'ring', description: JSON.stringify({ theme, when, color: ring.color, sides }) });
  for (const side of sides) {
    expect(side.worst, `the Try again ring's ${side.side} side, ${when}, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
  }
};

test.describe('Error Loading Data: the keyboard after Try again', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const failures of [2, 1] as const) {
      const title = failures === 2
        ? `the Prompts read fails twice (${theme}): Enter on Try again, refused again, leaves the keyboard on Try again with its ring drawn whole; the next Try again brings the Library, the keyboard on All; never on the document`
        : `the Prompts read fails once (${theme}): Enter on Try again brings the Library, the keyboard on its active Library filter, All; never on the document`;
      test(title, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
        await openPopup(page, extensionId, theme, { message: READ_FAILURE, count: failures });

        const heading = page.getByRole('heading', { name: ERROR_TITLE });
        const tryAgain = page.getByRole('button', { name: 'Try again' });
        await expect(heading).toBeVisible();
        await expect(page.getByText(READ_FAILURE)).toBeVisible();
        expect(await rejectedReads(page)).toBe(1);
        // A plain opening: no control had the keyboard, and Error Loading Data leaves it on no element,
        // where a normal opening leaves it (My-Prompt-Manager-648m, AC2)
        await animationsDone(page);
        expect(await keyboardOnTheDocument(page), 'the keyboard on no element at the opening').toBe(true);

        // A keyboard user: Tab to Try again, then Enter
        await page.keyboard.press('Tab');
        await expect(tryAgain).toBeFocused();
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');
        await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });

        if (failures === 2) {
          await expect.poll(() => rejectedReads(page)).toBe(2);
          // Refused again: the screen, its Try again with the keyboard, the ring of focus-primary drawn whole
          await expect(heading).toBeVisible();
          await expect(page.getByTestId('prompt-card')).toHaveCount(0);
          await expectTryAgainRingWhole(page, tryAgain, theme, 'refused again');
          await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `try-again-failed-again-${theme}.png`) });

          await page.keyboard.press('Enter');
        }

        // The Library back: its Prompts, and the keyboard on All, the active Library filter
        await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
        await expect(heading).toHaveCount(0);
        const all = page.getByRole('radio', { name: 'All' });
        await expect(all).toBeFocused();
        await expect(all).toBeChecked();
        expect(await all.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
        expect(await rejectedReads(page)).toBe(failures);

        await expectNeverOnTheDocument(page, `All (${theme}, ${String(failures)} failed reads)`);

        if (failures === 1) {
          await animationsDone(page);
          await page.mouse.move(2, HEIGHT - 2);
          await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `library-back-${theme}.png`) });
        }
      });
    }
  }

  for (const theme of ONE_THEME) {
    test(`the empty Library, its Prompts read failing once (${theme}): Enter on Try again brings it, the keyboard on "Write your first prompt"; never on the document`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: [], settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme, { message: READ_FAILURE, count: 1 });
      await expect(page.getByRole('heading', { name: ERROR_TITLE })).toBeVisible();
      await tabToTryAgain(page);
      await watchTheKeyboard(page);

      await page.keyboard.press('Enter');

      const writeFirst = page.getByTestId('library-empty').getByRole('button', { name: /write your first prompt/i });
      await expect(writeFirst).toBeFocused();
      await expect(page.getByRole('heading', { name: ERROR_TITLE })).toHaveCount(0);
      expect(await writeFirst.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
      expect(await rejectedReads(page)).toBe(1);
      await expectNeverOnTheDocument(page, `Write your first prompt (${theme})`);
    });
  }

  for (const theme of ['light', 'dark'] as const) {
    test(`another Section, a Category deleted from the keyboard, the Prompts read after the deletion failing (${theme}): Error Loading Data shows with the keyboard on Try again, its ring drawn whole; Enter on it brings the Categories back, the keyboard on their tab; never on the document`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme, { message: READ_FAILURE, count: 1, afterWriteOf: 'categories' });
      await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
      // A keyboard user: Enter on the Categories tab, on Work's row, then on Delete in its sheet
      await page.getByTestId('tab-categories').press('Enter');
      await page.getByRole('button', { name: 'Edit category Work', exact: true }).press('Enter');
      const del = page.getByRole('dialog', { name: 'Edit category', exact: true }).getByRole('button', { name: /delete/i });
      await expect(del).toBeVisible();
      await del.focus();
      await watchTheKeyboard(page);

      await page.keyboard.press('Enter');

      // The deletion stored, the read of the Prompts after it refused: Error Loading Data over the
      // Categories. Delete left with them, and Try again has the keyboard (My-Prompt-Manager-648m)
      const tryAgain = page.getByRole('button', { name: 'Try again' });
      await expect(page.getByRole('heading', { name: ERROR_TITLE })).toBeVisible();
      expect(await rejectedReads(page)).toBe(1);
      expect((await storage.getCategories()).map((category) => category.name)).not.toContain('Work');
      await expectTryAgainRingWhole(page, tryAgain, theme, 'after a Category deleted');
      await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `try-again-after-category-deletion-${theme}.png`) });

      await page.keyboard.press('Enter');

      const tab = page.getByRole('tab', { name: 'Categories' });
      await expect(tab).toBeFocused();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('heading', { name: ERROR_TITLE })).toHaveCount(0);
      expect(await tab.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
      expect(await rejectedReads(page)).toBe(1);
      await expectNeverOnTheDocument(page, `Try again, then the Categories tab (${theme})`);
    });

    // My-Prompt-Manager-zqfe, AC2: Undo leaves with its Notification; the keyboard it had lands on the
    // list of Categories, then on the Category's row, which leaves with the screen when the read the
    // Undo starts is refused. On main it was on the document from the press of Undo, and Try again did
    // not take it
    test(`an Undo from the keyboard, in Categories, the Prompts read after it failing (${theme}): Error Loading Data shows with the keyboard on Try again, its ring drawn whole; never on the document`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      // The second write of the Categories is the Undo's, the first the deletion's
      await openPopup(page, extensionId, theme, { message: READ_FAILURE, count: 1, afterWriteOf: 'categories', afterWrites: 2 });
      await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
      await page.getByTestId('tab-categories').press('Enter');
      await page.getByRole('button', { name: 'Edit category Work', exact: true }).press('Enter');
      await page.getByRole('dialog', { name: 'Edit category', exact: true }).getByRole('button', { name: /delete/i }).press('Enter');
      await expect(page.getByTestId('toast')).toContainText('Category deleted');
      const undo = await tabToUndo(page);
      expect(await rejectedReads(page)).toBe(0);
      await watchTheKeyboard(page);

      await undo.press('Enter');

      // The Category back in storage, the read of the Prompts after it refused: Error Loading Data over
      // Categories, Try again with the keyboard (My-Prompt-Manager-648m)
      const tryAgain = page.getByRole('button', { name: 'Try again' });
      await expect(page.getByRole('heading', { name: ERROR_TITLE })).toBeVisible();
      expect(await rejectedReads(page)).toBe(1);
      expect((await storage.getCategories()).map((category) => category.name)).toContain('Work');
      // Shot before the assertions, so a build that leaves the keyboard on the document still shows it
      await animationsDone(page);
      await page.mouse.move(2, HEIGHT - 2);
      await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `try-again-after-undo-${theme}.png`) });
      await expectTryAgainRingWhole(page, tryAgain, theme, 'after an Undo');
      await expectNeverOnTheDocument(page, `Try again, after an Undo whose read failed (${theme})`);
    });
  }

  for (const theme of ONE_THEME) {
    test(`an Undo from the keyboard over Error Loading Data, the Prompts read after the deletion failing (${theme}): Try again takes the keyboard as Undo leaves; the Undo's read takes the screen away, and the Category's row has the keyboard as Categories show; never on the document`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme, { message: READ_FAILURE, count: 1, afterWriteOf: 'categories' });
      await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
      await page.getByTestId('tab-categories').press('Enter');
      await page.getByRole('button', { name: 'Edit category Work', exact: true }).press('Enter');
      await page.getByRole('dialog', { name: 'Edit category', exact: true }).getByRole('button', { name: /delete/i }).press('Enter');
      const tryAgain = page.getByRole('button', { name: 'Try again' });
      await expect(page.getByRole('heading', { name: ERROR_TITLE })).toBeVisible();
      await expect(tryAgain).toBeFocused();
      const undo = await tabToUndo(page);
      await watchTheKeyboard(page);

      await undo.press('Enter');

      const row = page.getByRole('button', { name: 'Edit category Work', exact: true });
      await expect(row).toBeFocused();
      await expect(page.getByRole('heading', { name: ERROR_TITLE })).toHaveCount(0);
      expect(await row.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
      expect(await rejectedReads(page)).toBe(1);
      await expectNeverOnTheDocument(page, `Try again, then Work's row, after an Undo over Error Loading Data (${theme})`);
    });
  }

  for (const theme of ['light', 'dark'] as const) {
    test(`the Welcome's exit with Packs, the Prompts read after the add failing (${theme}): Error Loading Data shows with the keyboard on Try again, its ring drawn whole; Enter on it brings the Library, the keyboard on the first card's Copy; never on the document`, async ({ page, storage, extensionId }) => {
      await storage.seed({ [WELCOME_KEY]: { status: 'pending', step: 0 }, settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme, { message: READ_FAILURE, count: 1, afterWriteOf: 'prompts' });
      await expect(page.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '0');
      await page.getByRole('button', { name: 'Skip' }).click();
      await expect(page.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
      await page.getByTestId('welcome-primary').focus();
      await watchTheKeyboard(page);

      await page.keyboard.press('Enter');

      // The Packs stored, the read of the Prompts after them refused: Error Loading Data. "Add 9 prompts"
      // left with the Welcome, and Try again has the keyboard (My-Prompt-Manager-648m)
      const tryAgain = page.getByRole('button', { name: 'Try again' });
      await expect(page.getByTestId('welcome')).toHaveCount(0);
      await expect(page.getByRole('heading', { name: ERROR_TITLE })).toBeVisible();
      expect(await rejectedReads(page)).toBe(1);
      await expectTryAgainRingWhole(page, tryAgain, theme, 'after the Welcome\'s exit');
      await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `try-again-after-welcome-exit-${theme}.png`) });

      await page.keyboard.press('Enter');

      const firstCard = page.getByTestId('prompt-card').first();
      await expect(firstCard).toBeVisible();
      const copy = firstCard.getByRole('button', { name: /^Copy content of .+ to clipboard$/ });
      await expect(copy).toBeFocused();
      await expect(page.getByRole('heading', { name: ERROR_TITLE })).toHaveCount(0);
      expect(await copy.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
      expect(await rejectedReads(page)).toBe(1);
      await expectNeverOnTheDocument(page, `Try again, then the first card's Copy (${theme})`);
    });
  }

  for (const theme of ONE_THEME) {
    // CodeRabbit on PR #610 (src/App.tsx:568): the Copy asked by the Welcome's exit is still pending at
    // the press, and there is no card left to take the keyboard
    test(`the Welcome's exit with Packs, the Prompts read after the add failing, every Prompt deleted meanwhile from another surface (${theme}): Enter on Try again brings the empty Library, the keyboard on "Write your first prompt"; never on the document`, async ({ page, storage, extensionId }) => {
      await storage.seed({ [WELCOME_KEY]: { status: 'pending', step: 0 }, settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme, { message: READ_FAILURE, count: 1, afterWriteOf: 'prompts' });
      await page.getByRole('button', { name: 'Skip' }).click();
      await expect(page.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
      await page.getByTestId('welcome-primary').press('Enter');
      await expect(page.getByRole('heading', { name: ERROR_TITLE })).toBeVisible();
      expect(await rejectedReads(page)).toBe(1);
      expect(await storage.getPrompts()).not.toHaveLength(0);

      // What another surface's deletions leave in the store: this page is not told
      await storage.seedPrompts([]);
      await tabToTryAgain(page);
      await watchTheKeyboard(page);

      await page.keyboard.press('Enter');

      const writeFirst = page.getByTestId('library-empty').getByRole('button', { name: /write your first prompt/i });
      await expect(writeFirst).toBeFocused();
      await expect(page.getByRole('heading', { name: ERROR_TITLE })).toHaveCount(0);
      expect(await writeFirst.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
      expect(await rejectedReads(page)).toBe(1);
      await expectNeverOnTheDocument(page, `Write your first prompt, the Copy asked (${theme})`);
    });

    // My-Prompt-Manager-xhtx: Review leaves with Analytics and reads the Prompts again. On main the
    // Library filter was disabled during that read, dimmed to 50%, and the keyboard on the document
    test(`Review in Analytics' Tidy up from the keyboard, its read held (${theme}): the Library shows with the keyboard on the review filter's pill, :focus-visible, enabled and at full strength; the read let go, the Never used Prompts listed, the keyboard still on the pill; never on the document`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme, { message: READ_FAILURE, count: 0, armed: true, holdNext: true });
      await focusReview(page);
      await watchTheKeyboard(page);

      await page.keyboard.press('Enter');

      // The Library, Review's read held: the filter bar as the read runs, over the cards the review filter
      // lists from the Prompts read before (My-Prompt-Manager-21d9), shot before any assertion so a build
      // that dims it, or leaves the keyboard on the document, still shows how
      await expect(page.getByRole('radiogroup', { name: 'Library filter' })).toBeVisible();
      await animationsDone(page);
      await page.mouse.move(2, HEIGHT - 2);
      await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `review-read-under-way-${theme}.png`) });
      const pill = page.getByRole('radio', { name: 'Never used' });
      await expect(pill).toBeFocused();
      await expect(pill).toBeChecked();
      expect(await pill.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
      await expect(page.getByText('Loading your prompts...')).toHaveCount(0);
      // Never disabled, never dimmed: its opacity times every ancestor's is 1, as for every pill
      const pills = await page.getByRole('radiogroup', { name: 'Library filter' }).getByRole('radio').evaluateAll((radios) => radios.map((radio) => {
        let opacity = 1;
        for (let element: Element | null = radio; element !== null; element = element.parentElement) {
          opacity *= Number(getComputedStyle(element).opacity);
        }
        return { name: radio.textContent, disabled: (radio as HTMLButtonElement).disabled, opacity };
      }));
      test.info().annotations.push({ type: 'pills while the read runs', description: JSON.stringify({ theme, pills }) });
      expect(pills.filter((radio) => radio.disabled || radio.opacity !== 1)).toEqual([]);
      // The cards the review filter lists from the Prompts read before stay while the read runs, every
      // Prompt here never used (My-Prompt-Manager-21d9). The first one marked, to find the element again
      // once the read has landed. New waits, disabled, while the read runs
      await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
      await page.getByTestId('prompt-card').first().evaluate((card) => { card.setAttribute('data-card-before-the-read', ''); });
      const newPrompt = page.getByTestId('new-prompt-button');
      await expect(newPrompt).toBeDisabled();

      await releaseTheHeldRead(page);

      // The read landed, New ready again: the same cards, the marked one still the same element
      await expect(newPrompt).toBeEnabled();
      await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
      await expect(page.locator('[data-card-before-the-read]')).toHaveCount(1);
      await expect(pill).toBeFocused();
      await expect(pill).toBeChecked();
      await expectNeverOnTheDocument(page, `the Never used pill, Review's read held then let go (${theme})`);
    });
  }

  for (const theme of ['light', 'dark'] as const) {
    test(`Review in Analytics' Tidy up from the keyboard, its read refused (${theme}): Error Loading Data shows with the keyboard on Try again, its ring drawn whole; Enter on it brings the Library on Never used, the keyboard on its pill; never on the document`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme, { message: READ_FAILURE, count: 1, armed: true });
      await focusReview(page);
      await watchTheKeyboard(page);

      await page.keyboard.press('Enter');

      // Review's read refused: Error Loading Data over the Library. The review filter's pill had the
      // keyboard, and leaves with the Library: Try again has it (My-Prompt-Manager-648m)
      const tryAgain = page.getByRole('button', { name: 'Try again' });
      await expect(page.getByRole('heading', { name: ERROR_TITLE })).toBeVisible();
      expect(await rejectedReads(page)).toBe(1);
      // Shot before the assertions, so a build that leaves the keyboard on the document still shows it
      await animationsDone(page);
      await page.mouse.move(2, HEIGHT - 2);
      await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `try-again-after-review-${theme}.png`) });
      await expectTryAgainRingWhole(page, tryAgain, theme, 'after Review');

      await page.keyboard.press('Enter');

      await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
      await expect(page.getByRole('heading', { name: ERROR_TITLE })).toHaveCount(0);
      const pill = page.getByRole('radio', { name: 'Never used' });
      await expect(pill).toBeFocused();
      await expect(pill).toBeChecked();
      expect(await pill.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
      expect(await rejectedReads(page)).toBe(1);
      await expectNeverOnTheDocument(page, `Try again after Review, then the Never used pill (${theme})`);
    });

    test(`Try again busy, its read held (${theme}): the spinner and "Trying again...", aria-disabled, the keyboard on it with its ring whole; the read let go, the Library on All and the role=status says it is back; never on the document`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme, { message: READ_FAILURE, count: 1, holdNext: true });
      await tabToTryAgain(page);
      await watchTheKeyboard(page);

      await page.keyboard.press('Enter');

      // Busy while its read is held: the Loading State, the keyboard kept, its focus ring drawn whole
      const busy = page.getByRole('button', { name: 'Trying again...' });
      await expect(busy).toBeFocused();
      await expect(busy).toHaveAttribute('aria-disabled', 'true');
      // aria-disabled, never the disabled attribute: Chrome takes the keyboard from a disabled button
      expect(await busy.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
      await expect(busy.locator('.animate-spin')).toBeVisible();
      expect(await busy.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
      await expect(page.getByRole('heading', { name: ERROR_TITLE })).toBeVisible();
      await expect(page.getByTestId('load-status')).toHaveText('');
      await animationsDone(page);
      await page.mouse.move(2, HEIGHT - 2);
      const ring = await focusRingOf(busy);
      expect({ style: ring.style, width: ring.width, reach: ring.reach }).toEqual({ style: 'solid', width: PRIMARY_RING.width, reach: PRIMARY_RING.width + PRIMARY_RING.offset });
      const sides = await ringSides(page, ring);
      test.info().annotations.push({ type: 'ring', description: JSON.stringify({ theme, busy: true, color: ring.color, sides }) });
      for (const side of sides) {
        expect(side.worst, `the busy Try again ring's ${side.side} side, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
      }
      await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `try-again-busy-${theme}.png`) });

      await releaseTheHeldRead(page);

      await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
      await expect(page.getByRole('radio', { name: 'All' })).toBeFocused();
      await expect(page.getByTestId('load-status')).toHaveText('Your library is back');
      await expectNeverOnTheDocument(page, `All, after a busy Try again (${theme})`);
    });
  }

  for (const theme of ONE_THEME) {
    // My-Prompt-Manager-7v5k: on main, the held read's refusal brought Error Loading Data back over the
    // Library, the status still saying it was back and the keyboard on the document
    test(`a Try again whose read is held past the bound, a later Try again that brings the Library, then the held read refused (${theme}): the Library stays, no Error Loading Data, the role=status still says it is back, the keyboard on All; never on the document`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme, { message: READ_FAILURE, count: 1, holdNext: true });
      const heading = page.getByRole('heading', { name: ERROR_TITLE });
      const status = page.getByTestId('load-status');
      await tabToTryAgain(page);

      // The press whose read is held: busy, then past RETRY_READ_BOUND_MS (10 s) Try again again
      await page.keyboard.press('Enter');
      await expect(page.getByRole('button', { name: 'Trying again...' })).toBeFocused();
      await expect(status).toHaveText('Still reading your library. You can try again.', { timeout: 15_000 });
      const tryAgain = page.getByRole('button', { name: 'Try again' });
      await expect(tryAgain).toBeFocused();
      await expect(tryAgain).not.toHaveAttribute('aria-disabled');

      // A later press: its read goes through, the Library is back
      await watchTheKeyboard(page);
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
      const all = page.getByRole('radio', { name: 'All' });
      await expect(all).toBeFocused();
      await expect(status).toHaveText('Your library is back');

      // The held read refused, after the newer one: nothing changes
      await refuseTheHeldRead(page);
      expect(await refusedAt(page)).toHaveLength(2);
      await expect(heading).toHaveCount(0);
      await expect(page.getByText(`${READ_FAILURE}, too late`)).toHaveCount(0);
      await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
      await expect(all).toBeFocused();
      await expect(status).toHaveText('Your library is back');
      await expectNeverOnTheDocument(page, `All, the held read refused after a later Try again (${theme})`);

      await animationsDone(page);
      await page.mouse.move(2, HEIGHT - 2);
      await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `library-kept-after-late-failure-${theme}.png`) });
    });

    // The owner's decision on PR #610: a read that fails again within a frame or two still shows the
    // busy state long enough to be seen, where unheld it flashed for one frame
    test(`Try again whose read fails again at once (${theme}): "Trying again..." on every frame for ${String(FAILURE_HOLD_MS)} ms from the press, the keyboard on it, never back to its idle width before; then Try again, and the role=status says so`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      await openPopup(page, extensionId, theme, { message: READ_FAILURE, count: 2 });
      const tryAgain = await tabToTryAgain(page);
      await watchTheKeyboard(page);
      await watchTryAgain(page);

      await page.keyboard.press('Enter');

      await expect(page.getByTestId('load-status')).toHaveText("Still couldn't read your library");
      await expect(tryAgain).toBeFocused();
      await expect(tryAgain).not.toHaveAttribute('aria-disabled');
      await expect(page.getByRole('heading', { name: ERROR_TITLE })).toBeVisible();
      await expect(page.getByTestId('prompt-card')).toHaveCount(0);
      expect(await rejectedReads(page)).toBe(2);
      await expect.poll(async () => (await tryAgainFrames(page))?.frames.at(-1)?.at ?? 0).toBeGreaterThan(1000);

      const watch = await tryAgainFrames(page);
      const pressedAt = watch?.pressedAt ?? Number.NaN;
      const frames = watch?.frames ?? [];
      const idleWidth = watch?.idleWidth ?? Number.NaN;
      const readFailedAt = ((await refusedAt(page))?.[1] ?? Number.NaN) - pressedAt;
      const held = frames.filter((frame) => frame.at < FAILURE_HOLD_MS);
      const firstIdle = frames.find((frame) => !frame.busy);
      const lastBusy = frames.filter((frame) => frame.busy).at(-1);
      const round = (ms: number | undefined): number | undefined => (ms === undefined ? undefined : Math.round(ms * 10) / 10);
      test.info().annotations.push({
        type: 'frames',
        description: JSON.stringify({
          theme,
          idleWidth,
          readFailedAt: round(readFailedAt),
          framesBefore300: held.length,
          busyWidths: [...new Set(held.map((frame) => frame.width))],
          firstBusy: round(frames.find((frame) => frame.busy)?.at),
          lastBusy: round(lastBusy?.at),
          firstIdle: firstIdle === undefined ? undefined : { at: round(firstIdle.at), label: firstIdle.label, width: firstIdle.width }
        })
      });

      // The keyboard on Try again at every frame: Chrome takes it from a disabled button a few frames on
      expect(frames.filter((frame) => !frame.keyboard), 'the frames with the keyboard off Try again').toEqual([]);
      // The read failed well before the hold ends, so what follows is the hold, not a slow read
      expect(readFailedAt).toBeLessThan(FAILURE_HOLD_MS);
      // Busy on every frame before 300 ms, wider than the idle button, never back to it
      expect(held.length).toBeGreaterThan(0);
      expect(held.filter((frame) => !(frame.busy && frame.label === 'Trying again...' && frame.width > idleWidth))).toEqual([]);
      // Then Try again, at its idle width, no sooner than 300 ms after the press
      expect(firstIdle?.at).toBeGreaterThanOrEqual(FAILURE_HOLD_MS);
      expect(firstIdle?.label).toBe('Try again');
      expect(firstIdle?.width).toBeCloseTo(idleWidth, 1);
      await expectNeverOnTheDocument(page, `Try again, its read failing again at once (${theme})`);
    });
  }

  // My-Prompt-Manager-648m: Try again takes the keyboard while the Enter that brought the screen can
  // still be down. Its auto-repeat would read the Library again unasked, as the Copy after the Welcome
  test('the Welcome\'s exit with Enter held, the Prompts read after the add failing: the repeats that reach Try again press nothing; a fresh Enter brings the Library', async ({ page, storage, extensionId }) => {
    await storage.seed({ [WELCOME_KEY]: { status: 'pending', step: 2 }, settings: { ...DEFAULT_SETTINGS, theme: 'light' } });
    await openPopup(page, extensionId, 'light', { message: READ_FAILURE, count: 1, afterWriteOf: 'prompts' });
    const heading = page.getByRole('heading', { name: ERROR_TITLE });
    const tryAgain = page.getByRole('button', { name: 'Try again' });
    await page.getByTestId('welcome-primary').focus();

    // Enter down on "Add 9 prompts", and held: the Packs added, the read after them refused
    await page.keyboard.down('Enter');
    await expect(heading).toBeVisible();
    await expect(tryAgain).toBeFocused();
    // The key's auto-repeat, on Try again now, then the key let go
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter');
    await page.keyboard.up('Enter');
    // Long enough for a read the repeats would have asked to bring the Library back
    await page.waitForTimeout(500);

    await expect(heading).toBeVisible();
    await expect(tryAgain).toBeFocused();
    await expect(tryAgain).not.toHaveAttribute('aria-disabled');
    await expect(page.getByTestId('prompt-card')).toHaveCount(0);
    expect(await rejectedReads(page)).toBe(1);

    await page.keyboard.press('Enter');

    await expect(page.getByTestId('prompt-card').first()).toBeVisible();
    await expect(heading).toHaveCount(0);
  });
});

test.describe('Error Loading Data waits for the editor to close (My-Prompt-Manager-s4jk)', () => {
  const TYPED = 'Write to the team, and keep every word of this.';

  const editorSheet = (page: Page): Locator => page.getByTestId('editor-sheet');
  const field = (page: Page, name: 'Title' | 'Content'): Locator => editorSheet(page).getByRole('textbox', { name, exact: true });

  /** Work deleted from its Category sheet with the keyboard, then the Library, the Notification's Undo still up */
  const deleteWorkThenBackToTheLibrary = async (page: Page): Promise<void> => {
    await page.getByTestId('tab-categories').press('Enter');
    await page.getByRole('button', { name: 'Edit category Work', exact: true }).press('Enter');
    await page.getByRole('dialog', { name: 'Edit category', exact: true }).getByRole('button', { name: /delete/i }).press('Enter');
    await expect(page.getByTestId('toast')).toContainText('Category deleted');
    await page.getByTestId('tab-library').press('Enter');
    await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
  };

  /** Undo in the room under the editor's bar, reached by Shift+Tab from the title: its restore is stored, its read of the Prompts refused */
  const undoWhoseReadIsRefused = async (page: Page, storage: ExtensionStorage): Promise<void> => {
    const undo = page.getByTestId('editor-notification').getByRole('button', { name: 'Undo', exact: true });
    await field(page, 'Title').focus();
    await page.keyboard.press('Shift+Tab');
    await expect(undo).toBeFocused();
    await watchTheKeyboard(page);
    await page.keyboard.press('Enter');
    await expect.poll(() => rejectedReads(page)).toBe(1);
    expect((await storage.getCategories()).map((category) => category.name)).toContain('Work');
    // Time for the screen the refused read brings
    await page.waitForTimeout(300);
  };

  for (const theme of ['light', 'dark'] as const) {
    test(`an Undo from the editor's room, its read of the Prompts refused (${theme}): the editor stays on what was typed; Save, Writing picked, stores it and closes on Error Loading Data, Try again with the keyboard; Enter on it brings the Library, and Edit the text as saved; never on the document`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme } });
      // The second write of the Categories is the Undo's, the first the deletion's
      await openPopup(page, extensionId, theme, { message: READ_FAILURE, count: 1, afterWriteOf: 'categories', afterWrites: 2 });
      await deleteWorkThenBackToTheLibrary(page);
      const edit = page.getByRole('button', { name: 'Edit Draft email', exact: true });
      await edit.press('Enter');
      await field(page, 'Content').fill(TYPED);

      await undoWhoseReadIsRefused(page, storage);

      const error = page.getByRole('heading', { name: ERROR_TITLE });
      await animationsDone(page);
      await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `editor-kept-${theme}.png`) });
      await expect(error).toHaveCount(0);
      await expect(field(page, 'Content')).toHaveValue(TYPED);

      await editorSheet(page).getByRole('radio', { name: 'Writing', exact: true }).press('Enter');
      await editorSheet(page).getByRole('button', { name: 'Save', exact: true }).focus();
      await page.keyboard.press('Enter');

      await expect(error).toBeVisible();
      await expect(editorSheet(page)).toHaveCount(0);
      await expect(page.getByTestId('toast')).toContainText('Prompt saved');
      const stored = (await storage.getPrompts()).find(({ id }) => id === 'draft-email');
      expect(stored).toMatchObject({ title: 'Draft email', content: TYPED, category: 'Writing' });
      await expectTryAgainRingWhole(page, page.getByRole('button', { name: 'Try again' }), theme, 'after a save');
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `try-again-after-save-${theme}.png`) });

      await page.keyboard.press('Enter');

      await expect(page.getByRole('radio', { name: 'All' })).toBeFocused();
      await expect(page.getByTestId('prompt-card').filter({ hasText: 'Draft email' })).toContainText('Writing');
      await expectNeverOnTheDocument(page, `Try again, then All, after a save whose Undo's read failed (${theme})`);
      await edit.press('Enter');
      await expect(field(page, 'Content')).toHaveValue(TYPED);
    });
  }

  test('the same, no Category picked (light): Save keeps Draft email in Work and reads the Library again, which works: the editor closes on the Library, not on Error Loading Data, Edit with the keyboard; never on the document', async ({ page, storage, extensionId }) => {
    await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme: 'light' } });
    await openPopup(page, extensionId, 'light', { message: READ_FAILURE, count: 1, afterWriteOf: 'categories', afterWrites: 2 });
    await deleteWorkThenBackToTheLibrary(page);
    const edit = page.getByRole('button', { name: 'Edit Draft email', exact: true });
    await edit.press('Enter');
    await field(page, 'Content').fill(TYPED);
    await undoWhoseReadIsRefused(page, storage);
    await expect(editorSheet(page).getByRole('radio', { name: DEFAULT_CATEGORY, exact: true })).toBeChecked();

    await editorSheet(page).getByRole('button', { name: 'Save', exact: true }).press('Enter');

    await expect(page.getByTestId('toast')).toContainText('Prompt saved');
    await expect(editorSheet(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: ERROR_TITLE })).toHaveCount(0);
    await expect(edit).toBeFocused();
    await expect(page.getByTestId('prompt-card').filter({ hasText: 'Draft email' })).toContainText('Work');
    expect((await storage.getPrompts()).find(({ id }) => id === 'draft-email')).toMatchObject({ content: TYPED, category: 'Work' });
    await expectNeverOnTheDocument(page, 'Edit, after a save that read the Library again');
  });

  test('the same under a new Prompt (light): what was typed stays; Discard closes on Error Loading Data, Try again with the keyboard, nothing stored; Enter on it brings the Library, no editor over it; never on the document', async ({ page, storage, extensionId }) => {
    await seedLibrary(storage, { categories: CATEGORIES, prompts: PROMPTS, settings: { ...DEFAULT_SETTINGS, theme: 'light' } });
    await openPopup(page, extensionId, 'light', { message: READ_FAILURE, count: 1, afterWriteOf: 'categories', afterWrites: 2 });
    await deleteWorkThenBackToTheLibrary(page);
    await page.getByRole('button', { name: 'Add new prompt', exact: true }).press('Enter');
    await field(page, 'Title').fill('Weekly report');
    await field(page, 'Content').fill(TYPED);

    await undoWhoseReadIsRefused(page, storage);

    const error = page.getByRole('heading', { name: ERROR_TITLE });
    await expect(error).toHaveCount(0);
    await expect(field(page, 'Title')).toHaveValue('Weekly report');
    await expect(field(page, 'Content')).toHaveValue(TYPED);

    await page.keyboard.press('Escape');
    const discard = page.getByRole('button', { name: 'Discard', exact: true });
    await expect(discard).toBeVisible();
    await discard.focus();
    await page.keyboard.press('Enter');

    await expect(error).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeFocused();
    expect((await storage.getPrompts()).map(({ title }) => title)).toEqual(PROMPTS.map(({ title }) => title));

    await page.keyboard.press('Enter');

    await expect(page.getByRole('radio', { name: 'All' })).toBeFocused();
    await expect(page.getByTestId('prompt-card')).toHaveCount(PROMPTS.length);
    await expect(editorSheet(page)).toHaveCount(0);
    await expectNeverOnTheDocument(page, 'Try again, then All, after Discard');
  });
});
