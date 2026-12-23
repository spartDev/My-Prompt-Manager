/**
 * E2E: the Prompt selector's dots, its active tab and its selected row (My-Prompt-Manager-qofy), its filled
 * buttons and its Insertion confirmation (My-Prompt-Manager-9jrv) in forced colors, on the claude.ai stand-in
 * page, in Chrome's light and dark palettes (with the extension's theme of the same name).
 *
 * The selector is styled by its own stylesheet, in its shadow root (src/content/selector/selectorStyles.ts),
 * which the popup's classes do not reach. Forced colors force every color there but a system color to the
 * user's palette (Forced Colors in docs/DESIGN_GUIDELINES.md): a dot, drawn by its fill alone, drew
 * nothing, the active tab and the selected row, each told apart by its fill, were drawn as the others, and
 * a button or the confirmation, drawn by its fill alone, was a bare label.
 * Read, by computed style and from the pixels:
 *
 * - a dot in its Category's own color, in a tab and in a row, keeps it, with a 1px edge in CanvasText
 *   inside its box, as the popup's Category dots (expectColorKept of tests/e2e/utils/forcedColorsFill.ts):
 *   Ocean Blue, and Slate and Yellow, the two nearest a palette's Canvas;
 * - a dot in a token's color (All, Pinned, Recent, and Uncategorized, which has no color) is forced as
 *   every token is, its fill Canvas, and keeps its shape by the same edge (expectEdgeAlone);
 * - the active tab shows a bar in Highlight, a run of ACTIVE_TAB_MARK px or more along a row of its box;
 *   every other tab none past a glyph's antialiasing (INACTIVE_TAB_RUN). All at the opening, then
 *   Research, a Category, reached with the arrows, the search field keeping the keyboard;
 * - the selected row, the one Enter inserts (aria-activedescendant), draws a solid 2px ring in Highlight
 *   2px inside its box, whole on its four sides (ringSides), and every other row none: the first row at
 *   the opening, then the second, reached with ArrowDown;
 * - the close button, the Insert button and the confirmation's Undo draw a 1px edge in ButtonText inside
 *   their box, and the confirmation one in CanvasText around its own, whole on their four sides
 *   (expectEdge). With the keyboard, each button draws its 2px focus ring in Highlight in place of its edge,
 *   whole too (expectKeyboardRing): Undo's reaches the confirmation's box, and leaves its edge whole.
 *
 * Outside forced colors each dot has no edge and its color, the active tab no bar, the selected row no
 * ring, and the buttons and the confirmation no edge: nothing changes there. Screenshots of the selector, each state outside forced colors and in them, in
 * FORCED_COLORS_SELECTOR_SCREENSHOTS (test-results/forced-colors-prompt-selector when unset):
 * selector-<state>-<theme>.png and selector-<state>-forced-colors-<theme>.png.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { insertionPill, tabToUndo, undoButton } from '../fixtures/insertion-flow';
import { openPlatform, openPromptSelector, promptRow, promptSelector } from '../fixtures/platform-pages';
import { animationsDone, focusRingOf, pixelsOf, RING_TOLERANCE, ringSides } from '../utils/focusRing';
import type { SystemColors } from '../utils/forcedColors';
import { edgeAsDrawn, emulateForcedColors, holdForcedColors, longestHighlightRun, systemColors } from '../utils/forcedColors';
import { around, computedOf, drawsNoShadow, EDGE_INK, edgeDrawn, expectColorKept, fillOf, rgbOf, SIDES } from '../utils/forcedColorsFill';
import { whileHovering } from '../utils/hover';
import { createCategorySeed, createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.FORCED_COLORS_SELECTOR_SCREENSHOTS ?? 'test-results/forced-colors-prompt-selector';

type Theme = 'light' | 'dark';

/**
 * Three of the 12 Category colors, as the popup's spec reads them: Ocean Blue, and the two nearest a
 * palette's Canvas, Slate (2.7:1 on black) and Yellow (1.9:1 on white)
 */
