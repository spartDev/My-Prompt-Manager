/**
 * E2E: the focus ring of a Category row (My-Prompt-Manager-znxp), on the built extension: each row of
 * Your Categories that opens the Category sheet, the last one at the card's rounded bottom.
 *
 * The list of Categories is a card that clips its rows (`overflow-hidden`, for its rounded corners).
 * A ring drawn on the row's own edges is cut by the card's rounded corners on the last row, and lies
 * against the divider above the row and the card's border, under 3:1 against it in dark
 * (DESIGN_GUIDELINES, Settings Group: the rule of `ROW_CONTROL_FOCUS_CLASSES`).
 *
 * Each row, reached with the keyboard (Tab from the control before it, `:focus-visible`), is read with
 * `focusedAsDrawn` of tests/e2e/utils/focusRing.ts: its ring solid and 2px wide, every side whole
 * (`ringSides`), and 3:1 or more against the surface beside it (`ringContrast`). The rows are measured
 * before anything is asserted, and each measurement is noted in the test's `focus ring` annotations.
 * The last row's bottom corners are the card's inside ones, its radius less its border, so the row's
 * hover fill meets the card's edge: rounded as a Settings row is (`rounded-group`), they left a hairline
 * of the card inside the corners of this `rounded-2xl` card.
 *
 * Light and dark, in the popup (400 x 500) and a side panel 320 x 600. Screenshots of each row with its
 * ring, and the card around it, in CATEGORY_ROW_FOCUS_SCREENSHOTS (test-results/category-row-focus
 * when unset): <row>-<surface>-<theme>.png.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import type { Category } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { type DrawnFocus, focusedAsDrawn, RING_TOLERANCE } from '../utils/focusRing';
import { seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.CATEGORY_ROW_FOCUS_SCREENSHOTS ?? 'test-results/category-row-focus';

/** What a focus ring needs against the surface beside it (WCAG 1.4.11, the project's rule for every ring) */
const FOCUS_CONTRAST = 3;

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

/** Under the Default Category, which takes no keyboard: Recherche is the card's last row */
const CATEGORIES: Category[] = [
  { id: 'writing', name: 'Rédaction', color: '#2563EB' },
  { id: 'code', name: 'Code', color: '#0F766E' },
  { id: 'research', name: 'Recherche', color: '#D97706' }
];

const rowOf = (page: Page, name: string): Locator => page.getByRole('button', { name: `Edit category ${name}` });

interface Row {
  /** Its name in the screenshot's file */
  file: string;
  label: string;
  target: (page: Page) => Locator;
  /** What a Tab from reaches the row: the row above it, or, for the first, the list (`tabIndex={-1}`) */
  before: (page: Page) => Locator;
}

const ROWS: Row[] = CATEGORIES.map((category, index) => ({
  file: index === CATEGORIES.length - 1 ? `last-${category.id}` : category.id,
  label: category.name,
  target: (page) => rowOf(page, category.name),
  before: (page) => (index === 0 ? page.getByRole('region', { name: 'Your Categories' }) : rowOf(page, CATEGORIES[index - 1].name))
}));

/**
 * Reaches `row` as a keyboard user does, a Tab from the control before it, with the row in the middle
 * of the scroll box, away from its edges; then measures it and shoots it with the card around it
 */
const reachAndMeasure = async (page: Page, row: Row, shot: string): Promise<DrawnFocus> => {
  const target = row.target(page);
  await target.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
  await row.before(page).evaluate((element: HTMLElement) => { element.focus({ preventScroll: true }); });
  await page.keyboard.press('Tab');
  await expect(target, `${row.label} has the keyboard`).toBeFocused();
  expect(await target.evaluate((element) => element.matches(':focus-visible')), `${row.label}: focused by the keyboard`).toBe(true);

  const measured = await focusedAsDrawn(page);
  const box = await target.boundingBox();
  if (box) {
    await page.screenshot({ path: shot, clip: { x: 0, y: Math.max(0, box.y - 40), width: page.viewportSize()?.width ?? box.width, height: box.height + 80 } });
  }
  return measured;
};

test.describe('A Category row draws its focus ring inside the list card', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`each Category row, reached with the keyboard, draws its ring whole and 3:1 or more, and the last rounds its bottom to the card's inner radius (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { categories: CATEGORIES, settings: { theme } });
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
        await page.getByTestId('tab-categories').click();
        await expect(page.getByTestId('category-row')).toHaveCount(CATEGORIES.length + 1);
        // The last Category is the card's last row, at its rounded bottom
        await expect(page.getByTestId('category-row').last()).toHaveAttribute('data-category-name', CATEGORIES[CATEGORIES.length - 1].name);

        // Each row measured first, then asserted: a ring cut on one row still reports the others
        const readings: Array<{ label: string; drawn: DrawnFocus }> = [];
        for (const row of ROWS) {
          const label = `${row.label} (${surface.name}, ${theme})`;
          const drawn = await reachAndMeasure(page, row, path.join(SCREENSHOTS_DIR, `${row.file}-${surface.name}-${theme}.png`));
          test.info().annotations.push({ type: 'focus ring', description: JSON.stringify({ label, ring: drawn.ring, sides: drawn.sides, contrast: drawn.contrast }) });
          readings.push({ label, drawn });
        }

        for (const { label, drawn: { ring, sides, contrast } } of readings) {
          expect.soft({ style: ring.style, width: ring.width }, `${label}: its ring`).toEqual({ style: 'solid', width: 2 });
          for (const side of sides) {
            expect.soft(side.worst, `${label}: its ring's ${side.side} side, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
          }
          expect.soft(contrast.lowest, `${label}: its ring ${contrast.ring} against ${contrast.surface}, at its lowest of ${String(contrast.samples)} points`).toBeGreaterThanOrEqual(FOCUS_CONTRAST);
        }

        // The last row rounds its bottom as the inside of the card does, so the row's hover fill meets the
        // card's edge, with no hairline of the card between them
        const corners = await rowOf(page, CATEGORIES[CATEGORIES.length - 1].name).evaluate((row) => {
          const card = row.parentElement ?? row;
          const { borderBottomLeftRadius, borderBottomRightRadius, borderBottomWidth } = getComputedStyle(card);
          const inside = (radius: string): string => `${String(parseFloat(radius) - parseFloat(borderBottomWidth))}px`;
          const own = getComputedStyle(row);
          return {
            row: [own.borderBottomLeftRadius, own.borderBottomRightRadius],
            cardInside: [inside(borderBottomLeftRadius), inside(borderBottomRightRadius)]
          };
        });
        expect.soft(corners.row, `the last row's bottom corners (${surface.name}, ${theme}), against the card's inside ${corners.cardInside.join(' ')}`).toEqual(corners.cardInside);
      });
    }
  }
});
