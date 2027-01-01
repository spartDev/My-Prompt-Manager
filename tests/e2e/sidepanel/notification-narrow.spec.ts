/**
 * E2E: in a side panel under 360px wide, a Notification's text is never cut (My-Prompt-Manager-2dqm).
 *
 * The room a floating Notification keeps from the side panel's close button (My-Prompt-Manager-dclj)
 * leaves its text 170px at 320px. A one-line pill cut there what did not fit: the end of a long
 * message with an ellipsis, and the sub after it, down to a clipped first letter or nothing, a
 * failure's reason included. Under 360px every Notification is now laid out as the Welcome's exit
 * Notification, read whole (`whole` of ToastOptions): the message wraps, the sub takes a line of its
 * own under it and wraps too, and the pill grows a line at a time. Grown so, it reached past the
 * header onto the controls below it, so every Section now gives it a room under its header, the
 * Library's under its title, above the search field (My-Prompt-Manager-dmoc): the pill is there, 16px
 * or more from each side, below the close button.
 *
 * In a side panel 320 x 600, in light:
 * - Settings: "Couldn't import configuration" with its reason, "Invalid configuration code. Please
 *   check the value and try again.", from Preview Configuration on a code that is not one: a long
 *   message and a long second line.
 * - the Library: "Prompt copied" with the title of a Prompt of 100 characters, the most a title may
 *   have (PROMPT_LIMITS.title): the longest sub a confirmation gets. The pill ends above the search
 *   field; its height is noted.
 * - the Library: "Prompt copied" with a short title, a pill narrower than its room, centered: it
 *   stands on whole pixels (toast-whole-pixels, src/sidepanel.css). As wide as its lines to the
 *   fraction, its translations drew it a fifth of a pixel off its box, its text and Undo's ring
 *   smudged across two pixels.
 * - a word with no break point, longer than the room: "Prompt copied" with a title of one word of 63
 *   characters in the Library, and "Category deleted" with a name of one word of 49, beside Undo, in
 *   Categories. Without a place to break, such a word sized its line past the pill, and the sub ran
 *   over the side panel's close button (360 and 612 of its 1,296 pixels): it breaks where it must
 *   (wrap-anywhere).
 * In every case no pixel of the close button hit-tests to the Notification.
 * Each text is read as drawn: every line of it (the client rects of its text) inside its own box and
 * inside the pill, nothing overflowing its box, the sub's first line below the message's last. The
 * pill is in its Section's room: 16px or more from each side, no wider than the side panel less 32px,
 * below the close button.
 *
 * Screenshots, with the measures beside them, `<case>-sidepanel-320-<theme>.png` and `.json`, in
 * NOTIFICATION_NARROW_SCREENSHOTS (test-results/notification-narrow when unset).
 */

import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { PROMPT_LIMITS } from '../../../src/services/promptAdmission';
import { expect, test } from '../fixtures/extension';
import { CategoryManagerPage } from '../pages/CategoryManagerPage';
import { readWhileHovering } from '../utils/hover';
import { createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOT_DIR = process.env.NOTIFICATION_NARROW_SCREENSHOTS ?? 'test-results/notification-narrow';

const WIDTH = 320;
const HEIGHT = 600;

/** The room a Notification leaves on each side of the screen (the Section's room, px-4) */
const NOTIFICATION_EDGE = 16;

/** The room of the pill in a Section's room under its header: the side panel less 16px a side */
const ROOM = WIDTH - 2 * NOTIFICATION_EDGE;

/** The side panel's close button, in the header of every Section */
const CLOSE = '[data-testid="close-modal"][aria-label="Close side panel"]';

/** A Prompt title of 100 characters, the most a title may have */
const LONGEST_TITLE = 'Weekly status update for the leadership team: risks, decisions, blockers and the next steps by owner';

/** A title whose pill is narrower than its room */
const SHORT_TITLE = 'Standup notes';

/** A title of one word, longer than the room: no break point */
const UNBREAKABLE_TITLE = 'QuarterlyBusinessReviewNarrativeForTheLeadershipOffsiteTemplate';

/** A Category name of one word, longer than the room beside Undo */
const UNBREAKABLE_CATEGORY = 'CustomerResearchInterviewsAndUsabilityTestsQ1Plan';

const IMPORT_FAILED = "Couldn't import configuration";
const INVALID_CODE = 'Invalid configuration code. Please check the value and try again.';

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A text of the pill as drawn: its box, what overflows it, and the box of each line of its text */
interface TextAsDrawn {
  text: string;
  box: Box;
  overflowX: number;
  overflowY: number;
  lines: Box[];
}

interface PillAsDrawn {
  pill: Box & { width: number; height: number };
  message: TextAsDrawn | null;
  sub: TextAsDrawn | null;
}

/** Waits for every finite animation of the page to end: the pill's entrance, the cards' rise */
const animationsDone = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.timeline instanceof DocumentTimeline && animation.effect?.getComputedTiming().endTime !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined))
    );
  });

