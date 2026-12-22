/**
 * E2E: the bars of Analytics in forced colors (My-Prompt-Manager-66e9), on the built extension, in
 * Chrome's light and dark palettes (with the app's theme of the same name): the Analytics tab in the
 * popup (400 x 500) and a side panel 320 x 600, and the full-page view at 1280 x 900.
 *
 * Forced colors force every color of an HTML element to the user's palette, but a system color the page
 * sets (Forced Colors in docs/DESIGN_GUIDELINES.md). A bar of Analytics is drawn by its fill alone, a
 * token's: forced to Canvas, it drew nothing, and the charts were empty. There, every bar is filled with
 * CanvasText (CHART_BAR_FORCED_COLORS of src/theme/forcedColors.ts), and the track of a ranked row's bar,
 * whose fill shows how far the bar could go, draws that as a 1px edge in CanvasText 1px outside its box
 * (CHART_TRACK_FORCED_COLORS), apart from the bar. Each is read by its computed style and from the pixels:
 *
 * - a bar: its fill computes CanvasText, and FILL_SHARE or more of the pixels 1px or more inside its
 *   pill (round at the two ends of its longer side) are within FILL_TOLERANCE of it, but on a ranked
 *   row's bar under 4px across, which apartFromEdge reads. Read: Prompts used's seven weekday bars, the busiest among them; Most used's
 *   bars; in the full-page view the bars of the Platforms and of the Categories, Daily use's 30 pills (the
 *   days with no use at their least height, 4px) and Time of day's four; and last, hovered, a weekday
 *   bar in the tab and a pill of Daily use in the full-page view;
 * - the track of a ranked row's bar: an outline 1px wide, solid, in CanvasText, offset by 1px, its edge
 *   drawn on its four sides (trackEdgeOf, EDGE_INK or more at each point read), past the end of its bar
 *   too; and its bar drawn apart from that edge (apartFromEdge), a bar 2px long among them: Most used
 *   with 100, 2 and 1 uses, whose last row's bar is 1.9px long in the side panel and 2.7px in the popup,
 *   which an edge drawn inside the track covered.
 *
 * Forced colors are emulated and held by emulateForcedColors, and held again before each read that follows
 * a navigation, a Section change or a hover (holdForcedColors, both of tests/e2e/utils/forcedColors.ts):
 * Chrome can take an extension's page out of them while the media query still matches
 * (My-Prompt-Manager-bmrk). Every screen is shot outside forced colors and
 * in them, the hovered ones and the one of 1% in them only. Screenshots in FORCED_COLORS_SCREENSHOTS
 * (test-results/forced-colors when unset): analytics-bars-<screen>-<surface>-<theme>.png outside forced
 * colors, analytics-bars-<screen>-forced-colors-<surface>-<theme>.png in them.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import type { Category } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { AnalyticsPage } from '../pages/AnalyticsPage';
import type { Pixels } from '../utils/focusRing';
import { animationsDone, pixelsOf } from '../utils/focusRing';
import type { SystemColors } from '../utils/forcedColors';
import { distance, emulateForcedColors, holdForcedColors, systemColors } from '../utils/forcedColors';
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

/**
 * How far a pixel of a bar, read 1px or more inside it, may be from CanvasText: tighter than
 * RING_TOLERANCE, which an antialiased edge needs (as forced-colors-category-colors.spec.ts reads a fill)
 */
const FILL_TOLERANCE = 16;

/** The least share of a bar's pixels read that is drawn in CanvasText */
const FILL_SHARE = 0.95;

/** The least across a ranked row's bar whose pixels FILL_SHARE is read on: a thinner one is read by apartFromEdge */
const FILL_READ_FROM = 4;

/** The least ink of a track's edge at each point read (trackEdgeOf): about 1 for a 1px edge drawn whole, 0 with none */
const EDGE_INK = 0.75;

/** How far past a track's box its edge reaches, as CHART_TRACK_FORCED_COLORS draws it: 1px, offset by 1px */
const TRACK_EDGE_REACH = 2;

/** A pixel inked (apartFromEdge): at least half way from Canvas to CanvasText */
const INKED = 0.5;

/** A pixel blank (apartFromEdge): a quarter of the way from Canvas to CanvasText at most */
const BLANK = 0.25;

