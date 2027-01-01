/**
 * E2E: a click on the toolbar icon follows the Site settings and Chrome's grant of the page's own origin
 * (ticket My-Prompt-Manager-qsy6), on the extension as built and with real clicks.
 *
 * - On the page of a Custom site turned off, which Chrome granted, the click opens the side panel and adds
 *   no content script. Its switch pressed in the side panel then, of this window or of another, the page gets
 *   its Prompts button with no reload and no second click, as it did when the click added the script, idle, to
 *   a site turned off. The same for a Platform, a tab left open across an update while it was off included.
 * - On the http page of a Custom site that is on, granted over https alone, the click adds nothing, and the
 *   side panel it opens says how to give access; a click there with the side panel open says it again. On the
 *   page of a site not added, it says nothing. No Element picker is offered on that page, its site being added.
 *
 * The click is `Extensions.triggerAction` over CDP, as in toolbar-click-injection.spec.ts, so the browser
 * starts with no extension and installs the build whose manifest grants https://custom-site.example/*, as an
 * earlier add did. Playwright does not list the side panel among the pages: it is read, and drawn, over CDP.
 *
 * A click that adds nothing gives no sign of its own: the test waits for what the same click does tell (the
 * side panel, or its Notification), then reads the page. The deterministic proof is
 * src/background/__tests__/background.actionClick.test.ts.
 *
 * Screenshots of the side panel with the Notification, light and dark: test-results/toolbar-click-site-settings/.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { BrowserContext, CDPSession, Page, Worker } from '@playwright/test';
import { chromium } from '@playwright/test';

import { SITE_SETTINGS_KEY } from '../../../src/services/siteSettings';
import type { CustomSite } from '../../../src/types';
import { WELCOME_KEY } from '../../../src/welcome/storage';
import { CUSTOM_SITE_EXTENSION_PATH, CUSTOM_SITE_HOSTNAME } from '../fixtures/custom-site-build';
import { copyDistWithManifest } from '../fixtures/dist-copy';
import { expect, test } from '../fixtures/extension';
import { updateExtensionInPlace } from '../fixtures/extension-update';
import { isHeaded } from '../fixtures/headed';
import { PLATFORM_FIELD, promptsButton, routePlatform } from '../fixtures/platform-pages';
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

type InSidePanel = <Result, Arg = undefined>(read: (arg: Arg) => Result, arg?: Arg) => Promise<Result | null>;

/** What Runtime.callFunctionOn answers: what the function returned, or the error it threw */
interface Called<Value> {
  result: { value?: Value };
  exceptionDetails?: { text: string; exception?: { description?: string } };
}

/** A control of the side panel: the first the selector finds, or the first of them that an element of this text labels */
interface Control {
  selector: string;
  labelledBy?: string;
}

interface Clicked {
  context: BrowserContext;
  worker: Worker;
  /** Updates the extension in place, to the build of dist/ at a later version. Resolves with its new service worker */
  update: () => Promise<Worker>;
  /** Opens the address in a tab of its own, brought to the front */
  open: (url: string) => Promise<Page>;
  /** A click on the toolbar icon, with this page in front */
  clickIcon: (page: Page) => Promise<void>;
  /** Runs a function in the real side panel's page, given its argument as `page.evaluate` gives it; null when none is open. Throws what the function throws */
  inSidePanel: InSidePanel;
  /** A real mouse click on a control of the side panel */
  pressInSidePanel: (control: Control) => Promise<void>;
  /** A real mouse click on the switch of a site, in the AI sites of the side panel's Settings */
  pressSwitch: (siteName: string) => Promise<void>;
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
  const extensionPath = await fs.mkdtemp(path.join(os.tmpdir(), 'mpm-click-settings-build-'));
  copyDistWithManifest(CUSTOM_SITE_EXTENSION_PATH, extensionPath, (manifest) => manifest);
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mpm-click-settings-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: !isHeaded(),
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
    const { id: extensionId } = await cdp.send('Extensions.loadUnpacked', { path: extensionPath });
    const findWorker = () => context.serviceWorkers().find((candidate) => candidate.url().startsWith(`chrome-extension://${extensionId}/`));
    await expect.poll(() => findWorker() !== undefined, { timeout: 30_000 }).toBe(true);
    let worker = findWorker() as Worker;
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

