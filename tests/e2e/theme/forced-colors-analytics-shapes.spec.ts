/**
 * E2E: the shapes of Analytics drawn by their fill alone, in forced colors (My-Prompt-Manager-ubgi), on the
 * built extension, in Chrome's light and dark palettes (with the app's theme of the same name): the
 * Analytics tab in the popup (400 x 500) and a side panel 320 x 600, and the full-page view at 1280 x 900.
 *
 * Forced colors force every color of an HTML element to the user's palette but a system color the page
 * sets, and drop its shadow (Forced Colors in docs/DESIGN_GUIDELINES.md). A shape of Analytics drawn by its
 * fill alone, a token's, had that fill forced to Canvas there and drew nothing. Each is read by its
 * computed style and from the pixels:
 *
 * - a 1px edge in CanvasText inside its box (FILL_EDGE_FORCED_COLORS of src/theme/forcedColors.ts): the
 *   hero, Prompts used, in the tab and the full-page view; the empty Analytics' hero; the chart tooltip,
 *   over a pill of Daily use and one of Time of day hovered; each ranked row's rank round past the first,
 *   in Most used, the Platforms and the Categories; the loading placeholder, the reads of the usage
 *   history held (holdTheUsageReads) and its pulse taken off, so it is drawn at full strength
 *   (stopThePulse); and 'Chart unavailable' (My-Prompt-Manager-gksu), in Daily use's card, its render
 *   made to throw (refuseTheDayLabels), in the full-page view at 1280 x 900 and at the popup's 400 x 500;
 *   and the Clear history dialog's panel in the Analytics tab (My-Prompt-Manager-bvm1): open, the keyboard
 *   on Cancel; then with the focus on the panel itself, from a click on its text, where the panel clears
 *   its outline (focus:outline-none); then while the history is cleared, the write of the usage history
 *   held (holdTheUsageWrites), Clearing... keeping the keyboard and Cancel waiting with it. Its trash
 *   glyph, whose round's fill is forced to Canvas, is drawn in CanvasText (expectTrashGlyph).
 *   Its outline computes 1px solid CanvasText offset by -1px, and edgeAsDrawn
 *   (tests/e2e/utils/forcedColors.ts) reads its four sides, EDGE_INK or more at each point, CURVE_EDGE_INK
 *   on a side that is all curve;
 * - the first rank round's edge, 2px wide (TOP_RANK_FORCED_COLORS): its outline computes 2px solid
 *   CanvasText offset by -2px, each side TOP_EDGE_INK or more, where every other round reads ONE_EDGE_INK
 *   at most, so it is told apart from them, as its fill tells it outside forced colors;
 * - the band behind a hovered pill of Daily use and of Time of day (CHART_BAND_FORCED_COLORS): its outline
 *   computes 1px solid CanvasText offset by 1px, and its edge, read on the box 2px past the band's
 *   (bandEdgeOf), is EDGE_INK or more at each point of its four sides (CURVE_EDGE_INK on a side all curve,
 *   Daily use's top and bottom), but where the tooltip lies over it (expectHoveredColumn). Every pill of
 *   the chart lies CLEAR_OF_TOOLTIP px or more from the tooltip, so nothing but the band lies within a
 *   pixel of it: Daily use's pill hovered is a day with no use among days with none, Time of day's is
 *   Evening, whose tooltip is centred over it;
 * - the bar of each of the empty Analytics' two ghost tiles (GHOST_BAR_FORCED_COLORS): a dashed border in
 *   CanvasText, read along its top and its bottom as DASHES or more runs of ink, each after a blank pixel
 *   (dashesOf: none with no edge, one with a solid edge or a fill), and the middle of the bar blank: an
 *   edge, not a fill.
 *
 * Outside forced colors nothing changes: each computes no outline and no border, and its fill is its
 * token's (the band's while hovered); the Clear history dialog's panel computes the border of the other
 * dialogs, 1px solid in border-default, which it carries outside forced colors too (expectPanelUnforced,
 * My-Prompt-Manager-dwg7). Every screen is shot outside forced colors and in them, forced colors
 * turned off just before its first shot (paletteOf turns them on before the first screen), in
 * FORCED_COLORS_SCREENSHOTS (test-results/forced-colors when unset): analytics-shapes-<screen>-<surface>-<theme>.png
 * outside them, analytics-shapes-<screen>-forced-colors-<surface>-<theme>.png in them.
 *
 * Forced colors are emulated and held by emulateForcedColors, and held again before each read
 * (holdForcedColors), the hovered read after each hover: Chrome can take an extension's page out of them
 * while the media query still matches (My-Prompt-Manager-bmrk).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import type { Category } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { AnalyticsPage } from '../pages/AnalyticsPage';
import type { Pixels } from '../utils/focusRing';
import { animationsDone, pixelsOf } from '../utils/focusRing';
import type { EdgeSide, SystemColors } from '../utils/forcedColors';
import { distance, edgeAsDrawn, emulateForcedColors, holdForcedColors, systemColors } from '../utils/forcedColors';
import { readWhileHovering } from '../utils/hover';
import { createPromptSeed, createUsageEventSeed, seedLibrary, seedUsageHistory } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.FORCED_COLORS_SCREENSHOTS ?? 'test-results/forced-colors';

type Theme = 'light' | 'dark';

/** The Analytics tab's surfaces: the popup, and a side panel at its narrowest */
const TAB_SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

/** The full-page view, at the size its other specs read it */
const PAGE_SIZE = { width: 1280, height: 900 } as const;

/** The least ink of a 1px edge at each point read (edgeAsDrawn): about 1 drawn whole, 0 with none */
const EDGE_INK = 0.75;

/**
 * The least ink of a 1px edge on a side that is all curve, read at its middle alone: the tooltip's round
 * ends, and the band's top and bottom (a band narrower than its two corners). Chrome antialiases the curve
 * there, and a 1px edge drawn whole read 0.745 on the band and 0.749 on the tooltip, their boxes between
 * two pixels; 0 with none
 */
