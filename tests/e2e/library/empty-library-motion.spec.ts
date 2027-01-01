/**
 * E2E: the card of the empty Library floats once, then rests (My-Prompt-Manager-2dqm; WCAG 2.2.2
 * Pause, Stop, Hide, Level A, which axe cannot see).
 *
 * The empty Library stays on screen as long as the Library is empty, beside its title and its text.
 * Its Prompt card floated 8px up and back in a 5.4s loop for as long as it showed, with no way to stop
 * it. It floats once now, as the Welcome's cards do (docs/DESIGN_GUIDELINES.md, Welcome steps):
 * every animation that runs on time on the screen ends within 5s of its display, the float among
 * them, and 5s after the display nothing runs on time and the card is at rest. In the popup
 * (400 x 500) and a side panel (320 x 600), in light. The display is read on the page's own
 * clock by an observer that runs from the page's first script, and the check runs on that clock,
 * 5000ms later; when each animation ends is noted in the test's `animations` annotation.
 * Under reduced motion the card never moves: no float at any moment, nothing running.
 *
 * Screenshots of the screen at rest, `empty-library-<surface>-<theme>.png`, in
 * EMPTY_LIBRARY_MOTION_SCREENSHOTS (test-results/empty-library-motion when unset).
 */

import path from 'node:path';

import type { Page } from '@playwright/test';

import { expect, test } from '../fixtures/extension';
import { seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';
import { animationsFrom } from '../utils/welcomeMotion';

const SCREENSHOT_DIR = process.env.EMPTY_LIBRARY_MOTION_SCREENSHOTS ?? 'test-results/empty-library-motion';

/** WCAG 2.2.2: what moves by itself beside the text ends within this of the screen's display */
const LIMIT_MS = 5000;

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel', file: 'sidepanel', width: 320, height: 600 }
] as const;

/** The Prompt card of the illustration, the one that floats (animate-float, src/theme/tokens.css) */
const FLOATING_CARD = '[data-testid="library-empty"] .animate-float';

interface EmptyLibrarySeen {
  shownAt?: number;
}

/** Notes when the empty Library first shows, on the page's clock: call before the page opens */
const watchTheEmptyLibrary = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    const seen: EmptyLibrarySeen = {};
    (globalThis as unknown as { emptyLibrary: EmptyLibrarySeen }).emptyLibrary = seen;
    new MutationObserver(() => {
      if (seen.shownAt === undefined && document.querySelector('[data-testid="library-empty"]')) {
        seen.shownAt = performance.now();
      }
    }).observe(document, { childList: true, subtree: true });
  });
};

const emptyLibraryShownAt = async (page: Page): Promise<number> => {
  await page.waitForFunction(() => (globalThis as unknown as { emptyLibrary?: EmptyLibrarySeen }).emptyLibrary?.shownAt !== undefined);
  return page.evaluate(() => (globalThis as unknown as { emptyLibrary: EmptyLibrarySeen }).emptyLibrary.shownAt ?? Number.NaN);
};

/** What runs on time, and where the card is, `LIMIT_MS` after `shownAt`, read on the page's clock at that moment */
const fiveSecondsAfter = (page: Page, shownAt: number) =>
  page.evaluate(
    async ({ from, limit, selector }) => {
      // A timer can fire a fraction of a millisecond before performance.now() reaches its time: wait
      // again until the page's clock has passed the limit
      while (performance.now() - from < limit) {
        await new Promise((resolve) => {
          setTimeout(resolve, Math.max(1, from + limit - performance.now()));
        });
      }
      const card = document.querySelector(selector);
      return {
        at: performance.now() - from,
        running: document
          .getAnimations()
          .filter((animation) => animation.playState === 'running' && animation.timeline instanceof DocumentTimeline)
          .map((animation) => (animation as CSSAnimation).animationName ?? (animation as CSSTransition).transitionProperty ?? 'script'),
        card: card instanceof HTMLElement ? { transform: getComputedStyle(card).transform, top: card.getBoundingClientRect().top } : null
      };
    },
    { from: shownAt, limit: LIMIT_MS, selector: FLOATING_CARD }
  );

test.describe('The card of the empty Library floats once, then rests', () => {
  for (const surface of SURFACES) {
    for (const theme of ONE_THEME) {
      test(`everything that moves by itself ends within 5s of the display, the float among it, and the card rests (${surface.name} ${String(surface.width)} x ${String(surface.height)}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { settings: { theme } });
        await watchTheEmptyLibrary(page);
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
        await expect(page.getByTestId('library-empty')).toBeVisible();

        const shownAt = await emptyLibraryShownAt(page);
        // What plays on the screen, read as it plays: when each animation ends, from the display
        const playing = await animationsFrom(page, shownAt);
        const timed = playing.filter((animation) => animation.timeline === 'document');
        const float = timed.filter((animation) => animation.name === 'float');
        const after = await fiveSecondsAfter(page, shownAt);
        test.info().annotations.push({
          type: 'animations',
          description: JSON.stringify({
            ends: timed.map((animation) => `${animation.name} ${animation.target} ends ${String(Math.round(animation.endsAt))}ms`),
            checkedAtMs: Math.round(after.at),
            runningAt5s: after.running,
            card: after.card
          })
        });
        await page.screenshot({ path: path.join(SCREENSHOT_DIR, `empty-library-${surface.name}-${theme}.png`) });

        // The card floats, once: its animation ends, within the limit
        expect(float, 'the float of the card, playing as the empty Library shows').toHaveLength(1);
        expect(float[0]?.endsAt, 'when the float ends, from the display').toBeLessThanOrEqual(LIMIT_MS);
        // Nothing loops, and nothing timed runs past the limit
        for (const animation of timed) {
          expect(animation.endsAt, `${animation.name} on ${animation.target}: when it ends, from the display`).toBeLessThanOrEqual(LIMIT_MS);
        }
        expect(after.at).toBeGreaterThanOrEqual(LIMIT_MS);
        expect(after.running, `running on time ${String(Math.round(after.at))}ms after the empty Library showed`).toEqual([]);
        expect(after.card?.transform, 'the card at rest').toBe('none');
      });
    }
  }

  for (const surface of SURFACES) {
    test(`under reduced motion the card never floats and nothing runs (${surface.name} ${String(surface.width)} x ${String(surface.height)})`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage);
      await watchTheEmptyLibrary(page);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize({ width: surface.width, height: surface.height });
      await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
      await expect(page.getByTestId('library-empty')).toBeVisible();
      await emptyLibraryShownAt(page);

      await expect(page.locator(FLOATING_CARD)).toHaveCSS('animation-name', 'none');
      // Within a few frames of the display, nothing runs that lasts (the 1ms entrances done)
      await page.evaluate(() => new Promise((resolve) => { setTimeout(resolve, 100); }));
      const still = await page.evaluate((selector) => ({
        running: document
          .getAnimations()
          .filter((animation) => animation.playState === 'running' && animation.timeline instanceof DocumentTimeline)
          .map((animation) => (animation as CSSAnimation).animationName ?? (animation as CSSTransition).transitionProperty),
        transform: (() => {
          const card = document.querySelector(selector);
          return card instanceof HTMLElement ? getComputedStyle(card).transform : null;
        })()
      }), FLOATING_CARD);
      expect(still.running, 'running under reduced motion').toEqual([]);
      expect(still.transform, 'the card, still').toBe('none');
    });
  }
});
