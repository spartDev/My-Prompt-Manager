/**
 * E2E: the Library's cards rise when the Library filter or the Prompts listed change, and not when a pin
 * only reorders them once they have risen (My-Prompt-Manager-gdfa), on the built extension. Chrome restarts a
 * CSS animation on a node moved in the DOM, and React reorders the cards' nodes at a pin under All, the moved
 * card's own or those around it: with the rise's class left on the cards once they had risen, every card React
 * moved faded out and rose again, the one holding the keyboard invisible for its stagger delay. Six Prompts,
 * Alpha the oldest, last unless pinned. A pin while the cards rise: library-rise-pin-mid-rise.spec.ts
 * (My-Prompt-Manager-fbl4).
 *
 * - A pin under All, from the keyboard (Tab, then Enter; in light) and the pointer (a click of the
 *   mouse), in the popup (400 x 500) and a side panel 320 x 600: the top card's Unpin sends Alpha last
 *   (React moves Alpha's node), the bottom card's Pin sends it first (React moves the five others). A probe
 *   in the page reads every card's computed opacity and transform a microtask after the commit that
 *   reorders the list (a MutationObserver on its children), then at every frame for as long as the longest
 *   rise lasts (MOTION.listStaggerSteps x listStagger + listRise, and 200 ms more), and notes every rise that
 *   starts on a card: no read finds a card below full opacity or with a transform other than its own before
 *   the press, and no rise starts. Red on main, where Alpha read opacity 0 and translateY(12px) after the
 *   commit of the Unpin, and Bravo to Foxtrot after that of the Pin.
 * - The cards still rise, popup and side panel: at the first show, and at each change of the Library filter
 *   (All to Pinned, where Alpha alone is listed, then back to All), every card listed starts a rise
 *   (animationstart, card-rise or card-rise-again), below full opacity as it starts; at rest each card is at
 *   full opacity, with no transform (none, or on main the identity its ended rise keeps).
 * - Reduced motion, popup and side panel: the rise at the first show lasts 1 ms with no delay, and Enter on
 *   the top card's Unpin plays none (red on main, where Alpha read opacity 0 after the commit).
 *
 * Every test fails on an error of the extension it does not declare (the extensionErrors fixture).
 * Screenshots in LIBRARY_RISE_SCREENSHOTS (test-results/library-rise when unset): <move>-commit-<surface>-<theme>.png,
 * the list just after the commit that moves the card, and <move>-rest-<surface>-<theme>.png, the list at rest.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { MOTION } from '../../../src/theme/motion';
import { DEFAULT_SETTINGS, type Prompt } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/animations';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOTS_DIR = process.env.LIBRARY_RISE_SCREENSHOTS ?? 'test-results/library-rise';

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

type Theme = 'light' | 'dark';

const CATEGORIES = [createCategorySeed({ id: 'cat-work', name: 'Work', color: '#3B82F6' })];
const TITLES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'] as const;
/** The default sort, the last updated first: Alpha is the oldest, last once it is not pinned */
const NEWEST_FIRST = ['Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Alpha'] as const;
const LONG = 'a Prompt long enough to fill the two lines of its card\'s preview, so that six of them make the list scroll.';

/** How long the longest rise of a card lasts, its stagger delay and its own length, and a margin */
const RISE_WINDOW = MOTION.listStaggerSteps * MOTION.listStagger + MOTION.listRise + 200;

/** A move of Alpha's card under All: the Prompts pinned before, the control pressed, its name after, and the cards' order before and after */
interface Move {
  name: string;
  pinned: readonly string[];
  control: string;
  after: string;
  before: readonly string[];
  moved: readonly string[];
}