const CURVE_EDGE_INK = 0.6;

/** The least ink a side of a 1px edge reads: CURVE_EDGE_INK on one that is all curve (read at one point), EDGE_INK otherwise */
const leastInk = (side: { samples: number }): number => (side.samples === 1 ? CURVE_EDGE_INK : EDGE_INK);

/** The least ink of the first rank round's 2px edge at each point read: about 2 drawn whole */
const TOP_EDGE_INK = 1.5;

/** The most ink of another rank round's 1px edge at each point read: under TOP_EDGE_INK, so the first is told apart */
const ONE_EDGE_INK = 1.25;

/** How far past the band's box its edge reaches, as CHART_BAND_FORCED_COLORS draws it: 1px, offset by 1px */
const BAND_EDGE_REACH = 2;

/** The band's corner radius (rounded-[8px]) */
const BAND_RADIUS = 8;

/** A pixel inked (dashesOf): at least half way from Canvas to CanvasText */
const INKED = 0.5;

/** A pixel blank (dashesOf): a quarter of the way from Canvas to CanvasText at most */
const BLANK = 0.25;

/** The least runs of ink along the top or the bottom of a ghost tile's bar: a dashed edge, not a solid one */
const DASHES = 3;

/** The least pixels of the Clear history dialog's trash glyph inked (INKED or more): its strokes, 2px wide in a 20px box; none when it is not drawn */
const GLYPH_PIXELS = 40;

/** The pill of Daily use hovered, counting from the oldest day: 24 days ago, a day with no use among days with none */
const HOVERED_DAY = 5;

/**
 * The pill of Time of day hovered: Evening, the third of four, whose tooltip, centred over it, stays clear
 * of the pills beside it. Night's, the last, with no use, opens to its left, beside Evening's pill: 6px
 * from it at 1280 px, which a wider font, as Linux CI's, could close
 */
const HOVERED_TIME = 2;

/** How near a pill of the chart may come to the hovered pill's tooltip: 2px, past what an edge's read reaches outside it */
const CLEAR_OF_TOOLTIP = 2;

/** The full-page view's sizes where 'Chart unavailable' is read: Daily use beside Time of day, and under it at the popup's width */
const FALLBACK_SIZES = [
  { name: 'analytics', ...PAGE_SIZE },
  { name: 'analytics-400', width: 400, height: 500 }
] as const;

/** The message of the error Daily use's render throws, its day labels refused (refuseTheDayLabels) */
const DAY_LABELS_REFUSED = 'Daily use day labels refused by the test';

const CATEGORIES: Category[] = [
  { id: 'writing', name: 'Writing', color: '#2563EB' },
  { id: 'research', name: 'Research', color: '#475569' },
  { id: 'ideas', name: 'Ideas', color: '#EAB308' }
];

/** Three Prompts used 5, 3 and 1 times, each on a Platform and in a Category of its own: three rows in each ranking */
const PROMPTS = [
  { id: 'prompt-brief', title: 'Weekly brief', category: 'Writing', platform: 'claude', uses: 5 },
  { id: 'prompt-sources', title: 'Find sources', category: 'Research', platform: 'chatgpt', uses: 3 },
  { id: 'prompt-names', title: 'Name ideas', category: 'Ideas', platform: 'gemini', uses: 1 }
] as const;

/**
 * When each use was, [days ago, local hour], in the order of PROMPTS' uses: on nine of the last 10 days, so
 * that the 19 days before have none, and at fixed hours, so that Time of day does not follow the hour of the run
 */
const WHEN: readonly (readonly [number, number])[] = [
  [1, 9], [2, 14], [3, 20], [4, 9], [5, 14], [6, 9], [8, 20], [9, 14], [10, 9]
];

/** The local time `hour`:00, `daysAgo` days ago */
const at = (daysAgo: number, hour: number): number => {
  const day = new Date();
  day.setDate(day.getDate() - daysAgo);
  day.setHours(hour, 0, 0, 0);
  return day.getTime();
};

/** The Library of PROMPTS, with their uses, or with none: the empty Analytics */
const seed = async (storage: ExtensionStorage, theme: Theme, { used }: { used: boolean }): Promise<void> => {
  await seedLibrary(storage, {
    prompts: PROMPTS.map((prompt) => createPromptSeed({ id: prompt.id, title: prompt.title, content: `Some ${prompt.title} text`, category: prompt.category })),
    categories: CATEGORIES,
    settings: { theme }
  });
  if (used) {
    const uses = PROMPTS.flatMap((prompt) => Array.from({ length: prompt.uses }, () => prompt));
    await seedUsageHistory(
      storage,
      uses.map((prompt, index) => createUsageEventSeed({ promptId: prompt.id, timestamp: at(...WHEN[index]), platform: prompt.platform }))
    );
  }
};

/**
 * Every read of the usage history waits for good, so Analytics shows its loading placeholder (an init
 * script: src/hooks/useUsageStats.ts reads it through UsageTracker). The other reads go through
 */
const holdTheUsageReads = (): void => {
  const local = chrome.storage.local;
  const get = local.get.bind(local) as (keys?: unknown) => Promise<Record<string, unknown>>;
  (local as unknown as { get: (keys?: unknown) => Promise<Record<string, unknown>> }).get = (keys) => {
    const names = keys === null || keys === undefined ? [] : Array.isArray(keys) ? keys.map(String) : typeof keys === 'string' ? [keys] : Object.keys(keys as object);
    return names.includes('usageHistory') ? new Promise(() => undefined) : get(keys);
  };
};

/**
 * Every write of the usage history waits for good, so Clear History stays on Clearing..., Cancel waiting
 * with it (an init script: UsageTracker.clearHistory writes it through chrome.storage.local.set). The
 * other writes go through
 */