const pillAsDrawn = (page: Page): Promise<PillAsDrawn> =>
  page.getByTestId('toast').evaluate((pill) => {
    const boxOf = (rect: DOMRect): Box => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });
    const read = (testId: string): TextAsDrawn | null => {
      const element = pill.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
      if (!element) {
        return null;
      }
      // Each line of the text where it is laid out, past a box that clips it included
      const range = document.createRange();
      range.selectNodeContents(element);
      const lines: Box[] = [];
      for (const rect of range.getClientRects()) {
        const last = lines.at(-1);
        if (last && Math.abs(last.top - rect.top) < 1) {
          last.left = Math.min(last.left, rect.left);
          last.right = Math.max(last.right, rect.right);
          last.bottom = Math.max(last.bottom, rect.bottom);
        } else {
          lines.push(boxOf(rect));
        }
      }
      return {
        text: element.textContent ?? '',
        box: boxOf(element.getBoundingClientRect()),
        overflowX: element.scrollWidth - element.clientWidth,
        overflowY: element.scrollHeight - element.clientHeight,
        lines
      };
    };
    const { left, top, right, bottom, width, height } = pill.getBoundingClientRect();
    return { pill: { left, top, right, bottom, width, height }, message: read('toast-message'), sub: read('toast-sub') };
  });

/**
 * The pill as drawn once its entrance has ended, the pointer put back on it before each read: it stops
 * the Notification's time (a confirmation stays 2.7s, a failure 6s), and a headed run can take it away
 * (tests/e2e/utils/hover.ts)
 */
const pillHeld = async (page: Page, notification: Locator): Promise<PillAsDrawn> => {
  let drawn: PillAsDrawn | null = null;
  await readWhileHovering(notification, async () => {
    await animationsDone(page);
    drawn = await pillAsDrawn(page);
    return drawn.message !== null;
  }).toBe(true);
  if (!drawn) {
    throw new Error('The Notification was not read');
  }
  return drawn;
};

