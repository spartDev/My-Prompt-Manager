/**
 * E2E: a click on the toolbar icon follows the Site settings and Chrome's grant of the page's own origin
 * (ticket My-Prompt-Manager-qsy6), on the extension as built and with real clicks.
 *
 * - On the page of a Custom site turned off, which Chrome granted, the click opens the side panel and adds
 *   no content script. Turned on then, as the side panel's switch does, the page gets its Prompts button with
 *   no reload and no second click, as it did when the click added the script, idle, to a site turned off.
 * - On the http page of a Custom site that is on, granted over https alone, the click adds nothing, and the
 *   side panel it opens says how to give access; a click there with the side panel open says it again. On the
 *   page of a site not added, it says nothing.
 *
 * The click is `Extensions.triggerAction` over CDP, as in toolbar-click-injection.spec.ts, so the browser
 * starts with no extension and installs the build whose manifest grants https://custom-site.example/*, as an
 * earlier add did. Playwright does not list the side panel among the pages: it is read, and drawn, over CDP.
 *
 * A click that adds nothing gives no sign of its own: the test waits for what the same click does tell (the
 * side panel, or the word left for it), then reads the page. The deterministic proof is
 * src/background/__tests__/background.actionClick.test.ts.
 *
 * Screenshots of the side panel with the Notification, light and dark: test-results/toolbar-click-site-settings/.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { BrowserContext, CDPSession, Page, Worker } from '@playwright/test';
import { chromium } from '@playwright/test';

import { applySiteSettingsChange, parseSiteSettings, SITE_SETTINGS_KEY } from '../../../src/services/siteSettings';
import type { CustomSite } from '../../../src/types';
import { WELCOME_KEY } from '../../../src/welcome/storage';
import { CUSTOM_SITE_EXTENSION_PATH, CUSTOM_SITE_HOSTNAME } from '../fixtures/custom-site-build';
import { expect, test } from '../fixtures/extension';
import { animationsDone } from '../utils/animations';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOT_DIR = 'test-results/toolbar-click-site-settings';
const ICON = '.prompt-library-icon-base';
const HTTPS_URL = `https://${CUSTOM_SITE_HOSTNAME}/chat`;
const HTTP_URL = `http://${CUSTOM_SITE_HOSTNAME}:3000/chat`;
const OTHER_URL = 'http://not-added.example/';
const NOTICE = 'No access to this site over http';
const ADVICE = 'Turn it off and on in Settings';

const site = (enabled: boolean): CustomSite => ({ hostname: CUSTOM_SITE_HOSTNAME, displayName: 'Local chat', enabled, dateAdded: 1_760_000_000_000 });

const PAGE = /* html */ `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><title>Local chat</title></head>
<body><label for="message">Message</label><textarea id="message" rows="6" cols="60"></textarea></body></html>`;

interface Clicked {
  context: BrowserContext;
  worker: Worker;
  extensionId: string;
  /** Opens the address in a tab of its own, brought to the front */
  open: (url: string) => Promise<Page>;
  /** A click on the toolbar icon, with this page in front */
  clickIcon: (page: Page) => Promise<void>;
  /** Evaluates an expression in the real side panel, or null when none is open */
  inSidePanel: (expression: string) => Promise<unknown>;
  /** The real side panel, as drawn */
  drawSidePanel: (file: string) => Promise<void>;
}