const COLORS: Record<string, string> = { Writing: '#2563EB', Research: '#475569', Ideas: '#EAB308' };

/** The Default Category, which every Library has, stored with no color: its dot is a token's */
const UNCATEGORIZED = 'Uncategorized';

const PROMPTS = [...Object.keys(COLORS), UNCATEGORIZED].map((category) =>
  createPromptSeed({ id: `prompt-${category.toLowerCase()}`, title: `A ${category} prompt`, content: `Some ${category} text`, category })
);

/**
 * What tells the active tab apart, as the popup's Section tabs and filter pills are read
 * (forced-colors.spec.ts): its bar in Highlight, a run along a row of its box. All, the narrowest tab,
 * 53px wide, draws one 31px long, from its padding on each side, 72px under Research. An inactive tab
 * has a run of a few pixels near Highlight at most, a glyph's antialiasing: 6 at most in Chrome's light
 * palette, where a gray of its edge lies within RING_TOLERANCE of Highlight drawn over Canvas, 0 in the
 * dark one
 */
const ACTIVE_TAB_MARK = 16;
const INACTIVE_TAB_RUN = 10;

/** The selector at rest: the pointer off it, and its opening, its rows' rise and its tabs' transitions ended */
const atRest = async (page: Page): Promise<void> => {
  await page.mouse.move(1, 1);
  await animationsDone(page);
  await promptSelector(page).evaluate((dialog) => Promise.all(dialog.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => undefined))));
};

/** Forced colors on, held (emulateForcedColors), or off, in the palette of `theme`, once the selector is at rest */
const forcedColors = async (page: Page, theme: Theme, active: boolean): Promise<void> => {
  if (active) {
    await emulateForcedColors(page, theme);
  } else {
    await page.emulateMedia({ forcedColors: 'none', colorScheme: theme });
  }
  await atRest(page);
};

/** The selector, or `shown`, and 12px around it */
const shoot = async (page: Page, state: string, theme: Theme, forced: boolean, shown: Locator = promptSelector(page)): Promise<void> => {
  const box = await shown.boundingBox();
  if (!box) {
    throw new Error(`Nothing to shoot for ${state}`);
  }
  const clip = { x: Math.max(0, box.x - 12), y: Math.max(0, box.y - 12), width: box.width + 24, height: box.height + 24 };
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `selector-${state}${forced ? '-forced-colors' : ''}-${theme}.png`), clip });
};

/** The color the Category a tab or a row names is stored with; undefined for All, Pinned, Recent and Uncategorized */
const colorOf = (category: string): string | undefined => COLORS[category];

/**
 * Brings a tab or a row to the middle of its scroll box, the tabs scrolling sideways and the list down,
 * whole and clear of its edges, which can cut a fraction of a pixel off one scrolled just into view
 */
const inView = async (page: Page, element: Locator): Promise<void> => {
  await element.evaluate((node) => {
    node.scrollIntoView({ block: 'center', inline: 'center' });
  });
  await expect(element).toBeInViewport({ ratio: 1 });
  await atRest(page);
};

/**
 * A dot in a token's color in forced colors: forced as every token is, its fill Canvas, and its shape kept
 * by a 1px edge in CanvasText, by its computed style (forced-color-adjust auto, its fill Canvas, its edge,
 * no shadow) and its pixels (95% of its fill off its edges in Canvas, its edge on each side, read as
 * expectColorKept reads one)
 */
