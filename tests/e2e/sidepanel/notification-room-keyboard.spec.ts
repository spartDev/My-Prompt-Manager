/**
 * E2E: the keyboard and a Section's Notification room (My-Prompt-Manager-og9g).
 *
 * A side panel under 360px gives the Notification a room under each Section's header, and Analytics one at
 * every width (My-Prompt-Manager-dmoc). As the room opens it moves the Section's content down, by the
 * pill's height and its spacing (60px or more): the control with the keyboard could leave the Section's
 * scroller, its ring unseen (WCAG 2.4.11). And the room follows the side panel's width: resized across
 * 360px while a Notification shows, the Notification moves between the room and the top of the screen, a
 * new pill, so the keyboard on its Undo fell to the document and its time ran on.
 *
 * - AC1, side panel 320 and 340 x 600, light and dark: Enter on the lowest whole Copy of the Library, from
 *   the keyboard (:focus-visible); the room opens for "Prompt copied", and the list scrolls, smoothly
 *   (more than one position), until the Copy's ring is whole inside it again. Red on main after #856, where
 *   the Copy went 28px past the list at 340px.
 * - AC2: a click of the pointer on that Copy, which the keyboard did not reach, leaves the list where it is.
 * - AC3: under reduced motion, the list goes there in one step (one position).
 * - The Category row that takes a deleted Category's place, the deletion made from the keyboard, at 320px:
 *   its ring whole inside the list once the room has opened.
 * - Review og9g r3, side panel 320 x 600, light and dark: ten Categories, their list scrolled to its end, the
 *   last deleted from the keyboard, Enter on Undo, the restore refused, the storage being full: the room grows for the
 *   refusal, the keyboard on the list's card, taller than the scroller, and the list stays where it is. Red in
 *   round 3, where it scrolled up to the top of the card, as main never did.
 * - CodeRabbit and Copilot on #864, side panel 320 x 600, light and dark: the clipboard refuses Share, then Copy, on
 *   the lowest whole card, its title long: "Couldn't share Prompt" opens the room, and "Couldn't copy Prompt", taller,
 *   grows it in the same frame, or while the list still scrolls for the first: the Copy's ring ends whole inside
 *   the list. Red on a7690c71, where the second scroll replaced the first and the Copy stayed cut.
 * - AC5, side panel, light and dark: the keyboard on the Undo of "Category deleted", the side panel resized
 *   from 340 to 400px, from 400 to 340px, and from 400 to 320px: the Notification moves to its place for the new width, and
 *   Undo, in it, has the keyboard (:focus-visible), never the document in between; its time stays held:
 *   the Notification still shows a second past its 6s counted from the resize, and runs out the rest once
 *   the keyboard leaves it. Red on main after #856: the keyboard fell to the document, and the
 *   Notification left within its 6s.
 * - Review og9g r1, side panel 400 and 340 x 600, light and dark: Cmd/Ctrl+K from Undo in the Analytics
 *   tab's room moves the Notification (floating at 400px, into the Library's room at 340px) and gives the
 *   Library's search the keyboard: the Notification runs out its time. Red in round 0 at 400px, where it
 *   stayed for good.
 * - Copilot on #864, side panel 320 x 400, light and dark: Cmd/Ctrl+S from the Prompt editor's Content, its
 *   top cut by the editor's scroller: the leaving editor does not scroll as the Library's room opens. Red on
 *   round 2, where the room scrolled the editor's scroller 24px to the Content's ring.
 *
 * Screenshots in NOTIFICATION_ROOM_KEYBOARD_SCREENSHOTS (test-results/notification-room-keyboard when
 * unset): copy-<width>-<theme>.png, the Copy with the keyboard once the list has scrolled, the pill in its
 * room; category-row-320-<theme>.png; undo-refused-320-<theme>.png, the list still at its end under the refusal;
 * copy-refused-320-<theme>.png, the Copy with the keyboard once the room has grown twice; undo-<from>-to-<to>-<theme>.png, Undo with the keyboard after the
 * resize; save-from-content-320x400-<theme>.png, Edit Alpha with the keyboard, "Prompt saved" in the room.
 *
 * The tests that read nothing drawn in the colors of a theme run in light alone (ONE_THEME,
 * tests/e2e/utils/themes.ts), whatever the surfaces above say.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { expect, test } from '../fixtures/extension';
import { CategoryManagerPage } from '../pages/CategoryManagerPage';
import { animationsDone } from '../utils/animations';
import { readWhileHovering } from '../utils/hover';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { CLOCK_TOLERANCE_MS, pageNow } from '../utils/pageClock';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';
import { backgroundWorker, FILLER_KEY } from '../utils/storageFiller';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOTS_DIR = process.env.NOTIFICATION_ROOM_KEYBOARD_SCREENSHOTS ?? 'test-results/notification-room-keyboard';

const HEIGHT = 600;
const NARROW_WIDTHS = [320, 340] as const;
const THEMES = ['light', 'dark'] as const;
type Theme = (typeof THEMES)[number];

/** How long the Notification of a Category's deletion stays, its Undo with it (App's UNDO_DURATION_MS) */
const UNDO_DURATION_MS = 6000;

