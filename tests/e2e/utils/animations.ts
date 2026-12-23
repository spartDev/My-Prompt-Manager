import type { Page } from '@playwright/test';

/**
 * Resolves once every finite animation of the page has ended, and its fonts are loaded: the page is at
 * rest, as a screenshot should show it. One on a scroll timeline (the scroll edge of the Library header)
 * or an endless one never ends, and is left out
 */
export const animationsDone = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.timeline instanceof DocumentTimeline && animation.effect?.getComputedTiming().endTime !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined))
    );
  });
