/**
 * E2E: a pin or an unpin under All while the Library's cards rise (My-Prompt-Manager-fbl4), on the built extension.
 * Chrome starts a CSS animation over on a node moved in the document, and React moves the cards' nodes at a
 * reorder: the top card's Unpin moves that card, the bottom card's Pin the cards above it, a middle card's Pin
 * the cards above it too. Each card wears its rise until its own rise ends, and keeps the delay of its place when
 * the list changed, so a card that has risen never rises again, and none jumps to full opacity.
 *
 * Six Prompts, Alpha the oldest, last unless pinned, in the popup (400 x 500) and a side panel 320 x 600, light and
 * dark. The rise is started by the Library filter, Pinned then All, its animations slowed ten times (CDP
 * `Animation.setPlaybackRate` 0.1; nothing else opens a CDP session on the page, whose end would put the rate back
 * to 1, and the test reads the rate it ran at). An in-page probe presses the control (`click()`) at the first
 * frame `at` ms into the rise, on the page's own clock, then reads every card's opacity a microtask after each
 * commit that reorders the list and at every frame until every card is at rest:
 *
 * - no card whose rise had ended at the press reads below full opacity;
 * - no card's opacity rises by more than 0.5 from one read to the next;
 * - the cards whose opacity falls by more than 0.25 from one read to the next, the cards that start their rise
 *   over, are the row's `replays`, and the list ends at rest, in its new order, no card wearing a rise.
 *
 * Red on main, where the cards wore the rise until the last card's own ended: unpin-top@600 (Alpha, risen, to 0),
 * pin-bottom@720 (Bravo to Foxtrot, risen, to 0), pin-delta@690 (Bravo and Charlie, risen, to 0, then back to 1 in
 * one frame when Alpha's end took the rise off) and pin-bottom@300 (Alpha, not moved, from 0.42 to 1 in one frame:
 * its delay followed it to the top, 250 to 0 ms).
 *
 * The rows with `replays` are the known remainder of a class alone: a card React moves while its own rise still
 * runs, up to its delay and MOTION.listRise after the list changes, starts it over from opacity 0
 * (DESIGN_GUIDELINES, `animate-list-rise`). My-Prompt-Manager-pvre keeps the rise's clock across the move: there
 * these rows replay nothing, and their `replays` become [].
 *
 * Every test fails on an error of the extension it does not declare (the extensionErrors fixture).
 */
import type { CDPSession, Page } from '@playwright/test';

import { DEFAULT_SETTINGS, type Prompt } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/animations';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

interface Surface {
  name: string;
  file: 'popup' | 'sidepanel';
  width: number;
  height: number;
}

const SURFACES: readonly Surface[] = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
];

const CATEGORIES = [createCategorySeed({ id: 'cat-work', name: 'Work', color: '#3B82F6' })];
const TITLES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'] as const;
/** The default sort, the last updated first: Alpha is the oldest, last once it is not pinned */
const NEWEST_FIRST = ['Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Alpha'] as const;
const LONG = 'a Prompt long enough to fill the two lines of its card\'s preview, so that six of them make the list scroll.';

/** The rate the rise is slowed to */
const PLAYBACK_RATE = 0.1;

/**
 * A press under All during the rise. With the delays 0, 50… 250 ms and a rise of 500 ms, each card's own rise ends
 * at its delay + 500 ms: the first at 500 ms, the sixth at 750 ms. `at` keeps 20 ms or more from every end it
 * relies on
 */
interface Press {
  name: string;
  pinned: readonly string[];
  control: string;
  /** Milliseconds into the rise, on the page's clock */
  at: number;
  /** The cards' order once the press has reordered them */
  after: readonly string[];
  /** The cards React moves whose rise has ended at the press: the row relies on it */
  risen: readonly string[];
  /** The cards that start their rise over: React moves them while their own rise still runs */
  replays: readonly string[];
}

const PRESSES: readonly Press[] = [
  // Alpha's rise ended at 500 ms; React moves Alpha's node
  { name: 'unpin-top@600', pinned: ['Alpha'], control: 'Unpin Alpha', at: 600, after: NEWEST_FIRST, risen: ['Alpha'], replays: [] },
  // Bravo to Foxtrot ended by 700 ms; React moves their five nodes, Alpha's rise runs until 750 ms
  { name: 'pin-bottom@720', pinned: [], control: 'Pin Alpha', at: 720, after: TITLES, risen: ['Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'], replays: [] },
  // Bravo and Charlie ended by 550 ms; React moves their nodes, Foxtrot's and Alpha's rises run on
  { name: 'pin-delta@690', pinned: [], control: 'Pin Delta', at: 690, after: ['Delta', 'Bravo', 'Charlie', 'Echo', 'Foxtrot', 'Alpha'], risen: ['Bravo', 'Charlie'], replays: [] },
  // Alpha, 50 ms into its rise, keeps its node and its delay at the top. Known: the five React moves, still
  // rising, start their rise over (My-Prompt-Manager-pvre)
  { name: 'pin-bottom@300', pinned: [], control: 'Pin Alpha', at: 300, after: TITLES, risen: [], replays: ['Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'] },
  // Known: Alpha, at full opacity 300 ms into its 500 ms rise, starts it over (My-Prompt-Manager-pvre)
  { name: 'unpin-top@300', pinned: ['Alpha'], control: 'Unpin Alpha', at: 300, after: NEWEST_FIRST, risen: [], replays: ['Alpha'] }
];

