/**
 * E2E: the side panel's close button stays free under a Notification as wide as its room
 * (My-Prompt-Manager-dclj).
 *
 * My-Prompt-Manager-h1dh moved the Welcome's exit Notification, two lines high, off the close button.
 * A one-line Notification as wide as its room (the screen less 16px a side) still lay over the
 * button: in the Library its top 8px at 320px and 22px at 360 and 400px; in Categories, Settings and
 * Analytics, whose Section header puts the button 16px from the top, its whole height. A pointer
 * resting there held the Notification's time, and a click there was lost.
 *
 * In a side panel 320, 360 and 400px wide, light and dark, two Notifications too long for their room:
 * - the Library: "Prompt copied", the sub a Prompt title too long for one line;
 * - Categories: "Category deleted", the sub a 49-character name, then Undo.
 * From the frame the pill is put in to the frame it leaves, its entrance included, every pixel of the
 * close button's box is hit tested with elementFromPoint, which reads the page as drawn (the pill's
 * transform, its stacking, the rounded corners): none reaches the pill, and as the pill rests each
 * pixel reaches the button as with no Notification. At rest the pill fills its room. At 360 and
 * 400px it floats, one line high, its sub cut, from 16px of the left edge to 8px short of the
 * Library's close button (the screen less 68px): 8px or more from the button. At 320px it is laid out
 * whole, its sub on lines of its own under the message, never cut (My-Prompt-Manager-2dqm, read as
 * drawn in tests/e2e/sidepanel/notification-narrow.spec.ts), in the room the Section makes for it under
 * its header (My-Prompt-Manager-dmoc): 16px from each edge, below the close button. Settings and
 * Analytics put the button where Categories does. With "Category deleted" resting, the side panel then
 * goes to the Library, Categories, Analytics and Categories again: a Section arriving from a tab further
 * left slides in from 26px left of where it rests, and its close button came under the pill for the
 * first frames of the slide (Codex on PR #669); in every frame of the four slides, none of its pixels
 * reaches the pill, and from the left it holds still where it rests. The pill is followed from place to
 * place: a Section that makes room for it (each one at 320px, Analytics at every width) shows it in its
 * own room as it arrives, the floating one gone. The Welcome's exit Notification, two lines high, is hit tested the same way in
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

/** Longer than any side panel leaves a one-line pill, so its sub is cut, or wraps under 360px */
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
  /** Each frame: the Section's tab, whether it slides in and by how much, the button's left edge and its pixels under the pill */
  log: FrameLog[];
}

interface FrameLog {
  frame: number;
  t: number;
  /** The selected tab's data-testid */
  tab: string | null;
  /** The Section slides in (section-from-left or -right), and its offset, its computed `left` */
  sliding: boolean;
  offset: number;
  closeLeft: number | null;
  underPill: number;
}

type CloseWatchWindow = typeof globalThis & {
  closeWatch: CloseWatch;
  closeHits: () => CloseHits | null;
};

/**
 * Starts watching the close button under the Notification `message`, before the action that shows
 * it: from the frame the pill is put in until it leaves, every frame. The pill is found again where it
 * goes: a Section that makes room for it under its header shows it there as it arrives, and the
 * floating one, or the one of the Section before, leaves in the same commit (My-Prompt-Manager-dmoc)
 */
