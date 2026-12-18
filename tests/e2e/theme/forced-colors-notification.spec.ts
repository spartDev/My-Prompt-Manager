/**
 * E2E: the Notification's pill in forced colors (My-Prompt-Manager-3l5a), on the built extension, in
 * Chrome's light and dark palettes (with the app's theme of the same name): the Notification of a Category
 * deleted, with Undo, over the Categories Section. In the popup (400 x 500) and a side panel 400 x 600 it
 * floats over the Section header's text (in the side panel moved left, off the close button); in a side
 * panel 320 x 600 it is in the room the Section makes under its header, laid out whole
 * (My-Prompt-Manager-dmoc).
 *
 * The pill is drawn by its fill, bg-inverse, and its shadow, shadow-toast, alone. Forced colors force the
 * fill to Canvas and drop the shadow (Forced Colors in docs/DESIGN_GUIDELINES.md), so it drew no shape,
 * and its text lay over the header's text with nothing between them. It draws a 1px edge in CanvasText
 * inside its box (NOTIFICATION_FORCED_COLORS of src/theme/forcedColors.ts): its outline computes 1px solid
 * CanvasText offset by -1px, and edgeAsDrawn (tests/e2e/utils/forcedColors.ts) reads its four sides from
 * the pixels, EDGE_INK or more at each point, CURVE_EDGE_INK on a side that is all curve (a round end of a
 * pill one line high). The header's text beside the pill can only add ink to a point read, never take it
 * away: with no edge, each side still has points that read blank.
 *
 * Outside forced colors nothing changes: the pill computes no outline and no border, its fill
 * bg-inverse's and its shadow drawn. Each surface is shot outside forced colors and in them, in
 * FORCED_COLORS_SCREENSHOTS (test-results/forced-colors when unset): notification-<surface>-<theme>.png
 * outside them, notification-forced-colors-<surface>-<theme>.png in them.
 *
 * The Notification of a Category deleted lasts 6 s: the page's clock is installed before it opens and its
 * timers stopped while the pill is read (stopPageTimers). Forced colors are emulated once the page is open
 * and held before each read (holdForcedColors, My-Prompt-Manager-bmrk).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import type { Category, Prompt } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { CategoryManagerPage } from '../pages/CategoryManagerPage';
import { LibraryPage } from '../pages/LibraryPage';
import { animationsDone } from '../utils/focusRing';
import type { EdgeSide } from '../utils/forcedColors';
import { edgeAsDrawn, emulateForcedColors, systemColors } from '../utils/forcedColors';
import { stopPageTimers } from '../utils/pageClock';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.FORCED_COLORS_SCREENSHOTS ?? 'test-results/forced-colors';

type Theme = 'light' | 'dark';

/**
 * The popup, and the side panel at a width where the pill floats over the header and at its narrowest,
 * where it is in the Section's room under the header (`floats`)
 */
const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500, floats: true },
  { name: 'sidepanel-400', file: 'sidepanel', width: 400, height: 600, floats: true },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600, floats: false }
] as const;

type Surface = (typeof SURFACES)[number];

/** The least ink of a 1px edge at each point read (edgeAsDrawn): about 1 drawn whole, 0 with none */
const EDGE_INK = 0.75;

/**
 * The least ink of a 1px edge on a side that is all curve, read at its middle alone: a round end of a pill
 * one line high. Chrome antialiases the curve there; 0 with none (forced-colors-analytics-shapes.spec.ts
 * reads the chart tooltip's round ends so)
 */
const CURVE_EDGE_INK = 0.6;

/** The least ink a side reads: CURVE_EDGE_INK on one that is all curve (read at one point), EDGE_INK otherwise */
const leastInk = (side: EdgeSide): number => (side.samples === 1 ? CURVE_EDGE_INK : EDGE_INK);

const CATEGORIES: Category[] = [{ id: 'writing', name: 'Writing', color: '#2563EB' }];
const PROMPTS: Prompt[] = [createPromptSeed({ id: 'draft-email', title: 'Draft email', content: 'Write a short email', category: 'Writing' })];

const open = async (page: Page, extensionId: string, surface: Surface): Promise<void> => {
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
};

/**
 * Forced colors on, held (emulateForcedColors), or off, in the palette of `theme`, once the page's colors
 * and animations have settled, the pointer away. Emulated once the extension's page is open: emulated
 * before the navigation, Chrome forces none of its colors (docs/testing/e2e-focus-rings.md)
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
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `notification${forced ? '-forced-colors' : ''}-${surface.name}-${theme}.png`) });
};

/** The pill as Chrome computes it */
const lookOf = (pill: Locator) =>
  pill.evaluate((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return {
      box: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      outline: `${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor} ${style.outlineOffset}`,
      outlineStyle: style.outlineStyle,
      borderWidth: parseFloat(style.borderTopWidth),
      background: style.backgroundColor,
      shadow: style.boxShadow,
      /** bg-inverse where the pill is, "#1d1530" */
      inverse: style.getPropertyValue('--background-color-inverse').trim()
    };
  });

