/**
 * E2E: a card moved within the Library's list keeps its control with the keyboard in view
 * (My-Prompt-Manager-5pz8), on the built extension. Under All, pinned Prompts come first: Enter on a card's
 * Pin moves the card. React reorders the nodes, the card's own or those around it; the Pin keeps the keyboard
 * or gets it back, and the list's scroll stays where it was, which left it out of view, a keyboard user seeing
 * no focus (WCAG 2.4.11). Six Prompts, so the list scrolls.
 * The Pin's ring is its focus-interactive outline, read from its computed style (2px, 1px out): "in view"
 * means that ring's box lies whole inside the list's box (the scroller's), from top to bottom.
 *
 * - AC1, from the keyboard, light and dark, in the popup (400 x 500) and the side panel at 320 x 600: Enter
 *   on the top card's Unpin moves it to the end of the list, and Enter on the bottom card's Pin moves it to
 *   the top; each time the Pin keeps the keyboard, :focus-visible, the list scrolls until the Pin's ring is
 *   in view, smoothly (the scroller passes through more than one position), and the moved card lies at
 *   least about 12px inside the list, its scroll margin (scroll-my-3). Red on main, where the list stayed
 *   put and the Pin was out of view.
 * - AC2, no scroll when the control stays in view: on one-line cards, the list scrolled to the first card's
 *   top, the top card unpinned from the keyboard goes second, below the other pinned card, its Pin's ring
 *   still in view, and the list's scroll never moves; nor with the list at 2px, red in the popup while the
 *   card moved down replayed its rise (My-Prompt-Manager-gdfa): measured 12px low, mid-rise, its Pin's ring
 *   seemed cut by the list's bottom, and the list scrolled from 2 to 118. Under reduced motion the list jumps
 *   to the Pin in one step: one position.
 * - A card taller than the list, in a side panel 320 x 420 and 320 x 380: the top card unpinned, or the
 *   bottom card pinned, from the keyboard; the list moves the Pin alone, its ring whole inside the list.
 * - The rule is :focus-visible, Chrome's mark of a keyboard focus, not whether a ring shows: a click on a Pin
 *   the keyboard did not reach with Tab leaves it without :focus-visible, its ring drawn all the same
 *   (focus-interactive draws on :focus), and the list stays where it was, though the Pin is then out of
 *   view: the top card's Unpin clicked, a Pin that did not have the keyboard, then the bottom card's Pin
 *   clicked, the Pin the first click gave the keyboard to. A click on the Pin that has the keyboard, reached
 *   with Tab, leaves it :focus-visible, and the list follows the card. Clicked through page.mouse:
 *   locator.click() scrolls its target into view first.
 * - No scroll anchoring, under a search, whose count of results stands above the cards: Chrome's anchoring
 *   kept a moved card in place by moving the scroll before the hook ran. Bravo's Unpin from the keyboard,
 *   its ring still in view, leaves the list's scroll where it was; a click on the bottom card's Pin, the
 *   list at its end, leaves it there; Enter on that Pin scrolls the list back up smoothly, the card 12px
 *   clear. Each red without overflow-anchor: none on the list's scroller.
 *
 * Every test fails on an error of the extension it does not declare (the extensionErrors fixture).
 * Screenshots in CARD_MOVE_SCREENSHOTS (test-results/card-move when unset): unpin-top-<surface>-<theme>.png
 * and pin-bottom-<surface>-<theme>.png, the moved card's Pin with the keyboard once the list has scrolled,
 * tall-card-<move>-<surface>.png, the Pin of a card taller than the list, and search-pin-bottom-<surface>-<theme>.png,
 * the bottom card's Pin under a search once the list has scrolled back up.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { DEFAULT_SETTINGS, type Prompt } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/animations';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.CARD_MOVE_SCREENSHOTS ?? 'test-results/card-move';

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
/** Side panels so short that a card, about 170px high, is taller than the list */
const SHORT_SIDE_PANELS: readonly Surface[] = [
  { name: 'sidepanel-320x420', file: 'sidepanel', width: 320, height: 420 },
  { name: 'sidepanel-320x380', file: 'sidepanel', width: 320, height: 380 }
];

type Theme = 'light' | 'dark';

