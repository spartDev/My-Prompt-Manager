/**
 * E2E: a page that adds a frame after its load event still gets the Prompts button when the service worker
 * was stopped as it loaded (tickets My-Prompt-Manager-1c88 and My-Prompt-Manager-j74b).
 *
 * Where the manifest runs no content script, at a host to grant of a Platform and on a Custom site, the
 * service worker adds it as chrome.tabs.onUpdated says the page is complete. Stopped until then, it looks at
 * the tab only once it has started. A page that has added a frame meanwhile has its tab `loading` again
 * until the frame is there, and chrome.tabs.onUpdated tells neither its start nor its end: up to this fix
 * the service worker refused the tab for it, and the page got no Prompts button until a reload.
 *
 * The service worker is stopped for real, then takes START_MS more to start
 * (utils/serviceWorker.ts), so that it always looks once the frame is there. The frame, and the page a tab
 * leaves for, are answered when the test lets them be.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { BrowserContext, Page } from '@playwright/test';

import type { CustomSite } from '../../../src/types';
import { CUSTOM_SITE_EXTENSION_PATH, CUSTOM_SITE_HOSTNAME } from '../fixtures/custom-site-build';
import { expect, test } from '../fixtures/extension';
import { HOSTS_TO_GRANT_EXTENSION_PATH } from '../fixtures/hosts-to-grant-build';
import { type EditorFixture, openPromptSelector, type PlatformFixture, promptsButton, routePlatform } from '../fixtures/platform-pages';
import { copyWithSlowStart, stopServiceWorker } from '../utils/serviceWorker';
import { seedLibrary } from '../utils/storage';

/** Longer than a page of the tests takes to load and add its frame */
const START_MS = 3_000;
const FRAME_URL = 'https://late-frame.example/';

const customSite: CustomSite = { hostname: CUSTOM_SITE_HOSTNAME, displayName: 'Team notes', enabled: true, dateAdded: 1_760_000_000_000 };

const PAGES: ReadonlyArray<{ what: string; hostname: string; composer: PlatformFixture | EditorFixture; build: string }> = [
  { what: 'copilot.com, a host the user granted', hostname: 'copilot.com', composer: 'copilot', build: HOSTS_TO_GRANT_EXTENSION_PATH },
  { what: 'copilot.cloud.microsoft, a host the user granted', hostname: 'copilot.cloud.microsoft', composer: 'm365copilot-editor', build: HOSTS_TO_GRANT_EXTENSION_PATH },
  { what: 'a Custom site', hostname: CUSTOM_SITE_HOSTNAME, composer: 'copilot', build: CUSTOM_SITE_EXTENSION_PATH },
];

/** Answers the documents of `url` only once the function returned is called */
async function holdDocument(context: BrowserContext, url: string, html: string): Promise<() => void> {
  let answer = (): void => undefined;
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await context.route(url, async (route) => {
    await held;
    await route.fulfill({ status: 200, contentType: 'text/html', body: html }).catch(() => undefined);
  });
  return () => { answer(); };
}

for (const { what, hostname, composer, build } of PAGES) {
  test.describe(what, () => {
    const url = `https://${hostname}/`;

    test.use({
      // eslint-disable-next-line no-empty-pattern
      extensionPath: async ({}, use) => {
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'slow-start-'));
        copyWithSlowStart(build, folder, START_MS);
        await use(folder);
        fs.rmSync(folder, { recursive: true, force: true });
      },
    });

    /** Its page loaded with the service worker stopped, which starts meanwhile; `tab` and `inPage` read its tab and its page as the extension sees them */
    const openWhileStopped = async (context: BrowserContext, extensionId: string) => {
      await routePlatform(context, composer, { url });
      const extensionPage = await context.newPage();
      await extensionPage.goto(`chrome-extension://${extensionId}/src/popup.html`);
      const page = await context.newPage();
      await stopServiceWorker(context, extensionPage);
      await page.goto(url);
      const tab = () => extensionPage.evaluate(async (pattern) => {
        const [{ status, pendingUrl }] = await chrome.tabs.query({ url: pattern });
        return { status, leaves: pendingUrl !== undefined };
      }, `${url}*`);
      // Playwright's own reads of the page wait until the tab has left it
      const inPage = () => extensionPage.evaluate(async (pattern) => {
        const [{ id = 0 }] = await chrome.tabs.query({ url: pattern });
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: id },
          func: () => ({ path: location.pathname, buttons: document.querySelectorAll('[data-prompt-library-icon]').length }),
        });
        return result;
      }, `${url}*`);
      return { page, tab, inPage };
    };

    const seed = async (storage: Parameters<typeof seedLibrary>[0]) => {
      await seedLibrary(storage);
      await storage.seed({ promptLibrarySettings: { platformChoices: {}, customSites: [customSite] } });
    };

    test('a frame added after the load event does not cost it its Prompts button', async ({ context, storage, extensionId }) => {
      await seed(storage);
      const answerFrame = await holdDocument(context, `${FRAME_URL}**`, '<p>Late</p>');
      const { page, tab } = await openWhileStopped(context, extensionId);

      await addFrame(page);
      await expect.poll(tab).toEqual({ status: 'loading', leaves: false });
      // The service worker has not looked yet
      await expect(promptsButton(page)).toHaveCount(0);

      await expect(promptsButton(page)).toHaveCount(1, { timeout: 15_000 });
      expect(await tab()).toEqual({ status: 'loading', leaves: false });

      answerFrame();
      await expect.poll(tab).toEqual({ status: 'complete', leaves: false });
      await openPromptSelector(page);
      await expect(promptsButton(page)).toHaveCount(1);
    });

    test('a page the tab is leaving gets nothing, and the next one gets one Prompts button', async ({ context, storage, extensionId }) => {
      await seed(storage);
      const { page, tab, inPage } = await openWhileStopped(context, extensionId);
      const answerNext = await holdDocument(context, `${url}next`, '<main><form><textarea id="userInput" placeholder="Message"></textarea></form></main>');

      await page.evaluate(() => { location.href = '/next'; });
      await expect.poll(tab).toEqual({ status: 'loading', leaves: true });

      // Past the service worker's start, and its look at the tab
      await page.waitForTimeout(START_MS + 1_500);
      expect(await tab()).toEqual({ status: 'loading', leaves: true });
      expect(await inPage()).toEqual({ path: '/', buttons: 0 });

      answerNext();
      await page.waitForURL(`${url}next`);
      await expect(promptsButton(page)).toHaveCount(1, { timeout: 15_000 });
      await page.waitForTimeout(1_000);
      await expect(promptsButton(page)).toHaveCount(1);
    });
  });
}

/** What a page does after its load event, a sign-in it checks out of sight for one: a frame of another host */
async function addFrame(page: Page): Promise<void> {
  await page.evaluate((src) => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.src = src;
    document.body.append(frame);
  }, FRAME_URL);
}
