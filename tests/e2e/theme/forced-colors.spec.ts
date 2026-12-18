/**
 * E2E: a focused field's ring and a filled button's edge in forced colors (My-Prompt-Manager-uqdb), a
 * switch's state and the active Section tab (My-Prompt-Manager-8r1d), a keyboard ring drawn as a
 * ring-2 outside them (My-Prompt-Manager-cyom), the active Library filter pill (My-Prompt-Manager-cyuo),
 * a Dropdown menu's item with the keyboard (My-Prompt-Manager-rkko) and a row that is itself the
 * control (My-Prompt-Manager-znxp), on the built extension, in
 * Chrome's light and dark palettes (with the app's theme of the same name), in the popup (400 x 500) and
 * a side panel 320 x 600.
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
 *   Configuration the ring of focus-primary too, as Create it (My-Prompt-Manager-4i65: it had no focus
 *   class, and drew Chrome's own ring). At rest, Preview Configuration shows its edge.
 * - With the keyboard but without :focus-visible, a Notification's action shows its edge, as at rest:
 *   the Welcome's Try again, clicked with the store full and refused again, the next Notification's Try
 *   again, which the app gives the keyboard after that click; and Undo, pressed with the mouse and let
 *   go off it, which is no click. Its ring is drawn on :focus-visible only, and an outline cleared on any
 *   focus (focus:outline-none) would take its edge away there.
 * - A switch shows its state, and the active Section tab its own (My-Prompt-Manager-8r1d), where forced
 *   colors force their fills to Canvas: Settings' Claude, off, its edge and knob in ButtonText and the
 *   end of its track Canvas; ChatGPT, on, the start of its track Highlight and its knob HighlightText;
 *   the active tab, Settings, a mark in Highlight, the three others none; ChatGPT's switch with the
 *   keyboard, the 2px ring of focus-interactive in Highlight. And the same two switches while their own
 *   changes save, behind Google Gemini's held write, busy (aria-disabled, My-Prompt-Manager-6bvn): in
 *   GrayText, as Chrome draws a disabled button, but for the knob on, in Canvas; ChatGPT's, busy with the
 *   keyboard, the same ring of focus-interactive in Highlight.
 * - A keyboard focus drawn as a ring-2 outside forced colors, which they drop, draws a 2px outline in
 *   Highlight where the ring is (My-Prompt-Manager-cyom): the Library filter's All, the first card's
 *   title (its ring on its ::after, round the card), the Library tab and the editor's chosen Category
 *   chip, each reached with Tab.
 * - The active Library filter pill, whose fill and border are forced as the others' are, shows the
 *   active tab's mark, a bar in Highlight under its label (My-Prompt-Manager-cyuo): All at the opening,
 *   then Writing, chosen with the mouse, the keyboard taken off it; every other pill on screen none.
 * - A Dropdown menu's item with the keyboard, whose focus outside forced colors is a fill they force to
 *   Canvas, draws a 2px ring in Highlight 2px inside its box (My-Prompt-Manager-rkko): a custom site's
 *   menu of actions in Settings, opened with Enter, Export configuration then Remove by ArrowDown; the
 *   other item none, and each drawn otherwise with the keyboard than without, read from the pixels.
 * - A row that is itself the control, whose card clips what lies past its edges, draws the 2px ring of
 *   ROW_CONTROL_RING_CLASSES in Highlight 3px inside it, whole on its four sides (My-Prompt-Manager-znxp):
 *   Settings' Help links and "Add a custom site", and the three rows of Your Categories that open the
 *   Category sheet, each reached with Tab.
 *
 * Each screen is shot outside forced colors and in them, but the third group's, ChatGPT's switch with
 * the keyboard (switch-keyboard, and switch-keyboard-saving while its change saves) and the rows that are
 * the control (row-*), shot in them only.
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
import type { FocusRing, Pixels, RingReading } from '../utils/focusRing';
import { animationsDone, focusRingOf, pixelsOf, RING_TOLERANCE, ringContrast, ringSides } from '../utils/focusRing';
import type { SystemColors } from '../utils/forcedColors';
import { distance, drawnOver, edgeAsDrawn, emulateForcedColors, holdForcedColors, systemColors } from '../utils/forcedColors';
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
 * Forced colors on, held (emulateForcedColors), or off, in the palette of `theme`, once the page's colors
 * have settled: a color transition runs there too. Emulated once the extension's page is open: emulated
 * before the navigation, the media query matches there but Chrome forces none of its colors (docs/testing/e2e-focus-rings.md)
 */
