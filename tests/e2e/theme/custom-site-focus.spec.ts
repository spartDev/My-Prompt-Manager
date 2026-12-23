/**
 * E2E: the focus rings of Add a custom site (My-Prompt-Manager-4i65), on the built extension.
 *
 * Eight of its controls had no focus class and drew Chrome's default ring, not a ring of the project:
 * the method chooser's two tiles and Cancel, the import drawer's Clear, Preview Configuration and
 * Cancel, and the form's Add Site and Cancel. Each takes a focus class of DESIGN_GUIDELINES: the tiles,
 * which open a flow as a What's new Feature tile does, and the two primary buttons `focus-primary`;
 * Clear and the three text Cancels `focus-interactive`. Their ring, a 2px `outline-accent`, lies on the
 * dashed panel's `bg-raised`, but for Clear, on the code's `bg-card`.
 *
 * Each control, reached with the keyboard (a Tab from the control before it, `:focus-visible`), is read
 * with `focusedAsDrawn` of tests/e2e/utils/focusRing.ts: its ring solid, 2px wide, in the accent and as
 * far off as its class sets it; every side whole (`ringSides`); and 3:1 or more against the surface just
 * outside it (`ringContrast`), which is the surface named: the fill of its nearest painted ancestor, and
 * the pixels read beside the ring. The controls are measured before anything is asserted, and each
 * measurement is noted in the test's `focus ring` annotations.
 *
 * Light and dark, in the popup (400 x 500) and a side panel 320 x 600. Screenshots of each control with
 * its ring in CUSTOM_SITE_FOCUS_SCREENSHOTS (test-results/custom-site-focus when unset):
 * <control>-<surface>-<theme>.png.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { expect, test } from '../fixtures/extension';
import { type DrawnFocus, focusedAsDrawn, RING_TOLERANCE } from '../utils/focusRing';
import { seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.CUSTOM_SITE_FOCUS_SCREENSHOTS ?? 'test-results/custom-site-focus';

/** What a focus ring needs against the surface beside it (WCAG 1.4.11, the project's rule for every ring) */
const FOCUS_CONTRAST = 3;

/** How far, per channel, a pixel beside the ring may be from the surface's token and still be that surface */
const SURFACE_TOLERANCE = 2;

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

type Theme = 'light' | 'dark';

/** The tokens the rings are drawn in and on (src/theme/tokens.css) */
const TOKENS: Record<Theme, { accent: string; raised: string; card: string }> = {
  light: { accent: 'rgb(109, 40, 217)', raised: 'rgb(248, 246, 252)', card: 'rgb(255, 255, 255)' },
  dark: { accent: 'rgb(132, 75, 242)', raised: 'rgb(27, 21, 40)', card: 'rgb(35, 28, 52)' }
};

/** The reach of each class's ring past its control: its offset plus its 2px width (tailwind.config.js) */
const REACH = { 'focus-primary': 4, 'focus-interactive': 3 } as const;

interface Control {
  /** Its name in the screenshot's file */
  file: string;
  label: string;
  focusClass: keyof typeof REACH;
  /** The surface its ring lies on */
  surface: 'raised' | 'card';
  target: (page: Page) => Locator;
  /** The control a key press from which (Tab, or Shift+Tab) reaches it */
  from: (page: Page) => Locator;
  key?: 'Tab' | 'Shift+Tab';
}

const sites = (page: Page): Locator => page.getByRole('region', { name: 'AI sites' });
const addACustomSite = (page: Page): Locator => sites(page).getByRole('button', { name: /Add a custom site/ });
const drawer = (page: Page): Locator => page.locator('#custom-site-import-drawer');
const tile = (page: Page, name: 'Manual Configuration' | 'Import Configuration'): Locator => sites(page).getByRole('button', { name: new RegExp(name) });

