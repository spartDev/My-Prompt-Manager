/**
 * E2E: the extension updated while the Element picker is on a page (My-Prompt-Manager-nzbl), a real update.
 *
 * Chrome leaves the picker's script running in the page without its extension: `chrome.runtime` is gone, and
 * a message sent from there throws. The picker still leaves the page, by itself within a second
 * (picker-endings.spec.ts), or before that as the user ends the pick, with Escape, a click on an element or a
 * click on a sensitive page: its overlay gone, the cursor back, and the next click the page's. Before, the
 * message came first, and the picker took every click until the page was reloaded.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { Page } from '@playwright/test';

import { expect, launchExtensionContext, test, waitForBackgroundTarget } from '../fixtures/extension';
import { copyBuildAt, updateExtensionInPlace } from '../fixtures/extension-update';

/** A click on the button, which reaches the page only once no picker takes it, and Escape */
const click = (site: Page) => site.locator('#send').click();
const ENDINGS = [
  { how: 'Escape', url: 'https://claude.ai/escape', end: (site: Page) => site.keyboard.press('Escape') },
  { how: 'a click on an element', url: 'https://claude.ai/element', end: click },
  // An address among the sensitive ones (SENSITIVE_DOMAINS of element-picker.ts)
  { how: 'a click on a sensitive page', url: 'https://claude.ai/sensitive?bank=www.chase.com', end: click }
] as const;

test('the picker leaves the page as the pick ends, though its extension has been updated', async () => {
  test.slow();
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'playwright-picker-updated-profile-'));
  const extensionPath = await fs.mkdtemp(path.join(os.tmpdir(), 'playwright-picker-updated-extension-'));
  copyBuildAt(extensionPath, '2.0.1');
  const context = await launchExtensionContext(profile, extensionPath);
  try {
    const extensionId = new URL((await waitForBackgroundTarget(context)).url()).host;
    await context.route('https://claude.ai/**', (route) => route.fulfill({
      contentType: 'text/html',
      body: `<!DOCTYPE html><title>Claude</title><body style="margin: 0"><button id="send" type="button">Send</button>
        <script>let clicks = 0; document.addEventListener('click', () => { document.body.dataset.clicks = String(++clicks); });</script>`
    }));
    const extensionPage = await context.newPage();
    await extensionPage.goto(`chrome-extension://${extensionId}/src/analytics.html`);
    const picked = [];
    for (const ending of ENDINGS) {
      const site = await context.newPage();
      const errors: string[] = [];
      site.on('pageerror', (error) => { errors.push(error.message); });
      await site.goto(ending.url);
      const started = await extensionPage.evaluate(async (url) => {
        const tab = (await chrome.tabs.query({})).find((candidate) => candidate.url === url);
        return chrome.runtime.sendMessage({ type: 'START_ELEMENT_PICKER', data: { tabId: tab?.id } });
      }, ending.url);
      expect(started, ending.how).toMatchObject({ success: true });
      await expect(site.locator('#mpm-element-picker-overlay')).toHaveCount(1);
      picked.push({ ...ending, site, errors });
    }

    await updateExtensionInPlace(context, extensionId, extensionPath, '2.0.2');

    for (const { how, site, errors, end } of picked) {
      await site.bringToFront();
      await end(site);

      await expect(site.locator('#mpm-element-picker-overlay'), how).toHaveCount(0);
      const clicks = () => site.locator('body').evaluate((body) => Number(body.dataset.clicks ?? 0));
      const before = await clicks();
      await click(site);
      expect(await clicks(), `${how}: the next click is the page's`).toBe(before + 1);
      expect(await site.locator('body').evaluate((body) => body.style.cursor), `${how}: the cursor`).toBe('');
      expect(errors, how).toEqual([]);
    }
  } finally {
    await context.close();
    await fs.rm(profile, { recursive: true, force: true });
    await fs.rm(extensionPath, { recursive: true, force: true });
  }
});
