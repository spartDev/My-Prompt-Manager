/**
 * E2E: the focus ring reader of tests/e2e/utils/focusRing.ts (My-Prompt-Manager-sxz7), on a page of
 * its own. A ring drawn whole reads whole on its four sides wherever its box starts, on a whole pixel
 * or between two, a pill's rounded ends included; a ring with a gap reads beyond RING_TOLERANCE on the
 * side that has it: a pill's end covered, or nicked off its tip; one of its 2 pixels cut by a scroll box
 * or the viewport; half a pixel cut from a side drawn across two; a gap of one pixel along a side; one
 * pixel a side is drawn on in a color beyond the tolerance, or a bar over it; a ring drawn a pixel off
 * its place; no ring drawn.
 *
 * Headed on macOS, Chrome can draw a side that starts between two pixels across both (the Welcome's
 * Packs, the busy Try again), and antialiases a pill's ends; headless, as CI runs, it draws a straight
 * side on whole pixels. `ringSides` reads as the browser draws. A layer moved by half a pixel has
 * headless Chrome draw as headed Chrome does, so a drawing on one is read as headed. After a change to
 * `ringSides`, run this spec both ways: with CI=1, then without (with CI set, the extension fixture
 * launches headless even with --headed).
 */
import type { Page } from '@playwright/test';

import { expect, test } from '../fixtures/extension';
import { type FocusRing, focusRingOf, pixelsOf, RING_TOLERANCE, type RingReading, type RingSide, ringSides } from './focusRing';

/**
 * A Welcome Pack's colors in each theme: focus-primary on bg-app, the Pack in bg-card. Then a bar
 * beyond RING_TOLERANCE of the ring's color yet nearer to it than the surface, and border-input, the
 * line the Packs grid draws above the Packs. The bar is the overlay scrollbar's thumb in light
 * (violet-500, 67 from focus-primary); in dark the thumb is 19 from focus-primary, within the
 * tolerance, so violet-400 (73)
 */
const THEMES = {
  light: { surface: '#F4F1FA', ring: '#6D28D9', fill: '#FFFFFF', bar: '#8B5CF6', line: '#8F87A5' },
  dark: { surface: '#120E1B', ring: '#844BF2', fill: '#231C34', bar: '#A78BFA', line: '#766C8E' }
} as const;

/** A 2px ring 1px off the element, as the starter Category chips draw it */
const RING = { width: 2, offset: 1 };

/** A starter chip's pill, whose ends have no straight part, and a Pack's card */
const SHAPES = {
  pill: { width: 120, height: 32, radius: 9999 },
  card: { width: 200, height: 90, radius: 16 }
} as const;

/** How far past a whole pixel the element starts: on it, a quarter, about a half, and three quarters of a pixel off */
const OFFSETS = [0, 0.25, 0.5, 0.52, 0.75] as const;

/** Where the element starts, before its offset */
const ORIGIN = 40;

const VIEWPORT = { width: 400, height: 300 };

type Sides = Record<RingSide['side'], RingSide>;

interface Drawing {
  theme: keyof typeof THEMES;
  shape: keyof typeof SHAPES;
  offset: number;
  /** No ring: its outline's style `none`, as a ring on `:focus-visible` after a click */
  bare?: boolean;
  /**
   * On a layer moved by half a pixel along one axis, its sides across it drawn across two pixels as
   * headed Chrome draws them. Moved along both, the layer is resampled and its curves blurred: a pill's
   * ends then read about 52, short of their ring's color, which this reader does not take for whole
   */
  layer?: 'x' | 'y';
  /** In a scroll box whose edge on that side is a pixel inside the ring's: the ring's outer pixel cut there */
  clip?: 'left' | 'top';
  /** Filled with the ring's color, as a primary button */
  filled?: boolean;
  /** Against the viewport's right edge, the ring reaching this many pixels past it */
  cut?: number;
  /** The ring drawn this many pixels outside the place it is read at (inside when negative) */
  moved?: number;
  /** The ring's width, RING's when unset */
  width?: number;
  /** How far the ring is off the element (its outline-offset), RING's when unset */
  gap?: number;
}

const bySide = (sides: RingSide[]): Sides => Object.fromEntries(sides.map((side) => [side.side, side])) as Sides;