const CHOOSER: Control[] = [
  {
    file: 'chooser-manual',
    label: 'Manual Configuration',
    focusClass: 'focus-primary',
    surface: 'raised',
    target: (page) => tile(page, 'Manual Configuration'),
    // The chooser follows the AI sites card, whose last row opened it
    from: addACustomSite
  },
  {
    file: 'chooser-import',
    label: 'Import Configuration',
    focusClass: 'focus-primary',
    surface: 'raised',
    target: (page) => tile(page, 'Import Configuration'),
    from: (page) => tile(page, 'Manual Configuration')
  },
  {
    file: 'chooser-cancel',
    label: "The chooser's Cancel",
    focusClass: 'focus-interactive',
    surface: 'raised',
    target: (page) => sites(page).getByRole('button', { name: 'Cancel' }),
    from: (page) => tile(page, 'Import Configuration')
  }
];

const code = (page: Page): Locator => drawer(page).getByLabel('Encoded configuration string');
const preview = (page: Page): Locator => drawer(page).getByRole('button', { name: 'Preview Configuration' });

const IMPORT_DRAWER: Control[] = [
  {
    file: 'import-clear',
    label: 'Clear',
    focusClass: 'focus-interactive',
    surface: 'card',
    target: (page) => drawer(page).getByRole('button', { name: 'Clear' }),
    // Clear heads the code's card, before its field
    from: code,
    key: 'Shift+Tab'
  },
  {
    file: 'import-preview',
    label: 'Preview Configuration',
    focusClass: 'focus-primary',
    surface: 'raised',
    target: preview,
    from: code
  },
  {
    file: 'import-cancel',
    label: "The import drawer's Cancel",
    focusClass: 'focus-interactive',
    surface: 'raised',
    target: (page) => drawer(page).getByRole('button', { name: 'Cancel' }),
    from: preview
  }
];

const addSite = (page: Page): Locator => sites(page).getByRole('button', { name: 'Add Site' });

const FORM: Control[] = [
  {
    file: 'form-add-site',
    label: 'Add Site',
    focusClass: 'focus-primary',
    surface: 'raised',
    target: addSite,
    // With no element picked, Pick Element is the form's last control before its buttons
    from: (page) => sites(page).getByRole('button', { name: 'Pick Element' })
  },
  {
    file: 'form-cancel',
    label: "The form's Cancel",
    focusClass: 'focus-interactive',
    surface: 'raised',
    target: (page) => sites(page).getByRole('button', { name: 'Cancel' }),
    from: addSite
  }
];

interface Reading {
  control: Control;
  label: string;
  drawn: DrawnFocus;
  classes: string;
  /** The fill of the nearest ancestor that paints one: the surface around the control */
  surface: string;
}

const channels = (color: string): number[] => {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (hex) {
    return [0, 2, 4].map((start) => parseInt(hex.slice(start, start + 2), 16));
  }
  return (color.match(/\d+/g) ?? []).slice(0, 3).map(Number);
};

/** The largest difference, per channel, between two colors written as "#rrggbb" or "rgb(r, g, b)" */
const channelDistance = (one: string, other: string): number => {
  const [a, b] = [channels(one), channels(other)];
  return Math.max(...a.map((channel, index) => Math.abs(channel - b[index])));
};

/**
 * Reaches `control` as a keyboard user does, a key press from the control before it, with the control in
 * the middle of the scroll box, away from its edges; then measures it and shoots it with its ring and
 * some of the panel around it
 */
