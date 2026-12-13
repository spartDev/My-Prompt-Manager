/**
 * Where the keyboard goes, read in the page (My-Prompt-Manager-ou48): from the moment a test starts
 * the probe, document.activeElement is read at every animation frame and after every change of the
 * document, and each read that finds it on no element (the body) is noted. A control that hands the
 * keyboard on in the commit that removes the one that had it is never seen on the document.
 *
 * It reads after a commit, never inside one: React runs the passive effects of a commit that a
 * keypress or a click brought before the probe reads, so a landing moved from a layout effect to a
 * passive one is seen only when its commit comes from elsewhere (a read or a write that settles, a
 * timer). The unit tests read each commit with `src/test/utils/keyboardAtCommits.tsx`.
 */

import type { Page } from '@playwright/test';

import { expect, test } from '../fixtures/extension';

/** What the probe saw: how many times it read the keyboard, and the times the document had it */
export interface KeyboardProbe {
  samples: number;
  onDocument: string[];
}

/** In the page: from now on, reads the keyboard at every animation frame and after every change of the document */
export const watchTheKeyboard = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const probe: KeyboardProbe = { samples: 0, onDocument: [] };
    (window as Window & { __focusProbe?: KeyboardProbe }).__focusProbe = probe;
    const read = (when: string): void => {
      probe.samples += 1;
      const active = document.activeElement;
      if (active === null || active === document.body) {
        probe.onDocument.push(`${when} at ${String(Math.round(performance.now()))}ms`);
      }
    };
    new MutationObserver(() => { read('a change of the document'); }).observe(document.body, { childList: true, subtree: true, attributes: true });
    const frame = (): void => {
      read('a frame');
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });

/** What the probe has seen so far */
export const keyboardProbe = (page: Page): Promise<KeyboardProbe | undefined> =>
  page.evaluate(() => (window as Window & { __focusProbe?: KeyboardProbe }).__focusProbe);

/** The probe's reads since it started: some, and none that found the keyboard on the document; in the test's `keyboard` annotation */
export const expectNeverOnTheDocument = async (page: Page, landing: string): Promise<void> => {
  const probe = await keyboardProbe(page);
  test.info().annotations.push({ type: 'keyboard', description: JSON.stringify({ landing, ...probe }) });
  expect(probe?.samples).toBeGreaterThan(0);
  expect(probe?.onDocument, `the reads of document.activeElement that found the keyboard on the document, on the way to ${landing}`).toEqual([]);
};