const CATEGORIES: Category[] = [
  { id: 'writing', name: 'Writing', color: '#2563EB' },
  { id: 'research', name: 'Research', color: '#475569' },
  { id: 'ideas', name: 'Ideas', color: '#EAB308' }
];

/**
 * Four Prompts used 6, 4, 2 and 1 times, each on a Platform of its own: four rows in Most used and in
 * the Platforms, three in the Categories (Writing 7, Research 4, Ideas 2), every row past the first
 * with its bar short of its track's end
 */
const PROMPTS = [
  { id: 'prompt-brief', title: 'Weekly brief', category: 'Writing', platform: 'claude', uses: 6 },
  { id: 'prompt-sources', title: 'Find sources', category: 'Research', platform: 'chatgpt', uses: 4 },
  { id: 'prompt-names', title: 'Name ideas', category: 'Ideas', platform: 'gemini', uses: 2 },
  { id: 'prompt-reply', title: 'Polite reply', category: 'Writing', platform: 'perplexity', uses: 1 }
] as const;

/**
 * When each use was, [days ago, local hour], in the order of PROMPTS' uses: on ten of the last 15 days,
 * 1 to 5 days back modulo a week, so two weekdays have none and draw at their least height, as twenty
 * days of Daily use do; and at hours of each time of day, fixed so that Time of day does not follow the
 * hour of the run (Morning 5, Afternoon 4, Evening 2, Night 2)
 */
const WHEN: readonly (readonly [number, number])[] = [
  [1, 9], [1, 14], [1, 20], [2, 9], [2, 23], [3, 14], [4, 9],
  [5, 20], [8, 14], [9, 9], [10, 14], [12, 23], [15, 9]
];

/** The local time `hour`:00, `daysAgo` days ago */
const at = (daysAgo: number, hour: number): number => {
  const day = new Date();
  day.setDate(day.getDate() - daysAgo);
  day.setHours(hour, 0, 0, 0);
  return day.getTime();
};

/**
 * Three Prompts used 100, 2 and 1 times: Most used's last row has 1% of the first row's uses, a bar of a
 * hair's width
 */
const ONE_PERCENT = [
  { id: 'prompt-hundred', title: 'A hundred uses', category: 'Writing', platform: 'claude', uses: 100 },
  { id: 'prompt-two', title: 'Two uses', category: 'Writing', platform: 'claude', uses: 2 },
  { id: 'prompt-one', title: 'One use', category: 'Writing', platform: 'claude', uses: 1 }
] as const;

interface SeededPrompt {
  id: string;
  title: string;
  category: string;
  platform: string;
  uses: number;
}

/** The Library of `prompts` and their uses, the nth use at `when(n)`, [days ago, local hour] */
const seed = async (
  storage: ExtensionStorage,
  theme: Theme,
  prompts: readonly SeededPrompt[] = PROMPTS,
  when: (index: number) => readonly [number, number] = (index) => WHEN[index]
): Promise<void> => {
  await seedLibrary(storage, {
    prompts: prompts.map((prompt) => createPromptSeed({ id: prompt.id, title: prompt.title, content: `Some ${prompt.title} text`, category: prompt.category })),
    categories: CATEGORIES,
    settings: { theme }
  });
  const uses = prompts.flatMap((prompt) => Array.from({ length: prompt.uses }, () => prompt));
  await seedUsageHistory(
    storage,
    uses.map((prompt, index) => createUsageEventSeed({ promptId: prompt.id, timestamp: at(...when(index)), platform: prompt.platform }))
  );
};

/**
 * Forced colors on, held (emulateForcedColors), or off, in the palette of `theme`, once the page's colors
 * and animations have settled. Emulated once the extension's page is open: emulated before the
 * navigation, Chrome forces none of its colors (docs/testing/e2e-focus-rings.md)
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
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `analytics-bars-${screen}${forced ? '-forced-colors' : ''}-${surface}-${theme}.png`) });
};

/** Shoots the screen outside forced colors, then turns them on again */
const shootBothWays = async (page: Page, screen: string, surface: string, theme: Theme): Promise<void> => {
  await forcedColors(page, theme, false);
  await shoot(page, screen, surface, theme, false);
  await forcedColors(page, theme, true);
  await shoot(page, screen, surface, theme, true);
};