const MOVES: readonly Move[] = [
  { name: 'unpin-top', pinned: ['Alpha'], control: 'Unpin Alpha', after: 'Pin Alpha', before: TITLES, moved: NEWEST_FIRST },
  { name: 'pin-bottom', pinned: [], control: 'Pin Alpha', after: 'Unpin Alpha', before: NEWEST_FIRST, moved: TITLES }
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

const scroller = (page: Page): Locator => page.getByRole('main', { name: 'My Prompt Manager content' });
const cardsList = (page: Page): Locator => page.getByRole('list', { name: /prompts? found$/ });

/** Opens the surface in the theme and motion asked, and waits for the six cards and the end of their rise */
const openSurface = async (page: Page, extensionId: string, surface: Surface, theme: Theme, reducedMotion: 'reduce' | 'no-preference' = 'no-preference'): Promise<void> => {
  await page.emulateMedia({ reducedMotion });
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
  if (theme === 'dark') {
    await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  } else {
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  }
  await expect(page.getByTestId('prompt-card')).toHaveCount(TITLES.length);
  await expect(page.getByTestId('library-filter-all')).toHaveAttribute('aria-checked', 'true');
  await animationsDone(page);
};

/** Tab, from where the keyboard is, until `target` has it */
const tabTo = async (page: Page, target: Locator): Promise<void> => {
  for (let presses = 0; presses < 60 && !(await target.evaluate((element) => element === document.activeElement)); presses++) {
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
};

/** A click of the mouse at the middle of `control`, which, unlike `locator.click()`, scrolls nothing first */
const clickWithTheMouse = async (page: Page, control: Locator): Promise<void> => {
  const box = await control.boundingBox();
  if (box === null) { throw new Error('No box to click'); }
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
};

/** Resolves once the list's scroll has not moved for a few frames: a smooth scroll has ended */
const scrollSettled = (page: Page): Promise<void> =>
  scroller(page).evaluate((element) => new Promise<void>((resolve) => {
    let last = element.scrollTop;
    let still = 0;
    const frame = (): void => {
      still = element.scrollTop === last ? still + 1 : 0;
      last = element.scrollTop;
      if (still >= 5) { resolve(); } else { requestAnimationFrame(frame); }
    };
    requestAnimationFrame(frame);
  }));

/** The cards' titles, in the order the list shows them */
const cardTitles = (page: Page): Promise<string[]> =>
  page.getByTestId('prompt-card').evaluateAll((cards) => cards.map((card) => card.querySelector('h3')?.textContent ?? ''));

/**
 * Each card's computed opacity and transform, in the order the list shows them. The identity matrix reads as no
 * transform: a rise ended and kept by its fill mode leaves the card at translateY(0), drawn as without one
 */
const cardsAtRest = (page: Page): Promise<string[]> =>
  cardsList(page).evaluate((list) => Array.from(list.children, (item) => {
    const style = getComputedStyle(item);
    const transform = style.transform === 'none' || new DOMMatrix(style.transform).isIdentity ? 'no transform' : `transform ${style.transform}`;
    return `${item.querySelector('h3')?.textContent ?? ''} opacity ${style.opacity}, ${transform}`;
  }));

const restOf = (titles: readonly string[]): string[] => titles.map((title) => `${title} opacity 1, no transform`);

/** What the probe of the cards saw: the reads that found a card off its rest, the rises that started on a card, and how many reads it made */
interface CardsProbe {
  offRest: string[];
  rises: string[];
  commitReads: number;
  frameReads: number;
}

type ProbeWindow = Window & { __cardsProbe?: CardsProbe; __cardsCommitted?: Promise<void>; __cardsSettled?: Promise<void> };

/**
 * In the page: from now on, reads every card's computed opacity and transform a microtask after each change of
 * the list's children (React's commit of a reorder), and at every frame until `windowMs` after the first such
 * change; and notes every rise that starts on a card. A read off the rest, below full opacity or with a
 * transform other than the card's own as the probe starts, is noted with the card's title and the time since
 * that first change
 */
const watchTheCards = (page: Page): Promise<void> =>
  cardsList(page).evaluate((list, windowMs) => {
    const probe: CardsProbe = { offRest: [], rises: [], commitReads: 0, frameReads: 0 };
    let committedAt = Number.NaN;
    let markCommitted = (): void => undefined;
    let markSettled = (): void => undefined;
    const target = window as ProbeWindow;
    target.__cardsProbe = probe;
    target.__cardsCommitted = new Promise<void>((resolve) => { markCommitted = resolve; });
    target.__cardsSettled = new Promise<void>((resolve) => { markSettled = resolve; });
    const titleOf = (item: Element): string => item.querySelector('h3')?.textContent ?? '?';
    // Each card's transform at rest, before the press: a reorder moves its node, never makes it anew
    const atRest = new Map(Array.from(list.children, (item) => [item, getComputedStyle(item).transform]));
    const read = (when: string): void => {
      const since = Number.isNaN(committedAt) ? 'before the commit' : `+${String(Math.round(performance.now() - committedAt))}ms`;
      for (const item of Array.from(list.children)) {
        const style = getComputedStyle(item);
        const rest = atRest.get(item);
        if ((Number.parseFloat(style.opacity) < 1 || style.transform !== rest) && probe.offRest.length < 40) {
          probe.offRest.push(`${when} ${since}: ${titleOf(item)} opacity ${style.opacity}, transform ${style.transform} (at rest ${rest ?? 'not a card yet'})`);
        }
      }
    };
    new MutationObserver(() => {
      if (Number.isNaN(committedAt)) { committedAt = performance.now(); }
      probe.commitReads += 1;
      read('after a commit');
      markCommitted();
    }).observe(list, { childList: true });
    list.addEventListener('animationstart', (event) => {
      if (event instanceof AnimationEvent && event.target instanceof Element && event.target.parentElement === list) {
        probe.rises.push(`${titleOf(event.target)} ${event.animationName}`);
      }
    });
    const frame = (): void => {
      probe.frameReads += 1;
      read('at a frame');
      if (performance.now() - committedAt >= windowMs) {
        markSettled();
      } else {
        requestAnimationFrame(frame);
      }
    };
    requestAnimationFrame(frame);
  }, RISE_WINDOW);

const committed = (page: Page): Promise<void> => page.evaluate(() => (window as ProbeWindow).__cardsCommitted);
const settled = (page: Page): Promise<void> => page.evaluate(() => (window as ProbeWindow).__cardsSettled);

/** The probe's reads, which must have run after the commit and at frames, and found every card at rest, no rise started; in the test's `cards` annotation */
const expectCardsStill = async (page: Page, where: string): Promise<void> => {
  const probe = await page.evaluate(() => (window as ProbeWindow).__cardsProbe);
  test.info().annotations.push({ type: 'cards', description: JSON.stringify({ where, ...probe }) });
  expect(probe?.commitReads, 'reads after the commit that reorders the list').toBeGreaterThan(0);
  expect(probe?.frameReads, 'reads at frames').toBeGreaterThan(10);
  expect(probe?.offRest, `the reads that found a card below full opacity or with a transform (${where})`).toEqual([]);
  expect(probe?.rises, `the rises that started on a card (${where})`).toEqual([]);
};

const shoot = async (page: Page, name: string): Promise<void> => {
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, name) });
};

