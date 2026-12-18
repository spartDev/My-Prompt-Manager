/**
 * E2E: the Category row the Category sheet edits, in forced colors (My-Prompt-Manager-p4s1), on the built
 * extension, in Chrome's light and dark palettes (with the app's theme of the same name), in the popup
 * (400 x 500) and a side panel 320 x 600.
 *
 * While the sheet edits a Category, its row keeps a ring of the Category's color, seen behind the backdrop:
 * an inset box-shadow, 2px. Forced colors compute a box-shadow to none (Forced Colors in
 * docs/DESIGN_GUIDELINES.md), so a user in a contrast theme could not tell which Category the sheet edits.
 * There the row draws a 2px outline in CanvasText, a system color, kept, 2px inside its box, where the
 * shadow is (EDITED_ROW_FORCED_COLORS of src/components/CategoryManager.tsx).
 *
 * Work's row, scrolled to the top of the list, then clicked, is read with its sheet open, once the screen's
 * animations have ended. Scrolled: in the popup, 500px tall, the sheet covers the list's first rows where they
 * are at the opening, and a row it covers draws nothing to read. Eight Categories, so the list scrolls there.
 *
 * - outside forced colors, by its computed style: its shadow, `inset 0 0 0 2px` in Work's color, and no
 *   outline, as before; the other rows, neither;
 * - in forced colors, by its computed style: no shadow, its outline solid, 2px wide, 2px inside its box, in
 *   CanvasText; the other rows, none; the card in Canvas, so forced colors are in force;
 * - and from the pixels, its four sides whole by `ringSides` of tests/e2e/utils/focusRing.ts. The screen
 *   behind the sheet steps back (`.sheet-behind[data-stepped-back]`: scaled by 0.93, `brightness(0.96)`),
 *   under the backdrop, forced to Canvas at its alpha: the ring is drawn 1.86px wide, off the pixels, as a
 *   layer moved by a fraction of a pixel is, so it is read at the width and in the color it is drawn,
 *   CanvasText through the filter and the backdrop, as headed Chrome draws (`{ headless: false }`);
 * - and its contrast as drawn, against the row inside it, above what Highlight, the keyboard's color, would
 *   read there. The backdrop is Canvas at the alpha of the app's theme (`--background-color-backdrop`), 45% in
 *   the light theme and 70% in the dark one, and each palette is read with the theme of its name, as the
 *   default `system` theme pairs them. Behind the dark theme's backdrop no system color reaches 3:1
 *   (CanvasText reads 2.33:1 in the dark palette, 2.04:1 in the light one): the figures are in the annotation
 *   "edited row contrast" and, for the crossed pairings, in Forced Colors of docs/DESIGN_GUIDELINES.md.
 *
 * Screenshots in FORCED_COLORS_SCREENSHOTS (test-results/forced-colors when unset):
 * `edited-category-row-<surface>-<theme>.png` outside forced colors and
 * `edited-category-row-forced-colors-<surface>-<theme>.png` in them.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { getContrastRatio } from '../../../src/constants/colors';
import type { Category } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { animationsDone, type FocusRing, focusRingOf, pixelsOf, RING_TOLERANCE, ringSides } from '../utils/focusRing';
import { drawnOver, emulateForcedColors, holdForcedColors, systemColors } from '../utils/forcedColors';
import { seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.FORCED_COLORS_SCREENSHOTS ?? 'test-results/forced-colors';

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;
type Surface = (typeof SURFACES)[number];
type Theme = 'light' | 'dark';

const CATEGORIES: Category[] = [
  { id: 'work', name: 'Work', color: '#2563EB' },
  { id: 'writing', name: 'Writing', color: '#9333EA' },
  { id: 'research', name: 'Research', color: '#0F766E' },
  { id: 'travel', name: 'Travel', color: '#DB2777' },
  { id: 'health', name: 'Health', color: '#10B981' },
  { id: 'finance', name: 'Finance', color: '#D97706' },
  { id: 'recipes', name: 'Recipes', color: '#DC2626' },
  { id: 'ideas', name: 'Ideas', color: '#4F46E5' }
];
/** Work's color as Chrome computes it */
const WORK = 'rgb(37, 99, 235)';

const open = async (page: Page, extensionId: string, surface: Surface, theme: Theme): Promise<void> => {
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
  await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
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

const shoot = async (page: Page, surface: Surface, theme: Theme, forced: boolean): Promise<void> => {
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `edited-category-row${forced ? '-forced-colors' : ''}-${surface.name}-${theme}.png`) });
};

const rowOf = (page: Page, name: string): Locator => page.getByRole('button', { name: `Edit category ${name}`, exact: true });

