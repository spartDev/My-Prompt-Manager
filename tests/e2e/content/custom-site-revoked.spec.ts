/**
 * E2E: Chrome takes back the access to a Custom site while its pages are open, then gives it again
 * (My-Prompt-Manager-1k9a), on dist/ as built.
 *
 * The user takes it back in chrome://extensions or in Chrome's site access menu, with no word to the
 * extension but chrome.permissions.onRemoved. Chrome leaves the content script in the page: before, the
 * Prompts button, the Prompt selector and // went on there until a reload, and after it the page had none
 * until the next one, the access given back or not.
 *
 * Chrome's prompt is answered ahead of time (fixtures/site-access.ts), so the extension holds each origin as an
 * optional host permission, as after the user's Allow. chrome.permissions.remove then takes it back; the
 * service worker hears it as it hears chrome://extensions, which another test uses.
 *
 * - Revoked over https with the Prompt selector open over a draft, the service worker stopped: the page stops,
 *   its draft as it was, and a // stays where it is typed. The site's http page and a Platform go on. Granted
 *   again, the page has its Prompts button back beside the element picked, with no reload, and a Prompt goes in
 *   the draft. The site is stored as before throughout. In light, screenshots in test-results/custom-site-revoked/.
 * - Revoked right after an Insertion: the Prompt stays in the draft.
 * - The site's switch off, or turned on meanwhile: nothing starts until the site is both on and granted.
 * - The site removed from the Site settings while revoked, then added again: its page gets the Prompts button.
 * - "On all sites" taken back at once: the pages of two sites stop, a Platform goes on.
 */
import type { BrowserContext, Page } from '@playwright/test';