const reachAndMeasure = async (page: Page, control: Control, label: string, shot: string): Promise<Reading> => {
  const target = control.target(page);
  await target.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
  await control.from(page).evaluate((element: HTMLElement) => { element.focus({ preventScroll: true }); });
  await page.keyboard.press(control.key ?? 'Tab');
  await expect(target, `${label} has the keyboard`).toBeFocused();
  expect(await target.evaluate((element) => element.matches(':focus-visible')), `${label}: focused by the keyboard`).toBe(true);

  const drawn = await focusedAsDrawn(page);
  const { classes, surface } = await target.evaluate((element) => {
    let node = element.parentElement;
    while (node !== null && getComputedStyle(node).backgroundColor === 'rgba(0, 0, 0, 0)') {
      node = node.parentElement;
    }
    return { classes: element.className, surface: node === null ? 'none' : getComputedStyle(node).backgroundColor };
  });
  const viewport = page.viewportSize();
  if (viewport) {
    const top = Math.max(0, Math.floor(drawn.ring.top) - 48);
    const bottom = Math.min(viewport.height, Math.ceil(drawn.ring.bottom) + 48);
    await page.screenshot({ path: shot, clip: { x: 0, y: top, width: viewport.width, height: bottom - top } });
  }
  return { control, label, drawn, classes, surface };
};

test.describe("Add a custom site's controls draw a ring of the project, whole and 3:1 or more on bg-raised or bg-card", () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`the method chooser, the import drawer and the form, each control reached with the keyboard (${surface.name}, ${theme})`, async ({ page, storage, extensionId }) => {
        await seedLibrary(storage, { settings: { theme } });
        await storage.seed({ promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [] } });
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
        await page.getByTestId('tab-settings').click();
        await expect(sites(page)).toBeVisible();

        const readings: Reading[] = [];
        const measureAll = async (controls: Control[]): Promise<void> => {
          for (const control of controls) {
            const label = `${control.label} (${surface.name}, ${theme})`;
            const reading = await reachAndMeasure(page, control, label, path.join(SCREENSHOTS_DIR, `${control.file}-${surface.name}-${theme}.png`));
            test.info().annotations.push({ type: 'focus ring', description: JSON.stringify({ label, surface: reading.surface, ring: reading.drawn.ring, sides: reading.drawn.sides, contrast: reading.drawn.contrast }) });
            readings.push(reading);
          }
        };

        // The method chooser
        await addACustomSite(page).click();
        await expect(tile(page, 'Manual Configuration')).toBeVisible();
        await measureAll(CHOOSER);

        // The import drawer, a code typed so that Clear shows and Preview Configuration can act
        await tile(page, 'Import Configuration').click();
        await code(page).fill('not-a-configuration-code');
        await expect(preview(page)).toBeEnabled();
        await measureAll(IMPORT_DRAWER);

        // The form: the drawer closed by its Cancel, then the chooser's Manual Configuration
        await drawer(page).getByRole('button', { name: 'Cancel' }).click();
        await expect(drawer(page)).toBeHidden();
        await addACustomSite(page).click();
        await tile(page, 'Manual Configuration').click();
        await expect(addSite(page)).toBeVisible();
        await measureAll(FORM);

        // Each control measured first, then asserted: a ring wrong on one still reports the others
        for (const { control, label, drawn: { ring, sides, contrast }, classes, surface: around } of readings) {
          expect.soft(classes.split(/\s+/), `${label}: its focus class`).toContain(control.focusClass);
          expect.soft(
            { style: ring.style, width: ring.width, color: ring.color, reach: ring.reach },
            `${label}: its ring, ${control.focusClass}'s`
          ).toEqual({ style: 'solid', width: 2, color: TOKENS[theme].accent, reach: REACH[control.focusClass] });
          for (const side of sides) {
            expect.soft(side.worst, `${label}: its ring's ${side.side} side, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
          }
          const expected = TOKENS[theme][control.surface];
          expect.soft(around, `${label}: the surface around it, bg-${control.surface}`).toBe(expected);
          expect.soft(channelDistance(contrast.surface, expected), `${label}: the pixels beside its ring, ${contrast.surface}, are bg-${control.surface} ${expected}`).toBeLessThanOrEqual(SURFACE_TOLERANCE);
          expect.soft(contrast.lowest, `${label}: its ring ${contrast.ring} against ${contrast.surface}, at its lowest of ${String(contrast.samples)} points`).toBeGreaterThanOrEqual(FOCUS_CONTRAST);
        }
      });
    }
  }
});
