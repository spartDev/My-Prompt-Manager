// @vitest-environment node
/**
 * The Prompt selector's stylesheet stays on the popup's color tokens (src/theme/tokens.css) and
 * on the motion table of the Atelier 1C mockup.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { DURATION, EASE } from '../motion';
import { getSelectorCSS } from '../selectorStyles';

const TOKENS_CSS = readFileSync(path.resolve(__dirname, '../../../theme/tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const declarationsOf = (block: string): Record<string, string> =>
  Object.fromEntries([...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim().replace(/\s+/g, ' ').toLowerCase()]));

/** The block of the first rule whose selector is exactly `selector` */
const blockOf = (css: string, selector: string): string => {
  let start = css.indexOf(`${selector} {`);
  while (start > 0 && !/[\s}]/.test(css[start - 1])) {
    start = css.indexOf(`${selector} {`, start + 1);
  }
  expect(start, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  const open = css.indexOf('{', start);
  return css.slice(open + 1, css.indexOf('}', open));
};

const popup = {
  light: declarationsOf(blockOf(TOKENS_CSS, '@theme static')),
  dark: declarationsOf(blockOf(TOKENS_CSS, '.dark'))
};

const css = getSelectorCSS();

describe('Prompt selector stylesheet: color tokens', () => {
  it('declares the popup tokens on :host with their light values, and on the dark theme with their dark values', () => {
    const light = declarationsOf(blockOf(css, ':host'));
    const dark = declarationsOf(blockOf(css, ':host([data-theme="dark"])'));

    expect(Object.keys(light).length).toBeGreaterThan(10);
    for (const [name, value] of Object.entries(light)) {
      expect(popup.light[name], `${name} is a token of tokens.css`).toBeDefined();
      expect(value, `${name} (light)`).toBe(popup.light[name]);
    }
    // Every token is declared again in dark, with the popup's dark value (or its only value)
    for (const [name, value] of Object.entries(light)) {
      expect(dark[name], `${name} (dark)`).toBe(popup.dark[name] ?? value);
    }
    expect(Object.keys(dark).sort()).toEqual(Object.keys(light).sort());
  });

  it('writes no color outside the token declarations', () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[\w-]+\s*:[^;]+;/g, '');
    const literals = rules.match(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab)\(|:\s*(?:white|black)\b/gi) ?? [];

    expect(literals).toEqual([]);
  });

  it('reads only tokens it declares', () => {
    const declared = new Set(Object.keys(declarationsOf(blockOf(css, ':host'))));
    const used = [...css.matchAll(/var\((--(?:background|text|border|scrollbar)-color-[\w-]+|--shadow-[\w-]+)/g)].map(([, name]) => name);

    expect(used.length).toBeGreaterThan(0);
    expect([...new Set(used)].filter((name) => !declared.has(name)), 'tokens read but not declared').toEqual([]);
  });

  it('declares no token it does not read', () => {
    const declared = Object.keys(declarationsOf(blockOf(css, ':host'))).filter((name) => !name.startsWith('--mpm-'));

    expect(declared.filter((name) => !css.includes(`var(${name})`)), 'tokens declared but not read').toEqual([]);
  });
});

describe('Prompt selector stylesheet: motion', () => {
  it('uses the curves and durations of the Atelier 1C motion table', () => {
    expect(EASE).toEqual({ spring: 'cubic-bezier(0.34, 1.56, 0.64, 1)', sheet: 'cubic-bezier(0.32, 0.72, 0, 1)' });
    expect(DURATION).toMatchObject({ open: 420, close: 180, row: 350, step: 400, tab: 250, button: 300 });
  });

  it('opens with a spring from 14px lower and 92% of its size, from its bottom left corner', () => {
    expect(css).toContain(`animation: mpm-pick 420ms ${EASE.spring} both`);
    expect(css).toMatch(/@keyframes mpm-pick \{\s*from \{ opacity: 0; transform: translateY\(var\(--mpm-shift\)\) scale\(0\.92\); \}/);
    expect(css).toContain('--mpm-shift: 14px');
    expect(css).toContain('transform-origin: bottom left');
  });

  it('closes in 180ms, eased, towards 10px lower and 95% of its size', () => {
    expect(css).toContain('animation: mpm-pick-out 180ms ease both');
    expect(css).toMatch(/to \{ opacity: 0; transform: translateY\(var\(--mpm-shift-out\)\) scale\(0\.95\); \}/);
    expect(css).toContain('--mpm-shift-out: 10px');
  });

  it('rows rise 12px with a spring; the variables step slides 26px from the right on the sheet curve', () => {
    expect(css).toContain(`animation: mpm-up 350ms ${EASE.spring} both`);
    expect(css).toContain('from { opacity: 0; transform: translateY(12px); }');
    expect(css).toContain(`animation: mpm-left 400ms ${EASE.sheet} both`);
    expect(css).toContain('from { opacity: 0; transform: translateX(26px); }');
  });

  it('confirms an Insertion with a 450ms spring on the pill and one 1.1s sweep on the sheet curve', () => {
    expect(DURATION).toMatchObject({ inserted: 450, sweep: 1100, insertedStay: 2800 });
    expect(css).toContain(`animation: mpm-inserted 450ms ${EASE.spring} both`);
    expect(css).toContain('from { opacity: 0; transform: translateY(-14px) scale(0.9); }');
    expect(css).toContain(`animation: mpm-sweep 1100ms ${EASE.sheet} both`);
    expect(css).toContain('from { background-position: 120% 0; opacity: 1; }');
    expect(css).toContain('to { background-position: -20% 0; opacity: 0; }');
    // The sweep is drawn over the Platform's input field: it must never take a click meant for it
    expect(blockOf(css, '.mpm-sweep')).toContain('pointer-events: none');
  });

  it('runs every animation and transition for 1ms under reduced motion', () => {
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));

    expect(reduced).toContain('animation-duration: 1ms');
    expect(reduced).toContain('transition-duration: 1ms');
    for (const animated of ['.mpm-popover', '.mpm-row', '.mpm-fill', '.mpm-sweep', '.mpm-inserted']) {
      expect(reduced).toContain(animated);
    }
  });
});

