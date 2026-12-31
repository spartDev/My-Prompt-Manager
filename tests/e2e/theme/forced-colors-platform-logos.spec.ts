/**
 * E2E: the Platform logos in forced colors (My-Prompt-Manager-nrxd), on the built extension, in Chrome's
 * light and dark palettes (with the app's theme of the same name), the popup (400 x 500) and a side panel
 * 320 x 600: Settings' AI sites, every Platform of SUPPORTED_PLATFORMS switched on, then all off. The logos
 * are those of the rows Settings shows, one for each Platform with the ones linked to it, so a Platform added
 * is read too, and one with no row fails the count.
 *
 * A logo is an `<svg>`, which keeps the colors it sets, on a round of its brand color. Forced colors forced
 * the round to Canvas under it: ChatGPT's black was lost on the dark palette, an empty circle, Perplexity's
 * white not drawn at all on the light one, and Claude's, Mistral's and Copilot's faint there. The round now
 * keeps its brand color, inside a 1px edge in CanvasText (PLATFORM_LOGO_FORCED_COLORS of
 * src/theme/forcedColors.ts), so for each logo, in forced colors:
 * - its ink, the pixels of its drawing that stand out from its round by INK_CONTRAST or more, is LEAST_INK
 *   pixels or more (0 for ChatGPT's in the dark palette, and for Claude's and Perplexity's in the light
 *   one, before);
 * - its edge is drawn in CanvasText on each side;
 * - switched on, it is drawn as outside forced colors, pixel by pixel, inside its edge;
 * - switched off, it is grey as outside them, but at full strength: at the half strength it takes there,
 *   on white, Claude's stands out by 1.69:1 at most, and Perplexity's by 1.91:1.
 *
 * Forced colors are emulated once the page is open and held before each read (holdForcedColors,
 * My-Prompt-Manager-bmrk). Screenshots outside them and in them, `platform-logos-<on|off>-<surface>-<theme>.png`
 * and `platform-logos-<on|off>-forced-colors-<surface>-<theme>.png`, in FORCED_COLORS_SCREENSHOTS
 * (test-results/forced-colors when unset).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { getLinkedPlatformHostnames, SUPPORTED_PLATFORMS } from '../../../src/config/platforms';
import { getContrastRatio } from '../../../src/constants/colors';
import { expect, test } from '../fixtures/extension';
import { SettingsPage } from '../pages/SettingsPage';
import type { Pixels } from '../utils/focusRing';
import { animationsDone, pixelsOf, RING_TOLERANCE } from '../utils/focusRing';
import { distance, emulateForcedColors, holdForcedColors, systemColors } from '../utils/forcedColors';
import type { Box, Computed } from '../utils/forcedColorsFill';
import { around, computedOf, drawsNoShadow, edgeDrawn, FILL_TOLERANCE, rgbOf, SIDES } from '../utils/forcedColorsFill';
import { seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.FORCED_COLORS_SCREENSHOTS ?? 'test-results/forced-colors';

const SURFACES = [
  { name: 'popup', width: 400, height: 500 },
  { name: 'sidepanel', width: 320, height: 600 }
] as const;

const HOSTNAMES = Object.values(SUPPORTED_PLATFORMS).map(({ hostname }) => hostname);

/** The rows of Settings' AI sites: one for each Platform with the ones linked to it (Copilot and M365 Copilot) */
const ROWS = new Set(HOSTNAMES.map((hostname) => getLinkedPlatformHostnames(hostname).sort().join(' '))).size;

/** Half the side of a logo's drawing, 18px square in the middle of its round */
const DRAWING = 9;

/** From the middle of the round to a pixel of it alone: past the drawing, short of the round's 1px edge */
const ROUND_ALONE = 12;

/**
 * What tells a pixel of a drawing from its round: 1.5:1, as a thin stroke is antialiased over two pixels at
 * 18px (Perplexity's, white on teal: 72 pixels at 1.5:1, 26 at 2:1)
 */
const INK_CONTRAST = 1.5;

/** The least pixels of ink of a logo recognised: 72 to 111 on their brand colors, 56 to 108 greyed */
const LEAST_INK = 40;

interface LogoAsDrawn {
  computed: Computed;
  opacity: string;
  filter: string;
  pixels: Pixels;
  /** The color its round is drawn in, "#RRGGBB" */
  round: string;
  /** The pixels of its drawing INK_CONTRAST or more from its round, and the highest contrast of one */
  ink: { pixels: number; highest: number };
}

const middleOf = (box: Box): { x: number; y: number } => ({ x: box.left + box.width / 2, y: box.top + box.height / 2 });

/** The middles of the pixels of a square `half` px to each side of the middle of `box` */
const pixelsAround = (box: Box, half: number): { x: number; y: number }[] => {
  const middle = middleOf(box);
  const centers: { x: number; y: number }[] = [];
  for (let y = Math.floor(middle.y - half) + 0.5; y < middle.y + half; y++) {
    for (let x = Math.floor(middle.x - half) + 0.5; x < middle.x + half; x++) {
      centers.push({ x, y });
    }
  }
  return centers;
};

const logoOf = (page: Page, name: string): Locator =>
  page
    .getByTestId('site-row')
    .filter({ has: page.getByRole('switch', { name, exact: true }) })
    .getByTestId('site-logo');

