/**
 * E2E: the Prompts button on a Platform's page and on a Custom site in forced colors (My-Prompt-Manager-te7g),
 * on stand-ins, in Chrome's light and dark palettes (with the extension's theme of the same name).
 *
 * The button is styled by the stylesheet the content script adds to the page (getCSS of
 * src/content/utils/styles.ts), which the popup's classes do not reach. It is drawn by its fill alone, which
 * forced colors force to Canvas (Forced Colors in docs/DESIGN_GUIDELINES.md): it lay on the page as a bare
 * label, or a bare glyph, and its fill under the pointer and with the Prompt selector open was lost too.
 * In each placement (PLACEMENTS: the Toolbar, the Toolbar with no room for its label, the Anchored overlay, and
 * a Custom site, where its positioning says), by computed style and from the pixels:
 *
 * - at rest, a 1px edge in ButtonText inside its box, on its four sides, as a filled button of the popup;
 * - under the pointer, the same edge 2px wide;
 * - with the keyboard, its focus ring in place of its edge: 2px in Highlight, 2px off its box, whole;
 * - with the selector open, its edge at rest, and its badge filled with Highlight, its glyph in HighlightText;
 * - open and focused at once, both: its focus ring and its badge filled.
 *
 * And the edge stays on a button focused without the keyboard, though the stand-in clears the outline of its
 * buttons then, as Bootstrap does.
 * Outside forced colors the button has no outline but its focus ring, and its fills are its tokens':
 * nothing changes there. Screenshots of each state, outside forced colors and in them, in
 * FORCED_COLORS_BUTTON_SCREENSHOTS (test-results/forced-colors-prompts-button when unset).
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { BrowserContext, Page } from '@playwright/test';

import type { IconPlacementRepairs } from '../../../src/services/iconPlacementRepairs';
import type { CustomSite } from '../../../src/types';
import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { CUSTOM_SITE_EXTENSION_PATH, CUSTOM_SITE_HOSTNAME, CUSTOM_SITE_URL } from '../fixtures/custom-site-build';
import { DEFAULT_EXTENSION_PATH, type ExtensionStorage, expect, test } from '../fixtures/extension';
import { expectSelectorOpen, PLATFORM_FIELD, promptSelector, promptsButton } from '../fixtures/platform-pages';
import { animationsDone, focusRingOf, pixelsOf, RING_TOLERANCE, ringSides } from '../utils/focusRing';
import type { SystemColors } from '../utils/forcedColors';
import { edgeAsDrawn, emulateForcedColors, holdForcedColors, systemColors } from '../utils/forcedColors';
import { around, computedOf, EDGE_INK, fillOf } from '../utils/forcedColorsFill';
import { readWhileHovering } from '../utils/hover';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.FORCED_COLORS_BUTTON_SCREENSHOTS ?? 'test-results/forced-colors-prompts-button';

type Theme = 'light' | 'dark';

/** The button's states; `keyboard`: focused with Tab; `open-focused`: the selector open, and the focus back on the button */
const STATES = ['rest', 'hover', 'keyboard', 'open', 'open-focused'] as const;
type State = (typeof STATES)[number];
const isFocused = (state: State): boolean => state === 'keyboard' || state === 'open-focused';
const isOpen = (state: State): boolean => state === 'open' || state === 'open-focused';

interface Placement {
  name: string;
  /** Where the content script says it put the button (data-mpm-placement); on a Custom site, where CUSTOM_SITE's positioning says */
  placed: 'toolbar' | 'overlay' | 'custom-site';
  /** The Toolbar's width; undefined for an editor alone, with no Toolbar to be found */
  toolbar?: string;
  /** Whether the label "Prompts" shows, or the badge alone, in a round of 32px */
  label: boolean;
}

const PLACEMENTS: readonly Placement[] = [
  { name: 'toolbar', placed: 'toolbar', toolbar: 'auto', label: true },
  { name: 'toolbar-compact', placed: 'toolbar', toolbar: '150px', label: false },
  { name: 'overlay', placed: 'overlay', label: false },
  { name: 'custom-site', placed: 'custom-site', toolbar: '200px', label: false }
];

/** The Custom site: the button right after the page's toolbar, as the Element picker would have it */
const CUSTOM_SITE: CustomSite = {
  hostname: CUSTOM_SITE_HOSTNAME,
  displayName: 'Team notes',
  enabled: true,
  dateAdded: 1_760_000_000_000,
  positioning: { mode: 'custom', selector: '.toolbar', placement: 'after' }
};

