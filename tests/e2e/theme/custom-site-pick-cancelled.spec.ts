/**
 * E2E: a pick cancelled on the page ends "Picking..." in Add a custom site (My-Prompt-Manager-nzbl), on
 * the built extension.
 *
 * Pick Element starts the Element picker on the site's tab. Escape on the page cancels it there: the
 * content script sends PICKER_CANCELLED, and the service worker, which forgets the pick's session, tells
 * every extension page that the pick ended, by the name the form gave it (ELEMENT_PICKER_CANCELLED
 * { tabId, pickId }). The form that named that pick ends "Picking...": Pick Element free again, its
 * spinner gone, no error, the address and the name typed kept. Before, nothing told it: it stayed on
 * "Picking..." with a turning spinner until Cancel, which dropped the fields typed. Pick Element then
 * picks again, and the element clicked comes back.
 *
 * The pick is a real one, as in custom-site-picked-elsewhere.spec.ts: Pick Element asks Chrome for the
 * site's origin (allowed ahead of time with `allowSiteAccessWhenAsked`), the service worker injects the
 * content script and starts the picker, Escape is pressed on the site's page.
 *
 * The form given up while the picker is on the page, with Cancel or as Settings is left for another
 * Section, ends its pick: the picker closes on the page (STOP_ELEMENT_PICKER naming the pick), and a form
 * opened again picks afresh. Before, the picker stayed on the page, and the element clicked was dropped
 * with no word.
 *
 * A click on a sensitive site gives the form no element, the picker closing with its own warning, and ends
 * "Picking..." as well. One on the page's bare body gives the form `body` (My-Prompt-Manager-je37): before,
 * it had no selector, and the form got nothing.
 *
 * The action popup whose form is given up while Chrome asks for the site opens no picker window once Chrome
 * has the answer, and stays open.
 *
 * A key held on Cancel while the picker starts closes nothing once it has: Cancel waits, and a Space let go
 * then, or an Enter's repeat, would press it, the fields typed gone with the form.
 *
 * In a side panel 320 x 700 and the picker window of the action popup (popup.html?picker=true,
 * 400 x 500), light and dark; the rest, where nothing drawn differs with the theme, in light alone. Screenshots in
 * CUSTOM_SITE_PICK_CANCELLED_SCREENSHOTS
 * (test-results/custom-site-pick-cancelled when unset): picking-<surface>-<theme>.png and
 * cancelled-<surface>-<theme>.png.
 */
import type { BrowserContext, Page, Worker } from '@playwright/test';

import { DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { allowSiteAccessWhenAsked } from '../fixtures/site-access';
import { seedLibrary } from '../utils/storage';

const SCREENSHOT_DIR = process.env.CUSTOM_SITE_PICK_CANCELLED_SCREENSHOTS ?? 'test-results/custom-site-pick-cancelled';

/** The site Pick Element picks on: no Platform, so "Add a custom site" is open on it */
const SITE_URL = 'https://chat.example.com/';
const SITE_ORIGIN = 'https://chat.example.com/*';
const SITE_HOSTNAME = 'chat.example.com';

/** The name the user types for the site */
const SITE_NAME = 'Team chat';

/** A side panel at its narrowest, 320 px; the picker window of the action popup, which a pick reaches in popup mode, at the popup's 400 px */
const SURFACES = {
  sidepanel: { width: 320, height: 700 },
  popup: { width: 400, height: 500 }
} as const;

type Surface = keyof typeof SURFACES;
type Theme = 'light' | 'dark';

const resolveBackgroundWorker = async (context: BrowserContext): Promise<Worker> => {
  const [existingWorker] = context.serviceWorkers();
  if (existingWorker) {
    return existingWorker;
  }
  return context.waitForEvent('serviceworker', {
    predicate: (candidate) => candidate.url().startsWith('chrome-extension://')
  });
};

/**
 * Opens the site in a tab of its own: a page with a textarea, served by the test. Opened after the
 * test's page, it is the active tab of the window, the one Pick Element picks on in the side panel
 */
const openTheSite = async (context: BrowserContext): Promise<Page> => {
  await context.route(`${SITE_URL}**`, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!DOCTYPE html><html><head><title>Chat Example</title></head><body><main><textarea id="notes" rows="6" cols="40"></textarea></main></body></html>'
    });
  });
  const site = await context.newPage();
  await site.goto(SITE_URL);
  return site;
};

