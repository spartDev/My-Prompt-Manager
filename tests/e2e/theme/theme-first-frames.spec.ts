/**
 * E2E: the popup, the side panel and Analytics paint their first frames in the stored theme
 * (My-Prompt-Manager-q813), on the built extension: the popup 400 x 500, a side panel 320 x 600 and the
 * Analytics page 1280 x 800, with the theme stored dark on a light system, light on a dark system, and
 * System on a dark system.
 *
 * The stored theme is read from chrome.storage, which answers after the first frames. Before q813 the
 * page was drawn in the system's theme until that read landed (50 to 90 ms), and the dark class came in
 * an effect, after the first commit had painted. Now each page keeps a copy of the last theme read or set
 * in its localStorage, which it reads at once: the bundle puts the class on <html> as the copy says
 * before React's first commit, and the theme hook starts from the copy too.
 *
 * An init script notes, at every frame from the document's start (each requestAnimationFrame callback,
 * which runs as the frame is drawn), the dark class, the body's background, and whether the bundle has
 * run: #root carries React's container key once createRoot has run, in the same task as the bundle's
 * first statement. A frame before the bundle has run is drawn by the CSS alone, light: no script can
 * change it, so it is counted, not held to the stored theme.
 *
 * Each test opens the page twice. The first opening has no copy unless the build writes one; it is noted
 * (and held to the stored theme under System, which needs no copy). The second opening, with the copy
 * the first left, must draw every frame after the bundle has run in the stored theme: red before q813.
 * The counts of each opening are written in THEME_FIRST_FRAMES_RESULTS (test-results/theme-first-frames
 * when unset), <surface>-<case>.json. A third opening holds every read of the settings, the theme's
 * among them, and shoots the page as it is before the stored theme is read: before-read-<surface>-<case>.png.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/focusRing';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const RESULTS_DIR = process.env.THEME_FIRST_FRAMES_RESULTS ?? 'test-results/theme-first-frames';

const SURFACES = [
  { name: 'popup', page: 'popup.html', width: 400, height: 500, shown: (page: Page): Locator => page.getByText('Draft email') },
  { name: 'sidepanel-320', page: 'sidepanel.html', width: 320, height: 600, shown: (page: Page): Locator => page.getByText('Draft email') },
  { name: 'analytics', page: 'analytics.html', width: 1280, height: 800, shown: (page: Page): Locator => page.getByTestId('stats-hero-subtitle') }
] as const;

const CASES = [
  { name: 'dark-on-light-system', title: 'stored dark on a light system', stored: 'dark', system: 'light', drawn: 'dark' },
  { name: 'light-on-dark-system', title: 'stored light on a dark system', stored: 'light', system: 'dark', drawn: 'light' },
  { name: 'system-on-dark-system', title: 'System on a dark system', stored: 'system', system: 'dark', drawn: 'dark' }
] as const;

const PROMPTS = [createPromptSeed({ id: 'draft-email', title: 'Draft email', content: 'Write a short email' })];

interface Frame {
  /** performance.now() in the page, from its navigation's start */
  at: number;
  dark: boolean;
  background: string | null;
  /** createRoot has run: the bundle's first statement too, in the same task */
  bundleRan: boolean;
}

/** Notes every frame from the document's start in window.__frames */
const recordFrames = (): void => {
  if (location.protocol !== 'chrome-extension:') {
    return;
  }
  const frames: Frame[] = [];
  (window as unknown as { __frames: Frame[] }).__frames = frames;
  const note = (): void => {
    const root = document.getElementById('root');
    frames.push({
      at: Math.round(performance.now()),
      dark: document.documentElement.classList.contains('dark'),
      background: document.body ? getComputedStyle(document.body).backgroundColor : null,
      bundleRan: root !== null && Object.keys(root).some((key) => key.startsWith('__reactContainer$'))
    });
    requestAnimationFrame(note);
  };
  requestAnimationFrame(note);
};

