/**
 * E2E: a Custom site served over http (My-Prompt-Manager-v3hk)
 *
 * Chrome grants a host permission per scheme, and the service worker injects the content script
 * only into a page whose own origin is granted. The form and the configuration import used to ask
 * for https://<host>/* alone, so an http page of the site never got its Prompts button: only the
 * click on the toolbar icon added it, through activeTab, which My-Prompt-Manager-79h7 dropped.
 *
 * The page is served on port 3000, as a chat UI on localhost or a LAN host usually is: the grant of
 * http://<host>/*, every port, reaches it.
 *
 * Chrome's permission prompt is answered by allowSiteAccessWhenAsked (fixtures/site-access.ts):
 * both schemes of the host are allowed ahead of time, so the extension is granted exactly the
 * origins it asks for, as when a person clicks Allow, and none it does not ask for.
 *
 * - Added by its http address in the form: the extension asks for http://<host>/*, and the page,
 *   loaded afterwards, gets its Prompts button with no click.
 * - Added from a configuration code: a code names a hostname and no scheme, so the import asks for
 *   https and http, and the http page gets its Prompts button on load.
 * - A Custom site granted https only before this fix, its http page open: turning its switch on asks
 *   for that tab's origin while the click's user activation lasts, and the page gets its Prompts
 *   button with no reload, Chrome's answer coming at once or 8 s after the click. A person often
 *   takes more than the 5 s of user activation to answer, and the service worker, told of the grant,
 *   has none: it checks it and asks Chrome for nothing (My-Prompt-Manager-uyew).
 * - Added by its address or from a configuration code with its http page open, Chrome answering 8 s
 *   after the click and the service worker stopped meanwhile: the page gets its Prompts button with
 *   no reload, and the service worker logs no error (the extensionErrors guard of every test).
 * - The same with a site of its hostname added from the other surface while Chrome asks
 *   (My-Prompt-Manager-uml4): that one is kept, and the page gets its Prompts button if it is on, none if
 *   it is off. Replace & Import then replaces it, and the page gets the button.
 * - Added by an address with no scheme, read as https, with its http page open: Chrome is asked for https
 *   alone, and the page gets no Prompts button until the site's switch, turned off and on again, asks for
 *   http and Chrome grants it.
 * - A Custom site that is on, replaced from a configuration code while an alert() of its page is open,
 *   so the page runs no script: the import saves the site and closes its preview all the same, and the
 *   page gets its Prompts button once the alert is closed (My-Prompt-Manager-uyew, review round 1).
 *   The same for a site added by its address, and for one turned on: neither waits for the page.
 *
 * Light screenshots of the http page with its Prompts button: test-results/custom-site-http/.
 */

import type { BrowserContext, Dialog, Locator, Page, Worker } from '@playwright/test';

