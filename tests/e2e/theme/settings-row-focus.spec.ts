/**
 * E2E: the focus ring of a Settings row that is itself the control (My-Prompt-Manager-y2ml), on the
 * built extension: Help's three links and "Add a custom site", the last row of AI sites.
 *
 * A Settings group's card clips its rows (`overflow-hidden`, for its rounded corners), so a ring drawn
 * outside such a row is cut on its left and right, where the row meets the card's edges, and on the
 * side that meets the card's border. One drawn on the row's own edges is cut by the card's rounded
 * corners on the first and last rows, and lies against the dividers and the card's border, under 3:1
 * against it in dark (DESIGN_GUIDELINES, Settings Group).
 *
 * Each row, reached with the keyboard (Tab from the control before it, `:focus-visible`), is read with
 * `focusedAsDrawn` of tests/e2e/utils/focusRing.ts: its ring solid and 2px wide, every side whole
 * (`ringSides`), and 3:1 or more against the surface beside it (`ringContrast`). The rows are measured
 * before anything is asserted, and each measurement is noted in the test's `focus ring` annotations.
 *
 * Light and dark, in the popup (400 x 500) and a side panel 320 x 600. Screenshots of each row with its
 * ring, and a row above or under it, in SETTINGS_ROW_FOCUS_SCREENSHOTS (test-results/settings-row-focus
 * when unset): <row>-<surface>-<theme>.png.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { expect, test } from '../fixtures/extension';
import { type DrawnFocus, focusedAsDrawn, RING_TOLERANCE } from '../utils/focusRing';
import { seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.SETTINGS_ROW_FOCUS_SCREENSHOTS ?? 'test-results/settings-row-focus';

/** What a focus ring needs against the surface beside it (WCAG 1.4.11, the project's rule for every ring) */
const FOCUS_CONTRAST = 3;

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

interface Row {
  /** Its name in the screenshot's file */
  file: string;
  label: string;
  /** The row */
  target: (page: Page) => Locator;
  /** The control a Tab from which reaches the row */
  before: (page: Page) => Locator;
}

const helpLink = (page: Page, name: string): Locator => page.getByRole('region', { name: 'Help' }).getByRole('link', { name });

const ROWS: Row[] = [
  {
    file: 'help-github',
    label: 'GitHub Repository',
    target: (page) => helpLink(page, 'GitHub Repository'),
    // Notifications, the group above Help, holds one switch
    before: (page) => page.getByRole('region', { name: 'Notifications' }).getByRole('switch', { name: 'Show notifications' })
  },
  {
    file: 'help-report-issue',
    label: 'Report an Issue',
    target: (page) => helpLink(page, 'Report an Issue'),
    before: (page) => helpLink(page, 'GitHub Repository')
  },
  {
    file: 'help-documentation',
    label: 'Documentation',
    target: (page) => helpLink(page, 'Documentation'),
    before: (page) => helpLink(page, 'Report an Issue')
  },
  {
    file: 'add-custom-site',
    label: 'Add a custom site',
    target: (page) => page.getByRole('region', { name: 'AI sites' }).getByRole('button', { name: /Add a custom site/ }),
    // With no custom site, the last Platform's switch
    before: (page) => page.getByRole('region', { name: 'AI sites' }).getByRole('switch').last()
  }
];

/**
 * Reaches `row` as a keyboard user does, a Tab from the control before it, with the row in the middle
 * of the scroll box, away from its edges and the lines along them; then measures it and shoots it with
 * a row's worth of its card around it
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

test.describe('A Settings row that is itself the control draws its focus ring inside its card', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`Help's links and Add a custom site, reached with the keyboard, draw their ring whole and 3:1 or more (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { settings: { theme } });
        await storage.seed({ promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [] } });
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
        await page.getByTestId('tab-settings').click();
        await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();

        // Each row measured first, then asserted: a ring cut on one row still reports the others
        const readings: Array<{ row: Row; label: string; drawn: DrawnFocus }> = [];
        for (const row of ROWS) {
          const label = `${row.label} (${surface.name}, ${theme})`;
          const drawn = await reachAndMeasure(page, row, path.join(SCREENSHOTS_DIR, `${row.file}-${surface.name}-${theme}.png`));
          test.info().annotations.push({ type: 'focus ring', description: JSON.stringify({ label, ring: drawn.ring, sides: drawn.sides, contrast: drawn.contrast }) });
          readings.push({ row, label, drawn });
        }

        for (const { label, drawn: { ring, sides, contrast } } of readings) {
          expect.soft({ style: ring.style, width: ring.width }, `${label}: its ring`).toEqual({ style: 'solid', width: 2 });
          for (const side of sides) {
            expect.soft(side.worst, `${label}: its ring's ${side.side} side, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
          }
          expect.soft(contrast.lowest, `${label}: its ring ${contrast.ring} against ${contrast.surface}, at its lowest of ${String(contrast.samples)} points`).toBeGreaterThanOrEqual(FOCUS_CONTRAST);
        }
      });
    }
  }
});
