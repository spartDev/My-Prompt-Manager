/**
 * E2E: the Element picker leaves the page when what started it is gone (My-Prompt-Manager-r8cr), in the
 * real extension: the real side panel, real picker windows, the service worker and the content script.
 *
 * The page that asked for the pick holds it by a port to the tab, which Chrome closes with that page.
 * Before, the side panel closed, or an older picker window closed, left the picker on the page: its
 * highlight followed the pointer, and it took the user's next click. The picker window closed ended every
 * pick, another surface's too. And the extension updated, turned off or removed left the picker of the
 * version before on the page, where nothing could end it but a click or Escape.
 *
 * A service worker stopped, as Chrome stops one that has nothing to do for 30 s, ends no pick, and the
 * picker still leaves as its page closes.
 *
 * And it leaves as Chrome takes back the access to the page it is on, a site being added or copilot.com, a
 * host to grant (My-Prompt-Manager-u2e2): with the call Settings makes, or in chrome://extensions, the
 * service worker stopped. The form that asked is free to pick again, with no error and no element. Before,
 * the picker stayed on the page and could still pick. Screenshots of that form, in light, in
 * test-results/picker-endings/.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { BrowserContext, Page } from '@playwright/test';

import { DEFAULT_SETTINGS } from '../../../src/types';
import { createStorageController, expect, launchExtensionContext, test, waitForBackgroundTarget, waitForFirstInstallRecords } from '../fixtures/extension';
import { copyBuildAt, updateExtensionInPlace } from '../fixtures/extension-update';
import { openPickerWindow, pressPickElement } from '../fixtures/picker-window';
import { openRealSidePanel } from '../fixtures/real-side-panel';
import { allowSiteAccessWhenAsked, removeSiteAccess } from '../fixtures/site-access';
import { seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SITE_URL = 'https://chat.example.com/';
const OTHER_URL = 'https://notes.example.com/';
/** A host to grant of a Platform */
const COPILOT_URL = 'https://copilot.com/';
const ORIGINS = [`${SITE_URL}*`, `${OTHER_URL}*`, `${COPILOT_URL}*`];

const OVERLAY = '#mpm-element-picker-overlay';
const HIGHLIGHT = '#mpm-element-highlight';

