/**
 * E2E: where the keyboard goes as a Dropdown menu opens (My-Prompt-Manager-l5eq), on the built extension,
 * with a custom site's menu of actions in Settings, the one menu of the app.
 *
 * Opened with a mouse click, the menu itself takes the keyboard: no item matches :focus, so none shows
 * the fill of an item with the keyboard (focus:bg-muted), and the menu draws no ring of its own. Space
 * then makes the menu :focus-visible, and it still draws none, Chrome's own (outline: auto) included.
 * ArrowDown puts the keyboard on Export configuration, its first item, which shows the fill. Escape closes
 * the menu and gives the keyboard back to its button. Opened with Enter, then with Space, Export
 * configuration takes the keyboard as the menu opens, `:focus-visible`, with the fill. Last, the button
 * reached with Shift+Tab, then clicked: the menu takes the keyboard :focus-visible and draws no ring.
 *
 * Light and dark, in the popup (400 x 500) and a side panel 320 x 600. Screenshots in
 * DROPDOWN_FOCUS_SCREENSHOTS (test-results/dropdown-focus when unset): `<step>-<surface>-<theme>.png`, the
 * steps click, click-space, click-arrowdown, enter, space and tab-click.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import { expect, test } from '../fixtures/extension';
import { giveAccessToSites } from '../fixtures/site-access';
import { SettingsPage } from '../pages/SettingsPage';
import { animationsDone } from '../utils/focusRing';
import { seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.DROPDOWN_FOCUS_SCREENSHOTS ?? 'test-results/dropdown-focus';

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

type Theme = 'light' | 'dark';
type Surface = (typeof SURFACES)[number];

/** The fill of an item with the keyboard, bg-muted (src/theme/tokens.css); an item without it has none */
const MUTED: Record<Theme, string> = { light: 'rgb(241, 237, 248)', dark: 'rgb(46, 38, 69)' };
const NO_FILL = 'rgba(0, 0, 0, 0)';

const NOTION = { hostname: 'notion.so', displayName: 'Notion', enabled: true, dateAdded: Date.UTC(2026, 0, 15, 9) };

const shoot = async (page: Page, step: string, surface: Surface, theme: Theme): Promise<void> => {
  await animationsDone(page);
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `${step}-${surface.name}-${theme}.png`) });
};

const hasFocus = (element: Locator, selector: ':focus' | ':focus-visible'): Promise<boolean> =>
  element.evaluate((node, which) => node.matches(which), selector);