import type { CustomSite } from '../../../src/types';
import { CUSTOM_SITE_EXTENSION_PATH, CUSTOM_SITE_HOSTNAME } from '../fixtures/custom-site-build';
import { expect, test, waitForBackgroundTarget } from '../fixtures/extension';
import { allowSiteAccessWhenAsked } from '../fixtures/site-access';
import { fillAddress } from '../utils/customSiteAddress';
import { CLOCK_TOLERANCE_MS } from '../utils/pageClock';
import { seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOT_DIR = 'test-results/custom-site-http';
const ICON = '.prompt-library-icon-base';
const HTTP_URL = `http://${CUSTOM_SITE_HOSTNAME}:3000/chat`;
const HTTP_ORIGIN = `http://${CUSTOM_SITE_HOSTNAME}/*`;
const HTTPS_ORIGIN = `https://${CUSTOM_SITE_HOSTNAME}/*`;

/** Longer than the 5 s of user activation a click gives, as a person who reads Chrome's prompt often takes */
const LATE_ANSWER_MS = 8000;

/**
 * The configuration code of { hostname: 'custom-site.example', displayName: 'Local chat' }, as
 * ConfigurationEncoder.encode writes it. The import below shows that hostname in the new row.
 */
const LOCAL_CHAT_CODE =
  'N4IgbiBcIIwHQAYQBoQAsogMYFcDOALgPYC2AtHgJYECmcNAHgIYkAOANjSiAHaYAyRLE3YACLGiYFuWTACYAzABMA7HIAcCACwqYCLACMAZiq0gAvkA';

const pageBody = (theme: 'light' | 'dark') => /* html */ `
<!DOCTYPE html>
<html lang="en" class="${theme}">
  <head>
    <meta charset="utf-8" />
    <title>Local chat</title>
    <style>
      body { font-family: sans-serif; margin: 0; padding: 32px; background: #f6f7f9; color: #1f2933; }
      .dark body { background: #16181d; color: #e4e7eb; }
      .dark textarea { background: #1f2329; color: #e4e7eb; border-color: #3e4c59; }
      main { max-width: 640px; }
      textarea { display: block; width: 100%; box-sizing: border-box; min-height: 140px; padding: 12px; font: inherit; border: 1px solid #cbd2d9; border-radius: 8px; }
    </style>
  </head>
  <body>
    <main>
      <h1>Local chat</h1>
      <label for="message">Message</label>
      <textarea id="message"></textarea>
    </main>
  </body>
</html>
`;

/** Serves the site's pages, on port 3000 over http and on https, from the test: nothing goes to the network */
const serveSite = async (context: BrowserContext, theme: 'light' | 'dark' = 'light') => {
  for (const origin of [`http://${CUSTOM_SITE_HOSTNAME}:3000`, `https://${CUSTOM_SITE_HOSTNAME}`]) {
    await context.route(`${origin}/**`, async (route) => {
      if (route.request().resourceType() === 'document') {
        await route.fulfill({ status: 200, contentType: 'text/html', body: pageBody(theme) });
      } else {
        await route.abort();
      }
    });
  }
};

const openHttpPage = async (context: BrowserContext): Promise<Page> => {
  const target = await context.newPage();
  await target.setViewportSize({ width: 800, height: 600 });
  await target.goto(HTTP_URL);
  await expect(target.locator('#message')).toBeVisible();
  return target;
};

/** Opens an alert() of the page: until the test closes it, the page runs no script */
const openAlert = async (page: Page): Promise<Dialog> => {
  const opened = page.waitForEvent('dialog');
  await page.evaluate(() => { setTimeout(() => { alert('Still there?'); }, 0); });
  return opened;
};

/**
 * A chrome.permissions.request of the Settings page, as the page saw it. Its times are the page's own
 * `performance.now()`, the clock of its timers (tests/e2e/utils/pageClock.ts): a span of `Date.now()`
 * read 7936 ms around the wait of 8000 (My-Prompt-Manager-3n11)
 */
interface SeenRequest {
  origins: string[];
  /** navigator.userActivation.isActive when it was made: Chrome refuses a request without it */
  isActive: boolean;
  /**
   * When the last trusted click before it happened, 0 before any. Playwright's own calls into the page
   * lend it user activation too, so `isActive` alone would hold for a request made long after the click
   */
  clickedAt: number;
  requestedAt: number;
  answeredAt?: number;
  /** navigator.userActivation.isActive when the answer reached the page */
  isActiveAtAnswer?: boolean;
  answer?: boolean;
}

/**
 * Settings > AI sites, in the popup opened as a tab. With `answerDelayMs`, each answer of Chrome to
 * chrome.permissions.request reaches the page that long after the request, as when a person reads the
 * prompt before clicking Allow; each request is noted in `window.__seenRequests`.
 */
const openSiteSettings = async (context: BrowserContext, extensionId: string, answerDelayMs = 0) => {
  const settings = await context.newPage();
  await settings.setViewportSize({ width: 400, height: 600 });
  await settings.addInitScript((delay: number) => {
    const seen: SeenRequest[] = [];
    (window as unknown as { __seenRequests: SeenRequest[] }).__seenRequests = seen;
    let clickedAt = 0;
    window.addEventListener('click', (event) => {
      if (event.isTrusted) {
        clickedAt = performance.now();
      }
    }, true);
    const request = chrome.permissions.request.bind(chrome.permissions);
    Object.defineProperty(chrome.permissions, 'request', {
      configurable: true,
      value: async (permissions: chrome.permissions.Permissions) => {
        const entry: SeenRequest = { origins: permissions.origins ?? [], isActive: navigator.userActivation.isActive, clickedAt, requestedAt: performance.now() };
        seen.push(entry);
        const answer = await request(permissions);
        await new Promise((resolve) => { setTimeout(resolve, delay); });
        entry.answeredAt = performance.now();
        entry.isActiveAtAnswer = navigator.userActivation.isActive;
        entry.answer = answer;
        return answer;
      },
    });
  }, answerDelayMs);
  await settings.goto(`chrome-extension://${extensionId}/src/popup.html`);
  await settings.getByTestId('tab-settings').click();
  return { settings, section: settings.getByRole('region', { name: 'AI sites' }) };
};

const seenRequests = (settings: Page): Promise<SeenRequest[]> =>
  settings.evaluate(() => (window as unknown as { __seenRequests: SeenRequest[] }).__seenRequests);

/**
 * Presses Add Site for the http address, or Import Configuration for the code (Replace & Import for a site
 * already added): Chrome is asked for the site's permission
 */
const ADDS = {
  'by its http address': async (_settings: Page, section: Locator) => {
    await section.getByRole('button', { name: /Manual Configuration/ }).click();
    await fillAddress(section.getByLabel('Website URL *'), HTTP_URL);
    await section.getByLabel('Display Name').fill('Local chat');
    await section.getByRole('button', { name: 'Add Site', exact: true }).click();
  },
  'from a configuration code': async (settings: Page, section: Locator) => {
    await section.getByRole('button', { name: /Import Configuration/ }).click();
    await section.getByLabel('Encoded configuration string').fill(LOCAL_CHAT_CODE);
    await section.getByRole('button', { name: 'Preview Configuration' }).click();
    await settings.getByRole('dialog').getByRole('button', { name: /^(Import Configuration|Replace & Import)$/ }).click();
  },
} as const;

/**
 * Stops the extension's service worker, as Chrome does after 30 s with no event for it, and waits until
 * Chrome says it is stopped: the next message starts it again. Playwright keeps its Worker through both,
 * and tells no 'close', so the state is read over the DevTools protocol
 */
const stopServiceWorker = async (context: BrowserContext, extensionPage: Page) => {
  const cdp = await context.newCDPSession(extensionPage);
  const stopped = new Promise<void>((resolve) => {
    cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
      if (versions.some((version) => version.runningStatus === 'stopped')) {
        resolve();
      }
    });
  });
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await stopped;
  await cdp.detach();
};

