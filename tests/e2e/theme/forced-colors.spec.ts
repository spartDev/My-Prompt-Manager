/**
 * E2E: a focused field's ring and a filled button's edge in forced colors (My-Prompt-Manager-uqdb), on
 * the built extension, in Chrome's light and dark palettes (with the app's theme of the same name), in
 * the popup (400 x 500) and a side panel 320 x 600.
 *
 * Forced colors compute a box-shadow to none, and force every color of an HTML element to the user's
 * palette but a system color the page sets (Forced Colors in docs/DESIGN_GUIDELINES.md):
 *
 * - A focused field draws a ring in Highlight, whole on its four sides and 3:1 or more against the
 *   surface beside it, read back from the pixels: the editor's title, the Category sheet's name and
 *   Settings' "Sort prompts by" on the field itself (an input with no border, an input and a select),
 *   and the three boxes that draw the focus of the field they hold, the Library search's pill, the row
 *   of a new Category's name in the editor and the editor's content. Chrome draws Highlight with an
 *   alpha of 0.8 there, so the ring is compared with Highlight over Canvas, not with its computed color.
 * - Every filled button on the screens read, a button drawn by its fill alone (outside forced colors,
 *   a fill apart from the surface behind it, and no border), shows a 1px edge in its label's color:
 *   ButtonText, GrayText on the unavailable Create and on Saved, which is aria-disabled. Its fill is forced
 *   to ButtonFace, Canvas in both palettes, and without the edge the button reads as a bare word. A
 *   button of each fill the edge's rule names, on its own screen: the Library (New, bg-accent; each
 *   card's Copy, bg-accent-subtle, and Share, bg-subtle), a search that finds nothing (Clear search,
 *   Create it), the Category sheet (Create, bg-accent-unavailable then bg-accent), Error Loading Data
 *   (Try again), the confirmation of a Prompt's deletion (Delete, bg-danger), the editor's Save once
 *   saved (bg-success-subtle), the Notification of a Category deleted (Undo, bg-inverse-action),
 *   Analytics' Tidy up (Review, bg-card) and the Welcome's first step (its primary,
 *   bg-welcome-primary). Saved and the Notification are read with the page's timers stopped
 *   (page.clock), which would end them first. A switch or a tab, whose fill says its state, is not one,
 *   nor a Category's color swatch (My-Prompt-Manager-6iww).
 * - With the keyboard, a filled button draws its focus ring in place of its edge, read from the pixels:
 *   Create it the ring of focus-primary, 2px wide and 2px off it, in Highlight; Undo a 2px outline in
 *   Highlight on the button, where its ring-2 is outside forced colors; the import's Preview
 *   Configuration, which has no focus class, Chrome's own ring (outline-style auto), 2px across its
 *   edge in Highlight. At rest, Preview Configuration shows its edge.
 * - With the keyboard but without :focus-visible, a Notification's action shows its edge, as at rest:
 *   the Welcome's Try again, clicked with the store full and refused again, the next Notification's Try
 *   again, which the app gives the keyboard after that click; and Undo, pressed with the mouse and let
 *   go off it, which is no click. Its ring is drawn on :focus-visible only, and an outline cleared on any
 *   focus (focus:outline-none) would take its edge away there.
 *
 * Each screen of the first two groups and the fourth is shot outside forced colors and in them; the
 * third, in them only.
 * Screenshots in FORCED_COLORS_SCREENSHOTS (test-results/forced-colors when unset):
 * <screen>-<surface>-<theme>.png outside forced colors, <screen>-forced-colors-<surface>-<theme>.png
 * in them.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import type { Category, Prompt } from '../../../src/types';
import { DEFAULT_SETTINGS } from '../../../src/types';
import { WELCOME_KEY } from '../../../src/welcome/storage';
import { expect, test } from '../fixtures/extension';
import { CategoryManagerPage } from '../pages/CategoryManagerPage';
import { LibraryPage } from '../pages/LibraryPage';
import { PromptFormPage } from '../pages/PromptFormPage';
import { SettingsPage } from '../pages/SettingsPage';
import type { FocusRing, RingReading } from '../utils/focusRing';
import { animationsDone, focusRingOf, RING_TOLERANCE, ringContrast, ringSides } from '../utils/focusRing';
import type { SystemColors } from '../utils/forcedColors';
import { drawnOver, edgeAsDrawn, systemColors } from '../utils/forcedColors';
import { createPromptSeed, seedLibrary } from '../utils/storage';
import { backgroundWorker, fillStorage } from '../utils/storageFiller';

const SCREENSHOTS_DIR = process.env.FORCED_COLORS_SCREENSHOTS ?? 'test-results/forced-colors';

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

type Theme = 'light' | 'dark';
type Surface = (typeof SURFACES)[number];

/** What a focus ring needs against the surface beside it (DESIGN_GUIDELINES, Color Contrast) */
const FOCUS_CONTRAST = 3;