const expectEdgeAlone = async (page: Page, dot: Locator, label: string, palette: SystemColors): Promise<void> => {
  await holdForcedColors(page);
  await atRest(page);
  const computed = await computedOf(dot);
  const pixels = await pixelsOf(page, around(computed.box));
  const fill = fillOf(pixels, computed.box, palette.canvas);
  const sides = Object.fromEntries(SIDES.map((side) => [side, edgeDrawn(pixels, computed.box, side, { edge: palette.canvasText, fill: palette.canvas, surface: palette.canvas })]));
  test.info().annotations.push({ type: 'edge-alone', description: JSON.stringify({ label, computed, fill, sides }) });
  expect.soft(computed.adjust, `${label}: forced-color-adjust`).toBe('auto');
  expect.soft(computed.background, `${label}: its fill, a token's, forced to Canvas`).toBe(palette.canvas);
  expect.soft(computed.border, `${label}: its edge, 1px in CanvasText`).toBe(`1px solid ${palette.canvasText}`);
  expect.soft(drawsNoShadow(computed.shadow), `${label}: no shadow (${computed.shadow})`).toBe(true);
  expect.soft(fill.read, `${label}: the pixels of its fill read`).toBeGreaterThan(0);
  expect.soft(fill.share, `${label}: its fill drawn in Canvas ${palette.canvas}`).toBeGreaterThanOrEqual(0.95);
  for (const side of SIDES) {
    expect.soft(sides[side], `${label}: its edge's ${side} side, in CanvasText ${palette.canvasText}`).toBe(true);
  }
};

/** A tab's or a row's dot in forced colors: its Category's color kept, or a token's forced, each with its edge */
const expectDot = async (page: Page, dot: Locator, category: string, label: string, palette: SystemColors): Promise<void> => {
  const color = colorOf(category);
  if (color === undefined) {
    await expectEdgeAlone(page, dot, label, palette);
  } else {
    await expectColorKept(page, dot, { color: rgbOf(color), label }, palette);
  }
};

/** Every tab, brought into view: its dot, and its mark when active, none when not */
const expectTabs = async (page: Page, active: string, where: string, palette: SystemColors): Promise<void> => {
  const tabs = promptSelector(page).getByRole('tab');
  await expect(tabs).toHaveText(['All', 'Pinned', 'Recent', UNCATEGORIZED, ...Object.keys(COLORS)]);
  for (const tab of await tabs.all()) {
    const name = (await tab.textContent()) ?? '';
    const isActive = name === active;
    await expect(tab).toHaveAttribute('aria-selected', String(isActive));
    await inView(page, tab);
    await holdForcedColors(page);
    const longest = await longestHighlightRun(page, tab, palette);
    test.info().annotations.push({ type: 'tab-mark', description: JSON.stringify({ where, tab: name, isActive, longest }) });
    if (isActive) {
      expect.soft(longest.run, `${name}, the active tab (${where}): its mark in Highlight ${palette.highlightOnCanvas}, the longest run along a row`).toBeGreaterThanOrEqual(ACTIVE_TAB_MARK);
    } else {
      expect.soft(longest.run, `${name}, an inactive tab (${where}): no mark in Highlight, the longest run along a row`).toBeLessThanOrEqual(INACTIVE_TAB_RUN);
    }
    await expectDot(page, tab.locator('.mpm-dot'), name, `The ${name} tab's dot (${where})`, palette);
  }
};

/**
 * The selected row's ring in forced colors, as a Dropdown menu's item with the keyboard draws its own in
 * the popup (forced-colors.spec.ts): a 2px outline in Highlight 2px inside its box
 */
const SELECTED_ROW_RING = { width: 2, reach: -2 };

/**
 * In forced colors, the selected row, `selected`, brought into view, draws its ring, whole in Highlight
 * over Canvas, and every other row listed draws none
 */