const forcedColors = async (page: Page, theme: Theme, active: boolean): Promise<void> => {
  if (active) {
    await emulateForcedColors(page, theme);
  } else {
    await page.emulateMedia({ forcedColors: 'none', colorScheme: theme });
  }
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
  await holdForcedColors(page);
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
  await holdForcedColors(page);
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
  await holdForcedColors(page);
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
 * machine so slow that this time is past when pauseAt runs, it throws, having stopped the clock first:
 * the page's now stands still from then, so a second try from it cannot be past, whatever its lead of
 * 0 or more. It takes 200 ms, a margin should a later Playwright check for the past before it stops
 * the clock
 */
const stopTimers = async (page: Page): Promise<void> => {
  const pauseAfter = async (lead: number): Promise<void> => {
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + lead);
  };
  try {
    await pauseAfter(50);
  } catch (error) {
    if (!String(error).includes('Cannot fast-forward to the past')) {
      throw error;
    }
    await pauseAfter(200);
  }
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
      test(`Create it (focus-primary), a Notification's Undo and the import's Preview Configuration (focus-primary) (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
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

        // Preview Configuration: focus-primary's ring with the keyboard, 2px off the button, in Highlight, drawn
        // whole, as Create it (My-Prompt-Manager-4i65); its edge at rest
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
        await expectHighlightRing(page, preview, { width: 2, reach: 4 }, palette, `${previewLabel} with the keyboard`);
        await shoot(page, 'preview-keyboard', surface, theme, true);

        await preview.blur();
        await holdForcedColors(page);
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
      test(`the Welcome's Try again, clicked with the store full and refused again: the next Notification's Try again, which the app gives the keyboard (${surface.name}, ${theme} palette)`, async ({ context, page, storage, extensionId, extensionErrors }) => {
        extensionErrors.allow('Could not add the Packs at the end of the Welcome', 'the test fills the store, so the quota check refuses the add of the Packs, twice');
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

        // Try again clicked: its Notification leaves with it, the keyboard going to the primary button while
        // the add runs (My-Prompt-Manager-o9ro); refused again, the next Notification's Try again takes it
        // back (focusAction), after a click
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

/** How far the farthest pixel of the 4 x 4 block centered on (`x`, `y`) is from `color` */
const blockDistance = (pixels: Pixels, x: number, y: number, color: string): number => {
  let farthest = 0;
  for (const across of [-1.5, -0.5, 0.5, 1.5]) {
    for (const down of [-1.5, -0.5, 0.5, 1.5]) {
      farthest = Math.max(farthest, pixels.distance(x + across, y + down, color));
    }
  }
  return farthest;
};

/** `color` under an opacity of `opacity`: its alpha multiplied by it, as "rgba(r, g, b, a)" */
const underOpacity = (color: string, opacity: number): string => {
  const [red, green, blue, alpha = 1] = (color.match(/[\d.]+/g) ?? []).map(Number);
  return `rgba(${String(red)}, ${String(green)}, ${String(blue)}, ${String(alpha * opacity)})`;
};

/**
 * How far a pixel of a 4 x 4 block read inside a fill, off its edges, may be from the fill's color. Tighter
 * than RING_TOLERANCE, which a ring's antialiased edge needs: at half opacity on Chrome's light palette,
 * GrayText and ButtonText are drawn 48 apart, RING_TOLERANCE itself
 */
const FILL_TOLERANCE = 16;

/** The system colors a switch draws with in forced colors, by their names */
type SwitchColor = 'ButtonText' | 'GrayText' | 'Highlight' | 'HighlightText' | 'Canvas';

/**
 * A switch in forced colors (My-Prompt-Manager-8r1d), its computed colors and its pixels. Off: a 1px edge
 * round its track and its knob, in ButtonText; on: its track Highlight, its knob HighlightText. Busy
 * (aria-disabled), as Settings leaves a switch while its own change saves (My-Prompt-Manager-6bvn),
 * GrayText, as Chrome draws a disabled button: its edge, its knob off, its track on, the knob on then
 * Canvas, at full strength. Each read where its box puts it: a 4 x 4 block
 * at the knob's middle, and one at the track's other end, where the knob is not (the track's fill on,
 * Canvas off), each drawn under the switch's opacity over Canvas; the edge by edgeAsDrawn, off only, as
 * the fill inside an on switch's edge reads as ink. Returns the colors at the middle of the two blocks
 */
const expectSwitchDrawn = async (page: Page, control: Locator, palette: SystemColors, label: string): Promise<{ knob: string | null; free: string | null }> => {
  await expect(control).toBeInViewport({ ratio: 1 });
  await holdForcedColors(page);
  await page.mouse.move(1, 1);
  await animationsDone(page);
  const geometry = await control.evaluate((element) => {
    const knobElement = element.firstElementChild;
    if (!knobElement) {
      throw new Error('A switch with no knob');
    }
    const track = element.getBoundingClientRect();
    const knob = knobElement.getBoundingClientRect();
    const style = getComputedStyle(element);
    let opacity = 1;
    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      opacity *= Number(getComputedStyle(node).opacity);
    }
    const knobX = knob.left + knob.width / 2;
    const middleY = knob.top + knob.height / 2;
    return {
      checked: element.getAttribute('aria-checked') === 'true',
      busy: element.getAttribute('aria-disabled') === 'true',
      opacity,
      computed: { edge: style.outlineColor, track: style.backgroundColor, knob: getComputedStyle(knobElement).backgroundColor },
      track: { x: track.left, y: track.top, width: track.width, height: track.height },
      knob: { x: knobX, y: middleY },
      free: { x: track.left + track.right - knobX, y: middleY }
    };
  });
  const system: Record<SwitchColor, string> = {
    ButtonText: palette.buttonText,
    GrayText: palette.grayText,
    Highlight: palette.highlight,
    HighlightText: palette.highlightText,
    Canvas: palette.canvas
  };
  const names: { edge: SwitchColor; knob: SwitchColor; track: SwitchColor | null } = geometry.busy
    ? { edge: 'GrayText', knob: geometry.checked ? 'Canvas' : 'GrayText', track: geometry.checked ? 'GrayText' : null }
    : { edge: 'ButtonText', knob: geometry.checked ? 'HighlightText' : 'ButtonText', track: geometry.checked ? 'Highlight' : null };
  // As drawn: under the switch's opacity, over the Canvas of the card behind it
  const drawnIn = (name: SwitchColor): string => drawnOver(underOpacity(system[name], geometry.opacity), palette.canvas);
  const freeName = names.track ?? 'Canvas';
  const pixels = await pixelsOf(page, { x: geometry.track.x - 2, y: geometry.track.y - 2, width: geometry.track.width + 4, height: geometry.track.height + 4 });
  const knob = blockDistance(pixels, geometry.knob.x, geometry.knob.y, drawnIn(names.knob));
  const free = blockDistance(pixels, geometry.free.x, geometry.free.y, drawnIn(freeName));
  const edge = geometry.checked ? null : await edgeAsDrawn(page, control, { color: drawnIn(names.edge), surface: palette.canvas });
  const drawn = { knob: pixels.colorAt(geometry.knob.x, geometry.knob.y), free: pixels.colorAt(geometry.free.x, geometry.free.y) };
  test.info().annotations.push({ type: 'switch', description: JSON.stringify({ label, geometry, names, drawn, knob, free, edge }) });
  expect.soft(geometry.computed.edge, `${label}: its edge's color, ${names.edge}`).toBe(system[names.edge]);
  expect.soft(geometry.computed.knob, `${label}: its knob's color, ${names.knob}`).toBe(system[names.knob]);
  if (names.track) {
    expect.soft(geometry.computed.track, `${label}: its track's color, ${names.track}`).toBe(system[names.track]);
  }
  expect.soft(knob, `${label}: its knob, in ${names.knob} drawn as ${drawnIn(names.knob)}`).toBeLessThanOrEqual(FILL_TOLERANCE);
  expect.soft(free, `${label}: its track's other end, in ${freeName} drawn as ${drawnIn(freeName)}`).toBeLessThanOrEqual(FILL_TOLERANCE);
  for (const side of edge ?? []) {
    expect.soft(side.least, `${label}: its edge's ${side.side} side, in ${names.edge} drawn as ${drawnIn(names.edge)} on Canvas ${palette.canvas}`).toBeGreaterThanOrEqual(EDGE_INK);
  }
  return drawn;
};

/**
 * Holds the next write of the Site settings (`promptLibrarySettings`) until `releaseSiteSettingsWrite`,
 * so a change made in Settings stays saving while it is read, with the Site settings lock: its switch is
 * busy meanwhile, and a change of another switch waits its turn, busy too (My-Prompt-Manager-6bvn).
 * Patched on the page once it is up, so the writes of its start go through
 */
const holdNextSiteSettingsWrite = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const local = chrome.storage.local;
    const set = local.set.bind(local) as (items: Record<string, unknown>) => Promise<void>;
    let held = false;
    (local as unknown as { set: (items: Record<string, unknown>) => Promise<void> }).set = (items) => {
      if (held || !Object.keys(items).includes('promptLibrarySettings')) {
        return set(items);
      }
      held = true;
      return new Promise<void>((resolve, reject) => {
        (window as Window & { __releaseSiteSettings?: () => void }).__releaseSiteSettings = () => { set(items).then(resolve, reject); };
      });
    };
  });

