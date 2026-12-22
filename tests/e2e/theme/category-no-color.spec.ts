/**
 * E2E: a Category with no color is grey (My-Prompt-Manager-pvb5), as the Prompt selector draws one: the
 * popup, the side panel and Analytics draw it in the tertiary text token, `--text-color-tertiary`, wherever
 * they draw a Category's color, and a Category with a color keeps it. Read on the built extension, light and
 * dark, in the popup (400 x 600) and a side panel 320 x 600, and in the full-page Analytics (1280 x 900),
 * from the computed styles and the painted pixels:
 * - the chip of a Library card: the tertiary at 13% over the card, its name in text-secondary, 4.5:1 or more
 *   on the chip as painted;
 * - the dot of its Library filter pill, and of its chip in the editor; that chip chosen, its border in the
 *   tertiary and its name in text-secondary, 4.5:1 or more as painted;
 * - its swatch in Your Categories, and its Category sheet: no preset chosen, the preview in the tertiary with
 *   the initial in the card's color; a Save with no swatch picked stores it with no color;
 * - its dot in Analytics' Categories;
 * - in forced colors (both palettes), the grey, a token, is forced as every token is, as the Prompt selector
 *   does (My-Prompt-Manager-qofy): its dots, its swatch and its preview are empty, Canvas inside a 1px CanvasText
 *   edge, beside Uncategorized's, while a Category's own color, user data, is kept (CATEGORY_COLOR_FORCED_COLORS);
 *   its chip draws in the system colors, as Work's.
 * Each screen is shot before its colors are read, so a run on a build without the change shoots it too.
 * Screenshots in NO_COLOR_SCREENSHOTS (test-results/category-no-color when unset): <screen>-<surface>-<theme>.png
 */
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import type { Category, Prompt } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { CategoryManagerPage } from '../pages/CategoryManagerPage';
import { LibraryPage } from '../pages/LibraryPage';
import { animationsDone } from '../utils/animations';
import { pixelsOf } from '../utils/focusRing';
import { emulateForcedColors, holdForcedColors, systemColors } from '../utils/forcedColors';
import { createPromptSeed, createUsageEventSeed, seedLibrary, seedUsageHistory } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.NO_COLOR_SCREENSHOTS ?? 'test-results/category-no-color';

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 600 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

type Theme = 'light' | 'dark';
type Surface = (typeof SURFACES)[number];

const TEAL = '#0F766E';
const SLATE = '#475569';

/** Notes is stored with no color; Ideas takes Slate, the preset nearest the grey */
const CATEGORIES: Category[] = [
  { id: 'notes', name: 'Notes' },
  { id: 'work', name: 'Work', color: TEAL },
  { id: 'ideas', name: 'Ideas', color: SLATE }
];

const PROMPTS: Prompt[] = [
  createPromptSeed({ id: 'prompt-notes', title: 'Meeting notes', content: 'Summarize the meeting in five points.', category: 'Notes', updatedAt: Date.now() }),
  createPromptSeed({ id: 'prompt-work', title: 'Weekly report', content: 'Draft the weekly report.', category: 'Work', updatedAt: Date.now() - 1000 }),
  createPromptSeed({ id: 'prompt-ideas', title: 'Brainstorm', content: 'List ten ideas.', category: 'Ideas', updatedAt: Date.now() - 2000 })
];

/** Notes used most, so it ranks first in Analytics */
const usageHistory = () => {
  const now = Date.now();
  return [
    ...[1, 2, 3].map(hours => createUsageEventSeed({ promptId: 'prompt-notes', timestamp: now - hours * 3_600_000, platform: 'claude' })),
    ...[4, 5].map(hours => createUsageEventSeed({ promptId: 'prompt-work', timestamp: now - hours * 3_600_000, platform: 'chatgpt' })),
    createUsageEventSeed({ promptId: 'prompt-ideas', timestamp: now - 6 * 3_600_000, platform: 'claude' })
  ];
};