/** The ring a focused field draws in forced colors: a 2px outline on its box, where focus-input's ring-2 is */
const FIELD_RING = { width: 2, offset: 0 };

/**
 * The least ink a filled button's edge has at any point read (edgeAsDrawn): about 1 drawn whole,
 * 0 with none
 */
const EDGE_INK = 0.75;

/** A fixed day, so that the screens shot on two builds are the same */
const DAY = Date.UTC(2026, 0, 15, 9);

const CATEGORIES: Category[] = [{ id: 'writing', name: 'Writing', color: '#2563EB' }];
const PROMPTS: Prompt[] = [
  createPromptSeed({ id: 'draft-email', title: 'Draft email', content: 'Write a short email to {{name}}', category: 'Writing', createdAt: DAY }),
  createPromptSeed({ id: 'summarize', title: 'Summarize', content: 'Summarize this text', createdAt: DAY })
];

const open = async (page: Page, extensionId: string, surface: Surface): Promise<void> => {
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
};

/**
 * Forced colors on or off, in the palette of `theme`, once the page's colors have settled: a color
 * transition runs there too. Emulated once the extension's page is open: emulated before the
 * navigation, the media query matches there but Chrome forces none of its colors (TESTING.md)
 */
const forcedColors = async (page: Page, theme: Theme, active: boolean): Promise<void> => {
  await page.emulateMedia({ forcedColors: active ? 'active' : 'none', colorScheme: theme });
  await page.mouse.move(1, 1);
  await animationsDone(page);
};

const shoot = async (page: Page, screen: string, surface: Surface, theme: Theme, forced: boolean): Promise<void> => {
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `${screen}${forced ? '-forced-colors' : ''}-${surface.name}-${theme}.png`) });
};

/**
 * The focused field's ring in forced colors, drawn by `box` (the field, or the box that draws its
 * focus): its computed outline, whole on its four sides in Highlight over Canvas, and its contrast
 * against the surface beside it, as drawn
 */
const expectFieldRing = async (page: Page, box: Locator, palette: SystemColors, label: string): Promise<void> => {
  // On screen whole, as each field read is where its screen opens: no scroll, which would move the page between two shots
  await expect(box).toBeInViewport({ ratio: 1 });
  await page.mouse.move(1, 1);
  await animationsDone(page);
  const computed = await box.evaluate((element) => {
    const style = getComputedStyle(element);
    return { style: style.outlineStyle, width: style.outlineWidth, offset: style.outlineOffset, color: style.outlineColor, shadow: style.boxShadow };
  });
  const ring = { ...(await focusRingOf(box, FIELD_RING)), color: palette.highlightOnCanvas };
  const sides = await ringSides(page, ring);
  const contrast = await ringContrast(page, ring);
  test.info().annotations.push({ type: 'field-ring', description: JSON.stringify({ label, computed, sides, contrast }) });
  expect.soft(computed.style, `${label}: its ring`).toBe('solid');
  expect.soft(computed.color, `${label}: its ring's color, Highlight ${palette.highlight}`).toBe(palette.highlight);
  for (const side of sides) {
    expect.soft(side.worst, `${label}: its ring's ${side.side} side, drawn in Highlight over Canvas ${palette.highlightOnCanvas}`).toBeLessThanOrEqual(RING_TOLERANCE);
  }
  expect.soft(contrast.lowest, `${label}: its ring ${contrast.ring} against ${contrast.surface}`).toBeGreaterThanOrEqual(FOCUS_CONTRAST);
};

/**
 * Marks every filled button of the screen, read outside forced colors: on screen whole, and on top 2px
 * inside the middle of each side (a button the Section's scroll box cuts at the tab bar is not), a fill
 * of its own (opaque, apart from the nearest surface behind it) and no border. Left out: a
 * switch and a tab, whose fill says their state, and a Category's color swatch, whose fill is the user's
 * color, an inline style (My-Prompt-Manager-6iww). Returns their names, in the order marked
 */
