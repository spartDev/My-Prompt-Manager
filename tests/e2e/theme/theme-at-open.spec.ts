/**
 * E2E: Settings opened at once shows the stored theme (My-Prompt-Manager-67dy), on the built extension, in
 * the popup (400 x 500), a side panel 320 x 600 and the element picker's window (popup.html?picker=true,
 * 400 x 500, which opens on Settings), light and dark.
 *
 * The theme is read by its ThemeProvider apart from Settings' own reads; until it lands the hook has no
 * theme, and Settings keeps its loading state. Each test opens the page with the system in the other
 * theme, so a Theme control on System would be drawn in the wrong theme too, and in the popup and the
 * side panel presses the Settings tab as soon as it can be pressed, without waiting for the theme. An
 * init script notes the Theme control's checked radio at every change of the page from its first one:
 * the stored theme is the only choice it ever shows.
 *
 * As Chrome answers, the theme's one read lands before Settings' last read (its reads are made one after
 * another), even in the picker window, where Settings' first read lands before the theme's: those tests
 * pass on main too. Only a theme that waits lands after them all, as the move of a theme an old release
 * kept in localStorage waits for the settings lock and a write. Each test is run again with the theme's
 * read held by an init script until Settings' own reads have landed: Settings stays in its loading
 * state, with no Theme control, until it is released. Red on main, where Settings showed System. The
 * move itself runs, unheld, in the picker window: Settings shows the theme it moves, and that alone
 * (System, then Dark, before My-Prompt-Manager-67dy).
 *
 * Screenshots in THEME_AT_OPEN_SCREENSHOTS (test-results/theme-at-open when unset):
 * settings-at-once-<surface>-<theme>.png.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/focusRing';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.THEME_AT_OPEN_SCREENSHOTS ?? 'test-results/theme-at-open';

const SURFACES = [
  { name: 'popup', page: 'popup.html', width: 400, height: 500, opensOnSettings: false },
  { name: 'sidepanel-320', page: 'sidepanel.html', width: 320, height: 600, opensOnSettings: false },
  { name: 'picker-window', page: 'popup.html?picker=true', width: 400, height: 500, opensOnSettings: true }
] as const;

const LABELS = { light: 'Light', dark: 'Dark' } as const;

const PROMPTS = [createPromptSeed({ id: 'draft-email', title: 'Draft email', content: 'Write a short email' })];

/**
 * Notes, from the page's first change on, each choice its Theme control shows: the label of its checked
 * radio, or "none", each time it differs from the last noted. In window.__themeChoices
 */
const noteThemeChoices = (): void => {
  if (location.protocol !== 'chrome-extension:') {
    return;
  }
  const choices: string[] = [];
  (window as unknown as { __themeChoices: string[] }).__themeChoices = choices;
  const note = (): void => {
    const group = [...document.querySelectorAll('[role="radiogroup"]')].find((element) => {
      const label = element.getAttribute('aria-labelledby');
      return label !== null && document.getElementById(label)?.textContent === 'Theme';
    });
    if (!group) {
      return;
    }
    const checked = [...group.querySelectorAll('[role="radio"][aria-checked="true"]')].map((radio) => radio.textContent);
    const shown = checked.join(', ') || 'none';
    if (choices.at(-1) !== shown) {
      choices.push(shown);
    }
  };
  new MutationObserver(note).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-checked'] });
};

const themeChoices = (page: Page): Promise<string[]> =>
  page.evaluate(() => (window as unknown as { __themeChoices: string[] }).__themeChoices);

interface ThemeRead {
  release: (() => void) | null;
  /** The keys of every other read, as JSON, in the order they landed */
  landed: string[];
}

/**
 * Holds the theme's read, the page's first `chrome.storage.local.get(['settings'])` (useTheme's: the
 * Library's own read of the settings comes after it), until the test calls window.__themeRead.release;
 * notes every other read as it lands
 */
const holdTheThemeRead = (): void => {
  if (location.protocol !== 'chrome-extension:') {
    return;
  }
  const state: ThemeRead = { release: null, landed: [] };
  (window as unknown as { __themeRead: ThemeRead }).__themeRead = state;
  const local = chrome.storage.local;
  const get = local.get.bind(local) as (keys: unknown) => Promise<Record<string, unknown>>;
  let held = false;
  (local as unknown as { get: (keys: unknown) => Promise<Record<string, unknown>> }).get = (keys) => {
    const read = get(keys);
    const named = JSON.stringify(keys);
    if (!held && named === '["settings"]') {
      held = true;
      return new Promise((resolve, reject) => {
        state.release = () => { read.then(resolve, reject); };
      });
    }
    return read.then((result) => {
      state.landed.push(named);
      return result;
    });
  };
};