/** Holds every read of the settings, the stored theme's among them, for as long as the page lives */
const holdSettingsReads = (): void => {
  if (location.protocol !== 'chrome-extension:') {
    return;
  }
  const local = chrome.storage.local;
  const get = local.get.bind(local) as (keys: unknown) => Promise<Record<string, unknown>>;
  (local as unknown as { get: (keys: unknown) => Promise<Record<string, unknown>> }).get = (keys) =>
    JSON.stringify(keys) === '["settings"]' ? new Promise(() => { /* held */ }) : get(keys);
};

interface Opening {
  frames: number;
  /** Frames drawn before the bundle ran: the CSS alone */
  beforeBundle: number;
  /** Frames drawn after the bundle ran, in another theme than the stored one */
  wrong: number;
  /** When each wrong frame was drawn, in ms from the navigation's start */
  wrongAt: number[];
  firstBundleFrameAt: number | null;
}

/** Opens the page, waits for its content in the stored theme and ten frames more, and counts its frames */
const open = async (page: Page, url: string, shown: Locator, drawn: 'light' | 'dark'): Promise<Opening> => {
  await page.goto(url);
  await expect(shown).toBeVisible();
  await expect(page.locator('html')).toHaveClass(drawn === 'dark' ? /(^|\s)dark(\s|$)/ : /^(?!.*(^|\s)dark(\s|$))/);
  await page.evaluate(() => new Promise<void>((resolve) => {
    let left = 10;
    const next = (): void => {
      left -= 1;
      if (left === 0) {
        resolve();
        return;
      }
      requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
  }));
  const frames = await page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames);
  const settled = frames.at(-1);
  expect(settled?.dark, 'the last frame is in the stored theme').toBe(drawn === 'dark');
  const afterBundle = frames.filter((frame) => frame.bundleRan);
  const wrong = afterBundle.filter((frame) => frame.dark !== settled?.dark || frame.background !== settled.background);
  return {
    frames: frames.length,
    beforeBundle: frames.length - afterBundle.length,
    wrong: wrong.length,
    wrongAt: wrong.map((frame) => frame.at),
    firstBundleFrameAt: afterBundle[0]?.at ?? null
  };
};

test.describe('The first frames are drawn in the stored theme (My-Prompt-Manager-q813)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(RESULTS_DIR, { recursive: true });
  });

  for (const surface of SURFACES) {
    for (const themeCase of CASES) {
      test(`${surface.name}, ${themeCase.title}`, async ({ context, page, storage, extensionId }) => {
        await seedLibrary(storage, { prompts: PROMPTS, settings: { theme: themeCase.stored } });
        await page.emulateMedia({ colorScheme: themeCase.system });
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.addInitScript(recordFrames);
        const url = `chrome-extension://${extensionId}/src/${surface.page}`;

        const first = await open(page, url, surface.shown(page), themeCase.drawn);
        const second = await open(page, url, surface.shown(page), themeCase.drawn);
        await fs.writeFile(
          path.join(RESULTS_DIR, `${surface.name}-${themeCase.name}.json`),
          `${JSON.stringify({ first, second }, null, 2)}\n`
        );

        if (themeCase.stored === 'system') {
          expect.soft(first.wrongAt, 'frames drawn in another theme after the bundle ran, at the first opening').toEqual([]);
        }
        expect.soft(second.wrongAt, 'frames drawn in another theme after the bundle ran, the copy there').toEqual([]);

        // The page as it is before the stored theme is read: every read of the settings held
        const held = await context.newPage();
        await held.emulateMedia({ colorScheme: themeCase.system });
        await held.setViewportSize({ width: surface.width, height: surface.height });
        await held.addInitScript(holdSettingsReads);
        await held.goto(url);
        await expect(surface.shown(held)).toBeVisible();
        await held.mouse.move(1, 1);
        // The cards rise as the Library shows: shot once they rest
        await animationsDone(held);
        await held.screenshot({ path: path.join(RESULTS_DIR, `before-read-${surface.name}-${themeCase.name}.png`) });
        expect(await held.evaluate(() => document.documentElement.classList.contains('dark')), 'dark before the stored theme is read').toBe(themeCase.drawn === 'dark');
        await held.close();
      });
    }
  }
});