const markFilledButtons = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const opaque = (color: string): boolean => !/rgba\([^)]*,\s*0\)$/.test(color) && color !== 'transparent';
    const names: string[] = [];
    for (const element of document.querySelectorAll('[data-filled-button]')) {
      element.removeAttribute('data-filled-button');
    }
    for (const button of document.querySelectorAll('button')) {
      const style = getComputedStyle(button);
      const box = button.getBoundingClientRect();
      const onScreen = box.width > 0 && box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth && style.visibility === 'visible';
      const [middleX, middleY] = [box.left + box.width / 2, box.top + box.height / 2];
      const insideEachSide = [[middleX, box.top + 2], [box.right - 2, middleY], [middleX, box.bottom - 2], [box.left + 2, middleY]];
      const onTop = onScreen && insideEachSide.every(([x, y]) => button.contains(document.elementFromPoint(x, y)));
      const bordered = ['top', 'right', 'bottom', 'left'].some((side) => parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0);
      const role = button.getAttribute('role');
      if (!onTop || bordered || role === 'switch' || role === 'tab' || button.style.backgroundColor !== '' || !opaque(style.backgroundColor)) {
        continue;
      }
      let surface = 'rgba(0, 0, 0, 0)';
      for (let node = button.parentElement; node !== null; node = node.parentElement) {
        const behind = getComputedStyle(node).backgroundColor;
        if (opaque(behind)) {
          surface = behind;
          break;
        }
      }
      if (surface === style.backgroundColor) {
        continue;
      }
      button.setAttribute('data-filled-button', String(names.length));
      names.push(button.getAttribute('aria-label') ?? button.textContent.trim());
    }
    return names;
  });

/**
 * A keyboard ring in Highlight on `control`, read from the pixels: its computed outline as `expected`
 * says, and its four sides whole in Highlight over Canvas
 */
const expectHighlightRing = async (page: Page, control: Locator, expected: { width: number; reach: number }, palette: SystemColors, label: string, reading: RingReading = {}): Promise<void> => {
  await page.mouse.move(1, 1);
  await animationsDone(page);
  const ring = await focusRingOf(control);
  const sides = await ringSides(page, { ...ring, color: palette.highlightOnCanvas }, reading);
  test.info().annotations.push({ type: 'keyboard-ring', description: JSON.stringify({ label, ring, reading, sides }) });
  expect.soft({ style: ring.style, width: ring.width, reach: ring.reach, color: ring.color }, `${label}: its ring`).toEqual({ style: 'solid', ...expected, color: palette.highlight });
  for (const side of sides) {
    expect.soft(side.worst, `${label}: its ring's ${side.side} side, in Highlight over Canvas ${palette.highlightOnCanvas}`).toBeLessThanOrEqual(RING_TOLERANCE);
  }
};

/**
 * Chrome's own ring (`outline-style: auto`) on `button`, which has no focus class, read from the pixels.
 * In forced colors Chrome draws it 2px wide across the button's border edge, in Highlight: its inner pixel
 * over Canvas, the button's fill, and its outer one over a white line Chrome draws around it, which shows
 * past it on a dark Canvas. Read as two 1px rings, each whole on its four sides
 */
const expectOwnRing = async (page: Page, button: Locator, palette: SystemColors, label: string): Promise<void> => {
  await page.mouse.move(1, 1);
  await animationsDone(page);
  const own = await button.evaluate((element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return {
      style: style.outlineStyle,
      offset: style.outlineOffset,
      box: { left: box.left, top: box.top, right: box.right, bottom: box.bottom, radius: Math.min(parseFloat(style.borderTopLeftRadius) || 0, box.width / 2, box.height / 2) }
    };
  });
  const ringAt = (reach: number, color: string): FocusRing => ({
    color,
    style: own.style,
    width: 1,
    reach,
    radius: own.box.radius + reach,
    left: own.box.left - reach,
    top: own.box.top - reach,
    right: own.box.right + reach,
    bottom: own.box.bottom + reach
  });
  const outerColor = drawnOver(palette.highlight, 'rgb(255, 255, 255)');
  const inner = await ringSides(page, ringAt(0, palette.highlightOnCanvas));
  const outer = await ringSides(page, ringAt(1, outerColor));
  test.info().annotations.push({ type: 'keyboard-ring', description: JSON.stringify({ label, own, inner, outer }) });
  expect.soft({ style: own.style, offset: own.offset }, `${label}: Chrome's own ring`).toEqual({ style: 'auto', offset: '0px' });
  for (const side of inner) {
    expect.soft(side.worst, `${label}: its ring's ${side.side} side, its inner pixel, in Highlight over Canvas ${palette.highlightOnCanvas}`).toBeLessThanOrEqual(RING_TOLERANCE);
  }
  for (const side of outer) {
    expect.soft(side.worst, `${label}: its ring's ${side.side} side, its outer pixel, in Highlight over white ${outerColor}`).toBeLessThanOrEqual(RING_TOLERANCE);
  }
};

