/**
 * E2E: once an update has dropped activeTab, a click on the toolbar icon still adds the Prompts button
 * (ticket My-Prompt-Manager-79h7).
 *
 * The owner dropped `activeTab` from manifest.json on 2026-12-07; 2.0.1 is the last Release that
 * declares it. The build installed first has 2.0.1's permissions, activeTab among them, and the
 * update takes it away, as the update from 2.0.1 does; the click comes after. The click's injection
 * (`chrome.action.onClicked`, then `forceInjectContentScript` of src/background/background.ts) checks
 * the host permission of the tab's site before it injects, so the host permissions are what let it in.
 * This spec clicks on a Platform tab that no content script of the running version has reached.
 * Chrome runs a manifest's content scripts only in pages loaded after the extension, and the tab was
 * opened before the install and stays open across an update. docs/PROGRAMMATIC_INJECTION.md (Site
 * settings) names the case: a tab left open across an update while its Platform was off keeps only the
 * old script, which no longer receives storage changes, and gets a fresh one from the click.
 *
 * So Claude is off across the update, and the update's re-injection (`injectIntoOpenTabs`) passes its
 * tab by. A ChatGPT tab, on, gets the new script: the re-injection reads the Site settings once before
 * it injects, so Claude is turned back on only after that read, by a write of the Site settings alone. The
 * Settings switch asks for the script in the Platform's open tabs too (My-Prompt-Manager-qsy6,
 * toolbar-click-site-settings.spec.ts), which would leave the click nothing to add: with the write alone,
 * only the click can add the script to the Claude tab.
 *
 * The click is `Extensions.triggerAction` over CDP, which Chromium offers with
 * --enable-unsafe-extension-debugging: it runs the extension's action on a tab as a click on its
 * toolbar icon does, and in side panel mode, the default, Chrome then fires `chrome.action.onClicked`.
 * A script cannot click the toolbar itself. The browser starts with no extension and installs a copy of
 * dist/ over CDP (`Extensions.loadUnpacked`), as tests/e2e/welcome/chat-open-before-install.spec.ts does.
 *
 * Without activeTab, the click reaches a page only over a scheme Chrome granted the site: a second test
 * clicks on the https page, then on the http page, of a Custom site granted https alone.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { CDPSession, Page, Worker } from '@playwright/test';
import { chromium } from '@playwright/test';

import { applySiteSettingsChange, parseSiteSettings, SITE_SETTINGS_KEY } from '../../../src/services/siteSettings';
import { CUSTOM_SITE_HOSTNAME } from '../fixtures/custom-site-build';
import { copyDistWithManifest } from '../fixtures/dist-copy';
import { DEFAULT_EXTENSION_PATH, expect, test } from '../fixtures/extension';
import { serviceWorkerAt, updateExtensionInPlace } from '../fixtures/extension-update';
import { isHeaded } from '../fixtures/headed';
import { PLATFORM_FIELD, promptsButton, routePlatform } from '../fixtures/platform-pages';

type MarkedWindow = typeof globalThis & { openBeforeInstall?: boolean };

const VERSION_BEFORE_UPDATE = '2.0.1';
const VERSION_AFTER_UPDATE = '2.0.2';

/** permissions of manifest.json at v2.0.1, the same as at v2.0.0 */
const PERMISSIONS_OF_2_0_1 = ['storage', 'activeTab', 'tabs', 'sidePanel', 'scripting'];

/** What Chrome grants the extension: its API permissions and its host permissions */
const grantedTo = (worker: Worker) => worker.evaluate(() => chrome.permissions.getAll());

/** The id Chrome gives the tab open at `url`, read by the extension's service worker */
const tabIdAt = (worker: Worker, url: string): Promise<number> =>
  worker.evaluate(async (pattern) => {
    const [tab] = await chrome.tabs.query({ url: pattern });
    if (tab?.id === undefined) {
      throw new Error(`No tab open at ${pattern}`);
    }
    return tab.id;
  }, `${new URL(url).origin}/*`);

/**
 * Whether the tab holds a content script of the version `worker` runs: the page marker that
 * src/content/index.ts sets, read in the extension's isolated world. A script of the version before
 * the update is not seen: Chrome gives the updated extension a new isolated world.
 */
const hasScriptOfRunningVersion = (worker: Worker, tabId: number): Promise<boolean> =>
  worker.evaluate(async (id) => {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: id },
      func: () => (window as { __promptLibraryInjected?: boolean }).__promptLibraryInjected === true
    });
    return result?.result === true;
  }, tabId);

