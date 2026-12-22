/**
 * A swatch or dot drawn by its fill, in forced colors, read from its computed style and from the pixels
 * (My-Prompt-Manager-6iww): its fill, off its edges, and its 1px edge, at the middle of each side. The
 * popup's Category colors (forced-colors-category-colors.spec.ts) and the Prompt selector's dots
 * (forced-colors-prompt-selector.spec.ts) read them alike. How to emulate forced colors:
 * docs/testing/e2e-focus-rings.md.
 */

import type { Locator, Page } from '@playwright/test';

import { expect, test } from '../fixtures/extension';
import type { Pixels } from './focusRing';
import { animationsDone, pixelsOf } from './focusRing';
import type { SystemColors } from './forcedColors';
import { holdForcedColors } from './forcedColors';

/**
 * How far a pixel of a fill, read off its edges, may be from its color: tighter than RING_TOLERANCE,
 * which an antialiased edge needs (as forced-colors.spec.ts reads a switch's knob)
 */
export const FILL_TOLERANCE = 16;

/** The least ink of an edge drawn whole, summed across it (edgeDrawn): about 1 drawn, 0.36 at most with none */
export const EDGE_INK = 0.75;

/** "#2563EB" as Chrome computes it, "rgb(37, 99, 235)" */
export const rgbOf = (hex: string): string => {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgb(${String(value >> 16)}, ${String((value >> 8) & 255)}, ${String(value & 255)})`;
};

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A color swatch or dot as Chrome computes it */
export interface Computed {
  box: Box;
  adjust: string;
  background: string;
  /** Its text's color: the preview's initial, a Pack's check */
  color: string;
  /** Its top border: "1px solid rgb(0, 0, 0)" */
  border: string;
  shadow: string;
  pressed: string | null;
}

export const computedOf = (locator: Locator): Promise<Computed> =>
  locator.evaluate((element) => {
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return {
      box: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      adjust: style.forcedColorAdjust,
      background: style.backgroundColor,
      color: style.color,
      border: `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`,
      shadow: style.boxShadow,
      pressed: element.getAttribute('aria-pressed')
    };
  });

/** Its box and 8px around it: a ring 2px off a swatch scaled by 1.12 reaches 4.5px past it */
export const around = (box: Box) => ({ x: box.left - 8, y: box.top - 8, width: box.width + 16, height: box.height + 16 });

/**
 * The pixels of its fill, read off its edges: those whose middle lies in the circle 2.5px inside its box
 * (a 1px edge, and the half pixel Chrome may move a box by to draw it on whole pixels, left out), and the
 * share of them within FILL_TOLERANCE of `color`
 */
export const fillOf = (pixels: Pixels, box: Box, color: string): { read: number; share: number } => {
  const [middleX, middleY] = [box.left + box.width / 2, box.top + box.height / 2];
  const radius = Math.min(box.width, box.height) / 2 - 2.5;
  let read = 0;
  let near = 0;
  for (let y = Math.floor(middleY - radius) + 0.5; y <= middleY + radius; y++) {
    for (let x = Math.floor(middleX - radius) + 0.5; x <= middleX + radius; x++) {
      if (Math.hypot(x - middleX, y - middleY) <= radius) {
        read++;
        near += pixels.distance(x, y, color) <= FILL_TOLERANCE ? 1 : 0;
      }
    }
  }
  return { read, share: read === 0 ? 0 : near / read };
};

export const SIDES = ['top', 'right', 'bottom', 'left'] as const;
export type Side = (typeof SIDES)[number];

/**
 * At the middle of `side`, the distance of a pixel from a color: `offset` px out from the box's edge (under
 * 0 inside), in the column (or row) of pixels `lane` across it
 */
export const atSide = (pixels: Pixels, box: Box, side: Side) => {
  const vertical = side === 'top' || side === 'bottom';
  const middle = vertical ? box.left + box.width / 2 : box.top + box.height / 2;
  const edge = { top: box.top, right: box.left + box.width, bottom: box.top + box.height, left: box.left }[side];
  const outward = side === 'top' || side === 'left' ? -1 : 1;
  return {
    /** The two columns (or rows) of pixels nearest the side's middle */
    lanes: [Math.round(middle) - 0.5, Math.round(middle) + 0.5],
    /** The middles of the pixels across the side, from `from` px out of its edge to `to` (under 0 inside), outermost first */
    across: (from: number, to: number): number[] => {
      const centers: number[] = [];
      for (let center = Math.floor(edge - 8) + 0.5; center < edge + 8; center++) {
        const out = (center - edge) * outward;
        if (out >= from && out <= to) {
          centers.push(center);
        }
      }
      return centers.sort((one, other) => (other - one) * outward);
    },
    distance: (lane: number, at: number, color: string): number => (vertical ? pixels.distance(lane, at, color) : pixels.distance(at, lane, color))
  };
};

const channels = (color: string): number[] => {
  const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color);
  if (hex) {
    return hex.slice(1, 4).map((part) => Number.parseInt(part, 16));
  }
  const rgb = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(color);
  if (!rgb) {
    throw new Error(`Not a color: ${color}`);
  }
  return rgb.slice(1, 4).map(Number);
};

/**
 * How much of `edge` a pixel holds, from 0 to 1: the pixel read as `edge` mixed with whichever of `surface`
 * and `fill` explains it best (the nearer to the line from that color to `edge`). A pixel of the fill reads
 * 0 though a dark fill is near CanvasText on a light palette, and one an edge covers in part reads its share
 */
const inkOf = (pixel: string, { edge, fill, surface }: { edge: string; fill: string; surface: string }): number => {
  const [color, toward] = [channels(pixel), channels(edge)];
  const readings = [surface, fill].map((under) => {
    const from = channels(under);
    const span = toward.map((channel, index) => channel - from[index]);
    const length = span.reduce((sum, part) => sum + part * part, 0);
    const share = length === 0 ? 0 : Math.min(1, Math.max(0, span.reduce((sum, part, index) => sum + part * (color[index] - from[index]), 0) / length));
    const residual = Math.hypot(...color.map((channel, index) => channel - (from[index] + share * span[index])));
    return { share, residual };
  });
  // The fill on a tie: a pixel of a fill on the line from the surface to the edge is the fill
  return readings[0].residual < readings[1].residual ? readings[0].share : readings[1].share;
};

/**
 * Whether its 1px edge in `edge` is drawn at the middle of `side`: from 2px outside its box to 3px inside,
 * the ink of the edge (inkOf) in three pixels in a row across it sums to EDGE_INK or more. Chrome spreads a
 * 1px edge over two pixels where it falls between them, and on an 8px dot draws its top about 0.84 in the
 * pixel at its edge and 0.17 in the next. With no edge, a pixel half the fill and half the surface reads
 * 0.36 at most among the 12 colors (Lime on Chrome's light palette), and the others 0
 */
export const edgeDrawn = (pixels: Pixels, box: Box, side: Side, colors: { edge: string; fill: string; surface: string }): boolean => {
  const read = atSide(pixels, box, side);
  const across = read.across(-3, 2);
  return read.lanes.some((lane) => {
    const inks = across.map((at) => {
      const pixel = side === 'top' || side === 'bottom' ? pixels.colorAt(lane, at) : pixels.colorAt(at, lane);
      return pixel === null ? 0 : inkOf(pixel, colors);
    });
    return inks.some((_, index) => inks.slice(index, index + 3).reduce((sum, ink) => sum + ink, 0) >= EDGE_INK);
  });
};

/**
 * Whether a computed box-shadow draws nothing: none, or every layer transparent (Tailwind's shadow-none
 * computes to five transparent layers of 0px)
 */
export const drawsNoShadow = (shadow: string): boolean => shadow === 'none' || shadow.split(/,(?![^(]*\))/).every((layer) => /rgba\([^)]*,\s*0\)/.test(layer));

/**
 * One color swatch or dot in forced colors, kept, with its edge: its computed style (forced-color-adjust
 * none, its color, a 1px edge in CanvasText, no shadow) and its pixels (its fill, and its edge on each
 * side). `content`: it holds a letter or a check, which covers some of its fill. `chosen`: the chosen
 * swatch, whose shadow is its ring, Canvas 2px then CanvasText 4px, and whose edge is not read from the
 * pixels (scaled by 1.12, it is 1.12px wide and off the pixels)
 */
export const expectColorKept = async (
  page: Page,
  element: Locator,
  { color, label, content = false, chosen = false, text }: { color: string; label: string; content?: boolean; chosen?: boolean; text?: string },
  palette: SystemColors,
  pixels?: Pixels
): Promise<Computed> => {
  if (!pixels) {
    // Read with forced colors held, once the screen has settled: a Section's entry moves its rows
    await holdForcedColors(page);
    await page.mouse.move(1, 1);
    await animationsDone(page);
  }
  const computed = await computedOf(element);
  const read = pixels ?? (await pixelsOf(page, around(computed.box)));
  const fill = fillOf(read, computed.box, color);
  const sides = Object.fromEntries(SIDES.map((side) => [side, edgeDrawn(read, computed.box, side, { edge: palette.canvasText, fill: color, surface: palette.canvas })]));
  test.info().annotations.push({ type: 'color-kept', description: JSON.stringify({ label, color, computed, fill, sides }) });
  expect.soft(computed.adjust, `${label}: forced-color-adjust`).toBe('none');
  expect.soft(computed.background, `${label}: its fill, its color`).toBe(color);
  expect.soft(computed.border, `${label}: its edge, 1px in CanvasText`).toBe(`1px solid ${palette.canvasText}`);
  if (text) {
    expect.soft(computed.color, `${label}: its text, in its own color`).toBe(text);
  }
  expect.soft(fill.read, `${label}: the pixels of its fill read`).toBeGreaterThan(0);
  expect.soft(fill.share, `${label}: its fill drawn in ${color}`).toBeGreaterThanOrEqual(content ? 0.5 : 0.95);
  if (chosen) {
    expect.soft(computed.shadow, `${label}: its ring, Canvas 2px then CanvasText 4px`).toBe(`${palette.canvas} 0px 0px 0px 2px, ${palette.canvasText} 0px 0px 0px 4px`);
  } else {
    expect.soft(drawsNoShadow(computed.shadow), `${label}: no shadow, as forced colors draw none (${computed.shadow})`).toBe(true);
    for (const side of SIDES) {
      expect.soft(sides[side], `${label}: its edge's ${side} side, in CanvasText ${palette.canvasText}`).toBe(true);
    }
  }
  return computed;
};