/** Draws the element on a page of its own, then reads its ring as drawn */
const draw = async (page: Page, { theme, shape, offset, bare, layer, clip, filled, cut, moved = 0, width = RING.width, gap = RING.offset }: Drawing): Promise<{ ring: FocusRing; sides: Sides; reading: RingReading }> => {
  const colors = THEMES[theme];
  const size = SHAPES[shape];
  const reach = gap + width;
  const start = { left: cut === undefined ? ORIGIN + offset : VIEWPORT.width + cut - reach - size.width, top: ORIGIN + offset };
  // A scroll box's edge one pixel inside the ring's outer edge, the element where it would be without it
  const box = { left: clip === 'left' ? start.left - reach + 1 : 0, top: clip === 'top' ? start.top - reach + 1 : 0 };
  const element = `<div id="shape" style="position:absolute;left:${String(start.left - box.left)}px;top:${String(start.top - box.top)}px;width:${String(size.width)}px;height:${String(size.height)}px;border-radius:${String(size.radius)}px;background:${filled ? colors.ring : colors.fill};outline:${String(width)}px ${bare ? 'none' : 'solid'} ${colors.ring};outline-offset:${String(gap + moved)}px"></div>`;
  const wrapper = clip
    ? `position:absolute;overflow:hidden;left:${String(box.left)}px;top:${String(box.top)}px;right:0;bottom:0`
    : layer
      ? `will-change:transform;transform:translate${layer.toUpperCase()}(0.5px)`
      : undefined;
  await page.setViewportSize(VIEWPORT);
  await page.setContent(`<!DOCTYPE html><html><body style="margin:0;background:${colors.surface}">${wrapper ? `<div style="${wrapper}">${element}</div>` : element}</body></html>`);
  const drawn = await focusRingOf(page.locator('#shape'), { width, offset: gap });
  // Read where the ring would be without the move
  const ring = { ...drawn, reach: drawn.reach - moved, radius: drawn.radius - moved, left: drawn.left + moved, top: drawn.top + moved, right: drawn.right - moved, bottom: drawn.bottom - moved };
  // A layer moved by half a pixel has headless Chrome draw the ring as headed Chrome does: read as headed
  const reading: RingReading = layer ? { headless: false } : {};
  const sides = await ringSides(page, ring, reading);
  test.info().annotations.push({ type: 'ring', description: JSON.stringify({ theme, shape, offset, layer, clip, filled, cut, moved, width, gap, reading, ring, sides }) });
  return { ring, sides: bySide(sides), reading };
};

/**
 * Covers the page from `left` to `right` and `top` to `bottom` (viewport pixels) with a box of `color`,
 * in place of the box covered before, then reads `ring` again as the drawing is read
 */
const cover = async (page: Page, ring: FocusRing, color: string, box: { left: number; top: number; right: number; bottom: number }, reading: RingReading = {}): Promise<Sides> => {
  await page.evaluate(({ color, box }) => {
    document.getElementById('cover')?.remove();
    const over = document.createElement('div');
    over.id = 'cover';
    over.style.cssText = `position:absolute;left:${String(box.left)}px;top:${String(box.top)}px;width:${String(box.right - box.left)}px;height:${String(box.bottom - box.top)}px;background:${color}`;
    document.body.append(over);
  }, { color, box });
  const sides = await ringSides(page, ring, reading);
  test.info().annotations.push({ type: 'ring', description: JSON.stringify({ covered: { color, box }, reading, ring, sides }) });
  return bySide(sides);
};

/**
 * The rows of the top side and the columns of the right side the ring is drawn on, at their middle:
 * the pixels within RING_TOLERANCE of its color, outer first
 */
const drawnPixels = async (page: Page, ring: FocusRing): Promise<{ rows: number[]; columns: number[] }> => {
  const pixels = await pixelsOf(page, { x: ring.left - 3, y: ring.top - 3, width: ring.right - ring.left + 6, height: ring.bottom - ring.top + 6 });
  const middle = { x: Math.floor((ring.left + ring.right) / 2) + 0.5, y: Math.floor((ring.top + ring.bottom) / 2) + 0.5 };
  const rows: number[] = [];
  const columns: number[] = [];
  for (let step = -2; step <= 4; step++) {
    const row = Math.floor(ring.top) + step;
    if (pixels.distance(middle.x, row + 0.5, ring.color) <= RING_TOLERANCE) {
      rows.push(row);
    }
    const column = Math.floor(ring.right) - 1 - step;
    if (pixels.distance(column + 0.5, middle.y, ring.color) <= RING_TOLERANCE) {
      columns.push(column);
    }
  }
  return { rows, columns };
};