const LONG = 'a Prompt long enough to fill the two lines of its card\'s preview, so that eight of them make the list scroll.';
const TITLES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel'] as const;

/** Eight Prompts, the newest first, so the Library's list scrolls */
const eightPrompts = () => {
  const now = Date.now();
  return TITLES.map((title, position) => createPromptSeed({
    id: title.toLowerCase(),
    title,
    category: 'Uncategorized',
    content: `${title}: ${LONG}`,
    createdAt: now - 60_000 - position * 1_000,
    updatedAt: now - 60_000 - position * 1_000
  }));
};

/** Categories enough for their list to scroll at 320 x 600 */
const CATEGORY_NAMES = ['Product', 'Research', 'Design', 'Marketing', 'Sales', 'Support', 'Legal', 'Finance', 'People', 'Travel'] as const;
const CATEGORIES = CATEGORY_NAMES.map((name, index) => createCategorySeed({ id: `category-${String(index)}`, name, color: '#7C3AED' }));

/** The Section's scroller: its content under the header and the room */
const scroller = (page: Page): Locator => page.getByTestId('section').locator('[data-scroll-container]');

const openSidePanel = async (page: Page, extensionId: string, width: number, theme: Theme, reducedMotion: 'reduce' | 'no-preference' = 'no-preference'): Promise<void> => {
  await page.emulateMedia({ reducedMotion });
  await page.setViewportSize({ width, height: HEIGHT });
  await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
  if (theme === 'dark') {
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  } else {
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  }
};

/** Presses `key` (Tab or Shift+Tab), from where the keyboard is, until `target` has it */
const keyboardTo = async (page: Page, target: Locator, key: 'Tab' | 'Shift+Tab' = 'Tab'): Promise<void> => {
  for (let presses = 0; presses < 60 && !(await target.evaluate((element) => element === document.activeElement)); presses++) {
    await page.keyboard.press(key);
  }
  await expect(target).toBeFocused();
};

const isFocusVisible = (locator: Locator): Promise<boolean> => locator.evaluate((element) => element.matches(':focus-visible'));

/** Where the ring of `control` lies in its scroller: its width past the box (outline and offset), and its room to the scroller's top and bottom, negative past them */
interface RingInTheScroller {
  ring: number;
  top: number;
  bottom: number;
}

const ringInTheScroller = (control: Locator): Promise<RingInTheScroller> =>
  control.evaluate((element) => {
    const view = element.closest('[data-scroll-container]');
    if (view === null) { throw new Error('No scroller around the control'); }
    const style = getComputedStyle(element);
    const ring = style.outlineStyle === 'none' ? 0 : Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset);
    const box = element.getBoundingClientRect();
    const area = view.getBoundingClientRect();
    return { ring, top: box.top - ring - area.top, bottom: area.bottom - (box.bottom + ring) };
  });

const expectRingInView = (where: RingInTheScroller, label: string): void => {
  expect(where.top, `${label}: its ring's room to the top of the scroller (${JSON.stringify(where)})`).toBeGreaterThanOrEqual(0);
  expect(where.bottom, `${label}: its ring's room to the bottom of the scroller (${JSON.stringify(where)})`).toBeGreaterThanOrEqual(0);
};

/** In the page: from now on, notes the scroller's position at each of its scroll events */
const watchTheScroll = (page: Page): Promise<number> =>
  scroller(page).evaluate((element) => {
    const seen: number[] = [];
    (window as Window & { __scrollSeen?: number[] }).__scrollSeen = seen;
    element.addEventListener('scroll', () => { seen.push(element.scrollTop); });
    return element.scrollTop;
  });

const scrollSeen = async (page: Page): Promise<number[]> =>
  (await page.evaluate(() => (window as Window & { __scrollSeen?: number[] }).__scrollSeen)) ?? [];

/** Resolves once the scroller has not moved for a few frames: a smooth scroll has ended */
const scrollSettled = (page: Page): Promise<void> =>
  scroller(page).evaluate((element) => new Promise<void>((resolve) => {
    let last = element.scrollTop;
    let still = 0;
    const frame = (): void => {
      still = element.scrollTop === last ? still + 1 : 0;
      last = element.scrollTop;
      if (still >= 8) { resolve(); } else { requestAnimationFrame(frame); }
    };
    requestAnimationFrame(frame);
  }));