/** Turns Claude on or off by a write of the Site settings alone, as a switch pressed before My-Prompt-Manager-qsy6 did */
async function switchClaude(worker: Worker, enabled: boolean): Promise<void> {
  const stored = await worker.evaluate(async (key) => (await chrome.storage.local.get(key))[key], SITE_SETTINGS_KEY);
  const settings = applySiteSettingsChange(parseSiteSettings(stored), { type: 'setPlatformEnabled', hostname: 'claude.ai', enabled }, Date.now());
  await worker.evaluate(({ key, value }) => chrome.storage.local.set({ [key]: value }), { key: SITE_SETTINGS_KEY, value: settings });
}

/**
 * The CDP target of the browser tab open at `url`, which `Extensions.triggerAction` takes (a page
 * target is refused). The action runs on the active tab, as a click on the toolbar does, even when the
 * target is a tab in the background, so the tab must be brought to the front first.
 */
async function tabTargetAt(cdp: CDPSession, url: string): Promise<string> {
  const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] });
  const target = targetInfos.find((info) => info.url.startsWith(new URL(url).origin));
  if (!target) {
    throw new Error(`No tab target at ${url}`);
  }
  return target.targetId;
}

test('after the update that drops activeTab, a toolbar click adds the Prompts button to a Platform tab open since before the install', async ({ extensionErrors }) => {
  test.slow();
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mpm-toolbar-click-'));
  const extensionPath = await fs.mkdtemp(path.join(os.tmpdir(), 'mpm-toolbar-click-build-'));
  // dist/ with 2.0.1's permissions: the update below is the one from 2.0.1
  copyDistWithManifest(path.resolve(DEFAULT_EXTENSION_PATH), extensionPath, (manifest) => ({
    ...manifest,
    version: VERSION_BEFORE_UPDATE,
    permissions: PERMISSIONS_OF_2_0_1
  }));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: !isHeaded(),
    // Playwright turns extensions off by default: this browser starts with none, and gets one below
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check'],
    timeout: process.env.CI ? 120_000 : 30_000
  });
  // Launched without launchExtensionContext: the guard watches it from here, its service worker included
  extensionErrors.watch(context);
  try {
    // Two Platform tabs, open before the install
    const claudeUrl = await routePlatform(context, 'claude');
    const chatgptUrl = await routePlatform(context, 'chatgpt');
    const claude = context.pages()[0] ?? (await context.newPage());
    await claude.goto(claudeUrl, { waitUntil: 'domcontentloaded' });
    await claude.evaluate(() => {
      (globalThis as MarkedWindow).openBeforeInstall = true;
    });
    await expect(claude.locator(PLATFORM_FIELD.claude)).toBeVisible();
    const chatgpt = await context.newPage();
    await chatgpt.goto(chatgptUrl, { waitUntil: 'domcontentloaded' });
    await expect(chatgpt.locator(PLATFORM_FIELD.chatgpt)).toBeVisible();

    // The install, into the running browser
    const browser = context.browser();
    if (!browser) {
      throw new Error('The persistent context has no browser to open a CDP session on');
    }
    const cdp = await browser.newBrowserCDPSession();
    const { id } = await cdp.send('Extensions.loadUnpacked', { path: extensionPath });
    let worker = await serviceWorkerAt(context, id, VERSION_BEFORE_UPDATE);
    // As for 2.0.1, Chrome grants activeTab
    expect((await grantedTo(worker)).permissions).toContain('activeTab');
    // The install's injection into the tabs open before it
    await expect(promptsButton(claude)).toHaveCount(1, { timeout: 30_000 });

    // Claude off: its script takes its Prompts button away
    await switchClaude(worker, false);
    await expect(promptsButton(claude)).toHaveCount(0);

    // The update, Claude off
    worker = await updateExtensionInPlace(context, id, extensionPath, VERSION_AFTER_UPDATE);
    // Chrome no longer grants activeTab: only the host permissions can let the click in
    const granted = await grantedTo(worker);
    expect(granted.permissions).not.toContain('activeTab');
    expect(granted.origins).toContain(`${new URL(claudeUrl).origin}/*`);
    const claudeTab = await tabIdAt(worker, claudeUrl);
    const chatgptTab = await tabIdAt(worker, chatgptUrl);
    // ChatGPT, on, has the new script: the update's re-injection has read the Site settings
    await expect.poll(() => hasScriptOfRunningVersion(worker, chatgptTab), { timeout: 30_000 }).toBe(true);
    expect(await hasScriptOfRunningVersion(worker, claudeTab), 'the update passed the Claude tab by').toBe(false);

    // Claude on, by the write alone: nothing reaches the Claude tab
    await switchClaude(worker, true);
    expect(await hasScriptOfRunningVersion(worker, claudeTab), 'no script of the new version before the click').toBe(false);
    await expect(promptsButton(claude)).toHaveCount(0);

    // The click on the toolbar icon, with the Claude tab in front
    await claude.bringToFront();
    await expect
      .poll(() => worker.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id))
      .toBe(claudeTab);
    await cdp.send('Extensions.triggerAction', { id, targetId: await tabTargetAt(cdp, claudeUrl) });
    await cdp.detach();
    await expect(promptsButton(claude)).toHaveCount(1, { timeout: 30_000 });
    expect(await hasScriptOfRunningVersion(worker, claudeTab)).toBe(true);
    // The same page all along: never reloaded
    expect(await claude.evaluate(() => (globalThis as MarkedWindow).openBeforeInstall)).toBe(true);
  } finally {
    await context.close();
    await fs.rm(userDataDir, { recursive: true, force: true });
    await fs.rm(extensionPath, { recursive: true, force: true });
  }
});