/** A rise that started on a card: its title, its keyframes, and, as it started, the card's opacity and the animation's duration and delay */
interface Rise {
  title: string;
  name: string;
  opacity: number;
  duration: string;
  delay: string;
}

type RisesWindow = Window & { __rises?: Rise[] };

/** From the page's start: notes every rise that starts on a card of the Library */
const noteTheRises = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    const rises: Rise[] = [];
    (window as RisesWindow).__rises = rises;
    document.addEventListener('animationstart', (event) => {
      const card = event.target;
      if (!(card instanceof HTMLElement) || card.getAttribute('role') !== 'listitem' || !event.animationName.startsWith('card-rise')) { return; }
      const style = getComputedStyle(card);
      rises.push({
        title: card.querySelector('h3')?.textContent ?? '',
        name: event.animationName,
        opacity: Number.parseFloat(style.opacity),
        duration: style.animationDuration,
        delay: style.animationDelay
      });
    }, true);
  });
};

/** The rises noted since the last call, which forgets them */
const takeRises = (page: Page): Promise<Rise[]> =>
  page.evaluate(() => {
    const rises = (window as RisesWindow).__rises ?? [];
    return rises.splice(0, rises.length);
  });

/**
 * Every card listed rose, those of `titles` (the six by default); with `belowFull`, each below full opacity as its
 * rise started. A rise of 1 ms, under reduced motion, can have ended by the time its start is told
 */
const expectEveryCardRose = (
  rises: readonly Rise[],
  where: string,
  { titles = TITLES, belowFull = true }: { titles?: readonly string[]; belowFull?: boolean } = {}
): void => {
  test.info().annotations.push({ type: 'rises', description: JSON.stringify({ where, rises }) });
  expect([...new Set(rises.map((rise) => rise.title))].sort(), `the cards that rose (${where})`).toEqual([...titles].sort());
  for (const rise of rises) {
    expect(rise.name, `${rise.title}'s keyframes (${where})`).toMatch(/^card-rise(-again)?$/);
    if (belowFull) {
      expect(rise.opacity, `${rise.title}'s opacity as its rise started (${where})`).toBeLessThan(1);
    }
  }
};

