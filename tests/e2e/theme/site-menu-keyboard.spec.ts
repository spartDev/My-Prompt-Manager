/**
 * E2E: the keyboard in a custom site's menu of actions, in Settings, on the built extension
 * (My-Prompt-Manager-2pfa, My-Prompt-Manager-vx3b). Three custom sites, Wiki, Notion and Linear, in that
 * order after the Platforms.
 *
 * Choosing an action with the keyboard (2pfa): Enter on Export configuration gives the keyboard back to
 * the ⋯ button; Remove gives it to the ⋯ button while the removal saves, then, as the row goes, to the ⋯
 * button of the site after it (Notion removed: More actions for Linear), else of the one before it
 * (Linear removed: More actions for Wiki), and with no custom site left to "Add a custom site" (Wiki
 * removed, Enter held: its repeats press nothing there). The probe of tests/e2e/utils/keyboardProbe.ts,
 * started before each press, never finds the keyboard on the document, and each landing, `:focus-visible`,
 * draws its ring whole and 3:1 or more (`focusedAsDrawn`).
 *
 * Keys in the menu (vx3b): an Enter held on Notion's ⋯ button opens the menu and presses nothing (no
 * write to the clipboard, no "Configuration copied"); Tab in the open menu closes it and the keyboard goes
 * on to Notion's switch, Shift+Tab to Wiki's switch, the control before the button.
 *
 * A Space held on Remove of the only custom site, Wiki, then of the current tab's own (open in a tab beside,
 * it turns "Add a custom site" off while it is listed): "Add a custom site" takes the keyboard as the
 * row goes, turned on in the latter, and the key let go opens no chooser there and turns no Platform on,
 * Shift pressed and let go while the Space is held among them. A Space pressed on Wiki's switch while
 * Wiki's removal saves (the page holds the write), still held as the row goes: the same. A button presses
 * on Space's keyup when a repeat of it, not prevented, found the button.
 *
 * Light and dark, in the popup (400 x 500) and a side panel 320 x 600. Screenshots in
 * SITE_MENU_KEYBOARD_SCREENSHOTS (test-results/site-menu-keyboard when unset):
 * `<step>-<surface>-<theme>.png`, the steps export, remove-next, remove-last, remove-only-held,
 * held-enter, tab, shift-tab, space-held-only, space-held-own and space-held-saving.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

import type { Locator, Page } from '@playwright/test';

import type { CustomSite } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { giveAccessToSites } from '../fixtures/site-access';
import { SettingsPage } from '../pages/SettingsPage';
import { animationsDone, focusedAsDrawn, RING_TOLERANCE } from '../utils/focusRing';
import { expectNeverOnTheDocument, watchTheKeyboard } from '../utils/keyboardProbe';
import { seedLibrary } from '../utils/storage';

const SCREENSHOTS_DIR = process.env.SITE_MENU_KEYBOARD_SCREENSHOTS ?? 'test-results/site-menu-keyboard';

/** What a focus ring needs against the surface beside it (WCAG 1.4.11, the project's rule for every ring) */
const FOCUS_CONTRAST = 3;

const SURFACES = [
  { name: 'popup', file: 'popup', width: 400, height: 500 },
  { name: 'sidepanel-320', file: 'sidepanel', width: 320, height: 600 }
] as const;

type Theme = 'light' | 'dark';
type Surface = (typeof SURFACES)[number];

/** The fill of a menu item with the keyboard, bg-muted (src/theme/tokens.css) */
const MUTED: Record<Theme, string> = { light: 'rgb(241, 237, 248)', dark: 'rgb(46, 38, 69)' };

const site = (displayName: string, hostname: string, day: number): CustomSite =>
  ({ hostname, displayName, enabled: true, dateAdded: Date.UTC(2026, 0, day, 9) });
const WIKI = site('Wiki', 'wiki.example.com', 10);
const NOTION = site('Notion', 'notion.so', 11);
const LINEAR = site('Linear', 'linear.app', 12);

const storedCustomSites = async (storage: ExtensionStorage): Promise<string[]> =>
  ((await storage.get<{ promptLibrarySettings?: { customSites?: CustomSite[] } }>('promptLibrarySettings')).promptLibrarySettings?.customSites ?? [])
    .map((custom) => custom.hostname);