/** The surface on Settings, its theme drawn: the side panel for the active tab, the picker window for the site's tab */
const openSettings = async (page: Page, background: Worker, extensionId: string, surface: Surface, theme: Theme) => {
  await page.setViewportSize(SURFACES[surface]);
  if (surface === 'sidepanel') {
    await page.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
    await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
    await page.getByTestId('tab-settings').click();
    return;
  }
  // As the service worker opens it (handleOpenPickerWindow): on Settings, for the site's tab
  const siteTabId = await background.evaluate(async (url) => (await chrome.tabs.query({ url: `${url}*` }))[0]?.id, SITE_URL);
  expect(siteTabId, 'the tab of the site').toEqual(expect.any(Number));
  const params = new URLSearchParams({ picker: 'true', originalUrl: SITE_URL, originalHostname: SITE_HOSTNAME, originalTabId: String(siteTabId) });
  await page.goto(`chrome-extension://${extensionId}/src/popup.html?${params.toString()}`);
  await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
};

/** The picker sessions the service worker holds (chrome.storage.session, one key per tab) */
const pickerSessionKeys = async (background: Worker): Promise<string[]> =>
  background.evaluate(async () => Object.keys(await chrome.storage.session.get(null)).filter((key) => key.startsWith('pickerSession:')));