const CATEGORIES = [createCategorySeed({ id: 'cat-work', name: 'Work', color: '#3B82F6' })];
const TITLES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot'] as const;
/** The default sort, the last updated first: Alpha is the oldest, last once it is not pinned */
const NEWEST_FIRST = ['Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Alpha'] as const;
const ALPHA_LAST = ['Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Alpha'];
const LONG = 'a Prompt long enough to fill the two lines of its card\'s preview, so that six of them make the list scroll.';
/** The scroll margin of a card, scroll-my-3, less a pixel for rounding */
const CARD_CLEAR = 11;

/** The six Prompts, those of `pinned` pinned, each with `content` after its title */
const sixPrompts = (pinned: readonly string[], content: string = LONG): Prompt[] => {
  const now = Date.now();
  return NEWEST_FIRST.map((title, position) => createPromptSeed({
    id: title.toLowerCase(),
    title,
    category: 'Work',
    content: `${title}: ${content}`,
    pinned: pinned.includes(title),
    createdAt: now - 60_000 - position * 1_000,
    updatedAt: now - 60_000 - position * 1_000
  }));
};

const scroller = (page: Page): Locator => page.getByRole('main', { name: 'My Prompt Manager content' });

/** Opens the surface in the theme and motion asked, and waits for the six cards */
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
  await expect(page.getByRole('radiogroup', { name: 'Library filter' }).getByRole('radio', { name: 'All', exact: true })).toHaveAttribute('aria-checked', 'true');
  await animationsDone(page);
};

/** Searches the Library for `query`, which all six Prompts match, and waits for the results, their count above the cards */
const searchFor = async (page: Page, query: string): Promise<void> => {
  await page.getByRole('searchbox').fill(query);
  await expect(page.getByTestId('list-header')).toBeVisible();
  await expect(page.getByTestId('prompt-card')).toHaveCount(TITLES.length);
  await animationsDone(page);
};

/** Tab, from where the keyboard is, until `target` has it */
const tabTo = async (page: Page, target: Locator): Promise<void> => {
  for (let presses = 0; presses < 60 && !(await target.evaluate((element) => element === document.activeElement)); presses++) {
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
};

/** The cards' titles, in the order the list shows them */
const cardTitles = (page: Page): Promise<string[]> =>
  page.getByTestId('prompt-card').evaluateAll((cards) => cards.map((card) => card.querySelector('h3')?.textContent ?? ''));

/** Where the ring of `control` lies in the list: its width past the box (outline and offset), and its room to the list's top and bottom, negative past them */
interface RingInTheList {
  ring: number;
  top: number;
  bottom: number;
}

const ringInTheList = (control: Locator): Promise<RingInTheList> =>
  control.evaluate((element) => {
    const list = element.closest('[data-scroll-container]');
    if (list === null) { throw new Error('No list around the control'); }
    const style = getComputedStyle(element);
    const ring = style.outlineStyle === 'none' ? 0 : Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset);
    const box = element.getBoundingClientRect();
    const view = list.getBoundingClientRect();
    return { ring, top: box.top - ring - view.top, bottom: view.bottom - (box.bottom + ring) };
  });

const ringInView = (where: RingInTheList): boolean => where.top >= 0 && where.bottom >= 0;

/** The room between the card holding `control` and the list's top and bottom */
const cardInTheList = (control: Locator): Promise<{ top: number; bottom: number }> =>
  control.evaluate((element) => {
    const card = element.closest('[role="listitem"]');
    const list = element.closest('[data-scroll-container]');
    if (card === null || list === null) { throw new Error('No card or list around the control'); }
    const box = card.getBoundingClientRect();
    const view = list.getBoundingClientRect();
    return { top: box.top - view.top, bottom: view.bottom - box.bottom };
  });

/** In the page: from now on, notes the list's scroll position at each of its scroll events */
const watchTheScroll = (page: Page): Promise<number> =>
  scroller(page).evaluate((element) => {
    const seen: number[] = [];
    (window as Window & { __scrollSeen?: number[] }).__scrollSeen = seen;
    element.addEventListener('scroll', () => { seen.push(element.scrollTop); });
    return element.scrollTop;
  });

const scrollSeen = async (page: Page): Promise<number[]> =>
  (await page.evaluate(() => (window as Window & { __scrollSeen?: number[] }).__scrollSeen)) ?? [];

const scrollTop = (page: Page): Promise<number> => scroller(page).evaluate((element) => element.scrollTop);