/** A page that counts the clicks that reach it */
const serveSites = async (context: BrowserContext) => {
  await context.route(/^https:\/\/(?:chat\.example|notes\.example|copilot)\.com\//, (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!DOCTYPE html><title>Chat</title><body style="margin: 0"><textarea id="notes" rows="6" cols="40"></textarea>
      <button id="send" type="button">Send</button>
      <script>let clicks = 0; document.addEventListener('click', () => { document.body.dataset.clicks = String(++clicks); });</script>`,
  }));
};
const openSite = async (context: BrowserContext, url: string): Promise<Page> => {
  const site = await context.newPage();
  await site.goto(url);
  return site;
};

const pickerIsOn = async (site: Page) => {
  await expect(site.locator(OVERLAY)).toHaveCount(1, { timeout: 15_000 });
};
/** Its highlight goes to the element under the pointer: it still picks, and takes the click */
const stillPicks = async (site: Page) => {
  await site.bringToFront();
  await site.mouse.move(2, 2);
  await site.locator('#send').hover({ force: true });
  await expect.poll(() => site.locator(HIGHLIGHT).evaluate((box) => (box as HTMLElement).style.width)).not.toBe('');
};
/** Nothing of the picker is left on the page, and a click on it reaches it */
const pickerHasLeft = async (site: Page) => {
  await expect(site.locator(OVERLAY)).toHaveCount(0);
  await expect(site.locator('#mpm-element-info')).toHaveCount(0);
  await site.bringToFront();
  await site.locator('#send').click();
  await expect(site.locator('body')).toHaveAttribute('data-clicks', '1');
};

/** The picker sessions the service worker holds, read from a page of the extension: a stopped worker reads none */
const sessions = (extensionPage: Page) =>
  extensionPage.evaluate(async () => Object.keys(await chrome.storage.session.get(null)).filter((key) => key.startsWith('pickerSession:')).length);

/** Stops the service worker, as Chrome does one with nothing to do */
const stopServiceWorker = async (extensionPage: Page) => {
  const cdp = await extensionPage.context().newCDPSession(extensionPage);
  const { host } = new URL(extensionPage.url());
  const workers = async () => (await cdp.send('Target.getTargets')).targetInfos.filter(({ type, url }) => type === 'service_worker' && url.includes(host));
  const [worker] = await workers();
  expect(worker, 'the service worker, running').toBeDefined();
  await cdp.send('Target.closeTarget', { targetId: worker.targetId });
  await expect.poll(async () => (await workers()).length, { message: 'the service worker stopped' }).toBe(0);
  await cdp.detach();
};

test.describe('Element picker: what started it is gone', () => {
  test.beforeEach(async ({ context, storage, extensionId }) => {
    await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, theme: 'light', interfaceMode: 'sidepanel' } });
    await allowSiteAccessWhenAsked(context, extensionId, ORIGINS);
    await serveSites(context);
  });

  /** The real side panel, picking on the site, which is the tab in front beside it */
  const pickFromTheRealSidePanel = async (context: BrowserContext, page: Page, extensionId: string) => {
    await page.goto(`chrome-extension://${extensionId}/src/analytics.html`);
    const site = await openSite(context, SITE_URL);
    const panel = await openRealSidePanel(page);
    await panel.press('Settings');
    await panel.press('Add a custom site');
    await panel.press('Manual Configuration');
    await panel.press('Pick Element');
    await pickerIsOn(site);
    await panel.shows('Picking...');
    await expect.poll(() => sessions(page)).toBe(1);
    return { site, panel };
  };

  test('the side panel closed: the picker leaves the page, and the next click reaches it', async ({ context, page, extensionId }) => {
    const { site, panel } = await pickFromTheRealSidePanel(context, page, extensionId);
    await stillPicks(site);

    await panel.close();

    await pickerHasLeft(site);
    await expect.poll(() => sessions(page), { message: 'no pick left in the service worker' }).toBe(0);
  });

  test('the service worker stopped, then started: the pick goes on, and the picker leaves once the side panel closes', async ({ context, page, extensionId }) => {
    const { site, panel } = await pickFromTheRealSidePanel(context, page, extensionId);

    await stopServiceWorker(page);
    await stillPicks(site);
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'GET_INTERFACE_MODE' }));
    // Longer than the picker waits for the page that asked: held, it goes on
    await page.waitForTimeout(7_000);
    await stillPicks(site);
    expect(await sessions(page), 'the pick, kept through the stop').toBe(1);
    await stopServiceWorker(page);

    await panel.close();

    await pickerHasLeft(site);
    await expect.poll(() => sessions(page), { message: 'no pick left in the service worker' }).toBe(0);
  });

  // The page left tells the service worker, which Chrome starts for no page that goes: the form stayed on
  // "Picking..." until Cancel (My-Prompt-Manager-34hd)
  for (const [name, leave] of Object.entries({
    reloaded: (site: Page) => site.reload(),
    'left for another site': (site: Page) => site.goto(OTHER_URL),
  })) {
    test(`the service worker stopped, then the page ${name}: the side panel picks no more, and can pick again`, async ({ context, page, extensionId }) => {
      const { site, panel } = await pickFromTheRealSidePanel(context, page, extensionId);
      await stopServiceWorker(page);

      await leave(site);

      await panel.shows('Pick Element');
      await expect.poll(() => sessions(page), { message: 'no pick left in the service worker' }).toBe(0);
      await expect(site.locator(OVERLAY)).toHaveCount(0);
      await panel.press('Pick Element');
      await pickerIsOn(site);
      await panel.shows('Picking...');
      await panel.close();
    });
  }

  test('the service worker stopped, then an element clicked: the side panel takes it', async ({ context, page, extensionId }) => {
    const { site, panel } = await pickFromTheRealSidePanel(context, page, extensionId);
    await stillPicks(site);
    await stopServiceWorker(page);

    await site.locator('#send').click();

    await panel.shows('Pick Element');
    await expect.poll(() => panel.text(), { message: 'the placement of the element picked' }).toContain('Placement');
    await panel.close();
  });

  test('an older picker window closed after a second one opened: its picker leaves, and the second one\'s pick goes on', async ({ context, page, extensionId, background }) => {
    await page.goto(`chrome-extension://${extensionId}/src/analytics.html`);
    const site = await openSite(context, SITE_URL);
    const other = await openSite(context, OTHER_URL);
    const older = await openPickerWindow(background, page, SITE_URL);
    await pressPickElement(older);
    await pickerIsOn(site);
    const second = await openPickerWindow(background, page, OTHER_URL);
    await pressPickElement(second);
    await pickerIsOn(other);
    await expect.poll(() => sessions(page)).toBe(2);

    await older.close();

    await pickerHasLeft(site);
    await expect.poll(() => sessions(page)).toBe(1);
    await stillPicks(other);
    await other.locator('#send').click();
    await expect(second.getByRole('combobox', { name: 'Placement' })).toBeVisible();
  });

  test('the picker window closed: its picker leaves, and the side panel\'s pick on another tab goes on', async ({ context, page, extensionId, background }) => {
    const { site, panel } = await pickFromTheRealSidePanel(context, page, extensionId);
    const other = await openSite(context, OTHER_URL);
    const pickerWindow = await openPickerWindow(background, page, OTHER_URL);
    await pressPickElement(pickerWindow);
    await pickerIsOn(other);
    await expect.poll(() => sessions(page)).toBe(2);

    await pickerWindow.close();

    await pickerHasLeft(other);
    await expect.poll(() => sessions(page)).toBe(1);
    await panel.shows('Picking...');
    await stillPicks(site);
    await site.locator('#send').click();
    await panel.shows('Pick Element');
    await panel.close();
  });

  // Two ways a side panel ends its pick, the form given up and its closing, and another page's pick on the same tab
  test('the form given up, then its side panel closed: its pick ends once, and a picker window\'s on the same tab goes on', async ({ context, page, extensionId, background }) => {
    const { site, panel } = await pickFromTheRealSidePanel(context, page, extensionId);
    // Every ending told, to the service worker and by it: an extension page hears both
    await page.evaluate(() => {
      const endings: string[] = [];
      Object.assign(window, { __endings: endings });
      chrome.runtime.onMessage.addListener((message: { type?: string }) => {
        if (message.type === 'PICKER_CANCELLED' || message.type === 'ELEMENT_PICKER_CANCELLED') {
          endings.push(message.type);
        }
      });
    });
    const endings = () => page.evaluate(() => (window as unknown as { __endings: string[] }).__endings);

    await panel.press('Cancel');
    await expect(site.locator(OVERLAY)).toHaveCount(0);
    await expect.poll(() => sessions(page)).toBe(0);
    const pickerWindow = await openPickerWindow(background, page, SITE_URL);
    await pressPickElement(pickerWindow);
    await pickerIsOn(site);
    await expect.poll(() => sessions(page)).toBe(1);
    await panel.close();

    // The time the picker takes to find that a page is gone, and more
    await page.waitForTimeout(2_000);
    await stillPicks(site);
    expect(await sessions(page), 'the picker window\'s pick').toBe(1);
    expect(await endings(), 'the pick given up, which nothing waits on').toEqual([]);

    await pickerWindow.close();
    await pickerHasLeft(site);
    await expect.poll(() => sessions(page)).toBe(0);
    await expect.poll(endings).toEqual(['PICKER_CANCELLED', 'ELEMENT_PICKER_CANCELLED']);
  });

  test('the access to the page taken back: the picker leaves, the side panel has no element and no error, and can pick again', async ({ context, page, extensionId, storage }) => {
    const { site, panel } = await pickFromTheRealSidePanel(context, page, extensionId);
    await stillPicks(site);

    expect(await page.evaluate((origins) => chrome.permissions.remove({ origins }), [`${SITE_URL}*`])).toBe(true);

    await pickerHasLeft(site);
    await panel.shows('Pick Element');
    expect(await panel.text()).not.toMatch(/Placement|Permission|Failed/);
    await expect.poll(() => sessions(page), { message: 'no pick left in the service worker' }).toBe(0);
    expect(await storage.get(['promptLibrarySettings', 'iconPlacementRepairs']), 'nothing saved').toEqual({});

    // Chrome is asked again, and gives the access back
    await panel.press('Pick Element');
    await pickerIsOn(site);
    await stillPicks(site);
    await site.locator('#send').click();
    await expect.poll(() => panel.text(), { message: 'the placement of the element picked' }).toContain('Placement');
    await panel.close();
  });

  for (const theme of ONE_THEME) {
    test(`the access to copilot.com taken back in chrome://extensions, the service worker stopped (${theme}): the picker leaves, its picker window is free, and the side panel's pick on another site goes on`, async ({ context, page, extensionId, background, storage }) => {
      await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, theme, interfaceMode: 'sidepanel' } });
      const { site, panel } = await pickFromTheRealSidePanel(context, page, extensionId);
      const copilot = await openSite(context, COPILOT_URL);
      const pickerWindow = await openPickerWindow(background, page, COPILOT_URL);
      await pressPickElement(pickerWindow);
      await pickerIsOn(copilot);
      await expect.poll(() => sessions(page)).toBe(2);
      await stopServiceWorker(page);

      await removeSiteAccess(context, extensionId, `${COPILOT_URL}*`);

      await pickerHasLeft(copilot);
      await expect(pickerWindow.getByRole('button', { name: 'Pick Element', exact: true })).toBeVisible();
      await expect(pickerWindow.getByRole('alert')).toHaveCount(0);
      await expect(pickerWindow.getByRole('combobox', { name: 'Placement' })).toHaveCount(0);
      await pickerWindow.screenshot({ path: `test-results/picker-endings/access-taken-back-${theme}.png`, animations: 'disabled' });
      await expect.poll(() => sessions(page)).toBe(1);
      expect(await storage.get(['promptLibrarySettings', 'iconPlacementRepairs']), 'nothing saved').toEqual({});
      await panel.shows('Picking...');
      await stillPicks(site);
      await panel.close();
    });
  }
});