test.describe('Add a custom site: a pick cancelled on the page', () => {
  for (const theme of ['light', 'dark'] as const) {
    for (const surface of ['sidepanel', 'popup'] as const) {
      test(`Escape on the page ends Picking..., Pick Element free again with no error, the fields typed kept (${surface}, ${theme})`, async ({ context, page, storage, extensionId }) => {
        await seedLibrary(storage, {
          settings: { ...DEFAULT_SETTINGS, theme, interfaceMode: surface === 'sidepanel' ? 'sidepanel' : 'popup' }
        });
        // Chrome's prompt for the site, which Playwright cannot answer, allowed ahead of time
        await allowSiteAccessWhenAsked(context, extensionId, [SITE_ORIGIN]);
        const background = await resolveBackgroundWorker(context);
        const site = await openTheSite(context);
        await openSettings(page, background, extensionId, surface, theme);

        const section = page.getByRole('region', { name: 'AI sites' });
        await section.getByRole('button', { name: /Add a custom site/ }).click();
        await section.getByRole('button', { name: /Manual Configuration/ }).click();
        const url = section.getByLabel('Website URL *');
        await expect(url).toHaveValue(SITE_URL);
        const name = section.getByLabel('Display Name');
        await name.fill(SITE_NAME);

        await section.getByRole('button', { name: 'Pick Element', exact: true }).click();
        const picking = section.getByRole('button', { name: 'Picking...', exact: true });
        await expect(picking).toBeVisible();
        const overlay = site.locator('#mpm-element-picker-overlay');
        await expect(overlay).toHaveCount(1, { timeout: 15_000 });
        await expect.poll(() => pickerSessionKeys(background), { message: 'the pick held by the service worker' }).toHaveLength(1);
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/picking-${surface}-${theme}.png` });

        // Escape on the site's page: the picker ends there
        await site.bringToFront();
        await site.keyboard.press('Escape');
        await expect(overlay).toHaveCount(0);

        // The form that started the pick is told: Pick Element is free again, with no error
        await page.bringToFront();
        await expect(picking).toHaveCount(0);
        const pickElement = section.getByRole('button', { name: 'Pick Element', exact: true });
        await expect(pickElement).toBeVisible();
        await expect(pickElement).not.toHaveAttribute('aria-disabled');
        await expect(pickElement).not.toHaveCSS('cursor', 'wait');
        await expect(pickElement.locator('.animate-spin')).toHaveCount(0);
        await expect(section.getByRole('alert')).toHaveCount(0);
        await expect(url).toHaveValue(SITE_URL);
        await expect(name).toHaveValue(SITE_NAME);
        expect(await pickerSessionKeys(background), 'no pick left in the service worker').toEqual([]);
        await page.mouse.move(0, 0);
        await page.screenshot({ path: `${SCREENSHOT_DIR}/cancelled-${surface}-${theme}.png` });

        // Pick Element picks again, and the element clicked comes back. The site is the active tab again:
        // brought to the front, the test's page had taken its place, which a real side panel never does
        await site.bringToFront();
        await pickElement.click();
        await expect(picking).toBeVisible();
        await expect(overlay).toHaveCount(1, { timeout: 15_000 });
        await site.bringToFront();
        const box = await site.locator('#notes').boundingBox();
        expect(box, 'the textarea').not.toBeNull();
        if (!box) {
          return;
        }
        await site.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await site.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await page.bringToFront();
        await expect(section.getByRole('combobox', { name: 'Placement' })).toBeVisible();
        await expect(pickElement).toBeVisible();
        await expect(section.getByRole('alert')).toHaveCount(0);
      });
    }
  }
});

test.describe('Add a custom site: the form given up while the picker is on the page', () => {
  for (const [way, surface] of [['Cancel', 'sidepanel'], ['Cancel', 'popup'], ['Settings left', 'sidepanel'], ['Settings left', 'popup']] as const) {
    test(`${way}: the picker closes on the page, and a form opened again picks afresh (${surface})`, async ({ context, page, storage, extensionId }) => {
      await seedLibrary(storage, {
        settings: { ...DEFAULT_SETTINGS, theme: 'light', interfaceMode: surface === 'sidepanel' ? 'sidepanel' : 'popup' }
      });
      await allowSiteAccessWhenAsked(context, extensionId, [SITE_ORIGIN]);
      const background = await resolveBackgroundWorker(context);
      const site = await openTheSite(context);
      await openSettings(page, background, extensionId, surface, 'light');
      const section = page.getByRole('region', { name: 'AI sites' });
      const overlay = site.locator('#mpm-element-picker-overlay');
      const pickAnElement = async () => {
        await section.getByRole('button', { name: /Add a custom site/ }).click();
        await section.getByRole('button', { name: /Manual Configuration/ }).click();
        await section.getByRole('button', { name: 'Pick Element', exact: true }).click();
        await expect(overlay).toHaveCount(1, { timeout: 15_000 });
        await expect.poll(() => pickerSessionKeys(background), { message: 'the pick held by the service worker' }).toHaveLength(1);
      };
      await pickAnElement();

      if (way === 'Cancel') {
        await section.getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(section.getByLabel('Website URL *')).toHaveCount(0);
      } else {
        await page.getByTestId('tab-library').click();
        await expect(section).toHaveCount(0);
      }

      await expect(overlay).toHaveCount(0);
      await expect.poll(() => pickerSessionKeys(background), { message: 'no pick left in the service worker' }).toEqual([]);

      if (way === 'Settings left') {
        await page.getByTestId('tab-settings').click();
      }
      await pickAnElement();
      await site.bringToFront();
      const box = await site.locator('#notes').boundingBox();
      expect(box, 'the textarea').not.toBeNull();
      if (!box) {
        return;
      }
      await site.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await site.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.bringToFront();
      await expect(section.getByRole('combobox', { name: 'Placement' })).toBeVisible();
    });
  }
});

test.describe('Add a custom site: a click on no element of the page', () => {
  for (const [where, siteUrl, outcome] of [
    ['on a sensitive site', 'https://chat.example.gov/', 'gives the form no element'],
    ["on the page's bare body", SITE_URL, 'gives the form the body']
  ] as const) {
    test(`${where} ${outcome} and ends Picking..., with no error, the fields typed kept`, async ({ context, page, storage, extensionId }) => {
      await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, theme: 'light', interfaceMode: 'sidepanel' } });
      await allowSiteAccessWhenAsked(context, extensionId, [`${siteUrl}*`]);
      const background = await resolveBackgroundWorker(context);
      await context.route(`${siteUrl}**`, async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<!DOCTYPE html><html><head><title>Chat Example</title></head><body style="margin: 0; min-height: 100vh"><textarea id="notes" rows="6" cols="40"></textarea></body></html>'
        });
      });
      const site = await context.newPage();
      await site.goto(siteUrl);
      await openSettings(page, background, extensionId, 'sidepanel', 'light');
      const section = page.getByRole('region', { name: 'AI sites' });
      await section.getByRole('button', { name: /Add a custom site/ }).click();
      await section.getByRole('button', { name: /Manual Configuration/ }).click();
      const name = section.getByLabel('Display Name');
      await name.fill(SITE_NAME);
      await section.getByRole('button', { name: 'Pick Element', exact: true }).click();
      const overlay = site.locator('#mpm-element-picker-overlay');
      await expect(overlay).toHaveCount(1, { timeout: 15_000 });
      await expect.poll(() => pickerSessionKeys(background), { message: 'the pick held by the service worker' }).toHaveLength(1);

      await site.bringToFront();
      const onBody = siteUrl === SITE_URL;
      const at = onBody ? { x: 600, y: 400 } : { x: 60, y: 40 };
      await site.mouse.move(at.x, at.y);
      if (!onBody) {
        // The page puts something else under the pointer: the first click ends the picker all the same
        await site.evaluate(() => { document.body.append(Object.assign(document.createElement('div'), { style: 'position: fixed; inset: 0' })); });
      }
      await site.mouse.down();
      await site.mouse.up();
      await expect(overlay).toHaveCount(0);
      if (!onBody) {
        await expect(site.locator('#mpm-security-warning')).toContainText('You are on a sensitive website');
      }

      await page.bringToFront();
      await expect(section.getByRole('button', { name: 'Picking...', exact: true })).toHaveCount(0);
      await expect(section.getByRole('button', { name: 'Pick Element', exact: true })).toBeVisible();
      await expect(section.getByRole('alert')).toHaveCount(0);
      await expect(section.getByRole('combobox', { name: 'Placement' })).toHaveCount(onBody ? 1 : 0);
      await expect(name).toHaveValue(SITE_NAME);
      expect(await pickerSessionKeys(background), 'no pick left in the service worker').toEqual([]);

      if (onBody) {
        await section.getByRole('button', { name: 'Add Site', exact: true }).click();
        await expect.poll(async () => (await storage.get<{ promptLibrarySettings?: { customSites?: Array<{ positioning?: { selector?: string } }> } }>('promptLibrarySettings'))
          .promptLibrarySettings?.customSites?.[0]?.positioning?.selector).toBe('body');
      }
    });
  }
});

test.describe('Add a custom site: the action popup while Chrome asks for the site', () => {
  for (const [form, opens] of [['Settings left', false], ['the form still there', true]] as const) {
    test(`${form}: the site granted ${opens ? 'opens the picker window' : 'opens no picker window, and the popup stays'}`, async ({ context, page, storage, extensionId }) => {
      await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, theme: 'light', interfaceMode: 'popup' } });
      await allowSiteAccessWhenAsked(context, extensionId, [SITE_ORIGIN]);
      // The windows the service worker opens, noted, not opened: Playwright attaches to one as it opens, and
      // its page then has no chrome.storage, which a window no debugger attaches to has
      const background = await resolveBackgroundWorker(context);
      await background.evaluate(() => {
        const opened: string[] = [];
        Object.assign(globalThis, { __opened: opened });
        Object.assign(chrome.windows, { create: ({ url }: { url: string }) => {
          opened.push(new URL(url).searchParams.get('originalUrl') ?? '');
          return Promise.resolve({ id: 1_000_000 });
        } });
      });
      const pickerWindows = () => background.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened);
      await openTheSite(context);
      await page.setViewportSize(SURFACES.popup);
      await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
      // The answer to Chrome's prompt, held until the test gives it; the popup's own close, noted
      await page.evaluate(() => {
        const ask = chrome.permissions.request.bind(chrome.permissions);
        const given = new Promise<void>((resolve) => { Object.assign(window, { __answer: resolve }); });
        Object.assign(chrome.permissions, { request: async (permissions: chrome.permissions.Permissions) => {
          const granted = await ask(permissions);
          Object.assign(window, { __asked: true });
          await given;
          return granted;
        } });
        Object.assign(window, { close: () => { Object.assign(window, { __closed: true }); } });
      });
      const noted = () => page.evaluate(() => {
        const { __asked: asked = false, __closed: closed = false } = window as unknown as { __asked?: boolean; __closed?: boolean };
        return { asked, closed };
      });
      await page.getByTestId('tab-settings').click();
      const section = page.getByRole('region', { name: 'AI sites' });
      await section.getByRole('button', { name: /Add a custom site/ }).click();
      await section.getByRole('button', { name: /Manual Configuration/ }).click();
      await section.getByRole('button', { name: 'Pick Element', exact: true }).click();
      await expect.poll(noted).toEqual({ asked: true, closed: false });

      if (!opens) {
        await page.getByTestId('tab-library').click();
        await expect(section).toHaveCount(0);
      }
      await page.evaluate(() => { (window as unknown as { __answer: () => void }).__answer(); });

      if (opens) {
        await expect.poll(noted).toEqual({ asked: true, closed: true });
        expect(await pickerWindows(), 'the picker window, for the site').toEqual([SITE_URL]);
      } else {
        // The time a picker window takes to be asked for, and more
        await page.waitForTimeout(2_000);
        expect(await pickerWindows(), 'picker windows').toEqual([]);
        expect(await noted()).toEqual({ asked: true, closed: false });
      }
    });
  }
});

test.describe('Add a custom site: a key held on Cancel while the picker starts', () => {
  for (const held of [' ', 'Enter'] as const) {
    test(`${held === ' ' ? 'Space' : 'Enter'} held through the wait closes nothing, the fields kept; a fresh press closes the form`, async ({ context, page, storage, extensionId, extensionErrors }) => {
      extensionErrors.allow('Failed to start element picker', "the test answers no to Chrome's permission prompt, so the start of the picker ends");
      await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, theme: 'light', interfaceMode: 'sidepanel' } });
      const background = await resolveBackgroundWorker(context);
      await openTheSite(context);
      await openSettings(page, background, extensionId, 'sidepanel', 'light');
      // Chrome's prompt waits for the person, until the test refuses it: the picker's start lasts as long
      await page.evaluate(() => {
        const answered = new Promise<boolean>((resolve) => { Object.assign(window, { __refuse: () => { resolve(false); } }); });
        Object.assign(chrome.permissions, { request: () => answered });
      });
      const section = page.getByRole('region', { name: 'AI sites' });
      await section.getByRole('button', { name: /Add a custom site/ }).click();
      await section.getByRole('button', { name: /Manual Configuration/ }).click();
      const name = section.getByLabel('Display Name');
      await name.fill(SITE_NAME);
      await section.getByRole('button', { name: 'Pick Element', exact: true }).click();
      const cancel = section.getByRole('button', { name: 'Cancel', exact: true });
      await expect(cancel).toHaveAttribute('aria-disabled', 'true');
      await page.bringToFront();
      await cancel.focus();
      await page.keyboard.down(held);

      await page.evaluate(() => { (window as unknown as { __refuse: () => void }).__refuse(); });
      await expect(cancel).not.toHaveAttribute('aria-disabled');
      // The key's auto-repeat, then the key let go
      await page.keyboard.down(held);
      await page.keyboard.up(held);

      await expect(cancel).toBeFocused();
      await expect(name).toHaveValue(SITE_NAME);

      await page.keyboard.press(held);
      await expect(name).toHaveCount(0);
      await expect(section.getByRole('button', { name: /Add a custom site/ })).toBeFocused();
    });
  }
});
