/**
 * E2E: the side panel's close button stays free under a one-line Notification as wide as its room
 * (My-Prompt-Manager-dclj).
 *
 * My-Prompt-Manager-h1dh moved the Welcome's exit Notification, two lines high, off the close button.
 * A one-line Notification as wide as its room (the screen less 16px a side) still lay over the
 * button: in the Library its top 8px at 320px and 22px at 360 and 400px; in Categories, Settings and
 * Analytics, whose Section header puts the button 16px from the top, its whole height. A pointer
 * resting there held the Notification's time, and a click there was lost.
 *
 * In a side panel 320, 360 and 400px wide, light and dark, two Notifications too long for their room:
 * - the Library: "Prompt copied", the sub a Prompt title cut with an ellipsis;
 * - Categories: "Category deleted", the sub a 49-character name, then Undo.
 * From the frame the pill is put in to the frame it leaves, its entrance included, every pixel of the
 * close button's box is hit tested with elementFromPoint, which reads the page as drawn (the pill's
 * transform, its stacking, the rounded corners): none reaches the pill, and as the pill rests each
 * pixel reaches the button as with no Notification. At rest the pill is one line high and fills its
 * room, from 16px of the left edge to 8px short of the Library's close button (the screen less 68px),
 * its sub cut: 8px or more from the button. Settings and Analytics put the button where Categories
 * does. The Welcome's exit Notification, two lines high, is hit tested the same way in
 * tests/e2e/welcome/welcome-exit.spec.ts.
 * In the popup, which has no close button, the same Notification stays centered, 16px from each edge.
 *
 * Screenshots of each, with the measures beside them, in NOTIFICATION_CLOSE_SCREENSHOTS
 * (test-results/notification-close-button when unset).
 */

import fs from 'node:fs/promises';
import path from 'node:path';

import type { Page } from '@playwright/test';

import type { Category, Prompt } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { CategoryManagerPage } from '../pages/CategoryManagerPage';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOT_DIR = process.env.NOTIFICATION_CLOSE_SCREENSHOTS ?? 'test-results/notification-close-button';

const SIDE_PANEL_WIDTHS = [320, 360, 400] as const;
const HEIGHT = 600;

/** The room a Notification leaves on the left of the screen (ToastContainer) */
const NOTIFICATION_EDGE = 16;

/** The room a Notification keeps from the side panel's close button (src/sidepanel.css) */
const CLOSE_CLEARANCE = 8;

/** Where the Library's close button starts, from the right edge: the header's 24px, the button's 36px */
const LIBRARY_CLOSE_INSET = 60;

/** The side panel's close button, in the header of every Section */
const CLOSE = '[data-testid="close-modal"][aria-label="Close side panel"]';

/** Longer than any side panel leaves a one-line pill, so its sub is cut */
const LONG_TITLE = 'Quarterly business review narrative for the leadership offsite';

/** A Category name of 49 of the 50 characters a name may have */
const LONG_CATEGORY = 'Customer research, interviews and usability tests';

const categories: Category[] = [
  { id: 'research', name: LONG_CATEGORY, color: '#7C3AED' },
  { id: 'product', name: 'Product', color: '#2563EB' }
];

const prompts: Prompt[] = [
  createPromptSeed({ id: 'long-title', title: LONG_TITLE, content: 'Write the narrative of {{quarter}}.', category: 'Product' })
];

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

/** What the pixels of the close button's box reach, each hit tested at its centre */
interface CloseHits {
  box: Box;
  pixels: number;
  /** Pixels that reach the button */
  onButton: number;
  /** Pixels that reach the Notification */
  underPill: { x: number; y: number }[];
}

interface CloseWatch {
  /** Animation frames sampled while the Notification was in the document */
  frames: number;
  framesWithoutButton: number;
  framesUnderPill: number;
  /** The first pixels found under the pill, with their frame */
  underPill: { x: number; y: number; frame: number }[];
  /** How far right the pill reached, over every frame */
  pillRightmost: number | null;
  /** The last frame: the pill at rest, the moment before it left */
  lastPill?: Box;
  lastHits?: CloseHits;
  shownAt?: number;
  goneAt?: number;
}

type CloseWatchWindow = typeof globalThis & {
  closeWatch: CloseWatch;
  closeHits: () => CloseHits | null;
};