const releaseSiteSettingsWrite = (page: Page): Promise<void> =>
  page.evaluate(() => { (window as Window & { __releaseSiteSettings?: () => void }).__releaseSiteSettings?.(); });

/** The longest run of pixels in Highlight over Canvas along any row of `locator`'s box, and that row, from the box's top */
const longestHighlightRun = async (page: Page, locator: Locator, palette: SystemColors): Promise<{ run: number; row: number }> => {
  const box = await locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  });
  const pixels = await pixelsOf(page, box);
  let longest = { run: 0, row: 0 };
  for (let y = Math.floor(box.y) + 0.5; y < box.y + box.height; y++) {
    let run = 0;
    for (let x = Math.floor(box.x) + 0.5; x < box.x + box.width; x++) {
      run = pixels.distance(x, y, palette.highlightOnCanvas) <= RING_TOLERANCE ? run + 1 : 0;
      if (run > longest.run) {
        longest = { run, row: y - box.y };
      }
    }
  }
  return longest;
};

/**
 * What tells the active Section tab apart in forced colors (My-Prompt-Manager-8r1d), where its fill is
 * forced to Canvas as the others' are: a mark in Highlight, a run of 24px or more along a row of its
 * box. An inactive tab has none: its label and icon are ButtonText on Canvas, and a run of a few pixels
 * near Highlight is a glyph's antialiasing at most
 */
const ACTIVE_TAB_MARK = 24;
const INACTIVE_TAB_RUN = 6;