/** "#0F766E" as Chrome computes it: "rgb(15, 118, 110)" */
const rgbOf = (hex: string): string => `rgb(${channelsOf(hex).join(', ')})`;

const channelsOf = (color: string): number[] => {
  const hex = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color.trim());
  if (hex) {
    return hex.slice(1).map(channel => Number.parseInt(channel, 16));
  }
  const rgb = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/.exec(color);
  if (!rgb) {
    throw new Error(`Not a color: ${color}`);
  }
  return rgb.slice(1).map(Number);
};

/** `amount` of `to` over `from`, as a translucent color is painted over an opaque one */
const mix = (from: string, to: string, amount: number): number[] => {
  const [start, end] = [channelsOf(from), channelsOf(to)];
  return start.map((channel, index) => Math.round(channel + (end[index] - channel) * amount));
};

const luminance = ([red, green, blue]: number[]): number => {
  const linear = (channel: number) => (channel / 255 <= 0.03928 ? channel / 255 / 12.92 : ((channel / 255 + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
};

const contrast = (first: number[], second: number[]): number => {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
};

/** The tokens a Category with no color is drawn with, in the page's theme, as Chrome computes them: "rgb(111, 103, 135)" */
const tokensOf = (page: Page): Promise<{ tertiary: string; secondary: string; card: string }> =>
  page.evaluate(() => {
    const computed = (token: string): string => {
      const probe = document.createElement('span');
      probe.style.color = `var(${token})`;
      document.body.append(probe);
      const { color } = getComputedStyle(probe);
      probe.remove();
      return color;
    };
    return {
      tertiary: computed('--text-color-tertiary'),
      secondary: computed('--text-color-secondary'),
      card: computed('--background-color-card')
    };
  });

/** A chip's fill as painted: the pixel at the middle of its top padding, `inset` px under its top edge */
const paintedFill = async (page: Page, chip: Locator, inset: number): Promise<number[]> => {
  const box = await chip.boundingBox();
  if (!box) {
    throw new Error('The chip is not drawn');
  }
  const pixels = await pixelsOf(page, box);
  const color = pixels.colorAt(box.x + box.width / 2, box.y + inset);
  if (!color) {
    throw new Error('The chip is out of the screenshot');
  }
  return channelsOf(color);
};

/** What a shape draws, as Chrome computes it */
const computedOf = (locator: Locator) =>
  locator.evaluate(element => {
    const style = getComputedStyle(element);
    return {
      adjust: style.getPropertyValue('forced-color-adjust'),
      background: style.backgroundColor,
      color: style.color,
      edge: style.borderTopColor,
      edgeWidth: style.borderTopWidth
    };
  });

const open = async (page: Page, extensionId: string, surface: Surface): Promise<void> => {
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
};

const shoot = async (page: Page, screen: string, surface: string, theme: Theme): Promise<void> => {
  await page.mouse.move(1, 1);
  await animationsDone(page);
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `${screen}-${surface}-${theme}.png`) });
};