/**
 * Starts watching the close button under the Notification `message`, before the action that shows
 * it: from the frame the pill is put in until it leaves, every frame
 */
const watchTheCloseButton = (page: Page, message: string): Promise<void> =>
  page.evaluate(({ watched, selector }) => {
    const watch: CloseWatch = { frames: 0, framesWithoutButton: 0, framesUnderPill: 0, underPill: [], pillRightmost: null };
    const boxOf = (element: Element): Box => {
      const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
      return { left, top, right, bottom, width, height };
    };
    let pill: HTMLElement | null = null;
    const hits = (): CloseHits | null => {
      const button = document.querySelector(selector);
      if (!button) {
        return null;
      }
      const box = boxOf(button);
      const result: CloseHits = { box, pixels: 0, onButton: 0, underPill: [] };
      for (let row = Math.floor(box.top); row < box.bottom; row++) {
        for (let column = Math.floor(box.left); column < box.right; column++) {
          const x = column + 0.5;
          const y = row + 0.5;
          if (x < box.left || x >= box.right || y < box.top || y >= box.bottom) {
            continue;
          }
          result.pixels++;
          const hit = document.elementFromPoint(x, y);
          if (hit !== null && button.contains(hit)) {
            result.onButton++;
          } else if (hit !== null && pill?.contains(hit) === true) {
            result.underPill.push({ x, y });
          }
        }
      }
      return result;
    };
    (globalThis as CloseWatchWindow).closeWatch = watch;
    (globalThis as CloseWatchWindow).closeHits = hits;

    const sample = (): void => {
      if (!pill?.isConnected) {
        return;
      }
      watch.frames++;
      const pillBox = boxOf(pill);
      watch.pillRightmost = Math.max(watch.pillRightmost ?? pillBox.right, pillBox.right);
      watch.lastPill = pillBox;
      const frame = hits();
      if (frame === null) {
        watch.framesWithoutButton++;
      } else {
        if (frame.underPill.length > 0) {
          watch.framesUnderPill++;
          watch.underPill.push(...frame.underPill.slice(0, Math.max(0, 20 - watch.underPill.length)).map((pixel) => ({ ...pixel, frame: watch.frames })));
        }
        watch.lastHits = frame;
      }
      requestAnimationFrame(sample);
    };

    new MutationObserver(() => {
      if (pill?.isConnected === false && watch.goneAt === undefined) {
        watch.goneAt = performance.now();
      }
      const found = document.querySelector<HTMLElement>('[data-testid="toast"]');
      if (pill === null && found && (found.textContent ?? '').includes(watched)) {
        watch.shownAt = performance.now();
        pill = found;
        // The frame it is put in, then every frame until it leaves
        sample();
      }
    }).observe(document.body, { childList: true, subtree: true });
  }, { watched: message, selector: CLOSE });

const closeWatchOf = (page: Page): Promise<CloseWatch> => page.evaluate(() => (globalThis as CloseWatchWindow).closeWatch);

/** The close button's pixels with no Notification: all but its rounded corners reach it */
const closeHitsAtRest = (page: Page): Promise<CloseHits | null> => page.evaluate(() => (globalThis as CloseWatchWindow).closeHits());

/** Resolves once every finite animation of the page has ended: the pill's entrance, the cards' rise */
const animationsDone = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.timeline instanceof DocumentTimeline && animation.effect?.getComputedTiming().endTime !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined))
    );
  });

/** The pill at rest, with its sub, whose cut shows when its text is wider than its box */
interface PillAtRest {
  pill: Box;
  sub: { scrollWidth: number; clientWidth: number };
}

const pillAtRest = (page: Page): Promise<PillAtRest> =>
  page.getByTestId('toast').evaluate((pill) => {
    const { left, top, right, bottom, width, height } = pill.getBoundingClientRect();
    const sub = pill.querySelector<HTMLElement>('[data-testid="toast-sub"]');
    return {
      pill: { left, top, right, bottom, width, height },
      sub: { scrollWidth: sub?.scrollWidth ?? 0, clientWidth: sub?.clientWidth ?? 0 }
    };
  });

const openSidePanel = async (page: Page, extensionId: string, width: number, theme: 'light' | 'dark'): Promise<void> => {
  await page.setViewportSize({ width, height: HEIGHT });
  await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
  await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
  await expect(page.getByTestId('prompt-card')).toHaveCount(prompts.length);
};