/** The least ink of a side that is all curve (a pill's round end), read at one point; EDGE_INK elsewhere */
const CURVE_EDGE_INK = 0.6;
/** The least ink of a 2px edge, and the most of a 1px one */
const WIDE_EDGE_INK = 1.5;
const THIN_EDGE_INK = 1.25;

/** The button's focus ring: 2px wide, past a gap of 2px */
const RING = { width: 2, reach: 4 };

/** The fills of the button outside forced colors, its tokens' (src/theme/tokens.css) */
const FILLS: Record<Theme, Record<Exclude<State, 'open-focused'>, string> & { accent: string }> = {
  light: { rest: 'rgb(241, 235, 253)', hover: 'rgb(237, 229, 255)', keyboard: 'rgb(241, 235, 253)', open: 'rgb(109, 40, 217)', accent: 'rgb(109, 40, 217)' },
  dark: { rest: 'rgb(47, 35, 80)', hover: 'rgb(56, 41, 106)', keyboard: 'rgb(47, 35, 80)', open: 'rgb(132, 75, 242)', accent: 'rgb(132, 75, 242)' }
};

/** Claude's composer, low enough on the page for the selector to open above it; the Custom site's page is the same */
const pageOf = ({ toolbar }: Placement, theme: Theme): string => /* html */ `
<!DOCTYPE html>
<html lang="en" class="${theme}">
  <head>
    <meta charset="utf-8" />
    <title>Claude</title>
    <style>
      body { font-family: sans-serif; margin: 0; padding: 480px 32px 32px; background: #faf9f5; color: #1f2933; }
      .dark body { background: #262624; color: #e4e7eb; }
      .composer { width: 560px; margin: 0; padding: 12px; border: 1px solid #8a8a85; border-radius: 12px; }
      .ProseMirror { min-height: 96px; padding: 8px; white-space: pre-wrap; outline: none; }
      .toolbar { display: flex; align-items: center; gap: 8px; width: ${toolbar ?? 'auto'}; margin-top: 8px; }
      .toolbar button { height: 32px; min-width: 32px; }
      /* As Bootstrap's reboot writes it */
      button:focus:not(:focus-visible) { outline: 0; }
    </style>
  </head>
  <body>
    <div class="composer">
      <div class="ProseMirror" contenteditable="true" role="textbox"${toolbar ? ' data-testid="chat-input"' : ''} aria-label="Write your prompt to Claude"></div>
      ${toolbar ? `<div class="toolbar">
        <button type="button" data-testid="chat-input-attach" aria-label="Add files, connectors, and more">+</button>
        <div data-testid="composer-dictate"><button type="button" aria-label="Dictate">Mic</button></div>
        <button type="button" data-testid="chat-input-send" aria-label="Send message">Send</button>
      </div>` : ''}
    </div>
  </body>
</html>`;

/** The stand-in opened, the button placed in it, in the extension's theme */
const openWithButton = async (context: BrowserContext, storage: ExtensionStorage, placement: Placement, theme: Theme): Promise<Page> => {
  await seedLibrary(storage, {
    prompts: [createPromptSeed({ id: 'placed', title: 'Placed Prompt', content: 'Placed content.', category: DEFAULT_CATEGORY })],
    settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup', theme }
  });
  const onCustomSite = placement.placed === 'custom-site';
  if (onCustomSite) {
    await storage.seed({ promptLibrarySettings: { enabledSites: [], customSites: [CUSTOM_SITE] } });
  }
  const url = onCustomSite ? CUSTOM_SITE_URL : 'https://claude.ai/';
  await context.route(`${url}**`, async (route) => {
    if (route.request().resourceType() === 'document') {
      await route.fulfill({ status: 200, contentType: 'text/html', body: pageOf(placement, theme) });
    } else {
      await route.abort();
    }
  });
  const page = await context.newPage();
  await page.setViewportSize({ width: 800, height: 760 });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const button = promptsButton(page);
  await expect(button).toHaveCount(1);
  await expect(button).toHaveClass(theme === 'dark' ? /dark-theme/ : /^(?!.*dark-theme)/);
  if (onCustomSite) {
    const [icon, toolbar] = await Promise.all([button.boundingBox(), page.locator('.toolbar').boundingBox()]);
    expect(icon?.x, "the button, past the end of the page's toolbar").toBeGreaterThanOrEqual((toolbar?.x ?? Infinity) + (toolbar?.width ?? 0));
  } else {
    await expect(page.locator('[data-prompt-library-icon]')).toHaveAttribute('data-mpm-placement', placement.placed);
  }
  await expect(button.locator('.prompt-library-pill-label')).toBeVisible({ visible: placement.label });
  return page;
};