const storedEnabledSites = async (storage: ExtensionStorage): Promise<string[] | undefined> =>
  (await storage.get<{ promptLibrarySettings?: { enabledSites?: string[] } }>('promptLibrarySettings')).promptLibrarySettings?.enabledSites;

const openSettings = async (
  page: Page,
  storage: ExtensionStorage,
  extensionId: string,
  surface: Surface,
  theme: Theme,
  customSites: CustomSite[] = [WIKI, NOTION, LINEAR]
): Promise<void> => {
  await seedLibrary(storage, { settings: { theme } });
  await storage.seed({ promptLibrarySettings: { enabledSites: ['chatgpt.com'], customSites } });
  await giveAccessToSites(page.context(), extensionId, customSites);
  await page.setViewportSize({ width: surface.width, height: surface.height });
  await page.goto(`chrome-extension://${extensionId}/src/${surface.file}.html`);
  await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
  await new SettingsPage(page).openFromLibrary();
  // Each write to the clipboard counted, none made: an Export pressed shows "Configuration copied"
  await page.evaluate(() => {
    const counted = window as Window & { __clipboardWrites?: number };
    counted.__clipboardWrites = 0;
    navigator.clipboard.writeText = () => {
      counted.__clipboardWrites = (counted.__clipboardWrites ?? 0) + 1;
      return Promise.resolve();
    };
  });
};

/** What the patch of the page records: whether the next write of the site settings waits, and the way to let it go */
interface HeldWrite {
  armed: boolean;
  held: boolean;
  release?: () => void;
}

/** In the page, before its own scripts: once armed, the next write of the site settings waits for the test */
const holdTheNextSettingsWrite = (): void => {
  const state: HeldWrite = { armed: false, held: false };
  (window as Window & { __heldWrite?: HeldWrite }).__heldWrite = state;
  const local = chrome.storage.local;
  const set = local.set.bind(local) as (items: Record<string, unknown>) => Promise<void>;
  (local as unknown as { set: (items: Record<string, unknown>) => Promise<void> }).set = (items) => {
    if (!state.armed || state.held || !Object.keys(items).includes('promptLibrarySettings')) {
      return set(items);
    }
    state.held = true;
    return new Promise((resolve, reject) => {
      state.release = () => { set(items).then(resolve, reject); };
    });
  };
};

const armTheSettingsWrite = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const state = (window as Window & { __heldWrite?: HeldWrite }).__heldWrite;
    if (state) {
      state.armed = true;
    }
  });

const settingsWriteHeld = (page: Page): Promise<boolean | undefined> =>
  page.evaluate(() => (window as Window & { __heldWrite?: HeldWrite }).__heldWrite?.held);

const releaseTheSettingsWrite = (page: Page): Promise<void> =>
  page.evaluate(() => { (window as Window & { __heldWrite?: HeldWrite }).__heldWrite?.release?.(); });

const clipboardWrites = (page: Page): Promise<number | undefined> =>
  page.evaluate(() => (window as Window & { __clipboardWrites?: number }).__clipboardWrites);

const moreActionsFor = (page: Page, name: string): Locator => page.getByRole('button', { name: `More actions for ${name}`, exact: true });
const switchOf = (page: Page, name: string): Locator => page.getByRole('switch', { name, exact: true });
const menuOf = (page: Page, name: string): Locator => page.getByRole('menu', { name: `${name} actions` });

const isFocusVisible = (locator: Locator): Promise<boolean> => locator.evaluate((element) => element.matches(':focus-visible'));

/** Each switch of Settings, by its name, and whether it is on */
const switchStates = (page: Page): Promise<Record<string, string | null>> =>
  page.getByRole('switch').evaluateAll((switches) => Object.fromEntries(switches.map((element) => [
    document.getElementById(element.getAttribute('aria-labelledby') ?? '')?.textContent ?? element.getAttribute('aria-label') ?? '',
    element.getAttribute('aria-checked')
  ])));

/** Puts the keyboard on the site's ⋯ button as a keyboard user does: a Tab from the switch of the row above */
const tabTo = async (page: Page, name: string, from: Locator): Promise<Locator> => {
  const trigger = moreActionsFor(page, name);
  await trigger.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
  await from.evaluate((element: HTMLElement) => { element.focus({ preventScroll: true }); });
  await page.keyboard.press('Tab');
  await expect(trigger).toBeFocused();
  return trigger;
};

