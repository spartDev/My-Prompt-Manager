/**
 * E2E: a Category's color in forced colors (My-Prompt-Manager-6iww), on the built extension, in Chrome's
 * light and dark palettes (with the app's theme of the same name), in the popup (400 x 500) and a side
 * panel 320 x 600.
 *
 * Forced colors force every color of an HTML element to the user's palette, but a system color the page
 * sets, and compute a box-shadow to none (Forced Colors in docs/DESIGN_GUIDELINES.md). A Category's
 * color is an inline fill, user data: forced to Canvas, a swatch or a dot drew nothing. It keeps its
 * colors (forced-color-adjust: none, CATEGORY_COLOR_FORCED_COLORS of src/theme/forcedColors.ts) and draws
 * a 1px edge in CanvasText inside its box, so a color close to Canvas (Slate on black, Yellow on white)
 * is still seen. Each is read by its computed style and from the pixels (expectColorKept of
 * tests/e2e/utils/forcedColorsFill.ts):
 *
 * - its fill, off its edges: 95% of it within FILL_TOLERANCE of its color (half of it for one that
 *   holds a letter or a check);
 * - no shadow, as forced colors draw none: under forced-color-adjust none, the shadow it has outside
 *   them (the preview's, a row swatch's) would stay, but for the chosen swatch's, its ring;
 * - its edge, at the middle of each side: the share of CanvasText in three pixels in a row across it,
 *   each read as CanvasText mixed with Canvas or with its fill, sums to EDGE_INK or more (Chrome spreads a
 *   1px edge over two pixels where it falls between them, and on an 8px dot);
 * - the Category sheet's 12 swatches, each with its fill, the chosen one with its mark, a ring in
 *   CanvasText 2px off it past a gap in Canvas, as outside forced colors in its color past a gap in the
 *   card's, its edge read from its computed border alone (scaled by 1.12, it is off the pixels); the
 *   others with their edge and no ring. Sky Blue at the opening, then Slate, chosen with the
 *   mouse. A swatch with the keyboard (Ocean Blue, Tab from the name) draws its 2px ring 5px off it in
 *   Highlight, whole on its four sides;
 * - the sheet's preview, its color behind the initial, the initial in its own color;
 * - the Category dots: the rows of Your Categories, the Library filter's Category pills (one active),
 *   the editor's Category chips and the color of a new Category's row, the empty Categories' starters,
 *   the Welcome's Packs (the dot of each, the check round of each selected one) and the Categories of
 *   the full-page Analytics view (at its own size, 1280 x 900).
 *
 * Every screen is shot outside forced colors and in them, but the swatch with the keyboard, in them only.
 * Screenshots in FORCED_COLORS_SCREENSHOTS (test-results/forced-colors when unset): <screen>-<surface>-
 * <theme>.png outside forced colors, <screen>-forced-colors-<surface>-<theme>.png in them.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { PRESET_COLORS } from '../../../src/constants/colors';
import type { Category, Prompt } from '../../../src/types';
import { DEFAULT_SETTINGS } from '../../../src/types';
import { PACKS } from '../../../src/welcome/packs';
import { WELCOME_KEY } from '../../../src/welcome/storage';
import { expect, test } from '../fixtures/extension';
import { CategoryManagerPage } from '../pages/CategoryManagerPage';
import { LibraryPage } from '../pages/LibraryPage';
import type { Pixels } from '../utils/focusRing';
import { animationsDone, focusRingOf, pixelsOf, RING_TOLERANCE, ringSides } from '../utils/focusRing';
import type { SystemColors } from '../utils/forcedColors';
import { emulateForcedColors, holdForcedColors, systemColors } from '../utils/forcedColors';
import type { Box, Side } from '../utils/forcedColorsFill';
import { around, atSide, computedOf, expectColorKept, rgbOf, SIDES } from '../utils/forcedColorsFill';
import { createPromptSeed, createUsageEventSeed, seedLibrary, seedUsageHistory } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.FORCED_COLORS_SCREENSHOTS ?? 'test-results/forced-colors';

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

type Theme = 'light' | 'dark';
type Surface = (typeof SURFACES)[number];

/**
 * Three of the 12 Category colors: Ocean Blue, and the two nearest a palette's Canvas, Slate (2.7:1 on
 * black) and Yellow (1.9:1 on white)
 */
const CATEGORIES: Category[] = [
  { id: 'writing', name: 'Writing', color: '#2563EB' },
  { id: 'research', name: 'Research', color: '#475569' },
  { id: 'ideas', name: 'Ideas', color: '#EAB308' }
];
const PROMPTS: Prompt[] = CATEGORIES.map((category) =>
  createPromptSeed({ id: `prompt-${category.id}`, title: `A ${category.name} prompt`, content: `Some ${category.name} text`, category: category.name })
);