/** Chromium with the extension installed, the Welcome done, and the Site settings given */
const withExtension = async (
  customSites: CustomSite[],
  theme: 'light' | 'dark',
  watch: (context: BrowserContext) => void,
  run: (clicked: Clicked) => Promise<void>
): Promise<void> => {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mpm-click-settings-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: Boolean(process.env.CI),
    ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check'],
    timeout: process.env.CI ? 120_000 : 30_000
  });
  watch(context);
  try {
    for (const url of [HTTPS_URL, HTTP_URL, OTHER_URL]) {
      await context.route(`${new URL(url).origin}/**`, (route) =>
        route.request().resourceType() === 'document' ? route.fulfill({ status: 200, contentType: 'text/html', body: PAGE }) : route.abort());
    }
    const browser = context.browser();
    if (!browser) {
      throw new Error('The persistent context has no browser to open a CDP session on');
    }
    const cdp: CDPSession = await browser.newBrowserCDPSession();
    const { id: extensionId } = await cdp.send('Extensions.loadUnpacked', { path: CUSTOM_SITE_EXTENSION_PATH });
    const findWorker = () => context.serviceWorkers().find((candidate) => candidate.url().startsWith(`chrome-extension://${extensionId}/`));
    await expect.poll(() => findWorker() !== undefined, { timeout: 30_000 }).toBe(true);
    const worker = findWorker() as Worker;
    // The install's own records, before the seed goes over them
    await expect.poll(() => worker.evaluate(async (key) => key in (await chrome.storage.local.get(key)), WELCOME_KEY), { timeout: 30_000 }).toBe(true);
    await worker.evaluate(async ({ welcomeKey, siteKey, sites, chosenTheme }) => {
      const stored = await chrome.storage.local.get(welcomeKey);
      await chrome.storage.local.set({
        [welcomeKey]: { ...(stored[welcomeKey] as object), status: 'done' },
        [siteKey]: { platformChoices: {}, customSites: sites },
        settings: { theme: chosenTheme },
        interfaceMode: 'sidepanel'
      });
    }, { welcomeKey: WELCOME_KEY, siteKey: SITE_SETTINGS_KEY, sites: customSites, chosenTheme: theme });
    // Side panel mode: the icon has no popup, so a click fires chrome.action.onClicked
    await expect.poll(() => worker.evaluate(() => chrome.action.getPopup({}))).toBe('');

    const onSidePanel = async <T,>(method: string, params: Record<string, unknown>): Promise<T | null> => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      const panel = targetInfos.find((target) => target.type === 'page' && target.url.endsWith('/src/sidepanel.html'));
      if (!panel) {
        return null;
      }
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: panel.targetId, flatten: false });
      try {
        const answer = new Promise<T>((resolve) => {
          const handler = (event: { sessionId: string; message: string }): void => {
            const message = JSON.parse(event.message) as { id?: number; result?: T };
            if (event.sessionId === sessionId && message.id === 1) {
              cdp.off('Target.receivedMessageFromTarget', handler);
              resolve(message.result as T);
            }
          };
          cdp.on('Target.receivedMessageFromTarget', handler);
        });
        await cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id: 1, method, params }) });
        return await answer;
      } finally {
        await cdp.send('Target.detachFromTarget', { sessionId });
      }
    };

    await run({
      context,
      worker,
      extensionId,
      open: async (url) => {
        const page = await context.newPage();
        await page.goto(url);
        await expect(page.locator('#message')).toBeVisible();
        return page;
      },
      clickIcon: async (page) => {
        await page.bringToFront();
        const url = page.url();
        await expect
          .poll(() => worker.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.url))
          .toBe(url);
        const { targetInfos } = await cdp.send('Target.getTargets', { filter: [{ type: 'tab' }] });
        const target = targetInfos.find((info) => info.url === url);
        if (!target) {
          throw new Error(`No tab target at ${url}`);
        }
        await cdp.send('Extensions.triggerAction', { id: extensionId, targetId: target.targetId });
      },
      inSidePanel: async (expression) =>
        (await onSidePanel<{ result?: { value?: unknown } }>('Runtime.evaluate', { expression, returnByValue: true }))?.result?.value ?? null,
      drawSidePanel: async (file) => {
        const drawn = await onSidePanel<{ data: string }>('Page.captureScreenshot', { format: 'png' });
        await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
        await fs.writeFile(path.join(SCREENSHOT_DIR, file), Buffer.from(drawn?.data ?? '', 'base64'));
      }
    });
  } finally {
    await context.close();
    await fs.rm(userDataDir, { recursive: true, force: true });
  }
};

/** Whether the page holds a content script, read in the extension's world of it: only where Chrome lets the extension in */
const hasScript = (worker: Worker, url: string): Promise<boolean> =>
  worker.evaluate(async (address) => {
    const [tab] = (await chrome.tabs.query({})).filter((candidate) => candidate.url === address);
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id as number },
      func: () => (window as { __promptLibraryInjected?: boolean }).__promptLibraryInjected === true
    });
    return result?.result === true;
  }, url);

/** The Notification of the side panel, its text, or null when it shows none */
const NOTIFICATION = `document.querySelector('[data-testid="toast"]')?.textContent ?? null`;

test('on a Custom site turned off, a toolbar click adds no script; turned on, the page gets its Prompts button with no reload', async ({ extensionErrors }) => {
  test.slow();
  await withExtension([site(false)], 'light', extensionErrors.watch, async ({ worker, open, clickIcon, inSidePanel }) => {
    const page = await open(HTTPS_URL);
    expect(await hasScript(worker, HTTPS_URL), 'its page load added none').toBe(false);

    await clickIcon(page);

    // The side panel is open and drawn: the injection, which takes a few ms, had its time
    await expect.poll(() => inSidePanel(`document.querySelector('[data-testid="tab-settings"]') !== null`), { timeout: 30_000 }).toBe(true);
    await page.waitForTimeout(1000);
    expect(await hasScript(worker, HTTPS_URL), 'the click added none').toBe(false);
    expect(await inSidePanel(NOTIFICATION), 'and said nothing').toBeNull();

    // Turned on, as the side panel's switch does: one write of the Site settings, nothing sent to the tabs
    const stored = await worker.evaluate(async (key) => (await chrome.storage.local.get(key))[key], SITE_SETTINGS_KEY);
    const turnedOn = applySiteSettingsChange(parseSiteSettings(stored), { type: 'setCustomSiteEnabled', hostname: CUSTOM_SITE_HOSTNAME, enabled: true }, Date.now());
    await worker.evaluate(({ key, value }) => chrome.storage.local.set({ [key]: value }), { key: SITE_SETTINGS_KEY, value: turnedOn });

    await expect(page.locator(ICON)).toHaveCount(1, { timeout: 30_000 });
  });
});

