/**
 * E2E: an unavailable button that keeps the keyboard (My-Prompt-Manager-bbit), on the built extension:
 * Create in the Category sheet while the name is blank.
 *
 * It follows the Unavailable State of docs/DESIGN_GUIDELINES.md: aria-disabled and never disabled, the
 * keyboard on it, unavailable by its colors (bg-accent-unavailable, text-on-accent-unavailable, no
 * shadow, the default cursor) and never by an opacity (its opacity times every ancestor's is 1), its
 * focus ring whole and at least 3:1 against the surface beside it, both read back from the pixels; no
 * hover change, and a press does nothing. With a name typed, Create takes the accent and creates the
 * Category. The button is measured as the page's focused element before its state is asserted, so a
 * build that dims it reports its ratio in the `unavailable` annotation.
 *
 * In forced colors (My-Prompt-Manager-sm68), where Chrome draws every color of an HTML element from
 * the user's palette, the unavailable Create draws its label in GrayText, as Chrome draws a disabled
 * button, and the available one does not: its computed color, and its label as drawn, read back from
 * the pixels.
 *
 * Light and dark, in the popup (400 x 500) and a side panel 320 x 600; in forced colors, Chrome's
 * light and dark palettes, with the app's theme of the same name. Screenshots in
 * UNAVAILABLE_BUTTONS_SCREENSHOTS (test-results/unavailable-buttons when unset):
 * create-unavailable-<surface>-<theme>.png, and in forced colors
 * create-forced-colors-{unavailable,available}-<surface>-<theme>.png.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import type { Category } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { CategoryManagerPage } from '../pages/CategoryManagerPage';
import { animationsDone, focusedAsDrawn, pixelsOf, RING_TOLERANCE } from '../utils/focusRing';
import { readWhileHovering } from '../utils/hover';
import { seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.UNAVAILABLE_BUTTONS_SCREENSHOTS ?? 'test-results/unavailable-buttons';

/**
 * What a focus ring needs against the surface beside it, on every control that draws one (DESIGN_GUIDELINES,
 * Color Contrast): WCAG 1.4.11's rule on an active control, the project's own on an unavailable one, which
 * 1.4.11 exempts as inactive
 */
const FOCUS_CONTRAST = 3;

/** focus-primary: a 2px outline, 2px off the button */
const RING = { width: 2, offset: 2 };

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

/** Create unavailable (bg-accent-unavailable, text-on-accent-unavailable), then available (bg-accent, text-on-accent) */
const COLORS = {
  light: { fill: 'rgb(189, 158, 238)', label: 'rgb(255, 255, 255)', accent: 'rgb(109, 40, 217)' },
  dark: { fill: 'rgb(79, 49, 138)', label: 'rgb(134, 130, 143)', accent: 'rgb(132, 75, 242)' }
} as const;

const CATEGORIES: Category[] = [{ id: 'writing', name: 'Writing', color: '#2563EB' }];

/** The palette's colors that a button's label takes, as Chrome computes them ("rgb(r, g, b)") */
interface Palette {
  grayText: string;
  buttonText: string;
}

/** The palette in force, read from a probe that sets each system color: forced colors keep a system color */
const systemColors = (page: Page): Promise<Palette> =>
  page.evaluate(() => {
    const computed = (name: string): string => {
      const probe = document.createElement('span');
      probe.style.color = name;
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    };
    return { grayText: computed('GrayText'), buttonText: computed('ButtonText') };
  });

/**
 * The label of a pill-shaped `button` as drawn: of the pixels of its straight part, between its rounded
 * ends, the one farthest from its fill (read just under its top edge), and how far, in RGB, that pixel
 * is from each color of `palette`. An anti-aliased edge of a letter mixes the fill and the label's color,
 * so the pixel farthest from the fill is the label's own color; with no label drawn, it is the fill
 */