const watchTheCloseButton = (page: Page, message: string): Promise<void> =>
  page.evaluate(({ watched, selector }) => {
    const watch: CloseWatch = { frames: 0, framesWithoutButton: 0, framesUnderPill: 0, underPill: [], pillRightmost: null, log: [] };
    const boxOf = (element: Element): Box => {
      const { left, top, right, bottom, width, height } = element.getBoundingClientRect();
      return { left, top, right, bottom, width, height };
    };
    let pill: HTMLElement | null = null;
    const current = (): HTMLElement | null =>
      [...document.querySelectorAll<HTMLElement>('[data-testid="toast"]')].find((found) => (found.textContent ?? '').includes(watched)) ?? null;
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
        pill = current();
      }
      if (!pill) {
        return;
      }
      watch.frames++;
      const pillBox = boxOf(pill);
      watch.pillRightmost = Math.max(watch.pillRightmost ?? pillBox.right, pillBox.right);
      watch.lastPill = pillBox;
      const frame = hits();
      const section = document.querySelector<HTMLElement>('[data-testid="section"]');
      const offset = section ? Number.parseFloat(getComputedStyle(section).left) : Number.NaN;
      watch.log.push({
        frame: watch.frames,
        t: performance.now(),
        tab: document.querySelector('[role="tab"][aria-selected="true"]')?.getAttribute('data-testid') ?? null,
        sliding: section ? section.getAnimations().length > 0 : false,
        offset: Number.isNaN(offset) ? 0 : offset,
        closeLeft: frame?.box.left ?? null,
        underPill: frame?.underPill.length ?? 0
      });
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
      if (pill?.isConnected === false) {
        // Moved to the room of the Section that arrives, or gone
        pill = current();
        if (pill === null && watch.goneAt === undefined) {
          watch.goneAt = performance.now();
        }
        return;
      }
      const found = current();
      if (pill === null && watch.shownAt === undefined && found) {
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
  /** The sub's box, its overflow, and the box of its text as drawn, past a box that clips it included */
  sub: { box: Box; scrollWidth: number; clientWidth: number; text: Box };
}

const pillAtRest = (page: Page): Promise<PillAtRest> =>
  page.getByTestId('toast').evaluate((pill) => {
    const { left, top, right, bottom, width, height } = pill.getBoundingClientRect();
    const sub = pill.querySelector<HTMLElement>('[data-testid="toast-sub"]');
    const boxOf = (rect: { left: number; top: number; right: number; bottom: number; width: number; height: number }) => ({
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height
    });
    const none = { left: Number.NaN, top: Number.NaN, right: Number.NaN, bottom: Number.NaN, width: Number.NaN, height: Number.NaN };
    // The text where it is laid out: a box grown to fit an unbroken word holds it, the pill may not
    const range = document.createRange();
    if (sub) {
      range.selectNodeContents(sub);
    }
    return {
      pill: { left, top, right, bottom, width, height },
      sub: {
        box: sub ? boxOf(sub.getBoundingClientRect()) : none,
        scrollWidth: sub?.scrollWidth ?? 0,
        clientWidth: sub?.clientWidth ?? 0,
        text: sub ? boxOf(range.getBoundingClientRect()) : none
      }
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

/**
 * As wide as its room. From 360px it floats, one line high, its sub cut, from 16px of the left edge to
 * 8px short of the Library's close button. Under 360px it is laid out whole, its sub on lines of its
 * own, never cut (My-Prompt-Manager-2dqm), in the Section's room under its header, 16px from each edge,
 * below the close button (My-Prompt-Manager-dmoc)
 */
const expectAsWideAsItsRoom = (atRest: PillAtRest, width: number, close: Box): void => {
  const { pill, sub } = atRest;
  if (width < 360) {
    expect(pill.height, 'more than one line high: the message, then the sub').toBeGreaterThan(40);
    expect(sub.scrollWidth, 'the sub, whole in its box').toBeLessThanOrEqual(sub.clientWidth);
    // Its box and its text inside the pill: a box grown to fit an unbroken word is whole, and past the pill
    for (const [what, box] of [['its box', sub.box], ['its text', sub.text]] as const) {
      expect(box.left, `the sub, ${what} inside the pill on the left`).toBeGreaterThanOrEqual(pill.left - 0.5);
      expect(box.right, `the sub, ${what} inside the pill on the right`).toBeLessThanOrEqual(pill.right + 0.5);
      expect(box.bottom, `the sub, ${what} inside the pill below`).toBeLessThanOrEqual(pill.bottom + 0.5);
    }
  } else {
    expect(pill.height, 'one line high').toBe(40);
    expect(sub.scrollWidth, 'the sub, cut: the pill is as wide as its room').toBeGreaterThan(sub.clientWidth);
  }
  expect(pill.left, 'the pill, 16px from the left edge').toBeCloseTo(NOTIFICATION_EDGE, 0);
  if (width < 360) {
    expect(pill.right, 'the pill, 16px from the right edge, in the Section\'s room').toBeCloseTo(width - NOTIFICATION_EDGE, 0);
    expect(pill.top, 'the pill, below the close button').toBeGreaterThanOrEqual(close.bottom);
  } else {
    expect(pill.right, 'the pill, 8px short of the Library\'s close button').toBeCloseTo(width - LIBRARY_CLOSE_INSET - CLOSE_CLEARANCE, 0);
    expect(close.left - pill.right, 'room between the pill and the close button').toBeGreaterThanOrEqual(CLOSE_CLEARANCE - 0.5);
  }
};

/** Where the right edge of a pill as wide as its room rests: in the Section's room under 360px, floating clear of the close button from there */
const roomRight = (width: number): number => (width < 360 ? width - NOTIFICATION_EDGE : width - LIBRARY_CLOSE_INSET - CLOSE_CLEARANCE);

/** How the sub of a pill as wide as its room shows at that width */
const subAt = (width: number): string => (width < 360 ? 'its sub whole on lines of its own' : 'its sub cut');

test.describe('The side panel\'s close button under a Notification as wide as its room', () => {
  for (const width of SIDE_PANEL_WIDTHS) {
    for (const theme of ['light', 'dark'] as const) {
      test(`the Library: "Prompt copied", ${subAt(width)}, covers no pixel of the close button in any frame, 8px clear of it (sidepanel ${String(width)} x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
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

      test(`Categories: "Category deleted" with Undo, ${subAt(width)}, covers no pixel of the close button in any frame, where Settings and Analytics have it too (sidepanel ${String(width)} x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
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

  // Codex on PR #669: a Section arriving from a tab further left slides in from 26px left of where it
  // rests (section-from-left), its header and close button with it, so for the 450ms of the slide the
  // button came under the right end of a wide Notification already resting there. From a tab further
  // right it slides in from 26px right, away from the pill
  const CROSSINGS = [
    { tab: 'library', arrives: 'back' },
    { tab: 'categories', arrives: 'forward' },
    { tab: 'analytics', arrives: 'forward' },
    { tab: 'categories', arrives: 'back' }
  ] as const;

  for (const width of SIDE_PANEL_WIDTHS) {
    for (const theme of ['light', 'dark'] as const) {
      test(`from Section to Section under a wide Notification already resting: no pixel of the close button under it in any frame of the slides, from the left or the right (sidepanel ${String(width)} x ${String(HEIGHT)}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts, categories, settings: { theme } });
        await openSidePanel(page, extensionId, width, theme);
        const categoryManager = new CategoryManagerPage(page);
        await categoryManager.openFromLibrary();
        await categoryManager.openEditSheet(LONG_CATEGORY);

        // "Category deleted" with Undo, 6s: as wide as its room, resting before the first slide
        await watchTheCloseButton(page, 'Category deleted');
        await categoryManager.getSheetDeleteButton().click();
        await expect(page.getByTestId('toast').getByText('Category deleted', { exact: true })).toBeVisible();
        await categoryManager.expectSheetClosed();
        await animationsDone(page);
        const resting = await pillAtRest(page);

        for (const { tab } of CROSSINGS) {
          await page.getByTestId(`tab-${tab}`).click();
          await expect(page.getByTestId(`tab-${tab}`)).toHaveAttribute('aria-selected', 'true');
          await animationsDone(page);
        }
        await expect.poll(async () => (await closeWatchOf(page)).goneAt, { timeout: 15_000 }).toBeDefined();

        const watch = await closeWatchOf(page);
        // The frames in runs of one selected tab: Categories where the pill came to rest, then one run a crossing
        const runs: FrameLog[][] = [];
        for (const frame of watch.log) {
          const run = runs.at(-1);
          if (run !== undefined && run[0].tab === frame.tab) {
            run.push(frame);
          } else {
            runs.push([frame]);
          }
        }
        expect(runs.map((run) => run[0].tab), 'the Sections the Notification was over, in order').toEqual(['tab-categories', ...CROSSINGS.map(({ tab }) => `tab-${tab}`)]);
        const crossings = CROSSINGS.map(({ tab, arrives }, index) => {
          const frames = runs[index + 1];
          const sliding = frames.filter((frame) => frame.sliding);
          return {
            tab,
            arrives,
            frames: frames.length,
            slidingFrames: sliding.length,
            framesUnderPill: frames.filter((frame) => frame.underPill > 0).length,
            mostUnderPill: Math.max(0, ...frames.map((frame) => frame.underPill)),
            offsets: [Math.min(0, ...sliding.map((frame) => frame.offset)), Math.max(0, ...sliding.map((frame) => frame.offset))],
            closeLeft: [Math.min(...frames.flatMap((frame) => frame.closeLeft ?? [])), Math.max(...frames.flatMap((frame) => frame.closeLeft ?? []))]
          };
        });
        const report = { resting, crossings, frames: watch.frames, framesUnderPill: watch.framesUnderPill, underPill: watch.underPill, log: watch.log };
        test.info().annotations.push({ type: 'close button through the slides (px)', description: JSON.stringify({ resting: resting.pill, crossings }) });
        await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
        await fs.writeFile(path.join(SCREENSHOT_DIR, `crossings-sidepanel-${String(width)}-${theme}.json`), `${JSON.stringify(report, null, 2)}\n`);

        expect(resting.pill.right, 'the pill as wide as its room, resting before the first slide').toBeCloseTo(roomRight(width), 0);
        for (const crossing of crossings) {
          expect(crossing.slidingFrames, `frames of the slide into ${crossing.tab} (${crossing.arrives}) sampled with the Notification`).toBeGreaterThan(0);
        }
        expect(watch.underPill, 'pixels of the close button under the Notification').toEqual([]);
        expect(crossings.map(({ tab, arrives, framesUnderPill }) => ({ tab, arrives, framesUnderPill })), 'frames of each crossing with a pixel of the close button under the Notification')
          .toEqual(CROSSINGS.map(({ tab, arrives }) => ({ tab, arrives, framesUnderPill: 0 })));
        // From the left, the button holds still where it rests while its Section slides 26px under it
        for (const crossing of crossings.filter(({ arrives }) => arrives === 'back')) {
          expect(crossing.offsets[0], `the slide into ${crossing.tab}, from 26px left`).toBeCloseTo(-26, 0);
          expect(crossing.closeLeft[1] - crossing.closeLeft[0], `how far the close button of ${crossing.tab} moved during its slide`).toBeLessThan(0.5);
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