for (const theme of ['light', 'dark'] as const) {
  test(`on the http page of a Custom site granted over https alone, a toolbar click adds nothing, and the side panel says how to give access (${theme})`, async ({ extensionErrors }) => {
    test.slow();
    await withExtension([site(true)], theme, extensionErrors.watch, async ({ worker, open, clickIcon, inSidePanel, drawSidePanel }) => {
      const page = await open(HTTP_URL);
      const other = await open(OTHER_URL);

      // The site not added first: its click opens the side panel, which says nothing
      await clickIcon(other);
      await expect.poll(() => inSidePanel(`document.querySelector('[data-testid="tab-settings"]') !== null`), { timeout: 30_000 }).toBe(true);
      await other.waitForTimeout(1000);
      expect(await inSidePanel(NOTIFICATION)).toBeNull();

      // The http page, the side panel open
      await clickIcon(page);
      await expect.poll(() => inSidePanel(NOTIFICATION), { timeout: 15_000 }).toBe(`${NOTICE}${ADVICE}`);
      await page.waitForTimeout(500);
      await drawSidePanel(`side-panel-${theme}.png`);
      await expect(page.locator(ICON)).toHaveCount(0);
      expect(await worker.evaluate(() => chrome.storage.session.get()), 'said once: nothing waits for another opening').toEqual({});

      // The side panel closed, the click that opens it says it too
      await inSidePanel('window.close()');
      await expect.poll(() => inSidePanel('true')).toBeNull();
      await clickIcon(page);
      await expect.poll(() => inSidePanel(NOTIFICATION), { timeout: 30_000 }).toBe(`${NOTICE}${ADVICE}`);
    });
  });
}

/**
 * The Notification is two lines high and can show over any Section, or in the editor: its two lines are
 * whole, and no control has a pixel under it (My-Prompt-Manager-apyz). The controls are read at every 2px of
 * the pill's box, the pill letting the pointer through. The side panel's page is opened in a tab, at the
 * widths a side panel takes, and the word a refused click leaves is written as the service worker writes it.
 */
for (const width of [320, 360, 400]) {
  test(`the word on a refused click is read whole and lies over no control, in a side panel ${String(width)}px wide`, async ({ context, storage, extensionId }) => {
    await seedLibrary(storage, { prompts: [createPromptSeed({ id: 'p1', title: 'Weekly status update' })] });
    const panel = await context.newPage();
    await panel.setViewportSize({ width, height: 600 });
    await panel.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
    const toast = panel.getByTestId('toast');

    /** The Notification shown over `place`, its lines and what is under it read */
    const refuseAClick = async (place: string): Promise<void> => {
      await panel.evaluate(async () => {
        const { id } = await chrome.windows.getCurrent();
        await chrome.storage.session.set({ [`siteAccessRefused:${String(id)}`]: true });
      });
      await expect(toast, place).toContainText(`${NOTICE}${ADVICE}`);
      await animationsDone(panel);
      const read = await toast.evaluate((pill: HTMLElement) => {
        const box = pill.getBoundingClientRect();
        const cut = Array.from(pill.querySelectorAll('[data-testid="toast-message"], [data-testid="toast-sub"]')).filter((line) => line.scrollWidth > line.clientWidth).length;
        const under = new Set<string>();
        pill.style.pointerEvents = 'none';
        for (let x = Math.ceil(box.left); x < box.right; x += 2) {
          for (let y = Math.ceil(box.top); y < box.bottom; y += 2) {
            const control = document.elementFromPoint(x, y)?.closest('button, input, textarea, select, a[href], [role="radio"], [role="tab"], [role="switch"]');
            if (control) {
              under.add((control.getAttribute('aria-label') ?? control.textContent ?? '').trim());
            }
          }
        }
        pill.style.pointerEvents = '';
        return { cut, under: [...under], inside: box.left >= 0 && box.right <= window.innerWidth };
      });
      expect(read, place).toEqual({ cut: 0, under: [], inside: true });
    };
    const closeNotification = async (): Promise<void> => {
      await panel.keyboard.press('Escape');
      await expect(toast).toHaveCount(0);
    };

    for (const section of ['library', 'categories', 'analytics', 'settings']) {
      await panel.getByTestId(`tab-${section}`).click();
      await expect(panel.getByTestId(`tab-${section}`)).toHaveAttribute('aria-selected', 'true');
      await animationsDone(panel);
      await refuseAClick(section);
      await closeNotification();
    }
    // Settings scrolls the furthest: its rows pass under the header
    for (const top of [120, 240]) {
      await panel.evaluate((to) => { document.querySelector('[data-scroll-container]')?.scrollTo({ top: to }); }, top);
      await refuseAClick(`settings, scrolled ${String(top)}px`);
      await closeNotification();
    }
    await panel.getByTestId('tab-library').click();
    await panel.getByRole('button', { name: /^Edit/ }).first().click();
    await expect(panel.getByLabel(/^Title/)).toBeVisible();
    await animationsDone(panel);
    // The last: in the editor, Escape is the editor's own
    await refuseAClick('editor');
    await panel.screenshot({ path: `${SCREENSHOT_DIR}/editor-${String(width)}.png` });
  });
}
