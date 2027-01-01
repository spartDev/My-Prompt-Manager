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
 * has the answer, and stays open. Given up later, the window it asked for shows a moment and closes again: a
 * real window there, as Chrome hands over the popup's stop only once it has opened it.
 *
 * A key held on Cancel while the picker starts closes nothing once it has: Cancel waits, and a Space let go
 * then, or an Enter's repeat, would press it, the fields typed gone with the form.
 *
 * In a side panel 320 x 700 and the picker window of the action popup (popup.html?picker=true,
 * 400 x 500), in light alone, since nothing drawn differs with the theme. Screenshots in
 * CUSTOM_SITE_PICK_CANCELLED_SCREENSHOTS
 * (test-results/custom-site-pick-cancelled when unset): picking-<surface>-<theme>.png and
 * cancelled-<surface>-<theme>.png.
 */
import type { BrowserContext, Page, Worker } from '@playwright/test';

import { DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { allowSiteAccessWhenAsked } from '../fixtures/site-access';
import { seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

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
  for (const theme of ONE_THEME) {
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
      await expect(section.getByLabel('Website URL *')).toHaveValue(siteUrl);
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

test.describe('Add a custom site: Settings left in the action popup before the picker window opens', () => {
  /**
   * The popup's form with Pick Element pressed, the look at the site's permission held; what the popup asks for, and its
   * close, noted. A window the service worker asks Chrome for is noted, and opens when `windows` is real: on a blank
   * page, as Playwright attaches to a window as it opens, and a page of the extension it opens on has no chrome.storage
   */
  const pressPickElement = async (context: BrowserContext, page: Page, background: Worker, extensionId: string, windows: 'noted' | 'real' = 'noted') => {
    await background.evaluate((real) => {
      const opened: string[] = [];
      const create = chrome.windows.create.bind(chrome.windows);
      Object.assign(globalThis, { __opened: opened });
      Object.assign(chrome.windows, { create: (options: chrome.windows.CreateData) => {
        opened.push(String(options.url));
        return real ? create({ ...options, url: 'about:blank' }) : Promise.resolve({ id: 1_000_000 });
      } });
    }, windows === 'real');
    await openTheSite(context);
    await page.setViewportSize(SURFACES.popup);
    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
    await page.evaluate((origin) => {
      const contains = chrome.permissions.contains.bind(chrome.permissions);
      const request = chrome.permissions.request.bind(chrome.permissions);
      const send = chrome.runtime.sendMessage.bind(chrome.runtime) as (message: { type?: string }) => Promise<unknown>;
      const noted = { looked: 0, asked: 0, opening: 0, closed: 0 };
      const found = new Promise<void>((resolve) => { Object.assign(window, { __found: resolve, __noted: noted }); });
      Object.assign(chrome.permissions, {
        contains: async (permissions: chrome.permissions.Permissions) => {
          const held = await contains(permissions);
          if (permissions.origins?.includes(origin)) {
            noted.looked += 1;
            await found;
          }
          return held;
        },
        request: (permissions: chrome.permissions.Permissions) => {
          noted.asked += 1;
          return request(permissions);
        }
      });
      Object.assign(chrome.runtime, { sendMessage: (message: { type?: string }) => {
        noted.opening += message.type === 'OPEN_PICKER_WINDOW' ? 1 : 0;
        return send(message);
      } });
      Object.assign(window, { close: () => { noted.closed += 1; } });
    }, SITE_ORIGIN);
    await page.getByTestId('tab-settings').click();
    const section = page.getByRole('region', { name: 'AI sites' });
    await section.getByRole('button', { name: /Add a custom site/ }).click();
    await section.getByRole('button', { name: /Manual Configuration/ }).click();
    await section.getByRole('button', { name: 'Pick Element', exact: true }).click();
    await expect.poll(async () => (await popupNoted(page)).looked).toBe(1);
  };
  const popupNoted = (page: Page) =>
    page.evaluate(() => (window as unknown as { __noted: { looked: number; asked: number; opening: number; closed: number } }).__noted);
  const permissionFound = (page: Page) => page.evaluate(() => { (window as unknown as { __found: () => void }).__found(); });
  const windowsAskedFor = (background: Worker) => background.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened);
  const leaveSettings = async (page: Page) => {
    await page.getByTestId('tab-library').click();
    await expect(page.getByRole('region', { name: 'AI sites' })).toHaveCount(0);
  };

  test("while the site's permission is looked up: Chrome is asked nothing, and no window opens", async ({ context, page, storage, extensionId }) => {
    await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, theme: 'light', interfaceMode: 'popup' } });
    await allowSiteAccessWhenAsked(context, extensionId, [SITE_ORIGIN]);
    const background = await resolveBackgroundWorker(context);
    await pressPickElement(context, page, background, extensionId);

    await leaveSettings(page);
    await permissionFound(page);

    // The time a prompt and a picker window take to be asked for, and more
    await page.waitForTimeout(2_000);
    expect(await popupNoted(page)).toEqual({ looked: 1, asked: 0, opening: 0, closed: 0 });
    expect(await windowsAskedFor(background), 'picker windows').toEqual([]);
  });

  test('while the service worker opens the window: none opens, and the popup stays', async ({ context, page, storage, extensionId }) => {
    await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, theme: 'light', interfaceMode: 'popup' } });
    await allowSiteAccessWhenAsked(context, extensionId, [SITE_ORIGIN]);
    // Granted already, so nothing but the window itself waits below
    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
    expect(await page.evaluate((origin) => chrome.permissions.request({ origins: [origin] }), SITE_ORIGIN), 'the site granted').toBe(true);
    const background = await resolveBackgroundWorker(context);
    await pressPickElement(context, page, background, extensionId);
    // The service worker reads the site's tab before it asks Chrome for the window: held there
    await background.evaluate(() => {
      const get = chrome.tabs.get.bind(chrome.tabs);
      const released = new Promise<void>((resolve) => { Object.assign(globalThis, { __openTheWindow: resolve }); });
      Object.assign(chrome.tabs, { get: async (tabId: number) => {
        await released;
        return get(tabId);
      } });
    });
    await permissionFound(page);
    await expect.poll(async () => (await popupNoted(page)).opening, { message: 'the window under way' }).toBe(1);

    await leaveSettings(page);
    // The service worker has the word of the form gone, sent before this message
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_INTERFACE_MODE' }));
    await background.evaluate(() => { (globalThis as unknown as { __openTheWindow: () => void }).__openTheWindow(); });

    await page.waitForTimeout(2_000);
    expect(await windowsAskedFor(background), 'picker windows').toEqual([]);
    expect(await popupNoted(page)).toEqual({ looked: 1, asked: 0, opening: 1, closed: 0 });
  });

  // Chrome's own window: its order, the window opened before the popup's stop comes, is the one that left it open
  for (const moment of ['as the service worker records the window', 'once the service worker has answered'] as const) {
    test(`${moment}: the window closes again, and the popup stays`, async ({ context, page, storage, extensionId }) => {
      await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, theme: 'light', interfaceMode: 'popup' } });
      await allowSiteAccessWhenAsked(context, extensionId, [SITE_ORIGIN]);
      await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
      expect(await page.evaluate((origin) => chrome.permissions.request({ origins: [origin] }), SITE_ORIGIN), 'the site granted').toBe(true);
      const background = await resolveBackgroundWorker(context);
      await pressPickElement(context, page, background, extensionId, 'real');
      // The step the form is given up at, held there: the record in the service worker, or the answer in the popup
      const holder = moment === 'as the service worker records the window' ? background : page;
      if (holder === background) {
        await background.evaluate(() => {
          const set = chrome.storage.session.set.bind(chrome.storage.session) as (items: object) => Promise<void>;
          const released = new Promise<void>((resolve) => { Object.assign(globalThis, { __goOn: resolve, __held: false }); });
          Object.assign(chrome.storage.session, { set: async (items: object) => {
            if ('pickerWindow' in items) {
              Object.assign(globalThis, { __held: true });
              await released;
            }
            await set(items);
          } });
        });
      } else {
        await page.evaluate(() => {
          const send = chrome.runtime.sendMessage.bind(chrome.runtime) as (message: { type?: string }) => Promise<unknown>;
          const released = new Promise<void>((resolve) => { Object.assign(globalThis, { __goOn: resolve, __held: false }); });
          Object.assign(chrome.runtime, { sendMessage: async (message: { type?: string }) => {
            const answer = await send(message);
            if (message.type === 'OPEN_PICKER_WINDOW') {
              Object.assign(globalThis, { __held: true });
              await released;
            }
            return answer;
          } });
        });
      }
      const held = () => (globalThis as unknown as { __held: boolean }).__held;
      const goOn = () => { (globalThis as unknown as { __goOn: () => void }).__goOn(); };
      const pickerWindows = () => background.evaluate(async () => (await chrome.windows.getAll({ windowTypes: ['popup'] })).length);
      await permissionFound(page);
      await expect.poll(() => (holder === background ? background.evaluate(held) : page.evaluate(held)), { message: 'the step held' }).toBe(true);
      expect(await pickerWindows(), 'the picker window, open').toBe(1);

      await leaveSettings(page);
      // The service worker has the word of the form gone, sent before this message
      await page.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_INTERFACE_MODE' }));
      await (holder === background ? background.evaluate(goOn) : page.evaluate(goOn));

      await expect.poll(pickerWindows, { message: 'the picker windows left' }).toBe(0);
      expect(await background.evaluate(() => chrome.storage.session.get('pickerWindow'))).toEqual({});
      expect(await windowsAskedFor(background)).toHaveLength(1);
      expect(await popupNoted(page)).toEqual({ looked: 1, asked: 0, opening: 1, closed: 0 });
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
      await expect(section.getByLabel('Website URL *')).toHaveValue(SITE_URL);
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