const expectSelectedRow = async (page: Page, selected: string, where: string, palette: SystemColors): Promise<void> => {
  const row = promptRow(page, selected);
  await expect(row).toHaveAttribute('aria-selected', 'true');
  await expect(promptSelector(page).getByRole('listbox')).toHaveAttribute('aria-activedescendant', (await row.getAttribute('id')) ?? '');
  await inView(page, row);
  await holdForcedColors(page);
  const label = `${(await row.locator('.mpm-row-title').textContent()) ?? ''}, the selected row (${where})`;
  const ring = await focusRingOf(row);
  const sides = await ringSides(page, { ...ring, color: palette.highlightOnCanvas });
  test.info().annotations.push({ type: 'selected-row-ring', description: JSON.stringify({ label, ring, sides }) });
  expect.soft({ style: ring.style, width: ring.width, reach: ring.reach, color: ring.color }, `${label}: its ring`).toEqual({ style: 'solid', ...SELECTED_ROW_RING, color: palette.highlight });
  for (const side of sides) {
    expect.soft(side.worst, `${label}: its ring's ${side.side} side, in Highlight over Canvas ${palette.highlightOnCanvas}`).toBeLessThanOrEqual(RING_TOLERANCE);
  }
  for (const other of await promptSelector(page).getByRole('option', { selected: false }).all()) {
    const { style } = await focusRingOf(other);
    expect.soft(style, `${(await other.locator('.mpm-row-title').textContent()) ?? ''}, a row not selected (${where}): no ring`).toBe('none');
  }
};

/**
 * Outside forced colors, nothing changes: no dot has an edge, a Category's dot is its color, the active
 * tab draws no bar (its ::after has no content) and no row a ring
 */
const expectUnforced = async (page: Page, active: string, where: string): Promise<void> => {
  const selector = promptSelector(page);
  for (const dot of await selector.locator('.mpm-dot').all()) {
    await expect(dot, `a dot (${where}): no edge`).toHaveCSS('border-top-width', '0px');
    await expect(dot, `a dot (${where}): forced-color-adjust`).toHaveCSS('forced-color-adjust', 'auto');
  }
  for (const [category, color] of Object.entries(COLORS)) {
    await expect(selector.getByRole('tab', { name: category, exact: true }).locator('.mpm-dot')).toHaveCSS('background-color', rgbOf(color));
  }
  const tab = selector.getByRole('tab', { selected: true });
  await expect(tab).toHaveText(active);
  expect(await tab.evaluate((element) => getComputedStyle(element, '::after').content), `the active tab, ${active} (${where}): no bar`).toBe('none');
  // The rows listed: all four under All, Research's alone under Research
  for (const row of await selector.getByRole('option').all()) {
    await expect(row, `a row (${where}): no ring`).toHaveCSS('outline-style', 'none');
    const color = colorOf((await row.locator('.mpm-row-category').textContent()) ?? '');
    if (color !== undefined) {
      await expect(row.locator('.mpm-dot')).toHaveCSS('background-color', rgbOf(color));
    }
  }
};

/**
 * The least ink of a 1px edge on a side that is all curve, read at its middle alone (a round button, the
 * end of a pill), which Chrome antialiases; 0 with none. The others read EDGE_INK or more at each point
 */
const CURVE_EDGE_INK = 0.6;

/** A filled button's edge, 1px inside its box, and the confirmation's, 1px around it, clear of Undo's focus ring */
const BUTTON_EDGE_OFFSET = '-1px';
const PILL_EDGE_OFFSET = '0px';

/** In forced colors, a shape drawn by its fill alone draws a 1px edge in `color`, whole on its four sides */
const expectEdge = async (page: Page, shape: Locator, label: string, { color, offset }: { color: string; offset: string }, palette: SystemColors): Promise<void> => {
  await holdForcedColors(page);
  const { fill, outline } = await shape.evaluate((element) => {
    const style = getComputedStyle(element);
    return { fill: style.backgroundColor, outline: `${style.outlineWidth} ${style.outlineStyle} ${style.outlineColor} ${style.outlineOffset}` };
  });
  const sides = await edgeAsDrawn(page, shape, { color, surface: palette.canvas });
  test.info().annotations.push({ type: 'edge', description: JSON.stringify({ label, fill, outline, sides }) });
  expect.soft(outline, `${label}: its edge`).toBe(`1px solid ${color} ${offset}`);
  for (const side of sides) {
    expect.soft(side.least, `${label}: its edge's ${side.side} side, in ${color} on Canvas ${palette.canvas}`).toBeGreaterThanOrEqual(side.samples === 1 ? CURVE_EDGE_INK : EDGE_INK);
  }
};