/** Puts the keyboard on the site's ⋯ button with a Shift+Tab from its own switch */
const shiftTabTo = async (page: Page, name: string): Promise<void> => {
  const trigger = moreActionsFor(page, name);
  await trigger.evaluate((element) => { element.scrollIntoView({ block: 'center' }); });
  await switchOf(page, name).evaluate((element: HTMLElement) => { element.focus({ preventScroll: true }); });
  await page.keyboard.press('Shift+Tab');
  await expect(trigger).toBeFocused();
};

/** Opens the site's menu with Enter on its ⋯ button, which has the keyboard, and puts the keyboard on Remove */
const openOnRemove = async (page: Page, name: string): Promise<void> => {
  await page.keyboard.press('Enter');
  await expect(menuOf(page, name)).toBeVisible();
  await page.keyboard.press('End');
  await expect(menuOf(page, name).getByRole('menuitem', { name: 'Remove' })).toBeFocused();
};

/** The control with the keyboard, `:focus-visible`, its ring drawn whole and 3:1 or more; then a screenshot */
const expectRingAndShoot = async (page: Page, landing: Locator, label: string, file: string): Promise<void> => {
  await expect(landing, `${label} has the keyboard`).toBeFocused();
  expect(await isFocusVisible(landing), `${label} is :focus-visible`).toBe(true);
  const { ring, sides, contrast } = await focusedAsDrawn(page);
  test.info().annotations.push({ type: 'focus ring', description: JSON.stringify({ label, ring, sides, contrast }) });
  expect.soft({ style: ring.style, width: ring.width }, `${label}: its ring`).toEqual({ style: 'solid', width: 2 });
  for (const side of sides) {
    expect.soft(side.worst, `${label}: its ring's ${side.side} side, drawn in ${ring.color}`).toBeLessThanOrEqual(RING_TOLERANCE);
  }
  expect.soft(contrast.lowest, `${label}: its ring ${contrast.ring} against ${contrast.surface}`).toBeGreaterThanOrEqual(FOCUS_CONTRAST);
  await page.screenshot({ path: path.join(SCREENSHOTS_DIR, file) });
};