test.describe('Forced colors: a switch shows its state, and the active Section tab its own (My-Prompt-Manager-8r1d)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`Settings' AI sites, Claude off and ChatGPT on, and the Section tabs (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { settings: { theme } });
        await storage.seed({ promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [] } });
        await open(page, extensionId, surface);
        await new SettingsPage(page).openFromLibrary();
        const off = page.getByRole('switch', { name: 'Claude', exact: true });
        const on = page.getByRole('switch', { name: 'ChatGPT', exact: true });
        await expect(off).toHaveAttribute('aria-checked', 'false');
        await expect(on).toHaveAttribute('aria-checked', 'true');
        // The two rows on screen whole, and no ring drawn: the Settings tab, clicked, has the keyboard
        // without :focus-visible, where alone its ring is drawn
        await page.getByRole('region', { name: 'AI sites' }).evaluate((element) => { element.scrollIntoView({ block: 'start' }); });
        const settingsTab = page.getByRole('tab', { name: 'Settings' });
        await expect(settingsTab).toHaveAttribute('aria-selected', 'true');
        expect(await settingsTab.evaluate((element) => element.matches(':focus-visible'))).toBe(false);
        await forcedColors(page, theme, false);
        await shoot(page, 'switches', surface, theme, false);
        await forcedColors(page, theme, true);
        const palette = await systemColors(page);
        test.info().annotations.push({ type: 'palette', description: JSON.stringify(palette) });

        const label = `(${surface.name}, ${theme} palette)`;
        const drawnOff = await expectSwitchDrawn(page, off, palette, `Claude's switch, off ${label}`);
        const drawnOn = await expectSwitchDrawn(page, on, palette, `ChatGPT's switch, on ${label}`);
        // On and off told apart: the knob, and the track where the knob is not, each drawn in another color
        expect.soft(drawnOn.knob, `${label}: the knob, on and off`).not.toBe(drawnOff.knob);
        expect.soft(drawnOn.free, `${label}: the track where the knob is not, on and off`).not.toBe(drawnOff.free);

        // The Section tabs: the active one, Settings, marked in Highlight; the three others not
        for (const name of ['Library', 'Categories', 'Analytics', 'Settings']) {
          const tab = page.getByRole('tab', { name });
          const active = (await tab.getAttribute('aria-selected')) === 'true';
          const longest = await longestHighlightRun(page, tab, palette);
          test.info().annotations.push({ type: 'section-tab', description: JSON.stringify({ label, name, active, longest }) });
          if (active) {
            expect.soft(longest.run, `${name}, the active tab ${label}: its mark in Highlight ${palette.highlightOnCanvas}, the longest run along a row`).toBeGreaterThanOrEqual(ACTIVE_TAB_MARK);
          } else {
            expect.soft(longest.run, `${name}, an inactive tab ${label}: no mark in Highlight, the longest run along a row`).toBeLessThanOrEqual(INACTIVE_TAB_RUN);
          }
        }
        await shoot(page, 'switches', surface, theme, true);

        // With the keyboard, ChatGPT's switch draws the ring of focus-interactive in place of its edge:
        // 2px, 1px off its Highlight track, in Highlight. Reached with Tab from the Settings tab, which
        // wraps to the page's start; the two rows back on screen whole, which a scroll does without
        // taking the keyboard
        await keyTo(page, on);
        await page.getByRole('region', { name: 'AI sites' }).evaluate((element) => { element.scrollIntoView({ block: 'start' }); });
        await expectHighlightRing(page, on, { width: 2, reach: 3 }, palette, `ChatGPT's switch with the keyboard ${label}`);
        await shoot(page, 'switch-keyboard', surface, theme, true);
      });

      test(`Settings' AI sites while their changes save: Claude off and ChatGPT on, busy, in GrayText, and ChatGPT's with the keyboard (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { settings: { theme } });
        await storage.seed({ promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [] } });
        await open(page, extensionId, surface);
        await new SettingsPage(page).openFromLibrary();
        const off = page.getByRole('switch', { name: 'Claude', exact: true });
        const on = page.getByRole('switch', { name: 'ChatGPT', exact: true });
        const gemini = page.getByRole('switch', { name: 'Google Gemini', exact: true });
        await expect(off).toHaveAttribute('aria-checked', 'false');
        await expect(on).toHaveAttribute('aria-checked', 'true');
        await page.getByRole('region', { name: 'AI sites' }).evaluate((element) => { element.scrollIntoView({ block: 'start' }); });

        // Google Gemini turned on, its write held with the Site settings lock: only its switch waits
        // (My-Prompt-Manager-6bvn). Claude and ChatGPT, still free, are switched too: their changes wait
        // their turn behind it, each switch busy, aria-disabled and never disabled, still as storage has it
        await holdNextSiteSettingsWrite(page);
        await gemini.click();
        await expect(gemini).toHaveAttribute('aria-disabled', 'true');
        for (const toggle of [off, on]) {
          await expect(toggle).not.toHaveAttribute('aria-disabled');
          await toggle.click();
          await expect(toggle).toHaveAttribute('aria-disabled', 'true');
          // Never disabled (Playwright's toBeEnabled takes aria-disabled for disabled)
          expect(await toggle.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
        }
        await expect(off).toHaveAttribute('aria-checked', 'false');
        await expect(on).toHaveAttribute('aria-checked', 'true');
        // No switch with the keyboard, so none draws its ring; the two rows back where the screen had them:
        // the clicks scroll each switch into view, again with another alignment each time a try fails, as
        // on a loaded machine
        await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); });
        await page.getByRole('region', { name: 'AI sites' }).evaluate((element) => { element.scrollIntoView({ block: 'start' }); });
        await forcedColors(page, theme, false);
        await shoot(page, 'switches-saving', surface, theme, false);
        await forcedColors(page, theme, true);
        const palette = await systemColors(page);
        test.info().annotations.push({ type: 'palette', description: JSON.stringify(palette) });

        const label = `while their changes save (${surface.name}, ${theme} palette)`;
        const drawnOff = await expectSwitchDrawn(page, off, palette, `Claude's switch, off ${label}`);
        const drawnOn = await expectSwitchDrawn(page, on, palette, `ChatGPT's switch, on ${label}`);
        expect.soft(drawnOn.knob, `${label}: the knob, on and off`).not.toBe(drawnOff.knob);
        expect.soft(drawnOn.free, `${label}: the track where the knob is not, on and off`).not.toBe(drawnOff.free);
        await shoot(page, 'switches-saving', surface, theme, true);

        // With the keyboard, ChatGPT's busy switch draws the ring of focus-interactive in place of its
        // GrayText edge: 2px, 1px off its track, in Highlight. Reached by Shift+Tab from Gemini, after the
        // pointer's last click
        await on.focus();
        await page.keyboard.press('Tab');
        await page.keyboard.press('Shift+Tab');
        await expect(on).toBeFocused();
        expect(await on.evaluate((element) => element.matches(':focus-visible'))).toBe(true);
        await expect(on).toHaveAttribute('aria-disabled', 'true');
        await page.getByRole('region', { name: 'AI sites' }).evaluate((element) => { element.scrollIntoView({ block: 'start' }); });
        await expectHighlightRing(page, on, { width: 2, reach: 3 }, palette, `ChatGPT's busy switch with the keyboard ${label}`);
        await shoot(page, 'switch-keyboard-saving', surface, theme, true);

        // Let go: the three changes saved in turn, each applied to what the one before stored, and every
        // switch free again
        await releaseSiteSettingsWrite(page);
        await expect(gemini).toHaveAttribute('aria-checked', 'true');
        await expect(off).toHaveAttribute('aria-checked', 'true');
        await expect(on).toHaveAttribute('aria-checked', 'false');
        for (const toggle of [gemini, off, on]) {
          await expect(toggle).not.toHaveAttribute('aria-disabled');
        }
        await expect(on).toBeFocused();
      });
    }
  }
});