const holdTheUsageWrites = (): void => {
  const local = chrome.storage.local;
  const set = local.set.bind(local) as (items: Record<string, unknown>) => Promise<void>;
  (local as unknown as { set: (items: Record<string, unknown>) => Promise<void> }).set = (items) =>
    'usageHistory' in items ? new Promise(() => undefined) : set(items);
};

/**
 * Daily use's render throws `message` (an init script): a date formatted with a short month, as its day
 * labels and its summary are (formatDay of src/components/analytics/charts/DailyUseChart.tsx, the only
 * such call of the full-page view), throws. Its card's ErrorBoundary shows 'Chart unavailable' in its
 * place, and Time of day, which formats no date, still draws
 */
const refuseTheDayLabels = (message: string): void => {
  const format = Date.prototype.toLocaleDateString;
  Date.prototype.toLocaleDateString = function toLocaleDateString(this: Date, locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions): string {
    if (options?.month === 'short') {
      throw new Error(message);
    }
    return format.call(this, locales, options);
  };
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

/**
 * Chrome's palette of `theme`, read with forced colors turned on (systemColors). Called once the page is
 * open, before the first screen, which then turns them off for its first read and shot, as every screen
 * after it does: a screen shot outside forced colors that were never on drew every glyph one way or
 * another from run to run, as forced-colors-analytics-bars.spec.ts found of its own
 */
const paletteOf = async (page: Page, theme: Theme): Promise<SystemColors> => {
  await forcedColors(page, theme, true);
  const palette = await systemColors(page);
  test.info().annotations.push({ type: 'palette', description: JSON.stringify(palette) });
  return palette;
};

const shoot = async (page: Page, screen: string, surface: string, theme: Theme, forced: boolean): Promise<void> => {
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `analytics-shapes-${screen}${forced ? '-forced-colors' : ''}-${surface}-${theme}.png`) });
};

/** Scrolls `element` to the middle of its scroll box */
const toMiddle = (element: Locator): Promise<void> =>
  element.evaluate((node) => {
    node.scrollIntoView({ block: 'center' });
  });

/**
 * The loading placeholder's pulse taken off for the rest of the test, so it is drawn at full strength, once
 * two frames are drawn.
 * Not paused at its start (Animation.pause, currentTime 0): the pulse runs on the compositor, and the dark
 * tab's placeholder, paused so, computed an opacity of 1 but was drawn at 75% in most runs
 */
const stopThePulse = (placeholder: Locator): Promise<void> =>
  placeholder.evaluate(async (element) => {
    (element as HTMLElement).style.animation = 'none';
    await new Promise((resolve) => {
      requestAnimationFrame(() => {
        requestAnimationFrame(resolve);
      });
    });
  });

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A shape as Chrome computes it */
interface Look {
  box: Box;
  /** "1px solid rgb(0, 0, 0) -1px": its width, style, color and offset */
  outline: string;
  outlineStyle: string;
  /** Its top border: "1px dashed rgb(0, 0, 0)" (Chrome computes a border of 1.5px 1px wide, at one device pixel per CSS pixel) */
  border: string;
  borderStyle: string;
  borderColor: string;
  borderWidth: number;
  background: string;
  /** The value of the token `token` where it is, "#1d1530" */
  token: string;
}

const looksOf = (locator: Locator, token = '--background-color-inverse'): Promise<Look[]> =>
  locator.evaluateAll(
    (elements, name) =>
      elements.map((element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return {
          box: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
          outline: `${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor} ${style.outlineOffset}`,
          outlineStyle: style.outlineStyle,
          border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
          borderStyle: style.borderTopStyle,
          borderColor: style.borderTopColor,
          borderWidth: parseFloat(style.borderTopWidth),
          background: style.backgroundColor,
          token: style.getPropertyValue(name).trim()
        };
      }),
    token
  );

/**
 * "#1d1530" as Chrome computes it, "rgb(29, 21, 48)"; "#fff" too, as the build shortens a token's value
 * where it can (the light theme's bg-card, #ffffff)
 */
const rgbOfHex = (hex: string): string => {
  const parts = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex) ?? /^#([\da-f])([\da-f])([\da-f])$/i.exec(hex);
  if (!parts) {
    throw new Error(`Not a #rrggbb or #rgb color: ${hex}`);
  }
  return `rgb(${[parts[1], parts[2], parts[3]].map((channel) => String(parseInt(channel.length === 1 ? channel.repeat(2) : channel, 16))).join(', ')})`;
};

/**
 * Each shape of `shapes`, outside forced colors, as before My-Prompt-Manager-ubgi: no outline, no border
 * (0px wide), its fill its token's
 */
const expectUnforced = async (page: Page, shapes: Locator, label: string, token: string): Promise<void> => {
  await animationsDone(page);
  const looks = await looksOf(shapes, token);
  expect(looks.length, `${label}: shapes to read`).toBeGreaterThan(0);
  looks.forEach((look, index) => {
    const name = `${label}, ${String(index + 1)} of ${String(looks.length)}, outside forced colors`;
    test.info().annotations.push({ type: 'unforced', description: JSON.stringify({ name, ...look }) });
    expect.soft(look.outlineStyle, `${name}: no outline`).toBe('none');
    // Tailwind's preflight gives every element a solid border 0px wide
    expect.soft(look.borderWidth, `${name}: no border`).toBe(0);
    expect.soft(look.background, `${name}: its fill, ${token}`).toBe(rgbOfHex(look.token));
  });
};

/**
 * The Clear history dialog's panel outside forced colors (My-Prompt-Manager-dwg7, the owner's decision of
 * 2026-12-17): no outline, its fill bg-card, and the border of the other dialogs, ConfirmDialog's and
 * StorageWarning's, 1px solid in border-default on each of its four sides, where it had none (0px)
 */