/**
 * The ring a focused filled button draws in place of its edge, the keyboard put on it by the app (the
 * empty Categories' Create a category, once the last Category is deleted): Chrome's own on a button with
 * no focus class; otherwise its focus class's, solid, whole on its four sides in its computed color
 * over Canvas (ButtonText after a click, Highlight with the keyboard)
 */
const expectFocusedButtonRing = async (page: Page, button: Locator, palette: SystemColors, label: string): Promise<void> => {
  const ring = await focusRingOf(button);
  if (ring.style === 'auto') {
    await expectOwnRing(page, button, palette, label);
    return;
  }
  const color = drawnOver(ring.color, palette.canvas);
  const sides = await ringSides(page, { ...ring, color });
  test.info().annotations.push({ type: 'focused-button-ring', description: JSON.stringify({ label, ring, sides }) });
  expect.soft(ring.style, `${label}: its ring, in place of its edge`).toBe('solid');
  for (const side of sides) {
    expect.soft(side.worst, `${label}: its ring's ${side.side} side, in ${color}`).toBeLessThanOrEqual(RING_TOLERANCE);
  }
};

/**
 * Each filled button marked shows an edge in forced colors, in its label's color: its computed color, and
 * at every point read the ink of a 1px edge drawn whole (edgeAsDrawn). One with the keyboard on it
 * draws its focus ring in its place (expectFocusedButtonRing)
 */
const expectFilledButtonEdges = async (page: Page, names: string[], palette: SystemColors, label: string): Promise<void> => {
  for (const [index, name] of names.entries()) {
    const button = page.locator(`[data-filled-button="${String(index)}"]`);
    const computed = await button.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        focused: element === document.activeElement,
        color: style.color,
        border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
        outline: `${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor} ${style.outlineOffset}`
      };
    });
    if (computed.focused) {
      test.info().annotations.push({ type: 'button-edge', description: JSON.stringify({ label, name, computed }) });
      await expectFocusedButtonRing(page, button, palette, `${label}, ${name}, the keyboard on it`);
      continue;
    }
    const sides = await edgeAsDrawn(page, button, { color: computed.color, surface: palette.canvas });
    test.info().annotations.push({ type: 'button-edge', description: JSON.stringify({ label, name, computed, sides }) });
    for (const side of sides) {
      expect.soft(side.least, `${label}, ${name}: its edge's ${side.side} side, in its label's color ${computed.color} on Canvas ${palette.canvas}`).toBeGreaterThanOrEqual(EDGE_INK);
    }
  }
};