/** A logo as Chrome computes it and draws it, scrolled to the middle of Settings */
const readLogo = async (page: Page, logo: Locator): Promise<LogoAsDrawn> => {
  await logo.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
  await animationsDone(page);
  const computed = await computedOf(logo);
  const { opacity, filter } = await logo.evaluate((element) => {
    const style = getComputedStyle(element);
    return { opacity: style.opacity, filter: style.filter };
  });
  const pixels = await pixelsOf(page, around(computed.box));
  const middle = middleOf(computed.box);
  const round = pixels.colorAt(middle.x, middle.y - ROUND_ALONE);
  if (round === null) {
    throw new Error(`The logo's round was not read: ${JSON.stringify(computed.box)}`);
  }
  const contrasts = pixelsAround(computed.box, DRAWING).map(({ x, y }) => getContrastRatio(pixels.colorAt(x, y) ?? round, round));
  return {
    computed,
    opacity,
    filter,
    pixels,
    round,
    ink: { pixels: contrasts.filter((ratio) => ratio >= INK_CONTRAST).length, highest: Math.max(...contrasts) }
  };
};

/** The share of the pixels inside a logo's edge drawn alike in two reads of it, within FILL_TOLERANCE */
const drawnAlike = (one: LogoAsDrawn, other: LogoAsDrawn): number => {
  const [from, to] = [middleOf(one.computed.box), middleOf(other.computed.box)];
  const inside = pixelsAround(one.computed.box, ROUND_ALONE).filter(({ x, y }) => Math.hypot(x - from.x, y - from.y) <= ROUND_ALONE);
  const alike = inside.filter(({ x, y }) => {
    const color = other.pixels.colorAt(x - from.x + to.x, y - from.y + to.y);
    return color !== null && one.pixels.distance(x, y, rgbOf(color)) <= FILL_TOLERANCE;
  });
  return alike.length / inside.length;
};

test.describe('Forced colors: each Platform logo is drawn on its brand color (My-Prompt-Manager-nrxd)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      for (const on of [true, false]) {
        const state = on ? 'on' : 'off';
        test(`Settings' AI sites, every Platform ${state} (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
          await seedLibrary(storage, { settings: { theme } });
          await storage.seed({ promptLibrarySettings: { platformChoices: Object.fromEntries(HOSTNAMES.map((hostname) => [hostname, on])), customSites: [] } });
          await page.setViewportSize({ width: surface.width, height: surface.height });
          await page.goto(`chrome-extension://${extensionId}/src/${surface.name}.html`);
          await new SettingsPage(page).openFromLibrary();
          const rows = page.getByTestId('site-row');
          await expect(rows, 'a row for each Platform, linked ones together').toHaveCount(ROWS);
          // The Platforms' names, not those of the hosts to grant under Copilot's row, which have no logo
          const names = await rows.locator('span[id]:not([data-testid="host-grants"] *)').allTextContents();
          expect(names).toHaveLength(ROWS);
          for (const name of names) {
            await expect(page.getByRole('switch', { name, exact: true })).toHaveAttribute('aria-checked', String(on));
          }
          const shoot = async (forced: boolean): Promise<void> => {
            await page.getByRole('region', { name: 'AI sites' }).evaluate((element) => { element.scrollIntoView({ block: 'start' }); });
            await animationsDone(page);
            await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `platform-logos-${state}${forced ? '-forced-colors' : ''}-${surface.name}-${theme}.png`) });
          };

          // Outside forced colors, as before: an off logo greyed and dimmed
          await page.emulateMedia({ forcedColors: 'none', colorScheme: theme });
          await page.mouse.move(1, 1);
          const outside = new Map<string, LogoAsDrawn>();
          for (const name of names) {
            const logo = await readLogo(page, logoOf(page, name));
            outside.set(name, logo);
            expect.soft(logo.opacity, `${name}, ${state}, outside forced colors: its strength`).toBe(on ? '1' : '0.5');
          }
          await shoot(false);

          await emulateForcedColors(page, theme);
          const palette = await systemColors(page);
          for (const name of names) {
            const label = `${name}'s logo, ${state} (${surface.name}, ${theme} palette)`;
            await holdForcedColors(page);
            const logo = await readLogo(page, logoOf(page, name));
            const { computed, round, ink } = logo;
            // A round close to CanvasText (Copilot's, greyed, #111111 on white) is drawn as one with its edge,
            // so the ink of the two is read from Canvas alone
            const fill = distance(rgbOf(round), palette.canvasText) <= RING_TOLERANCE ? palette.canvas : round;
            const sides = Object.fromEntries(SIDES.map((side) => [side, edgeDrawn(logo.pixels, computed.box, side, { edge: palette.canvasText, fill, surface: palette.canvas })]));
            const before = outside.get(name);
            const alike = before ? drawnAlike(before, logo) : 0;
            test.info().annotations.push({ type: 'logo', description: JSON.stringify({ label, computed, opacity: logo.opacity, round, ink, sides, alike }) });

            expect.soft(ink.pixels, `${label}: the pixels of its drawing ${String(INK_CONTRAST)}:1 or more from its round ${round}`).toBeGreaterThanOrEqual(LEAST_INK);
            expect.soft(computed.background, `${label}: its round, in its brand color`).toBe(before?.computed.background);
            expect.soft(computed.border, `${label}: its edge, 1px in CanvasText`).toBe(`1px solid ${palette.canvasText}`);
            expect.soft(drawsNoShadow(computed.shadow), `${label}: no shadow, as forced colors draw none (${computed.shadow})`).toBe(true);
            for (const side of SIDES) {
              expect.soft(sides[side], `${label}: its edge's ${side} side, in CanvasText ${palette.canvasText}`).toBe(true);
            }
            expect.soft(logo.opacity, `${label}: at full strength`).toBe('1');
            if (on) {
              expect.soft(alike, `${label}: the share of its pixels drawn as outside forced colors, inside its edge`).toBeGreaterThanOrEqual(0.99);
            } else {
              expect.soft(logo.filter, `${label}: grey, as outside forced colors`).toBe('grayscale(1)');
            }
          }
          await shoot(true);
        });
      }
    }
  }
});