const open = async (page: Page, extensionId: string, surface: Surface): Promise<void> => {
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
};

/**
 * Forced colors on, held (emulateForcedColors), or off, in the palette of `theme`, once the page's colors
 * have settled. Emulated once the extension's page is open: emulated before the navigation, Chrome forces
 * none of its colors (docs/testing/e2e-focus-rings.md)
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

const shoot = async (page: Page, screen: string, surface: string, theme: Theme, forced: boolean): Promise<void> => {
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `${screen}${forced ? '-forced-colors' : ''}-${surface}-${theme}.png`) });
};

/** Shoots the screen outside forced colors, then turns them on again */
const shootBothWays = async (page: Page, screen: string, surface: string, theme: Theme): Promise<void> => {
  await forcedColors(page, theme, false);
  await shoot(page, screen, surface, theme, false);
  await forcedColors(page, theme, true);
  await shoot(page, screen, surface, theme, true);
};

/** The nearest any pixel from `from` to `to` px out of `side`, at its middle, is to `color` */
const nearestOutside = (pixels: Pixels, box: Box, side: Side, from: number, to: number, color: string): number => {
  const read = atSide(pixels, box, side);
  return Math.min(...read.lanes.flatMap((lane) => read.across(from, to).map((at) => read.distance(lane, at, color))));
};

/** Scrolls `element` to the middle of its scroll box, clear of any fade at its ends */
const toMiddle = (element: Locator): Promise<void> =>
  element.evaluate((node) => {
    node.scrollIntoView({ block: 'center', inline: 'center' });
  });

/**
 * The Category sheet's 12 swatches in forced colors, `chosen` the one chosen: each with its color; the
 * chosen one aria-pressed, with a gap in Canvas around it then a ring in CanvasText, on its four sides;
 * every other one with its edge and no ring
 */
const expectSwatches = async (page: Page, sheet: Locator, chosen: string, palette: SystemColors, label: string): Promise<void> => {
  await holdForcedColors(page);
  await page.mouse.move(1, 1);
  await animationsDone(page);
  const swatches = PRESET_COLORS.map((preset) => ({ preset, locator: sheet.getByRole('button', { name: preset.name, exact: true }) }));
  const boxes = await Promise.all(swatches.map(({ locator }) => computedOf(locator)));
  const [left, top] = [Math.min(...boxes.map(({ box }) => box.left)), Math.min(...boxes.map(({ box }) => box.top))];
  const right = Math.max(...boxes.map(({ box }) => box.left + box.width));
  const bottom = Math.max(...boxes.map(({ box }) => box.top + box.height));
  const pixels = await pixelsOf(page, around({ left, top, width: right - left, height: bottom - top }));
  for (const { preset, locator } of swatches) {
    const name = `${label}, ${preset.name}`;
    const isChosen = preset.name === chosen;
    const computed = await expectColorKept(page, locator, { color: rgbOf(preset.value), label: name, chosen: isChosen }, palette, pixels);
    expect.soft(computed.pressed, `${name}: aria-pressed`).toBe(String(isChosen));
    const ring = Object.fromEntries(SIDES.map((side) => [side, nearestOutside(pixels, computed.box, side, 1.5, 5, palette.canvasText)]));
    const gap = Object.fromEntries(SIDES.map((side) => [side, nearestOutside(pixels, computed.box, side, 0.3, 2, palette.canvas)]));
    test.info().annotations.push({ type: 'swatch-mark', description: JSON.stringify({ label: name, isChosen, ring, gap }) });
    for (const side of SIDES) {
      if (isChosen) {
        expect.soft(ring[side], `${name}, chosen: its ring's ${side} side, in CanvasText ${palette.canvasText}`).toBeLessThanOrEqual(RING_TOLERANCE);
        expect.soft(gap[side], `${name}, chosen: the gap between it and its ring, ${side}, in Canvas ${palette.canvas}`).toBeLessThanOrEqual(RING_TOLERANCE);
      } else {
        expect.soft(ring[side], `${name}, not chosen: no ring on its ${side} side`).toBeGreaterThan(RING_TOLERANCE);
      }
    }
  }
};