/** The positions among `seen` other than `start` */
const movedFrom = (start: number, seen: number[]): number[] => seen.filter((top) => top !== start);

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

const isFocusVisible = (locator: Locator): Promise<boolean> => locator.evaluate((element) => element.matches(':focus-visible'));

const shoot = async (page: Page, name: string): Promise<void> => {
  await animationsDone(page);
  await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, name) });
};

/** A click of the mouse at the middle of `control`, which, unlike `locator.click()`, scrolls nothing first */
const clickWithTheMouse = async (page: Page, control: Locator): Promise<void> => {
  const box = await control.boundingBox();
  if (box === null) { throw new Error('No box to click'); }
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
};

/** The element itself, marked to find it again once its card has moved */
const mark = async (control: Locator): Promise<Locator> => {
  await control.evaluate((element) => { element.setAttribute('data-moved', ''); });
  return control.page().locator('[data-moved]');
};

/**
 * The Pin moved with its card keeps the keyboard, :focus-visible, and the list scrolls until its ring is in
 * view; with `cardClear`, the card lies at least CARD_CLEAR px inside the list, top and bottom
 */
const expectPinInView = async (page: Page, pin: Locator, label: string, where: string, cardClear: boolean): Promise<void> => {
  await expect(pin).toHaveAttribute('aria-label', label);
  await expect(pin).toBeFocused();
  expect(await isFocusVisible(pin)).toBe(true);
  await expect.poll(async () => ringInView(await ringInTheList(pin)), { message: `${label}'s ring inside the list (${where})` }).toBe(true);
  await scrollSettled(page);
  const ring = await ringInTheList(pin);
  test.info().annotations.push({ type: 'ring', description: JSON.stringify({ where, ...ring }) });
  expect(ring.ring, 'the ring drawn: a 2px outline 1px out').toBe(3);
  expect(ringInView(ring), `${label}'s ring inside the list once the scroll has ended (${where}): ${JSON.stringify(ring)}`).toBe(true);
  if (cardClear) {
    const card = await cardInTheList(pin);
    test.info().annotations.push({ type: 'card', description: JSON.stringify({ where, ...card }) });
    expect(card.top, `the card's room to the list's top (${where})`).toBeGreaterThanOrEqual(CARD_CLEAR);
    expect(card.bottom, `the card's room to the list's bottom (${where})`).toBeGreaterThanOrEqual(CARD_CLEAR);
  }
  await expect(pin).toBeFocused();
};

