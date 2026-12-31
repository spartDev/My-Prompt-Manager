/**
 * A focus ring as it is drawn (My-Prompt-Manager-ojz.17): its box, from the element's computed
 * outline, and its four sides read back from the pixels of a screenshot. A ring under a fade, cut by
 * a scroll box or not drawn at all shows the surface behind it there instead of its own color, so a
 * side is whole only when, at every pixel along it, the ring's full width is drawn where Chrome puts
 * it: a 2px ring cut from one of its pixels is not, nor, its box on whole pixels, is one drawn a pixel
 * off its place. `ringSides` reads as headless or headed Chrome draws, and says what it accepts in
 * each and where it fails a ring drawn whole (My-Prompt-Manager-sxz7).
 */

import type { Locator, Page } from '@playwright/test';

import { getContrastRatio } from '../../../src/constants/colors';

/** How far, in RGB, a pixel may be from the ring's color and still count as the ring */
export const RING_TOLERANCE = 48;

/** The radius of each of a ring's corners, from its top-left clockwise */
export type Corners = [number, number, number, number];

export interface FocusRing {
  /** The outline's color as Chrome computes it, "rgb(r, g, b)" */
  color: string;
  /** "none" when no ring is drawn (`:focus-visible` false for a ring drawn on it) */
  style: string;
  width: number;
  /** How far the ring reaches past the element's border box: its offset plus its width; under 0 for a ring drawn inside it */
  reach: number;
  /**
   * The radius of the ring's corners: the element's, plus the reach, never under 0 (a ring drawn inside a
   * square element has square corners); when its corners differ, the largest, and `corners` gives each
   */
  radius: number;
  /**
   * Each corner's radius, as `radius` is read, when they differ (a card's first or last row, rounded at
   * two corners alone); unset, every corner's is `radius`
   */
  corners?: Corners;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * The ring of `locator`'s element, in viewport pixels. `expected` gives the width and offset a ring
 * drawn there would have, for an element that draws none (`outline-style: none` computes its width to 0)
 */
export const focusRingOf = (locator: Locator, expected?: { width: number; offset: number }): Promise<FocusRing> =>
  locator.evaluate((element, fallback) => {
    const style = getComputedStyle(element);
    const width = style.outlineStyle === 'none' && fallback ? fallback.width : parseFloat(style.outlineWidth) || 0;
    const offset = style.outlineStyle === 'none' && fallback ? fallback.offset : parseFloat(style.outlineOffset) || 0;
    const box = element.getBoundingClientRect();
    const reach = width + offset;
    // A rounded-full element computes a huge radius: its corners are at most half its box. A ring drawn
    // inside a square element has square corners
    const cornerOf = (radius: string): number => Math.max(0, Math.min(parseFloat(radius) || 0, box.width / 2, box.height / 2) + reach);
    const corners: Corners = [cornerOf(style.borderTopLeftRadius), cornerOf(style.borderTopRightRadius), cornerOf(style.borderBottomRightRadius), cornerOf(style.borderBottomLeftRadius)];
    return {
      color: style.outlineColor,
      style: style.outlineStyle,
      width,
      reach,
      radius: Math.max(...corners),
      ...(corners.every((corner) => corner === corners[0]) ? {} : { corners }),
      left: box.left - reach,
      top: box.top - reach,
      right: box.right + reach,
      bottom: box.bottom + reach
    };
  }, expected);

export interface RingSide {
  side: 'top' | 'right' | 'bottom' | 'left';
  /**
   * How many points were read: along the side's straight part, or, on a side that has none (a pill's
   * rounded end), each row or column of pixels across the middle of its curve
   */
  samples: number;
  /**
   * The farthest any point is from a ring drawn whole there, across the ring's full width, as a
   * distance from the ring's color (`ringSides` says how it is read): the side is whole when this is
   * within RING_TOLERANCE
   */
  worst: number;
  /** The nearest any pixel of the side's band is: no ring is drawn on the side when even this is beyond RING_TOLERANCE */
  best: number;
}

const rgbOf = (color: string): [number, number, number] => {
  const parts = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(color);
  if (!parts) {
    throw new Error(`Not an rgb() color: ${color}`);
  }
  return [Number(parts[1]), Number(parts[2]), Number(parts[3])];
};

/** A piece of the page as drawn, in CSS pixels: how far the pixel at a viewport point is from a color */
export interface Pixels {
  /** Infinity for a point outside the piece read */
  distance: (x: number, y: number, color: string) => number;
  /** The pixel's color at a viewport point, as "#RRGGBB"; null for a point outside the piece read */
  colorAt: (x: number, y: number) => string | null;
}

/** Reads the pixels of the page within `clip` (viewport CSS pixels) from a screenshot */
export const pixelsOf = async (page: Page, clip: { x: number; y: number; width: number; height: number }): Promise<Pixels> => {
  const box = { x: Math.max(0, Math.floor(clip.x)), y: Math.max(0, Math.floor(clip.y)) };
  const area = { ...box, width: Math.ceil(clip.x + clip.width) - box.x, height: Math.ceil(clip.y + clip.height) - box.y };
  // Not animations: 'disabled', which would cancel the scroll-driven animations that draw a fade
  const png = await page.screenshot({ clip: area, scale: 'css' });
  const image = await page.evaluate(async (base64) => {
    const picture = new Image();
    picture.src = `data:image/png;base64,${base64}`;
    await picture.decode();
    const canvas = new OffscreenCanvas(picture.naturalWidth, picture.naturalHeight);
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('No 2d context to read the screenshot');
    }
    context.drawImage(picture, 0, 0);
    const bytes = context.getImageData(0, 0, picture.naturalWidth, picture.naturalHeight).data;
    // One string, not an array: Playwright hands an array back number by number, most of a reading's time (My-Prompt-Manager-7u7u)
    return { width: picture.naturalWidth, height: picture.naturalHeight, base64: btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')) };
  }, png.toString('base64'));
  const data = Buffer.from(image.base64, 'base64');
  /** Where the pixel at a viewport point starts in the image's data; null outside it */
  const indexOf = (x: number, y: number): number | null => {
    const column = Math.floor(x) - area.x;
    const row = Math.floor(y) - area.y;
    if (column < 0 || row < 0 || column >= image.width || row >= image.height) {
      return null;
    }
    return (row * image.width + column) * 4;
  };
  return {
    distance: (x, y, color) => {
      const index = indexOf(x, y);
      if (index === null) {
        return Infinity;
      }
      const [red, green, blue] = rgbOf(color);
      return Math.hypot(data[index] - red, data[index + 1] - green, data[index + 2] - blue);
    },
    colorAt: (x, y) => {
      const index = indexOf(x, y);
      if (index === null) {
        return null;
      }
      return `#${[0, 1, 2].map((channel) => data[index + channel].toString(16).padStart(2, '0')).join('').toUpperCase()}`;
    }
  };
};

/** Each of the ring's corners' radius, from its top-left clockwise */
const cornersOf = (ring: FocusRing): Corners => ring.corners ?? [ring.radius, ring.radius, ring.radius, ring.radius];

/** Points along a straight part, from `from` to `to`, about every 3px; its middle when it has no length */
const along = (from: number, to: number): number[] => {
  if (to - from < 1) {
    return [(from + to) / 2];
  }
  const count = Math.max(2, Math.ceil((to - from) / 3));
  return Array.from({ length: count + 1 }, (_, index) => from + ((to - from) * index) / count);
};

/** How much of a pixel, on one side, a band may leave uncovered and still cover it wholly */
const SLIVER = 0.05;

/**
 * Where two edges of a box, at `from` and `to` along one axis, land when the box is moved by less than
 * half a `grain` either way and snapped to whole `grain`s: one pair for edges on them, up to three
 * otherwise
 */
const snapsOf = (from: number, to: number, grain: number): [number, number][] => {
  const pairs = new Map<string, [number, number]>();
  // Every 128th of a grain: Chrome lays a box out in 64ths of a pixel
  for (let step = -63; step <= 63; step++) {
    const move = (step / 128) * grain;
    const pair: [number, number] = [Math.round((from + move) / grain) * grain, Math.round((to + move) / grain) * grain];
    pairs.set(pair.join(), pair);
  }
  return [...pairs.values()];
};

/**
 * Where a side's straight part runs along it, between `start` and `end`, the ends of the ring's box
 * there, whose corners are rounded by `radii`: past a corner rounded by the ring's `width` or more; up
 * to a square one (rounded less, as on a ring drawn inside a square element), its corner square
 * included, as far as the last pixel the box covers at every place it is snapped to on `grains`: a box
 * between two pixels is drawn from one or the other
 */
const straightPart = (start: number, end: number, [startRadius, endRadius]: [number, number], width: number, grains: number[]): [number, number] => {
  const snaps = grains.flatMap((grain) => snapsOf(start, end, grain));
  return [
    startRadius >= width ? start + startRadius : Math.ceil(Math.max(...snaps.map(([from]) => from))) + 0.5,
    endRadius >= width ? end - endRadius : Math.floor(Math.min(...snaps.map(([, to]) => to))) - 0.5
  ];
};

/** Every pixel along a straight part, from `from` to `to`, its two ends included; its middle when it has no length */
const pixelsAlong = (from: number, to: number): number[] => {
  if (to - from < 1) {
    return [(from + to) / 2];
  }
  const centers: number[] = [];
  for (let pixel = Math.floor(from); pixel < to; pixel++) {
    if (pixel + 0.5 > from && pixel + 0.5 < to) {
      centers.push(pixel + 0.5);
    }
  }
  return [from, ...centers, to];
};

/** Whether each browser context's Chrome runs headless */
const headlessBrowsers = new WeakMap<object, Promise<boolean>>();

/**
 * Whether the Chrome running `page` is headless: its own user agent, which no page's emulation changes,
 * names it HeadlessChrome (its product reads Chrome either way)
 */
const isHeadless = (page: Page): Promise<boolean> => {
  const context = page.context();
  let headless = headlessBrowsers.get(context);
  if (!headless) {
    headless = (async () => {
      const session = await context.newCDPSession(page);
      try {
        const { userAgent } = await session.send('Browser.getVersion');
        return userAgent.includes('HeadlessChrome/');
      } finally {
        await session.detach();
      }
    })();
    headlessBrowsers.set(context, headless);
  }
  return headless;
};

/** The centers of the pixels a band from `from` to `to` covers, across a side */
const pixelsAcross = (from: number, to: number): number[] => {
  const centers: number[] = [];
  for (let pixel = Math.floor(from); pixel < Math.ceil(to); pixel++) {
    centers.push(pixel + 0.5);
  }
  return centers;
};

export interface RingReading {
  /**
   * Read as headless Chrome draws a ring, on whole pixels (true), or as headed Chrome draws it, on half
   * pixels too (false); unset, as the Chrome running the page draws it, which its user agent names. A
   * layer moved by half a pixel has headless Chrome draw as headed Chrome does
   */
  headless?: boolean;
}

/**
 * Reads the four sides of `ring` from a screenshot of the page: at every pixel along each side's
 * straight part, between its own two corners, each rounded by its radius (`corners`), where the ring's
 * box puts it, or, on a side that has none (a pill's rounded end), at each row or column of pixels
 * across the middle of its curve, within 30 degrees of the side. The rounded corners of a side that has
 * a straight part are not read. A square corner, rounded less than the ring's width (a ring drawn
 * inside a square element), is: the straight parts of the two sides that meet there run to it.
 *
 * Each side is read at every place Chrome may draw the ring and keeps the best: around the element's
 * box moved by less than half a pixel and snapped to whole pixels (headless, a busy starter chip whose
 * box starts at 25.5 is drawn from 25 one run and from 26 the next): one place for a box on whole
 * pixels, up to nine otherwise. Headed, also around the box moved by less than a quarter of a pixel
 * and snapped to half pixels (headed Chrome draws a box that starts at x.25 from x.5).
 *
 * At each point of a place, it reads the band of the ring's width across the side, and the pixels
 * that band meets (on a curve, as it crosses the pixel's own row). The surface is the farthest from
 * the ring's color of the two pixels just outside them and the one just inside; a pixel's ink is how
 * far its color has gone from the surface toward the ring's, from 0 to 1, and on a straight part no
 * more than the share of the pixel the band covers. A point reads the largest of:
 *
 * - the farthest from the ring's color of the pixels the band covers wholly (all but a twentieth of
 *   the pixel), each held to RING_TOLERANCE;
 * - on a curve, the `width` - 1 nearest the ring's color of the pixels the band meets: one pixel of a
 *   2px ring;
 * - the ink missing from the pixels the band meets against the band's length there, spread over
 *   `width` pixels: the surface's distance from the ring's color, times the pixels of ink missing,
 *   over `width`. The pixels the band covers in part, at a half-pixel place or along a curve, which
 *   Chrome antialiases, count by their ink.
 *
 * What it accepts, and where it fails a ring drawn whole:
 *
 * - Headless, every place is on whole pixels: each pixel a straight side is drawn on is held to
 *   RING_TOLERANCE by its own color, wherever the box starts (on the Welcome's light colors, the
 *   scrollbar thumb's color over one reads 66.7, the Packs grid's line 113.5, the surface at half 122.3).
 * - Headed on macOS, Chrome draws a side whose box is between two pixels across three, half a pixel, a
 *   pixel and half a pixel: its middle pixel is held and its halves count by their ink, half a pixel
 *   at most. Drawn up to a quarter of a pixel thin, as headed Chrome draws a Welcome Pack's (30.9 in
 *   light, 25.6 in dark), it reads up to an eighth of the surface's distance from the ring's color;
 *   with a half cut off, 59 to 71. A color over a half counts by its ink, so one at least halfway from
 *   the surface's to the ring's reads whole there: the scrollbar thumb's, the Packs grid's line's.
 * - Headed, Chrome draws the content of a scroll box scrolled by a fraction of a pixel at a whole
 *   offset: a ring in it is drawn half a pixel off its box, which this reads beyond the tolerance
 *   when its box is on whole pixels, as main does (welcome-a11y's Writing at 320 x 500, scrolled by
 *   17.5px: its bottom side reads 183.9 in light, 152.8 in dark).
 * - A ring cut from one of its pixels or not drawn reads beyond the tolerance, and so does one drawn a
 *   pixel off a box on whole pixels. Around a box between two pixels, a ring drawn a pixel off reads
 *   beyond it on the sides it moved away from; on the two it moved toward, Chrome can draw it on a
 *   place read, and they read whole, as main reads them.
 * - A 1px ring's ink is not spread over two pixels. Headless, on a curve, where Chrome's antialiasing
 *   leaves up to a fifth of a pixel short, a pill's 1px ring drawn whole reads 41.4 on its left end
 *   and 40.0 on its right on the Welcome's light surface, and 57.0 and 57.6 on its dark one, beyond
 *   the tolerance; headed, 3.3 at most. welcome-add-failure reads the Welcome's Try again, a 2px ring,
 *   as a 1px band on a pill, in light.
 * - With no pixel beside the band told apart from the ring's color (past the screen's edge, around an
 *   element filled with it), the ring is whole on a run of `width` pixels of its color.
 * - At a square corner, a side is read as far as the last pixel its box covers at every place: on a
 *   box on whole pixels, every pixel of the corner, its corner square read by both sides that meet
 *   there (painted out, or a gap of one pixel 2px from it, reads beyond the tolerance). Around a box
 *   between two pixels, the column or row at its very end that only some places draw is read by the
 *   side whose band it is alone, and with the box between two pixels both ways, the corner's outermost
 *   pixel by neither. A rounded corner is not read: a gap in it, off the straight parts, reads whole
 */
export const ringSides = async (page: Page, ring: FocusRing, { headless }: RingReading = {}): Promise<RingSide[]> => {
  const onWholePixels = headless ?? (await isHeadless(page));
  // Where Chrome may draw the ring: around its element's box snapped to whole pixels; headed, to half pixels too
  const grains = onWholePixels ? [1] : [1, 0.5];
  // The ring and 3px around it, the surface beside it
  const pixels = await pixelsOf(page, { x: ring.left - 3, y: ring.top - 3, width: ring.right - ring.left + 6, height: ring.bottom - ring.top + 6 });
  const distanceAt = (x: number, y: number): number => pixels.distance(x, y, ring.color);
  const width = Math.max(1, Math.round(ring.width));
  const [topLeft, topRight, bottomRight, bottomLeft] = cornersOf(ring);
  // Every pixel along each side's straight part, as the ring's box puts it: the same points at every place
  const straight = {
    top: pixelsAlong(...straightPart(ring.left, ring.right, [topLeft, topRight], ring.width, grains)),
    right: pixelsAlong(...straightPart(ring.top, ring.bottom, [topRight, bottomRight], ring.width, grains)),
    bottom: pixelsAlong(...straightPart(ring.left, ring.right, [bottomLeft, bottomRight], ring.width, grains)),
    left: pixelsAlong(...straightPart(ring.top, ring.bottom, [topLeft, bottomLeft], ring.width, grains))
  };
  /**
   * How far the ring's outer and inner edges are inside its box at `overhang` past a side's straight
   * part, along its corner rounded by `radius`: 0 and the ring's width on the straight part, and along a
   * corner rounded less than the ring's width (a ring drawn inside a square element, whose radius is 0)
   */
  const insetAt = (overhang: number, radius: number): [number, number] => {
    const inner = Math.max(0, radius - ring.width);
    return [radius - Math.sqrt(Math.max(0, radius ** 2 - overhang ** 2)), Math.max(ring.width, radius - Math.sqrt(Math.max(0, inner ** 2 - overhang ** 2)))];
  };
  /** The four sides of a ring drawn in `box`, its corners rounded by `corners` */
  const sidesIn = (box: Pick<FocusRing, 'left' | 'top' | 'right' | 'bottom'> & { corners: Corners }): RingSide[] => {
    /**
     * One side, from `start` to `end` of the box along it, its corners at those ends rounded by `radii`,
     * its straight part between them; `at` reads a pixel by its point along the side and its place
     * across; `edge` is the ring's box on that side, `inward` the way into it
     */
    const side = (name: RingSide['side'], [start, end]: [number, number], [startRadius, endRadius]: [number, number], at: (point: number, across: number) => number, edge: number, inward: 1 | -1, along: number[]): RingSide => {
      const [from, to] = [start + startRadius, end - endRadius];
      const inner = Math.max(0, Math.min(startRadius, endRadius) - ring.width);
      const curved = to - from < 1;
      const middle = (from + to) / 2;
      // Within 30 degrees of the side, the curve's middle rows: half its inner radius either way
      const points = curved && inner >= 1 ? pixelsAcross(middle - inner / 2, middle + inner / 2) : along;
      const overhang = (spot: number): number => Math.max(0, from - spot, spot - to);
      /** Where two insets from the ring's box lie across the page, the outer first */
      const span = (outer: number, inside: number): [number, number] => {
        const [a, b] = [edge + inward * outer, edge + inward * inside];
        return [Math.min(a, b), Math.max(a, b)];
      };
      const read = (point: number): { worst: number; best: number } => {
        const distance = (across: number): number => at(point, across);
        // The corner nearer the point
        const radius = point < middle ? startRadius : endRadius;
        const [outer, inside] = insetAt(overhang(point), radius);
        // On a curve, the row of pixels at `point` meets the ring over its own height, where it curves least and most
        const row = curved ? [point - 0.5, point + 0.5] : [point];
        const least = curved && row[0] <= to && row[row.length - 1] >= from ? 0 : Math.min(...row.map(overhang));
        const most = Math.max(...row.map(overhang));
        const [nearestOuter, nearestInside] = insetAt(least, radius);
        const [farthestOuter, farthestInside] = insetAt(most, radius);
        const touched = pixelsAcross(...span(nearestOuter, farthestInside));
        const [whollyFrom, whollyTo] = span(farthestOuter, nearestInside);
        // A pixel the band leaves no more than a sliver of, a twentieth, on each side counts as covered wholly
        const wholly = touched.filter((across) => across - 0.5 >= whollyFrom - SLIVER && across + 0.5 <= whollyTo + SLIVER);
        const distances = touched.map(distance);
        const best = Math.min(Infinity, ...distances);
        const [outermost, innermost] = inward === 1 ? [touched[0], touched[touched.length - 1]] : [touched[touched.length - 1], touched[0]];
        const surface = Math.max(0, ...[outermost - inward, outermost - 2 * inward, innermost + inward].map(distance).filter(Number.isFinite));
        if (surface <= RING_TOLERANCE) {
          const runs = Array.from({ length: Math.max(1, touched.length - width + 1) }, (_, first) => touched.slice(first, first + width));
          return { worst: Math.min(...runs.map((run) => Math.max(...run.map(distance)))), best };
        }
        // On a straight part, a pixel's ink counts up to the share of it the band covers: ink past the band makes up for nothing
        const [bandFrom, bandTo] = span(outer, inside);
        const ink = distances.reduce((sum, pixel, index) => {
          const share = curved ? 1 : Math.max(0, Math.min(touched[index] + 0.5, bandTo) - Math.max(touched[index] - 0.5, bandFrom));
          return sum + Math.min(share, Math.max(0, 1 - pixel / surface));
        }, 0);
        const shortfall = (surface * Math.max(0, inside - outer - ink)) / width;
        const core = curved && width > 1 ? ([...distances].sort((a, b) => a - b)[width - 2] ?? Infinity) : 0;
        const held = Math.max(core, ...wholly.map(distance));
        return { worst: Math.max(held, shortfall), best };
      };
      const readings = points.map(read);
      return { side: name, samples: points.length, worst: Math.max(...readings.map((reading) => reading.worst)), best: Math.min(...readings.map((reading) => reading.best)) };
    };
    const [boxTopLeft, boxTopRight, boxBottomRight, boxBottomLeft] = box.corners;
    return [
      side('top', [box.left, box.right], [boxTopLeft, boxTopRight], (x, y) => distanceAt(x, y), box.top, 1, straight.top),
      side('right', [box.top, box.bottom], [boxTopRight, boxBottomRight], (y, x) => distanceAt(x, y), box.right, -1, straight.right),
      side('bottom', [box.left, box.right], [boxBottomLeft, boxBottomRight], (x, y) => distanceAt(x, y), box.bottom, -1, straight.bottom),
      side('left', [box.top, box.bottom], [boxTopLeft, boxBottomLeft], (y, x) => distanceAt(x, y), box.left, 1, straight.left)
    ];
  };
  // A corner rounded to half the ring's box, a pill's end, is rounded to half the box it is drawn in
  const half = Math.min(ring.right - ring.left, ring.bottom - ring.top) / 2 - 1e-6;
  const snapped = (grain: number): RingSide[][] =>
    snapsOf(ring.left, ring.right, grain).flatMap(([left, right]) =>
      snapsOf(ring.top, ring.bottom, grain).map(([top, bottom]) => {
        const drawn = (radius: number): number => (radius >= half ? Math.min(right - left, bottom - top) / 2 : radius);
        return sidesIn({ left, top, right, bottom, corners: [drawn(topLeft), drawn(topRight), drawn(bottomRight), drawn(bottomLeft)] });
      })
    );
  const places = grains.flatMap(snapped);
  return places[0].map((first, index) =>
    places.reduce((better, sides) => {
      const other = sides[index];
      return { ...(other.worst < better.worst ? other : better), best: Math.min(better.best, other.best) };
    }, first)
  );
};

export interface RingContrast {
  /** The lowest ratio at any point read, by the app's getContrastRatio (scripts/contrast.ts prints the same) */
  lowest: number;
  /** The ring's pixel and the surface's at that point, "#RRGGBB" */
  ring: string;
  surface: string;
  samples: number;
}

/**
 * The contrast of `ring` as drawn (My-Prompt-Manager-tg6l): read from a screenshot along its top and
 * bottom straight parts, at each point the pixel of its band nearest its computed color, against the
 * pixel just outside the band, the surface beside the ring. A ring under an opacity is drawn mixed with
 * that surface, and reads lower than its color would. Its left and right sides are left out, where a
 * neighbor can sit within a pixel of the ring
 */
export const ringContrast = async (page: Page, ring: FocusRing): Promise<RingContrast> => {
  const pixels = await pixelsOf(page, { x: ring.left - 2, y: ring.top - 2, width: ring.right - ring.left + 4, height: ring.bottom - ring.top + 4 });
  const [topLeft, topRight, bottomRight, bottomLeft] = cornersOf(ring);
  // The rows a band of the ring's width covers from `start`, and the row just outside it
  const bandFrom = (start: number): number[] =>
    Array.from({ length: Math.ceil(start + ring.width) - Math.floor(start) }, (_, index) => Math.floor(start) + index + 0.5);
  // Along each straight part, as `ringSides` reads it on whole pixels
  const sides = [
    { band: bandFrom(ring.top), outside: Math.floor(ring.top) - 0.5, columns: along(...straightPart(ring.left, ring.right, [topLeft, topRight], ring.width, [1])) },
    { band: bandFrom(ring.bottom - ring.width), outside: Math.ceil(ring.bottom) + 0.5, columns: along(...straightPart(ring.left, ring.right, [bottomLeft, bottomRight], ring.width, [1])) }
  ];
  let lowest: Omit<RingContrast, 'samples'> | null = null;
  let samples = 0;
  for (const { band, outside, columns } of sides) {
    for (const x of columns) {
      const row = band.reduce((nearest, y) => (pixels.distance(x, y, ring.color) < pixels.distance(x, nearest, ring.color) ? y : nearest));
      const drawn = pixels.colorAt(x, row);
      const surface = pixels.colorAt(x, outside);
      if (drawn === null || surface === null) {
        continue;
      }
      samples += 1;
      const ratio = getContrastRatio(drawn, surface);
      if (lowest === null || ratio < lowest.lowest) {
        lowest = { lowest: ratio, ring: drawn, surface };
      }
    }
  }
  if (lowest === null) {
    throw new Error('No point of the ring could be read');
  }
  return { ...lowest, samples };
};

/** Resolves once every finite animation and transition of the page has ended (a spinner turns for good) */
export const animationsDone = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.timeline instanceof DocumentTimeline && animation.effect?.getComputedTiming().endTime !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined))
    );
  });

export interface DrawnFocus {
  /** Its opacity times every ancestor's: under 1, the ring it draws is dimmed with it */
  opacity: number;
  cursor: string;
  ring: FocusRing;
  sides: RingSide[];
  contrast: RingContrast;
}

/**
 * The element with the keyboard, as drawn (My-Prompt-Manager-tg6l, My-Prompt-Manager-bbit): its
 * opacity times its ancestors', its cursor, its ring's box and four sides, and the ring's lowest
 * contrast against the surface beside it. Read with the pointer away, once the page's finite
 * animations have ended
 */
export const focusedAsDrawn = async (page: Page): Promise<DrawnFocus> => {
  await page.mouse.move(1, 1);
  await animationsDone(page);
  const focused = page.locator(':focus');
  const { opacity, cursor } = await focused.evaluate((element) => {
    let product = 1;
    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      product *= Number(getComputedStyle(node).opacity);
    }
    return { opacity: product, cursor: getComputedStyle(element).cursor };
  });
  const ring = await focusRingOf(focused);
  const sides = await ringSides(page, ring);
  const contrast = await ringContrast(page, ring);
  return { opacity, cursor, ring, sides, contrast };
};