const expectPanelUnforced = async (page: Page, panel: Locator, label: string): Promise<void> => {
  await animationsDone(page);
  const look = await panel.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      outlineStyle: style.outlineStyle,
      border: (['top', 'right', 'bottom', 'left'] as const).map((side) =>
        `${style.getPropertyValue(`border-${side}-width`)} ${style.getPropertyValue(`border-${side}-style`)} ${style.getPropertyValue(`border-${side}-color`)}`),
      background: style.backgroundColor,
      card: style.getPropertyValue('--background-color-card').trim(),
      borderDefault: style.getPropertyValue('--border-color-default').trim()
    };
  });
  const name = `${label}, outside forced colors`;
  test.info().annotations.push({ type: 'unforced', description: JSON.stringify({ name, ...look }) });
  expect.soft(look.outlineStyle, `${name}: no outline`).toBe('none');
  expect.soft(look.border, `${name}: its border, top, right, bottom and left, border-default`).toEqual(Array(4).fill(`1px solid ${rgbOfHex(look.borderDefault)}`));
  expect.soft(look.background, `${name}: its fill, bg-card`).toBe(rgbOfHex(look.card));
};

/**
 * Each shape of `shapes` drawn in forced colors with an edge inside its box, `widths(index)` px wide: its
 * outline computes that width, solid, in CanvasText, offset by minus that width; from the pixels, each of
 * its four sides is drawn (edgeAsDrawn), EDGE_INK or more at each point (CURVE_EDGE_INK on a side all
 * curve), TOP_EDGE_INK or more for a 2px edge. Returns each one's sides
 */
const expectEdges = async (
  page: Page,
  shapes: Locator,
  label: string,
  palette: SystemColors,
  widths: (index: number) => 1 | 2 = () => 1
): Promise<EdgeSide[][]> => {
  await holdForcedColors(page);
  const looks = await looksOf(shapes);
  expect(looks.length, `${label}: shapes to read`).toBeGreaterThan(0);
  const read: EdgeSide[][] = [];
  for (const [index, look] of looks.entries()) {
    const name = `${label}, ${String(index + 1)} of ${String(looks.length)}`;
    const width = widths(index);
    const sides = await edgeAsDrawn(page, shapes.nth(index), { color: palette.canvasText, surface: palette.canvas });
    test.info().annotations.push({ type: 'edge', description: JSON.stringify({ name, width, ...look, sides }) });
    expect.soft(look.outline, `${name}: its edge, ${String(width)}px solid CanvasText inside its box`).toBe(`${String(width)}px solid ${palette.canvasText} -${String(width)}px`);
    for (const side of sides) {
      expect.soft(side.least, `${name}: its edge's ${side.side} side, ${String(width)}px in CanvasText ${palette.canvasText}`).toBeGreaterThanOrEqual(width === 2 ? TOP_EDGE_INK : leastInk(side));
    }
    read.push(sides);
  }
  return read;
};

/**
 * The rank rounds of a card of ranked rows drawn in forced colors: each with its edge (expectEdges), the
 * first's 2px wide and every other's 1px, read ONE_EDGE_INK at most on each side, so the first is told apart
 */
const expectRankRounds = async (page: Page, card: Locator, label: string, palette: SystemColors): Promise<void> => {
  const sides = await expectEdges(page, card.getByTestId('rank-round'), `${label}, rank round`, palette, (index) => (index === 0 ? 2 : 1));
  expect(sides.length, `${label}: rank rounds read`).toBeGreaterThan(1);
  sides.slice(1).forEach((round, index) => {
    for (const side of round) {
      expect.soft(side.least, `${label}, rank round ${String(index + 2)}: its ${side.side} side, 1px wide, told apart from the first's 2px`).toBeLessThanOrEqual(ONE_EDGE_INK);
    }
  });
};

/** How far each pixel of `pixels` has gone from Canvas toward CanvasText, from 0 to 1 */
const inkOf = (pixels: Pixels, palette: SystemColors) => {
  const span = distance(palette.canvas, palette.canvasText);
  return (x: number, y: number): number => {
    const away = pixels.distance(x, y, palette.canvasText);
    return Number.isFinite(away) ? Math.min(1, Math.max(0, 1 - away / span)) : 0;
  };
};

/** The smallest box around every box, and `margin` px around it */
const around = (boxes: Box[], margin = 4) => {
  const left = Math.min(...boxes.map((box) => box.left));
  const top = Math.min(...boxes.map((box) => box.top));
  const right = Math.max(...boxes.map((box) => box.left + box.width));
  const bottom = Math.max(...boxes.map((box) => box.top + box.height));
  return { x: left - margin, y: top - margin, width: right - left + 2 * margin, height: bottom - top + 2 * margin };
};

/** One side of the band's edge as drawn: the points read, and the least ink of any */
interface BandSide {
  side: 'top' | 'right' | 'bottom' | 'left';
  samples: number;
  least: number;
}

/**
 * The band's edge as drawn, an outline whose outer side is BAND_EDGE_REACH px past the band's box. Read
 * as edgeAsDrawn reads an edge on a box, on the box that outer side draws, its corners rounded by the
 * band's radius and that reach: at points along the straight part of each side, every 3px, 1px clear of
 * its ends, or at its middle where that part is under 2px (a band narrower than its two corners), the ink of the pixels from 1px outside that box to 2px inside it, summed: about 1 for a 1px
 * edge drawn whole there, 0 with none. That stops at the band's box, so the pill inside is not read. A
 * point whose pixels lie within 2px of the tooltip, which is drawn over the band, is left out
 */