/** The screenshot and the measures, kept before they are judged, so a failure keeps them too */
const keepEvidence = async (page: Page, name: string, measures: unknown): Promise<void> => {
  test.info().annotations.push({ type: `${name} (px)`, description: JSON.stringify(measures) });
  await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
  await fs.writeFile(path.join(SCREENSHOT_DIR, `${name}.json`), `${JSON.stringify(measures, null, 2)}\n`);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${name}.png`) });
};

/** A text whole: nothing past its box, and every line of it inside its box and inside the pill */
const expectWhole = (text: TextAsDrawn | null, pill: Box, label: string, expected: string): void => {
  expect(text, label).not.toBeNull();
  if (!text) {
    return;
  }
  expect(text.text, label).toBe(expected);
  expect(text.overflowX, `${label}: past its box across`).toBeLessThanOrEqual(0);
  expect(text.overflowY, `${label}: past its box above or below`).toBeLessThanOrEqual(0);
  expect(text.lines.length, `${label}: its lines`).toBeGreaterThan(0);
  for (const [index, line] of text.lines.entries()) {
    const where = `${label}, line ${String(index + 1)} of ${String(text.lines.length)}`;
    expect(line.left, `${where}: inside its box on the left`).toBeGreaterThanOrEqual(text.box.left - 0.5);
    expect(line.right, `${where}: inside its box on the right`).toBeLessThanOrEqual(text.box.right + 0.5);
    expect(line.left, `${where}: inside the pill on the left`).toBeGreaterThanOrEqual(pill.left);
    expect(line.right, `${where}: inside the pill on the right`).toBeLessThanOrEqual(pill.right);
    expect(line.top, `${where}: inside the pill above`).toBeGreaterThanOrEqual(pill.top);
    expect(line.bottom, `${where}: inside the pill below`).toBeLessThanOrEqual(pill.bottom);
  }
};

/** The message and the sub whole, the sub on lines of its own under the message, the pill in its room */
const expectNothingCut = (drawn: PillAsDrawn, close: Box | null, message: string, sub: string): void => {
  const { pill } = drawn;
  expectWhole(drawn.message, pill, 'the message', message);
  expectWhole(drawn.sub, pill, 'the sub', sub);
  const lastOfMessage = drawn.message?.lines.at(-1);
  const firstOfSub = drawn.sub?.lines[0];
  expect(firstOfSub?.top ?? Number.NaN, 'the sub, on a line of its own under the message').toBeGreaterThanOrEqual((lastOfMessage?.bottom ?? Number.NaN) - 0.5);
  // Its room, under the Section's header (My-Prompt-Manager-dmoc)
  expect(pill.left, 'the pill, 16px or more from the left edge').toBeGreaterThanOrEqual(NOTIFICATION_EDGE - 0.5);
  expect(pill.right, 'the pill, 16px or more from the right edge').toBeLessThanOrEqual(WIDTH - NOTIFICATION_EDGE + 0.5);
  expect(pill.width, 'the pill, no wider than its room').toBeLessThanOrEqual(ROOM + 0.5);
  expect(close, 'the close button').not.toBeNull();
  if (close) {
    expect(pill.top, 'the pill, below the close button').toBeGreaterThanOrEqual(close.bottom);
  }
};

/**
 * The pixels of the close button that hit-test to the Notification, of all its pixels: a pointer there
 * would press the Notification, not close the side panel
 */
const closePixelsUnderTheNotification = (page: Page): Promise<{ underTheNotification: number; total: number }> =>
  page.locator(CLOSE).evaluate((button) => {
    const pill = document.querySelector('[data-testid="toast"]');
    const { left, top, right, bottom } = button.getBoundingClientRect();
    let underTheNotification = 0;
    let total = 0;
    for (let x = Math.floor(left); x < right; x += 1) {
      for (let y = Math.floor(top); y < bottom; y += 1) {
        total += 1;
        const hit = document.elementFromPoint(x + 0.5, y + 0.5);
        if (hit && pill?.contains(hit)) {
          underTheNotification += 1;
        }
      }
    }
    return { underTheNotification, total };
  });

/** Nothing of the close button under the Notification */
const expectCloseButtonFree = (hits: { underTheNotification: number; total: number }): void => {
  expect(hits.total, 'the close button, read').toBeGreaterThan(0);
  expect(hits.underTheNotification, `pixels of the close button under the Notification, of ${String(hits.total)}`).toBe(0);
};

const closeBox = (page: Page): Promise<Box | null> =>
  page.locator(CLOSE).evaluate((button) => {
    const { left, top, right, bottom } = button.getBoundingClientRect();
    return { left, top, right, bottom };
  });

const openSidePanel = async (page: Page, extensionId: string, theme: 'light' | 'dark'): Promise<void> => {
  await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
  await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
};

test.describe('A Notification in a side panel under 360px: nothing cut', () => {
  for (const theme of ONE_THEME) {
    test(`Settings: "${IMPORT_FAILED}" and its reason, both whole, the reason under the message (sidepanel ${String(WIDTH)} x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { settings: { theme } });
      await openSidePanel(page, extensionId, theme);

      await page.getByTestId('tab-settings').click();
      const sites = page.getByRole('region', { name: 'AI sites' });
      await sites.getByRole('button', { name: /Add a custom site/ }).click();
      await page.mouse.move(1, 1);
      await sites.getByRole('button', { name: /Import Configuration/ }).click();
      const drawer = page.locator('#custom-site-import-drawer');
      await drawer.getByLabel('Encoded configuration string').fill('not-a-configuration-code');
      await drawer.getByRole('button', { name: 'Preview Configuration' }).click();

      const notification = page.getByRole('alert').filter({ hasText: IMPORT_FAILED });
      await expect(notification).toBeVisible();
      const drawn = await pillHeld(page, notification);
      const close = await closeBox(page);
      const closeHits = await closePixelsUnderTheNotification(page);
      await keepEvidence(page, `import-failed-sidepanel-${String(WIDTH)}-${theme}`, { ...drawn, close, closeHits });

      expectNothingCut(drawn, close, IMPORT_FAILED, INVALID_CODE);
      expectCloseButtonFree(closeHits);
    });

    test(`the Library: "Prompt copied" and a title of ${String(PROMPT_LIMITS.title)} characters, both whole, the pill above the search field (sidepanel ${String(WIDTH)} x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
      expect(LONGEST_TITLE).toHaveLength(PROMPT_LIMITS.title);
      await seedLibrary(storage, {
        prompts: [createPromptSeed({ id: 'longest-title', title: LONGEST_TITLE, content: 'Write the update of {{week}}.', category: 'Uncategorized' })],
        settings: { theme }
      });
      await openSidePanel(page, extensionId, theme);
      await expect(page.getByTestId('prompt-card')).toHaveCount(1);

      await page.getByTestId('prompt-card').getByRole('button', { name: /^Copy content of / }).click();
      const notification = page.getByTestId('toast');
      await expect(notification.getByText('Prompt copied', { exact: true })).toBeVisible();
      const drawn = await pillHeld(page, notification);
      const close = await closeBox(page);
      const search = await page.getByRole('search').evaluate((element) => {
        const { left, top, right, bottom } = element.getBoundingClientRect();
        return { left, top, right, bottom };
      });
      const closeHits = await closePixelsUnderTheNotification(page);
      await keepEvidence(page, `prompt-copied-longest-title-sidepanel-${String(WIDTH)}-${theme}`, { ...drawn, close, search, closeHits, pillHeight: drawn.pill.height });

      expectNothingCut(drawn, close, 'Prompt copied', LONGEST_TITLE);
      expectCloseButtonFree(closeHits);
      expect(drawn.pill.bottom, `the pill (${String(drawn.pill.height)}px high), above the search field`).toBeLessThan(search.top);
    });

    test(`the Library: "Prompt copied" and a short title, a pill narrower than its room, centered on whole pixels (sidepanel ${String(WIDTH)} x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, {
        prompts: [createPromptSeed({ id: 'short-title', title: SHORT_TITLE, content: 'Notes of {{day}}.', category: 'Uncategorized' })],
        settings: { theme }
      });
      await openSidePanel(page, extensionId, theme);
      await expect(page.getByTestId('prompt-card')).toHaveCount(1);

      await page.getByTestId('prompt-card').getByRole('button', { name: /^Copy content of / }).click();
      const notification = page.getByTestId('toast');
      await expect(notification.getByText('Prompt copied', { exact: true })).toBeVisible();
      const drawn = await pillHeld(page, notification);
      const close = await closeBox(page);
      const closeHits = await closePixelsUnderTheNotification(page);
      await keepEvidence(page, `prompt-copied-short-title-sidepanel-${String(WIDTH)}-${theme}`, { ...drawn, close, closeHits });

      expectNothingCut(drawn, close, 'Prompt copied', SHORT_TITLE);
      expectCloseButtonFree(closeHits);
      const { pill } = drawn;
      expect(pill.width, 'the pill, narrower than its room').toBeLessThan(ROOM - 1);
      // Centered in its room, which is centered on the side panel
      expect(pill.left + pill.right, 'the pill, centered on the side panel').toBeCloseTo(WIDTH, 5);
      // On whole pixels: its width rounded up to an even number, half of it off the middle a whole number
      expect(Number.isInteger(pill.width) && pill.width % 2 === 0, `the pill's width, an even number of whole pixels: ${String(pill.width)}`).toBe(true);
      expect(Number.isInteger(pill.left), `the pill's left edge, on a whole pixel: ${String(pill.left)}`).toBe(true);
    });

    test(`the Library: "Prompt copied" and a title of one word longer than the room, broken where it must, inside the pill, the close button free (sidepanel ${String(WIDTH)} x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, {
        prompts: [createPromptSeed({ id: 'unbreakable-title', title: UNBREAKABLE_TITLE, content: 'The review of {{quarter}}.', category: 'Uncategorized' })],
        settings: { theme }
      });
      await openSidePanel(page, extensionId, theme);
      await expect(page.getByTestId('prompt-card')).toHaveCount(1);

      await page.getByTestId('prompt-card').getByRole('button', { name: /^Copy content of / }).click();
      const notification = page.getByTestId('toast');
      await expect(notification.getByText('Prompt copied', { exact: true })).toBeVisible();
      const drawn = await pillHeld(page, notification);
      const close = await closeBox(page);
      const closeHits = await closePixelsUnderTheNotification(page);
      await keepEvidence(page, `prompt-copied-unbreakable-title-sidepanel-${String(WIDTH)}-${theme}`, { ...drawn, close, closeHits });

      expectNothingCut(drawn, close, 'Prompt copied', UNBREAKABLE_TITLE);
      expect(drawn.sub?.lines.length ?? 0, 'the title, on more than one line').toBeGreaterThan(1);
      expectCloseButtonFree(closeHits);
    });

    test(`Categories: "Category deleted" with Undo and a name of one word longer than the room, broken where it must, inside the pill, the close button free (sidepanel ${String(WIDTH)} x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, {
        prompts: [createPromptSeed({ id: 'in-product', title: 'Roadmap review', content: 'Review {{quarter}}.', category: 'Product' })],
        categories: [
          { id: 'unbreakable', name: UNBREAKABLE_CATEGORY, color: '#7C3AED' },
          { id: 'product', name: 'Product', color: '#2563EB' }
        ],
        settings: { theme }
      });
      await openSidePanel(page, extensionId, theme);
      const categories = new CategoryManagerPage(page);
      await categories.openFromLibrary();
      await categories.openEditSheet(UNBREAKABLE_CATEGORY);
      await categories.getSheetDeleteButton().click();
      const notification = page.getByTestId('toast');
      await expect(notification.getByText('Category deleted', { exact: true })).toBeVisible();
      await expect(notification.getByRole('button', { name: 'Undo' })).toBeVisible();
      await categories.expectSheetClosed();
      const drawn = await pillHeld(page, notification);
      const close = await closeBox(page);
      const closeHits = await closePixelsUnderTheNotification(page);
      await keepEvidence(page, `category-deleted-unbreakable-name-sidepanel-${String(WIDTH)}-${theme}`, { ...drawn, close, closeHits });

      expectNothingCut(drawn, close, 'Category deleted', UNBREAKABLE_CATEGORY);
      expect(drawn.sub?.lines.length ?? 0, 'the name, on more than one line').toBeGreaterThan(1);
      expectCloseButtonFree(closeHits);
    });
  }
});