/** The button in `state`, from any other, its transitions and the selector's ended */
const bringTo = async (page: Page, state: State): Promise<void> => {
  const button = promptsButton(page);
  const field = page.locator(PLATFORM_FIELD.claude);
  const focused = () => button.evaluate((element) => element.matches(':focus-visible'));
  const search = promptSelector(page).getByRole('combobox', { name: 'Search prompts' });
  if ((await button.getAttribute('aria-expanded')) === 'true') {
    // The selector hears Escape only with the focus in it
    await search.focus();
    await page.keyboard.press('Escape');
    await expect(promptSelector(page)).toHaveCount(0);
  }
  await field.focus();
  await page.mouse.move(1, 1);
  if (state === 'hover') {
    await readWhileHovering(button, () => button.evaluate((element) => element.matches(':hover'))).toBe(true);
  }
  if (isFocused(state)) {
    // On a Custom site the button comes after the page's own three
    for (let tabs = 0; tabs < 4 && !(await focused()); tabs++) {
      await page.keyboard.press('Tab');
    }
    expect(await focused(), 'the button, reached with Tab').toBe(true);
  }
  if (isOpen(state)) {
    await (state === 'open' ? button.click() : page.keyboard.press('Enter'));
    await expectSelectorOpen(page);
    await expect(search).toBeFocused();
    await page.mouse.move(1, 1);
    if (state === 'open-focused') {
      // Tab stays inside the selector: a script puts the focus back, as assistive technology can
      await button.focus();
      expect(await focused(), 'the button, focused with the selector open').toBe(true);
    }
    await expect(button).toHaveAttribute('aria-expanded', 'true');
  }
  await animationsDone(page);
};

/** The button and 12px around it */
const shoot = async (page: Page, name: string): Promise<void> => {
  const box = await promptsButton(page).boundingBox();
  if (!box) {
    throw new Error('The Prompts button is not shown');
  }
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `${name}.png`), clip: { x: box.x - 12, y: box.y - 12, width: box.width + 24, height: box.height + 24 } });
};

/** The outline the button computes: "1px solid rgb(0, 0, 0) -1px", or "none" */
const outlineOf = (page: Page): Promise<string> =>
  promptsButton(page).evaluate((element) => {
    const style = getComputedStyle(element);
    return style.outlineStyle === 'none' ? 'none' : `${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor} ${style.outlineOffset}`;
  });

/** Its edge in forced colors, `width` px wide in ButtonText inside its box, by computed style and on its four sides from the pixels */
const expectEdge = async (page: Page, width: 1 | 2, label: string, palette: SystemColors): Promise<void> => {
  await holdForcedColors(page);
  const outline = await outlineOf(page);
  const sides = await edgeAsDrawn(page, promptsButton(page), { color: palette.buttonText, surface: palette.canvas });
  test.info().annotations.push({ type: 'edge', description: JSON.stringify({ label, outline, sides }) });
  expect.soft(outline, `${label}: its edge`).toBe(`${String(width)}px solid ${palette.buttonText} ${String(-width)}px`);
  for (const { side, samples, least } of sides) {
    const wanted = width === 2 ? WIDE_EDGE_INK : samples === 1 ? CURVE_EDGE_INK : EDGE_INK;
    expect.soft(least, `${label}: its edge's ${side} side, in ButtonText ${palette.buttonText}`).toBeGreaterThanOrEqual(wanted);
    if (width === 1) {
      expect.soft(least, `${label}: its edge's ${side} side, 1px wide, told apart from the 2px it has under the pointer`).toBeLessThanOrEqual(THIN_EDGE_INK);
    }
  }
};

/** Its badge in forced colors: filled with Highlight, its glyph in HighlightText, or, `open` false, with no fill of its own */
const expectBadge = async (page: Page, open: boolean, label: string, palette: SystemColors): Promise<void> => {
  await holdForcedColors(page);
  const badge = await computedOf(promptsButton(page).locator('.prompt-library-pill-badge'));
  const pixels = await pixelsOf(page, around(badge.box));
  const [highlight, glyph] = [palette.highlightOnCanvas, open ? palette.highlightText : palette.buttonText].map((color) => fillOf(pixels, badge.box, color).share);
  test.info().annotations.push({ type: 'badge', description: JSON.stringify({ label, badge, highlight, glyph }) });
  expect.soft(badge.background, `${label}: its badge's fill`).toBe(open ? palette.highlight : palette.canvas);
  // Most of the glyph's thin lines are antialiased: 5% of the round is drawn in its very color, none in the other state's
  expect.soft(glyph, `${label}: its glyph, the share of its badge drawn in ${open ? 'HighlightText' : 'ButtonText'}`).toBeGreaterThanOrEqual(0.02);
  if (open) {
    expect.soft(highlight, `${label}: the share of its badge drawn in Highlight ${palette.highlightOnCanvas}`).toBeGreaterThanOrEqual(0.5);
  } else {
    expect.soft(highlight, `${label}: no more of its badge near Highlight than its glyph's antialiasing`).toBeLessThanOrEqual(0.1);
  }
};