/** In forced colors, a button with the keyboard draws its 2px focus ring 2px off its box, whole in Highlight, in place of its edge */
const expectKeyboardRing = async (page: Page, button: Locator, label: string, palette: SystemColors): Promise<void> => {
  await expect(button).toBeFocused();
  await holdForcedColors(page);
  const ring = await focusRingOf(button);
  const sides = await ringSides(page, { ...ring, color: palette.highlightOnCanvas });
  test.info().annotations.push({ type: 'keyboard-ring', description: JSON.stringify({ label, ring, sides }) });
  expect.soft({ style: ring.style, width: ring.width, reach: ring.reach, color: ring.color }, `${label}, with the keyboard: its ring`).toEqual({ style: 'solid', width: 2, reach: 4, color: palette.highlight });
  for (const side of sides) {
    expect.soft(side.worst, `${label}, with the keyboard: its ring's ${side.side} side, in Highlight over Canvas ${palette.highlightOnCanvas}`).toBeLessThanOrEqual(RING_TOLERANCE);
  }
};

/** Outside forced colors, a shape drawn by its fill has no edge */
const expectNoEdge = async (shape: Locator, label: string): Promise<void> => {
  await expect(shape, `${label}: no outline`).toHaveCSS('outline-style', 'none');
  await expect(shape, `${label}: no border`).toHaveCSS('border-top-width', '0px');
};

test.describe('Forced colors: the Prompt selector draws its dots and marks its active tab and its selected row (My-Prompt-Manager-qofy)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`each dot keeps its Category's color or its shape, the active tab and the selected row are marked, All then a Category (${theme} palette)`, async ({ context, storage }) => {
      await seedLibrary(storage, {
        prompts: PROMPTS,
        categories: Object.entries(COLORS).map(([name, color]) => createCategorySeed({ name, color })),
        settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup', theme }
      });
      const page = await openPlatform(context, 'claude');
      await openPromptSelector(page);
      await expect(page.locator('#mpm-prompt-selector')).toHaveAttribute('data-theme', theme);
      const selector = promptSelector(page);
      const search = selector.getByRole('combobox', { name: 'Search prompts' });
      await expect(search).toBeFocused();
      const where = `${theme} palette`;

      await forcedColors(page, theme, false);
      await expectUnforced(page, 'All', where);
      await shoot(page, 'all', theme, false);

      await forcedColors(page, theme, true);
      const palette = await systemColors(page);
      test.info().annotations.push({ type: 'palette', description: JSON.stringify(palette) });

      // All at the opening: every tab's dot and mark, then every row's dot
      await expectTabs(page, 'All', `All active, ${where}`, palette);
      for (const prompt of PROMPTS) {
        const row = promptRow(page, prompt.id);
        await inView(page, row);
        await expectDot(page, row.locator('.mpm-dot'), prompt.category, `The ${prompt.category} row's dot (${where})`, palette);
      }
      // The selected row: the first at the opening, then the second, reached with ArrowDown
      await expectSelectedRow(page, PROMPTS[0].id, `All active, ${where}`, palette);
      await selector.locator('.mpm-tab').first().evaluate((node) => { node.scrollIntoView({ inline: 'nearest' }); });
      await promptRow(page, PROMPTS[0].id).evaluate((node) => { node.scrollIntoView({ block: 'nearest' }); });
      await atRest(page);
      await shoot(page, 'all', theme, true);
      await page.keyboard.press('ArrowDown');
      await expect(search).toBeFocused();
      await expectSelectedRow(page, PROMPTS[1].id, `All active, ArrowDown, ${where}`, palette);
      await shoot(page, 'all-arrow-down', theme, true);
      await forcedColors(page, theme, false);
      await expectUnforced(page, 'All', `ArrowDown, ${where}`);
      await shoot(page, 'all-arrow-down', theme, false);
      await forcedColors(page, theme, true);

      // Research, a Category, reached with the arrows from the search field, which keeps the keyboard
      for (let step = 0; step < 5; step++) {
        await page.keyboard.press('ArrowRight');
      }
      await expect(selector.getByRole('tab', { selected: true })).toHaveText('Research');
      await expect(search).toBeFocused();
      await expect.poll(() => selector.locator('.mpm-row-title').allTextContents()).toEqual(['A Research prompt']);
      await expectTabs(page, 'Research', `Research active, ${where}`, palette);
      await expectSelectedRow(page, 'prompt-research', `Research active, ${where}`, palette);
      await inView(page, selector.getByRole('tab', { name: 'Research', exact: true }));
      await shoot(page, 'research', theme, true);

      await forcedColors(page, theme, false);
      await expectUnforced(page, 'Research', `Research active, ${where}`);
      await shoot(page, 'research', theme, false);
    });
  }
});