describe('Prompt selector stylesheet: forced colors (My-Prompt-Manager-qofy, My-Prompt-Manager-9jrv)', () => {
  const FORCED = '@media (forced-colors: active)';
  const uncommented = css.replace(/\/\*[\s\S]*?\*\//g, '');
  /** The forced-colors block, up to the reduced-motion one after it, its comments left out */
  const forced = uncommented.slice(uncommented.indexOf(FORCED), uncommented.indexOf('@media (prefers-reduced-motion: reduce)'));
  const SYSTEM_COLORS = /\b(?:Canvas|CanvasText|Highlight|HighlightText|ButtonFace|ButtonText|GrayText|LinkText)\b/g;

  it('writes a system color only in its forced-colors block', () => {
    expect(uncommented.indexOf(FORCED), 'the forced-colors block').toBeGreaterThan(0);
    const outside = uncommented.replace(forced, '');

    expect(outside.match(SYSTEM_COLORS) ?? []).toEqual([]);
  });

  it('draws every dot with a 1px CanvasText edge, and keeps the fill of a dot in its Category\'s own color alone', () => {
    expect(blockOf(forced, '.mpm-dot')).toContain('border: 1px solid CanvasText');
    expect(blockOf(forced, '.mpm-dot[data-category-color="true"]')).toContain('forced-color-adjust: none');
    // A dot in a token's color is forced as every token is: nothing else in the block keeps a color
    expect(forced.match(/forced-color-adjust: none/g)).toHaveLength(1);
  });

  it('marks the active tab with a 3px Highlight bar 2px above its bottom, from its padding on each side', () => {
    const [top, right, bottom, left] = /padding: ([^;]+);/.exec(blockOf(css, '.mpm-tab'))?.[1].split(' ') ?? [];
    const bar = blockOf(forced, '.mpm-tab[aria-selected="true"]::after');

    expect([top, bottom]).toEqual(['0', '0']);
    expect(blockOf(forced, '.mpm-tab[aria-selected="true"]')).toContain('position: relative');
    expect(bar).toContain("content: ''");
    expect(bar).toContain('position: absolute');
    expect(bar).toContain(`right: ${right}`);
    expect(bar).toContain(`left: ${left}`);
    expect(bar).toContain('bottom: 2px');
    expect(bar).toContain('height: 3px');
    expect(bar).toContain('background: Highlight');
  });

  it('rings the selected row with 2px of Highlight 2px inside its box, clear of its border', () => {
    const ring = blockOf(forced, '.mpm-row[aria-selected="true"]');
    const border = Number.parseFloat(/border: ([\d.]+)px/.exec(blockOf(css, '.mpm-row'))?.[1] ?? 'NaN');

    expect(ring).toContain('outline: 2px solid Highlight');
    expect(ring).toContain('outline-offset: -4px');
    expect(border).toBeLessThanOrEqual(2);
  });

  it('edges each filled button with 1px of ButtonText inside its box, and the confirmation of an Insertion with CanvasText around its own', () => {
    const buttons = /\.mpm-close,\s*\.mpm-insert,\s*\.mpm-inserted-undo \{([^}]*)\}/.exec(forced)?.[1] ?? '';
    const pill = blockOf(forced, '.mpm-inserted');
    const pixelsOf = (selector: string, property: string) => Number.parseFloat(new RegExp(`[^-]${property}: ([\\d.]+)px`).exec(blockOf(css, selector))?.[1] ?? 'NaN');

    expect(buttons).toContain('outline: 1px solid ButtonText');
    expect(buttons).toContain('outline-offset: -1px');
    expect(pill).toContain('outline: 1px solid CanvasText');
    // Around its box: Undo's focus ring, 2px wide 2px off it, takes the 4px between the two boxes
    expect(pill).not.toContain('outline-offset');
    expect((pixelsOf('.mpm-inserted', 'height') - pixelsOf('.mpm-inserted-undo', 'height')) / 2).toBe(4);
  });
});

describe('Prompt selector stylesheet: shape', () => {
  it('has balanced braces and no stray value', () => {
    expect((css.match(/{/g) ?? []).length).toBe((css.match(/}/g) ?? []).length);
    expect(css).not.toContain('undefined');
    expect(css).not.toContain('NaN');
  });

  it('gives the popover the radius, border and list height of the mockup', () => {
    const popover = blockOf(css, '.mpm-popover');

    expect(popover).toContain('border-radius: 22px');
    expect(popover).toContain('border: 1px solid var(--border-color-default)');
    expect(popover).toContain('box-shadow: var(--shadow-selector)');
    expect(blockOf(css, '.mpm-list')).toContain('max-height: 230px');
  });
});