/**
 * The ring a card's title draws with the keyboard, on its ::after, which covers the card (absolute,
 * inset 0, its containing block the card): the outline the ::after computes, round the card's padding
 * box, rounded by the ::after's radius. Its inner pixel lies over the card's 1px border, its outer one
 * past it
 */
const cardTitleRingOf = (title: Locator): Promise<FocusRing & { under: string }> =>
  title.evaluate((element) => {
    const after = getComputedStyle(element, '::after');
    const card = (element as HTMLElement).offsetParent;
    if (!card) {
      throw new Error("A card's title with no positioned card around it");
    }
    const box = card.getBoundingClientRect();
    const cardStyle = getComputedStyle(card);
    const padding = {
      left: box.left + parseFloat(cardStyle.borderLeftWidth),
      top: box.top + parseFloat(cardStyle.borderTopWidth),
      right: box.right - parseFloat(cardStyle.borderRightWidth),
      bottom: box.bottom - parseFloat(cardStyle.borderBottomWidth)
    };
    const width = parseFloat(after.outlineWidth) || 0;
    const reach = width + (parseFloat(after.outlineOffset) || 0);
    return {
      color: after.outlineColor,
      style: after.outlineStyle,
      width,
      reach,
      radius: Math.max(0, (parseFloat(after.borderTopLeftRadius) || 0) + reach),
      left: padding.left - reach,
      top: padding.top - reach,
      right: padding.right + reach,
      bottom: padding.bottom + reach,
      under: cardStyle.borderTopColor
    };
  });

/** One pixel of `ring`'s width, the one `reach` past its element's box (its outer pixel at its full reach), drawn in `color` */
const pixelOfRing = (ring: FocusRing, reach: number, color: string): FocusRing => {
  const inset = ring.reach - reach;
  return {
    color,
    style: ring.style,
    width: 1,
    reach,
    radius: Math.max(0, ring.radius - inset),
    left: ring.left + inset,
    top: ring.top + inset,
    right: ring.right - inset,
    bottom: ring.bottom - inset
  };
};

/**
 * The ring a control draws with the keyboard in forced colors where its focus is a ring-2 outside them,
 * which forced colors drop (My-Prompt-Manager-cyom): a 2px outline in Highlight where the ring is, its
 * four sides whole in Highlight over Canvas, read from the pixels. A ring whose inner pixel lies over
 * another color (`under`: a card's border, under its title's ring) is read as two 1px rings, its outer
 * pixel in Highlight over Canvas, its inner one in Highlight over that color, as Chrome draws Highlight
 * with an alpha of 0.8. Shot outside forced colors and in them
 */
