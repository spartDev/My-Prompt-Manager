/**
 * E2E: a Custom site served over http (My-Prompt-Manager-v3hk)
 *
 * Chrome grants a host permission per scheme, and the service worker injects the content script
 * only into a page whose own origin is granted. The form and the configuration import used to ask
 * for https://<host>/* alone, so an http page of the site never got its Prompts button: only the
 * click on the toolbar icon added it, through activeTab, which My-Prompt-Manager-79h7 drops.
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
 *   takes more than the 5 s of user activation to answer, and the service worker's own re-request
 *   after REQUEST_PERMISSION needs that activation (review round 1).
 *
 * Light and dark screenshots of the http page with its Prompts button: test-results/custom-site-http/.
 */

import type { BrowserContext, Page, Worker } from '@playwright/test';

import type { CustomSite } from '../../../src/types';
import { CUSTOM_SITE_EXTENSION_PATH, CUSTOM_SITE_HOSTNAME } from '../fixtures/custom-site-build';
import { expect, test, waitForBackgroundTarget } from '../fixtures/extension';
import { allowSiteAccessWhenAsked } from '../fixtures/site-access';
import { fillAddress } from '../utils/customSiteAddress';
import { CLOCK_TOLERANCE_MS } from '../utils/pageClock';
import { seedLibrary } from '../utils/storage';

const SCREENSHOT_DIR = 'test-results/custom-site-http';
const ICON = '.prompt-library-icon-base';
const HTTP_URL = `http://${CUSTOM_SITE_HOSTNAME}:3000/chat`;
const HTTP_ORIGIN = `http://${CUSTOM_SITE_HOSTNAME}/*`;
const HTTPS_ORIGIN = `https://${CUSTOM_SITE_HOSTNAME}/*`;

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

/** The site's origins the extension holds, read in the service worker so no evaluation touches the Settings page */
const grantedOrigins = async (worker: Worker): Promise<string[]> =>
  (await worker.evaluate(() => chrome.permissions.getAll())).origins?.filter((origin) => origin.includes('custom-site.example')).sort() ?? [];

test.describe('A Custom site served over http', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`added by its http address, its page gets the Prompts button on load, with no click (${theme})`, async ({ context, storage, extensionId }) => {
      await seedLibrary(storage, { settings: { theme } });
      await serveSite(context, theme);
      await allowSiteAccessWhenAsked(context, extensionId, [HTTPS_ORIGIN, HTTP_ORIGIN]);
      const worker = (await waitForBackgroundTarget(context)) as Worker;

      const { section } = await openSiteSettings(context, extensionId);
      await section.getByRole('button', { name: /Add a custom site/ }).click();
      await section.getByRole('button', { name: /Manual Configuration/ }).click();
      await fillAddress(section.getByLabel('Website URL *'), HTTP_URL);
      await section.getByLabel('Display Name').fill('Local chat');
      await section.getByRole('button', { name: 'Add Site', exact: true }).click();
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
    await section.getByRole('button', { name: /Import Configuration/ }).click();
    await section.getByLabel('Encoded configuration string').fill(LOCAL_CHAT_CODE);
    await section.getByRole('button', { name: 'Preview Configuration' }).click();
    const preview = settings.getByRole('dialog');
    await preview.getByRole('button', { name: 'Import Configuration' }).click();
    await expect(preview).toHaveCount(0);
    await expect(section.getByRole('switch', { name: 'Local chat' })).toBeChecked();
    await expect(section.getByText(CUSTOM_SITE_HOSTNAME)).toBeVisible();

    const target = await openHttpPage(context);
    await expect(target.locator(ICON)).toHaveCount(1);

    // A code names no scheme: Chrome was asked for both, in the one prompt
    expect(await grantedOrigins(worker)).toEqual([HTTP_ORIGIN, HTTPS_ORIGIN]);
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

    for (const answerDelayMs of [0, 8000]) {
      test(`turning its switch on with its http page open asks for that origin, and the page gets the Prompts button with no reload, Chrome answering ${answerDelayMs === 0 ? 'at once' : `${String(answerDelayMs / 1000)} s after the click`}`, async ({ context, storage, extensionId, extensionErrors }) => {
        test.slow();
        if (answerDelayMs > 5000) {
          extensionErrors.allow(
            'Permission request failed',
            "Chrome answers after the click's 5 s of user activation, so the service worker's own request for the origin is refused (asserted below)"
          );
        }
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
        const [answered] = await seenRequests(settings);
        expect(answered.answer).toBe(true);
        expect((answered.answeredAt ?? 0) - answered.requestedAt).toBeGreaterThanOrEqual(answerDelayMs - CLOCK_TOLERANCE_MS);
        if (answerDelayMs > 5000) {
          // The page had no user activation left when the answer came, so the service worker's own
          // re-request after REQUEST_PERMISSION could not pass: the button came from REQUEST_INJECTION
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