test.describe('Forced colors: a Category color is drawn (My-Prompt-Manager-6iww)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`the Category sheet's 12 swatches, the chosen one marked, one with the keyboard, its preview, and the rows of Your Categories (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface);
        await new LibraryPage(page).expectPromptVisible('A Writing prompt');
        await forcedColors(page, theme, true);
        const palette = await systemColors(page);
        test.info().annotations.push({ type: 'palette', description: JSON.stringify(palette) });
        const where = `${surface.name}, ${theme} palette`;

        // Your Categories: each row's swatch
        const categories = new CategoryManagerPage(page);
        await categories.openFromLibrary();
        for (const category of CATEGORIES) {
          const swatch = categories.getRowSwatch(category.name);
          await toMiddle(swatch);
          await expectColorKept(page, swatch, { color: rgbOf(category.color ?? ''), label: `${category.name}'s row (${where})` }, palette);
        }
        await shootBothWays(page, 'category-rows', surface.name, theme);

        // The sheet opens on the first color no Category uses: Sky Blue, chosen
        await categories.openCreateSheet();
        const sheet = categories.getSheet();
        await forcedColors(page, theme, false);
        const preview = await computedOf(categories.getSheetPreview());
        await forcedColors(page, theme, true);
        await expectSwatches(page, sheet, 'Sky Blue', palette, `The sheet (${where})`);
        await expectColorKept(page, categories.getSheetPreview(), { color: preview.background, text: preview.color, content: true, label: `The sheet's preview (${where})` }, palette);
        await shootBothWays(page, 'category-sheet', surface.name, theme);

        // Slate, the color nearest a black Canvas, chosen with the mouse
        await categories.getColorSwatch('Slate').click();
        await expectSwatches(page, sheet, 'Slate', palette, `The sheet, Slate chosen (${where})`);
        await expectColorKept(page, categories.getSheetPreview(), { color: rgbOf('#475569'), content: true, label: `The sheet's preview, Slate (${where})` }, palette);
        await shootBothWays(page, 'category-sheet-slate', surface.name, theme);

        // Ocean Blue with the keyboard, Tab from the name: its ring, 2px wide 5px off it, in Highlight
        await categories.getSheetNameInput().focus();
        await page.keyboard.press('Tab');
        const oceanBlue = categories.getColorSwatch('Ocean Blue');
        await expect(oceanBlue).toBeFocused();
        await holdForcedColors(page);
        await page.mouse.move(1, 1);
        await animationsDone(page);
        const ring = await focusRingOf(oceanBlue);
        const sides = await ringSides(page, { ...ring, color: palette.highlightOnCanvas });
        test.info().annotations.push({ type: 'swatch-keyboard-ring', description: JSON.stringify({ where, ring, sides }) });
        expect.soft({ style: ring.style, width: ring.width, reach: ring.reach, color: ring.color }, `Ocean Blue with the keyboard (${where}): its ring`).toEqual({
          style: 'solid',
          width: 2,
          reach: 7,
          color: palette.highlight
        });
        for (const side of sides) {
          expect.soft(side.worst, `Ocean Blue with the keyboard (${where}): its ring's ${side.side} side, in Highlight over Canvas ${palette.highlightOnCanvas}`).toBeLessThanOrEqual(RING_TOLERANCE);
        }
        await shoot(page, 'category-sheet-keyboard', surface.name, theme, true);
      });

      test(`the Category dots of the Library filter, the editor's chips and a new Category's row (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface);
        const library = new LibraryPage(page);
        await library.expectPromptVisible('A Writing prompt');
        await forcedColors(page, theme, true);
        const palette = await systemColors(page);
        const where = `${surface.name}, ${theme} palette`;

        // The Library filter's Category pills, each brought into view
        const filter = page.getByRole('radiogroup', { name: 'Library filter' });
        for (const category of CATEGORIES) {
          const pill = filter.getByRole('radio', { name: category.name, exact: true });
          await toMiddle(pill);
          await expectColorKept(page, pill.getByTestId('category-dot'), { color: rgbOf(category.color ?? ''), label: `The ${category.name} pill's dot (${where})` }, palette);
        }
        await shootBothWays(page, 'filter-dots', surface.name, theme);

        // Research active, chosen with the mouse: its dot, the active pill's mark under it and its label
        const research = filter.getByRole('radio', { name: 'Research', exact: true });
        await research.click();
        await expect(research).toHaveAttribute('aria-checked', 'true');
        await research.blur();
        await forcedColors(page, theme, true);
        await expectColorKept(page, research.getByTestId('category-dot'), { color: rgbOf('#475569'), label: `The active Research pill's dot (${where})` }, palette);
        await shootBothWays(page, 'filter-dot-active', surface.name, theme);
        await filter.getByRole('radio', { name: 'All', exact: true }).click();

        // The editor of a new Prompt: Uncategorized chosen, each other chip with its dot
        await library.clickAddNewPrompt();
        const chips = page.getByRole('radiogroup', { name: 'Category' });
        await expect(chips).toBeVisible();
        await forcedColors(page, theme, true);
        for (const category of CATEGORIES) {
          const dot = chips.getByRole('radio', { name: category.name, exact: true }).locator('[style*="background-color"]');
          await expectColorKept(page, dot, { color: rgbOf(category.color ?? ''), label: `The ${category.name} chip's dot (${where})` }, palette);
        }
        await shootBothWays(page, 'chip-dots', surface.name, theme);

        // A new Category's row: its color, the dot of "Change color"
        await page.getByRole('button', { name: 'New category', exact: true }).click();
        const changeColor = page.getByRole('button', { name: /^Change color, now / });
        await expect(changeColor).toBeVisible();
        await forcedColors(page, theme, false);
        const newColor = await computedOf(changeColor.locator('[style*="background-color"]'));
        await forcedColors(page, theme, true);
        await expectColorKept(page, changeColor.locator('[style*="background-color"]'), { color: newColor.background, label: `A new Category's color (${where})` }, palette);
        await shootBothWays(page, 'new-category-dot', surface.name, theme);
      });

      test(`the empty Categories' starters (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { settings: { theme } });
        await open(page, extensionId, surface);
        const categories = new CategoryManagerPage(page);
        await categories.openFromLibrary();
        await expect(categories.getEmptyState()).toBeVisible();
        await forcedColors(page, theme, true);
        const palette = await systemColors(page);
        const where = `${surface.name}, ${theme} palette`;
        const starters = categories.getEmptyState().getByRole('button', { name: /^Create category / });
        await expect(starters).toHaveCount(4);
        for (const starter of await starters.all()) {
          const name = (await starter.getAttribute('aria-label')) ?? '';
          await forcedColors(page, theme, false);
          const dot = starter.locator('[style*="background-color"]');
          const { background } = await computedOf(dot);
          await forcedColors(page, theme, true);
          await expectColorKept(page, dot, { color: background, label: `${name}'s dot (${where})` }, palette);
        }
        await shootBothWays(page, 'starter-dots', surface.name, theme);
      });

      test(`the Welcome's Packs: each dot, and the check round of each selected one (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await storage.seed({ [WELCOME_KEY]: { status: 'pending', step: 2 }, settings: { ...DEFAULT_SETTINGS, theme } });
        await open(page, extensionId, surface);
        await expect(page.getByTestId('welcome')).toHaveAttribute('data-welcome-step', '2');
        await forcedColors(page, theme, true);
        const palette = await systemColors(page);
        const where = `${surface.name}, ${theme} palette`;
        const packs = page.getByRole('group', { name: 'Packs' });
        for (const pack of PACKS) {
          const toggle = packs.getByRole('button', { name: new RegExp(`^${pack.name} `) });
          await expect(toggle).toHaveAttribute('aria-pressed', String(pack.defaultSelected));
          await toMiddle(toggle);
          const marks = [{ what: 'dot', locator: toggle.locator('[data-pack-dot]'), content: false }];
          if (pack.defaultSelected) {
            marks.push({ what: 'check round', locator: toggle.locator('[data-pack-check]'), content: true });
          }
          for (const { what, locator, content } of marks) {
            await forcedColors(page, theme, false);
            const intended = await computedOf(locator);
            await forcedColors(page, theme, true);
            await expectColorKept(page, locator, { color: intended.background, text: content ? intended.color : undefined, content, label: `The ${pack.name} Pack's ${what} (${where})` }, palette);
          }
        }
        await toMiddle(packs.getByRole('button', { name: /^Product / }));
        await shootBothWays(page, 'pack-dots', surface.name, theme);
      });
    }

    test(`the Categories of the full-page Analytics view (${theme} palette)`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
      const now = Date.now();
      // Writing used three times, Research twice, Ideas once: three ranked Categories
      await seedUsageHistory(
        storage,
        CATEGORIES.flatMap((category, rank) =>
          Array.from({ length: 3 - rank }, (_, index) => createUsageEventSeed({ promptId: `prompt-${category.id}`, timestamp: now - (rank * 3 + index + 1) * 60_000, platform: 'claude' }))
        )
      );
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(`chrome-extension://${extensionId}/src/analytics.html`);
      const ranked = page.getByTestId('ranked-categories');
      await expect(ranked.getByTestId('ranked-row')).toHaveCount(3);
      await forcedColors(page, theme, true);
      const palette = await systemColors(page);
      for (const category of CATEGORIES) {
        const row = ranked.getByTestId('ranked-row').filter({ hasText: category.name });
        await expectColorKept(page, row.locator('[style*="background-color"]'), { color: rgbOf(category.color ?? ''), label: `${category.name}'s ranked row (analytics, ${theme} palette)` }, palette);
      }
      await toMiddle(ranked);
      await shootBothWays(page, 'analytics-category-dots', 'analytics', theme);
    });
  }
});