test.describe('A Category with no color is grey (My-Prompt-Manager-pvb5)', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`in the Library, the editor and Categories (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface);
        const library = new LibraryPage(page);
        await library.expectPromptVisible('Meeting notes');
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
        const tokens = await tokensOf(page);
        const where = `${surface.name}, ${theme}`;

        // The Library: the card's chip and the filter pill's dot
        await shoot(page, 'library', surface.name, theme);
        const chip = page.getByTitle('Category: Notes');
        await expect.soft(chip, `the chip's name (${where})`).toHaveCSS('color', rgbOf(tokens.secondary));
        const chipFill = await paintedFill(page, chip, 1.5);
        const tint = mix(tokens.card, tokens.tertiary, 0.13);
        expect.soft(Math.max(...chipFill.map((channel, index) => Math.abs(channel - tint[index]))), `the chip's fill ${JSON.stringify(chipFill)}, the tertiary at 13% over the card ${JSON.stringify(tint)} (${where})`).toBeLessThanOrEqual(3);
        expect.soft(contrast(channelsOf(tokens.secondary), chipFill), `the chip's name on its fill as painted (${where})`).toBeGreaterThanOrEqual(4.5);
        await expect.soft(page.getByTitle('Category: Work'), `Work's chip keeps its color (${where})`).toHaveCSS('background-color', `rgba(${channelsOf(TEAL).join(', ')}, 0.13)`);

        const filter = page.getByRole('radiogroup', { name: 'Library filter' });
        await expect.soft(filter.getByRole('radio', { name: 'Notes', exact: true }).getByTestId('category-dot'), `the Notes pill's dot (${where})`).toHaveCSS('background-color', rgbOf(tokens.tertiary));
        await expect.soft(filter.getByRole('radio', { name: 'Work', exact: true }).getByTestId('category-dot'), `the Work pill's dot keeps its color (${where})`).toHaveCSS('background-color', rgbOf(TEAL));

        // The editor of a new Prompt: the chip's dot, then the chip chosen
        await library.clickAddNewPrompt();
        const chips = page.getByRole('radiogroup', { name: 'Category' });
        const notes = chips.getByRole('radio', { name: 'Notes', exact: true });
        await expect(notes).toBeVisible();
        await shoot(page, 'editor', surface.name, theme);
        await expect.soft(notes.locator('[style*="background-color"]'), `the Notes chip's dot (${where})`).toHaveCSS('background-color', rgbOf(tokens.tertiary));
        await expect.soft(chips.getByRole('radio', { name: 'Work', exact: true }).locator('[style*="background-color"]'), `the Work chip's dot keeps its color (${where})`).toHaveCSS('background-color', rgbOf(TEAL));

        await notes.click();
        await expect(notes).toHaveAttribute('aria-checked', 'true');
        await shoot(page, 'editor-chosen', surface.name, theme);
        await expect.soft(notes, `the chosen Notes chip's border (${where})`).toHaveCSS('border-top-color', rgbOf(tokens.tertiary));
        await expect.soft(notes, `the chosen Notes chip's name (${where})`).toHaveCSS('color', rgbOf(tokens.secondary));
        // Under its 1.5px border
        expect.soft(contrast(channelsOf(tokens.secondary), await paintedFill(page, notes, 3)), `the chosen Notes chip's name on its fill as painted (${where})`).toBeGreaterThanOrEqual(4.5);
        // A Category chosen is a change: Cancel asks before discarding it
        await page.getByRole('button', { name: 'Cancel', exact: true }).click();
        await page.getByRole('button', { name: 'Discard', exact: true }).click();
        await library.expectPromptVisible('Meeting notes');

        // Categories: the row's swatch, then its sheet
        const categories = new CategoryManagerPage(page);
        await categories.openFromLibrary();
        await shoot(page, 'categories', surface.name, theme);
        await expect.soft(categories.getRowSwatch('Notes'), `the Notes row's swatch (${where})`).toHaveCSS('background-color', rgbOf(tokens.tertiary));
        await expect.soft(categories.getRowSwatch('Work'), `the Work row's swatch keeps its color (${where})`).toHaveCSS('background-color', rgbOf(TEAL));

        await categories.getEditButton('Notes').click();
        const sheet = categories.getEditSheet();
        await expect(sheet).toBeVisible();
        await shoot(page, 'sheet', surface.name, theme);
        await expect.soft(sheet.getByRole('button', { pressed: true }), `no preset chosen (${where})`).toHaveCount(0);
        await expect.soft(categories.getSheetPreview(), `the preview (${where})`).toHaveCSS('background-color', rgbOf(tokens.tertiary));
        await expect.soft(categories.getSheetPreview(), `the preview's initial (${where})`).toHaveCSS('color', rgbOf(tokens.card));

        // Saved with no swatch picked, renamed: it stays without a color
        await categories.getSheetNameInput().fill('Journal');
        await categories.getSubmitButton().click();
        await expect(sheet).toHaveCount(0);
        await expect.poll(async () => (await storage.getCategories()).find(category => category.id === 'notes')).toEqual({ id: 'notes', name: 'Journal' });
      });
    }

    for (const surface of SURFACES) {
      test(`in forced colors, the grey is forced as a token: an empty shape in a CanvasText edge, a Category's own color kept (${surface.name}, ${theme} palette)`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
        await open(page, extensionId, surface);
        const library = new LibraryPage(page);
        await library.expectPromptVisible('Meeting notes');
        await emulateForcedColors(page, theme);
        const palette = await systemColors(page);
        const where = `forced colors, ${surface.name}, ${theme} palette`;
        const canvasText = palette.canvasText;
        /** A shape of a Category with no color: its fill Canvas, the painted middle too, in a 1px CanvasText edge */
        const expectEmpty = async (shape: Locator, label: string): Promise<void> => {
          const style = await computedOf(shape);
          expect.soft(style.adjust, `${label}: forced (${where})`).toBe('auto');
          expect.soft(style.background, `${label}: its fill (${where})`).toBe(palette.canvas);
          expect.soft([style.edge, style.edgeWidth], `${label}: its edge (${where})`).toEqual([canvasText, '1px']);
          const box = await shape.boundingBox();
          if (!box) {
            throw new Error(`${label} is not drawn`);
          }
          const middle = await paintedFill(page, shape, box.height / 2);
          const canvas = channelsOf(palette.canvas);
          expect.soft(Math.max(...middle.map((channel, index) => Math.abs(channel - canvas[index]))), `${label}: its middle as painted ${JSON.stringify(middle)}, Canvas ${JSON.stringify(canvas)} (${where})`).toBeLessThanOrEqual(3);
        };
        /** A shape of a Category with a color: its fill kept, in a 1px CanvasText edge */
        const expectKept = async (shape: Locator, color: string, label: string): Promise<void> => {
          const style = await computedOf(shape);
          expect.soft([style.adjust, style.background], `${label}: its color kept (${where})`).toEqual(['none', rgbOf(color)]);
          expect.soft([style.edge, style.edgeWidth], `${label}: its edge (${where})`).toEqual([canvasText, '1px']);
        };

        // The Library: a chip draws in the system colors, as any chip; the Notes pill's dot is empty, Work's teal
        await shoot(page, 'library-forced-colors', surface.name, theme);
        await holdForcedColors(page);
        const [notesChip, workChip] = await Promise.all([computedOf(page.getByTitle('Category: Notes')), computedOf(page.getByTitle('Category: Work'))]);
        expect.soft(notesChip, `the Notes chip draws as Work's (${where})`).toEqual(workChip);
        expect.soft(notesChip.color, `the Notes chip's name (${where})`).toBe(canvasText);
        const filter = page.getByRole('radiogroup', { name: 'Library filter' });
        await expectEmpty(filter.getByRole('radio', { name: 'Notes', exact: true }).getByTestId('category-dot'), "The Notes pill's dot");
        await expectKept(filter.getByRole('radio', { name: 'Work', exact: true }).getByTestId('category-dot'), TEAL, "The Work pill's dot");

        // The editor, Work chosen: Uncategorized's and Notes' dots empty beside Ideas' Slate
        await library.clickAddNewPrompt();
        const chips = page.getByRole('radiogroup', { name: 'Category' });
        const work = chips.getByRole('radio', { name: 'Work', exact: true });
        await work.click();
        await expect(work).toHaveAttribute('aria-checked', 'true');
        await shoot(page, 'editor-forced-colors', surface.name, theme);
        await holdForcedColors(page);
        const dotOf = (name: string) => chips.getByRole('radio', { name, exact: true }).locator('[style*="background-color"]');
        await expectEmpty(dotOf('Uncategorized'), "The Uncategorized chip's dot");
        await expectEmpty(dotOf('Notes'), "The Notes chip's dot");
        await expectKept(dotOf('Ideas'), SLATE, "The Ideas chip's dot");
        await page.getByRole('button', { name: 'Cancel', exact: true }).click();
        await page.getByRole('button', { name: 'Discard', exact: true }).click();
        await library.expectPromptVisible('Meeting notes');

        // Your Categories: Uncategorized's and Notes' swatches empty beside Work's and Ideas'
        const categories = new CategoryManagerPage(page);
        await categories.openFromLibrary();
        await shoot(page, 'categories-forced-colors', surface.name, theme);
        await holdForcedColors(page);
        await expectEmpty(categories.getRowSwatch('Uncategorized'), "The Uncategorized row's swatch");
        await expectEmpty(categories.getRowSwatch('Notes'), "The Notes row's swatch");
        await expectKept(categories.getRowSwatch('Work'), TEAL, "The Work row's swatch");
        await expectKept(categories.getRowSwatch('Ideas'), SLATE, "The Ideas row's swatch");

        // The Category sheet of Notes: its preview empty, its initial in CanvasText
        await categories.getEditButton('Notes').click();
        const sheet = categories.getEditSheet();
        await expect(sheet).toBeVisible();
        await shoot(page, 'sheet-forced-colors', surface.name, theme);
        await holdForcedColors(page);
        const preview = await computedOf(categories.getSheetPreview());
        expect.soft([preview.adjust, preview.background, preview.color], `the preview, its initial in CanvasText (${where})`).toEqual(['auto', palette.canvas, canvasText]);
        expect.soft([preview.edge, preview.edgeWidth], `the preview's edge (${where})`).toEqual([canvasText, '1px']);
      });
    }

    test(`in Analytics' Categories, and in forced colors there (${theme})`, async ({ page, storage, extensionId }) => {
      await seedLibrary(storage, { prompts: PROMPTS, categories: CATEGORIES, settings: { theme } });
      await seedUsageHistory(storage, usageHistory());
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.goto(`chrome-extension://${extensionId}/src/analytics.html`);
      await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
      const card = page.getByRole('region', { name: 'Categories' });
      await expect(card.getByTestId('ranked-row')).toHaveCount(3);
      const tokens = await tokensOf(page);

      await shoot(page, 'analytics', 'page', theme);
      await card.screenshot({ path: path.join(SCREENSHOTS_DIR, `analytics-categories-${theme}.png`) });
      const dots = await card.locator('li span[style*="background-color"]').evaluateAll(spans => spans.map(span => getComputedStyle(span).backgroundColor));
      expect(dots, `Notes, Work then Ideas (${theme})`).toEqual([rgbOf(tokens.tertiary), rgbOf(TEAL), rgbOf(SLATE)]);

      // In forced colors: Notes' dot empty, Canvas in a CanvasText edge; Work's and Ideas' colors kept
      await emulateForcedColors(page, theme);
      const palette = await systemColors(page);
      await page.mouse.move(1, 1);
      await animationsDone(page);
      await card.screenshot({ path: path.join(SCREENSHOTS_DIR, `analytics-categories-forced-colors-${theme}.png`) });
      await holdForcedColors(page);
      const forced = await Promise.all((await card.locator('li span[style*="background-color"]').all()).map(computedOf));
      expect(forced.map(({ adjust, background, edge, edgeWidth }) => [adjust, background, edge, edgeWidth]), `Notes, Work then Ideas in forced colors (${theme} palette)`).toEqual([
        ['auto', palette.canvas, palette.canvasText, '1px'],
        ['none', rgbOf(TEAL), palette.canvasText, '1px'],
        ['none', rgbOf(SLATE), palette.canvasText, '1px']
      ]);
    });
  }
});