    type Send = <Result>(method: string, params: Record<string, unknown>) => Promise<Result | null>;
    const onSidePanel = async <Result,>(use: (send: Send) => Promise<Result | null>): Promise<Result | null> => {
      const { targetInfos } = await cdp.send('Target.getTargets');
      const panel = targetInfos.find((target) => target.type === 'page' && target.url.endsWith('/src/sidepanel.html'));
      if (!panel) {
        return null;
      }
      // It can close between the two
      const attached = await cdp.send('Target.attachToTarget', { targetId: panel.targetId, flatten: false }).catch(() => null);
      if (!attached) {
        return null;
      }
      const { sessionId } = attached;
      let lastId = 0;
      const send: Send = async <Answer,>(method: string, params: Record<string, unknown>) => {
        lastId += 1;
        const id = lastId;
        let stopListening = (): void => undefined;
        try {
          // Null when the side panel closes before it answers, as `window.close()` makes it
          const answer = new Promise<Answer | null>((resolve) => {
            const onMessage = (event: { sessionId: string; message: string }): void => {
              const message = JSON.parse(event.message) as { id?: number; result?: Answer };
              if (event.sessionId === sessionId && message.id === id) {
                // An error answers with no result
                resolve(message.result ?? null);
              }
            };
            const onClosed = (event: { sessionId: string }): void => {
              if (event.sessionId === sessionId) {
                resolve(null);
              }
            };
            cdp.on('Target.receivedMessageFromTarget', onMessage);
            cdp.on('Target.detachedFromTarget', onClosed);
            stopListening = () => {
              cdp.off('Target.receivedMessageFromTarget', onMessage);
              cdp.off('Target.detachedFromTarget', onClosed);
            };
          });
          // It can close before this too: no answer comes then
          const sent = await cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method, params }) }).then(() => true, () => false);
          return sent ? await answer : null;
        } finally {
          stopListening();
        }
      };
      try {
        return await use(send);
      } finally {
        // Gone already once the side panel has closed
        await cdp.send('Target.detachFromTarget', { sessionId }).catch(() => undefined);
      }
    };

    // The function is sent as it is written and its argument apart, so no value goes into code
    const inSidePanel: InSidePanel = (read, arg) =>
      onSidePanel(async (send) => {
        const page = await send<{ result: { objectId?: string } }>('Runtime.evaluate', { expression: 'globalThis' });
        const answer = page && await send<Called<ReturnType<typeof read>>>('Runtime.callFunctionOn', {
          objectId: page.result.objectId,
          functionDeclaration: read.toString(),
          arguments: [{ value: arg }],
          returnByValue: true
        });
        // The function threw: null would say that the side panel is closed
        if (answer?.exceptionDetails) {
          throw new Error(`In the side panel: ${answer.exceptionDetails.exception?.description ?? answer.exceptionDetails.text}`);
        }
        return answer?.result.value ?? null;
      });
    /** A real mouse click in the middle of the control, once it stands still */
    const pressInSidePanel = async (control: Control): Promise<void> => {
      let last: unknown = null;
      await expect.poll(async () => {
        const before = last;
        last = await inSidePanel(middleOf, control);
        return last !== null && last === before;
      }, { timeout: 30_000 }).toBe(true);
      const at = JSON.parse(last as string) as { x: number; y: number };
      for (const type of ['mousePressed', 'mouseReleased']) {
        if ((await onSidePanel((send) => send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 }))) === null) {
          throw new Error(`The side panel closed before it took the ${type} on ${control.labelledBy ?? control.selector}`);
        }
      }
    };

    await run({
      context,
      worker,
      update: async () => {
        worker = await updateExtensionInPlace(context, extensionId, extensionPath, '99.0.0');
        return worker;
      },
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
      inSidePanel,
      pressInSidePanel,
      pressSwitch: async (siteName) => {
        await pressInSidePanel(SETTINGS_TAB);
        await pressInSidePanel({ selector: '[role="switch"]', labelledBy: siteName });
      },
      drawSidePanel: async (file) => {
        const drawn = await onSidePanel((send) => send<{ data: string }>('Page.captureScreenshot', { format: 'png' }));
        if (!drawn) {
          throw new Error(`The side panel closed before it was drawn to ${file}`);
        }
        await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
        await fs.writeFile(path.join(SCREENSHOT_DIR, file), Buffer.from(drawn.data, 'base64'));
      }
    });
  } finally {
    await context.close();
    await fs.rm(userDataDir, { recursive: true, force: true });
    await fs.rm(extensionPath, { recursive: true, force: true });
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

const SETTINGS_TAB: Control = { selector: '[data-testid="tab-settings"]' };

/* Read in the side panel's page, by `inSidePanel` */

/** Whether the side panel is drawn */
const isDrawn = (): boolean => document.querySelector('[data-testid="tab-settings"]') !== null;

/** The text of its Notification, or `none`: null would be a side panel that is closed */
const notification = (none: string): string => document.querySelector('[data-testid="toast"]')?.textContent ?? none;
const NO_NOTIFICATION = 'no notification';

/** The middle of a control brought into view, as text to compare with the next reading; null while there is no such control */
const middleOf = ({ selector, labelledBy }: Control): string | null => {
  const found = [...document.querySelectorAll(selector)].find((control) =>
    labelledBy === undefined || (control.getAttribute('aria-labelledby') ?? '').split(' ').some((id) => document.getElementById(id)?.textContent?.trim() === labelledBy));
  if (!found) {
    return null;
  }
  found.scrollIntoView({ block: 'center', behavior: 'instant' });
  const box = found.getBoundingClientRect();
  return JSON.stringify({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
};

/** What tells that a page is the one opened first, never reloaded */
type MarkedWindow = typeof globalThis & { openedFirst?: boolean };

for (const where of ['the tab in front', 'a tab of another window'] as const) {
  test(`a toolbar click adds no script on a Custom site turned off, and its switch, pressed in the side panel, brings the Prompts button to ${where} with no reload; so does a Platform's`, async ({ extensionErrors }) => {
    test.slow();
    await withExtension([site(false)], 'light', extensionErrors.watch, async ({ context, worker, open, clickIcon, inSidePanel, pressSwitch }) => {
      const claudeUrl = await routePlatform(context, 'claude');
      await worker.evaluate(({ key, value }) => chrome.storage.local.set({ [key]: value }), {
        key: SITE_SETTINGS_KEY,
        value: { platformChoices: { 'claude.ai': false }, customSites: [site(false)] }
      });
      const custom = await open(HTTPS_URL);
      const claude = await context.newPage();
      await claude.goto(claudeUrl, { waitUntil: 'domcontentloaded' });
      await expect(claude.locator(PLATFORM_FIELD.claude)).toBeVisible();
      for (const page of [custom, claude]) {
        await page.evaluate(() => { (globalThis as MarkedWindow).openedFirst = true; });
      }
      expect(await hasScript(worker, HTTPS_URL), 'its page load added none').toBe(false);

      for (const [page, name, button] of [[custom, 'Local chat', custom.locator(ICON)], [claude, 'Claude', promptsButton(claude)]] as const) {
        await expect(button).toHaveCount(0);
        await clickIcon(page);
        // The side panel is open and drawn: the injection, which takes a few ms, had its time
        await expect.poll(() => inSidePanel(isDrawn), { timeout: 30_000 }).toBe(true);
        await page.waitForTimeout(1000);
        if (page === custom) {
          expect(await hasScript(worker, HTTPS_URL), 'the click added none').toBe(false);
        }
        expect(await inSidePanel(notification, NO_NOTIFICATION), 'and said nothing').toBe(NO_NOTIFICATION);

        if (where === 'a tab of another window') {
          // The side panel of the window clicked in closes, and the switch is pressed in another window's
          await inSidePanel(() => { window.close(); });
          await expect.poll(() => inSidePanel(() => true)).toBeNull();
          const opened = context.waitForEvent('page');
          await worker.evaluate((url) => chrome.windows.create({ url, focused: true }), OTHER_URL);
          const other = await opened;
          await expect(other.locator('#message')).toBeVisible();
          await clickIcon(other);
          await expect.poll(() => inSidePanel(isDrawn), { timeout: 30_000 }).toBe(true);
        }
        await pressSwitch(name);

        await expect(button, `${name}, ${where}`).toHaveCount(1, { timeout: 10_000 });
        expect(await page.evaluate(() => (globalThis as MarkedWindow).openedFirst), 'never reloaded').toBe(true);
        if (where === 'a tab of another window') {
          await inSidePanel(() => { window.close(); });
          await expect.poll(() => inSidePanel(() => true)).toBeNull();
          await context.pages().at(-1)?.close();
        }
      }
    });
  });
}

test('a Platform tab left open across an update while its Platform was off gets its Prompts button with no reload from the side panel\'s switch, not from the click', async ({ extensionErrors }) => {
  test.slow();
  await withExtension([], 'light', extensionErrors.watch, async ({ context, worker, open, update, clickIcon, inSidePanel, pressSwitch }) => {
    const claudeUrl = await routePlatform(context, 'claude');
    await worker.evaluate(({ key, value }) => chrome.storage.local.set({ [key]: value }), { key: SITE_SETTINGS_KEY, value: { platformChoices: { 'claude.ai': false }, customSites: [] } });
    // The window keeps a tab of its own: the update closes the pages of the extension
    await open(OTHER_URL);
    const claude = await context.newPage();
    await claude.goto(claudeUrl, { waitUntil: 'domcontentloaded' });
    await expect(claude.locator(PLATFORM_FIELD.claude)).toBeVisible();
    await claude.evaluate(() => { (globalThis as MarkedWindow).openedFirst = true; });

    const updated = await update();
    await clickIcon(claude);
    await expect.poll(() => inSidePanel(isDrawn), { timeout: 30_000 }).toBe(true);
    await claude.waitForTimeout(1000);
    expect(await hasScript(updated, claude.url()), 'neither the update nor the click added the new script').toBe(false);

    await pressSwitch('Claude');

    await expect(promptsButton(claude)).toHaveCount(1, { timeout: 10_000 });
    expect(await claude.evaluate(() => (globalThis as MarkedWindow).openedFirst), 'never reloaded').toBe(true);
  });
});

for (const theme of ['light', 'dark'] as const) {
  test(`on the http page of a Custom site granted over https alone, a toolbar click adds nothing, and the side panel says how to give access (${theme})`, async ({ extensionErrors }) => {
    test.slow();
    await withExtension([site(true)], theme, extensionErrors.watch, async ({ worker, open, clickIcon, inSidePanel, pressInSidePanel, drawSidePanel }) => {
      const page = await open(HTTP_URL);
      const other = await open(OTHER_URL);

      // The site not added first: its click opens the side panel, which says nothing
      await clickIcon(other);
      await expect.poll(() => inSidePanel(isDrawn), { timeout: 30_000 }).toBe(true);
      await other.waitForTimeout(1000);
      expect(await inSidePanel(notification, NO_NOTIFICATION)).toBe(NO_NOTIFICATION);

      // The http page, the side panel open
      await clickIcon(page);
      await expect.poll(() => inSidePanel(notification, NO_NOTIFICATION), { timeout: 15_000 }).toBe(`${NOTICE}${ADVICE}`);
      await page.waitForTimeout(500);
      await drawSidePanel(`side-panel-${theme}.png`);
      await expect(page.locator(ICON)).toHaveCount(0);
      expect(await worker.evaluate(() => chrome.storage.session.get()), 'and nothing is stored').toEqual({});

      // The way it gives is the only one there: no Element picker to press, the site being added already
      await pressInSidePanel(SETTINGS_TAB);
      await expect.poll(() => inSidePanel(() => [...document.querySelectorAll('button')].find((button) => /Add a custom site/.test(button.textContent))?.disabled)).toBe(true);
      expect(await inSidePanel(() => [...document.querySelectorAll('button')].filter((button) => /Pick Element|Place the icon|Place again/.test(button.textContent)).length)).toBe(0);

      // The side panel closed, the click that opens it says it too
      await inSidePanel(() => { window.close(); });
      await expect.poll(() => inSidePanel(() => true)).toBeNull();
      await clickIcon(page);
      await expect.poll(() => inSidePanel(notification, NO_NOTIFICATION), { timeout: 30_000 }).toBe(`${NOTICE}${ADVICE}`);
    });
  });
}

/**
 * The Notification is two lines high and can show over any Section, or in the editor: its two lines are
 * whole, and no control has a pixel under it (My-Prompt-Manager-apyz). The controls are read at every 2px of
 * the pill's box, the pill letting the pointer through. The side panel's page is opened in a tab, at the
 * widths a side panel takes, and told of a refused click as the service worker tells it, its answer given here.
 */
for (const width of [320, 360, 400]) {
  test(`the word on a refused click is read whole and lies over no control, in a side panel ${String(width)}px wide`, async ({ context, storage, extensionId }) => {
    const worker = context.serviceWorkers().find((candidate) => candidate.url().startsWith(`chrome-extension://${extensionId}/`)) as Worker;
    await seedLibrary(storage, { prompts: [createPromptSeed({ id: 'p1', title: 'Weekly status update' })] });
    const panel = await context.newPage();
    await panel.addInitScript(() => {
      const send = chrome.runtime.sendMessage.bind(chrome.runtime) as (message: unknown) => Promise<unknown>;
      const answer = async (message: { type?: string }): Promise<unknown> => (message.type === 'TAKE_REFUSED_CLICK' ? { refused: true } : send(message));
      Object.assign(chrome.runtime, { sendMessage: answer });
    });
    await panel.setViewportSize({ width, height: 600 });
    await panel.goto(`chrome-extension://${extensionId}/src/sidepanel.html`);
    const toast = panel.getByTestId('toast');

    /** The Notification shown over `place`, its lines and what is under it read */
    const refuseAClick = async (place: string): Promise<void> => {
      await worker.evaluate(() => chrome.runtime.sendMessage({ type: 'ACTION_CLICK_REFUSED' }).catch(() => undefined));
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