/** Each side but `except` read whole */
const expectWhole = (sides: Sides, what: string, except?: RingSide['side']): void => {
  for (const side of Object.values(sides)) {
    if (side.side !== except) {
      expect.soft(side.worst, `${what}: its ${side.side} side`).toBeLessThanOrEqual(RING_TOLERANCE);
    }
  }
};

test.describe('The focus ring reader', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`a ring drawn whole reads whole on its four sides, its box on a whole pixel or between two; a pill's rounded ends are read across their curve (${theme})`, async ({ page }) => {
      for (const shape of ['pill', 'card'] as const) {
        for (const offset of OFFSETS) {
          const what = `${shape} at +${String(offset)}px`;
          const { sides } = await draw(page, { theme, shape, offset });
          expectWhole(sides, what);
          if (shape === 'pill') {
            // No straight part at its ends: the rows across the middle of the curve, not its tip alone
            expect.soft(sides.left.samples, `${what}: rows read across its left end`).toBeGreaterThanOrEqual(10);
            expect.soft(sides.right.samples, `${what}: rows read across its right end`).toBeGreaterThanOrEqual(10);
          }
        }
      }
    });

    test(`a 1px ring drawn whole reads whole on a card's four sides and a pill's straight ones, its box on a whole pixel or between two; a pill's rounded ends read between two pixels as on a whole one (${theme})`, async ({ page }) => {
      const pill = (await draw(page, { theme, shape: 'pill', offset: 0, width: 1 })).sides;
      for (const offset of OFFSETS) {
        expectWhole((await draw(page, { theme, shape: 'card', offset, width: 1 })).sides, `card at +${String(offset)}px`);
        const { sides } = await draw(page, { theme, shape: 'pill', offset, width: 1 });
        const what = `pill at +${String(offset)}px`;
        expect.soft(sides.top.worst, `${what}: its top side`).toBeLessThanOrEqual(RING_TOLERANCE);
        expect.soft(sides.bottom.worst, `${what}: its bottom side`).toBeLessThanOrEqual(RING_TOLERANCE);
        // A 1px ring's rounded ends, Chrome's antialiasing a fifth of a pixel short, read up to about 58 drawn whole (`ringSides`)
        expect.soft(sides.left.worst, `${what}: its left end, against the pill at +0px`).toBeLessThanOrEqual(pill.left.worst + 5);
        expect.soft(sides.right.worst, `${what}: its right end, against the pill at +0px`).toBeLessThanOrEqual(pill.right.worst + 5);
      }
    });

    test(`a ring on a layer moved by half a pixel, its sides across the move drawn across two pixels, reads whole (${theme})`, async ({ page }) => {
      for (const shape of ['pill', 'card'] as const) {
        for (const layer of ['x', 'y'] as const) {
          const { sides } = await draw(page, { theme, shape, offset: 0, layer });
          expectWhole(sides, `${shape} moved by half a pixel along ${layer}`);
        }
      }
    });

    test(`a pill's ring drawn on three sides only, its left end covered, reads beyond the tolerance on its left side alone (${theme})`, async ({ page }) => {
      for (const offset of OFFSETS) {
        const what = `pill at +${String(offset)}px, its left end covered`;
        const { ring } = await draw(page, { theme, shape: 'pill', offset });
        // Half its rounded end, short of where its top and bottom sides turn straight
        const sides = await cover(page, ring, THEMES[theme].surface, { left: ring.left - 3, top: ring.top - 3, right: ring.left + ring.radius / 2, bottom: ring.bottom + 3 });
        expect.soft(sides.left.worst, `${what}: its left side`).toBeGreaterThan(RING_TOLERANCE);
        expectWhole(sides, what, 'left');
      }
    });

    test(`a ring cut from one of its 2 pixels by a scroll box, on a pill's rounded end or a card's straight side, reads beyond the tolerance there (${theme})`, async ({ page }) => {
      for (const offset of [0, 0.5] as const) {
        const pill = await draw(page, { theme, shape: 'pill', offset, clip: 'left' });
        expect.soft(pill.sides.left.worst, `pill at +${String(offset)}px, its left end cut: its left side`).toBeGreaterThan(RING_TOLERANCE);
        expectWhole(pill.sides, `pill at +${String(offset)}px, its left end cut`, 'left');
        const card = await draw(page, { theme, shape: 'card', offset, clip: 'top' });
        expect.soft(card.sides.top.worst, `card at +${String(offset)}px, its top cut: its top side`).toBeGreaterThan(RING_TOLERANCE);
        expectWhole(card.sides, `card at +${String(offset)}px, its top cut`, 'top');
      }
    });

    test(`no ring drawn reads beyond the tolerance on every side, its nearest pixel too, the fill of an element of the ring's color right beside its band included (${theme})`, async ({ page }) => {
      for (const [what, drawing] of [
        ['pill with no ring', { shape: 'pill', offset: 0.5 }],
        ['card with no ring', { shape: 'card', offset: 0.5 }],
        // The pixel past the band's inner edge is the element's: no pixel of the band is the ring's color
        ["card filled with the ring's color, with no ring right against it", { shape: 'card', offset: 0, filled: true, gap: 0 }]
      ] as const) {
        const { sides } = await draw(page, { theme, bare: true, ...drawing });
        for (const side of Object.values(sides)) {
          expect.soft(side.worst, `${what}: its ${side.side} side`).toBeGreaterThan(RING_TOLERANCE);
          expect.soft(side.best, `${what}: its ${side.side} side's nearest pixel`).toBeGreaterThan(RING_TOLERANCE);
        }
      }
    });

    test(`a bar of a color near the ring's over a side, as an overlay scrollbar's thumb, reads beyond the tolerance there: the pixels beside the band do not make up for it (${theme})`, async ({ page }) => {
      const { ring } = await draw(page, { theme, shape: 'card', offset: 0 });
      // Over the right side's straight part and the pixels on each side of it
      const sides = await cover(page, ring, THEMES[theme].bar, { left: ring.right - 4, top: ring.top + ring.radius, right: ring.right + 1, bottom: ring.bottom - ring.radius });
      expect.soft(sides.right.worst, 'the card under the bar: its right side').toBeGreaterThan(RING_TOLERANCE);
      expectWhole(sides, 'the card under the bar', 'right');
    });

    test(`one pixel a straight side is drawn on, in a color beyond the tolerance of the ring's, reads beyond it whatever ink the band has left, its box on a whole pixel or between two: the thumb's color, the surface at half, the Packs grid's line (${theme})`, async ({ page }) => {
      const colors = THEMES[theme];
      const [red, green, blue] = [1, 3, 5].map((start) => parseInt(colors.surface.slice(start, start + 2), 16));
      const paints = [
        ["the bar's color", colors.bar],
        ['the surface at half', `rgba(${String(red)}, ${String(green)}, ${String(blue)}, 0.5)`],
        ["the Packs grid's line", colors.line]
      ] as const;
      for (const offset of [0, 0.25, 0.5, 0.75] as const) {
        const { ring } = await draw(page, { theme, shape: 'card', offset });
        const { rows, columns } = await drawnPixels(page, ring);
        expect.soft(rows.length, `card at +${String(offset)}px: the rows its top side is drawn on`).toBeGreaterThan(0);
        expect.soft(columns.length, `card at +${String(offset)}px: the columns its right side is drawn on`).toBeGreaterThan(0);
        for (const [paint, color] of paints) {
          for (const at of ['outer', 'inner'] as const) {
            const row = at === 'outer' ? rows[0] : rows[rows.length - 1];
            const column = at === 'outer' ? columns[0] : columns[columns.length - 1];
            // One pixel deep, along the side's straight part
            const top = `card at +${String(offset)}px, ${paint} over the ${at} row its top side is drawn on`;
            const underTop = await cover(page, ring, color, { left: ring.left + ring.radius, top: row, right: ring.right - ring.radius, bottom: row + 1 });
            expect.soft(underTop.top.worst, `${top}: its top side`).toBeGreaterThan(RING_TOLERANCE);
            expectWhole(underTop, top, 'top');
            const right = `card at +${String(offset)}px, ${paint} over the ${at} column its right side is drawn on`;
            const underRight = await cover(page, ring, color, { left: column, top: ring.top + ring.radius, right: column + 1, bottom: ring.bottom - ring.radius });
            expect.soft(underRight.right.worst, `${right}: its right side`).toBeGreaterThan(RING_TOLERANCE);
            expectWhole(underRight, right, 'right');
          }
        }
      }
    });

    test(`a gap of one pixel anywhere along a straight side reads beyond the tolerance there, its box on a whole pixel or between two (${theme})`, async ({ page }) => {
      for (const offset of [0, 0.25, 0.5, 0.75] as const) {
        const { ring } = await draw(page, { theme, shape: 'card', offset });
        const start = Math.ceil(ring.left + ring.radius);
        const middle = Math.floor((ring.left + ring.right) / 2);
        // Each column of four where the straight part starts and of four in its middle: no gap between two points read
        for (const column of [start, start + 1, start + 2, start + 3, middle, middle + 1, middle + 2, middle + 3]) {
          const what = `card at +${String(offset)}px, a gap of one pixel at column ${String(column)}`;
          const sides = await cover(page, ring, THEMES[theme].surface, { left: column, top: ring.top - 3, right: column + 1, bottom: ring.top + 3 });
          expect.soft(sides.top.worst, `${what}: its top side`).toBeGreaterThan(RING_TOLERANCE);
          expectWhole(sides, what, 'top');
        }
      }
    });

    test(`a gap in a pill's rounded end off its tip, its upper half covered or a nick of 3 rows, reads beyond the tolerance there (${theme})`, async ({ page }) => {
      for (const offset of [0, 0.5] as const) {
        for (const [what, rows] of [
          ['its upper half covered', (ring: FocusRing) => ({ top: ring.top - 3, bottom: (ring.top + ring.bottom) / 2 - 1 })],
          ['a nick of 3 rows below its tip', (ring: FocusRing) => ({ top: (ring.top + ring.bottom) / 2 + 3, bottom: (ring.top + ring.bottom) / 2 + 6 })]
        ] as const) {
          const { ring } = await draw(page, { theme, shape: 'pill', offset });
          const sides = await cover(page, ring, THEMES[theme].surface, { left: ring.right - ring.radius / 2, right: ring.right + 3, ...rows(ring) });
          expect.soft(sides.right.worst, `pill at +${String(offset)}px, its right end with ${what}: its right side`).toBeGreaterThan(RING_TOLERANCE);
          expectWhole(sides, `pill at +${String(offset)}px, its right end with ${what}`, 'right');
        }
      }
    });

    test(`a ring drawn a pixel outside or inside the place its box gives reads beyond the tolerance on every side, a pill's rounded ends too (${theme})`, async ({ page }) => {
      for (const shape of ['pill', 'card'] as const) {
        for (const moved of [1, -1] as const) {
          const what = `${shape} with its ring drawn a pixel ${moved > 0 ? 'outside' : 'inside'} its place`;
          const { sides } = await draw(page, { theme, shape, offset: 0, moved });
          for (const side of Object.values(sides)) {
            expect.soft(side.worst, `${what}: its ${side.side} side`).toBeGreaterThan(RING_TOLERANCE);
          }
        }
      }
    });

    test(`a side drawn across two pixels and cut through its outer half pixel reads beyond the tolerance there, on a card, a card filled with the ring's color and a pill's rounded end (${theme})`, async ({ page }) => {
      for (const filled of [false, true] as const) {
        const what = `the ${filled ? "card filled with the ring's color" : 'card'} on a layer moved down by half a pixel, its top cut by half a pixel`;
        const { ring, reading } = await draw(page, { theme, shape: 'card', offset: 0, layer: 'y', filled });
        // The ring's top starts half way through a row of pixels: the row it starts in, along its straight part
        const row = Math.floor(ring.top);
        const sides = await cover(page, ring, THEMES[theme].surface, { left: ring.left + ring.radius, top: row, right: ring.right - ring.radius, bottom: row + 1 }, reading);
        expect.soft(sides.top.worst, `${what}: its top side`).toBeGreaterThan(RING_TOLERANCE);
        expectWhole(sides, what, 'top');
      }
      const what = 'the pill on a layer moved right by half a pixel, its left end cut by half a pixel';
      const { ring, reading } = await draw(page, { theme, shape: 'pill', offset: 0, layer: 'x' });
      // The column the ring's left end starts in, and the page beyond it
      const column = Math.floor(ring.left);
      const sides = await cover(page, ring, THEMES[theme].surface, { left: column - 3, top: ring.top - 3, right: column + 1, bottom: ring.bottom + 3 }, reading);
      expect.soft(sides.left.worst, `${what}: its left side`).toBeGreaterThan(RING_TOLERANCE);
      expectWhole(sides, what, 'left');
    });

    test(`a ring whose outer pixel the viewport cuts, around an element filled with the ring's color, reads beyond the tolerance there (${theme})`, async ({ page }) => {
      const { ring, sides } = await draw(page, { theme, shape: 'card', offset: 0, filled: true, cut: 1 });
      expect.soft(ring.right, "the ring's right edge, a pixel past the viewport's").toBe(VIEWPORT.width + 1);
      expect.soft(sides.right.worst, 'the card cut by the viewport: its right side').toBeGreaterThan(RING_TOLERANCE);
      expectWhole(sides, 'the card cut by the viewport', 'right');
    });
  }
});