/** Scrolls `element` to the middle of its scroll box */
const toMiddle = (element: Locator): Promise<void> =>
  element.evaluate((node) => {
    node.scrollIntoView({ block: 'center' });
  });

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A bar or a track as Chrome computes it */
interface Computed {
  box: Box;
  background: string;
  /** "1px solid rgb(0, 0, 0) -1px": its width, style, color and offset */
  outline: string;
}

const computedOfAll = (locator: Locator): Promise<Computed[]> =>
  locator.evaluateAll((elements) =>
    elements.map((element) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return {
        box: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        background: style.backgroundColor,
        outline: `${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor} ${style.outlineOffset}`
      };
    })
  );

/**
 * Whether the viewport point (x, y) lies `inset` px or more inside the pill drawn in `box`: rounded-full,
 * so round at the two ends of its longer side, the radius half its shorter one
 */
const insidePill = (box: Box, inset: number, x: number, y: number): boolean => {
  const radius = Math.min(box.width, box.height) / 2;
  const [offsetX, offsetY] = [Math.abs(x - (box.left + box.width / 2)), Math.abs(y - (box.top + box.height / 2))];
  // How far the point is from the segment the pill is drawn round, along its longer side
  const away = box.width >= box.height
    ? Math.hypot(Math.max(0, offsetX - (box.width / 2 - radius)), offsetY)
    : Math.hypot(offsetX, Math.max(0, offsetY - (box.height / 2 - radius)));
  return away <= radius - inset;
};

/**
 * The pixels of a bar 1px or more inside its pill, which it covers whole wherever it falls on them, and
 * the share of them within FILL_TOLERANCE of `color`
 */
const fillOf = (pixels: Pixels, box: Box, color: string): { read: number; share: number } => {
  let read = 0;
  let near = 0;
  for (let y = Math.floor(box.top) + 0.5; y < box.top + box.height; y++) {
    for (let x = Math.floor(box.left) + 0.5; x < box.left + box.width; x++) {
      if (insidePill(box, 1, x, y)) {
        read++;
        near += pixels.distance(x, y, color) <= FILL_TOLERANCE ? 1 : 0;
      }
    }
  }
  return { read, share: read === 0 ? 0 : near / read };
};

/** The smallest box around every box, and 4px around it */
const around = (boxes: Box[]) => {
  const left = Math.min(...boxes.map((box) => box.left));
  const top = Math.min(...boxes.map((box) => box.top));
  const right = Math.max(...boxes.map((box) => box.left + box.width));
  const bottom = Math.max(...boxes.map((box) => box.top + box.height));
  return { x: left - 4, y: top - 4, width: right - left + 8, height: bottom - top + 8 };
};

/**
 * Read with forced colors held (holdForcedColors: a navigation or a Section change can take the page out
 * of them), once the screen has settled, with no pointer on a bar
 */
const settle = async (page: Page): Promise<void> => {
  await holdForcedColors(page);
  await page.mouse.move(1, 1);
  await animationsDone(page);
};

/**
 * Every bar of `bars` drawn in forced colors: its fill computes CanvasText, and FILL_SHARE or more of its
 * pixels 1px inside its pill are drawn in it; with `thinReadApart`, a ranked row's bar thinner than
 * FILL_READ_FROM is left to apartFromEdge for its pixels. Returns how many were read
 */
const expectBarsDrawn = async (
  page: Page,
  bars: Locator,
  label: string,
  palette: SystemColors,
  { thinReadApart = false }: { thinReadApart?: boolean } = {}
): Promise<number> => {
  await settle(page);
  const computed = await computedOfAll(bars);
  expect(computed.length, `${label}: bars to read`).toBeGreaterThan(0);
  const pixels = await pixelsOf(page, around(computed.map(({ box }) => box)));
  computed.forEach((bar, index) => {
    const name = `${label}, bar ${String(index + 1)} of ${String(computed.length)}`;
    const fill = fillOf(pixels, bar.box, palette.canvasText);
    test.info().annotations.push({ type: 'bar', description: JSON.stringify({ name, ...bar, fill }) });
    expect.soft(bar.background, `${name}: its fill, CanvasText`).toBe(palette.canvasText);
    if (!thinReadApart || Math.min(bar.box.width, bar.box.height) >= FILL_READ_FROM) {
      expect.soft(fill.read, `${name}: the pixels of its fill read`).toBeGreaterThan(0);
      expect.soft(fill.share, `${name}: its fill drawn in CanvasText ${palette.canvasText}`).toBeGreaterThanOrEqual(FILL_SHARE);
    }
  });
  return computed.length;
};