const expectRingInPlaceOfRing2 = async (page: Page, control: Locator, screen: string, surface: Surface, theme: Theme, ringOf: (control: Locator) => Promise<FocusRing & { under?: string }> = (located) => focusRingOf(located)): Promise<void> => {
  const label = `${screen} (${surface.name}, ${theme} palette)`;
  expect(await control.evaluate((element) => element.matches(':focus-visible')), `${label}: it matches :focus-visible`).toBe(true);
  await forcedColors(page, theme, false);
  await shoot(page, screen, surface, theme, false);
  await forcedColors(page, theme, true);
  const palette = await systemColors(page);
  const ring = await ringOf(control);
  const layers = ring.under === undefined
    ? [{ name: '', ring: { ...ring, color: palette.highlightOnCanvas } }]
    : [
        { name: ' outer pixel', ring: pixelOfRing(ring, ring.reach, palette.highlightOnCanvas) },
        { name: ` inner pixel, over ${ring.under}`, ring: pixelOfRing(ring, ring.reach - 1, drawnOver(palette.highlight, ring.under)) }
      ];
  const readings = [];
  for (const layer of layers) {
    readings.push({ ...layer, sides: await ringSides(page, layer.ring) });
  }
  test.info().annotations.push({ type: 'keyboard-ring', description: JSON.stringify({ label, ring, readings }) });
  expect.soft({ style: ring.style, width: ring.width, reach: ring.reach, color: ring.color }, `${label}: its ring`).toEqual({ style: 'solid', width: 2, reach: 2, color: palette.highlight });
  for (const reading of readings) {
    for (const side of reading.sides) {
      expect.soft(side.worst, `${label}: its ring's ${side.side} side${reading.name}, in Highlight drawn as ${reading.ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
    }
  }
  await shoot(page, screen, surface, theme, true);
};

test.describe('Forced colors: a keyboard focus drawn as a ring-2 draws a ring in Highlight (My-Prompt-Manager-cyom)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`the Library filter's All, a card's title, the Library tab and the editor's Category chip (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface);
        const library = new LibraryPage(page);
        await library.expectPromptVisible('Draft email');

        // The Library filter's All, reached with Tab from the page's start
        const all = page.getByRole('radio', { name: 'All', exact: true });
        await keyTo(page, all);
        await expectRingInPlaceOfRing2(page, all, 'filter-pill-keyboard', surface, theme);

        // The first card's title, next: its ring round the card
        const title = page.getByRole('button', { name: 'Edit Draft email', exact: true });
        await keyTo(page, title);
        await expectRingInPlaceOfRing2(page, title, 'card-title-keyboard', surface, theme, cardTitleRingOf);

        // The Library tab, past the cards
        const tab = page.getByRole('tab', { name: 'Library' });
        await keyTo(page, tab);
        await expectRingInPlaceOfRing2(page, tab, 'section-tab-keyboard', surface, theme);

        // The editor's chosen Category chip, reached with Tab from the title, which has the keyboard as it opens
        await library.clickAddNewPrompt();
        await expect(new PromptFormPage(page).getTitleInput()).toBeFocused();
        const chip = page.getByRole('radiogroup', { name: 'Category' }).getByRole('radio', { checked: true });
        await keyTo(page, chip);
        await chip.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
        await expectRingInPlaceOfRing2(page, chip, 'category-chip-keyboard', surface, theme);
      });
    }
  }
});

/**
 * What tells the active Library filter pill apart in forced colors (My-Prompt-Manager-cyuo), where its
 * fill and border are forced as the others' are: the active Section tab's mark, a bar in Highlight
 * under its label, read as a run along a row of its box of 12px or more ("All", the narrowest label, is
 * about 17px wide). An inactive pill has none: a run of a few pixels near Highlight is a glyph's
 * antialiasing at most, as on an inactive tab (INACTIVE_TAB_RUN)
 */
const ACTIVE_PILL_MARK = 12;

test.describe('Forced colors: the active Library filter pill shows a mark in Highlight (My-Prompt-Manager-cyuo)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`All active, then the Category Writing, chosen with the mouse (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface);
        await new LibraryPage(page).expectPromptVisible('Draft email');
        const filter = page.getByRole('radiogroup', { name: 'Library filter' });

        for (const { name, screen } of [{ name: 'All', screen: 'filter-pill-all-active' }, { name: 'Writing', screen: 'filter-pill-category-active' }]) {
          const label = `${name} active (${surface.name}, ${theme} palette)`;
          const chosen = filter.getByRole('radio', { name, exact: true });
          if (name !== 'All') {
            await chosen.click();
            // The keyboard off the pill, as once the user moves on: Chrome draws a focused control's
            // border in Highlight in forced colors, a run along a row too, and with the keyboard on it,
            // its ring. What is read is the active pill's own mark
            await chosen.evaluate((element) => { (element as HTMLElement).blur(); });
          }
          await expect(chosen).toHaveAttribute('aria-checked', 'true');
          await expect(chosen).toBeInViewport({ ratio: 1 });
          expect(await filter.evaluate((element) => element.contains(document.activeElement)), `${label}: no pill has the keyboard`).toBe(false);
          await forcedColors(page, theme, false);
          await shoot(page, screen, surface, theme, false);
          await forcedColors(page, theme, true);
          const palette = await systemColors(page);
          test.info().annotations.push({ type: 'palette', description: JSON.stringify(palette) });

          // Every pill the row shows, whole or in part: the row scrolls sideways, and the last ones are
          // past the side panel's edge
          for (const pill of await filter.getByRole('radio').all()) {
            const pillName = (await pill.textContent())?.trim() ?? '';
            const active = (await pill.getAttribute('aria-checked')) === 'true';
            const onScreen = await pill.evaluate((element) => {
              const box = element.getBoundingClientRect();
              return box.right > 0 && box.left < window.innerWidth;
            });
            if (!onScreen) {
              test.info().annotations.push({ type: 'filter-pill', description: JSON.stringify({ label, pill: pillName, active, onScreen }) });
              continue;
            }
            const longest = await longestHighlightRun(page, pill, palette);
            const border = await pill.evaluate((element) => getComputedStyle(element).borderTopColor);
            test.info().annotations.push({ type: 'filter-pill', description: JSON.stringify({ label, pill: pillName, active, border, longest }) });
            if (active) {
              expect.soft(longest.run, `${pillName}, the active pill (${label}): its mark in Highlight ${palette.highlightOnCanvas}, the longest run along a row`).toBeGreaterThanOrEqual(ACTIVE_PILL_MARK);
            } else {
              expect.soft(longest.run, `${pillName}, an inactive pill (${label}): no mark in Highlight, the longest run along a row`).toBeLessThanOrEqual(INACTIVE_TAB_RUN);
            }
          }
          await shoot(page, screen, surface, theme, true);
        }
      });
    }
  }
});