/** "#1d1530" as Chrome computes it, "rgb(29, 21, 48)" */
const rgbOfHex = (hex: string): string => {
  const parts = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex);
  if (!parts) {
    throw new Error(`Not a #rrggbb color: ${hex}`);
  }
  return `rgb(${[parts[1], parts[2], parts[3]].map((channel) => String(parseInt(channel, 16))).join(', ')})`;
};

/**
 * Where the pill is, as `surface` places it: floating, out of the Section's room, over the Section
 * header (their boxes meet); or in the Section's room under the header
 */
const expectPlaced = async (page: Page, pill: Locator, surface: Surface, label: string): Promise<void> => {
  const inRoom = page.getByTestId('section-notification').getByTestId('toast');
  if (!surface.floats) {
    await expect(inRoom, `${label}: in the Section's room under its header`).toHaveCount(1);
    return;
  }
  await expect(inRoom, `${label}: floating, not in the Section's room`).toHaveCount(0);
  const header = page.locator('header').filter({ has: page.getByRole('heading', { level: 1, name: 'Categories' }) });
  const [pillBox, headerBox] = await Promise.all([pill.boundingBox(), header.boundingBox()]);
  if (!pillBox || !headerBox) {
    throw new Error(`${label}: the pill or the Section header has no box`);
  }
  const across = Math.min(pillBox.x + pillBox.width, headerBox.x + headerBox.width) - Math.max(pillBox.x, headerBox.x);
  const down = Math.min(pillBox.y + pillBox.height, headerBox.y + headerBox.height) - Math.max(pillBox.y, headerBox.y);
  expect(Math.min(across, down), `${label}: over the Section header, pill ${JSON.stringify(pillBox)}, header ${JSON.stringify(headerBox)}`).toBeGreaterThan(0);
};

test.describe("Forced colors: the Notification's pill shows an edge (My-Prompt-Manager-3l5a)", () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`the Notification of a Category deleted, over the Categories Section (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        const label = `The Notification (${surface.name}, ${theme} palette)`;
        await page.clock.install();
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface);
        await new LibraryPage(page).expectPromptVisible('Draft email');

        // A Category deleted: its Notification, with Undo, its time stopped while it is read
        const categories = new CategoryManagerPage(page);
        await categories.openFromLibrary();
        await categories.openEditSheet('Writing');
        await categories.getSheetDeleteButton().click();
        await categories.expectSheetClosed();
        const pill = categories.getNotification();
        await expect(pill.getByRole('button', { name: 'Undo', exact: true })).toBeVisible();
        await stopPageTimers(page);
        await expectPlaced(page, pill, surface, label);

        // Outside forced colors, as before: no outline, no border, its fill bg-inverse's, its shadow drawn
        await forcedColors(page, theme, false);
        const unforced = await lookOf(pill);
        test.info().annotations.push({ type: 'unforced', description: JSON.stringify({ label, ...unforced }) });
        expect.soft(unforced.outlineStyle, `${label} outside forced colors: no outline`).toBe('none');
        // Tailwind's preflight gives every element a solid border 0px wide
        expect.soft(unforced.borderWidth, `${label} outside forced colors: no border`).toBe(0);
        expect.soft(unforced.background, `${label} outside forced colors: its fill, bg-inverse`).toBe(rgbOfHex(unforced.inverse));
        expect.soft(unforced.shadow, `${label} outside forced colors: its shadow, shadow-toast`).not.toBe('none');
        await shoot(page, surface, theme, false);

        // In forced colors: its fill Canvas, no shadow, and a 1px edge in CanvasText inside its box, on its four sides
        await forcedColors(page, theme, true);
        // Read right after the palette, which holds forced colors first (systemColors)
        const palette = await systemColors(page);
        const forced = await lookOf(pill);
        const sides = await edgeAsDrawn(page, pill, { color: palette.canvasText, surface: palette.canvas });
        test.info().annotations.push({ type: 'edge', description: JSON.stringify({ label, palette, ...forced, sides }) });
        expect.soft(forced.background, `${label}: its fill, forced to Canvas`).toBe(palette.canvas);
        expect.soft(forced.shadow, `${label}: its shadow, dropped`).toBe('none');
        expect.soft(forced.outline, `${label}: its edge, 1px solid CanvasText inside its box`).toBe(`1px solid ${palette.canvasText} -1px`);
        for (const side of sides) {
          expect.soft(side.least, `${label}: its edge's ${side.side} side, in CanvasText ${palette.canvasText} on Canvas ${palette.canvas}`).toBeGreaterThanOrEqual(leastInk(side));
        }
        await shoot(page, surface, theme, true);
      });
    }
  }
});
