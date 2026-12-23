import type { BrowserContext, Worker } from '@playwright/test';

import { DEFAULT_SETTINGS } from '../../../src/types';
import { expect, test } from '../fixtures/extension';
import { allowSiteAccessWhenAsked } from '../fixtures/site-access';
import { fillAddress } from '../utils/customSiteAddress';
import { seedLibrary } from '../utils/storage';

/** The site Pick Element starts on: no Platform, so "Add a custom site" is open on it */
const SITE_URL = 'https://chat.example.com/';
const SITE_ORIGIN = 'https://chat.example.com/*';

const resolveBackgroundWorker = async (context: BrowserContext): Promise<Worker> => {
  const [existingWorker] = context.serviceWorkers();
  if (existingWorker) {
    return existingWorker;
  }

  return context.waitForEvent('serviceworker', {
    predicate: (candidate) => candidate.url().startsWith('chrome-extension://'),
  });
};

test.describe('Element picker integration', () => {
  // My-Prompt-Manager-ovxt: the extension's page was the active tab, so Pick Element asked Chrome for its
  // own chrome-extension:// origin, which Chrome cannot grant, and failed before START_ELEMENT_PICKER;
  // the patch also answered a callback the hook never passes. The test passed on the result it sends
  // itself. The site is now the active tab, as beside the side panel, and its start is the one patched
  test('in the side panel mode, Pick Element starts the picker on the active tab, then shows the element picked', async ({ context, page, storage, extensionId }) => {
    await seedLibrary(storage, {
      settings: {
        ...DEFAULT_SETTINGS,
        interfaceMode: 'sidepanel',
      },
      interfaceMode: 'sidepanel',
    });
    // Chrome's prompt for the site, which Playwright cannot answer, allowed ahead of time: the hook's
    // request, then the service worker's after REQUEST_PERMISSION, resolve true as after a person's Allow
    await allowSiteAccessWhenAsked(context, extensionId, [SITE_ORIGIN]);

    const background = await resolveBackgroundWorker(context);

    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);

    // The site, opened last, is the active tab of the window, the one Pick Element starts on; the test
    // goes on in the extension's page behind it, which Playwright drives in the background
    await context.route(`${SITE_URL}**`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!DOCTYPE html><html><head><title>Chat Example</title></head><body><textarea id="notes"></textarea></body></html>',
      });
    });
    const site = await context.newPage();
    await site.goto(SITE_URL);
    const siteTabId = await page.evaluate(async (origin) => (await chrome.tabs.query({ url: origin }))[0]?.id, SITE_ORIGIN);
    expect(siteTabId, 'the tab of the site').toEqual(expect.any(Number));
    expect(await page.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true })).map((tab) => tab.id))).toEqual([siteTabId]);

    await page.getByTestId('tab-settings').click();
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    // Read from storage once Settings opens: in the side panel mode the hook sends START_ELEMENT_PICKER
    await expect(page.getByRole('radio', { name: 'Side panel' })).toHaveAttribute('aria-checked', 'true');

    // START_ELEMENT_PICKER noted and answered as started, the hook awaiting its promise; every other
    // message goes to the service worker. No picker runs in the tab to hold the pick's port, whose closing
    // says that the page is left (src/utils/holdPick.ts): this one stays open, as the picker's does
    await page.evaluate(() => {
      const open = { addListener: () => undefined };
      chrome.tabs.connect = (() => ({ onMessage: open, onDisconnect: open })) as unknown as typeof chrome.tabs.connect;
      const starts: unknown[] = [];
      (window as unknown as { __pickerStarts: unknown[] }).__pickerStarts = starts;
      const originalSendMessage = chrome.runtime.sendMessage.bind(chrome.runtime);
      chrome.runtime.sendMessage = ((message: unknown, ...rest: unknown[]) => {
        if (message && typeof message === 'object' && (message as { type?: string }).type === 'START_ELEMENT_PICKER') {
          starts.push(message);
          return Promise.resolve({ success: true });
        }

        return (originalSendMessage as (...args: unknown[]) => unknown)(message, ...rest);
      }) as typeof chrome.runtime.sendMessage;
    });

    await page.getByRole('button', { name: /Add a custom site/ }).click();
    await page.getByRole('button', { name: /Manual Configuration/i }).click();

    await fillAddress(page.getByLabel('Website URL'), SITE_URL);

    const pickElementButton = page.getByRole('button', { name: 'Pick Element' });
    await pickElementButton.scrollIntoViewIfNeeded();
    await pickElementButton.click();

    // Started on the site's tab, granted, in the side panel mode: it picks until the page sends the element
    await expect.poll(() => page.evaluate(() => (window as unknown as { __pickerStarts: unknown[] }).__pickerStarts)).toEqual([
      { type: 'START_ELEMENT_PICKER', data: { tabId: siteTabId, pickId: expect.any(String) } },
    ]);
    expect(await page.evaluate(async (origin) => chrome.permissions.contains({ origins: [origin] }), SITE_ORIGIN), 'the site granted').toBe(true);
    await expect(page.getByRole('button', { name: 'Picking...' })).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);

    // The element picked, as the service worker sends it every extension page: named by the pick the
    // form started, which takes only its own (My-Prompt-Manager-nzbl)
    const pickId = await page.evaluate(() =>
      (window as unknown as { __pickerStarts: Array<{ data: { pickId: string } }> }).__pickerStarts[0]?.data.pickId);
    await background.evaluate((name) => {
      void chrome.runtime.sendMessage({
        type: 'ELEMENT_PICKER_RESULT',
        data: {
          selector: '#notes',
          elementType: 'TEXTAREA',
          hostname: 'chat.example.com',
          pickId: name,
        },
      });
    }, pickId);

    // After element is picked, the positioning options should appear
    await expect(page.getByLabel('Placement')).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Placement' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Pick Element' })).toBeVisible();
  });
});