const labelAsDrawn = async (page: Page, button: Locator, palette: Palette): Promise<{ label: string; fill: string; from: Record<keyof Palette, number> }> => {
  const box = await button.boundingBox();
  if (!box) {
    throw new Error('The button has no box');
  }
  const pixels = await pixelsOf(page, box);
  const end = box.height / 2;
  const fill = pixels.colorAt(box.x + end, box.y + 3);
  if (fill === null) {
    throw new Error('The fill could not be read');
  }
  const fillRgb = `rgb(${[1, 3, 5].map((start) => String(parseInt(fill.slice(start, start + 2), 16))).join(', ')})`;
  let farthest = { x: box.x + end, y: box.y + 3, from: 0 };
  for (let x = Math.ceil(box.x + end) + 0.5; x < box.x + box.width - end; x += 1) {
    for (let y = Math.ceil(box.y) + 1.5; y < box.y + box.height - 1; y += 1) {
      const from = pixels.distance(x, y, fillRgb);
      if (Number.isFinite(from) && from > farthest.from) {
        farthest = { x, y, from };
      }
    }
  }
  return {
    label: pixels.colorAt(farthest.x, farthest.y) ?? fill,
    fill,
    from: { grayText: pixels.distance(farthest.x, farthest.y, palette.grayText), buttonText: pixels.distance(farthest.x, farthest.y, palette.buttonText) }
  };
};