/** How far each pixel of `pixels` has gone from Canvas toward CanvasText, from 0 to 1, as edgeAsDrawn reads ink */
const inkOf = (pixels: Pixels, palette: SystemColors) => {
  const span = distance(palette.canvas, palette.canvasText);
  return (x: number, y: number): number => {
    const away = pixels.distance(x, y, palette.canvasText);
    return Number.isFinite(away) ? Math.min(1, Math.max(0, 1 - away / span)) : 0;
  };
};

/** One side of a track's edge as drawn: the least ink at any point read along it */
interface TrackEdgeSide {
  side: 'top' | 'right' | 'bottom' | 'left';
  least: number;
}

/**
 * A track's edge as drawn, an outline whose outer side is TRACK_EDGE_REACH px past the track's box. Read
 * as edgeAsDrawn of tests/e2e/utils/forcedColors.ts reads an edge on a box, on the box that outer side
 * draws, round at its two ends as the track is: at points along the straight part of each side, every
 * 3px, 1px clear of its ends, or at the middle of a round end, the ink of the pixels whose middle lies
 * from 1px outside that box to 2px inside it, summed: about 1 for a 1px edge drawn whole there, 0 with
 * none. That stops at the track's box, so the bar inside is not read, nor an edge drawn inside the box
 */