/** A custom site, whose row in Settings' AI sites has a menu of actions: Export configuration and Remove */
const NOTION = { hostname: 'notion.so', displayName: 'Notion', enabled: true, dateAdded: DAY };

/** The colors of every pixel of `locator`'s box as drawn, by row, "#RRGGBB" */
const colorsOf = async (page: Page, locator: Locator): Promise<string[][]> => {
  const box = await locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
  });
  const pixels = await pixelsOf(page, box);
  const rows: string[][] = [];
  for (let y = Math.floor(box.y) + 0.5; y < box.y + box.height; y++) {
    const row: string[] = [];
    for (let x = Math.floor(box.x) + 0.5; x < box.x + box.width; x++) {
      row.push(pixels.colorAt(x, y) ?? '');
    }
    rows.push(row);
  }
  return rows;
};

/** "#RRGGBB" as "rgb(r, g, b)" */
const rgbOfHex = (hex: string): string => `rgb(${[1, 3, 5].map((start) => String(parseInt(hex.slice(start, start + 2), 16))).join(', ')})`;

/**
 * How many pixels of one box differ between two readings by more than RING_TOLERANCE, as a ring drawn
 * in one and not in the other does: 0 where the two are drawn alike
 */
const changedPixels = (before: string[][], after: string[][]): number =>
  before.reduce((count, row, y) => count + row.filter((color, x) => {
    const other = after[y]?.[x] ?? '';
    return color !== '' && other !== '' && distance(rgbOfHex(color), rgbOfHex(other)) > RING_TOLERANCE;
  }).length, 0);

/**
 * The ring a Dropdown menu's item draws with the keyboard in forced colors (My-Prompt-Manager-rkko),
 * where its focus outside them, a bg-muted fill, is forced to Canvas as the menu's is: a 2px outline in
 * Highlight 2px inside its box, as the menu clips what lies past its edges
 */
const MENU_ITEM_RING = { width: 2, reach: -2 };