test.describe('A Dropdown menu gives its first item the keyboard only when opened with the keyboard (My-Prompt-Manager-l5eq)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      test(`a custom site's menu, opened with a click, then with Enter and with Space (${surface.name}, ${theme})`, async ({ context, page, storage, extensionId }) => {
        await seedLibrary(storage, { settings: { theme } });
        await storage.seed({ promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites: [NOTION] } });
        await giveAccessToSites(context, extensionId, [NOTION]);
        await page.setViewportSize({ width: surface.width, height: surface.height });
        await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
        await new SettingsPage(page).openFromLibrary();

        const row = page.getByTestId('site-row').filter({ has: page.getByRole('switch', { name: 'Notion', exact: true }) });
        const trigger = row.getByRole('button', { name: 'More actions for Notion' });
        const menu = page.getByRole('menu', { name: 'Notion actions' });
        const exportItem = menu.getByRole('menuitem', { name: 'Export configuration' });
        const items = [exportItem, menu.getByRole('menuitem', { name: 'Remove' })];
        const label = `(${surface.name}, ${theme})`;
        // The row in the middle of the Section, so the menu opens on screen whole
        await row.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });

        // A mouse click: the menu holds the keyboard, no item has it or shows its fill, and the menu
        // draws no ring. The pointer stays on the button, away from the items
        await trigger.click();
        await expect(menu).toBeVisible();
        await expect(menu, `the menu, opened with a click, holds the keyboard ${label}`).toBeFocused();
        expect(await hasFocus(menu, ':focus-visible'), `the menu, opened with a click, is not focus-visible ${label}`).toBe(false);
        await expect.soft(menu, `the menu draws no ring ${label}`).toHaveCSS('outline-style', 'none');
        for (const item of items) {
          const name = (await item.textContent())?.trim() ?? '';
          expect(await hasFocus(item, ':focus'), `${name}, the menu opened with a click, has no keyboard ${label}`).toBe(false);
          await expect(item, `${name}, the menu opened with a click, shows no fill ${label}`).toHaveCSS('background-color', NO_FILL);
        }
        await expect(menu).toBeInViewport({ ratio: 1 });
        await shoot(page, 'click', surface, theme);

        // Space on the menu the click gave the keyboard: the menu now matches :focus-visible, and still
        // draws no ring, Chrome's own included (outline: auto); no item has the keyboard or its fill
        await page.keyboard.press('Space');
        await expect(menu, `the menu keeps the keyboard after Space ${label}`).toBeFocused();
        // :focus-visible, so that the next check reads the ring Chrome would draw there
        expect(await hasFocus(menu, ':focus-visible'), `the menu, after Space, is focus-visible ${label}`).toBe(true);
        await expect.soft(menu, `the menu draws no ring after Space ${label}`).toHaveCSS('outline-style', 'none');
        for (const item of items) {
          await expect(item).toHaveCSS('background-color', NO_FILL);
        }
        await shoot(page, 'click-space', surface, theme);

        // ArrowDown after the click reaches the first item, which shows its fill
        await page.keyboard.press('ArrowDown');
        await expect(exportItem, `ArrowDown after a click puts the keyboard on Export configuration ${label}`).toBeFocused();
        expect(await hasFocus(exportItem, ':focus-visible')).toBe(true);
        await expect(exportItem).toHaveCSS('background-color', MUTED[theme]);
        await shoot(page, 'click-arrowdown', surface, theme);

        // Escape gives the keyboard back to the button
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        await expect(trigger).toBeFocused();

        // Enter, then Space: the first item takes the keyboard as the menu opens, with its fill
        for (const key of ['Enter', 'Space'] as const) {
          await expect(trigger).toBeFocused();
          await page.keyboard.press(key);
          await expect(menu).toBeVisible();
          await expect(exportItem, `${key} puts the keyboard on Export configuration ${label}`).toBeFocused();
          expect(await hasFocus(exportItem, ':focus-visible'), `Export configuration, opened with ${key}, is focus-visible ${label}`).toBe(true);
          await expect(exportItem).toHaveCSS('background-color', MUTED[theme]);
          await expect(menu).toBeInViewport({ ratio: 1 });
          await shoot(page, key.toLowerCase(), surface, theme);
          await page.keyboard.press('Escape');
          await expect(menu).toBeHidden();
        }

        // The button reached with the keyboard (Shift+Tab from Notion's switch), then clicked: the menu
        // takes the keyboard :focus-visible, as the button had it, and draws no ring
        await row.getByRole('switch').focus();
        await page.keyboard.press('Shift+Tab');
        await expect(trigger).toBeFocused();
        await trigger.click();
        await expect(menu, `the menu, opened with a click on the button with the keyboard, holds it ${label}`).toBeFocused();
        // :focus-visible, so that the next check reads the ring Chrome would draw there
        expect(await hasFocus(menu, ':focus-visible'), `the menu, opened with a click on the button with the keyboard, is focus-visible ${label}`).toBe(true);
        await expect.soft(menu, `the menu draws no ring, opened with a click on the button with the keyboard ${label}`).toHaveCSS('outline-style', 'none');
        for (const item of items) {
          await expect(item).toHaveCSS('background-color', NO_FILL);
        }
        await expect(menu).toBeInViewport({ ratio: 1 });
        await shoot(page, 'tab-click', surface, theme);
      });
    }
  }
});