test.describe('Forced colors: a focused field draws a ring in Highlight (My-Prompt-Manager-uqdb)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`the Library search, the editor's title, new Category name and content, the Category sheet's name and Settings' sort (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface);
        await forcedColors(page, theme, true);
        const palette = await systemColors(page);
        test.info().annotations.push({ type: 'palette', description: JSON.stringify(palette) });

        // The Library search, from the keyboard: its pill draws the focus
        const library = new LibraryPage(page);
        const search = page.getByRole('searchbox', { name: 'Search prompts' });
        await search.focus();
        await expect(search).toBeFocused();
        await forcedColors(page, theme, false);
        await shoot(page, 'search-focused', surface, theme, false);
        await forcedColors(page, theme, true);
        await expectFieldRing(page, page.getByTestId('search-bar'), palette, `The Library search (${surface.name}, ${theme} palette)`);
        await shoot(page, 'search-focused', surface, theme, true);

        // The editor's title, which has the keyboard as the editor opens on a new Prompt
        await library.clickAddNewPrompt();
        const editor = new PromptFormPage(page);
        const title = editor.getTitleInput();
        await expect(title).toBeFocused();
        await forcedColors(page, theme, false);
        await shoot(page, 'title-focused', surface, theme, false);
        await forcedColors(page, theme, true);
        await expectFieldRing(page, title, palette, `The editor's title (${surface.name}, ${theme} palette)`);
        await shoot(page, 'title-focused', surface, theme, true);

        // The name of a new Category in the editor, which has the keyboard as its row opens: the row draws the focus
        await page.getByRole('button', { name: 'New category', exact: true }).click();
        const newCategory = page.getByLabel('New category name', { exact: true });
        await expect(newCategory).toBeFocused();
        await forcedColors(page, theme, false);
        await shoot(page, 'new-category-focused', surface, theme, false);
        await forcedColors(page, theme, true);
        await expectFieldRing(page, newCategory.locator('..'), palette, `The editor's new Category name (${surface.name}, ${theme} palette)`);
        await shoot(page, 'new-category-focused', surface, theme, true);
        await page.keyboard.press('Escape');
        await expect(newCategory).toHaveCount(0);

        // The editor's content: the box around it draws the focus
        const content = editor.getContentInput();
        await content.focus();
        await expect(content).toBeFocused();
        await forcedColors(page, theme, false);
        await shoot(page, 'content-focused', surface, theme, false);
        await forcedColors(page, theme, true);
        await expectFieldRing(page, content.locator('..'), palette, `The editor's content (${surface.name}, ${theme} palette)`);
        await shoot(page, 'content-focused', surface, theme, true);
        await editor.cancel();

        // The Category sheet's name (focus-input), which has the keyboard as the sheet opens
        const categories = new CategoryManagerPage(page);
        await categories.openFromLibrary();
        await categories.openCreateSheet();
        await forcedColors(page, theme, false);
        await shoot(page, 'category-name-focused', surface, theme, false);
        await forcedColors(page, theme, true);
        await expectFieldRing(page, categories.getSheetNameInput(), palette, `The Category sheet's name (${surface.name}, ${theme} palette)`);
        await shoot(page, 'category-name-focused', surface, theme, true);
        await page.keyboard.press('Escape');
        await categories.expectSheetClosed();

        // Settings' "Sort prompts by" (focus-input on a select)
        await new SettingsPage(page).openFromLibrary();
        const sort = page.getByLabel('Sort prompts by');
        await sort.focus();
        await expect(sort).toBeFocused();
        await forcedColors(page, theme, false);
        await shoot(page, 'sort-focused', surface, theme, false);
        await forcedColors(page, theme, true);
        await expectFieldRing(page, sort, palette, `Settings' sort (${surface.name}, ${theme} palette)`);
        await shoot(page, 'sort-focused', surface, theme, true);
      });
    }
  }
});

/**
 * One screen's filled buttons: marks them outside forced colors, finds each of `expected` among them (a
 * name, or a pattern of one), shoots the screen, then reads their edges in forced colors and shoots it again
 */
const expectEdgesOn = async (page: Page, screen: string, surface: Surface, theme: Theme, expected: (string | RegExp)[]): Promise<void> => {
  const label = `${screen} (${surface.name}, ${theme} palette)`;
  await forcedColors(page, theme, false);
  const buttons = await markFilledButtons(page);
  for (const name of expected) {
    expect(buttons, `${label}: the filled buttons found`).toContainEqual(typeof name === 'string' ? name : expect.stringMatching(name));
  }
  await shoot(page, screen, surface, theme, false);
  await forcedColors(page, theme, true);
  await expectFilledButtonEdges(page, buttons, await systemColors(page), label);
  await shoot(page, screen, surface, theme, true);
};

/**
 * Stops the page's timers, on the clock installed before it opened, so that a state a timer ends stays
 * while it is read: Saved, 620 ms before the editor closes, and a Notification, 6 s for the Undo of a
 * deleted Category. pauseAt jumps to a time to come, and fires what falls due before it: 50 ms past
 * the page's now, which runs on meanwhile, so the jump takes little of a Notification's time. On a
 * machine so slow that this time is past when pauseAt runs, it throws: again from the page's new now,
 * with a longer lead
 */
const stopTimers = async (page: Page): Promise<void> => {
  let past: unknown;
  for (const lead of [50, 200, 800]) {
    const now = await page.evaluate(() => Date.now());
    try {
      await page.clock.pauseAt(now + lead);
      return;
    } catch (error) {
      if (!String(error).includes('Cannot fast-forward to the past')) {
        throw error;
      }
      past = error;
    }
  }
  throw past;
};

