// @vitest-environment node
/**
 * Color tokens, read from the CSS the extension ships (src/popup.css compiled by Tailwind),
 * so a token edited later that breaks contrast or loses its dark value fails here.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { compile } from '@tailwindcss/node';
import { describe, expect, it } from 'vitest';

import { getContrastRatio, getSoftBadgeColors } from '../../constants/colors';
import { packColors } from '../../welcome/packColors';
import { PACKS } from '../../welcome/packs';
import { getCategoryChipColors, NO_CATEGORY_COLOR, NO_CATEGORY_COLOR_TEXT, SOFT_BADGE_ALPHA } from '../categoryChip';

const POPUP_CSS = path.resolve(__dirname, '../../popup.css');

const buildCss = async (candidates: string[] = []): Promise<string> => {
  const compiler = await compile(readFileSync(POPUP_CSS, 'utf8'), {
    base: path.dirname(POPUP_CSS),
    from: POPUP_CSS,
    onDependency: () => undefined
  });
  return compiler.build(candidates);
};

const declarationsOf = (block: string): Record<string, string> =>
  Object.fromEntries([...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));

/**
 * The compiled rule of a class, its variant included, or undefined when Tailwind generated none.
 * Tailwind 4.3.3 writes a variant into the selector (`.focus-primary:focus {`); earlier versions nested it (`.focus-primary { &:focus {`).
 */
const ruleFor = (css: string, className: string): string | undefined => {
  const selector = `.${className.replace(':', '\\:')}`.replace(/[.\\]/g, '\\$&');
  const start = new RegExp(`${selector}(?=[\\s:{])`).exec(css)?.index;
  return start === undefined ? undefined : css.slice(start, css.indexOf('\n  }\n', start));
};

/** A token written as var(--other) takes the other token's value in the same mode */
const resolveReferences = (own: Record<string, string>, fallback: Record<string, string>): Record<string, string> => {
  const merged = { ...fallback, ...own };
  const resolve = (value: string, depth = 0): string => {
    const reference = /^var\((--[\w-]+)\)$/.exec(value);
    return reference && depth < 10 ? resolve(merged[reference[1]] ?? value, depth + 1) : value;
  };
  return Object.fromEntries(Object.entries(merged).map(([name, value]) => [name, resolve(value)]));
};

/** Literal declarations per mode: light from the theme layer's :root, dark from the .dark override */
const readDeclarations = async (): Promise<{ light: Record<string, string>; dark: Record<string, string> }> => {
  const css = await buildCss();
  const light = /:root,\s*:host\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  const dark = /(?:^|[\s}])\.dark\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
  return { light: declarationsOf(light), dark: declarationsOf(dark) };
};

/** The value every token takes in each mode */
const readTokens = async (): Promise<{ light: Record<string, string>; dark: Record<string, string> }> => {
  const { light, dark } = await readDeclarations();
  return { light: resolveReferences(light, {}), dark: resolveReferences(dark, light) };
};

/** The contrast text is held to, and the contrast of what identifies a control */
const READABLE = 4.5;
const STANDS_OUT = 3;

/** A pair a screen draws: what it is, its foreground and background tokens, and the contrast it is held to */
type ScreenPair = [what: string, foreground: string, background: string, minimum: number];

/** Each level of text, on each of the three surfaces */
const TEXT_LEVELS = ['primary', 'secondary', 'tertiary'];
const TEXT_SURFACES = ['app', 'card', 'subtle'];

/** --text-color-{text} on --background-color-{background}, held to READABLE */
const TEXT_ON_FILLS: Array<[text: string, background: string]> = [
  ['on-accent', 'accent'],
  ['on-accent', 'accent-hover'],
  ['on-accent', 'danger'],
  ['on-accent', 'danger-hover'],
  ['accent-strong', 'accent-selected'],
  ['accent', 'accent-subtle'],
  ['success', 'success-subtle'],
  ['warning', 'warning-subtle'],
  ['danger', 'danger-subtle'],
  ['on-inverse', 'inverse'],
  // A search match is marked under text-primary, in a title and in a preview
  ['primary', 'highlight'],
  // A Platform switched off: its logo square (My-Prompt-Manager-el4.5.3)
  ['tertiary', 'muted'],
  // Empty states and dashed panels
  ['tertiary', 'raised'],
  // The Notification pill: its message, and the glyph on its round
  ['on-inverse-strong', 'inverse'],
  ['on-inverse-mark', 'inverse-mark'],
  ['on-inverse-mark', 'inverse-alert'],
  // The Analytics hero's day labels, and the Tidy up callout
  ['on-inverse-muted', 'inverse'],
  ['callout', 'callout'],
  ['warning', 'card']
];

/** What identifies a control: the token on --background-color-{background}, held to STANDS_OUT */
const CONTROL_MARKS: Array<[mark: string, background: string]> = [
  ['--border-color-input', 'app'],
  ['--border-color-input', 'subtle'],
  ['--border-color-input', 'card'],
  ['--background-color-accent', 'card'],
  ['--ring-color-accent', 'card'],
  ['--ring-color-accent', 'app'],
  ['--outline-color-accent', 'card'],
  // A Segmented Control radio's focus ring lies on its bg-subtle track: 3.01:1 in dark, and one step of green on
  // the dark subtle drops it under. Welcome checks the same pair for its frame; this one stays whatever surface
  // that frame takes (My-Prompt-Manager-36wn)
  ['--outline-color-accent', 'subtle'],
  // A ring inside a warning banner lies on its bg-warning-subtle: Place the icon in a Platform's row whose Toolbar was
  // not found (focus-secondary), the Dismiss of the import report (My-Prompt-Manager-t4c9)
  ['--outline-color-accent', 'warning-subtle'],
  // The other surfaces an accent outline lies on: bg-app (the Section headers' buttons, Full Dashboard, the empty
  // states, Try again of Error Loading Data), bg-callout (Tidy up's Review, the Lookalike callout's Keep both) and
  // bg-danger-subtle (the Dismiss of an import report that stopped) (My-Prompt-Manager-t4c9)
  ['--outline-color-accent', 'app'],
  ['--outline-color-accent', 'callout'],
  ['--outline-color-accent', 'danger-subtle'],
  // The dashed panels of Add a custom site are bg-raised: the method chooser's tiles and Cancel, the form's Add Site
  // and Cancel, the import drawer's Preview Configuration and Cancel draw their ring on it. 3.60:1 in dark, where a
  // raised a little lighter drops it under (My-Prompt-Manager-4i65)
  ['--outline-color-accent', 'raised'],
  // focus-danger: Delete in the Category sheet and the editor, the confirmations' destructive buttons on bg-card;
  // Clear history on Analytics' bg-app. None sits on bg-subtle (My-Prompt-Manager-343i)
  ['--outline-color-danger', 'card'],
  ['--outline-color-danger', 'app'],
  ['--text-color-pin', 'card'],
  ['--background-color-warning', 'card'],
  // The Notification's round, a confirmation's and a failure's
  ['--background-color-inverse-mark', 'inverse'],
  ['--background-color-inverse-alert', 'inverse'],
  // Empty states: the hero's 0 (46px, large text) and the tiles of the Categories illustration
  ['--text-color-on-inverse-dim', 'inverse'],
  ['--text-color-tile-blue', 'app'],
  ['--text-color-tile-pink', 'app'],
  ['--text-color-tile-violet', 'app'],
  ['--scrollbar-color-thumb', 'app'],
  ['--scrollbar-color-thumb', 'card'],
  ['--scrollbar-color-thumb', 'subtle'],
  ['--scrollbar-color-thumb', 'raised'],
  ['--scrollbar-color-thumb', 'muted'],
  // The list of skipped items of the import report scrolls in its banner: bg-warning-subtle, or bg-danger-subtle once
  // the import stopped (DataStorageSection) (My-Prompt-Manager-b24a)
  ['--scrollbar-color-thumb', 'warning-subtle'],
  ['--scrollbar-color-thumb', 'danger-subtle']
];