test('without activeTab, a toolbar click on a Custom site granted https alone adds the Prompts button to its https page, not to its http page', async ({ extensionErrors }) => {
  test.slow();
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mpm-toolbar-click-'));
  const extensionPath = await fs.mkdtemp(path.join(os.tmpdir(), 'mpm-toolbar-click-build-'));
  const httpsOrigin = `https://${CUSTOM_SITE_HOSTNAME}/*`;
  copyDistWithManifest(path.resolve(DEFAULT_EXTENSION_PATH), extensionPath, (manifest) => ({
    ...manifest,
    host_permissions: [...(manifest.host_permissions ?? []), httpsOrigin]
  }));
  const { version } = JSON.parse(await fs.readFile(path.join(extensionPath, 'manifest.json'), 'utf8')) as { version: string };
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: !isHeaded(),
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check'],
    timeout: process.env.CI ? 120_000 : 30_000
  });
  extensionErrors.watch(context);
  try {
    // Both pages open before the install, whose injection passes them by: the site is not added yet
    const openPage = async (url: string) => {
      await context.route(`${url}**`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!DOCTYPE html><title>Local chat</title><textarea aria-label="Message"></textarea>' }));
      const page = await context.newPage();
      await page.goto(url);
      await expect(page.getByLabel('Message')).toBeVisible();
      return page;
    };
    const httpsUrl = `https://${CUSTOM_SITE_HOSTNAME}/`;
    const httpUrl = `http://${CUSTOM_SITE_HOSTNAME}:3000/`;
    const httpsPage = await openPage(httpsUrl);
    const httpPage = await openPage(httpUrl);

    const browser = context.browser();
    if (!browser) {
      throw new Error('The persistent context has no browser to open a CDP session on');
    }
    const cdp = await browser.newBrowserCDPSession();
    const { id } = await cdp.send('Extensions.loadUnpacked', { path: extensionPath });
    const worker = await serviceWorkerAt(context, id, version);
    const granted = await grantedTo(worker);
    expect(granted.permissions).not.toContain('activeTab');
    expect(granted.origins?.filter((origin) => origin.includes(CUSTOM_SITE_HOSTNAME))).toEqual([httpsOrigin]);
    await worker.evaluate(({ key, value }) => chrome.storage.local.set({ [key]: value }), {
      key: SITE_SETTINGS_KEY,
      value: { platformChoices: {}, customSites: [{ hostname: CUSTOM_SITE_HOSTNAME, displayName: 'Local chat', enabled: true, dateAdded: 1_760_000_000_000 }] }
    });

    const clickOn = async (page: Page, url: string) => {
      await page.bringToFront();
      await expect
        .poll(() => worker.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.url))
        .toBe(url);
      await cdp.send('Extensions.triggerAction', { id, targetId: await tabTargetAt(cdp, url) });
    };
    await expect(promptsButton(httpsPage)).toHaveCount(0);
    await clickOn(httpPage, httpUrl);
    await clickOn(httpsPage, httpsUrl);
    // The later click has ended: the one on the http page added nothing
    await expect(promptsButton(httpsPage)).toHaveCount(1, { timeout: 30_000 });
    await httpPage.waitForTimeout(1000);
    await expect(promptsButton(httpPage)).toHaveCount(0);
    await cdp.detach();
  } finally {
    await context.close();
    await fs.rm(userDataDir, { recursive: true, force: true });
    await fs.rm(extensionPath, { recursive: true, force: true });
  }
});