test.describe('Forced colors: a filled button shows an edge (My-Prompt-Manager-uqdb)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`New, Copy, Share, Clear search, Create it, the Category sheet's Create and Try again (${surface.name}, ${theme} palette)`, async ({ page, context, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface);
        const library = new LibraryPage(page);
        await library.expectPromptVisible('Draft email');

        // The Library, the keyboard on no button: New (bg-accent), Copy (bg-accent-subtle), Share (bg-subtle)
        await expectEdgesOn(page, 'library', surface, theme, ['Add new prompt', /^Copy content of Draft email/, 'Share Draft email']);

        // A search that finds nothing, the keyboard in the search: Clear search and Create it (bg-accent-subtle)
        await library.searchPrompts('nothing like this');
        await expect(page.getByRole('button', { name: 'Create it' })).toBeVisible();
        await expectEdgesOn(page, 'search-empty', surface, theme, ['Clear search', 'Create it']);
        await page.getByRole('button', { name: 'Clear search' }).click();

        // The Category sheet, the keyboard in the name: Create unavailable (bg-accent-unavailable, GrayText),
        // then available (bg-accent, ButtonText)
        const categories = new CategoryManagerPage(page);
        await categories.openFromLibrary();
        await categories.openCreateSheet();
        await expect(categories.getSubmitButton()).toHaveAttribute('aria-disabled', 'true');
        await expectEdgesOn(page, 'create-unavailable', surface, theme, ['Create']);
        await categories.fillSheetName('Research');
        await expect(categories.getSubmitButton()).not.toHaveAttribute('aria-disabled');
        await expectEdgesOn(page, 'create-available', surface, theme, ['Create']);

        // Error Loading Data, its read of the Prompts refused: Try again (bg-accent), the keyboard on no element
        const errorPage = await context.newPage();
        await errorPage.addInitScript(() => {
          const local = chrome.storage.local;
          const get = local.get.bind(local) as (keys?: unknown) => Promise<Record<string, unknown>>;
          (local as unknown as { get: (keys?: unknown) => Promise<Record<string, unknown>> }).get = (keys) => {
            const names = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys.map(String) : keys ? Object.keys(keys) : [];
            return names.includes('prompts') ? Promise.reject(new Error('forced: the Prompts could not be read')) : get(keys);
          };
        });
        await open(errorPage, extensionId, surface);
        await expect(errorPage.getByRole('heading', { name: 'Error Loading Data' })).toBeVisible();
        await expectEdgesOn(errorPage, 'try-again', surface, theme, ['Try again']);
      });

      test(`a Prompt's Delete, Saved, a Notification's Undo and Tidy up's Review (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await page.clock.install();
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface);
        const library = new LibraryPage(page);
        await library.expectPromptVisible('Draft email');

        // Deleting a Prompt from the editor asks first: Delete (bg-danger), the keyboard on Cancel
        await library.deletePrompt('Draft email');
        const confirmation = page.getByRole('dialog', { name: 'Delete Prompt' });
        await expect(confirmation).toBeVisible();
        await expectEdgesOn(page, 'delete-prompt', surface, theme, ['Delete']);
        await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(confirmation).toHaveCount(0);

        // Save once saved (bg-success-subtle, aria-disabled: GrayText), the editor's timers stopped so it
        // stays. Saved from the title with Cmd+S, which leaves the keyboard there: a click would leave it
        // on Saved, which keeps it (My-Prompt-Manager-9lfg) and draws its focus ring in place of its edge
        const editor = new PromptFormPage(page);
        await editor.getTitleInput().fill('Draft an email');
        await stopTimers(page);
        await page.keyboard.press('ControlOrMeta+s');
        await expect(editor.getTitleInput()).toBeFocused();
        await expect(page.getByRole('button', { name: 'Saved', exact: true })).toBeVisible();
        await expectEdgesOn(page, 'saved', surface, theme, ['Saved']);
        await page.clock.resume();
        await editor.expectClosed();

        // A Category deleted: its Notification's Undo (bg-inverse-action), the Notification's time stopped
        const categories = new CategoryManagerPage(page);
        await categories.openFromLibrary();
        await categories.openEditSheet('Writing');
        await categories.getSheetDeleteButton().click();
        await categories.expectSheetClosed();
        await expect(categories.getNotification().getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
        await stopTimers(page);
        await expectEdgesOn(page, 'undo', surface, theme, ['Undo']);
        await page.clock.resume();
        // Gone before the next screen is read, so that it does not go while it is
        await expect(categories.getNotification()).toHaveCount(0);

        // Analytics' Tidy up, the two Prompts never used: Review (bg-card on the callout)
        await library.navigateToAnalytics();
        const review = page.getByTestId('tidy-up').getByRole('button', { name: /^Review the / });
        await review.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
        await expectEdgesOn(page, 'tidy-up', surface, theme, ['Review the 2 prompts never used']);
      });

      test(`the Welcome's primary (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await storage.seed({ [WELCOME_KEY]: { status: 'pending', step: 0 }, settings: { ...DEFAULT_SETTINGS, theme } });
        await open(page, extensionId, surface);
        await expect(page.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '0');
        // bg-welcome-primary, on the Welcome's first step
        const primary = (await page.getByTestId('welcome-primary').innerText()).trim();
        await expectEdgesOn(page, 'welcome', surface, theme, [primary]);
      });
    }
  }
});

/** Presses `key` (Tab, or Shift+Tab) until `target` has the keyboard, as a keyboard user reaches it */
const keyTo = async (page: Page, target: Locator, key = 'Tab'): Promise<void> => {
  for (let press = 0; press < 12 && !(await target.evaluate((element) => element === document.activeElement)); press++) {
    await page.keyboard.press(key);
  }
  await expect(target).toBeFocused();
};

test.describe('Forced colors: a filled button with the keyboard draws its ring, not its edge (My-Prompt-Manager-uqdb)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`Create it (focus-primary), a Notification's Undo and the import's Preview Configuration (Chrome's own ring) (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await page.clock.install();
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface);
        await forcedColors(page, theme, true);
        const palette = await systemColors(page);

        // Create it, from the search: focus-primary's ring, 2px off the button, in Highlight, drawn whole
        const library = new LibraryPage(page);
        await library.searchPrompts('nothing like this');
        const createIt = page.getByRole('button', { name: 'Create it' });
        await keyTo(page, createIt);
        await expectHighlightRing(page, createIt, { width: 2, reach: 4 }, palette, `Create it with the keyboard (${surface.name}, ${theme} palette)`);
        await shoot(page, 'create-it-keyboard', surface, theme, true);
        await page.getByRole('button', { name: 'Clear search' }).click();

        // Undo, on the Notification of a Category deleted, reached back with Shift+Tab: a 2px outline in
        // Highlight on the button, where its ring-2 is outside forced colors. The Notification's time stopped
        const categories = new CategoryManagerPage(page);
        await categories.openFromLibrary();
        await categories.openEditSheet('Writing');
        await categories.getSheetDeleteButton().click();
        await categories.expectSheetClosed();
        const undo = categories.getNotification().getByRole('button', { name: 'Undo', exact: true });
        await expect(undo).toBeVisible();
        await stopTimers(page);
        await keyTo(page, undo, 'Shift+Tab');
        // The Notification is centered by translateX(-50%), a layer moved by a fraction of a pixel, which
        // headless Chrome draws as headed Chrome does: read as headed (ringSides)
        await expectHighlightRing(page, undo, { width: 2, reach: 2 }, palette, `Undo with the keyboard (${surface.name}, ${theme} palette)`, { headless: false });
        await shoot(page, 'undo-keyboard', surface, theme, true);
        await page.clock.resume();

        // Preview Configuration, which has no focus class: Chrome's own ring with the keyboard, its edge at rest
        await page.getByTestId('tab-settings').click();
        const sites = page.getByRole('region', { name: 'AI sites' });
        await sites.getByRole('button', { name: /Add a custom site/ }).click();
        await page.mouse.move(1, 1);
        await sites.getByRole('button', { name: /Import Configuration/ }).click();
        const drawer = page.locator('#custom-site-import-drawer');
        await drawer.getByLabel('Encoded configuration string').fill('not-a-configuration-code');
        const preview = drawer.getByRole('button', { name: 'Preview Configuration' });
        await keyTo(page, preview);
        await preview.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
        const previewLabel = `Preview Configuration (${surface.name}, ${theme} palette)`;
        await expectOwnRing(page, preview, palette, `${previewLabel} with the keyboard`);
        await shoot(page, 'preview-keyboard', surface, theme, true);

        await preview.blur();
        await animationsDone(page);
        const rest = await preview.evaluate((element) => ({ color: getComputedStyle(element).color }));
        const edge = await edgeAsDrawn(page, preview, { color: rest.color, surface: palette.canvas });
        test.info().annotations.push({ type: 'button-edge', description: JSON.stringify({ label: previewLabel, edge }) });
        for (const side of edge) {
          expect.soft(side.least, `${previewLabel} at rest: its edge's ${side.side} side`).toBeGreaterThanOrEqual(EDGE_INK);
        }
        await shoot(page, 'preview-rest', surface, theme, true);
      });
    }
  }
});