test.describe('Element picker: the extension is gone', () => {
  /** A browser on a profile and an extension folder of its own, with the site open */
  const openBrowser = async () => {
    const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'playwright-picker-profile-'));
    const extensionPath = await fs.mkdtemp(path.join(os.tmpdir(), 'playwright-picker-extension-'));
    copyBuildAt(extensionPath, '2.0.1');
    const context = await launchExtensionContext(profile, extensionPath);
    const dispose = async () => {
      await context.close();
      await fs.rm(profile, { recursive: true, force: true });
      await fs.rm(extensionPath, { recursive: true, force: true });
    };
    try {
      const background = await waitForBackgroundTarget(context);
      const extensionId = new URL(background.url()).host;
      const storage = createStorageController(background);
      await waitForFirstInstallRecords(storage);
      await storage.reset();
      await seedLibrary(storage, { settings: { ...DEFAULT_SETTINGS, theme: 'light', interfaceMode: 'sidepanel' } });
      await allowSiteAccessWhenAsked(context, extensionId, ORIGINS);
      await serveSites(context);
      // Opened before the site, which is then the active tab of the window, as beside a side panel
      const extensionPage = await context.newPage();
      const openSidePanelInATab = () => extensionPage.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
      return { context, extensionId, extensionPath, extensionPage, openSidePanelInATab, dispose };
    } catch (error) {
      await dispose();
      throw error;
    }
  };

  /** Errors the picker's script leaves in the page: an orphaned script has no chrome.runtime */
  const pageErrors = (site: Page) => {
    const errors: string[] = [];
    site.on('pageerror', (error) => { errors.push(error.message); });
    return errors;
  };

  test('updated while the form picks: the picker of the version before leaves the page, and the next click reaches it', async () => {
    test.slow();
    const { context, extensionId, extensionPath, extensionPage, openSidePanelInATab, dispose } = await openBrowser();
    try {
      const site = await openSite(context, SITE_URL);
      const errors = pageErrors(site);
      await openSidePanelInATab();
      await extensionPage.getByTestId('tab-settings').click();
      await pressPickElement(extensionPage);
      await pickerIsOn(site);
      await stillPicks(site);

      await updateExtensionInPlace(context, extensionId, extensionPath, '2.0.2');

      await pickerHasLeft(site);
      await site.reload();
      expect(errors).toEqual([]);
    } finally {
      await dispose();
    }
  });

  // The pick of "Place the icon" from the action popup, which closes as it starts: no page holds it
  test('turned off while no page holds the pick: the picker leaves the page, and the next click reaches it', async () => {
    test.slow();
    const { context, extensionId, extensionPage, openSidePanelInATab, dispose } = await openBrowser();
    try {
      await context.route('https://claude.ai/**', (route) => route.fulfill({
        contentType: 'text/html',
        body: `<!DOCTYPE html><title>Claude</title><body style="margin: 0"><button id="send" type="button">Send</button>
          <script>let clicks = 0; document.addEventListener('click', () => { document.body.dataset.clicks = String(++clicks); });</script>`,
      }));
      const site = await openSite(context, 'https://claude.ai/new');
      const errors = pageErrors(site);
      await openSidePanelInATab();
      await extensionPage.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ url: 'https://claude.ai/*' });
        return chrome.runtime.sendMessage({ type: 'START_ELEMENT_PICKER', data: { tabId: tab.id, repairHostname: 'claude.ai' } });
      });
      await pickerIsOn(site);
      await extensionPage.close();
      // Longer than the picker of a form waits for the page that asked: this one waits for none
      await site.waitForTimeout(7_000);
      await stillPicks(site);

      const extensions = await context.newPage();
      await extensions.goto('chrome://extensions');
      await extensions.evaluate((id) => (chrome as unknown as { management: { setEnabled(id: string, on: boolean): Promise<void> } }).management.setEnabled(id, false), extensionId);
      await extensions.close();

      await pickerHasLeft(site);
      await site.reload();
      expect(errors).toEqual([]);
    } finally {
      await dispose();
    }
  });
});