/** The Copy of the fourth card, below the list's first screen at 320 and 340 x 600 */
const fourthCopy = (page: Page): Locator => page.getByRole('button', { name: `Copy content of ${TITLES[3]} to clipboard`, exact: true });

/**
 * The room left between the Copy's ring and the list's bottom: less than any Notification's room (48px
 * and more), so the room opening pushes the Copy out, as the ticket measured it at 340px (23px)
 */
const ROOM_BELOW_COPY = 10;

/**
 * Scrolls the list, as the user would, until the ring of `copy` (2px outline, 1px out) ends ROOM_BELOW_COPY
 * px above the list's bottom: the lowest whole Copy of the list, the next card's below the bottom
 */
const lowestWholeCopy = async (page: Page, copy: Locator): Promise<void> => {
  // The ring as it is drawn with the keyboard on the Copy, whether it has it yet or not
  const roomBelow = (): Promise<number> => copy.evaluate((element) => {
    const view = element.closest('[data-scroll-container]');
    if (view === null) { throw new Error('No list around the Copy'); }
    return view.getBoundingClientRect().bottom - (element.getBoundingClientRect().bottom + 3);
  });
  const below = await roomBelow();
  // Less room below the Copy: the list scrolls back up by the room it has to spare
  await scroller(page).evaluate((view, by) => { view.scrollTop -= by; }, below - ROOM_BELOW_COPY);
  // Its scroll event comes at a later frame: past it, before any watch of the list's scroll starts (under
  // load, it came after, and a click that moved nothing read as a scroll)
  await scrollSettled(page);
  const after = await roomBelow();
  // Within a pixel: the list scrolls by whole pixels, the cards lie on fractions of one
  expect(Math.abs(after - ROOM_BELOW_COPY), `the Copy's ring, ${String(ROOM_BELOW_COPY)}px above the list's bottom (${String(after)})`).toBeLessThanOrEqual(1);
  const lower = await scroller(page).evaluate((view) => {
    const area = view.getBoundingClientRect();
    return Array.from(view.querySelectorAll<HTMLElement>('button[aria-label^="Copy content of "]'))
      .filter((other) => other.getBoundingClientRect().top >= area.top && other.getBoundingClientRect().bottom + 3 <= area.bottom)
      .map((other) => other.getAttribute('aria-label'))
      .at(-1);
  });
  expect(lower, 'the lowest whole Copy of the list').toBe(await copy.getAttribute('aria-label'));
};

/** "Prompt copied" in the room under the Library's title */
const expectCopiedInTheRoom = async (page: Page): Promise<Locator> => {
  const pill = page.getByTestId('section-notification').getByTestId('toast');
  await expect(pill.getByText('Prompt copied', { exact: true })).toBeVisible();
  return pill;
};

const shoot = async (page: Page, name: string, pill?: Locator): Promise<void> => {
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  const file = path.join(SCREENSHOTS_DIR, name);
  if (pill === undefined) {
    await animationsDone(page);
    await page.screenshot({ path: file });
    return;
  }
  // With the pointer on the pill, which holds its time while the screen is shot
  await readWhileHovering(pill, async () => {
    await animationsDone(page);
    await page.screenshot({ path: file });
    return true;
  }).toBe(true);
};