const bandEdgeOf = (ink: (x: number, y: number) => number, band: Box, tooltip: Box): BandSide[] => {
  const [left, top] = [band.left - BAND_EDGE_REACH, band.top - BAND_EDGE_REACH];
  const [right, bottom] = [band.left + band.width + BAND_EDGE_REACH, band.top + band.height + BAND_EDGE_REACH];
  // Its corners as Chrome draws them, scaled down together when the band is narrower than two of them
  const radius = BAND_RADIUS * Math.min(1, band.width / (2 * BAND_RADIUS), band.height / (2 * BAND_RADIUS)) + BAND_EDGE_REACH;
  /** Whether the pixels from x0 to x1 and y0 to y1 come within 2px of the tooltip */
  const underTooltip = (x0: number, x1: number, y0: number, y1: number): boolean =>
    x1 >= tooltip.left - 2 && x0 <= tooltip.left + tooltip.width + 2 && y1 >= tooltip.top - 2 && y0 <= tooltip.top + tooltip.height + 2;
  /** The ink of the pixels from 1px outside an edge at `edge` to 2px inside it, going `inward` */
  const across = (edge: number, inward: 1 | -1, at: (middle: number) => number): number => {
    const [from, to] = inward === 1 ? [edge - 1, edge + 2] : [edge - 2, edge + 1];
    let sum = 0;
    for (let pixel = Math.floor(from); pixel < Math.ceil(to); pixel++) {
      sum += at(pixel + 0.5);
    }
    return sum;
  };
  /** Points along a straight part from `from` to `to`, every 3px, 1px clear of each end; its middle when under 2px */
  const along = (from: number, to: number): number[] => {
    if (to - from < 2) {
      return [(from + to) / 2];
    }
    const [start, end] = [from + 1, to - 1];
    const count = Math.max(2, Math.ceil((end - start) / 3));
    return Array.from({ length: count + 1 }, (_, index) => start + ((end - start) * index) / count);
  };
  const xs = along(left + radius, right - radius);
  const ys = along(top + radius, bottom - radius);
  const side = (name: BandSide['side'], values: number[]): BandSide => ({
    side: name,
    samples: values.length,
    least: values.length === 0 ? 0 : Math.min(...values)
  });
  return [
    side('top', xs.filter((x) => !underTooltip(x, x, top - 1, top + 2)).map((x) => across(top, 1, (y) => ink(x, y)))),
    side('right', ys.filter((y) => !underTooltip(right - 2, right + 1, y, y)).map((y) => across(right, -1, (x) => ink(x, y)))),
    side('bottom', xs.filter((x) => !underTooltip(x, x, bottom - 2, bottom + 1)).map((x) => across(bottom, -1, (y) => ink(x, y)))),
    side('left', ys.filter((y) => !underTooltip(left - 1, left + 2, y, y)).map((y) => across(left, 1, (x) => ink(x, y))))
  ];
};

/** The dashes of a ghost tile's bar along its top and its bottom, and the ink at its middle */
interface Dashes {
  top: number;
  bottom: number;
  middle: number;
  /** The ink along its top, pixel by pixel */
  inks: number[];
}

/**
 * A ghost tile's bar as drawn: along the straight part of its top and of its bottom, 1px clear of each end,
 * the runs of pixels inked (INKED or more) each started after a blank one (BLANK or less), the ink of a
 * column being the most of the pixels its border covers (its width from the side, as computed); and the
 * ink of the pixel at its middle. A dashed edge makes several runs, a solid one or a fill one, none none
 */
const dashesOf = (ink: (x: number, y: number) => number, bar: Box, border: number): Dashes => {
  const radius = bar.height / 2;
  const [from, to] = [bar.left + radius + 1, bar.left + bar.width - radius - 1];
  /** The most ink in a column of the band from `y0` to `y1` */
  const column = (x: number, y0: number, y1: number): number => {
    let most = 0;
    for (let pixel = Math.floor(y0); pixel < Math.ceil(y1); pixel++) {
      most = Math.max(most, ink(x, pixel + 0.5));
    }
    return most;
  };
  const runs = (y0: number, y1: number): { runs: number; inks: number[] } => {
    const inks: number[] = [];
    let count = 0;
    let blank = true;
    for (let x = Math.floor(from) + 0.5; x < to; x++) {
      const value = column(x, y0, y1);
      inks.push(Math.round(value * 100) / 100);
      if (value >= INKED && blank) {
        count++;
        blank = false;
      } else if (value <= BLANK) {
        blank = true;
      }
    }
    return { runs: count, inks };
  };
  const top = runs(bar.top, bar.top + Math.max(1, border));
  const bottom = runs(bar.top + bar.height - Math.max(1, border), bar.top + bar.height);
  return { top: top.runs, bottom: bottom.runs, middle: ink(bar.left + bar.width / 2, bar.top + bar.height / 2), inks: top.inks };
};

/**
 * The ghost tiles' bars drawn in forced colors: a dashed border in CanvasText, DASHES or more runs of ink
 * along their top and their bottom, and blank at their middle
 */
const expectGhostBarsDrawn = async (page: Page, bars: Locator, label: string, palette: SystemColors): Promise<void> => {
  await holdForcedColors(page);
  const looks = await looksOf(bars);
  expect(looks, `${label}: Top platform's and Top category's`).toHaveLength(2);
  const ink = inkOf(await pixelsOf(page, around(looks.map(({ box }) => box))), palette);
  looks.forEach((look, index) => {
    const name = `${label}, ${String(index + 1)} of ${String(looks.length)}`;
    const dashes = dashesOf(ink, look.box, look.borderWidth);
    test.info().annotations.push({ type: 'ghost-bar', description: JSON.stringify({ name, ...look, dashes }) });
    expect.soft(look.borderStyle, `${name}: its edge, dashed`).toBe('dashed');
    expect.soft(look.borderColor, `${name}: its edge in CanvasText`).toBe(palette.canvasText);
    expect.soft(look.borderWidth, `${name}: its edge, 1px or more`).toBeGreaterThanOrEqual(1);
    expect.soft(dashes.top, `${name}: the dashes along its top (ink: ${dashes.inks.join(' ')})`).toBeGreaterThanOrEqual(DASHES);
    expect.soft(dashes.bottom, `${name}: the dashes along its bottom`).toBeGreaterThanOrEqual(DASHES);
    expect.soft(dashes.middle, `${name}: its middle blank, an edge and not a fill`).toBeLessThanOrEqual(BLANK);
  });
};

