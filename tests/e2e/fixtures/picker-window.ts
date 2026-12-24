/**
 * A real picker window, opened by the service worker as the action popup asks it to
 * (OPEN_PICKER_WINDOW), so its closing is a window's, which most specs, on popup.html?picker=true in a
 * tab, do not have.
 */
import { type BrowserContext, expect, type Page, type Worker } from '@playwright/test';

/**
 * Opens the picker window for the tab at `url`, asked for by `opener`, a page of the extension. It opens
 * on a blank page, then loads the picker's: Playwright attaches to a window as it opens, and a page of the
 * extension it opens on has no chrome.storage.
 */
export const openPickerWindow = async (background: Page | Worker, opener: Page, url: string): Promise<Page> => {
  const worker = background as Worker;
  await worker.evaluate(() => {
    const create = chrome.windows.create.bind(chrome.windows);
    Object.assign(chrome.windows, { create: async (options: chrome.windows.CreateData) => {
      Object.assign(chrome.windows, { create });
      Object.assign(globalThis, { __pickerUrl: options.url });
      return create({ ...options, url: 'about:blank' });
    } });
  });
  const opened = opener.context().waitForEvent('page');
  await opener.evaluate(async (site) => {
    const [tab] = await chrome.tabs.query({ url: `${site}*` });
    await chrome.runtime.sendMessage({ type: 'OPEN_PICKER_WINDOW', data: { tabId: tab.id } });
  }, url);
  const pickerWindow = await opened;
  await pickerWindow.goto(await worker.evaluate(() => (globalThis as unknown as { __pickerUrl: string }).__pickerUrl));
  return pickerWindow;
};

/** Add a custom site, Manual Configuration, Pick Element, in a picker window or a side panel in a tab, on Settings */
export const pressPickElement = async (surface: Page): Promise<void> => {
  const section = surface.getByRole('region', { name: 'AI sites' });
  await section.getByRole('button', { name: /Add a custom site/ }).click();
  await section.getByRole('button', { name: /Manual Configuration/ }).click();
  await section.getByRole('button', { name: 'Pick Element', exact: true }).click();
};

/** A page with this HTML at `url`, 1000 x 600, with the picker on it, started from a picker window, whose form takes the element picked */
export const openWithPicker = async (
  context: BrowserContext, opener: Page, background: Page | Worker, extensionId: string, { url, html }: { url: string; html: string }
): Promise<{ site: Page; form: Page }> => {
  await context.route(`${url}**`, (route) => route.fulfill({ contentType: 'text/html', body: html }));
  await opener.goto(`chrome-extension://${extensionId}/src/analytics.html`);
  const site = await context.newPage();
  await site.setViewportSize({ width: 1000, height: 600 });
  await site.goto(url);
  const form = await openPickerWindow(background, opener, url);
  await pressPickElement(form);
  await expect(site.locator('#mpm-element-picker-overlay')).toHaveCount(1, { timeout: 15_000 });
  await site.bringToFront();
  return { site, form };
};

/**
 * Listens in the form for its next pick, and gives the wait for that pick's selector. Await it before the click,
 * which is on another page: nothing else puts the listener there first
 */
export const listenForPick = async (form: Page): Promise<() => Promise<string>> => {
  // In an object: a promise by itself would be waited for here
  const pick = await form.evaluateHandle(() => ({ selector: new Promise<string>((resolve) => {
    chrome.runtime.onMessage.addListener((message: { type?: string; data?: { selector?: string } }) => {
      if (message.type === 'ELEMENT_PICKER_RESULT') { resolve(message.data?.selector ?? ''); }
    });
  }) }));
  return () => pick.evaluate(({ selector }) => selector);
};