test.describe('The control with the keyboard as the Notification room opens (side panel under 360px)', () => {
  for (const width of NARROW_WIDTHS) {
    for (const theme of THEMES) {
      test(`AC1: Enter on the lowest whole Copy, the room opens, the list scrolls until the Copy's ring is whole inside it (sidepanel ${String(width)} x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: eightPrompts(), settings: { theme } });
        await openSidePanel(page, extensionId, width, theme);
        await expect(page.getByTestId('prompt-card')).toHaveCount(TITLES.length);
        await animationsDone(page);

        const copy = fourthCopy(page);
        await keyboardTo(page, copy);
        expect(await isFocusVisible(copy), 'the Copy, reached with Tab, :focus-visible').toBe(true);
        await lowestWholeCopy(page, copy);
        const start = await watchTheScroll(page);

        await page.keyboard.press('Enter');
        const pill = await expectCopiedInTheRoom(page);
        await scrollSettled(page);

        await expect(copy).toBeFocused();
        const where = await ringInTheScroller(copy);
        const seen = await scrollSeen(page);
        test.info().annotations.push({ type: 'scroll', description: JSON.stringify({ start, seen, where }) });
        expectRingInView(where, 'the Copy once the room has opened');
        expect(new Set(seen.filter((top) => top !== start)).size, 'the list, scrolled smoothly: more than one position').toBeGreaterThan(1);
        await shoot(page, `copy-${String(width)}-${theme}.png`, pill);
      });
    }

    test(`AC2: a click of the pointer on the lowest whole Copy leaves the list where it is (sidepanel ${String(width)} x ${String(HEIGHT)})`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { prompts: eightPrompts(), settings: { theme: 'light' } });
      await openSidePanel(page, extensionId, width, 'light');
      await expect(page.getByTestId('prompt-card')).toHaveCount(TITLES.length);
      await animationsDone(page);

      const copy = fourthCopy(page);
      await lowestWholeCopy(page, copy);
      const start = await watchTheScroll(page);
      // Clicked through page.mouse: locator.click() scrolls its target into view first
      const box = await copy.boundingBox();
      if (box === null) { throw new Error('The Copy is not on screen'); }
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect(copy).toBeFocused();
      expect(await isFocusVisible(copy), 'the Copy, clicked, not :focus-visible').toBe(false);
      await expectCopiedInTheRoom(page);
      // Long enough for a smooth scroll to have started and ended
      await page.waitForTimeout(800);

      expect(await scroller(page).evaluate((element) => element.scrollTop), 'the list, where the user left it').toBe(start);
      expect(await scrollSeen(page), 'no scroll of the list').toEqual([]);
    });

    test(`AC3: under reduced motion, the list goes to the Copy in one step (sidepanel ${String(width)} x ${String(HEIGHT)})`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { prompts: eightPrompts(), settings: { theme: 'light' } });
      await openSidePanel(page, extensionId, width, 'light', 'reduce');
      await expect(page.getByTestId('prompt-card')).toHaveCount(TITLES.length);
      await animationsDone(page);

      const copy = fourthCopy(page);
      await keyboardTo(page, copy);
      expect(await isFocusVisible(copy)).toBe(true);
      await lowestWholeCopy(page, copy);
      const start = await watchTheScroll(page);

      await page.keyboard.press('Enter');
      await expectCopiedInTheRoom(page);
      await scrollSettled(page);

      const where = await ringInTheScroller(copy);
      const seen = await scrollSeen(page);
      test.info().annotations.push({ type: 'scroll', description: JSON.stringify({ start, seen, where }) });
      expectRingInView(where, 'the Copy once the room has opened');
      expect(new Set(seen.filter((top) => top !== start)).size, 'the list, gone there in one step: one position').toBe(1);
    });
  }

  for (const theme of THEMES) {
    test(`the Category row that takes a deleted Category's place keeps its ring inside the list as the room opens (sidepanel 320 x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { prompts: [createPromptSeed({ id: 'one', title: 'One', category: 'Uncategorized' })], categories: CATEGORIES, settings: { theme } });
      await openSidePanel(page, extensionId, 320, theme);
      const categories = new CategoryManagerPage(page);
      await categories.openFromLibrary();
      await animationsDone(page);

      // The lowest row whole inside the list, deleted from the keyboard: the row after it takes its place
      const rows = await scroller(page).evaluate((view) => {
        const area = view.getBoundingClientRect();
        return Array.from(view.querySelectorAll<HTMLElement>('button[data-testid="category-row"]'))
          .filter((row) => { const box = row.getBoundingClientRect(); return box.top >= area.top && box.bottom <= area.bottom; })
          .map((row) => row.dataset.categoryName ?? '');
      });
      const deleted = rows.at(-1) ?? '';
      const next = CATEGORY_NAMES[CATEGORY_NAMES.indexOf(deleted as (typeof CATEGORY_NAMES)[number]) + 1];
      expect(next, `a Category after ${deleted}`).toBeDefined();
      const row = categories.getCategoryRow(deleted);
      await keyboardTo(page, row);
      await page.keyboard.press('Enter');
      await expect(categories.getEditSheet()).toBeVisible();
      await keyboardTo(page, categories.getSheetDeleteButton());
      await page.keyboard.press('Enter');

      const pill = page.getByTestId('section-notification').getByTestId('toast');
      await expect(pill.getByText('Category deleted', { exact: true })).toBeVisible();
      await categories.expectSheetClosed();
      const nextRow = categories.getCategoryRow(next ?? '');
      await expect(nextRow).toBeFocused();
      await scrollSettled(page);

      expect(await isFocusVisible(nextRow), 'the row, :focus-visible').toBe(true);
      const where = await ringInTheScroller(nextRow);
      test.info().annotations.push({ type: 'ring', description: JSON.stringify({ deleted, next, where }) });
      expectRingInView(where, `the row of ${next ?? ''} once the room has opened`);
      await shoot(page, `category-row-320-${theme}.png`, pill);
    });
  }

  for (const theme of THEMES) {
    test(`Undo of the last Category refused, the list at its end: the room grows and the list stays where it is (sidepanel 320 x ${String(HEIGHT)}, ${theme})`, async ({ page, context, storage, extensionId }) => {
      await seedLibrary(storage, { prompts: [createPromptSeed({ id: 'one', title: 'One', category: 'Uncategorized' })], categories: CATEGORIES, settings: { theme } });
      await openSidePanel(page, extensionId, 320, theme);
      const categories = new CategoryManagerPage(page);
      await categories.openFromLibrary();
      await animationsDone(page);
      // The pointer far from the Notification, whose time it would hold
      await page.mouse.move(2, HEIGHT / 2);

      // The last Category deleted from the keyboard, the list at its end
      await keyboardTo(page, categories.getCategoryRow(CATEGORY_NAMES[CATEGORY_NAMES.length - 1]));
      await page.keyboard.press('Enter');
      await expect(categories.getEditSheet()).toBeVisible();
      await keyboardTo(page, categories.getSheetDeleteButton());
      await page.keyboard.press('Enter');
      const pill = page.getByTestId('section-notification').getByTestId('toast');
      await expect(pill.getByText('Category deleted', { exact: true })).toBeVisible();
      await categories.expectSheetClosed();

      // Undo, which holds its Notification's time while it has the keyboard. No byte left in the storage for the
      // Category to come back: Chrome refuses the write, which the extension does not check (restoreCategory)
      const undo = pill.getByRole('button', { name: 'Undo' });
      await keyboardTo(page, undo, 'Shift+Tab');
      const free = await (await backgroundWorker(context)).evaluate(async (key) => {
        const local = chrome.storage.local;
        await local.set({ [key]: 'x'.repeat(local.QUOTA_BYTES - (await local.getBytesInUse(null)) - key.length - 2) });
        return local.QUOTA_BYTES - (await local.getBytesInUse(null));
      }, FILLER_KEY);
      expect(free, 'the storage, full to the byte').toBe(0);
      await scroller(page).evaluate((view) => { view.scrollTop = view.scrollHeight; });
      await scrollSettled(page);
      const room = page.getByTestId('section-notification');
      const roomBefore = await room.evaluate((slot) => slot.getBoundingClientRect().height);
      const start = await watchTheScroll(page);
      expect(start, 'the list, scrolled to its end').toBeGreaterThan(0);
      await page.keyboard.press('Enter');

      await expect(pill.getByText("Couldn't restore Category", { exact: true })).toBeVisible();
      // The keyboard on the list's card, taller than the scroller, its top scrolled out of it
      const card = page.getByRole('region', { name: 'Your Categories' });
      await expect(card).toBeFocused();
      expect(await isFocusVisible(card), 'the card, :focus-visible').toBe(true);
      const cut = await ringInTheScroller(card);
      // Long enough for a smooth scroll to have started and ended
      await page.waitForTimeout(800);

      const roomAfter = await room.evaluate((slot) => slot.getBoundingClientRect().height);
      const seen = await scrollSeen(page);
      test.info().annotations.push({ type: 'scroll', description: JSON.stringify({ start, seen, roomBefore, roomAfter, cut }) });
      expect(roomAfter, 'the room, grown for the refusal').toBeGreaterThan(roomBefore);
      expect(cut.top, 'the top of the card, out of the scroller').toBeLessThan(0);
      expect(seen, 'no scroll of the list').toEqual([]);
      expect(await scroller(page).evaluate((view) => view.scrollTop), 'the list, where the user left it').toBe(start);
      await shoot(page, `undo-refused-320-${theme}.png`, pill);
    });
  }
});