/**
 * The Clear history dialog's trash glyph drawn in forced colors. Its round's fill, bg-danger-subtle, is
 * forced to Canvas, as the panel's, and left so, as ConfirmDialog's round is: it only sets the glyph off.
 * The glyph, an <svg> that inherits its round's text-danger, takes that color as forced
 * (preserve-parent-color): it computes CanvasText, and GLYPH_PIXELS or more of its pixels are inked
 */
const expectTrashGlyph = async (page: Page, icon: Locator, label: string, palette: SystemColors): Promise<void> => {
  await holdForcedColors(page);
  const glyph = icon.locator('svg');
  const [{ box }] = await looksOf(glyph);
  const color = await glyph.evaluate((element) => getComputedStyle(element).color);
  const ink = inkOf(await pixelsOf(page, around([box], 0)), palette);
  let inked = 0;
  for (let y = Math.floor(box.top) + 0.5; y < box.top + box.height; y++) {
    for (let x = Math.floor(box.left) + 0.5; x < box.left + box.width; x++) {
      inked += ink(x, y) >= INKED ? 1 : 0;
    }
  }
  test.info().annotations.push({ type: 'trash-glyph', description: JSON.stringify({ label, box, color, inked }) });
  expect.soft(color, `${label}: the trash glyph in CanvasText`).toBe(palette.canvasText);
  expect.soft(inked, `${label}: the trash glyph's pixels inked`).toBeGreaterThanOrEqual(GLYPH_PIXELS);
};

/** How far apart two boxes are: the larger of their gaps across and down, 0 where they meet */
const gapBetween = (one: Box, other: Box): number =>
  Math.max(
    0,
    one.left - (other.left + other.width),
    other.left - (one.left + one.width),
    one.top - (other.top + other.height),
    other.top - (one.top + one.height)
  );

/**
 * The pill `index` of a chart card's PillBarChart hovered (readWhileHovering), its band and its tooltip,
 * the card scrolled to the middle of the page. Outside forced colors each computes no outline, no border
 * and its token's fill. In them the band computes a 1px solid outline in CanvasText offset by 1px, its
 * edge read on the box 2px past its own (bandEdgeOf) but where the tooltip lies over it, and the tooltip
 * one offset by -1px, read by edgeAsDrawn; and every pill of the chart lies CLEAR_OF_TOOLTIP px or more
 * from the tooltip, so no ink but the band's lies where the tooltip's edge is read. Shot both ways, as
 * `screen`
 */
const expectHoveredColumn = async (
  page: Page,
  card: Locator,
  index: number,
  { label, screen, theme, palette }: { label: string; screen: string; theme: Theme; palette: SystemColors }
): Promise<void> => {
  await toMiddle(card);
  const column = card.getByTestId('chart-bar').nth(index);
  const band = column.getByTestId('chart-band');
  const tooltip = column.getByTestId('chart-tooltip');
  const pills = card.getByTestId('chart-pill-fill');
  await forcedColors(page, theme, false);
  await readWhileHovering(column, async () => {
    await animationsDone(page);
    const [[bandLook], [tooltipLook]] = await Promise.all([looksOf(band, '--background-color-muted'), looksOf(tooltip)]);
    test.info().annotations.push({ type: 'hovered-unforced', description: JSON.stringify({ label, band: bandLook, tooltip: tooltipLook }) });
    return {
      band: { outline: bandLook.outlineStyle, border: bandLook.borderWidth, fill: bandLook.background === rgbOfHex(bandLook.token) },
      tooltip: { outline: tooltipLook.outlineStyle, border: tooltipLook.borderWidth, fill: tooltipLook.background === rgbOfHex(tooltipLook.token) }
    };
  }).toEqual({
    band: { outline: 'none', border: 0, fill: true },
    tooltip: { outline: 'none', border: 0, fill: true }
  });
  await shoot(page, screen, 'analytics', theme, false);
  await forcedColors(page, theme, true);
  await readWhileHovering(column, async () => {
    await holdForcedColors(page);
    await animationsDone(page);
    const [[bandLook], [tooltipLook], pillLooks] = await Promise.all([looksOf(band), looksOf(tooltip), looksOf(pills)]);
    const ink = inkOf(await pixelsOf(page, around([bandLook.box, tooltipLook.box], 6)), palette);
    const bandSides = bandEdgeOf(ink, bandLook.box, tooltipLook.box);
    const tooltipSides = await edgeAsDrawn(page, tooltip, { color: palette.canvasText, surface: palette.canvas });
    const nearestPill = Math.min(...pillLooks.map(({ box }) => gapBetween(box, tooltipLook.box)));
    test.info().annotations.push({ type: 'hovered', description: JSON.stringify({ label, band: { ...bandLook, sides: bandSides }, tooltip: { ...tooltipLook, sides: tooltipSides }, nearestPill }) });
    return {
      band: bandLook.outline,
      bandDrawn: bandSides.every((side) => side.samples > 0 && side.least >= leastInk(side)),
      tooltip: tooltipLook.outline,
      tooltipDrawn: tooltipSides.every((side) => side.least >= leastInk(side)),
      pillsClearOfTooltip: pillLooks.length > 0 && nearestPill >= CLEAR_OF_TOOLTIP
    };
  }).toEqual({
    band: `1px solid ${palette.canvasText} 1px`,
    bandDrawn: true,
    tooltip: `1px solid ${palette.canvasText} -1px`,
    tooltipDrawn: true,
    pillsClearOfTooltip: true
  });
  await holdForcedColors(page);
  await shoot(page, screen, 'analytics', theme, true);
};