test.describe("Forced colors: the Prompt selector's filled buttons and its Insertion confirmation keep their shape (My-Prompt-Manager-9jrv)", () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`the close button, the Insert button, the confirmation and its Undo each draw an edge (${theme} palette)`, async ({ context, storage }) => {
      await seedLibrary(storage, {
        prompts: [createPromptSeed({ id: 'translate', title: 'Translate a text', content: 'Translate {{text}} into French.' })],
        settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup', theme }
      });
      const page = await openPlatform(context, 'claude');
      // Room above the input field, where the confirmation shows, over nothing of the page
      await page.addStyleTag({ content: 'main { margin-top: 120px; }' });
      await openPromptSelector(page);
      await expect(page.locator('#mpm-prompt-selector')).toHaveAttribute('data-theme', theme);
      const selector = promptSelector(page);

      const close = selector.getByRole('button', { name: 'Close' });
      await forcedColors(page, theme, false);
      await expectNoEdge(close, 'The close button');
      await shoot(page, 'close', theme, false);
      await forcedColors(page, theme, true);
      const palette = await systemColors(page);
      const buttonEdge = { color: palette.buttonText, offset: BUTTON_EDGE_OFFSET };
      await expectEdge(page, close, 'The close button', buttonEdge, palette);
      await shoot(page, 'close', theme, true);
      await page.keyboard.press('Tab');
      await expectKeyboardRing(page, close, 'The close button', palette);

      // The variables step, reached with the mouse, its first field with the focus
      await promptRow(page, 'translate').click();
      const insert = selector.getByRole('button', { name: /Insert into the chat/ });
      await forcedColors(page, theme, false);
      await expectNoEdge(insert, 'The Insert button');
      await shoot(page, 'insert', theme, false);
      await forcedColors(page, theme, true);
      await expectEdge(page, insert, 'The Insert button', buttonEdge, palette);
      await shoot(page, 'insert', theme, true);
      await page.keyboard.press('Tab');
      await expectKeyboardRing(page, insert, 'The Insert button', palette);

      // The confirmation, which stays while the pointer is on it, then while Undo has the keyboard
      await page.keyboard.press('Enter');
      const pill = insertionPill(page);
      const undo = undoButton(page);
      const pillEdge = { color: palette.canvasText, offset: PILL_EDGE_OFFSET };
      await whileHovering(pill, async () => {
        await animationsDone(page);
        await expectEdge(page, pill, 'The confirmation', pillEdge, palette);
        await expectEdge(page, undo, "The confirmation's Undo", buttonEdge, palette);
        await shoot(page, 'confirmation', theme, true, pill);
        await page.emulateMedia({ forcedColors: 'none', colorScheme: theme });
        await expectNoEdge(pill, 'The confirmation');
        await expectNoEdge(undo, "The confirmation's Undo");
        await shoot(page, 'confirmation', theme, false, pill);
        await emulateForcedColors(page, theme);
        await tabToUndo(page);
      });
      await expectKeyboardRing(page, undo, "The confirmation's Undo", palette);
      await expectEdge(page, pill, 'The confirmation, its Undo with the keyboard', pillEdge, palette);
      await shoot(page, 'confirmation-undo-keyboard', theme, true, pill);
    });
  }
});