/** The clipboard's two writes, Share's then Copy's, held by the page until it refuses them */
interface HeldClipboard { writes: number; refuse?: (which: 'same frame' | 'mid-scroll') => void }
type ClipboardWindow = Window & { __heldClipboard?: HeldClipboard };

/**
 * From the page's first script: the clipboard holds what is written to it. Refused, Share's first, then Copy's as
 * "Couldn't share Prompt" enters the page, before any frame, or at the first scroll of the list for it. The page
 * times it, not the test: what is left of the first scroll lasts about 130 ms
 */
const holdTheClipboard = (): void => {
  const refusals: (() => void)[] = [];
  const state: HeldClipboard = { writes: 0 };
  (window as ClipboardWindow).__heldClipboard = state;
  navigator.clipboard.writeText = () => new Promise<void>((_, reject) => {
    refusals.push(() => { reject(new Error('refused by the test')); });
    state.writes = refusals.length;
  });
  state.refuse = (which) => {
    const entered = new MutationObserver(() => {
      if (document.querySelector('[data-testid="section-notification"] [data-testid="toast"]') === null) { return; }
      entered.disconnect();
      if (which === 'same frame') {
        refusals[1]?.();
      } else {
        document.querySelector('[data-testid="section"] [data-scroll-container]')?.addEventListener('scroll', () => { refusals[1]?.(); }, { once: true });
      }
    });
    entered.observe(document, { childList: true, subtree: true });
    refusals[0]?.();
  };
};