const trackEdgeOf = (ink: (x: number, y: number) => number, track: Box): TrackEdgeSide[] => {
  const [left, top] = [track.left - TRACK_EDGE_REACH, track.top - TRACK_EDGE_REACH];
  const [right, bottom] = [track.left + track.width + TRACK_EDGE_REACH, track.top + track.height + TRACK_EDGE_REACH];
  const radius = Math.min(track.width, track.height) / 2 + TRACK_EDGE_REACH;
  /** The ink of the pixels whose middle lies from 1px outside an edge at `edge` to 2px inside it, going `inward` */
  const across = (edge: number, inward: 1 | -1, at: (middle: number) => number): number => {
    const [from, to] = inward === 1 ? [edge - 1, edge + 2] : [edge - 2, edge + 1];
    let sum = 0;
    for (let middle = Math.ceil(from - 0.5) + 0.5; middle < to; middle++) {
      sum += at(middle);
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
  const [xs, ys] = [along(left + radius, right - radius), along(top + radius, bottom - radius)];
  return [
    { side: 'top', least: Math.min(...xs.map((x) => across(top, 1, (y) => ink(x, y)))) },
    { side: 'right', least: Math.min(...ys.map((y) => across(right, -1, (x) => ink(x, y)))) },
    { side: 'bottom', least: Math.min(...xs.map((x) => across(bottom, -1, (y) => ink(x, y)))) },
    { side: 'left', least: Math.min(...ys.map((y) => across(left, 1, (x) => ink(x, y)))) }
  ];
};

/**
 * Whether a ranked row's bar is drawn apart from its track's edge: along the track's middle row of
 * pixels, from 3px out of its left end to 1px past the bar's, the pixels inked (INKED or more) fall in
 * two runs or more, each started after a blank pixel (BLANK or less), the last of them in the bar's box.
 * An edge drawn inside the track, or against the bar, makes one run with it: a bar of 2px then reads as
 * a thicker end of an empty track
 */
const apartFromEdge = (ink: (x: number, y: number) => number, track: Box, bar: Box): { inks: number[]; apart: boolean } => {
  const y = Math.floor(track.top + track.height / 2) + 0.5;
  const [barLeft, barRight] = [bar.left, bar.left + bar.width];
  const inks: number[] = [];
  let runs = 0;
  let blank = true;
  let lastInBar = false;
  for (let x = Math.floor(track.left - 3) + 0.5; x < barRight + 1; x++) {
    const value = ink(x, y);
    inks.push(Math.round(value * 100) / 100);
    if (value >= INKED) {
      if (blank) {
        runs++;
        lastInBar = false;
      }
      blank = false;
      lastInBar ||= x > barLeft && x < barRight;
    } else if (value <= BLANK) {
      blank = true;
    }
  }
  return { inks, apart: runs >= 2 && lastInBar };
};

/**
 * The bars of a card of ranked rows, each in its track, drawn in forced colors: each bar as
 * expectBarsDrawn reads it; each track with its 1px edge in CanvasText, 1px outside its box, whole on its
 * four sides; and each bar apart from that edge
 */
const expectRankedBarsDrawn = async (page: Page, card: Locator, label: string, palette: SystemColors): Promise<void> => {
  const bars = card.locator('.animate-rank-fill');
  const count = await expectBarsDrawn(page, bars, label, palette, { thinReadApart: true });
  const [barsRead, tracks] = [await computedOfAll(bars), await computedOfAll(bars.locator('..'))];
  expect(tracks, `${label}: a track for each bar`).toHaveLength(count);
  const ink = inkOf(await pixelsOf(page, around(tracks.map(({ box }) => box))), palette);
  tracks.forEach((track, index) => {
    const name = `${label}, track ${String(index + 1)} of ${String(count)}`;
    const sides = trackEdgeOf(ink, track.box);
    const apart = apartFromEdge(ink, track.box, barsRead[index].box);
    test.info().annotations.push({ type: 'track', description: JSON.stringify({ name, ...track, bar: barsRead[index].box, sides, apart }) });
    expect.soft(track.outline, `${name}: its edge, 1px solid CanvasText 1px outside its box`).toBe(`1px solid ${palette.canvasText} 1px`);
    for (const side of sides) {
      expect.soft(side.least, `${name}: its edge's ${side.side} side, in CanvasText ${palette.canvasText}`).toBeGreaterThanOrEqual(EDGE_INK);
    }
    expect
      .soft(apart.apart, `${name}: its bar, ${barsRead[index].box.width.toFixed(2)}px long, drawn apart from its edge (ink along its middle row: ${apart.inks.join(' ')})`)
      .toBe(true);
  });
};

/**
 * A bar hovered, still drawn in CanvasText: `column` is what the pointer goes on, `bar` the bar in it.
 * Read again with the pointer put back until it is, as a hover is (readWhileHovering, for its 10s: one
 * read takes a screenshot, and under a load of 300 the first read had not ended at 5s), forced colors
 * held after each hover
 */
const expectHoveredBarDrawn = async (page: Page, column: Locator, bar: Locator, label: string, palette: SystemColors): Promise<void> => {
  await readWhileHovering(
    column,
    async () => {
      await holdForcedColors(page);
      await animationsDone(page);
      const [computed] = await computedOfAll(bar);
      const fill = fillOf(await pixelsOf(page, around([computed.box])), computed.box, palette.canvasText);
      test.info().annotations.push({ type: 'hovered-bar', description: JSON.stringify({ label, ...computed, fill }) });
      return { background: computed.background, drawn: fill.read > 0 && fill.share >= FILL_SHARE };
    }
  ).toEqual({ background: palette.canvasText, drawn: true });
};

test.describe('Forced colors: the bars of Analytics are drawn (My-Prompt-Manager-66e9)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of TAB_SURFACES) {
      test(`the Analytics tab: Prompts used's weekday bars and Most used's bars (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seed(storage, theme);
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
        const analytics = new AnalyticsPage(page);
        await analytics.navigateToAnalyticsTab();
        const weekdays = analytics.getWeekdayBars();
        await expect(weekdays).toHaveCount(7);
        const mostUsed = page.getByRole('region', { name: 'Most used' });
        await expect(mostUsed.getByTestId('most-used-row')).toHaveCount(3);
        await forcedColors(page, theme, true);
        const palette = await systemColors(page);
        test.info().annotations.push({ type: 'palette', description: JSON.stringify(palette) });
        const where = `${surface.name}, ${theme} palette`;

        // Prompts used: the seven weekday bars, the busiest among them
        expect(await expectBarsDrawn(page, weekdays.locator('.animate-bar-grow'), `Prompts used (${where})`, palette)).toBe(7);
        await shootBothWays(page, 'weekdays', surface.name, theme);

        // Most used: each row's bar in its track
        await toMiddle(mostUsed);
        await expectRankedBarsDrawn(page, mostUsed, `Most used (${where})`, palette);
        await shootBothWays(page, 'most-used', surface.name, theme);

        // Last, as a hovered bar not drawn ends the test: a weekday bar hovered, its count above it
        await toMiddle(analytics.getHero());
        await expectHoveredBarDrawn(page, weekdays.nth(6), weekdays.nth(6).locator('.animate-bar-grow'), `Prompts used, Sunday hovered (${where})`, palette);
        await holdForcedColors(page);
        await shoot(page, 'weekday-hovered', surface.name, theme, true);
      });

      test(`Most used with 100, 2 and 1 uses: the bar of 1% stays apart from its track's edge (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seed(storage, theme, ONE_PERCENT, (index) => [1 + (index % 10), 10]);
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
        await new AnalyticsPage(page).navigateToAnalyticsTab();
        const mostUsed = page.getByRole('region', { name: 'Most used' });
        await expect(mostUsed.getByTestId('most-used-row')).toHaveCount(3);
        await forcedColors(page, theme, true);
        const palette = await systemColors(page);
        await toMiddle(mostUsed);
        await expectRankedBarsDrawn(page, mostUsed, `Most used, 100, 2 and 1 uses (${surface.name}, ${theme} palette)`, palette);
        // Off and on again, as shootBothWays turns them before each shot: else its text is drawn one way or another from run to run
        await forcedColors(page, theme, false);
        await forcedColors(page, theme, true);
        await shoot(page, 'one-percent', surface.name, theme, true);
      });
    }

    test(`the full-page view: Prompts used, Most used, the Platforms, the Categories, Daily use and Time of day (analytics, ${theme} palette)`, async ({ page, storage, extensionId }) => {
      await seed(storage, theme);
      await page.setViewportSize(PAGE_SIZE);
      await page.goto(`chrome-extension://${extensionId}/src/analytics.html`);
      const analytics = new AnalyticsPage(page);
      const dailyUse = analytics.getChartCard('Daily use');
      const timeOfDay = analytics.getChartCard('Time of day');
      await expect(dailyUse.getByTestId('chart-pill-fill')).toHaveCount(30);
      await expect(timeOfDay.getByTestId('chart-pill-fill')).toHaveCount(4);
      await expect(analytics.getRankedRows('Platforms')).toHaveCount(4);
      await expect(analytics.getRankedRows('Categories')).toHaveCount(3);
      const mostUsed = page.getByRole('region', { name: 'Most used' });
      await expect(mostUsed.getByTestId('most-used-row')).toHaveCount(4);
      await forcedColors(page, theme, true);
      const palette = await systemColors(page);
      test.info().annotations.push({ type: 'palette', description: JSON.stringify(palette) });
      const where = `analytics, ${theme} palette`;

      // The top of the page: Prompts used, then Most used, brought into view
      expect(await expectBarsDrawn(page, analytics.getWeekdayBars().locator('.animate-bar-grow'), `Prompts used (${where})`, palette)).toBe(7);
      await toMiddle(mostUsed);
      await expectRankedBarsDrawn(page, mostUsed, `Most used (${where})`, palette);
      await shootBothWays(page, 'top', 'analytics', theme);

      // The Platforms and the Categories
      await toMiddle(analytics.getRankedCard('Platforms'));
      await expectRankedBarsDrawn(page, analytics.getRankedCard('Platforms'), `Platforms (${where})`, palette);
      await expectRankedBarsDrawn(page, analytics.getRankedCard('Categories'), `Categories (${where})`, palette);

      // Daily use, a pill a day, and Time of day, a pill each
      await toMiddle(dailyUse);
      expect(await expectBarsDrawn(page, dailyUse.getByTestId('chart-pill-fill'), `Daily use (${where})`, palette)).toBe(30);
      expect(await expectBarsDrawn(page, timeOfDay.getByTestId('chart-pill-fill'), `Time of day (${where})`, palette)).toBe(4);
      await shootBothWays(page, 'charts', 'analytics', theme);

      // Last, as a hovered bar not drawn ends the test: yesterday's pill of Daily use hovered, the band
      // behind it and the tooltip shown
      const yesterday = dailyUse.getByTestId('chart-bar').nth(28);
      await expectHoveredBarDrawn(page, yesterday, yesterday.getByTestId('chart-pill-fill'), `Daily use, yesterday hovered (${where})`, palette);
      await holdForcedColors(page);
      await shoot(page, 'daily-use-hovered', 'analytics', theme, true);
    });
  }
});
