/**
 * Forced colors in a spec (My-Prompt-Manager-sm68, My-Prompt-Manager-uqdb): Chrome's palette, read from
 * the page, and what an element draws there, read back from the pixels. How to emulate forced colors:
 * docs/testing/e2e-focus-rings.md.
 */

import type { Locator, Page } from '@playwright/test';

import { pixelsOf } from './focusRing';

/** The system colors a spec compares with, as Chrome computes them ("rgb(r, g, b)", or "rgba(...)" with an alpha) */
export interface SystemColors {
  canvas: string;
  canvasText: string;
  buttonText: string;
  grayText: string;
  /** With an alpha of 0.8 in Chrome's emulated palettes: rgba(5, 0, 73, 0.8) light, rgba(0, 230, 255, 0.8) dark */
  highlight: string;
  /** Highlight as Chrome draws it over Canvas, "rgb(r, g, b)": rgb(55, 51, 109) light, rgb(0, 184, 204) dark */
  highlightOnCanvas: string;
  /** The text of a selected item, on Highlight: rgb(255, 255, 255) light, rgb(0, 0, 0) dark, as Canvas in both */
  highlightText: string;
}

const channelsOf = (color: string): number[] => {
  const parts = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?/.exec(color);
  if (!parts) {
    throw new Error(`Not an rgb() color: ${color}`);
  }
  return [Number(parts[1]), Number(parts[2]), Number(parts[3]), parts[4] === undefined ? 1 : Number(parts[4])];
};

/** `color` drawn over the opaque `under`, as "rgb(r, g, b)" */
export const drawnOver = (color: string, under: string): string => {
  const [red, green, blue, alpha] = channelsOf(color);
  const below = channelsOf(under);
  return `rgb(${[red, green, blue].map((channel, index) => String(Math.round(channel * alpha + below[index] * (1 - alpha)))).join(', ')})`;
};

/** How far apart two colors are in RGB, alpha left out */
export const distance = (one: string, other: string): number => {
  const [a, b] = [channelsOf(one), channelsOf(other)];
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
};

/** The palette in force, read from a probe that sets each system color: forced colors keep a system color */
export const systemColors = async (page: Page): Promise<SystemColors> => {
  const colors = await page.evaluate(() => {
    const computed = (name: string): string => {
      const probe = document.createElement('span');
      probe.style.color = name;
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    };
    return {
      canvas: computed('Canvas'),
      canvasText: computed('CanvasText'),
      buttonText: computed('ButtonText'),
      grayText: computed('GrayText'),
      highlight: computed('Highlight'),
      highlightText: computed('HighlightText')
    };
  });
  return { ...colors, highlightOnCanvas: drawnOver(colors.highlight, colors.canvas) };
};

/** One side of an edge as drawn */
export interface EdgeSide {
  side: 'top' | 'right' | 'bottom' | 'left';
  samples: number;
  /** The least ink of any point read: about 1 where a 1px edge is drawn whole, 0 where none is */
  least: number;
}

/**
 * The edge of `locator`'s element as drawn in `color` on `surface` (My-Prompt-Manager-uqdb): at points
 * along each side of its border box, every 3px of its straight part less 1px at each end, or the middle
 * of a side whose straight part is under 2px (a pill's end, a round button: all curve), the ink of the
 * pixels from 1px outside the box to 2px inside it, how far each has gone from `surface` toward `color`,
 * from 0 to 1, summed. A 1px edge drawn whole sums to about 1 at each point wherever its box falls on
 * the pixels, as Chrome spreads it over two when it falls between them; with no edge drawn, the pixels
 * there are the surface and the button's fill (both Canvas in forced colors), 0. Read with nothing
 * within 1px outside the box: no focus ring, no neighbour.
 *
 * The 1px left out at each end is the pixel where a rounded corner meets the straight part
 * (My-Prompt-Manager-0i6i): there, a Notification's action in the popup, drawn whole, read 0.75 to 0.78
 * on its top and bottom, and 1 at every other point of its sides
 */
export const edgeAsDrawn = async (page: Page, locator: Locator, { color, surface }: { color: string; surface: string }): Promise<EdgeSide[]> => {
  const { left, top, right, bottom, radius } = await locator.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const corner = parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0;
    return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, radius: Math.min(corner, box.width / 2, box.height / 2) };
  });
  const pixels = await pixelsOf(page, { x: left - 2, y: top - 2, width: right - left + 4, height: bottom - top + 4 });
  const span = distance(surface, color);
  /** The ink of the pixels from 1px outside an edge at `edge` to 2px inside it, going `inward` */
  const inkAcross = (edge: number, inward: 1 | -1, at: (across: number) => number): number => {
    const [from, to] = inward === 1 ? [edge - 1, edge + 2] : [edge - 2, edge + 1];
    let ink = 0;
    for (let pixel = Math.floor(from); pixel < Math.ceil(to); pixel++) {
      const away = at(pixel + 0.5);
      ink += Number.isFinite(away) ? Math.min(1, Math.max(0, 1 - away / span)) : 0;
    }
    return ink;
  };
  /**
   * Points along a side's straight part, from `from` to `to`, every 3px, 1px clear of each end, so past
   * the pixel each end falls in; its middle when that part is under 2px
   */
  const along = (from: number, to: number): number[] => {
    if (to - from < 2) {
      return [(from + to) / 2];
    }
    const [start, end] = [from + 1, to - 1];
    const count = Math.max(2, Math.ceil((end - start) / 3));
    return Array.from({ length: count + 1 }, (_, index) => start + ((end - start) * index) / count);
  };
  const across = { x: along(left + radius, right - radius), y: along(top + radius, bottom - radius) };
  const side = (name: EdgeSide['side'], points: number[], read: (point: number) => number): EdgeSide => ({
    side: name,
    samples: points.length,
    least: Math.min(...points.map(read))
  });
  return [
    side('top', across.x, (x) => inkAcross(top, 1, (y) => pixels.distance(x, y, color))),
    side('right', across.y, (y) => inkAcross(right, -1, (x) => pixels.distance(x, y, color))),
    side('bottom', across.x, (x) => inkAcross(bottom, -1, (y) => pixels.distance(x, y, color))),
    side('left', across.y, (y) => inkAcross(left, 1, (x) => pixels.distance(x, y, color)))
  ];
};