test.describe('The room grows for a second Notification before the list has done scrolling for the first', () => {
  const LONG_TITLE = 'Rewrite the quarterly report for the leadership team, with a summary, three risks and the next steps';

  for (const which of ['same frame', 'mid-scroll'] as const) {
    for (const theme of THEMES) {
      test(`the clipboard refuses Share, then Copy (${which}): the Copy's ring ends whole inside the list (sidepanel 320 x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Share failed', 'the test refuses the clipboard\'s write of the Share code');
        extensionErrors.allow('Failed to copy', 'the test refuses the clipboard\'s write of the Prompt');
        const prompts = eightPrompts().map((seed) => (seed.title === TITLES[3] ? { ...seed, title: LONG_TITLE } : seed));
        await seedLibrary(storage, { prompts, settings: { theme } });
        await page.addInitScript(holdTheClipboard);
        await openSidePanel(page, extensionId, 320, theme);
        await expect(page.getByTestId('prompt-card')).toHaveCount(TITLES.length);
        await animationsDone(page);

        // Share, then Copy beside it, from the keyboard, both writes held
        const copy = page.getByRole('button', { name: `Copy content of ${LONG_TITLE} to clipboard`, exact: true });
        await keyboardTo(page, copy);
        await lowestWholeCopy(page, copy);
        await page.keyboard.press('Tab');
        await expect(page.getByRole('button', { name: `Share ${LONG_TITLE}`, exact: true })).toBeFocused();
        await page.keyboard.press('Enter');
        await page.keyboard.press('Shift+Tab');
        await expect(copy).toBeFocused();
        await page.keyboard.press('Enter');
        await expect.poll(() => page.evaluate(() => (window as ClipboardWindow).__heldClipboard?.writes)).toBe(2);
        expect(await isFocusVisible(copy), 'the Copy, :focus-visible').toBe(true);
        const start = await watchTheScroll(page);

        await page.evaluate((when) => { (window as ClipboardWindow).__heldClipboard?.refuse?.(when); }, which);

        const pill = page.getByTestId('section-notification').getByTestId('toast');
        await expect(pill.getByText("Couldn't copy Prompt", { exact: true })).toBeVisible();
        await scrollSettled(page);
        await expect(copy).toBeFocused();
        const where = await ringInTheScroller(copy);
        test.info().annotations.push({ type: 'scroll', description: JSON.stringify({ start, seen: await scrollSeen(page), where }) });
        expectRingInView(where, 'the Copy once the room has grown twice');
        if (which === 'mid-scroll') {
          await shoot(page, `copy-refused-320-${theme}.png`, pill);
        }
      });
    }
  }
});

test.describe('The keyboard on Undo as the side panel is resized across 360px', () => {
  const MOVES = [
    { from: 340, to: 400 },
    { from: 400, to: 340 },
    { from: 400, to: 320 }
  ] as const;

  for (const { from, to } of MOVES) {
    for (const theme of ONE_THEME) {
      test(`AC5: the keyboard on Undo of "Category deleted", resized from ${String(from)} to ${String(to)}px: Undo keeps the keyboard and the time stays held (sidepanel, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: [createPromptSeed({ id: 'one', title: 'One', category: 'Uncategorized' })], categories: CATEGORIES.slice(0, 4), settings: { theme } });
        await openSidePanel(page, extensionId, from, theme);
        const categories = new CategoryManagerPage(page);
        await categories.openFromLibrary();
        await animationsDone(page);
        // The pointer far from the Notification, whose time it would hold
        await page.mouse.move(2, HEIGHT / 2);

        // The first Category deleted from the keyboard: the keyboard goes to the next row
        await keyboardTo(page, categories.getCategoryRow(CATEGORY_NAMES[0]));
        await page.keyboard.press('Enter');
        await expect(categories.getEditSheet()).toBeVisible();
        await keyboardTo(page, categories.getSheetDeleteButton());
        await page.keyboard.press('Enter');
        const toast = page.getByTestId('toast');
        await expect(toast.getByText('Category deleted', { exact: true })).toBeVisible();
        await categories.expectSheetClosed();
        await expect(categories.getCategoryRow(CATEGORY_NAMES[1])).toBeFocused();

        // To Undo: in the room, before the Section's content, under 360px; floating, after the tab bar, from 360px
        const undo = toast.getByRole('button', { name: 'Undo' });
        await keyboardTo(page, undo, from < 360 ? 'Shift+Tab' : 'Tab');
        expect(await isFocusVisible(undo), 'Undo, reached with the keyboard, :focus-visible').toBe(true);
        await expect(page.getByTestId('section-notification').getByTestId('toast')).toHaveCount(from < 360 ? 1 : 0);

        await watchTheKeyboard(page);
        const resizedAt = await pageNow(page);
        await page.setViewportSize({ width: to, height: HEIGHT });

        // In its place for the new width: the Section's room under 360px, floating from 360px
        await expect(page.getByTestId('section-notification').getByTestId('toast')).toHaveCount(to < 360 ? 1 : 0);
        await expect(toast).toHaveCount(1);
        await expect(undo).toBeFocused();
        expect(await isFocusVisible(undo), 'Undo, after the resize, :focus-visible').toBe(true);
        await expectNeverOnTheDocument(page, 'Undo, in the Notification after the resize');
        await animationsDone(page);
        await shoot(page, `undo-${String(from)}-to-${String(to)}-${theme}.png`);

        // Held: still there a second past its whole time counted from the resize, Undo with the keyboard, so
        // a time given back at the resize would have run out by now
        await page.waitForTimeout(Math.max(0, resizedAt + UNDO_DURATION_MS + 1000 - await pageNow(page)));
        expect(await pageNow(page) - resizedAt, 'past its whole time, on the page\'s clock').toBeGreaterThan(UNDO_DURATION_MS + CLOCK_TOLERANCE_MS);
        await expect(toast.getByText('Category deleted', { exact: true })).toBeVisible();
        await expect(undo).toBeFocused();

        // The keyboard off it, it runs out the rest of its time
        await page.keyboard.press(to < 360 ? 'Tab' : 'Shift+Tab');
        await expect(undo).not.toBeFocused();
        await expect(toast).toHaveCount(0, { timeout: UNDO_DURATION_MS + 1000 });
      });
    }
  }
});