test.describe('Forced colors: the shapes of Analytics drawn by their fill alone keep an edge (My-Prompt-Manager-ubgi)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of TAB_SURFACES) {
      test(`the Analytics tab: the hero and Most used's rank rounds (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seed(storage, theme, { used: true });
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
        const analytics = new AnalyticsPage(page);
        await analytics.navigateToAnalyticsTab();
        const hero = analytics.getHero();
        const mostUsed = analytics.getMostUsedCard();
        const rounds = mostUsed.getByTestId('rank-round');
        await expect(analytics.getWeekdayBars()).toHaveCount(7);
        await expect(rounds).toHaveCount(3);
        const palette = await paletteOf(page, theme);
        const where = `${surface.name}, ${theme} palette`;

        // The hero, at the top of the tab
        await forcedColors(page, theme, false);
        await expectUnforced(page, hero, `Prompts used (${where})`, '--background-color-inverse');
        await shoot(page, 'hero', surface.name, theme, false);
        await forcedColors(page, theme, true);
        await expectEdges(page, hero, `Prompts used (${where})`, palette);
        await shoot(page, 'hero', surface.name, theme, true);

        // Most used's rank rounds: the first's fill, then the others'
        await toMiddle(mostUsed);
        await forcedColors(page, theme, false);
        await expectUnforced(page, rounds.first(), `Most used, rank round 1 (${where})`, '--background-color-accent-selected');
        await expectUnforced(page, rounds.filter({ hasNotText: /^1$/ }), `Most used, rank rounds past the first (${where})`, '--background-color-subtle');
        await shoot(page, 'most-used', surface.name, theme, false);
        await forcedColors(page, theme, true);
        await expectRankRounds(page, mostUsed, `Most used (${where})`, palette);
        await shoot(page, 'most-used', surface.name, theme, true);
      });

      test(`the empty Analytics: its hero and the ghost tiles' bars (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seed(storage, theme, { used: false });
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
        const analytics = new AnalyticsPage(page);
        await analytics.navigateToAnalyticsTab();
        const empty = page.getByTestId('stats-empty');
        const hero = empty.getByTestId('stats-hero');
        const ghostBars = empty.getByTestId('stats-ghost-tile-bar');
        await expect(empty.getByTestId('stats-ghost-bar')).toHaveCount(7);
        await expect(ghostBars).toHaveCount(2);
        const palette = await paletteOf(page, theme);
        const where = `${surface.name}, ${theme} palette`;

        // The empty hero, at the top of the tab
        await forcedColors(page, theme, false);
        await expectUnforced(page, hero, `The empty hero (${where})`, '--background-color-inverse');
        await shoot(page, 'empty-hero', surface.name, theme, false);
        await forcedColors(page, theme, true);
        await expectEdges(page, hero, `The empty hero (${where})`, palette);
        await shoot(page, 'empty-hero', surface.name, theme, true);

        // Top platform's and Top category's ghost tiles, their bars
        await toMiddle(ghostBars.first());
        await forcedColors(page, theme, false);
        await expectUnforced(page, ghostBars, `The ghost tiles' bars (${where})`, '--border-color-strong');
        await shoot(page, 'ghost-tiles', surface.name, theme, false);
        await forcedColors(page, theme, true);
        await expectGhostBarsDrawn(page, ghostBars, `The ghost tiles' bars (${where})`, palette);
        await shoot(page, 'ghost-tiles', surface.name, theme, true);
      });

      test(`the Analytics tab loading: its placeholder (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seed(storage, theme, { used: true });
        await page.addInitScript(holdTheUsageReads);
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
        await new AnalyticsPage(page).navigateToAnalyticsTab();
        const placeholder = page.getByRole('status', { name: 'Loading analytics' });
        await expect(placeholder).toBeVisible();
        await stopThePulse(placeholder);
        const palette = await paletteOf(page, theme);
        const where = `${surface.name}, ${theme} palette`;

        await forcedColors(page, theme, false);
        await expectUnforced(page, placeholder, `The loading placeholder (${where})`, '--background-color-muted');
        await shoot(page, 'loading', surface.name, theme, false);
        await forcedColors(page, theme, true);
        await expectEdges(page, placeholder, `The loading placeholder (${where})`, palette);
        await shoot(page, 'loading', surface.name, theme, true);
      });

      test(`the Analytics tab's Clear history dialog: its panel, the keyboard on Cancel, the focus on the panel itself, then while it clears (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seed(storage, theme, { used: true });
        await page.addInitScript(holdTheUsageWrites);
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
        const analytics = new AnalyticsPage(page);
        await analytics.navigateToAnalyticsTab();
        await expect(analytics.getWeekdayBars()).toHaveCount(7);
        await analytics.getClearHistoryButton().click();
        const panel = analytics.getClearHistoryModal();
        const cancel = panel.getByRole('button', { name: 'Cancel' });
        const icon = panel.getByTestId('clear-history-icon');
        await expect(cancel).toBeFocused();
        const palette = await paletteOf(page, theme);
        const where = `${surface.name}, ${theme} palette`;

        /** The panel outside forced colors with its border (expectPanelUnforced), then in them with its edge and its trash glyph, shot both ways as `screen` */
        const readBothWays = async (screen: string, label: string): Promise<void> => {
          await forcedColors(page, theme, false);
          await expectPanelUnforced(page, panel, label);
          await shoot(page, screen, surface.name, theme, false);
          await forcedColors(page, theme, true);
          await expectEdges(page, panel, label, palette);
          await expectTrashGlyph(page, icon, label, palette);
          await shoot(page, screen, surface.name, theme, true);
        };

        // Open, the keyboard on Cancel
        await readBothWays('clear-history', `The Clear history panel (${where})`);

        // The panel itself focused by a click on its text, where it clears its outline (focus:outline-none)
        await panel.getByText(/permanently delete/).click();
        await expect(panel).toBeFocused();
        await readBothWays('clear-history-clicked', `The Clear history panel, focused by a click (${where})`);

        // Clearing..., its write held: it keeps the keyboard, Cancel waiting with it (Loading State)
        await panel.getByRole('button', { name: 'Clear History' }).click();
        const clearing = panel.getByRole('button', { name: 'Clearing...' });
        await expect(clearing).toBeFocused();
        await expect(clearing).toHaveAttribute('aria-disabled', 'true');
        await expect(cancel).toHaveAttribute('aria-disabled', 'true');
        await readBothWays('clear-history-clearing', `The Clear history panel, clearing (${where})`);
      });
    }

    test(`the full-page view: the hero, the rank rounds, and a pill of Daily use and one of Time of day hovered, their band and their tooltip (analytics, ${theme} palette)`, async ({ page, storage, extensionId }) => {
      await seed(storage, theme, { used: true });
      await page.setViewportSize(PAGE_SIZE);
      await page.goto(`chrome-extension://${extensionId}/src/analytics.html`);
      const analytics = new AnalyticsPage(page);
      const hero = analytics.getHero();
      const mostUsed = analytics.getMostUsedCard();
      const platforms = analytics.getRankedCard('Platforms');
      const categories = analytics.getRankedCard('Categories');
      const dailyUse = analytics.getChartCard('Daily use');
      const timeOfDay = analytics.getChartCard('Time of day');
      await expect(dailyUse.getByTestId('chart-bar')).toHaveCount(30);
      await expect(timeOfDay.getByTestId('chart-bar')).toHaveCount(4);
      await expect(mostUsed.getByTestId('rank-round')).toHaveCount(3);
      await expect(platforms.getByTestId('rank-round')).toHaveCount(3);
      await expect(categories.getByTestId('rank-round')).toHaveCount(3);
      const palette = await paletteOf(page, theme);
      const where = `analytics, ${theme} palette`;
      const allRounds = page.getByTestId('rank-round');

      // The top of the page: the hero and Most used
      await forcedColors(page, theme, false);
      await expectUnforced(page, hero, `Prompts used (${where})`, '--background-color-inverse');
      await expectUnforced(page, mostUsed.getByTestId('rank-round').first(), `Most used, rank round 1 (${where})`, '--background-color-accent-selected');
      await shoot(page, 'top', 'analytics', theme, false);
      await forcedColors(page, theme, true);
      await expectEdges(page, hero, `Prompts used (${where})`, palette);
      await expectRankRounds(page, mostUsed, `Most used (${where})`, palette);
      await shoot(page, 'top', 'analytics', theme, true);

      // The Platforms and the Categories
      await toMiddle(platforms);
      await forcedColors(page, theme, false);
      await expectUnforced(page, allRounds.filter({ hasText: /^1$/ }), `The first rank rounds (${where})`, '--background-color-accent-selected');
      await expectUnforced(page, allRounds.filter({ hasNotText: /^1$/ }), `The rank rounds past the first (${where})`, '--background-color-subtle');
      await shoot(page, 'ranked', 'analytics', theme, false);
      await forcedColors(page, theme, true);
      await expectRankRounds(page, platforms, `Platforms (${where})`, palette);
      await expectRankRounds(page, categories, `Categories (${where})`, palette);
      await shoot(page, 'ranked', 'analytics', theme, true);

      // A pill of Daily use hovered: 24 days ago, among days with no use, its band and its tooltip
      await expectHoveredColumn(page, dailyUse, HOVERED_DAY, { label: `Daily use (${where})`, screen: 'daily-use-hovered', theme, palette });

      // A pill of Time of day hovered: Evening, its band and its tooltip
      await expectHoveredColumn(page, timeOfDay, HOVERED_TIME, { label: `Time of day (${where})`, screen: 'time-of-day-hovered', theme, palette });
    });

    test(`the full-page view loading: its placeholder (analytics, ${theme} palette)`, async ({ page, storage, extensionId }) => {
      await seed(storage, theme, { used: true });
      await page.addInitScript(holdTheUsageReads);
      await page.setViewportSize(PAGE_SIZE);
      await page.goto(`chrome-extension://${extensionId}/src/analytics.html`);
      const placeholder = page.getByRole('status', { name: 'Loading analytics' });
      await expect(placeholder).toBeVisible();
      await stopThePulse(placeholder);
      const palette = await paletteOf(page, theme);
      const where = `analytics, ${theme} palette`;

      await forcedColors(page, theme, false);
      await expectUnforced(page, placeholder, `The loading placeholder (${where})`, '--background-color-muted');
      await shoot(page, 'loading', 'analytics', theme, false);
      await forcedColors(page, theme, true);
      await expectEdges(page, placeholder, `The loading placeholder (${where})`, palette);
      await shoot(page, 'loading', 'analytics', theme, true);
    });

    for (const size of FALLBACK_SIZES) {
      test(`the full-page view, a chart that failed to draw: 'Chart unavailable' (${size.name}, ${theme} palette)`, async ({ page, storage, extensionId, extensionErrors }) => {
        const why = "the test makes Daily use's render throw (refuseTheDayLabels), and its card's ErrorBoundary catches it";
        extensionErrors.allow(DAY_LABELS_REFUSED, why);
        extensionErrors.allow('ErrorBoundary caught an error', why);
        extensionErrors.allow('Error Report', why);
        await seed(storage, theme, { used: true });
        await page.addInitScript(refuseTheDayLabels, DAY_LABELS_REFUSED);
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto(`chrome-extension://${extensionId}/src/analytics.html`);
        const analytics = new AnalyticsPage(page);
        const fallback = analytics.getChartCard('Daily use').getByRole('alert');
        await expect(fallback).toHaveText('Chart unavailable');
        // The other chart draws: only Daily use failed
        await expect(analytics.getChartCard('Time of day').getByTestId('chart-bar')).toHaveCount(4);
        const palette = await paletteOf(page, theme);
        const where = `${size.name}, ${theme} palette`;

        await toMiddle(fallback);
        await forcedColors(page, theme, false);
        await expectUnforced(page, fallback, `'Chart unavailable' (${where})`, '--background-color-subtle');
        await shoot(page, 'chart-unavailable', size.name, theme, false);
        await forcedColors(page, theme, true);
        await expectEdges(page, fallback, `'Chart unavailable' (${where})`, palette);
        await shoot(page, 'chart-unavailable', size.name, theme, true);
      });
    }
  }
});