/** The six Prompts, those of `pinned` pinned */
const sixPrompts = (pinned: readonly string[]): Prompt[] => {
  const now = Date.now();
  return NEWEST_FIRST.map((title, position) => createPromptSeed({
    id: title.toLowerCase(),
    title,
    category: 'Work',
    content: `${title}: ${LONG}`,
    pinned: pinned.includes(title),
    createdAt: now - 60_000 - position * 1_000,
    updatedAt: now - 60_000 - position * 1_000
  }));
};

/** Slows every animation of the page: the session stays open for the test, as its end puts the rate back to 1 */
const slowAnimations = async (page: Page): Promise<CDPSession> => {
  const session = await page.context().newCDPSession(page);
  await session.send('Animation.enable');
  await session.send('Animation.setPlaybackRate', { playbackRate: PLAYBACK_RATE });
  return session;
};

/** What the probe saw from the press until every card was at rest */
interface Seen {
  /** The page's clock over the wall clock, while the probe read */
  rate: number;
  frames: number;
  commits: number;
  /** The cards whose rise had ended at the press */
  risenAtPress: string[];
  /** Reads of a card whose rise had ended at the press, below full opacity */
  risenBelowFull: string[];
  /** Opacity rising by more than 0.5 from one read to the next */
  jumps: string[];
  /** Opacity falling by more than 0.25 from one read to the next: a rise started over */
  drops: string[];
  /** Whether every card came to rest before the probe gave up */
  atRest: boolean;
}

/**
 * In the page: waits for the rise of the first card, presses `control` at the first frame `at` ms into it, then
 * reads every card's opacity after each commit that reorders the list and at every frame, until every card has
 * been at rest (full opacity, no rise running) for five frames, or `limit` ms of the wall clock
 */