import { type CustomSite, DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { insertionPill } from '../fixtures/insertion-flow';
import { openPlatform, promptRow, promptSelector, promptsButton } from '../fixtures/platform-pages';
import { allowSiteAccessWhenAsked } from '../fixtures/site-access';
import { stopServiceWorker } from '../utils/serviceWorker';
import { createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOT_DIR = 'test-results/custom-site-revoked';
const ICON = '.prompt-library-icon-base';
const HTTPS = { url: 'https://notes.example.com/chat', origin: 'https://notes.example.com/*' };
const HTTP = { url: 'http://notes.example.com:3000/chat', origin: 'http://notes.example.com/*' };
const OTHER = { url: 'https://chat.example.com/', origin: 'https://chat.example.com/*' };
const ALL_SITES = ['https://*/*', 'http://*/*'];

const DRAFT = '  A draft of mine,\n  on two lines ';
const PROMPT = createPromptSeed({ id: 'summary', title: 'Summarize', content: 'Summarize this thread.', category: DEFAULT_CATEGORY });

/** The user picked the Send button for the Prompts button */
const NOTES: CustomSite = {
  hostname: 'notes.example.com', displayName: 'Team notes', enabled: true, dateAdded: 1_760_000_000_000,
  positioning: { mode: 'custom', selector: '#send', placement: 'before' }
};
const CHAT: CustomSite = { ...NOTES, hostname: 'chat.example.com', displayName: 'Chat' };

const pageBody = (theme: 'light' | 'dark') => /* html */ `<!DOCTYPE html>
<html lang="en" class="${theme}">
  <head>
    <title>Team notes</title>
    <style>
      body { font-family: sans-serif; margin: 0; padding: 32px; background: #f6f7f9; color: #1f2933; }
      .dark body, .dark textarea { background: #16181d; color: #e4e7eb; }
      textarea { display: block; width: 100%; box-sizing: border-box; min-height: 140px; margin-bottom: 12px; padding: 12px; font: inherit; border: 1px solid #cbd2d9; border-radius: 8px; }
    </style>
  </head>
  <body><h1>Team notes</h1><textarea id="notes" aria-label="Message"></textarea><button id="send" type="button">Send</button></body>
</html>`;

const settingsWith = (...customSites: CustomSite[]) => ({ platformChoices: {}, customSites, debugMode: false });
const saveSites = (storage: ExtensionStorage, ...customSites: CustomSite[]) => storage.seed({ promptLibrarySettings: settingsWith(...customSites) });

const grant = async (extensionPage: Page, ...origins: string[]): Promise<void> => {
  expect(await extensionPage.evaluate((asked) => chrome.permissions.request({ origins: asked }), origins), 'Chrome grants the origins').toBe(true);
};
const revoke = async (extensionPage: Page, ...origins: string[]): Promise<void> => {
  expect(await extensionPage.evaluate((given) => chrome.permissions.remove({ origins: given }), origins), 'Chrome takes the origins back').toBe(true);
};

/** Opens a page and marks it: a reload would lose the mark */
const openPage = async (context: BrowserContext, url: string): Promise<Page> => {
  const site = await context.newPage();
  await site.setViewportSize({ width: 800, height: 420 });
  await site.goto(url);
  await site.evaluate(() => { document.body.dataset.opened = 'once'; });
  return site;
};
const isAsOpened = (site: Page) => expect(site.locator('body')).toHaveAttribute('data-opened', 'once');

const field = (site: Page) => site.locator('#notes');
const typeAtEnd = async (site: Page, text: string): Promise<void> => {
  await site.bringToFront();
  await field(site).press('ControlOrMeta+End');
  await site.keyboard.type(text);
};
/** // opens the Prompt selector, and leaves the field; Escape closes it */
const expectSlashesOpen = async (site: Page): Promise<void> => {
  await typeAtEnd(site, ' //');
  await expect(promptSelector(site)).toBeVisible();
  await site.keyboard.press('Escape');
  await expect(promptSelector(site)).toBeHidden();
};
/** Nothing of the extension is left: no Prompts button, no Prompt selector, and // stays */
const expectStopped = async (site: Page): Promise<void> => {
  await expect(site.locator(ICON)).toHaveCount(0);
  await expect(site.locator('#mpm-prompt-selector')).toHaveCount(0);
  const before = await field(site).inputValue();
  await typeAtEnd(site, ' //');
  await site.waitForTimeout(400);
  await expect(field(site)).toHaveValue(`${before} //`);
  await expect(site.locator('#mpm-prompt-selector')).toHaveCount(0);
  await field(site).fill(before);
};

test.describe('A Custom site Chrome takes the access back from, its page open', () => {
  let theme: 'light' | 'dark' = 'light';

  /** The Library, the site as added, its access given, and a page of the extension */
  const start = async (context: BrowserContext, page: Page, storage: ExtensionStorage, extensionId: string, origins: string[], ...sites: CustomSite[]): Promise<void> => {
    await seedLibrary(storage, { prompts: [PROMPT], settings: { ...DEFAULT_SETTINGS, theme } });
    await saveSites(storage, ...sites);
    await context.route(/^https?:\/\/(?:notes|chat)\.example\.com(?::3000)?\//, (route) => route.fulfill({ contentType: 'text/html', body: pageBody(theme) }));
    await allowSiteAccessWhenAsked(context, extensionId, origins);
    await page.goto(`chrome-extension://${extensionId}/src/analytics.html`);
    await grant(page, ...origins);
  };

  test.beforeEach(() => { theme = 'light'; });

  for (const shown of ONE_THEME) {
    test(`over https alone (${shown}): that page stops, its draft kept, and starts again with no reload; the http page and Claude go on`, async ({ context, page, storage, extensionId }) => {
      theme = shown;
      await start(context, page, storage, extensionId, [HTTPS.origin, HTTP.origin], NOTES);
      const site = await openPage(context, HTTPS.url);
      const http = await openPage(context, HTTP.url);
      const claude = await openPlatform(context, 'claude');
      await expect(site.locator(ICON)).toHaveCount(1);
      await expect(http.locator(ICON)).toHaveCount(1);
      await expect(promptsButton(claude)).toHaveCount(1);
      const beside = await site.locator(ICON).boundingBox();

      await field(site).fill(DRAFT);
      await typeAtEnd(site, '//');
      await expect(promptSelector(site)).toBeVisible();
      await expect(field(site)).toHaveValue(DRAFT);
      await site.screenshot({ path: `${SCREENSHOT_DIR}/before-${shown}.png`, animations: 'disabled' });
      await stopServiceWorker(context, page);

      await revoke(page, HTTPS.origin);

      await expect(site.locator(ICON)).toHaveCount(0);
      await expect(field(site)).toHaveValue(DRAFT);
      await expectStopped(site);
      await site.screenshot({ path: `${SCREENSHOT_DIR}/revoked-${shown}.png`, animations: 'disabled' });
      await expectSlashesOpen(http);
      await expect(http.locator(ICON)).toHaveCount(1);
      await expect(promptsButton(claude)).toHaveCount(1);
      expect((await storage.get('promptLibrarySettings')).promptLibrarySettings).toEqual(settingsWith(NOTES));

      await grant(page, HTTPS.origin);

      await expect(site.locator(ICON)).toHaveCount(1);
      await expect.poll(() => site.locator(ICON).boundingBox(), { message: 'beside the element picked, as before' }).toEqual(beside);
      await typeAtEnd(site, '//');
      await promptRow(site, PROMPT.id).click();
      await expect(field(site)).toHaveValue(`${DRAFT}${PROMPT.content}`);
      await site.screenshot({ path: `${SCREENSHOT_DIR}/granted-again-${shown}.png`, animations: 'disabled' });
      await isAsOpened(site);
      expect((await storage.get('promptLibrarySettings')).promptLibrarySettings).toEqual(settingsWith(NOTES));
    });
  }

  test('right after an Insertion: the Prompt stays in the draft', async ({ context, page, storage, extensionId }) => {
    await start(context, page, storage, extensionId, [HTTPS.origin], NOTES);
    const site = await openPage(context, HTTPS.url);
    await expect(site.locator(ICON)).toHaveCount(1);
    await field(site).fill(DRAFT);
    await typeAtEnd(site, '//');
    await promptRow(site, PROMPT.id).click();
    await expect(insertionPill(site)).toBeVisible();

    await revoke(page, HTTPS.origin);

    await expect(site.locator(ICON)).toHaveCount(0);
    await expect(field(site)).toHaveValue(`${DRAFT}${PROMPT.content}`);
  });

  test('reloaded meanwhile, it gets nothing; granted again, the Prompts button with no other reload', async ({ context, page, storage, extensionId }) => {
    await start(context, page, storage, extensionId, [HTTPS.origin], NOTES);
    const site = await openPage(context, HTTPS.url);
    await expect(site.locator(ICON)).toHaveCount(1);
    await revoke(page, HTTPS.origin);
    await site.reload();
    await expectStopped(site);

    await grant(page, HTTPS.origin);

    await expect(site.locator(ICON)).toHaveCount(1);
    await expectSlashesOpen(site);
  });

  test('its switch turned off, then on: the page waits for the site to be both on and granted', async ({ context, page, storage, extensionId }) => {
    await start(context, page, storage, extensionId, [HTTPS.origin], NOTES);
    const site = await openPage(context, HTTPS.url);
    await expect(site.locator(ICON)).toHaveCount(1);
    await saveSites(storage, { ...NOTES, enabled: false });
    await expect(site.locator(ICON)).toHaveCount(0);

    // Off: neither the revoke nor the grant starts anything
    await revoke(page, HTTPS.origin);
    await grant(page, HTTPS.origin);
    await expectStopped(site);
    await saveSites(storage, NOTES);
    await expect(site.locator(ICON)).toHaveCount(1);

    // Revoked: the switch starts nothing
    await revoke(page, HTTPS.origin);
    await expect(site.locator(ICON)).toHaveCount(0);
    await saveSites(storage, { ...NOTES, enabled: false });
    await saveSites(storage, NOTES);
    await expectStopped(site);
    await grant(page, HTTPS.origin);
    await expect(site.locator(ICON)).toHaveCount(1);
    await isAsOpened(site);
  });

  test('removed from the Site settings meanwhile, then added again as Chrome grants it: the page gets its Prompts button', async ({ context, page, storage, extensionId }) => {
    await start(context, page, storage, extensionId, [HTTPS.origin], NOTES);
    const site = await openPage(context, HTTPS.url);
    await expect(site.locator(ICON)).toHaveCount(1);
    await revoke(page, HTTPS.origin);
    await expect(site.locator(ICON)).toHaveCount(0);
    await saveSites(storage);

    // As Add Site does: Chrome first, the site saved after
    await grant(page, HTTPS.origin);
    await saveSites(storage, NOTES);

    await expect(site.locator(ICON)).toHaveCount(1);
    await expectSlashesOpen(site);
    await isAsOpened(site);
  });

  test('"On all sites" taken back at once: the pages of both sites stop, Claude goes on', async ({ context, page, storage, extensionId }) => {
    await start(context, page, storage, extensionId, ALL_SITES, NOTES, CHAT);
    const sites = [await openPage(context, HTTPS.url), await openPage(context, HTTP.url), await openPage(context, OTHER.url)];
    const claude = await openPlatform(context, 'claude');
    for (const site of sites) {
      await expect(site.locator(ICON)).toHaveCount(1);
    }
    await expect(promptsButton(claude)).toHaveCount(1);

    await revoke(page, ...ALL_SITES);

    for (const site of sites) {
      await expectStopped(site);
    }
    await expect(promptsButton(claude)).toHaveCount(1);
  });
});