/**
 * Settings' own reads have landed (loadSettings: the Site settings, the mode and the settings, then the
 * Library, its Categories last), and two frames have passed for React to draw what they bring
 */
const settingsReadsLanded = async (page: Page): Promise<void> => {
  await expect.poll(() => page.evaluate(() => {
    const { landed } = (window as unknown as { __themeRead: ThemeRead }).__themeRead;
    const mode = landed.indexOf('["interfaceMode","settings"]');
    return mode >= 0 && landed.indexOf('["categories"]', mode) > mode;
  }), { message: "Settings' own reads land", timeout: 10_000 }).toBe(true);
  await page.evaluate(() => new Promise<void>((resolve) => { requestAnimationFrame(() => { requestAnimationFrame(() => { resolve(); }); }); }));
};

test.describe('Settings opened at once shows the stored theme (My-Prompt-Manager-67dy)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      for (const held of [false, true]) {
        test(`${surface.name}, ${theme}${held ? ", the theme's read held until Settings' own reads have landed" : ''}`, async ({ page, storage, extensionId }) => {
          await seedLibrary(storage, { prompts: PROMPTS, settings: { theme } });
          // The system in the other theme: System would be drawn in it
          await page.emulateMedia({ colorScheme: theme === 'dark' ? 'light' : 'dark' });
          await page.setViewportSize({ width: surface.width, height: surface.height });
          await page.addInitScript(noteThemeChoices);
          if (held) {
            await page.addInitScript(holdTheThemeRead);
          }
          await page.goto(`chrome-extension://${extensionId}/src/${surface.page}`);
          if (!surface.opensOnSettings) {
            await page.getByTestId('tab-settings').click();
          }

          if (held) {
            await settingsReadsLanded(page);
            expect(await themeChoices(page), 'what the Theme control showed before the theme was read').toEqual([]);
            await expect(page.getByText('Loading settings...')).toBeVisible();
            await page.evaluate(() => { (window as unknown as { __themeRead: ThemeRead }).__themeRead.release?.(); });
          }

          const chosen = page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { checked: true });
          await expect(chosen).toHaveText(LABELS[theme]);
          await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /(^|\s)dark(\s|$)/ : /^(?!.*(^|\s)dark(\s|$))/);
          expect(await themeChoices(page), 'every choice the Theme control showed, from the first').toEqual([LABELS[theme]]);

          if (!held) {
            await page.mouse.move(1, 1);
            // Settings slides in from its tab's side: shot once it rests
            await animationsDone(page);
            await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `settings-at-once-${surface.name}-${theme}.png`) });
          }
        });
      }
    }
  }

  test('picker-window, a theme an old release kept in localStorage: Settings shows the theme it moves, and that alone', async ({ page, storage, extensionId }) => {
    // The stored theme is System, the one the move replaces; the system light, so System is drawn apart from Dark
    await seedLibrary(storage, { prompts: PROMPTS, settings: { theme: 'system' } });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 400, height: 500 });
    await page.addInitScript(noteThemeChoices);
    await page.addInitScript(() => {
      if (location.protocol === 'chrome-extension:') {
        localStorage.setItem('prompt-library-theme', 'dark');
      }
    });
    await page.goto(`chrome-extension://${extensionId}/src/popup.html?picker=true`);

    const chosen = page.getByRole('radiogroup', { name: 'Theme' }).getByRole('radio', { checked: true });
    await expect(chosen).toHaveText(LABELS.dark);
    await expect(page.locator('html')).toHaveClass(/(^|\s)dark(\s|$)/);
    expect(await themeChoices(page), 'every choice the Theme control showed, from the first').toEqual([LABELS.dark]);
    expect((await storage.getSettings())?.theme, 'the theme moved to storage').toBe('dark');
    expect(await page.evaluate(() => localStorage.getItem('prompt-library-theme')), 'the old key, once moved').toBeNull();
  });
});