const copyTheLongTitle = async (page: Page): Promise<void> => {
  await page.getByTestId('prompt-card').first().getByRole('button', { name: /^Copy content of / }).click();
};

/** The screenshot and the measures, kept before they are judged, so a failure keeps them too */
const keepEvidence = async (page: Page, name: string, measures: unknown): Promise<void> => {
  test.info().annotations.push({ type: `${name} (px)`, description: JSON.stringify(measures) });
  await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
  await fs.writeFile(path.join(SCREENSHOT_DIR, `${name}.json`), `${JSON.stringify(measures, null, 2)}\n`);
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${name}.png`) });
};

/**
 * The close button free all along the Notification: no pixel of it under the pill in any frame, and
 * as the pill rests, the moment before it leaves, each pixel that reaches the button with no
 * Notification reaches it
 */
const expectFreeThroughout = (watch: CloseWatch, rest: CloseHits | null): void => {
  expect(watch.frames, 'frames sampled while the Notification was in the document').toBeGreaterThan(0);
  expect(watch.framesWithoutButton, 'frames with no close button').toBe(0);
  expect(watch.underPill, 'pixels of the close button under the Notification').toEqual([]);
  expect(watch.framesUnderPill, 'frames where a pixel of the close button was under the Notification').toBe(0);
  expect(rest, 'the close button, with no Notification').not.toBeNull();
  expect(rest?.onButton, 'the close button reached at all but its rounded corners, with no Notification').toBeGreaterThan((rest?.pixels ?? 0) * 0.8);
  expect(watch.lastHits?.onButton, 'pixels reaching the close button as the pill rests, as with no Notification').toBe(rest?.onButton);
};

/** One line high, as wide as its room: from 16px of the left edge to 8px short of the Library's close button */
const expectAsWideAsItsRoom = (atRest: PillAtRest, width: number, close: Box): void => {
  const { pill, sub } = atRest;
  expect(pill.height, 'one line high').toBe(40);
  expect(sub.scrollWidth, 'the sub, cut: the pill is as wide as its room').toBeGreaterThan(sub.clientWidth);
  expect(pill.left, 'the pill, 16px from the left edge').toBeCloseTo(NOTIFICATION_EDGE, 0);
  expect(pill.right, 'the pill, 8px short of the Library\'s close button').toBeCloseTo(width - LIBRARY_CLOSE_INSET - CLOSE_CLEARANCE, 0);
  expect(close.left - pill.right, 'room between the pill and the close button').toBeGreaterThanOrEqual(CLOSE_CLEARANCE - 0.5);
};

test.describe('The side panel\'s close button under a one-line Notification as wide as its room', () => {
  for (const width of SIDE_PANEL_WIDTHS) {
    for (const theme of ['light', 'dark'] as const) {
      test(`the Library: "Prompt copied", its sub cut, covers no pixel of the close button in any frame, 8px clear of it (sidepanel ${String(width)} x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts, categories, settings: { theme } });
        await openSidePanel(page, extensionId, width, theme);

        await watchTheCloseButton(page, 'Prompt copied');
        await copyTheLongTitle(page);
        await expect(page.getByTestId('toast').getByText('Prompt copied', { exact: true })).toBeVisible();
        await animationsDone(page);
        const atRest = await pillAtRest(page);
        const close = (await closeHitsAtRest(page))?.box;
        await keepEvidence(page, `library-sidepanel-${String(width)}-${theme}`, { ...atRest, close });
        await expect.poll(async () => (await closeWatchOf(page)).goneAt, { timeout: 10_000 }).toBeDefined();

        const watch = await closeWatchOf(page);
        const rest = await closeHitsAtRest(page);
        const report = { ...watch, rest, atRest };
        test.info().annotations.push({ type: 'close button under the Notification (px)', description: JSON.stringify(report) });
        await fs.writeFile(path.join(SCREENSHOT_DIR, `library-sidepanel-${String(width)}-${theme}.json`), `${JSON.stringify(report, null, 2)}\n`);

        expectFreeThroughout(watch, rest);
        expect(close, 'the close button, with the Notification').toBeDefined();
        if (close) {
          expectAsWideAsItsRoom(atRest, width, close);
        }
      });

      test(`Categories: "Category deleted" with Undo, its sub cut, covers no pixel of the close button in any frame, where Settings and Analytics have it too (sidepanel ${String(width)} x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts, categories, settings: { theme } });
        await openSidePanel(page, extensionId, width, theme);
        const categoryManager = new CategoryManagerPage(page);
        await categoryManager.openFromLibrary();
        await categoryManager.openEditSheet(LONG_CATEGORY);

        await watchTheCloseButton(page, 'Category deleted');
        await categoryManager.getSheetDeleteButton().click();
        const notification = page.getByTestId('toast');
        await expect(notification.getByText('Category deleted', { exact: true })).toBeVisible();
        await categoryManager.expectSheetClosed();
        await animationsDone(page);
        const atRest = await pillAtRest(page);
        const undo = await notification.getByRole('button', { name: 'Undo', exact: true }).boundingBox();
        const close = (await closeHitsAtRest(page))?.box;
        await keepEvidence(page, `categories-sidepanel-${String(width)}-${theme}`, { ...atRest, undo, close });
        await expect.poll(async () => (await closeWatchOf(page)).goneAt, { timeout: 15_000 }).toBeDefined();

        const watch = await closeWatchOf(page);
        const rest = await closeHitsAtRest(page);
        const report = { ...watch, rest, atRest, undo };
        test.info().annotations.push({ type: 'close button under the Notification (px)', description: JSON.stringify(report) });
        await fs.writeFile(path.join(SCREENSHOT_DIR, `categories-sidepanel-${String(width)}-${theme}.json`), `${JSON.stringify(report, null, 2)}\n`);

        expectFreeThroughout(watch, rest);
        expect(close, 'the close button, with the Notification').toBeDefined();
        if (close) {
          expectAsWideAsItsRoom(atRest, width, close);
        }
        // Undo whole, inside the pill: only the text gives way
        expect(undo, 'Undo').not.toBeNull();
        if (undo) {
          expect(undo.x, 'Undo, inside the pill').toBeGreaterThanOrEqual(atRest.pill.left);
          expect(undo.x + undo.width, 'Undo, inside the pill').toBeLessThanOrEqual(atRest.pill.right);
        }

        // Settings and Analytics have the Section header of Categories: their close button is where its is
        for (const section of ['settings', 'analytics'] as const) {
          await categoryManager.switchToSection(section);
          await expect(page.getByTestId(`tab-${section}`)).toHaveAttribute('aria-selected', 'true');
          await animationsDone(page);
          const there = await page.locator(CLOSE).boundingBox();
          expect(there, `the close button of ${section}`).not.toBeNull();
          if (there && close) {
            expect({ left: there.x, top: there.y, width: there.width, height: there.height }, `the close button of ${section}, where Categories has it`)
              .toEqual({ left: close.left, top: close.top, width: close.width, height: close.height });
          }
        }
      });
    }
  }

  // The popup has no close button: the same Notification stays centered, as wide as the screen less 16px a side
  for (const theme of ['light', 'dark'] as const) {
    test(`the popup: "Prompt copied", its sub cut, stays centered, 16px from each edge (popup 400 x 500, ${theme})`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { prompts, categories, settings: { theme } });
      await page.setViewportSize({ width: 400, height: 500 });
      await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
      await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
      await expect(page.getByTestId('prompt-card')).toHaveCount(prompts.length);

      await copyTheLongTitle(page);
      await expect(page.getByTestId('toast').getByText('Prompt copied', { exact: true })).toBeVisible();
      await animationsDone(page);
      const atRest = await pillAtRest(page);
      await keepEvidence(page, `library-popup-${theme}`, atRest);

      expect(await page.locator(CLOSE).count(), 'no close button in the popup').toBe(0);
      expect(atRest.pill.height, 'one line high').toBe(40);
      expect(atRest.sub.scrollWidth, 'the sub, cut: the pill is as wide as its room').toBeGreaterThan(atRest.sub.clientWidth);
      expect(atRest.pill.left, 'the pill, 16px from the left edge').toBeCloseTo(NOTIFICATION_EDGE, 0);
      expect(atRest.pill.right, 'the pill, 16px from the right edge').toBeCloseTo(400 - NOTIFICATION_EDGE, 0);
    });
  }
});