test.describe('Unavailable buttons that keep the keyboard', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`Create while the name is blank (${surface.name}, ${theme}): aria-disabled, the keyboard on it, unavailable by its colors, its ring whole and 3:1 or more; a press does nothing; then a name makes it create`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, settings: { theme } });
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
        const view = new CategoryManagerPage(page);
        await view.openFromLibrary();
        const before = (await storage.getCategories()).map((category) => category.name);
        await view.openCreateSheet();

        // A keyboard user, from the blank name: Shift+Tab to Close, then again, which wraps to Create
        await page.keyboard.press('Shift+Tab');
        await expect(view.getSheetCloseButton()).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        const create = view.getSubmitButton();
        await expect(create).toBeFocused();

        // Measured first, as the focused element: a dimmed build reports its ratio here
        const label = `Create unavailable (${surface.name}, ${theme})`;
        const { opacity, cursor, ring, sides, contrast } = await focusedAsDrawn(page);
        test.info().annotations.push({ type: 'unavailable', description: JSON.stringify({ label, opacity, cursor, ring, sides, contrast }) });

        await expect(create).toHaveAccessibleName('Create');
        await expect(create).toHaveAttribute('aria-disabled', 'true');
        expect(await create.evaluate((element) => (element as HTMLButtonElement).disabled)).toBe(false);
        expect.soft(opacity, `${label}: its opacity times its ancestors'`).toBe(1);
        expect.soft(contrast.lowest, `${label}: its ring ${contrast.ring} against ${contrast.surface}, at its lowest of ${String(contrast.samples)} points`).toBeGreaterThanOrEqual(FOCUS_CONTRAST);
        expect.soft({ style: ring.style, width: ring.width, reach: ring.reach }, `${label}: its ring`).toEqual({ style: 'solid', width: RING.width, reach: RING.width + RING.offset });
        for (const side of sides) {
          expect.soft(side.worst, `${label}: its ring's ${side.side} side, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
        }
        expect.soft(cursor, `${label}: its cursor`).toBe('default');
        // Unavailable by its colors, flat
        await expect.soft(create).toHaveCSS('background-color', COLORS[theme].fill);
        await expect.soft(create).toHaveCSS('color', COLORS[theme].label);
        await expect.soft(create).toHaveCSS('box-shadow', 'none');
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `create-unavailable-${surface.name}-${theme}.png`) });

        // No hover change, and a press does nothing: the sheet stays, no refusal, the keyboard kept
        await readWhileHovering(create, () => create.evaluate((element) => ({ hovered: element.matches(':hover'), fill: getComputedStyle(element).backgroundColor })))
          .toEqual({ hovered: true, fill: COLORS[theme].fill });
        // Playwright's click() takes an aria-disabled button for disabled and waits: force presses it as a person would
        await create.click({ force: true });
        await page.keyboard.press('Enter');
        await page.keyboard.press('Space');
        await expect(create).toBeFocused();
        await expect(view.getCreateSheet()).toBeVisible();
        await expect(view.getSheetRefusal()).toHaveCount(0);

        // A name typed: Create is available, at full strength (read with the pointer away, off its hover), and creates the one Category
        await view.fillSheetName('Research');
        await page.mouse.move(1, 1);
        await expect(create).not.toHaveAttribute('aria-disabled');
        await expect(create).toHaveCSS('background-color', COLORS[theme].accent);
        await expect(create).toHaveCSS('color', 'rgb(255, 255, 255)');
        await create.focus();
        await page.keyboard.press('Enter');
        await view.expectSheetClosed();
        await expect.poll(async () => (await storage.getCategories()).map((category) => category.name).sort()).toEqual([...before, 'Research'].sort());
      });
    }
  }
});

test.describe('Unavailable buttons in forced colors (My-Prompt-Manager-sm68)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`Create while the name is blank (${surface.name}, ${theme} palette): its label in GrayText, as Chrome draws a disabled button; with a name typed, in ButtonText`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, settings: { theme } });
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
        // Once the extension's page is open: emulated before the navigation, the media query matches there
        // but Chrome does not force its colors
        await page.emulateMedia({ forcedColors: 'active', colorScheme: theme });
        const palette = await systemColors(page);
        const view = new CategoryManagerPage(page);
        await view.openFromLibrary();
        await view.openCreateSheet();
        // The colors are forced: Cancel's label is the palette's, not text-secondary
        await expect(view.getSheetCancelButton()).toHaveCSS('color', palette.buttonText);

        // A keyboard user, from the blank name: Shift+Tab to Close, then again, which wraps to Create
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Shift+Tab');
        const create = view.getSubmitButton();
        await expect(create).toBeFocused();
        await expect(create).toHaveAttribute('aria-disabled', 'true');
        await page.mouse.move(1, 1);
        await animationsDone(page);

        const label = `Create unavailable (${surface.name}, ${theme} palette)`;
        const unavailable = {
          ...(await create.evaluate((element) => ({ color: getComputedStyle(element).color, border: getComputedStyle(element).borderTopColor, ring: getComputedStyle(element).outlineStyle }))),
          drawn: await labelAsDrawn(page, create, palette)
        };
        test.info().annotations.push({ type: 'forced-colors', description: JSON.stringify({ label, palette, unavailable }) });
        expect.soft(unavailable.color, `${label}: its label`).toBe(palette.grayText);
        expect.soft(unavailable.border, `${label}: its border`).toBe(palette.grayText);
        expect.soft(unavailable.drawn.from.grayText, `${label}: its label drawn in ${unavailable.drawn.label} on ${unavailable.drawn.fill}, GrayText ${palette.grayText}`).toBeLessThanOrEqual(RING_TOLERANCE);
        expect.soft(unavailable.ring, `${label}: its focus ring`).toBe('solid');
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `create-forced-colors-unavailable-${surface.name}-${theme}.png`) });

        // A name typed: Create is available, its label in ButtonText, not GrayText (read with the pointer away, its transition done)
        await view.fillSheetName('Research');
        await expect(create).not.toHaveAttribute('aria-disabled');
        await create.focus();
        await page.mouse.move(1, 1);
        await animationsDone(page);
        const availableLabel = `Create available (${surface.name}, ${theme} palette)`;
        const available = {
          color: await create.evaluate((element) => getComputedStyle(element).color),
          drawn: await labelAsDrawn(page, create, palette)
        };
        test.info().annotations.push({ type: 'forced-colors', description: JSON.stringify({ label: availableLabel, available }) });
        expect.soft(available.color, `${availableLabel}: its label`).toBe(palette.buttonText);
        // Drawn in ButtonText, which a button with no label drawn, only its fill, would not pass
        expect.soft(available.drawn.from.buttonText, `${availableLabel}: its label drawn in ${available.drawn.label} on ${available.drawn.fill}, ButtonText ${palette.buttonText}`).toBeLessThanOrEqual(RING_TOLERANCE);
        expect.soft(available.drawn.from.grayText, `${availableLabel}: its label drawn in ${available.drawn.label}, away from GrayText ${palette.grayText}`).toBeGreaterThan(RING_TOLERANCE);
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `create-forced-colors-available-${surface.name}-${theme}.png`) });
      });
    }
  }
});