/** Its keyboard ring in forced colors, by computed style and whole on its four sides from the pixels */
const expectRing = async (page: Page, label: string, palette: SystemColors): Promise<void> => {
  await holdForcedColors(page);
  const ring = await focusRingOf(promptsButton(page));
  const sides = await ringSides(page, { ...ring, color: palette.highlightOnCanvas });
  test.info().annotations.push({ type: 'ring', description: JSON.stringify({ label, ring, sides }) });
  expect.soft({ style: ring.style, width: ring.width, reach: ring.reach, color: ring.color }, `${label}: its ring`).toEqual({ style: 'solid', ...RING, color: palette.highlight });
  for (const side of sides) {
    expect.soft(side.worst, `${label}: its ring's ${side.side} side, in Highlight over Canvas ${palette.highlightOnCanvas}`).toBeLessThanOrEqual(RING_TOLERANCE);
  }
};

test.describe('Forced colors: the Prompts button keeps its shape and its states (My-Prompt-Manager-te7g)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const placement of PLACEMENTS) {
    test.describe(placement.name, () => {
      test.use({ extensionPath: placement.placed === 'custom-site' ? CUSTOM_SITE_EXTENSION_PATH : DEFAULT_EXTENSION_PATH });

      for (const theme of ['light', 'dark'] as const) {
        test(`an edge at rest, wider under the pointer, the focus ring in its place when focused, the badge filled when open (${theme} palette)`, async ({ context, storage }) => {
          const page = await openWithButton(context, storage, placement, theme);
          const button = promptsButton(page);

          // Outside forced colors: its fills, and no outline but its focus ring
          await page.emulateMedia({ forcedColors: 'none', colorScheme: theme });
          for (const state of STATES) {
            await bringTo(page, state);
            await expect(button, `${state}: its fill`).toHaveCSS('background-color', FILLS[theme][state === 'open-focused' ? 'open' : state]);
            await expect(button.locator('.prompt-library-pill-badge'), `${state}: its badge's fill`).toHaveCSS('background-color', FILLS[theme].accent);
            expect(await outlineOf(page), `${state}: its outline`).toBe(isFocused(state) ? `2px solid ${FILLS[theme].accent} 2px` : 'none');
            await shoot(page, `${placement.name}-${state}-${theme}`);
          }
          await bringTo(page, 'rest');

          await emulateForcedColors(page, theme);
          const palette = await systemColors(page);
          for (const state of STATES) {
            const label = `${placement.name}, ${state} (${theme} palette)`;
            await bringTo(page, state);
            await holdForcedColors(page);
            await shoot(page, `${placement.name}-${state}-forced-colors-${theme}`);
            if (isFocused(state)) {
              await expectRing(page, label, palette);
            } else {
              await expectEdge(page, state === 'hover' ? 2 : 1, label, palette);
            }
            await expectBadge(page, isOpen(state), label, palette);
          }
          await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `${placement.name}-page-forced-colors-${theme}.png`) });

          if (placement.placed === 'overlay') {
            // The content script waits five seconds for a Toolbar rendered late, then reports the overlay: about
            // when this test ends. Closed while the service worker records it, the context would fail that write
            await expect.poll(async () => (await storage.get<{ iconPlacementRepairs?: IconPlacementRepairs }>('iconPlacementRepairs')).iconPlacementRepairs?.['claude.ai']?.status).toBe('overlay');
          }
        });
      }
    });
  }

  test("the edge stays on a button focused without the keyboard, on a page that clears that focus's outline", async ({ context, storage }) => {
    const page = await openWithButton(context, storage, PLACEMENTS[0], 'light');
    const button = promptsButton(page);
    await emulateForcedColors(page, 'light');
    const palette = await systemColors(page);

    // Pressed, then let go off the button: no click, so the selector does not open and take the focus
    await button.hover();
    await page.mouse.down();
    await page.mouse.move(1, 1);
    await page.mouse.up();
    await animationsDone(page);
    expect(await button.evaluate((element) => element.matches(':focus:not(:focus-visible)')), 'focused, not with the keyboard').toBe(true);
    await expectEdge(page, 1, 'focused without the keyboard', palette);
  });
});