/**
 * A Notification's action that has the keyboard without :focus-visible (focused by a press of the mouse,
 * or by the app after one) shows its edge in forced colors, as at rest: the edge's rule leaves out a
 * button on :focus-visible only, and the action clears its outline there only (focus-visible:outline-none);
 * a focus:outline-none would take the edge away. Shot outside forced colors and in them
 */
const expectEdgeWithoutFocusVisible = async (page: Page, action: Locator, screen: string, surface: Surface, theme: Theme): Promise<void> => {
  const label = `${screen} (${surface.name}, ${theme} palette)`;
  await forcedColors(page, theme, false);
  await shoot(page, screen, surface, theme, false);
  await forcedColors(page, theme, true);
  const palette = await systemColors(page);
  const computed = await action.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      focused: element === document.activeElement,
      focusVisible: element.matches(':focus-visible'),
      color: style.color,
      outline: `${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor} ${style.outlineOffset}`
    };
  });
  const sides = await edgeAsDrawn(page, action, { color: computed.color, surface: palette.canvas });
  test.info().annotations.push({ type: 'button-edge', description: JSON.stringify({ label, computed, sides }) });
  expect(computed.focused, `${label}: it has the keyboard`).toBe(true);
  expect(computed.focusVisible, `${label}: it matches :focus-visible`).toBe(false);
  for (const side of sides) {
    expect.soft(side.least, `${label}: its edge's ${side.side} side, in its label's color ${computed.color} on Canvas ${palette.canvas}, outline ${computed.outline}`).toBeGreaterThanOrEqual(EDGE_INK);
  }
  await shoot(page, screen, surface, theme, true);
};