test.describe('A card moved within the list keeps its control with the keyboard in view (My-Prompt-Manager-5pz8)', () => {
  for (const surface of SURFACES) {
    for (const theme of ['light', 'dark'] as const) {
      test(`AC1, Enter on the top card's Unpin under All (${surface.name}, ${theme}): the card goes last, its Pin keeps the keyboard and the list scrolls, smoothly, until the Pin's ring is inside it, the card 12px clear; never on the document`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: sixPrompts(['Alpha']), settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, surface, theme);
        expect(await cardTitles(page)).toEqual([...TITLES]);
        const pin = await mark(page.getByRole('button', { name: 'Unpin Alpha', exact: true }));
        await tabTo(page, pin);
        const before = await watchTheScroll(page);
        expect(before).toBe(0);
        await watchTheKeyboard(page);

        await page.keyboard.press('Enter');

        await expect.poll(() => cardTitles(page)).toEqual(ALPHA_LAST);
        await expectPinInView(page, pin, 'Pin Alpha', `${surface.name}, ${theme}`, true);
        const seen = await scrollSeen(page);
        test.info().annotations.push({ type: 'scroll', description: JSON.stringify({ surface: surface.name, theme, before, seen }) });
        expect(new Set(seen).size, 'a smooth scroll passes through more than one position').toBeGreaterThan(1);
        await expectNeverOnTheDocument(page, `Alpha's Pin, its card moved from first to last (${surface.name}, ${theme})`);
        await shoot(page, `unpin-top-${surface.name}-${theme}.png`);
      });

      test(`AC1, Enter on the bottom card's Pin under All (${surface.name}, ${theme}): the card goes first, its Pin keeps the keyboard and the list scrolls back up, smoothly, until the Pin's ring is inside it, the card 12px clear; never on the document`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: sixPrompts([]), settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, surface, theme);
        expect(await cardTitles(page)).toEqual([...NEWEST_FIRST]);
        const pin = await mark(page.getByRole('button', { name: 'Pin Alpha', exact: true }));
        // Tab brings the bottom card's Pin into view: the list has scrolled down
        await tabTo(page, pin);
        await scrollSettled(page);
        const before = await watchTheScroll(page);
        expect(before).toBeGreaterThan(0);
        await watchTheKeyboard(page);

        await page.keyboard.press('Enter');

        await expect.poll(() => cardTitles(page)).toEqual([...TITLES]);
        await expectPinInView(page, pin, 'Unpin Alpha', `${surface.name}, ${theme}`, true);
        const seen = await scrollSeen(page);
        test.info().annotations.push({ type: 'scroll', description: JSON.stringify({ surface: surface.name, theme, before, seen }) });
        expect(new Set(seen).size, 'a smooth scroll passes through more than one position').toBeGreaterThan(1);
        await expectNeverOnTheDocument(page, `Alpha's Pin, its card moved from last to first (${surface.name}, ${theme})`);
        await shoot(page, `pin-bottom-${surface.name}-${theme}.png`);
      });
    }

    test(`AC2, a card moved whose Pin stays in view (${surface.name}): Bravo and Alpha pinned, one-line cards, Enter on Bravo's Unpin puts it second; the list's scroll never moves`, async ({ page, storage, extensionId }) => {
      // A preview of one line keeps two cards' Pins in the popup's list, 212px high
      await seedLibrary(storage, { categories: CATEGORIES, prompts: sixPrompts(['Bravo', 'Alpha'], 'short.'), settings: { ...DEFAULT_SETTINGS, theme: 'light' } });
      await openSurface(page, extensionId, surface, 'light');
      expect(await cardTitles(page)).toEqual(['Bravo', 'Alpha', 'Charlie', 'Delta', 'Echo', 'Foxtrot']);
      const pin = await mark(page.getByRole('button', { name: 'Unpin Bravo', exact: true }));
      await tabTo(page, pin);
      // The first card's top at the list's top, past its 12px of padding: the popup's list, 212px high,
      // then shows both the first and the second card's Pins
      await scroller(page).evaluate((element) => { element.scrollTop = 12; });
      await scrollSettled(page);
      expect(ringInView(await ringInTheList(pin)), JSON.stringify(await ringInTheList(pin))).toBe(true);
      const before = await watchTheScroll(page);

      await page.keyboard.press('Enter');

      await expect.poll(() => cardTitles(page)).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot']);
      await expect(pin).toHaveAttribute('aria-label', 'Pin Bravo');
      await expect(pin).toBeFocused();
      const ring = await ringInTheList(pin);
      expect(ringInView(ring), JSON.stringify(ring)).toBe(true);
      await scrollSettled(page);
      const seen = await scrollSeen(page);
      test.info().annotations.push({ type: 'scroll', description: JSON.stringify({ surface: surface.name, before, seen, ring }) });
      expect(movedFrom(before, seen)).toEqual([]);
      expect(movedFrom(before, [await scrollTop(page)])).toEqual([]);
    });

    test(`AC2, a card moved down is measured where it lies (${surface.name}): Bravo and Alpha pinned, one-line cards, the list at 2px, Enter on Bravo's Unpin puts it second, its Pin's ring in view; the list's scroll never moves`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: sixPrompts(['Bravo', 'Alpha'], 'short.'), settings: { ...DEFAULT_SETTINGS, theme: 'light' } });
      await openSurface(page, extensionId, surface, 'light');
      const pin = await mark(page.getByRole('button', { name: 'Unpin Bravo', exact: true }));
      await tabTo(page, pin);
      await scroller(page).evaluate((element) => { element.scrollTop = 2; });
      await scrollSettled(page);
      const before = await watchTheScroll(page);
      expect(before).toBe(2);

      await page.keyboard.press('Enter');

      await expect.poll(() => cardTitles(page)).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot']);
      await expect(pin).toHaveAttribute('aria-label', 'Pin Bravo');
      await expect(pin).toBeFocused();
      await scrollSettled(page);
      const ring = await ringInTheList(pin);
      const seen = await scrollSeen(page);
      test.info().annotations.push({ type: 'scroll', description: JSON.stringify({ surface: surface.name, before, seen, ring }) });
      expect(ringInView(ring), JSON.stringify(ring)).toBe(true);
      expect(movedFrom(before, seen), `from ${String(before)}`).toEqual([]);
      expect(movedFrom(before, [await scrollTop(page)])).toEqual([]);
    });

    test(`AC2, under reduced motion (${surface.name}): Enter on the top card's Unpin, the list jumps to the moved Pin in one step`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: sixPrompts(['Alpha']), settings: { ...DEFAULT_SETTINGS, theme: 'light' } });
      await openSurface(page, extensionId, surface, 'light', 'reduce');
      const pin = await mark(page.getByRole('button', { name: 'Unpin Alpha', exact: true }));
      await tabTo(page, pin);
      const before = await watchTheScroll(page);

      await page.keyboard.press('Enter');

      await expect.poll(() => cardTitles(page)).toEqual(ALPHA_LAST);
      await expectPinInView(page, pin, 'Pin Alpha', `${surface.name}, reduced motion`, true);
      const seen = await scrollSeen(page);
      const after = await scrollTop(page);
      test.info().annotations.push({ type: 'scroll', description: JSON.stringify({ surface: surface.name, before, seen, after }) });
      expect(after).toBeGreaterThan(before);
      expect([...new Set(seen)], 'one jump: no position between the start and the end').toEqual([after]);
    });

    test(`A click on a Pin the keyboard did not reach with Tab (${surface.name}) leaves it without :focus-visible, its ring drawn all the same: the top card's Unpin clicked, then the bottom card's Pin, the Pin that first click gave the keyboard to, clicked again; the list stays where it was each time`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: sixPrompts(['Alpha']), settings: { ...DEFAULT_SETTINGS, theme: 'light' } });
      await openSurface(page, extensionId, surface, 'light');

      // The top card's Unpin, clicked: Alpha goes last, out of view, and the list stays at the top
      const unpin = await mark(page.getByRole('button', { name: 'Unpin Alpha', exact: true }));
      const atTop = await watchTheScroll(page);
      expect(atTop).toBe(0);
      await clickWithTheMouse(page, unpin);
      await expect.poll(() => cardTitles(page)).toEqual(ALPHA_LAST);
      await expect(unpin).toHaveAttribute('aria-label', 'Pin Alpha');
      // The click gave the Pin the keyboard without :focus-visible; focus-interactive draws its ring on :focus
      await expect(unpin).toBeFocused();
      expect(await isFocusVisible(unpin)).toBe(false);
      await scrollSettled(page);
      const unpinned = await ringInTheList(unpin);
      expect(unpinned.ring, 'the ring drawn after the click').toBe(3);
      const seenUnpinning = await scrollSeen(page);
      test.info().annotations.push({ type: 'scroll, unpin clicked', description: JSON.stringify({ surface: surface.name, atTop, seen: seenUnpinning, ring: unpinned }) });
      expect(movedFrom(atTop, seenUnpinning), `from ${String(atTop)}`).toEqual([]);
      expect(movedFrom(atTop, [await scrollTop(page)])).toEqual([]);
      expect(ringInView(unpinned), 'the clicked Pin, moved last, is out of view: a scroll would have followed it').toBe(false);
      await unpin.evaluate((element) => { element.removeAttribute('data-moved'); });

      // The list scrolled to the end, then the bottom card's Pin clicked, Alpha's again, the Pin the first click
      // gave the keyboard to, not :focus-visible: Alpha goes back first, out of view, and the list stays at the end
      await scroller(page).evaluate((element) => { element.scrollTop = element.scrollHeight; });
      await scrollSettled(page);
      const pin = await mark(page.getByRole('button', { name: 'Pin Alpha', exact: true }));
      await expect.poll(async () => ringInView(await ringInTheList(pin))).toBe(true);
      const atEnd = await watchTheScroll(page);
      expect(atEnd).toBeGreaterThan(0);
      await clickWithTheMouse(page, pin);
      await expect.poll(() => cardTitles(page)).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot']);
      await expect(pin).toHaveAttribute('aria-label', 'Unpin Alpha');
      await expect(pin).toBeFocused();
      expect(await isFocusVisible(pin)).toBe(false);
      await scrollSettled(page);
      const pinned = await ringInTheList(pin);
      const seenPinning = await scrollSeen(page);
      test.info().annotations.push({ type: 'scroll, pin clicked', description: JSON.stringify({ surface: surface.name, atEnd, seen: seenPinning, ring: pinned }) });
      expect(movedFrom(atEnd, seenPinning), `from ${String(atEnd)}`).toEqual([]);
      expect(movedFrom(atEnd, [await scrollTop(page)])).toEqual([]);
      expect(ringInView(pinned), 'the clicked Pin, moved first, is out of view: a scroll would have followed it').toBe(false);
    });

    test(`A click on the Pin that already has the keyboard, reached with Tab (${surface.name}), leaves it :focus-visible: the top card unpinned, the list follows it to the end`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: sixPrompts(['Alpha']), settings: { ...DEFAULT_SETTINGS, theme: 'light' } });
      await openSurface(page, extensionId, surface, 'light');
      const pin = await mark(page.getByRole('button', { name: 'Unpin Alpha', exact: true }));
      await tabTo(page, pin);
      const before = await watchTheScroll(page);
      expect(before).toBe(0);

      await clickWithTheMouse(page, pin);

      await expect.poll(() => cardTitles(page)).toEqual(ALPHA_LAST);
      await expectPinInView(page, pin, 'Pin Alpha', `${surface.name}, Tab then a click`, true);
      const seen = await scrollSeen(page);
      test.info().annotations.push({ type: 'scroll', description: JSON.stringify({ surface: surface.name, before, seen }) });
      expect(await scrollTop(page)).toBeGreaterThan(before);
    });
    test(`Under a search, no scroll anchoring (${surface.name}): Bravo and Alpha pinned, one-line cards, the list at the first card's top, Enter on Bravo's Unpin puts it second, its Pin's ring in view, and the list's scroll never moves`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: sixPrompts(['Bravo', 'Alpha'], 'short.'), settings: { ...DEFAULT_SETTINGS, theme: 'light' } });
      await openSurface(page, extensionId, surface, 'light');
      await searchFor(page, 'short');
      expect(await cardTitles(page)).toEqual(['Bravo', 'Alpha', 'Charlie', 'Delta', 'Echo', 'Foxtrot']);
      const pin = await mark(page.getByRole('button', { name: 'Unpin Bravo', exact: true }));
      await tabTo(page, pin);
      // The first card's top at the list's top, past the count of results and the list's padding
      await scroller(page).evaluate((element) => {
        const card = element.querySelector('[role="listitem"]');
        if (card === null) { throw new Error('No card in the list'); }
        element.scrollTop += card.getBoundingClientRect().top - element.getBoundingClientRect().top;
      });
      await scrollSettled(page);
      expect(ringInView(await ringInTheList(pin)), JSON.stringify(await ringInTheList(pin))).toBe(true);
      const before = await watchTheScroll(page);
      expect(before).toBeGreaterThan(0);

      await page.keyboard.press('Enter');

      await expect.poll(() => cardTitles(page)).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot']);
      await expect(pin).toHaveAttribute('aria-label', 'Pin Bravo');
      await expect(pin).toBeFocused();
      await scrollSettled(page);
      const ring = await ringInTheList(pin);
      const seen = await scrollSeen(page);
      test.info().annotations.push({ type: 'scroll, search', description: JSON.stringify({ surface: surface.name, before, seen, ring }) });
      expect(movedFrom(before, seen), `from ${String(before)}`).toEqual([]);
      expect(movedFrom(before, [await scrollTop(page)])).toEqual([]);
      expect(ringInView(ring), JSON.stringify(ring)).toBe(true);
    });

    test(`Under a search, no scroll anchoring (${surface.name}): the list at its end, a click on the bottom card's Pin sends Alpha first, and the list stays where it was`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: sixPrompts([]), settings: { ...DEFAULT_SETTINGS, theme: 'light' } });
      await openSurface(page, extensionId, surface, 'light');
      await searchFor(page, 'Prompt long');
      expect(await cardTitles(page)).toEqual([...NEWEST_FIRST]);
      await scroller(page).evaluate((element) => { element.scrollTop = element.scrollHeight; });
      await scrollSettled(page);
      const pin = await mark(page.getByRole('button', { name: 'Pin Alpha', exact: true }));
      await expect.poll(async () => ringInView(await ringInTheList(pin))).toBe(true);
      const atEnd = await watchTheScroll(page);
      expect(atEnd).toBeGreaterThan(0);

      await clickWithTheMouse(page, pin);

      await expect.poll(() => cardTitles(page)).toEqual([...TITLES]);
      await expect(pin).toHaveAttribute('aria-label', 'Unpin Alpha');
      await expect(pin).toBeFocused();
      expect(await isFocusVisible(pin)).toBe(false);
      await scrollSettled(page);
      const seen = await scrollSeen(page);
      test.info().annotations.push({ type: 'scroll, search', description: JSON.stringify({ surface: surface.name, atEnd, seen }) });
      expect(movedFrom(atEnd, seen), `from ${String(atEnd)}`).toEqual([]);
      expect(movedFrom(atEnd, [await scrollTop(page)])).toEqual([]);
    });

    for (const theme of ['light', 'dark'] as const) {
      test(`Under a search, no scroll anchoring (${surface.name}, ${theme}): Enter on the bottom card's Pin sends Alpha first, and the list scrolls back up to it smoothly, the card 12px clear`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, prompts: sixPrompts([]), settings: { ...DEFAULT_SETTINGS, theme } });
        await openSurface(page, extensionId, surface, theme);
        await searchFor(page, 'Prompt long');
        expect(await cardTitles(page)).toEqual([...NEWEST_FIRST]);
        const pin = await mark(page.getByRole('button', { name: 'Pin Alpha', exact: true }));
        await tabTo(page, pin);
        await scrollSettled(page);
        const before = await watchTheScroll(page);
        expect(before).toBeGreaterThan(0);

        await page.keyboard.press('Enter');

        await expect.poll(() => cardTitles(page)).toEqual([...TITLES]);
        await expectPinInView(page, pin, 'Unpin Alpha', `${surface.name}, ${theme}, under a search`, true);
        const seen = await scrollSeen(page);
        test.info().annotations.push({ type: 'scroll, search', description: JSON.stringify({ surface: surface.name, theme, before, seen }) });
        expect(new Set(seen).size, 'a smooth scroll passes through more than one position').toBeGreaterThan(1);
        await shoot(page, `search-pin-bottom-${surface.name}-${theme}.png`);
      });
    }
  }

  for (const surface of SHORT_SIDE_PANELS) {
    test(`A card taller than the list (${surface.name}): Enter on the top card's Unpin, the list moves the Pin alone down to it, its ring whole inside the list`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: sixPrompts(['Alpha']), settings: { ...DEFAULT_SETTINGS, theme: 'light' } });
      await openSurface(page, extensionId, surface, 'light');
      const pin = await mark(page.getByRole('button', { name: 'Unpin Alpha', exact: true }));
      await tabTo(page, pin);
      const card = await cardInTheList(pin);
      const listHeight = await scroller(page).evaluate((element) => element.clientHeight);
      test.info().annotations.push({ type: 'list', description: JSON.stringify({ surface: surface.name, listHeight, card }) });
      expect(listHeight, 'the card is taller than the list').toBeLessThan(await pin.evaluate((element) => element.closest('[role="listitem"]')?.getBoundingClientRect().height ?? 0));

      await page.keyboard.press('Enter');

      await expect.poll(() => cardTitles(page)).toEqual(ALPHA_LAST);
      await expectPinInView(page, pin, 'Pin Alpha', surface.name, false);
      await shoot(page, `tall-card-unpin-top-${surface.name}.png`);
    });

    test(`A card taller than the list (${surface.name}): Enter on the bottom card's Pin, the list moves the Pin alone up to it, its ring whole inside the list`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { categories: CATEGORIES, prompts: sixPrompts([]), settings: { ...DEFAULT_SETTINGS, theme: 'light' } });
      await openSurface(page, extensionId, surface, 'light');
      const pin = await mark(page.getByRole('button', { name: 'Pin Alpha', exact: true }));
      await tabTo(page, pin);
      await scrollSettled(page);

      await page.keyboard.press('Enter');

      await expect.poll(() => cardTitles(page)).toEqual([...TITLES]);
      await expectPinInView(page, pin, 'Unpin Alpha', surface.name, false);
      await shoot(page, `tall-card-pin-bottom-${surface.name}.png`);
    });
  }
});