describe('Color tokens', () => {
  it('primary, secondary and tertiary text are readable (4.5:1) on bg-app, bg-card and bg-subtle, in light and dark', async () => {
    const tokens = await readTokens();

    for (const mode of [tokens.light, tokens.dark]) {
      for (const level of TEXT_LEVELS) {
        for (const surface of TEXT_SURFACES) {
          const text = mode[`--text-color-${level}`];
          const background = mode[`--background-color-${surface}`];
          expect(text, `text/${level}`).toBeDefined();
          expect(background, `bg/${surface}`).toBeDefined();
          expect(getContrastRatio(text, background), `text/${level} on bg/${surface}`).toBeGreaterThanOrEqual(READABLE);
        }
      }
    }
  });

  it('text on colored fills and tints is readable (4.5:1), in light and dark', async () => {
    const tokens = await readTokens();

    for (const mode of [tokens.light, tokens.dark]) {
      for (const [textName, backgroundName] of TEXT_ON_FILLS) {
        const text = mode[`--text-color-${textName}`];
        const background = mode[`--background-color-${backgroundName}`];
        expect(text, `text-${textName}`).toBeDefined();
        expect(background, `bg-${backgroundName}`).toBeDefined();
        expect(getContrastRatio(text, background), `text-${textName} on bg-${backgroundName}`).toBeGreaterThanOrEqual(READABLE);
      }
    }
  });

  it('what identifies a control stands out (3:1) from the surface behind it, in light and dark', async () => {
    const tokens = await readTokens();

    for (const mode of [tokens.light, tokens.dark]) {
      for (const [markName, backgroundName] of CONTROL_MARKS) {
        const mark = mode[markName];
        const background = mode[`--background-color-${backgroundName}`];
        expect(mark, markName).toBeDefined();
        expect(getContrastRatio(mark, background), `${markName} on bg-${backgroundName}`).toBeGreaterThanOrEqual(STANDS_OUT);
      }
    }
  });

  it('an unavailable primary button is bg-accent and text-on-accent at 45% on bg-card, as opaque colors, in light and dark', async () => {
    const tokens = await readTokens();
    const channels = (hex: string): number[] => [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16));
    // `top` at `alpha` over `bottom`, as Chrome draws an opacity
    const over = (top: string, bottom: string, alpha: number): string =>
      `#${channels(top).map((channel, index) => Math.round(alpha * channel + (1 - alpha) * channels(bottom)[index]).toString(16).padStart(2, '0')).join('')}`;

    for (const mode of [tokens.light, tokens.dark]) {
      const card = mode['--background-color-card'];
      expect(mode['--background-color-accent-unavailable']).toBe(over(mode['--background-color-accent'], card, 0.45));
      expect(mode['--text-color-on-accent-unavailable']).toBe(over(mode['--text-color-on-accent'], card, 0.45));
    }
  });

  it('every color token states its dark value, so none keeps its light value by omission', async () => {
    const { light, dark } = await readDeclarations();
    const literalColorTokens = Object.entries(light)
      .filter(([name, value]) => /^--(background|text|border|ring|outline|scrollbar)-color-/.test(name) && !value.startsWith('var('))
      .map(([name]) => name);

    expect(literalColorTokens.length).toBeGreaterThan(0);
    expect(literalColorTokens.filter(name => !(name in dark)), 'tokens with no .dark value').toEqual([]);
  });

  it('every token class of the palette exists and reads its token', async () => {
    const classes = [
      'bg-app', 'bg-card', 'bg-subtle', 'bg-raised', 'bg-muted', 'bg-inverse', 'bg-backdrop',
      'border-default', 'border-divider', 'border-strong', 'border-input',
      'text-primary', 'text-secondary', 'text-tertiary', 'text-faint', 'text-on-inverse', 'text-on-accent',
      'placeholder:text-tertiary',
      'bg-accent', 'bg-accent-hover', 'bg-accent-selected', 'bg-accent-subtle', 'bg-highlight',
      'text-accent', 'text-accent-strong', 'border-accent', 'ring-accent', 'outline-accent',
      'bg-success', 'bg-success-subtle', 'text-success',
      'bg-warning', 'bg-warning-subtle', 'border-warning', 'text-warning',
      'bg-danger', 'bg-danger-hover', 'bg-danger-subtle', 'border-danger', 'text-danger',
      'border-focus', 'border-error', 'outline-danger',
      'text-pin', 'text-on-inverse-strong', 'text-on-inverse-mark', 'bg-inverse-mark', 'bg-inverse-alert', 'bg-inverse-action',
      'bg-inverse-bar', 'bg-inverse-bar-hover', 'text-on-inverse-muted', 'bg-callout', 'text-callout',
      'border-ghost', 'border-inverse-ghost', 'text-on-inverse-dim', 'text-tile-blue', 'text-tile-pink', 'text-tile-violet',
      // The Welcome's inactive progress dot (My-Prompt-Manager-ojz.7)
      'bg-step-dot',
      // The Welcome's primary button and the check of a selected Pack (My-Prompt-Manager-ojz.11)
      'bg-welcome-primary', 'text-on-welcome-primary', 'text-on-pack-check',
      // An unavailable primary button that keeps the keyboard (My-Prompt-Manager-bbit)
      'bg-accent-unavailable', 'text-on-accent-unavailable'
    ];
    const css = await buildCss(classes);

    for (const className of classes) {
      expect(ruleFor(css, className), `.${className}`).toMatch(/var\(--[\w-]+-color-[\w-]+\)/);
    }
  });

  it('the page itself (body, scrollbars, default border) is colored by tokens only', () => {
    const ownRules = readFileSync(POPUP_CSS, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const literalColors = ownRules.match(/#[0-9a-f]{3,8}\b|rgba?\(|--color-[a-z]+-\d+/gi) ?? [];

    expect(literalColors, 'colors written in popup.css instead of tokens').toEqual([]);
    expect(ownRules).toMatch(/body\s*\{[^}]*background:\s*var\(--background-color-app\)/);

    // Every idle scrollbar thumb takes the thumb token, the one checked at 3:1 above
    const thumbs = [
      ...ownRules.matchAll(/scrollbar-color:\s*([^;]+);/g),
      ...ownRules.matchAll(/scrollbar-thumb\s*\{[^}]*background:\s*([^;]+);/g)
    ].map(([, value]) => value.trim());
    expect(thumbs.length).toBeGreaterThan(0);
    for (const thumb of thumbs) {
      expect(thumb, 'scrollbar thumb').toMatch(/^var\(--scrollbar-color-thumb\)/);
    }
  });

  it('the brand gradient runs from the light accent to accent-strong, the same in both modes', async () => {
    const css = await buildCss(['bg-brand']);
    const { light, dark } = await readDeclarations();

    expect(ruleFor(css, 'bg-brand')).toContain('background-image: var(--background-image-brand)');
    expect(light['--background-image-brand']).toBe('linear-gradient(135deg, #6d28d9 0%, #4c1d95 100%)');
    expect(dark['--background-image-brand'], 'no dark override').toBeUndefined();
  });

  it('shadows take the violet tint in light and a stronger black in dark', async () => {
    const shadows = ['shadow-2xs', 'shadow-xs', 'shadow-sm', 'shadow-md', 'shadow-lg', 'shadow-xl', 'shadow-2xl', 'shadow-puck', 'shadow-knob'];
    const css = await buildCss(shadows);
    const { light, dark } = await readTokens();

    for (const className of shadows) {
      const rule = ruleFor(css, className);
      expect(rule, `.${className}`).toMatch(/var\(--shadow-tint-\d+\)/);
      expect(rule, `.${className} uses no black`).not.toContain('rgb(0 0 0');
    }
    for (const tint of ['--shadow-tint-5', '--shadow-tint-10', '--shadow-tint-25']) {
      expect(light[tint], `${tint} light`).toMatch(/^rgba\(45, 25, 90, /);
      expect(dark[tint], `${tint} dark`).toMatch(/^rgba\(0, 0, 0, /);
    }
  });

  it('motion comes from tokens, which reduced motion makes near instant', async () => {
    const css = await buildCss(['ease-spring', 'rounded-group', 'animate-fill-grow', 'duration-(--duration-spring)', 'delay-(--delay-fill)']);
    const { light } = await readTokens();
    const durations = ['--duration-color', '--duration-dim', '--duration-track', '--duration-spring', '--duration-fill'];

    expect(ruleFor(css, 'ease-spring')).toContain('var(--ease-spring)');
    expect(ruleFor(css, 'rounded-group')).toContain('var(--radius-group)');
    expect(ruleFor(css, 'animate-fill-grow')).toContain('var(--animate-fill-grow)');
    expect(light['--ease-spring']).toBe('cubic-bezier(0.34, 1.56, 0.64, 1)');
    for (const token of [...durations, '--delay-fill']) {
      expect(light[token], token).toMatch(/^\d+ms$/);
    }

    const reduced = /@media \(prefers-reduced-motion: reduce\)\s*\{\s*:root\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    for (const token of durations) {
      expect(reduced, `${token} under reduced motion`).toMatch(new RegExp(`${token}:\\s*1ms`));
    }
    expect(reduced).toMatch(/--delay-fill:\s*0ms/);
  });

  it('the focus utilities draw their ring from the tokens', async () => {
    const expectations: Array<[className: string, token: string]> = [
      ['focus-primary', '--outline-color-accent'],
      ['focus-secondary', '--outline-color-accent'],
      ['focus-interactive', '--outline-color-accent'],
      ['focus-danger', '--outline-color-danger'],
      ['focus-input', '--ring-color-accent']
    ];
    const css = await buildCss(expectations.map(([className]) => className));

    for (const [className, token] of expectations) {
      const rule = ruleFor(css, className);
      expect(rule, `.${className}`).toContain(`var(${token})`);
      expect(rule, `.${className} uses no raw palette color`).not.toMatch(/--color-(purple|red|white|gray)-/);
    }
  });

});

// --- What's new tiles (My-Prompt-Manager-d1g.6) ---
describe("What's new tiles tokens", () => {
  it('the tile radii, the icon square shadow and the rise compile to their classes', async () => {
    const classes = ['rounded-tile', 'rounded-tile-icon', 'shadow-tile-icon', 'animate-tile-rise', 'transition-tile'];
    const css = await buildCss(classes);
    const { light, dark } = await readTokens();

    expect(ruleFor(css, 'rounded-tile')).toContain('var(--radius-tile)');
    expect(ruleFor(css, 'rounded-tile-icon')).toContain('var(--radius-tile-icon)');
    expect(ruleFor(css, 'shadow-tile-icon')).toMatch(/var\(--shadow-tint-40\)/);
    expect(ruleFor(css, 'animate-tile-rise')).toContain('var(--animate-tile-rise)');
    expect(ruleFor(css, 'transition-tile')).toContain('var(--ease-spring)');
    expect([light['--radius-tile'], light['--radius-tile-icon']]).toEqual(['18px', '11px']);
    expect(light['--shadow-tint-40']).toBe('rgba(45, 25, 90, 0.4)');
    expect(dark['--shadow-tint-40'], 'black at alpha x 1.6 in dark').toBe('rgba(0, 0, 0, 0.64)');
  });

  it('a hero variable pill (text-accent on bg-accent-selected) is readable, in light and dark', async () => {
    const { light, dark } = await readTokens();

    for (const mode of [light, dark]) {
      expect(getContrastRatio(mode['--text-color-accent'], mode['--background-color-accent-selected'])).toBeGreaterThanOrEqual(4.5);
    }
  });
});
// --- end What's new tiles ---

// --- What's new in light and dark (My-Prompt-Manager-d1g.9) ---
/** The files that draw What's new: the sheet, the grid, its tiles and their icons */
const WHATS_NEW_FILES = [
  'components/whatsNew/WhatsNewSheet.tsx',
  'components/whatsNew/WhatsNewGrid.tsx',
  'components/whatsNew/WhatsNewTile.tsx',
  'components/icons/WhatsNewIcons.tsx'
].map(file => readFileSync(path.resolve(__dirname, '../..', file), 'utf8'));

/**
 * Every color token What's new reads, with its value in light and in dark. The dark mockup
 * (MPM-C-Atelier-Sombre, block wn) is in the comment where it differs; each gap is kept on purpose,
 * since these tokens are shared with the other screens.
 */
const WHATS_NEW_COLORS: Array<[token: string, light: string, dark: string]> = [
  // The backdrop (mockup rgba(4, 2, 10, 0.53)), the sheet, its handle and its upward shadow
  ['--background-color-backdrop', 'rgba(42, 33, 64, 0.45)', 'rgba(7, 5, 12, 0.7)'],
  ['--background-color-card', '#ffffff', '#231c34'],
  ['--background-color-handle', '#dcd4ea', '#41375a'],
  ['--shadow-tint-sheet', 'rgba(45, 25, 90, 0.45)', 'rgba(0, 0, 0, 0.72)'],
  // The pill "New in {version}"
  ['--background-color-accent-subtle', '#f1ebfd', '#2f2350'],
  ['--text-color-accent', '#5b21b6', '#c4b5fd'],
  // The title, the hero sentence, the tile titles, the ⌘K chip (mockup hero sentence #e4def0)
  ['--text-color-primary', '#1d1530', '#f1edf9'],
  // The descriptions (mockup #b3aac8)
  ['--text-color-secondary', '#5c5370', '#bcb3d0'],
  // The tiles, the ⌘K chip; a hovered Feature tile and the Variable pills (mockup hover #2f2350, pills #3d2d75)
  ['--background-color-subtle', '#f4f1fa', '#2b2340'],
  ['--background-color-accent-selected', '#ede5ff', '#38296a'],
  ['--border-color-strong', '#dcd4ea', '#41375a'],
  ['--shadow-tint-40', 'rgba(45, 25, 90, 0.4)', 'rgba(0, 0, 0, 0.64)'],
  // The Fixed pill of a Critical fix
  ['--background-color-success-subtle', '#e7f8ef', '#0f2d22'],
  ['--text-color-success', '#065f46', '#6ee7b7'],
  // The footer rule (mockup #2e2645), Got it, its hover and the focus outline
  ['--border-color-divider', '#f0ebf8', '#2f2744'],
  ['--background-color-accent', '#6d28d9', '#844bf2'],
  ['--background-color-accent-hover', '#5b21b6', '#7a40e3'],
  ['--text-color-on-accent', '#ffffff', '#ffffff'],
  ['--outline-color-accent', '#6d28d9', '#844bf2']
];

/** What's new: each pair its sheet and tiles draw, held to its minimum */
const WHATS_NEW_PAIRS: ScreenPair[] = [
  ['pill "New in"', '--text-color-accent', '--background-color-accent-subtle', READABLE],
  ['title', '--text-color-primary', '--background-color-card', READABLE],
  ['hero sentence, tile title, ⌘K chip', '--text-color-primary', '--background-color-subtle', READABLE],
  ['hovered hero sentence, tile title', '--text-color-primary', '--background-color-accent-selected', READABLE],
  ['description', '--text-color-secondary', '--background-color-subtle', READABLE],
  ['hovered description', '--text-color-secondary', '--background-color-accent-selected', READABLE],
  ['Variable pill', '--text-color-accent', '--background-color-accent-selected', READABLE],
  ['Variable pill on the hovered hero', '--text-color-accent', '--background-color-card', READABLE],
  ['Fixed pill', '--text-color-success', '--background-color-success-subtle', READABLE],
  ['Got it', '--text-color-on-accent', '--background-color-accent', READABLE],
  ['hovered Got it', '--text-color-on-accent', '--background-color-accent-hover', READABLE],
  ['Feature icon (non-text)', '--text-color-accent', '--background-color-card', STANDS_OUT],
  ['focus outline (non-text)', '--outline-color-accent', '--background-color-card', STANDS_OUT]
];

describe("What's new in light and dark", () => {
  it('lists every color class of the What\'s new files', async () => {
    const { light } = await readDeclarations();
    const prefixes: Record<string, string> = { bg: 'background', text: 'text', border: 'border' };
    const used = new Set<string>();
    for (const source of WHATS_NEW_FILES) {
      for (const [, prefix, name] of source.matchAll(/(?<![\w-])(bg|text|border)-([a-z][a-z-]*[a-z])(?![\w-])/g)) {
        const token = `--${prefixes[prefix]}-color-${name}`;
        if (token in light) {used.add(token);}
      }
    }
    // Drawn through a utility rather than a color class: focus-primary, shadow-sheet, shadow-tile-icon
    used.add('--outline-color-accent').add('--shadow-tint-sheet').add('--shadow-tint-40');

    expect(used.size).toBeGreaterThan(10);
    expect([...used].filter(token => !WHATS_NEW_COLORS.some(([listed]) => listed === token)), 'tokens missing from the list').toEqual([]);
  });

  it.each(WHATS_NEW_COLORS)('%s is %s in light and %s in dark', async (token, lightValue, darkValue) => {
    const declared = await readDeclarations();
    const { light, dark } = await readTokens();
    const reference = /^var\((--[\w-]+)\)$/.exec(declared.light[token] ?? '')?.[1];

    expect(token in declared.dark || (reference !== undefined && reference in declared.dark), `${token} has a .dark value`).toBe(true);
    expect(light[token]).toBe(lightValue);
    expect(dark[token]).toBe(darkValue);
  });

  it('its text is readable (4.5:1) and its marks stand out (3:1), in light and dark', async () => {
    const tokens = await readTokens();

    for (const [mode, values] of Object.entries(tokens)) {
      for (const [what, foreground, background, minimum] of WHATS_NEW_PAIRS) {
        expect(getContrastRatio(values[foreground], values[background]), `${what}, ${mode}`).toBeGreaterThanOrEqual(minimum);
      }
    }
  });
});
// --- end What's new in light and dark ---

// --- Welcome frame (My-Prompt-Manager-ojz.7) ---
describe('Welcome frame tokens', () => {
  it("compiles the frame's classes from their tokens", async () => {
    const css = await buildCss([
      'bg-step-dot',
      'shadow-welcome-primary',
      'animate-welcome-in',
      'animate-welcome-step-forward',
      'animate-welcome-step-back',
      'animate-welcome-back-pop',
      'transition-welcome-dot',
      'transition-welcome-press'
    ]);

    expect(ruleFor(css, 'bg-step-dot')).toContain('var(--background-color-step-dot)');
    expect(ruleFor(css, 'shadow-welcome-primary')).toMatch(/var\(--shadow-tint-ink\)/);
    for (const name of ['welcome-in', 'welcome-step-forward', 'welcome-step-back', 'welcome-back-pop']) {
      expect(ruleFor(css, `animate-${name}`), `animate-${name}`).toContain(`var(--animate-${name})`);
    }
    expect(ruleFor(css, 'transition-welcome-dot')).toContain('var(--ease-spring)');
    expect(ruleFor(css, 'transition-welcome-press')).toContain('var(--ease-spring)');
  });

  it("an inactive dot takes the field border color, 3:1 on the frame (My-Prompt-Manager-ojz.11), and the primary button casts the mockups' shadow, in light and dark", async () => {
    const declared = await readDeclarations();
    const { light, dark } = await readTokens();

    expect(declared.light['--background-color-step-dot']).toBe('var(--border-color-input)');
    expect([light['--background-color-step-dot'], dark['--background-color-step-dot']]).toEqual(['#8f87a5', '#766c8e']);
    expect(light['--shadow-tint-ink']).toBe('rgba(29, 21, 48, 0.9)');
    expect(dark['--shadow-tint-ink']).toBe('rgba(4, 2, 10, 0.92)');
    expect(light['--shadow-welcome-primary']).toBe('0 14px 26px -16px var(--shadow-tint-ink)');
  });
});
// --- end Welcome frame ---

// --- Welcome steps (My-Prompt-Manager-ojz.8) ---
/** The Welcome's steps 2 and 3: each pair their demo and Packs draw, held to its minimum */
const WELCOME_STEPS_PAIRS: ScreenPair[] = [
  ['the sentence of the demo', '--text-color-primary', '--background-color-card', READABLE],
  ['the name typed in the blank', '--text-color-accent-strong', '--background-color-accent-selected', READABLE],
  ['the underline of the blank (non-text)', '--border-color-blank', '--background-color-card', STANDS_OUT],
  ['a Platform pill', '--text-color-secondary', '--background-color-card', READABLE],
  ['an unselected Pack', '--text-color-primary', '--background-color-card', READABLE],
  ['the number of Prompts of an unselected Pack', '--text-color-secondary', '--background-color-card', READABLE],
  ['the dashed blank of the ink card (decorative)', '--border-color-inverse-blank', '--background-color-inverse', STANDS_OUT]
];

describe('Welcome steps tokens', () => {
  it("compiles the steps' classes from their tokens", async () => {
    const classes = [
      'shadow-welcome-card',
      'shadow-welcome-ink-card',
      'shadow-welcome-demo',
      'border-blank',
      'border-inverse-blank',
      'animate-welcome-float-left',
      'animate-welcome-float-right',
      'animate-welcome-float-center',
      'animate-welcome-caret',
      'animate-welcome-check'
    ];
    const css = await buildCss(classes);

    expect(ruleFor(css, 'shadow-welcome-card')).toMatch(/var\(--shadow-tint-50\)/);
    expect(ruleFor(css, 'shadow-welcome-demo')).toMatch(/var\(--shadow-tint-50\)/);
    expect(ruleFor(css, 'shadow-welcome-ink-card')).toMatch(/var\(--shadow-tint-ink\)/);
    expect(ruleFor(css, 'border-blank')).toContain('var(--border-color-blank)');
    expect(ruleFor(css, 'border-inverse-blank')).toContain('var(--border-color-inverse-blank)');
    for (const name of ['welcome-float-left', 'welcome-float-right', 'welcome-float-center', 'welcome-caret', 'welcome-check']) {
      expect(ruleFor(css, `animate-${name}`), `animate-${name}`).toContain(`var(--animate-${name})`);
    }
  });

  it("draws the blank's underline in the accent and the ink card's blank in the Notification's violet, with the mockups' shadows, in light and dark", async () => {
    const declared = await readDeclarations();
    const { light, dark } = await readTokens();

    expect(declared.light['--border-color-blank']).toBe('var(--background-color-accent)');
    expect([light['--border-color-blank'], dark['--border-color-blank']]).toEqual(['#6d28d9', '#844bf2']);
    expect(declared.light['--border-color-inverse-blank']).toBe('var(--background-color-inverse-mark)');
    expect([light['--border-color-inverse-blank'], dark['--border-color-inverse-blank']]).toEqual(['#a78bfa', '#a78bfa']);
    expect(light['--shadow-tint-50']).toBe('rgba(45, 25, 90, 0.5)');
    expect(dark['--shadow-tint-50'], 'black at alpha x 1.6 in dark').toBe('rgba(0, 0, 0, 0.8)');
    expect(light['--shadow-welcome-card']).toBe('0 14px 30px -18px var(--shadow-tint-50)');
    expect(light['--shadow-welcome-demo']).toBe('0 18px 36px -22px var(--shadow-tint-50)');
    expect(light['--shadow-welcome-ink-card']).toBe('0 22px 40px -20px var(--shadow-tint-ink)');
  });

  it('the text of steps 2 and 3 is readable (4.5:1) and the blanks stand out (3:1), in light and dark', async () => {
    const tokens = await readTokens();

    for (const [mode, values] of Object.entries(tokens)) {
      for (const [what, foreground, background, minimum] of WELCOME_STEPS_PAIRS) {
        expect(getContrastRatio(values[foreground], values[background]), `${what}, ${mode}`).toBeGreaterThanOrEqual(minimum);
      }
    }
  });
});
// --- end Welcome steps ---

// --- Welcome in light and dark (My-Prompt-Manager-ojz.11) ---
/** The files that draw the Welcome: the frame, the host, the steps and their contents */
const WELCOME_FILES = [
  'components/welcome/WelcomeFrame.tsx',
  'components/welcome/WelcomeHost.tsx',
  'components/welcome/WelcomeSteps.tsx',
  'components/welcome/WelcomeCards.tsx',
  'components/welcome/BlankDemo.tsx',
  'components/welcome/PackPicker.tsx'
].map(file => readFileSync(path.resolve(__dirname, '../..', file), 'utf8'));

/**
 * Every color token the Welcome reads, with its value in light and in dark: the role-to-token
 * table of the spec's "Couleurs" (epic My-Prompt-Manager-ojz). The mockups (MPM-C-Atelier and
 * MPM-C-Atelier-Sombre, block isEmpty) are in the comment where they differ.
 */
const WELCOME_COLORS: Array<[token: string, light: string, dark: string]> = [
  // The screen
  ['--background-color-subtle', '#f4f1fa', '#2b2340'],
  // The name, the titles, Back, the demo's sentence (mockup dark #e4def0), an unselected Pack
  ['--text-color-primary', '#1d1530', '#f1edf9'],
  // The text of a step, Skip, the close glyph (mockup dark #a39abb), a Pack's count, the Platform pills
  ['--text-color-secondary', '#5c5370', '#bcb3d0'],
  // The logo square, the active dot, the caret
  ['--background-color-accent', '#6d28d9', '#844bf2'],
  ['--text-color-on-accent', '#ffffff', '#ffffff'],
  // The close button, the hover of Skip and Back, the cards, the demo, the Packs, the pills
  ['--background-color-card', '#ffffff', '#231c34'],
  // The close button's border; the first line of step 1's light cards
  ['--border-color-default', '#ece6f5', '#352c4c'],
  // The close button hovered (mockup dark #352c4c)
  ['--background-color-accent-subtle', '#f1ebfd', '#2f2350'],
  // The border of Back and of an unselected Pack (mockups #dcd4ea and #ece6f5, dark #41375a and #352c4c: under 3:1)
  ['--border-color-input', '#8f87a5', '#766c8e'],
  // An inactive dot (mockups #dcd4ea, dark #41375a: under 3:1)
  ['--background-color-step-dot', '#8f87a5', '#766c8e'],
  // The primary button: ink in light, the accent in dark, as the mockups draw it
  ['--background-color-welcome-primary', '#1d1530', '#844bf2'],
  ['--text-color-on-welcome-primary', '#ffffff', '#ffffff'],
  ['--shadow-tint-ink', 'rgba(29, 21, 48, 0.9)', 'rgba(4, 2, 10, 0.92)'],
  // Every focus outline
  ['--outline-color-accent', '#6d28d9', '#844bf2'],
  // Step 1: the chips and the second line of the light cards, the ink card and its marks
  ['--text-color-tile-pink', '#db2777', '#ec4899'],
  ['--text-color-tile-blue', '#2563eb', '#3b82f6'],
  ['--background-color-muted', '#f1edf8', '#2e2645'],
  ['--background-color-inverse', '#1d1530', '#4a3d6b'],
  ['--background-color-inverse-mark', '#a78bfa', '#a78bfa'],
  ['--background-color-inverse-bar', 'rgba(255, 255, 255, 0.22)', 'rgba(255, 255, 255, 0.22)'],
  ['--background-color-inverse-action', 'rgba(255, 255, 255, 0.14)', 'rgba(255, 255, 255, 0.14)'],
  ['--border-color-inverse-blank', '#a78bfa', '#a78bfa'],
  ['--shadow-tint-50', 'rgba(45, 25, 90, 0.5)', 'rgba(0, 0, 0, 0.8)'],
  // Step 2: the blank and its underline
  ['--background-color-accent-selected', '#ede5ff', '#38296a'],
  ['--text-color-accent-strong', '#4c1d95', '#ddd3fe'],
  ['--border-color-blank', '#6d28d9', '#844bf2'],
  // Step 3: the glyph on a selected Pack's check, white on its color in light, ink on its lifted color in dark (mockup dark white: under 3:1)
  ['--text-color-on-pack-check', '#ffffff', '#1d1530']
];

/** A translucent rgba() color composited over an opaque #RRGGBB one */
const over = (rgba: string, surface: string): string => {
  const [r, g, b, alpha] = (/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(rgba) ?? []).slice(1).map(Number);
  const base = [1, 3, 5].map(i => parseInt(surface.substring(i, i + 2), 16));
  return `#${[r, g, b].map((channel, i) => Math.round(base[i] + (channel - base[i]) * alpha).toString(16).padStart(2, '0')).join('')}`;
};

/** The Welcome: each pair its screen and controls draw, held to its minimum */
const WELCOME_PAIRS: ScreenPair[] = [
  ['the name in the header, a title', '--text-color-primary', '--background-color-subtle', READABLE],
  ['the text of a step, Skip', '--text-color-secondary', '--background-color-subtle', READABLE],
  ['Skip hovered', '--text-color-secondary', '--background-color-card', READABLE],
  ['Back', '--text-color-primary', '--background-color-subtle', READABLE],
  ['Back hovered', '--text-color-primary', '--background-color-card', READABLE],
  ['the label of the primary button', '--text-color-on-welcome-primary', '--background-color-welcome-primary', READABLE],
  ['the sentence of the demo', '--text-color-primary', '--background-color-card', READABLE],
  ['the name typed in the blank', '--text-color-accent-strong', '--background-color-accent-selected', READABLE],
  ['the name of an unselected Pack', '--text-color-primary', '--background-color-card', READABLE],
  ['the number of Prompts of an unselected Pack', '--text-color-secondary', '--background-color-card', READABLE],
  ['a Platform pill', '--text-color-secondary', '--background-color-card', READABLE],
  ['the close glyph (non-text)', '--text-color-secondary', '--background-color-card', STANDS_OUT],
  ['the close glyph hovered (non-text)', '--text-color-primary', '--background-color-accent-subtle', STANDS_OUT],
  ['an inactive dot (non-text)', '--background-color-step-dot', '--background-color-subtle', STANDS_OUT],
  ['the active dot (non-text)', '--background-color-accent', '--background-color-subtle', STANDS_OUT],
  ['the border of Back (non-text)', '--border-color-input', '--background-color-subtle', STANDS_OUT],
  ['the border of an unselected Pack (non-text)', '--border-color-input', '--background-color-subtle', STANDS_OUT],
  ['the primary button against the frame (non-text)', '--background-color-welcome-primary', '--background-color-subtle', STANDS_OUT],
  ['a focus outline on the frame (non-text)', '--outline-color-accent', '--background-color-subtle', STANDS_OUT],
  ['the underline of the blank (non-text)', '--border-color-blank', '--background-color-card', STANDS_OUT]
];

describe('Welcome in light and dark', () => {
  it('lists every color class of the Welcome files', async () => {
    const { light } = await readDeclarations();
    const prefixes: Record<string, string> = { bg: 'background', text: 'text', border: 'border' };
    const used = new Set<string>();
    for (const source of WELCOME_FILES) {
      for (const [, prefix, name] of source.matchAll(/(?<![\w-])(bg|text|border)-([a-z][a-z-]*[a-z])(?![\w-])/g)) {
        const token = `--${prefixes[prefix]}-color-${name}`;
        if (token in light) {used.add(token);}
      }
    }
    // Drawn through a utility rather than a color class: the focus outlines and the shadows
    used.add('--outline-color-accent').add('--shadow-tint-ink').add('--shadow-tint-50');

    expect(used.size).toBeGreaterThan(20);
    expect([...used].filter(token => !WELCOME_COLORS.some(([listed]) => listed === token)), 'tokens missing from the list').toEqual([]);
  });

  it.each(WELCOME_COLORS)('%s is %s in light and %s in dark', async (token, lightValue, darkValue) => {
    const declared = await readDeclarations();
    const { light, dark } = await readTokens();
    const reference = /^var\((--[\w-]+)\)$/.exec(declared.light[token] ?? '')?.[1];

    expect(token in declared.dark || (reference !== undefined && reference in declared.dark), `${token} has a .dark value`).toBe(true);
    expect(light[token]).toBe(lightValue);
    expect(dark[token]).toBe(darkValue);
  });

  it('its text is readable (4.5:1) and every control and its state stand out (3:1), in light and dark', async () => {
    const tokens = await readTokens();

    for (const [mode, values] of Object.entries(tokens)) {
      for (const [what, foreground, background, minimum] of WELCOME_PAIRS) {
        expect(getContrastRatio(values[foreground], values[background]), `${what}, ${mode}`).toBeGreaterThanOrEqual(minimum);
      }
    }
  });

  it.each(PACKS.map(pack => [pack.name, pack.color] as const))(
    'the %s Pack (%s), selected, reads on its tint (4.5:1); its border, check, check glyph and dot stand out (3:1), in light and dark',
    async (_name, color) => {
      const tokens = await readTokens();
      const colors = packColors(color);

      for (const mode of ['light', 'dark'] as const) {
        const values = tokens[mode];
        const { text, mark } = colors[mode];
        // The tint is the Category chip's over bg-card, so the chip rule's contrast holds
        const tint = over(getSoftBadgeColors(color, mode).background, values['--background-color-card']);

        expect(getContrastRatio(text, tint), `name and count on the tint, ${mode}`).toBeGreaterThanOrEqual(4.5);
        expect(getContrastRatio(mark, values['--background-color-subtle']), `border against the frame, ${mode}`).toBeGreaterThanOrEqual(3);
        expect(getContrastRatio(mark, tint), `check round on the tint, ${mode}`).toBeGreaterThanOrEqual(3);
        expect(getContrastRatio(values['--text-color-on-pack-check'], mark), `check glyph on its round, ${mode}`).toBeGreaterThanOrEqual(3);
        expect(getContrastRatio(mark, values['--background-color-card']), `dot of an unselected Pack, ${mode}`).toBeGreaterThanOrEqual(3);
      }
    }
  );

  it('a Pack keeps its color in light and lifts it toward white in dark, as the Category chip text does; its tint is the chip\'s, opaque over bg-card', () => {
    const colors = packColors('#2563EB');

    expect(getSoftBadgeColors('#2563EB', 'light').background).toBe('rgba(37, 99, 235, 0.13)');
    expect(colors.tint).toBe('color-mix(in srgb, #2563EB 13%, var(--background-color-card))');
    expect(colors.light).toEqual({ text: '#1B47A9', mark: '#2563EB' });
    expect(colors.dark).toEqual({ text: '#789EF3', mark: '#789EF3' });
  });
});
// --- end Welcome in light and dark ---

// --- A Category with no color (My-Prompt-Manager-pvb5) ---
// Asserted inline, as a Pack's colors are: of its pairs of two tokens, the Color Contrast table already holds
// text-tertiary on bg-card and bg-muted, and the preview's bg-card on text-tertiary, to 4.5:1; the grey on
// bg-accent-selected, its dot on the active Library filter pill, is held to 3:1 here alone, and its chip's
// tint is no token. The Category Colors section of DESIGN_GUIDELINES names them
describe('A Category with no color in light and dark', () => {
  it('is drawn with the tokens: its grey the tertiary, its preview\'s initial the card\'s color, its chip\'s name the secondary', () => {
    expect(NO_CATEGORY_COLOR).toBe('var(--text-color-tertiary)');
    expect(NO_CATEGORY_COLOR_TEXT).toBe('var(--background-color-card)');
    expect(getCategoryChipColors(undefined).light).toEqual({
      background: `color-mix(in srgb, var(--text-color-tertiary) ${String(Math.round(SOFT_BADGE_ALPHA * 100))}%, transparent)`,
      text: 'var(--text-color-secondary)'
    });
  });

  it('its grey stands out (3:1) where its dot or swatch sits, and its preview\'s initial and its chip\'s name read (4.5:1)', async () => {
    const tokens = await readTokens();

    for (const [mode, values] of Object.entries(tokens)) {
      const grey = values['--text-color-tertiary'];
      // A card, a pill, a chip, a ranked row, the Category sheet; hovered; the active Library filter pill
      for (const surface of ['card', 'muted', 'accent-selected']) {
        expect(getContrastRatio(grey, values[`--background-color-${surface}`]), `the grey on bg-${surface}, ${mode}`).toBeGreaterThanOrEqual(STANDS_OUT);
      }
      expect(getContrastRatio(values['--background-color-card'], grey), `the preview's initial on the grey, ${mode}`).toBeGreaterThanOrEqual(READABLE);
      const channels = [1, 3, 5].map(i => parseInt(grey.substring(i, i + 2), 16)).join(', ');
      const tint = over(`rgba(${channels}, ${String(SOFT_BADGE_ALPHA)})`, values['--background-color-card']);
      expect(getContrastRatio(values['--text-color-secondary'], tint), `the chip's name on the grey over the card, ${mode}`).toBeGreaterThanOrEqual(READABLE);
    }
  });
});
// --- end A Category with no color ---

// --- The Color Contrast table of DESIGN_GUIDELINES (My-Prompt-Manager-bu9p) ---
type Pair = [foreground: string, background: string, minimum: number];

const GUIDELINES = path.resolve(__dirname, '../../../docs/DESIGN_GUIDELINES.md');

/**
 * Every pair of two tokens this file holds to a contrast, read from the tables its contrast tests loop over, not from
 * their assertions: a contrast asserted inline, or a new table left out of this list, is not seen. The two contrast tests
 * that hold no table add none: the hero Variable pill repeats a pair of WHATS_NEW_PAIRS, and a Pack's own colors are not
 * tokens (the guidelines name its pairs under the table)
 */
const CHECKED_PAIRS: Pair[] = [
  ...TEXT_LEVELS.flatMap(level => TEXT_SURFACES.map((surface): Pair => [`--text-color-${level}`, `--background-color-${surface}`, READABLE])),
  ...TEXT_ON_FILLS.map(([text, background]): Pair => [`--text-color-${text}`, `--background-color-${background}`, READABLE]),
  ...CONTROL_MARKS.map(([mark, background]): Pair => [mark, `--background-color-${background}`, STANDS_OUT]),
  ...[...WHATS_NEW_PAIRS, ...WELCOME_STEPS_PAIRS, ...WELCOME_PAIRS].map(([, foreground, background, minimum]): Pair => [foreground, background, minimum])
];

/**
 * A blank line as GitHub reads one: "A line containing no characters, or a line containing only spaces (U+0020) or tabs
 * (U+0009)" (https://github.github.com/gfm/#blank-line). JavaScript's trim() also drops a no-break space, U+FEFF and the
 * other white space of Unicode, which GitHub reads as text
 */
const isBlank = (line: string): boolean => /^[ \t]*$/.test(line);

/** The spaces and tabs at both ends of a line or a cell dropped, and nothing else */
const trimSpaces = (text: string): string => text.replace(/^[ \t]+|[ \t]+$/g, '');

/** The cells of a line of a table, as GitHub splits them: at each pipe not escaped, its leading and trailing ones dropped */
const cellsOf = (line: string): string[] =>
  trimSpaces(line).replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).map(trimSpaces);

/** A line shaped as a table's separator, at any indent (GitHub reads one at three spaces at most): a pipe, and cells of dashes */
const isSeparator = (line: string): boolean => line.includes('|') && cellsOf(line).every(cell => /^:?-+:?$/.test(cell));

/** The 62 tag names of start condition 6 of an HTML block in GFM 0.29 (https://github.github.com/gfm/#html-blocks) */
const HTML_BLOCK_TAGS = [
  'address', 'article', 'aside', 'base', 'basefont', 'blockquote', 'body', 'caption', 'center', 'col', 'colgroup', 'dd',
  'details', 'dialog', 'dir', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'frame', 'frameset',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header', 'hr', 'html', 'iframe', 'legend', 'li', 'link', 'main', 'menu',
  'menuitem', 'nav', 'noframes', 'ol', 'optgroup', 'option', 'p', 'param', 'section', 'source', 'summary', 'table', 'tbody',
  'td', 'tfoot', 'th', 'thead', 'title', 'tr', 'track', 'ul'
];

/**
 * The blocks whose first line ends GitHub's table: "The table is broken at the first empty line, or beginning of another
 * block-level structure" (https://github.github.com/gfm/#tables-extension-). A code block is a line indented four columns
 * or more, a tab taking it to the next four; the others start three spaces in at most. A backtick fence holds no backtick
 * after its own. An HTML block starts as the seven conditions of GFM 0.29 say: `<script`, `<pre` or `<style`, and
 * `<textarea`, which GitHub adds to the spec's first condition, in any case, then a space, a tab, `>` or the end of the
 * line; `<!--`; `<?`; `<!` then a capital letter;
 * `<![CDATA[`; `<` or `</` then a name of HTML_BLOCK_TAGS, in any case, then a space, a tab, `>`, `/>` or the end of the
 * line; a tag alone on its line, which stands in for the seventh, a complete tag. GitHub draws `<kbd>Tab</kbd> moves the
 * ring`, `<!doctype html>` and `<search>x` as rows, lines of text. Each start was checked against GitHub's rendering (gh
 * api markdown, gfm)
 */
const BLOCK_STARTS: Array<[block: string, start: RegExp]> = [
  ['a code block', /^(?: {0,3}\t| {4})/],
  ['a rule', /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/],
  ['a list', /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/],
  ['a quote', /^ {0,3}>/],
  ['a heading', /^ {0,3}#{1,6}(?:[ \t]|$)/],
  ['a code fence', /^ {0,3}(?:`{3,}[^`]*$|~{3})/],
  ['an HTML block', new RegExp(`^ {0,3}(?:<(?:script|pre|style|textarea)(?:[ \\t>]|$)|</?(?:${HTML_BLOCK_TAGS.join('|')})(?:[ \\t>]|/>|$))`, 'i')],
  ['an HTML block', /^ {0,3}(?:<!--|<\?|<![A-Z]|<!\[CDATA\[|<\/?[A-Za-z][A-Za-z0-9-]*(?:[ \t][^>]*)?\/?>[ \t]*$)/],
  ['a footnote', /^ {0,3}\[\^[^\]\s]+\]:/]
];

/** The white space other than spaces and tabs (a no-break space, U+FEFF…), which GitHub reads as text */
const NOT_SPACES = /[^\S \t]/gu;

/** Each white space of a line other than spaces and tabs, as U+XXXX, since a quote does not show it */
const notSpacesIn = (line: string): string[] =>
  [...new Set(line.match(NOT_SPACES))].map(char => `U+${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`);

/**
 * The table of the guidelines' Color Contrast section: each color of a row's first column on each surface of its second,
 * at the N:1 of its third. A line ends at a newline, a carriage return or both, as GitHub's lines do: "A line ending is
 * a newline (U+000A), a carriage return (U+000D) not followed by a newline, or a carriage return and a following newline"
 * (https://github.github.com/gfm/#line-ending). A table is its header, a separator of as many cells under it, then rows:
 * every line to the next blank line, as GitHub draws as a row each line under the separator but one that starts a block
 * of BLOCK_STARTS, which ends its table: a line of text with no leading pipe or with up to three leading spaces, one
 * shaped as a separator, and one of only a no-break space or U+FEFF, which is not blank. The header's cells and a row's
 * last one, which says what the pair draws, can say anything. Each line of a table that does not start with a pipe (one
 * that starts a block, as needing a blank line after the table when no row follows it, else as leaving the rows below it
 * out of the table), a header whose cells do not match its separator's, a separator with no header or with white space
 * other than spaces and tabs, and a row whose first two cells are not names in backticks, separated by commas, or whose
 * third is not N:1, is returned as unread, quoted with why and with the white space it holds other than spaces and tabs,
 * rather than skipped; the rows after it are still read
 */
const readContrastTable = (guidelines: string): { pairs: Pair[]; unread: string[] } => {
  const lines = (/^### Color Contrast\n([\s\S]*?)^#{1,3} /m.exec(guidelines.replace(/\r\n?/g, '\n'))?.[1] ?? '').split('\n');
  const isNameList = (cell: string): boolean => /^`[^`]+`(?:, `[^`]+`)*$/.test(cell);
  const names = (cell: string): string[] => [...cell.matchAll(/`([^`]+)`/g)].map(([, name]) => name);
  const pairs: Pair[] = [];
  const unread: string[] = [];
  const cannotRead = (line: string, why: string): void => {
    const notSpaces = notSpacesIn(line);
    unread.push(`${line} (${why}${notSpaces.length > 0 ? `; it holds ${notSpaces.join(', ')}` : ''})`);
  };
  /** Whether a line below this one, before the next blank line, starts as a row: with a pipe, three spaces in at most */
  const rowFollows = (index: number): boolean => {
    const below = lines.slice(index + 1);
    const blank = below.findIndex(isBlank);
    return below.slice(0, blank === -1 ? undefined : blank).some(next => /^ {0,3}\|/.test(next));
  };
  const noLeadingPipe = (line: string, index: number): string => {
    const block = BLOCK_STARTS.find(([, start]) => start.test(line))?.[0];
    if (block !== undefined) {
      return rowFollows(index)
        ? `starts ${block}, which ends GitHub's table: the rows below it are not in it, so remove or unindent it`
        : `starts ${block}, which ends GitHub's table: needs a blank line after the table`;
    }
    return line.trim() === '' ? 'not blank: GitHub draws it as a row' : 'no leading |';
  };
  let inTable = false;
  for (const [index, line] of lines.entries()) {
    if (isBlank(line)) {
      inTable = false;
    } else if (!inTable && isSeparator(line.replace(NOT_SPACES, ''))) {
      inTable = true;
      const separator = line.replace(NOT_SPACES, '');
      const header = lines[index - 1] ?? '';
      if (isBlank(header)) {
        cannotRead(line, 'a separator with no header above it: GitHub draws no table');
      } else if (cellsOf(header).length !== cellsOf(separator).length) {
        cannotRead(header, `${cellsOf(header).length} cells over a separator of ${cellsOf(separator).length}: GitHub draws no table`);
      } else if (!header.startsWith('|')) {
        cannotRead(header, 'no leading |');
      }
      if (separator !== line) {
        cannotRead(line, 'not a separator to GitHub, which draws no table');
      } else if (!line.startsWith('|')) {
        cannotRead(line, 'no leading |');
      }
    } else if (inTable) {
      const [colors = '', surfaces = '', contrast = ''] = cellsOf(line);
      const minimum = /^(\d+(?:\.\d+)?):1$/.exec(contrast)?.[1];
      if (!line.startsWith('|')) {
        cannotRead(line, noLeadingPipe(line, index));
      } else if (minimum === undefined || !isNameList(colors) || !isNameList(surfaces)) {
        cannotRead(line, 'not names in backticks, then N:1');
      } else {
        pairs.push(...names(colors).flatMap(color => names(surfaces).map((surface): Pair => [color, surface, Number(minimum)])));
      }
    }
  }
  return { pairs, unread };
};

/** A token as the guidelines write it: its class (--background-color-card is bg-card), or the variable when it has none */
const asWritten = (token: string): string => token.replace(/^--background-color-/, 'bg-').replace(/^--(text|border|ring|outline)-color-/, '$1-');

/** Each pair once, as "color on surface: N:1", at the highest contrast it is held to: a pair checked at 4.5:1 also passes 3:1 */
const strictest = (pairs: Pair[]): string[] => {
  const minimums = new Map<string, number>();
  for (const [foreground, background, minimum] of pairs) {
    const pair = `${asWritten(foreground)} on ${asWritten(background)}`;
    minimums.set(pair, Math.max(minimum, minimums.get(pair) ?? 0));
  }
  return [...minimums].map(([pair, minimum]) => `${pair}: ${minimum}:1`).sort();
};

describe('The Color Contrast table of DESIGN_GUIDELINES', () => {
  it('names every pair of two tokens of CHECKED_PAIRS, at the contrast it is held to, and no other', () => {
    const { pairs, unread } = readContrastTable(readFileSync(GUIDELINES, 'utf8'));
    const documented = strictest(pairs);
    const checked = strictest(CHECKED_PAIRS);

    // Soft, so a pair whose contrast differs shows on both sides, and an unread row beside what it leaves out
    expect.soft(unread, 'lines of the Color Contrast table it cannot read, and why').toEqual([]);
    expect.soft(documented.length, 'pairs read from the Color Contrast table').toBeGreaterThan(0);
    expect.soft(checked.filter(pair => !documented.includes(pair)), 'checked here, missing from the Color Contrast table').toEqual([]);
    expect.soft(documented.filter(pair => !checked.includes(pair)), 'named in the Color Contrast table, checked nowhere here').toEqual([]);
  });

  /** A Color Contrast section that holds these lines, then a blank line and the next section */
  const contrastSection = (...lines: string[]): string => ['### Color Contrast', '', ...lines, '', '### Screen Reader Support'].join('\n');
  const HEADER = '| Color | On | At least | What it draws |';
  const SEPARATOR = '|---|---|---|---|';
  const ROW_A = '| `text-primary` | `bg-app` | 4.5:1 | row A |';
  const ROW_B = '| `text-secondary` | `bg-card` | 4.5:1 | row B |';

  it('reads each line from the separator to a blank line as a row, and quotes one it cannot read without losing the rows after it', () => {
    // GitHub draws the first two as rows (gh api markdown, gfm); the indented one ends its table there
    const noLeadingPipe = '`text-faint` | `bg-app` | 3:1 | checked nowhere |';
    const leadingSpace = ' | `text-faint` | `bg-card` | 3:1 | checked nowhere |';
    const indented = '    | `text-faint` | `bg-subtle` | 3:1 | checked nowhere |';

    const { pairs, unread } = readContrastTable(contrastSection(
      HEADER, SEPARATOR, ROW_A, noLeadingPipe, leadingSpace, indented, ROW_B,
      '',
      'A paragraph under the table: not a row',
      '- a bullet under it'
    ));

    expect(unread).toEqual([
      `${noLeadingPipe} (no leading |)`,
      `${leadingSpace} (no leading |)`,
      `${indented} (starts a code block, which ends GitHub's table: the rows below it are not in it, so remove or unindent it)`
    ]);
    expect(strictest(pairs)).toEqual(['text-primary on bg-app: 4.5:1', 'text-secondary on bg-card: 4.5:1']);
  });

  // What GitHub draws of each (gh api markdown, gfm): a table for the first two separators and the header with no
  // leading pipe; none for the indented separator, the header of three cells or the separator with no header; a row
  // for the separator-like row and the empty one
  it.each([
    ['a separator with no leading pipe', [HEADER, '---|---|---|---|', ROW_A, ROW_B], ['---|---|---|---| (no leading |)']],
    ['a separator after a leading space', [HEADER, ' |---|---|---|---|', ROW_A, ROW_B], [' |---|---|---|---| (no leading |)']],
    ['a separator indented four spaces', [HEADER, '    |---|---|---|---|', ROW_A, ROW_B], ['    |---|---|---|---| (no leading |)']],
    ['a header with no leading pipe', ['Color | On | At least | What it draws |', SEPARATOR, ROW_A, ROW_B], ['Color | On | At least | What it draws | (no leading |)']],
    ['a header of three cells over a separator of four', ['| Color | On | At least |', SEPARATOR, ROW_A, ROW_B], ['| Color | On | At least | (3 cells over a separator of 4: GitHub draws no table)']],
    ['a separator with no header', [SEPARATOR, ROW_A, ROW_B], ['|---|---|---|---| (a separator with no header above it: GitHub draws no table)']],
    ['a separator-like row', [HEADER, SEPARATOR, ROW_A, '| - | - | - | - |', ROW_B], ['| - | - | - | - | (not names in backticks, then N:1)']],
    ['an empty row', [HEADER, SEPARATOR, ROW_A, '| | | | |', ROW_B], ['| | | | | (not names in backticks, then N:1)']],
    ['a separator with no trailing pipe, which it reads', [HEADER, '|---|---|---|---', ROW_A, ROW_B], []]
  ])('a table with %s: quotes each line it cannot read, and still reads the rows', (_case, lines, quoted) => {
    const { pairs, unread } = readContrastTable(contrastSection(...lines));

    expect(unread).toEqual(quoted);
    expect(strictest(pairs)).toEqual(['text-primary on bg-app: 4.5:1', 'text-secondary on bg-card: 4.5:1']);
  });

  // What GitHub draws of each (gh api markdown, gfm): a line of only a no-break space or U+FEFF as a row, so the rows under
  // it stay in the table; either beside the header's outer pipes as a fifth cell, and either after the separator's last
  // pipe, so it draws no table. JavaScript's trim() drops both, which hid the line, the rows under it, the fifth cell or
  // the broken separator (My-Prompt-Manager-eb2s)
  const ROW_X = '| `text-faint` | `bg-raised` | 3:1 | row X |';
  const ROWS_A_B = ['text-primary on bg-app: 4.5:1', 'text-secondary on bg-card: 4.5:1'];
  const TEXT_TO_GITHUB: Array<[name: string, char: string, codePoint: string]> = [['a no-break space', '\u00a0', 'U+00A0'], ['U+FEFF', '\ufeff', 'U+FEFF']];
  it.each(TEXT_TO_GITHUB.flatMap(([name, char, codePoint]): Array<[string, string[], string[], string[]]> => [
    [`a line of only ${name} under the last row, then a row`, [HEADER, SEPARATOR, ROW_A, ROW_B, char, ROW_X],
      [`${char} (not blank: GitHub draws it as a row; it holds ${codePoint})`], ['text-faint on bg-raised: 3:1', ...ROWS_A_B]],
    [`a line of only ${name} between two rows`, [HEADER, SEPARATOR, ROW_A, char, ROW_B],
      [`${char} (not blank: GitHub draws it as a row; it holds ${codePoint})`], ROWS_A_B],
    [`${name} after the header's last pipe`, [`${HEADER}${char}`, SEPARATOR, ROW_A, ROW_B],
      [`${HEADER}${char} (5 cells over a separator of 4: GitHub draws no table; it holds ${codePoint})`], ROWS_A_B],
    [`${name} before the header's first pipe`, [`${char}${HEADER}`, SEPARATOR, ROW_A, ROW_B],
      [`${char}${HEADER} (5 cells over a separator of 4: GitHub draws no table; it holds ${codePoint})`], ROWS_A_B],
    [`${name} after the separator's last pipe`, [HEADER, `${SEPARATOR}${char}`, ROW_A, ROW_B],
      [`${SEPARATOR}${char} (not a separator to GitHub, which draws no table; it holds ${codePoint})`], ROWS_A_B]
  ]))('%s: GitHub reads it as text, not as a space, so the guard quotes the line and reads the rows', (_case, lines, quoted, read) => {
    const { pairs, unread } = readContrastTable(contrastSection(...lines));

    expect(unread).toEqual(quoted);
    expect(strictest(pairs)).toEqual(read);
  });

  // What GitHub draws of each line glued under the last row (gh api markdown, gfm): the table, then the block the line
  // starts, for the first twenty-nine; a row of the table for the last nine, lines of text
  const ENDS_THE_TABLE = 'which ends GitHub\'s table: needs a blank line after the table';
  it.each([
    ['- A focus ring lies on the surface behind its control.', `starts a list, ${ENDS_THE_TABLE}`],
    ['2. A step', `starts a list, ${ENDS_THE_TABLE}`],
    ['> A note', `starts a quote, ${ENDS_THE_TABLE}`],
    ['#### Focus rings', `starts a heading, ${ENDS_THE_TABLE}`],
    ['```css', `starts a code fence, ${ENDS_THE_TABLE}`],
    ['~~~ a`b', `starts a code fence, ${ENDS_THE_TABLE}`],
    ['***', `starts a rule, ${ENDS_THE_TABLE}`],
    ['[^1]: A note', `starts a footnote, ${ENDS_THE_TABLE}`],
    ['    const ring = 3;', `starts a code block, ${ENDS_THE_TABLE}`],
    ['\tconst ring = 3;', `starts a code block, ${ENDS_THE_TABLE}`],
    ['<!-- a note -->', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['<details><summary>Why these pairs</summary>', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['<p>Note: these pairs hold in both themes.</p>', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['<DIV class="note">text', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['<div', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['<source>x', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['<pre>code', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['<textarea>x', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['<![CDATA[x]]>', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['<!DOCTYPE html>', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['<?php echo 1; ?>', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['<script>x', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['<style>x', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['</div>x', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['<div/>x', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['<div\tx', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['<img src="x.png" alt="y">', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['<br>', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['<kbd>', `starts an HTML block, ${ENDS_THE_TABLE}`],
    ['These pairs hold in light and dark.', 'no leading |'],
    ['####### seven hashes', 'no leading |'],
    ['-no space after the dash', 'no leading |'],
    ['``` a`b', 'no leading |'],
    ['<kbd>Tab</kbd> moves the ring', 'no leading |'],
    ['<search>x', 'no leading |'],
    ['<!doctype html>', 'no leading |'],
    ['<https://github.github.com/gfm/>', 'no leading |'],
    ['[^a note]: a label with a space', 'no leading |']
  ])('a table with "%s" glued under its last row: quotes it, %s', (line, why) => {
    const { pairs, unread } = readContrastTable(contrastSection(HEADER, SEPARATOR, ROW_A, ROW_B, line));

    expect(unread).toEqual([`${line} (${why})`]);
    expect(strictest(pairs)).toEqual(ROWS_A_B);
  });

  // GitHub ends the table at row A and draws row B outside it, under the block (gh api markdown, gfm): a blank line above
  // the block line would leave row B out all the same
  const LEAVES_ROWS_OUT = 'which ends GitHub\'s table: the rows below it are not in it, so remove or unindent it';
  it.each([
    ['    | `text-faint` | `bg-raised` | 3:1 | row X |', `starts a code block, ${LEAVES_ROWS_OUT}`],
    ['- A focus ring lies on the surface behind its control.', `starts a list, ${LEAVES_ROWS_OUT}`],
    ['<details><summary>Why these pairs</summary>', `starts an HTML block, ${LEAVES_ROWS_OUT}`]
  ])('a table with "%s" between two rows: quotes it, %s', (line, why) => {
    const { pairs, unread } = readContrastTable(contrastSection(HEADER, SEPARATOR, ROW_A, line, ROW_B));

    expect(unread).toEqual([`${line} (${why})`]);
    expect(strictest(pairs)).toEqual(ROWS_A_B);
  });

  // What GitHub draws of each (gh api markdown, gfm): a table of rows A and B, the list, then row X outside any table, after
  // the blank line; a table of row A, then the list, which holds row B, indented three spaces
  it.each([
    ['a blank line between it and the row below', [HEADER, SEPARATOR, ROW_A, ROW_B, '- a note', '', ROW_X],
      [`- a note (starts a list, ${ENDS_THE_TABLE})`], ROWS_A_B],
    ['a row below it, indented three spaces', [HEADER, SEPARATOR, ROW_A, '- a note', `   ${ROW_B}`],
      [`- a note (starts a list, ${LEAVES_ROWS_OUT})`, `   ${ROW_B} (no leading |)`], ['text-primary on bg-app: 4.5:1']]
  ])('a table with a block line glued under it and %s: says whether rows fall out of the table', (_case, lines, quoted, read) => {
    const { pairs, unread } = readContrastTable(contrastSection(...lines));

    expect(unread).toEqual(quoted);
    expect(strictest(pairs)).toEqual(read);
  });

  // GitHub's lines end at a newline, a carriage return or both: for each, it draws rows A and B in a table, and row X, where
  // there is one, after it (gh api markdown, gfm)
  const CRLF_TABLE = [HEADER, SEPARATOR, ROW_A, ROW_B].map(line => `${line}\r`);
  it.each([
    ['its lines ending in CRLF', contrastSection(...CRLF_TABLE)],
    ['an empty CRLF line under the last row, then a row', contrastSection(...CRLF_TABLE, '\r', ROW_X)],
    ['a document saved in CRLF', contrastSection(HEADER, SEPARATOR, ROW_A, ROW_B, '', ROW_X).replace(/\n/g, '\r\n')],
    ['a document saved with CR line endings', contrastSection(HEADER, SEPARATOR, ROW_A, ROW_B, '', ROW_X).replace(/\n/g, '\r')]
  ])('a table with %s: reads it as GitHub does, its two rows and nothing else', (_case, guidelines) => {
    const { pairs, unread } = readContrastTable(guidelines);

    expect(unread).toEqual([]);
    expect(strictest(pairs)).toEqual(ROWS_A_B);
  });
});
// --- end The Color Contrast table of DESIGN_GUIDELINES ---