/** The site's origins the extension holds, read in the service worker so no evaluation touches the Settings page */
const grantedOrigins = async (worker: Worker): Promise<string[]> =>
  (await worker.evaluate(() => chrome.permissions.getAll())).origins?.filter((origin) => origin.includes('custom-site.example')).sort() ?? [];

test.describe('A Custom site served over http', () => {
  for (const theme of ONE_THEME) {
    test(`added by its http address, its page gets the Prompts button on load, with no click (${theme})`, async ({ context, storage, extensionId }) => {
      await seedLibrary(storage, { settings: { theme } });
      await serveSite(context, theme);
      await allowSiteAccessWhenAsked(context, extensionId, [HTTPS_ORIGIN, HTTP_ORIGIN]);
      const worker = (await waitForBackgroundTarget(context)) as Worker;

      const { settings, section } = await openSiteSettings(context, extensionId);
      await section.getByRole('button', { name: /Add a custom site/ }).click();
      await ADDS['by its http address'](settings, section);
      await expect(section.getByRole('switch', { name: 'Local chat' })).toBeChecked();

      // The page, loaded after the add, with no click on the toolbar icon
      const target = await openHttpPage(context);
      const icon = target.locator(ICON);
      await expect(icon).toHaveCount(1);
      await expect(icon).toBeVisible();
      await target.mouse.move(0, 0);
      await target.screenshot({ path: `${SCREENSHOT_DIR}/form-http-page-${theme}.png`, animations: 'disabled' });

      // Chrome was asked for the address's own scheme, every port, and only for it
      expect(await grantedOrigins(worker)).toEqual([HTTP_ORIGIN]);
    });
  }

  test('added from a configuration code, its http page gets the Prompts button on load, with no click', async ({ context, storage, extensionId }) => {
    await seedLibrary(storage);
    await serveSite(context);
    await allowSiteAccessWhenAsked(context, extensionId, [HTTPS_ORIGIN, HTTP_ORIGIN]);
    const worker = (await waitForBackgroundTarget(context)) as Worker;

    const { settings, section } = await openSiteSettings(context, extensionId);
    await section.getByRole('button', { name: /Add a custom site/ }).click();
    await ADDS['from a configuration code'](settings, section);
    await expect(settings.getByRole('dialog')).toHaveCount(0);
    await expect(section.getByRole('switch', { name: 'Local chat' })).toBeChecked();
    await expect(section.getByText(CUSTOM_SITE_HOSTNAME)).toBeVisible();

    const target = await openHttpPage(context);
    await expect(target.locator(ICON)).toHaveCount(1);

    // A code names no scheme: Chrome was asked for both, in the one prompt
    expect(await grantedOrigins(worker)).toEqual([HTTP_ORIGIN, HTTPS_ORIGIN]);
  });

  for (const [how, add] of Object.entries(ADDS)) {
    test(`added ${how} with its http page open, the page gets the Prompts button with no reload, Chrome answering 8 s after the click and the service worker stopped meanwhile`, async ({ context, storage, extensionId }) => {
      test.slow();
      await seedLibrary(storage);
      await serveSite(context);
      await allowSiteAccessWhenAsked(context, extensionId, [HTTPS_ORIGIN, HTTP_ORIGIN]);

      const target = await openHttpPage(context);
      const { settings, section } = await openSiteSettings(context, extensionId, LATE_ANSWER_MS);
      await section.getByRole('button', { name: /Add a custom site/ }).click();
      await add(settings, section);
      await expect.poll(async () => (await seenRequests(settings)).length).toBe(1);
      await stopServiceWorker(context, settings);

      // Read on the site's page: a look at Settings meanwhile would lend it the user activation it has lost
      await expect(target.locator(ICON)).toHaveCount(1, { timeout: LATE_ANSWER_MS + 15_000 });
      const [answered] = await seenRequests(settings);
      expect(answered.answer).toBe(true);
      expect((answered.answeredAt ?? 0) - answered.requestedAt).toBeGreaterThanOrEqual(LATE_ANSWER_MS - CLOCK_TOLERANCE_MS);
      expect(answered.isActiveAtAnswer).toBe(false);
      await expect(section.getByRole('switch', { name: 'Local chat' })).toBeChecked();
    });
  }

  // The save refuses a site the other surface added while Chrome asked (My-Prompt-Manager-uml4), and the service
  // worker, told of the late grant, gives its open tabs the script if it is on (My-Prompt-Manager-uyew)
  for (const [how, add] of Object.entries(ADDS)) {
    for (const enabled of [true, false]) {
      test(`added ${how} with its http page open, Chrome answering 8 s after the click and the service worker stopped meanwhile, a site of its hostname added from the other surface first, ${enabled ? 'on: it is kept, and the page gets its Prompts button' : 'off: it is kept, and the page gets no Prompts button'}${how === 'from a configuration code' ? '; Replace & Import then gives the page the button of the site imported' : ''}`, async ({ context, storage, extensionId }) => {
        test.slow();
        await seedLibrary(storage);
        await serveSite(context);
        await allowSiteAccessWhenAsked(context, extensionId, [HTTPS_ORIGIN, HTTP_ORIGIN]);
        const storedSites = async () => (await storage.get<{ promptLibrarySettings: { customSites: CustomSite[] } }>('promptLibrarySettings')).promptLibrarySettings.customSites;

        const target = await openHttpPage(context);
        const icon = target.locator(ICON);
        const { settings, section } = await openSiteSettings(context, extensionId, LATE_ANSWER_MS);
        await section.getByRole('button', { name: /Add a custom site/ }).click();
        await add(settings, section);
        await expect.poll(async () => (await seenRequests(settings)).length).toBe(1);
        const theirs: CustomSite = { hostname: CUSTOM_SITE_HOSTNAME, displayName: 'Added meanwhile', enabled, dateAdded: 1_760_000_000_000 };
        await storage.seed({ promptLibrarySettings: { platformChoices: {}, customSites: [theirs] } });
        await stopServiceWorker(context, settings);

        // Read on the site's page until Chrome has answered: a look at Settings meanwhile would lend it the user
        // activation it has lost
        if (enabled) {
          await expect(icon).toHaveCount(1, { timeout: LATE_ANSWER_MS + 15_000 });
        } else {
          // Past the answer by longer than the page of a site that is on takes to get it
          await target.waitForTimeout(LATE_ANSWER_MS + 2000);
          await expect(icon).toHaveCount(0);
        }
        await expect(settings.getByText('A custom site for this hostname was added meanwhile. Nothing was saved.', { exact: true })).toBeVisible();
        const [answered] = await seenRequests(settings);
        expect((answered.answeredAt ?? 0) - answered.requestedAt).toBeGreaterThanOrEqual(LATE_ANSWER_MS - CLOCK_TOLERANCE_MS);
        expect(answered.isActiveAtAnswer).toBe(false);
        expect(await storedSites()).toEqual([theirs]);

        if (how === 'from a configuration code') {
          await settings.getByRole('dialog').getByRole('button', { name: 'Replace & Import', exact: true }).click();
          await expect(settings.getByRole('dialog')).toHaveCount(0, { timeout: LATE_ANSWER_MS + 15_000 });
          await expect(section.getByRole('switch', { name: 'Local chat' })).toBeChecked();
          await expect(section.getByRole('switch', { name: 'Added meanwhile' })).toHaveCount(0);
          await expect(icon).toHaveCount(1);
          expect(await storedSites()).toEqual([expect.objectContaining({ hostname: CUSTOM_SITE_HOSTNAME, displayName: 'Local chat', enabled: true })]);
        }
      });
    }
  }

  // The form reads an address with no scheme as https, so Chrome grants nothing for the site's http page. Its
  // switch turned on asks for the origins of its open tabs, which get the button once Chrome has granted them
  // (My-Prompt-Manager-v3hk)
  test('added by an address with no scheme with its http page open: Chrome is asked for https alone and the page gets no Prompts button, until its switch, turned off and on again, asks for http', async ({ context, storage, extensionId }) => {
    test.slow();
    await seedLibrary(storage);
    await serveSite(context);
    await allowSiteAccessWhenAsked(context, extensionId, [HTTPS_ORIGIN, HTTP_ORIGIN]);
    const worker = (await waitForBackgroundTarget(context)) as Worker;

    const target = await openHttpPage(context);
    const { section } = await openSiteSettings(context, extensionId);
    await section.getByRole('button', { name: /Add a custom site/ }).click();
    await section.getByRole('button', { name: /Manual Configuration/ }).click();
    await fillAddress(section.getByLabel('Website URL *'), `${CUSTOM_SITE_HOSTNAME}:3000`);
    await section.getByLabel('Display Name').fill('Local chat');
    await section.getByRole('button', { name: 'Add Site', exact: true }).click();
    const siteSwitch = section.getByRole('switch', { name: 'Local chat' });
    await expect(siteSwitch).toBeChecked();
    expect(await grantedOrigins(worker)).toEqual([HTTPS_ORIGIN]);
    // Longer than a page whose origin is granted takes to get it
    await target.waitForTimeout(2000);
    await expect(target.locator(ICON)).toHaveCount(0);

    await siteSwitch.click();
    await expect(siteSwitch).not.toBeChecked();
    await expect(siteSwitch).toBeEnabled();
    await siteSwitch.click();
    await expect(siteSwitch).toBeChecked();
    await expect(target.locator(ICON)).toHaveCount(1);
    expect(await grantedOrigins(worker)).toEqual([HTTP_ORIGIN, HTTPS_ORIGIN]);
  });

  test('replaced from a configuration code while an alert of its page is open: the import ends, and the page gets the Prompts button once the alert is closed', async ({ context, storage, extensionId }) => {
    await seedLibrary(storage);
    const before: CustomSite = { hostname: CUSTOM_SITE_HOSTNAME, displayName: 'Before the import', enabled: true, dateAdded: 1_760_000_000_000 };
    await storage.seed({ promptLibrarySettings: { platformChoices: {}, customSites: [before] } });
    await serveSite(context);
    await allowSiteAccessWhenAsked(context, extensionId, [HTTPS_ORIGIN, HTTP_ORIGIN]);

    const target = await openHttpPage(context);
    const alertOfThePage = await openAlert(target);

    const { settings, section } = await openSiteSettings(context, extensionId);
    await section.getByRole('button', { name: /Add a custom site/ }).click();
    await ADDS['from a configuration code'](settings, section);
    await expect(settings.getByRole('dialog')).toHaveCount(0);
    await expect(section.getByRole('switch', { name: 'Local chat' })).toBeChecked();
    await expect(section.getByRole('switch', { name: 'Before the import' })).toHaveCount(0);

    await alertOfThePage.dismiss();
    await expect(target.locator(ICON)).toHaveCount(1);
  });

  test('added by its http address while an alert of its page is open: the form closes on the site added, and the page gets the Prompts button once the alert is closed', async ({ context, storage, extensionId }) => {
    await seedLibrary(storage);
    await serveSite(context);
    await allowSiteAccessWhenAsked(context, extensionId, [HTTPS_ORIGIN, HTTP_ORIGIN]);

    const target = await openHttpPage(context);
    const alertOfThePage = await openAlert(target);

    const { settings, section } = await openSiteSettings(context, extensionId);
    await section.getByRole('button', { name: /Add a custom site/ }).click();
    await ADDS['by its http address'](settings, section);
    await expect(section.getByRole('switch', { name: 'Local chat' })).toBeChecked();
    await expect(section.getByLabel('Website URL *')).toHaveCount(0);

    await alertOfThePage.dismiss();
    await expect(target.locator(ICON)).toHaveCount(1);
  });

  test.describe('granted https only before this fix', () => {
    // The build whose manifest grants https://custom-site.example/*, as an earlier add did
    test.use({ extensionPath: CUSTOM_SITE_EXTENSION_PATH });

    const site: CustomSite = {
      hostname: CUSTOM_SITE_HOSTNAME,
      displayName: 'Local chat',
      enabled: true,
      dateAdded: 1_760_000_000_000,
    };

    test('turning its switch on while an alert of its http page is open: the switch is on, another site can be added, and the page gets the Prompts button once the alert is closed', async ({ context, storage, extensionId }) => {
      await seedLibrary(storage);
      await storage.seed({ promptLibrarySettings: { platformChoices: {}, customSites: [{ ...site, enabled: false }] } });
      await serveSite(context);
      await allowSiteAccessWhenAsked(context, extensionId, [HTTP_ORIGIN]);
      const worker = (await waitForBackgroundTarget(context)) as Worker;

      const target = await openHttpPage(context);
      const alertOfThePage = await openAlert(target);

      const { section } = await openSiteSettings(context, extensionId);
      const siteSwitch = section.getByRole('switch', { name: 'Local chat' });
      await expect(siteSwitch).not.toBeChecked();
      await siteSwitch.click();
      await expect(siteSwitch).toBeChecked();
      await expect.poll(() => grantedOrigins(worker)).toEqual([HTTP_ORIGIN, HTTPS_ORIGIN]);
      // The switch's request for the origin is over: the other controls that ask Chrome no longer wait for it
      await expect(section.getByRole('button', { name: /Add a custom site/ })).toBeEnabled();

      await alertOfThePage.dismiss();
      await expect(target.locator(ICON)).toHaveCount(1);
    });

    for (const answerDelayMs of [0, LATE_ANSWER_MS]) {
      test(`turning its switch on with its http page open asks for that origin, and the page gets the Prompts button with no reload, Chrome answering ${answerDelayMs === 0 ? 'at once' : `${String(answerDelayMs / 1000)} s after the click`}`, async ({ context, storage, extensionId }) => {
        test.slow();
        await seedLibrary(storage);
        await storage.seed({ promptLibrarySettings: { enabledSites: [], customSites: [site] } });
        await serveSite(context);
        await allowSiteAccessWhenAsked(context, extensionId, [HTTP_ORIGIN]);
        const worker = (await waitForBackgroundTarget(context)) as Worker;

        const target = await openHttpPage(context);
        const { settings, section } = await openSiteSettings(context, extensionId, answerDelayMs);
        expect(await grantedOrigins(worker)).toEqual([HTTPS_ORIGIN]);

        const siteSwitch = section.getByRole('switch', { name: 'Local chat' });
        await expect(siteSwitch).toBeChecked();
        await siteSwitch.click();
        await expect(siteSwitch).not.toBeChecked();
        await expect(siteSwitch).toBeEnabled();
        await siteSwitch.click();
        await expect(siteSwitch).toBeChecked();

        // Asked once, for the page's origin with every port, within the 5 s of user activation the click gives
        await expect.poll(async () => (await seenRequests(settings)).length).toBe(1);
        const [asked] = await seenRequests(settings);
        expect(asked.origins).toEqual([HTTP_ORIGIN]);
        expect(asked.isActive).toBe(true);
        expect(asked.clickedAt).toBeGreaterThan(0);
        expect(asked.requestedAt - asked.clickedAt).toBeLessThan(5000);

        // Granted, the open tab gets its Prompts button with no reload, however late the answer came
        await expect(target.locator(ICON)).toHaveCount(1, { timeout: answerDelayMs + 15_000 });
        // The button can come before the answer: the switch also asks for the script in the site's open tabs at once
        // (My-Prompt-Manager-qsy6), and Chrome holds the grant from the request here. Settings tells the service
        // worker once it has its answer: read there, as a look at Settings would lend it the user activation it lost
        await expect.poll(async () => (await storage.get<{ grantedPermissions?: string[] }>('grantedPermissions')).grantedPermissions ?? [], { timeout: answerDelayMs + 15_000 }).toContain(HTTP_ORIGIN);
        const [answered] = await seenRequests(settings);
        expect(answered.answer).toBe(true);
        expect((answered.answeredAt ?? 0) - answered.requestedAt).toBeGreaterThanOrEqual(answerDelayMs - CLOCK_TOLERANCE_MS);
        if (answerDelayMs === LATE_ANSWER_MS) {
          // The page had no user activation left when the answer came, so no request for the origin could
          // pass then: the service worker checked the grant, and logged no error (the extensionErrors guard)
          expect(answered.isActiveAtAnswer).toBe(false);
        }
        expect(await grantedOrigins(worker)).toEqual([HTTP_ORIGIN, HTTPS_ORIGIN]);

        // And on the next load of the page
        await target.reload();
        await expect(target.locator('#message')).toBeVisible();
        await expect(target.locator(ICON)).toHaveCount(1);
      });
    }
  });
});