/** What the row draws around itself, as Chrome computes it */
const ringStyleOf = (row: Locator) =>
  row.evaluate((element) => {
    const style = getComputedStyle(element);
    return { boxShadow: style.boxShadow, outlineStyle: style.outlineStyle, outlineWidth: style.outlineWidth, outlineOffset: style.outlineOffset, outlineColor: style.outlineColor };
  });

/**
 * How the screen behind the sheet, and the backdrop over it, change what the row draws: the screen's scale
 * and brightness (`.sheet-behind[data-stepped-back]`), and the backdrop's color as it ends its entrance
 */
const behindTheSheet = (row: Locator) =>
  row.evaluate((element) => {
    const screen = element.closest('.sheet-behind');
    if (!screen) {
      throw new Error('The row is not in the screen behind the sheet');
    }
    const { transform, filter } = getComputedStyle(screen);
    const scale = transform === 'none' ? 1 : new DOMMatrixReadOnly(transform).a;
    const brightness = /brightness\(([\d.]+)\)/.exec(filter);
    const backdrop = document.querySelector('[data-testid="category-sheet-backdrop"]');
    if (!backdrop) {
      throw new Error('No backdrop');
    }
    const backdropStyle = getComputedStyle(backdrop);
    return { scale, brightness: brightness ? Number(brightness[1]) : 1, backdrop: backdropStyle.backgroundColor, backdropOpacity: Number(backdropStyle.opacity) };
  });

/** `color`, "rgb(r, g, b)", through a brightness filter */
const brightened = (color: string, brightness: number): string => {
  const channels = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(color);
  if (!channels) {
    throw new Error(`Not an rgb() color: ${color}`);
  }
  return `rgb(${[channels[1], channels[2], channels[3]].map((channel) => String(Math.min(255, Math.round(Number(channel) * brightness)))).join(', ')})`;
};

/** `color` with its alpha times `opacity`, "rgba(r, g, b, a)" */
const faded = (color: string, opacity: number): string => {
  const parts = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?/.exec(color);
  if (!parts) {
    throw new Error(`Not an rgb() color: ${color}`);
  }
  const alpha = (parts[4] === undefined ? 1 : Number(parts[4])) * opacity;
  return `rgba(${parts[1]}, ${parts[2]}, ${parts[3]}, ${String(alpha)})`;
};