test.describe('The Library\'s cards rise when the list changes, never when a pin only reorders them once they have risen (My-Prompt-Manager-gdfa)', () => {
  for (const surface of SURFACES) {
    for (const move of MOVES) {
      for (const theme of ONE_THEME) {
        test(`${move.name} from the keyboard under All (${surface.name}, ${theme}): no card the reorder moves leaves full opacity or takes a transform, and none rises`, async ({ page, storage, extensionId }) => {
          await seedLibrary(storage, { categories: CATEGORIES, prompts: sixPrompts(move.pinned), settings: { ...DEFAULT_SETTINGS, theme } });
          await openSurface(page, extensionId, surface, theme);
          expect(await cardTitles(page)).toEqual([...move.before]);
          expect(await cardsAtRest(page)).toEqual(restOf(move.before));
          const control = page.getByRole('button', { name: move.control, exact: true });
          await tabTo(page, control);
          await scrollSettled(page);
          await watchTheCards(page);

          await page.keyboard.press('Enter');

          await committed(page);
          await shoot(page, `${move.name}-commit-${surface.name}-${theme}.png`);
          await expect.poll(() => cardTitles(page)).toEqual([...move.moved]);
          await expect(page.getByRole('button', { name: move.after, exact: true })).toBeFocused();
          await settled(page);
          await expectCardsStill(page, `${move.name}, keyboard, ${surface.name}, ${theme}`);
          await scrollSettled(page);
          await animationsDone(page);
          expect(await cardsAtRest(page)).toEqual(restOf(move.moved));
          await shoot(page, `${move.name}-rest-${surface.name}-${theme}.png`);
        });
      }

      test(`${move.name} with the pointer under All (${surface.name}): no card the reorder moves leaves full opacity or takes a transform, and none rises`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: sixPrompts(move.pinned), settings: { ...DEFAULT_SETTINGS, theme: 'light' } });
        await openSurface(page, extensionId, surface, 'light');
        expect(await cardTitles(page)).toEqual([...move.before]);
        const control = page.getByRole('button', { name: move.control, exact: true });
        // The bottom card's Pin in view: the list at its end
        await scroller(page).evaluate((element, toTheEnd) => { element.scrollTop = toTheEnd ? element.scrollHeight : 0; }, move.name === 'pin-bottom');
        await scrollSettled(page);
        await watchTheCards(page);

        await clickWithTheMouse(page, control);

        await expect.poll(() => cardTitles(page)).toEqual([...move.moved]);
        await expect(page.getByRole('button', { name: move.after, exact: true })).toBeFocused();
        await settled(page);
        await expectCardsStill(page, `${move.name}, pointer, ${surface.name}`);
        await animationsDone(page);
        expect(await cardsAtRest(page)).toEqual(restOf(move.moved));
      });
    }

    test(`The cards rise at the first show and at a change of the Library filter (${surface.name}), and rest at full opacity with no transform`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: sixPrompts(['Alpha']), settings: { ...DEFAULT_SETTINGS, theme: 'light' } });
      await noteTheRises(page);
      await openSurface(page, extensionId, surface, 'light');
      expectEveryCardRose(await takeRises(page), `the first show, ${surface.name}`);
      expect(await cardsAtRest(page)).toEqual(restOf(TITLES));

      await page.getByTestId('library-filter-pinned').click();
      await expect(page.getByTestId('prompt-card')).toHaveCount(1);
      await animationsDone(page);
      expectEveryCardRose(await takeRises(page), `the switch to Pinned, ${surface.name}`, { titles: ['Alpha'] });
      expect(await cardsAtRest(page)).toEqual(restOf(['Alpha']));

      await page.getByTestId('library-filter-all').click();
      await expect(page.getByTestId('prompt-card')).toHaveCount(TITLES.length);
      await animationsDone(page);
      expectEveryCardRose(await takeRises(page), `back to All, ${surface.name}`);
      expect(await cardsAtRest(page)).toEqual(restOf(TITLES));
    });

    test(`Under reduced motion (${surface.name}): the cards rise in 1ms with no delay at the first show, and Enter on the top card's Unpin plays no rise`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: sixPrompts(['Alpha']), settings: { ...DEFAULT_SETTINGS, theme: 'light' } });
      await noteTheRises(page);
      await openSurface(page, extensionId, surface, 'light', 'reduce');
      const rises = await takeRises(page);
      expectEveryCardRose(rises, `the first show under reduced motion, ${surface.name}`, { belowFull: false });
      for (const rise of rises) {
        expect([rise.duration, rise.delay], `${rise.title}'s rise under reduced motion`).toEqual(['0.001s', '0s']);
      }
      const control = page.getByRole('button', { name: 'Unpin Alpha', exact: true });
      await tabTo(page, control);
      await watchTheCards(page);

      await page.keyboard.press('Enter');

      await expect.poll(() => cardTitles(page)).toEqual([...NEWEST_FIRST]);
      await settled(page);
      await expectCardsStill(page, `unpin-top, keyboard, reduced motion, ${surface.name}`);
      expect(await takeRises(page)).toEqual([]);
    });
  }
});