// Review og9g r1: Cmd/Ctrl+K with the keyboard on Undo in the Analytics tab's room. The Section changes to
// the Library, which moves the Notification: from 360px to the floating pill after the Section, the Library
// making no room; under 360px into the Library's room. The new Undo takes the keyboard as it shows, then the
// Library's search takes it, in a passive effect of LibraryView that ran before the floating pill's
// listeners were put on: the pill left by the keyboard must run out its time. In round 0 it stayed held for
// good at 400px, "Category deleted" still there 8 s later; main runs it out
test.describe('The keyboard on Undo as Cmd/Ctrl+K takes it to the Library\'s search', () => {
  for (const width of [400, 340] as const) {
    for (const theme of ONE_THEME) {
      test(`Ctrl+K from Undo in Analytics' room: the search has the keyboard and the Notification runs out its time (sidepanel ${String(width)} x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: [createPromptSeed({ id: 'one', title: 'One', category: 'Uncategorized' })], categories: CATEGORIES.slice(0, 4), settings: { theme } });
        await openSidePanel(page, extensionId, width, theme);
        const categories = new CategoryManagerPage(page);
        await categories.openFromLibrary();
        await animationsDone(page);
        // The pointer far from the Notification, whose time it would hold
        await page.mouse.move(2, HEIGHT / 2);

        await keyboardTo(page, categories.getCategoryRow(CATEGORY_NAMES[0]));
        await page.keyboard.press('Enter');
        await expect(categories.getEditSheet()).toBeVisible();
        await keyboardTo(page, categories.getSheetDeleteButton());
        await page.keyboard.press('Enter');
        const toast = page.getByTestId('toast');
        await expect(toast.getByText('Category deleted', { exact: true })).toBeVisible();
        await categories.expectSheetClosed();

        // To Analytics from its tab, with the keyboard: the Notification in the room under its header
        await page.getByRole('tab', { name: 'Analytics' }).focus();
        await page.keyboard.press('Enter');
        await expect(page.getByRole('heading', { name: 'Analytics', level: 1 })).toBeVisible();
        const undo = page.getByTestId('section-notification').getByTestId('toast').getByRole('button', { name: 'Undo' });
        await keyboardTo(page, undo);

        const pressedAt = await pageNow(page);
        await page.keyboard.press('ControlOrMeta+K');

        await expect(page.getByRole('searchbox', { name: 'Search prompts' })).toBeFocused();
        await expect(page.getByTestId('section-notification').getByTestId('toast')).toHaveCount(width < 360 ? 1 : 0);
        await expect(toast).toHaveCount(1);
        // The keyboard off it, it runs out the rest of its time, within its whole time from the press
        await expect(toast, 'the Notification, the keyboard gone from it, runs out its time').toHaveCount(0, { timeout: UNDO_DURATION_MS + 1000 });
        test.info().annotations.push({ type: 'gone-after-ms', description: String(Math.round(await pageNow(page) - pressedAt)) });
      });
    }
  }
});

// Copilot on PR #864 (thread 4948303864): Cmd/Ctrl+S from the Content of the Prompt editor, the Content cut
// by the editor's scroller. The save closes the editor and shows its Notification in the Library's room,
// which opens under 360px while the keyboard is still in the leaving editor (App gives it back in a layout
// effect after the slot's): the room took the editor's scroller, rendered after the Section, for its own,
// and scrolled the leaving sheet to the Content's ring. Only the Section's own scroller may move
test.describe('Cmd/Ctrl+S from the editor\'s Content as the Library\'s room opens', () => {
  for (const theme of ONE_THEME) {
    test(`the leaving editor does not scroll (sidepanel 320 x 400, ${theme})`, async ({ page, storage, extensionId }) => {
      // Alpha's Content like no other Prompt's: "This looks familiar", under the Content, would leave as the
      // save locks the editor and shorten its scroller, whose scroll the browser then clamps, Notification or not
      const prompts = eightPrompts().map((seed) => (seed.title === 'Alpha'
        ? { ...seed, content: 'Draft a polite reply that declines the meeting and proposes two other times next week.' }
        : seed));
      await seedLibrary(storage, { prompts, settings: { theme } });
      await openSidePanel(page, extensionId, 320, theme);
      // Short enough for the editor to scroll the Content's top out of view
      await page.setViewportSize({ width: 320, height: 400 });
      await expect(page.getByTestId('prompt-card')).toHaveCount(TITLES.length);
      await page.getByTestId('prompt-card').first().getByRole('button', { name: /^Edit Alpha/ }).click();
      const sheet = page.getByTestId('editor-sheet');
      await expect(sheet).toBeVisible();
      await animationsDone(page);
      await expect(sheet.getByText('This looks familiar', { exact: false })).toHaveCount(0);

      // A change in the Content, the caret there
      const content = page.getByLabel('Content', { exact: true });
      await content.click();
      await page.keyboard.press('ControlOrMeta+End');
      await page.keyboard.type(' Edited.');
      expect(await isFocusVisible(content), 'the Content, :focus-visible as any text field with the caret').toBe(true);

      // The editor scrolled until the Content's top, ring and all, is 20px above its scroller's top
      const editorScroller = sheet.locator('[data-scroll-container]');
      const cut = await editorScroller.evaluate((view) => {
        const field = view.querySelector('textarea');
        if (field === null) { throw new Error('No Content in the editor'); }
        view.scrollTop += field.getBoundingClientRect().top - view.getBoundingClientRect().top + 20;
        return { by: view.getBoundingClientRect().top - field.getBoundingClientRect().top, scrollable: view.scrollHeight - view.clientHeight };
      });
      expect(cut.by, `the Content cut by the editor's scroller (${JSON.stringify(cut)})`).toBeGreaterThan(4);
      // Past the scroll event of that scroll, which comes at a later frame: the editor still for 8 frames
      await editorScroller.evaluate((view) => new Promise<void>((resolve) => {
        let last = view.scrollTop;
        let still = 0;
        const frame = (): void => {
          still = view.scrollTop === last ? still + 1 : 0;
          last = view.scrollTop;
          if (still >= 8) { resolve(); } else { requestAnimationFrame(frame); }
        };
        requestAnimationFrame(frame);
      }));
      const before = await editorScroller.evaluate((view) => {
        const seen: { top: number; at: number }[] = [];
        (window as Window & { __editorScrollSeen?: typeof seen }).__editorScrollSeen = seen;
        view.addEventListener('scroll', () => { seen.push({ top: view.scrollTop, at: Math.round(performance.now()) }); });
        return { top: view.scrollTop, at: Math.round(performance.now()) };
      });

      await page.keyboard.press('ControlOrMeta+S');

      await expect(page.getByTestId('section-notification').getByTestId('toast')).toHaveCount(1);
      await expect(sheet).toHaveCount(0);
      const seen = (await page.evaluate(() => (window as Window & { __editorScrollSeen?: { top: number; at: number }[] }).__editorScrollSeen)) ?? [];
      test.info().annotations.push({ type: 'editor-scroll', description: JSON.stringify({ before, seen }) });
      expect(seen, `the leaving editor, scrolled by nothing (before the press: ${JSON.stringify(before)})`).toEqual([]);
      // The keyboard back on what opened the editor, "Prompt saved" in the room
      await expect(page.getByRole('button', { name: 'Edit Alpha' })).toBeFocused();
      await shoot(page, `save-from-content-320x400-${theme}.png`, page.getByTestId('section-notification').getByTestId('toast'));
    });
  }
});