/** "rgb(r, g, b)" as "#RRGGBB" */
const hexOf = (color: string): string => {
  const channels = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(color);
  if (!channels) {
    throw new Error(`Not an rgb() color: ${color}`);
  }
  return `#${[channels[1], channels[2], channels[3]].map((channel) => Number(channel).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
};

/** A ring drawn in a layer scaled by `scale`: as wide, and its corners as round, as it is drawn */
const scaledRing = (ring: FocusRing, scale: number): FocusRing => ({
  ...ring,
  width: ring.width * scale,
  reach: ring.reach * scale,
  radius: ring.radius * scale,
  ...(ring.corners ? { corners: ring.corners.map((corner) => corner * scale) as FocusRing['corners'] } : {})
});

test.describe('The Category row the sheet edits keeps its ring in forced colors', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`Work's row, its sheet open: its shadow outside forced colors, a 2px outline in CanvasText whole on its four sides in them (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface, theme);
        await page.getByTestId('tab-categories').click();
        await expect(page.getByTestId('category-row')).toHaveCount(CATEGORIES.length + 1);
        const where = `${surface.name}, ${theme} palette`;
        const work = rowOf(page, 'Work');
        const others = [rowOf(page, 'Writing'), rowOf(page, 'Research')];

        // At the top of the list, where the sheet leaves it in view: scrolled once Categories have entered, and
        // still there two frames later (scrolled while the Section entered, the list was back at its top)
        await animationsDone(page);
        const offsetInList = (): Promise<number | null> => work.evaluate((element) => {
          const list = element.closest('[data-scroll-container]');
          return list ? Math.round(element.getBoundingClientRect().top - list.getBoundingClientRect().top) : null;
        });
        await work.evaluate((element) => { element.scrollIntoView({ block: 'start' }); });
        await page.evaluate(() => new Promise<void>((done) => { requestAnimationFrame(() => { requestAnimationFrame(() => { done(); }); }); }));
        expect(await offsetInList(), `Work's row at the top of the list (${where})`).toBe(0);
        await work.click();
        const sheet = page.getByRole('dialog', { name: 'Edit category', exact: true });
        await expect(sheet).toBeVisible();
        await page.mouse.move(1, 1);
        await animationsDone(page);
        const [rowBox, sheetBox] = [await work.boundingBox(), await sheet.boundingBox()];
        expect(rowBox && sheetBox && rowBox.y + rowBox.height < sheetBox.y, `Work's row above the sheet, in view (${where}): ${JSON.stringify({ rowBox, sheetBox })}`).toBe(true);

        // Outside forced colors: the shadow in Work's color, as before, and no outline
        const outside = await ringStyleOf(work);
        test.info().annotations.push({ type: 'outside forced colors', description: JSON.stringify({ where, outside }) });
        expect.soft({ boxShadow: outside.boxShadow, outlineStyle: outside.outlineStyle }, `Work's row outside forced colors (${where})`).toEqual({
          boxShadow: `${WORK} 0px 0px 0px 2px inset`,
          outlineStyle: 'none'
        });
        for (const other of others) {
          expect.soft(await ringStyleOf(other), `${await other.getAttribute('aria-label') ?? 'a row'}, not edited (${where})`).toMatchObject({ boxShadow: 'none', outlineStyle: 'none' });
        }
        await shoot(page, surface, theme, false);

        // In forced colors: the outline in CanvasText, where the shadow was. Emulated once the page is open, the
        // list scrolled and the sheet open, and held again before each read (My-Prompt-Manager-bmrk): Chrome
        // can take the page back out of them now and then
        await forcedColors(page, theme, true);
        const palette = await systemColors(page);
        test.info().annotations.push({ type: 'palette', description: JSON.stringify(palette) });
        const card = await page.getByRole('region', { name: 'Your Categories' }).evaluate((element) => getComputedStyle(element).backgroundColor);
        expect(card, `the card (${where}): forced colors in force`).toBe(palette.canvas);

        await holdForcedColors(page);
        const forced = await ringStyleOf(work);
        test.info().annotations.push({ type: 'in forced colors', description: JSON.stringify({ where, forced }) });
        expect.soft(forced, `Work's row in forced colors (${where})`).toEqual({
          boxShadow: 'none',
          outlineStyle: 'solid',
          outlineWidth: '2px',
          outlineOffset: '-2px',
          outlineColor: palette.canvasText
        });
        for (const other of others) {
          expect.soft(await ringStyleOf(other), `${await other.getAttribute('aria-label') ?? 'a row'}, not edited, in forced colors (${where})`).toMatchObject({ boxShadow: 'none', outlineStyle: 'none' });
        }

        // From the pixels: the ring as the stepped-back screen and the backdrop draw it
        await holdForcedColors(page);
        const behind = await behindTheSheet(work);
        const color = drawnOver(faded(behind.backdrop, behind.backdropOpacity), brightened(palette.canvasText, behind.brightness));
        const ring = scaledRing(await focusRingOf(work, { width: 2, offset: -2 }), behind.scale);
        const sides = await ringSides(page, { ...ring, color }, { headless: false });
        test.info().annotations.push({ type: 'edited row ring', description: JSON.stringify({ where, behind, color, ring, sides }) });
        for (const side of sides) {
          expect.soft(side.worst, `Work's row in forced colors (${where}): its ring's ${side.side} side, drawn in ${color}`).toBeLessThanOrEqual(RING_TOLERANCE);
        }
        // Its contrast as drawn, against the row inside it (outside it, the card's border and a divider are
        // in CanvasText too): the pixel of its top side nearest its color, at the row's middle, and the row
        // 3px below the ring, where nothing else is drawn
        const middle = (ring.left + ring.right) / 2;
        const pixels = await pixelsOf(page, { x: middle - 1, y: ring.top, width: 2, height: ring.width + 4 });
        const band = [ring.top + 0.5, ring.top + 1.5];
        const drawnRing = band.reduce((nearest, y) => (pixels.distance(middle, y, color) < pixels.distance(middle, nearest, color) ? y : nearest));
        const [ringPixel, inside] = [pixels.colorAt(middle, drawnRing), pixels.colorAt(middle, ring.top + ring.width + 3)];
        const contrast = ringPixel && inside ? getContrastRatio(ringPixel, inside) : 0;
        // What Highlight, the keyboard's color, would read there instead, from the same backdrop and filter
        const highlight = hexOf(drawnOver(faded(behind.backdrop, behind.backdropOpacity), brightened(palette.highlightOnCanvas, behind.brightness)));
        const highlightContrast = inside ? getContrastRatio(highlight, inside) : 0;
        test.info().annotations.push({ type: 'edited row contrast', description: JSON.stringify({ where, ring: ringPixel, inside, contrast, highlight, highlightContrast }) });
        expect.soft(contrast, `Work's row in forced colors (${where}): its ring ${String(ringPixel)} against the row ${String(inside)}, above Highlight's ${highlight}`).toBeGreaterThan(highlightContrast);
        await holdForcedColors(page);
        await shoot(page, surface, theme, true);
      });
    }
  }
});