const pressDuringTheRise = (page: Page, at: number, control: string): Promise<Seen> =>
  page.getByRole('list', { name: /prompts? found$/ }).evaluate((list, { riseAt, name, limit }) => new Promise<Seen>((resolve, reject) => {
    const titleOf = (item: Element): string => item.querySelector('h3')?.textContent ?? '?';
    const isRise = (animation: Animation): boolean => animation instanceof CSSAnimation && animation.animationName.startsWith('card-rise');
    const ended = new Set<string>();
    list.addEventListener('animationend', (event) => {
      if (event instanceof AnimationEvent && event.target instanceof Element && event.target.parentElement === list && event.animationName.startsWith('card-rise')) {
        ended.add(titleOf(event.target));
      }
    });
    let riseStart: number | null = null;
    const waitForTheMoment = (): void => {
      if (riseStart === null) {
        const start = list.firstElementChild?.getAnimations().find(isRise)?.startTime;
        riseStart = typeof start === 'number' ? start : null;
      }
      if (riseStart === null || Number(document.timeline.currentTime) - riseStart < riseAt) {
        requestAnimationFrame(waitForTheMoment);
        return;
      }
      const button = Array.from(list.querySelectorAll('button')).find((element) => element.getAttribute('aria-label') === name);
      if (button === undefined) {
        reject(new Error(`No ${name} in the list`));
        return;
      }
      const risenAtPress = Array.from(list.children, titleOf).filter((title) => ended.has(title));
      const previous = new Map(Array.from(list.children, (item) => [titleOf(item), Number.parseFloat(getComputedStyle(item).opacity)]));
      const seen: Seen = { rate: 0, frames: 0, commits: 0, risenAtPress, risenBelowFull: [], jumps: [], drops: [], atRest: false };
      const wallStart = performance.now();
      const clockStart = Number(document.timeline.currentTime);
      const read = (when: string): boolean => {
        let still = true;
        for (const item of Array.from(list.children)) {
          const title = titleOf(item);
          const opacity = Number.parseFloat(getComputedStyle(item).opacity);
          const before = previous.get(title) ?? opacity;
          const stamp = `${when} +${String(Math.round(performance.now() - wallStart))}ms: ${title}`;
          if (risenAtPress.includes(title) && opacity < 1 && seen.risenBelowFull.length < 20) { seen.risenBelowFull.push(`${stamp} at ${opacity.toFixed(2)}`); }
          if (opacity - before > 0.5 && seen.jumps.length < 20) { seen.jumps.push(`${stamp} ${before.toFixed(2)} -> ${opacity.toFixed(2)}`); }
          if (before - opacity > 0.25 && seen.drops.length < 20) { seen.drops.push(`${stamp} ${before.toFixed(2)} -> ${opacity.toFixed(2)}`); }
          previous.set(title, opacity);
          still &&= opacity === 1 && !item.getAnimations().some((animation) => isRise(animation) && animation.playState === 'running');
        }
        return still;
      };
      new MutationObserver(() => {
        seen.commits += 1;
        read('after a commit');
      }).observe(list, { childList: true });
      let stillFrames = 0;
      const frame = (): void => {
        seen.frames += 1;
        stillFrames = read('at a frame') && seen.commits > 0 ? stillFrames + 1 : 0;
        const elapsed = performance.now() - wallStart;
        if (stillFrames < 5 && elapsed < limit) {
          requestAnimationFrame(frame);
          return;
        }
        seen.rate = (Number(document.timeline.currentTime) - clockStart) / elapsed;
        seen.atRest = stillFrames >= 5;
        resolve(seen);
      };
      button.click();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(waitForTheMoment);
  }), { riseAt: at, name: control, limit: 15_000 });

/** Each card's title, opacity, transform and whether it wears a rise, in the order the list shows them */
const cardsAtRest = (page: Page): Promise<string[]> =>
  page.getByRole('list', { name: /prompts? found$/ }).evaluate((list) => Array.from(list.children, (item) => {
    const style = getComputedStyle(item);
    const transform = style.transform === 'none' || new DOMMatrix(style.transform).isIdentity ? 'no transform' : `transform ${style.transform}`;
    const wearsRise = /\banimate-list-rise/.test(item.className) ? ', wears a rise' : '';
    return `${item.querySelector('h3')?.textContent ?? ''} opacity ${style.opacity}, ${transform}${wearsRise}`;
  }));

const restOf = (titles: readonly string[]): string[] => titles.map((title) => `${title} opacity 1, no transform`);

test.describe('A pin under All while the cards rise: a card that has risen never rises again, none jumps to full opacity (My-Prompt-Manager-fbl4)', () => {
  for (const surface of SURFACES) {
    for (const press of PRESSES) {
      for (const theme of ONE_THEME) {
        const outcome = press.replays.length === 0 ? 'no card rises again' : `known: ${press.replays.join(', ')} rise again`;
        test(`${press.name} (${surface.name}, ${theme}): ${outcome}, no card that had risen leaves full opacity, none jumps`, async ({ page, storage, extensionId }) => {
          await seedLibrary(storage, { categories: CATEGORIES, prompts: sixPrompts(press.pinned), settings: { ...DEFAULT_SETTINGS, theme } });
          await page.setViewportSize({ width: surface.width, height: surface.height });
          await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
          if (theme === 'dark') {
            await expect(page.locator('html')).toHaveClass(/\bdark\b/);
          } else {
            await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
          }
          await expect(page.getByTestId('prompt-card')).toHaveCount(TITLES.length);
          await animationsDone(page);
          await page.getByTestId('library-filter-pinned').click();
          await expect(page.getByTestId('library-filter-pinned')).toHaveAttribute('aria-checked', 'true');
          await animationsDone(page);

          const slowed = await slowAnimations(page);
          await page.getByTestId('library-filter-all').click();
          await expect(page.getByTestId('prompt-card')).toHaveCount(TITLES.length);
          const seen = await pressDuringTheRise(page, press.at, press.control);
          test.info().annotations.push({ type: 'seen', description: JSON.stringify({ press: press.name, surface: surface.name, theme, ...seen }) });

          expect(seen.rate, 'the page\'s clock over the wall clock while the probe read').toBeGreaterThan(PLAYBACK_RATE / 2);
          expect(seen.rate, 'the page\'s clock over the wall clock while the probe read').toBeLessThan(PLAYBACK_RATE * 2);
          expect(seen.commits, 'reads after the commit that reorders the list').toBeGreaterThan(0);
          expect(press.risen.filter((title) => !seen.risenAtPress.includes(title)), 'the moved cards the row relies on, whose rise had not ended at the press').toEqual([]);
          expect(seen.risenBelowFull, 'reads of a card whose rise had ended at the press, below full opacity').toEqual([]);
          expect(seen.jumps, 'a card\'s opacity rising by more than 0.5 from one read to the next').toEqual([]);
          const replayed = [...new Set(seen.drops.map((drop) => /: (\w+) /.exec(drop)?.[1] ?? drop))].sort();
          expect(replayed, `the cards that started their rise over (${seen.drops.join('; ')})`).toEqual([...press.replays].sort());
          expect(seen.atRest, 'every card at rest before the probe gave up').toBe(true);

          await slowed.detach();
          await animationsDone(page);
          expect(await cardsAtRest(page)).toEqual(restOf(press.after));
        });
      }
    }
  }
});