test.describe("Forced colors: a Dropdown menu's item with the keyboard draws a ring in Highlight (My-Prompt-Manager-rkko)", () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`a custom site's menu, opened with Enter, then ArrowDown (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { settings: { theme } });
        await storage.seed({ promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [NOTION] } });
        await open(page, extensionId, surface);
        await new SettingsPage(page).openFromLibrary();
        const row = page.getByTestId('site-row').filter({ has: page.getByRole('switch', { name: 'Notion', exact: true }) });
        const trigger = row.getByRole('button', { name: 'More actions for Notion' });

        // The menu's button reached with the keyboard, Shift+Tab from Notion's switch; its row in the
        // middle of the Section, so the menu opens on screen whole
        await row.getByRole('switch').focus();
        await page.keyboard.press('Shift+Tab');
        await expect(trigger).toBeFocused();
        await row.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
        await page.keyboard.press('Enter');
        const menu = page.getByRole('menu', { name: 'Notion actions' });
        const items = [menu.getByRole('menuitem', { name: 'Export configuration' }), menu.getByRole('menuitem', { name: 'Remove' })];
        await expect(items[0]).toBeFocused();

        // Each item with the keyboard in turn, the first as the menu opens, the second by ArrowDown: both
        // items read in forced colors each time, so each is seen with the keyboard and without it
        const readings: string[][][][] = [];
        for (const [index, item] of items.entries()) {
          if (index > 0) {
            await page.keyboard.press('ArrowDown');
          }
          await expect(item).toBeFocused();
          const name = (await item.textContent())?.trim() ?? '';
          const label = `${name} with the keyboard (${surface.name}, ${theme} palette)`;
          const screen = `menu-item-keyboard-${String(index + 1)}`;
          expect(await item.evaluate((element) => element.matches(':focus-visible')), `${label}: it matches :focus-visible`).toBe(true);
          await expect(menu).toBeInViewport({ ratio: 1 });
          await forcedColors(page, theme, false);
          await shoot(page, screen, surface, theme, false);
          await forcedColors(page, theme, true);
          const palette = await systemColors(page);
          test.info().annotations.push({ type: 'palette', description: JSON.stringify(palette) });
          readings.push(await Promise.all(items.map((each) => colorsOf(page, each))));

          await expectHighlightRing(page, item, MENU_ITEM_RING, palette, label);
          // The other item draws none: the ring tells the item with the keyboard apart
          for (const other of items.filter((each) => each !== item)) {
            const ring = await focusRingOf(other);
            expect.soft(ring.style, `${label}: ${(await other.textContent())?.trim() ?? ''}, without the keyboard, draws no ring`).toBe('none');
          }
          await shoot(page, screen, surface, theme, true);
        }

        // Each item drawn with the keyboard against itself without it, in forced colors: what shows the
        // keyboard, read from the pixels. With no indicator the two are drawn alike, 0 pixels apart
        for (const [index, item] of items.entries()) {
          const name = (await item.textContent())?.trim() ?? '';
          const width = Math.floor((await item.boundingBox())?.width ?? 0);
          const changed = changedPixels(readings[index][index], readings[1 - index][index]);
          test.info().annotations.push({ type: 'menu-item-focus', description: JSON.stringify({ surface: surface.name, theme, item: name, changed, width }) });
          expect.soft(changed, `${name} (${surface.name}, ${theme} palette): the pixels it draws otherwise with the keyboard than without, in forced colors`).toBeGreaterThanOrEqual(width);
        }
      });
    }
  }
});

/**
 * The ring of a row that is itself the control in forced colors (ROW_CONTROL_RING_CLASSES,
 * My-Prompt-Manager-y2ml, My-Prompt-Manager-znxp): a 2px outline in Highlight 3px inside the row, as
 * its card clips what lies past its edges
 */
const ROW_RING = { width: 2, reach: -3 };

/** Three Categories under the Default one: the first row under it, one between, and the card's last row */
const ROW_CATEGORIES: Category[] = [
  { id: 'writing', name: 'Writing', color: '#2563EB' },
  { id: 'code', name: 'Code', color: '#0F766E' },
  { id: 'research', name: 'Research', color: '#D97706' }
];

/** Reaches `target` with a Tab from `before`, the row first scrolled to the middle of its Section */
const tabFrom = async (page: Page, before: Locator, target: Locator, label: string): Promise<void> => {
  await target.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
  await before.evaluate((element: HTMLElement) => { element.focus({ preventScroll: true }); });
  await page.keyboard.press('Tab');
  await expect(target, `${label} has the keyboard`).toBeFocused();
  expect(await target.evaluate((element) => element.matches(':focus-visible')), `${label}: focused by the keyboard`).toBe(true);
};

test.describe('Forced colors: a row that is itself the control draws its ring inside it in Highlight (My-Prompt-Manager-znxp)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`Help's links, Add a custom site and the Category rows, reached with the keyboard (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: ROW_CATEGORIES, settings: { theme } });
        await storage.seed({ promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [] } });
        await open(page, extensionId, surface);
        await forcedColors(page, theme, true);
        const palette = await systemColors(page);
        test.info().annotations.push({ type: 'palette', description: JSON.stringify(palette) });

        // Settings: Help's three links, then "Add a custom site", the last row of AI sites, with no custom site
        await page.getByTestId('tab-settings').click();
        await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
        const help = page.getByRole('region', { name: 'Help' });
        const aiSites = page.getByRole('region', { name: 'AI sites' });
        const settingsRows: Array<{ screen: string; label: string; target: Locator; before: Locator }> = [
          { screen: 'row-help-github', label: 'GitHub Repository', target: help.getByRole('link', { name: 'GitHub Repository' }), before: page.getByRole('region', { name: 'Notifications' }).getByRole('switch', { name: 'Show notifications' }) },
          { screen: 'row-help-report-issue', label: 'Report an Issue', target: help.getByRole('link', { name: 'Report an Issue' }), before: help.getByRole('link', { name: 'GitHub Repository' }) },
          { screen: 'row-help-documentation', label: 'Documentation', target: help.getByRole('link', { name: 'Documentation' }), before: help.getByRole('link', { name: 'Report an Issue' }) },
          { screen: 'row-add-custom-site', label: 'Add a custom site', target: aiSites.getByRole('button', { name: /Add a custom site/ }), before: aiSites.getByRole('switch').last() }
        ];
        for (const { screen, label, target, before } of settingsRows) {
          const named = `${label} with the keyboard (${surface.name}, ${theme} palette)`;
          await tabFrom(page, before, target, named);
          await expectHighlightRing(page, target, ROW_RING, palette, named);
          await shoot(page, screen, surface, theme, true);
        }

        // Categories: each row that opens the Category sheet, the first by a Tab from the list
        await page.getByTestId('tab-categories').click();
        await expect(page.getByTestId('category-row')).toHaveCount(ROW_CATEGORIES.length + 1);
        const rowOf = (name: string): Locator => page.getByRole('button', { name: `Edit category ${name}` });
        for (const [index, category] of ROW_CATEGORIES.entries()) {
          const named = `The Category row ${category.name} with the keyboard (${surface.name}, ${theme} palette)`;
          const before = index === 0 ? page.getByRole('region', { name: 'Your Categories' }) : rowOf(ROW_CATEGORIES[index - 1].name);
          await tabFrom(page, before, rowOf(category.name), named);
          await expectHighlightRing(page, rowOf(category.name), ROW_RING, palette, named);
          await shoot(page, `row-category-${category.id}`, surface, theme, true);
        }
      });
    }
  }
});