test.describe("Forced colors: a Notification's action with the keyboard, without :focus-visible, keeps its edge (My-Prompt-Manager-uqdb)", () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`the Welcome's Try again, clicked with the store full and refused again: the next Notification's Try again, which the app gives the keyboard (${surface.name}, ${theme} palette)`, async ({ context, page, storage, extensionId }) => {
        await storage.seed({ [WELCOME_KEY]: { status: 'pending', step: 2 }, settings: { ...DEFAULT_SETTINGS, theme } });
        await open(page, extensionId, surface);
        await expect(page.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
        // The store full, so the extension's own quota check refuses the Packs (tests/e2e/utils/storageFiller.ts)
        await fillStorage(await backgroundWorker(context));
        await page.getByTestId('welcome-primary').click();
        const failure = page.getByRole('alert');
        await expect(failure).toContainText("Couldn't add the prompts");
        // Marked, so that the Notification of the second refusal is known to be another one
        await page.getByTestId('toast').evaluate((pill) => { pill.setAttribute('data-e2e-first', 'true'); });

        // Try again clicked: its Notification leaves with it, the keyboard on the document while the add
        // runs; refused again, the next Notification's Try again takes it (focusAction), after a click
        const tryAgain = failure.getByRole('button', { name: 'Try again', exact: true });
        await tryAgain.click();
        await expect(page.locator('[data-testid="toast"][data-e2e-first]')).toHaveCount(0);
        await expect(failure).toContainText("Couldn't add the prompts");
        await expect(tryAgain).toBeFocused();
        await expectEdgeWithoutFocusVisible(page, tryAgain, 'try-again-clicked', surface, theme);
      });

      test(`Undo, pressed with the mouse and let go off it, which is no click (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await page.clock.install();
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface);
        const categories = new CategoryManagerPage(page);
        await categories.openFromLibrary();
        await categories.openEditSheet('Writing');
        await categories.getSheetDeleteButton().click();
        await categories.expectSheetClosed();
        const pill = categories.getNotification();
        const undo = pill.getByRole('button', { name: 'Undo', exact: true });
        await expect(undo).toBeVisible();
        // The Notification's time stopped, and its entrance over, so that Undo is where it rests
        await stopTimers(page);
        await animationsDone(page);

        // Pressed, which focuses it, and let go on the Notification's mark: the click goes to the pill,
        // not to Undo, which keeps the keyboard and its Notification
        const [button, mark] = await Promise.all([undo.boundingBox(), pill.getByTestId('toast-mark').boundingBox()]);
        if (!button || !mark) {
          throw new Error('Undo or the Notification\'s mark has no box');
        }
        await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2);
        await page.mouse.down();
        await page.mouse.move(mark.x + mark.width / 2, mark.y + mark.height / 2);
        await page.mouse.up();
        await expect(undo).toBeVisible();
        await expect(undo).toBeFocused();
        await expectEdgeWithoutFocusVisible(page, undo, 'undo-pressed', surface, theme);
      });
    }
  }
});