test.describe('The keyboard in a custom site\'s menu of actions (My-Prompt-Manager-2pfa, My-Prompt-Manager-vx3b)', () => {
  test.beforeAll(async () => {
    await fs.mkdir(SCREENSHOTS_DIR, { recursive: true });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of SURFACES) {
      const label = `(${surface.name}, ${theme})`;

      test(`an action chosen with Enter hands the keyboard to the ⋯ button, and Remove, as the row goes, to the row that takes its place ${label}`, async ({ page, storage, extensionId }) => {
        await openSettings(page, storage, extensionId, surface, theme);

        // Export configuration: the ⋯ button takes the keyboard back as the menu closes
        const notion = await tabTo(page, 'Notion', switchOf(page, 'Wiki'));
        await page.keyboard.press('Enter');
        await expect(menuOf(page, 'Notion').getByRole('menuitem', { name: 'Export configuration' })).toBeFocused();
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');
        await expect(page.getByText('Configuration copied')).toBeVisible();
        await expect(menuOf(page, 'Notion')).toBeHidden();
        expect(await clipboardWrites(page)).toBe(1);
        await expectNeverOnTheDocument(page, 'More actions for Notion');
        await expectRingAndShoot(page, notion, `More actions for Notion after Export configuration ${label}`, `export-${surface.name}-${theme}.png`);

        // Remove on Notion: the row goes, and the ⋯ button of the site after it, Linear's, takes the keyboard
        await openOnRemove(page, 'Notion');
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');
        await expect(switchOf(page, 'Notion')).toBeHidden();
        await expect.poll(() => storedCustomSites(storage)).toEqual(['wiki.example.com', 'linear.app']);
        await expectNeverOnTheDocument(page, 'More actions for Linear');
        await expectRingAndShoot(page, moreActionsFor(page, 'Linear'), `More actions for Linear after Notion's Remove ${label}`, `remove-next-${surface.name}-${theme}.png`);

        // Remove on Linear, the last of the list: the ⋯ button of the site before it, Wiki's
        await openOnRemove(page, 'Linear');
        await watchTheKeyboard(page);
        await page.keyboard.press('Enter');
        await expect(switchOf(page, 'Linear')).toBeHidden();
        await expectNeverOnTheDocument(page, 'More actions for Wiki');
        await expectRingAndShoot(page, moreActionsFor(page, 'Wiki'), `More actions for Wiki after Linear's Remove ${label}`, `remove-last-${surface.name}-${theme}.png`);

        // Remove on Wiki, the only one left, with Enter held: "Add a custom site" takes the keyboard, and the
        // key's repeats press nothing there
        const addRow = page.getByRole('button', { name: /Add a custom site/ });
        await openOnRemove(page, 'Wiki');
        await watchTheKeyboard(page);
        await page.keyboard.down('Enter');
        await expect(switchOf(page, 'Wiki')).toBeHidden();
        await expect(addRow).toBeFocused();
        await page.keyboard.down('Enter');
        await page.keyboard.down('Enter');
        await page.keyboard.up('Enter');
        // Long enough for the chooser a repeat would have opened to show
        await page.waitForTimeout(500);
        await expect(page.getByText('Choose a method to continue')).toBeHidden();
        expect(await storedCustomSites(storage)).toEqual([]);
        await expectNeverOnTheDocument(page, 'Add a custom site');
        await expectRingAndShoot(page, addRow, `Add a custom site after Wiki's Remove ${label}`, `remove-only-held-${surface.name}-${theme}.png`);
      });

      test(`an Enter held on the ⋯ button opens the menu and presses nothing; Tab and Shift+Tab close it and move on ${label}`, async ({ page, storage, extensionId }) => {
        await openSettings(page, storage, extensionId, surface, theme);
        const menu = menuOf(page, 'Notion');
        const exportItem = menu.getByRole('menuitem', { name: 'Export configuration' });

        // Enter held: down, two auto-repeats, then let go
        const notion = await tabTo(page, 'Notion', switchOf(page, 'Wiki'));
        await page.keyboard.down('Enter');
        await expect(exportItem).toBeFocused();
        await page.keyboard.down('Enter');
        await page.keyboard.down('Enter');
        await page.keyboard.up('Enter');
        // Long enough for an export a repeat would have started to copy and say so
        await page.waitForTimeout(500);
        expect(await clipboardWrites(page), `the clipboard, after an Enter held on More actions for Notion ${label}`).toBe(0);
        await expect(page.getByText('Configuration copied')).toBeHidden();
        await expect(menu).toBeVisible();
        await expect(exportItem).toBeFocused();
        expect(await isFocusVisible(exportItem)).toBe(true);
        await expect(exportItem).toHaveCSS('background-color', MUTED[theme]);
        expect(await storedCustomSites(storage)).toEqual(['wiki.example.com', 'notion.so', 'linear.app']);
        await page.mouse.move(1, 1);
        await animationsDone(page);
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, `held-enter-${surface.name}-${theme}.png`) });

        // Tab in the open menu: it closes, and the keyboard goes on to Notion's switch, the control after the button
        await page.keyboard.press('Tab');
        await expect(menu).toBeHidden();
        await expect(notion).toHaveAttribute('aria-expanded', 'false');
        await expectRingAndShoot(page, switchOf(page, 'Notion'), `Notion's switch after Tab in the menu ${label}`, `tab-${surface.name}-${theme}.png`);

        // Shift+Tab in the open menu: it closes, and the keyboard goes back to Wiki's switch, the control before the button
        await page.keyboard.press('Shift+Tab');
        await expect(notion).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(exportItem).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(menu).toBeHidden();
        await expectRingAndShoot(page, switchOf(page, 'Wiki'), `Wiki's switch after Shift+Tab in the menu ${label}`, `shift-tab-${surface.name}-${theme}.png`);
        expect(await clipboardWrites(page)).toBe(0);
      });

      test(`a Space held on Remove of the only custom site presses nothing where the keyboard lands: "Add a custom site", turned on as the current tab's own site goes ${label}`, async ({ page, storage, extensionId }) => {
        // The current tab's own custom site turns "Add a custom site" off while it is listed
        const own = site('Chat', 'chat.example.com', 13);
        for (const [only, step] of [[WIKI, 'space-held-only'], [own, 'space-held-own']] as const) {
          if (only === own) {
            // In a tab beside, the active one from then on: this page goes on behind it
            await page.context().route('https://chat.example.com/', (route) => route.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><title>Chat</title>' }));
            await (await page.context().newPage()).goto('https://chat.example.com/');
          }
          await openSettings(page, storage, extensionId, surface, theme, [only]);
          const addRow = page.getByRole('button', { name: /Add a custom site/ });
          if (only === own) {
            await expect(addRow).toBeDisabled();
          } else {
            await expect(addRow).toBeEnabled();
          }
          const switchesBefore = await switchStates(page);
          const enabledBefore = await storedEnabledSites(storage);

          await shiftTabTo(page, only.displayName);
          await openOnRemove(page, only.displayName);
          await watchTheKeyboard(page);
          // Space held: down on Remove, the row goes, an auto-repeat on the control that has the keyboard
          // then, Shift pressed and let go, two more auto-repeats, and the key let go
          await page.keyboard.down(' ');
          await expect(switchOf(page, only.displayName)).toBeHidden();
          await expect(addRow).toBeEnabled();
          await expect(addRow).toBeFocused();
          await page.keyboard.down(' ');
          await page.keyboard.press('Shift');
          await page.keyboard.down(' ');
          await page.keyboard.down(' ');
          await page.keyboard.up(' ');
          // Long enough for the chooser, or the save of a switch, that a press would have started
          await page.waitForTimeout(500);
          await expect(page.getByText('Choose a method to continue'), `the chooser, after a Space held on ${only.displayName}'s Remove ${label}`).toBeHidden();
          expect(await switchStates(page), `the switches, after a Space held on ${only.displayName}'s Remove ${label}`)
            .toEqual(Object.fromEntries(Object.entries(switchesBefore).filter(([name]) => name !== only.displayName)));
          expect(await storedEnabledSites(storage)).toEqual(enabledBefore);
          expect(await storedCustomSites(storage)).toEqual([]);
          await expectNeverOnTheDocument(page, 'Add a custom site');
          await expectRingAndShoot(page, addRow, `Add a custom site after a Space held on ${only.displayName}'s Remove ${label}`, `${step}-${surface.name}-${theme}.png`);
        }
      });

      test(`a Space pressed on the row's switch while its removal saves, still held as the row goes, presses nothing where the keyboard lands ${label}`, async ({ page, storage, extensionId }) => {
        await page.addInitScript(holdTheNextSettingsWrite);
        await openSettings(page, storage, extensionId, surface, theme, [WIKI]);
        const addRow = page.getByRole('button', { name: /Add a custom site/ });
        await expect(addRow).toBeEnabled();
        const switchesBefore = await switchStates(page);

        // Remove pressed with Enter and let go: its save waits, and the ⋯ button keeps the keyboard
        await shiftTabTo(page, 'Wiki');
        await openOnRemove(page, 'Wiki');
        await armTheSettingsWrite(page);
        await page.keyboard.press('Enter');
        await expect.poll(() => settingsWriteHeld(page)).toBe(true);
        await expect(moreActionsFor(page, 'Wiki')).toBeFocused();

        // Meanwhile the user goes on to the row's switch and presses Space; the save ends with the key down,
        // the row goes, and the key's auto-repeats reach the control that has the keyboard then
        await page.keyboard.press('Tab');
        await expect(switchOf(page, 'Wiki')).toBeFocused();
        await watchTheKeyboard(page);
        await page.keyboard.down(' ');
        await releaseTheSettingsWrite(page);
        await expect(switchOf(page, 'Wiki')).toBeHidden();
        await expect(addRow).toBeFocused();
        await page.keyboard.down(' ');
        await page.keyboard.down(' ');
        await page.keyboard.up(' ');
        // Long enough for the chooser a press would have opened
        await page.waitForTimeout(500);
        await expect(page.getByText('Choose a method to continue'), `the chooser, after a Space held on Wiki's switch as its row went ${label}`).toBeHidden();
        expect(await switchStates(page)).toEqual(Object.fromEntries(Object.entries(switchesBefore).filter(([name]) => name !== 'Wiki')));
        expect(await storedCustomSites(storage)).toEqual([]);
        await expectNeverOnTheDocument(page, 'Add a custom site');
        await expectRingAndShoot(page, addRow, `Add a custom site after a Space held on Wiki's switch as its row went ${label}`, `space-held-saving-${surface.name}-${theme}.png`);
      });
    }
  }
});
