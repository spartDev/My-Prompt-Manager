/**
 * What the built content script listens to in a page. Its listeners are those DevTools lists for the
 * page's document and window in the extension's own world of the page (`DOMDebugger.getEventListeners`
 * over CDP): the content script runs in that world, the page's own scripts in another, whose listeners
 * are not listed.
 */
import { expect, type Page } from '@playwright/test';

/** A listener of the content script: on the page's document or window, and the event it hears */
export type Listener = `${'document' | 'window'} ${string}`;

/** What the content script listens to on a site turned off: its own errors, and the page being hidden or left */
export const IDLE: Listener[] = ['document visibilitychange', 'window error', 'window pagehide', 'window unhandledrejection'];

/** Among the listeners of a site turned on: of the focus (where the caret is the user's), of the keys (`//`) and of the address */
export const ON_A_SITE_TURNED_ON: Listener[] = ['document focusin', 'document keydown', 'window popstate'];

/**
 * The extension's world in the page, where its content script runs, reached over CDP. `listeners`
 * lists, sorted, the listeners that world has on the page's document and window. An extension updated
 * since has a second world in the page, for its new version; this one stays the first.
 */
export const contentScriptWorld = async (page: Page, extensionId: string) => {
  const cdp = await page.context().newCDPSession(page);
  const worlds: number[] = [];
  cdp.on('Runtime.executionContextCreated', ({ context }) => {
    if (context.origin === `chrome-extension://${extensionId}`) {
      worlds.push(context.id);
    }
  });
  // Runtime.enable announces the worlds already in the page
  await cdp.send('Runtime.enable');
  await expect.poll(() => worlds.length, { message: 'the content script has its world in the page' }).toBe(1);
  const [contextId] = worlds;

  const listenersOf = async (target: 'document' | 'window'): Promise<Listener[]> => {
    const { result } = await cdp.send('Runtime.evaluate', { expression: target, contextId });
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', { objectId: result.objectId ?? '' });
    return listeners.map(({ type }): Listener => `${target} ${type}`);
  };

  return {
    /** Whether the content script has done its start in the page: the Site settings read */
    started: async () => {
      const { result } = await cdp.send('Runtime.evaluate', {
        expression: 'window.__promptLibraryDebug?.isInitialized() === true',
        contextId,
        returnByValue: true,
      });
      return result.value === true;
    },
    /** Runs `expression` there: what the content script finds of `chrome` can be changed for one page */
    evaluate: async (expression: string) => {
      const { exceptionDetails } = await cdp.send('Runtime.evaluate', { expression, contextId });
      expect(exceptionDetails, expression).toBeUndefined();
    },
    listeners: async () => [...(await listenersOf('document')), ...(await listenersOf('window'))].sort(),
    detach: () => cdp.detach(),
  };
};

/** The Library never answers: the opening ends another way */
export const silenceLibrary = async (page: Page, extensionId: string): Promise<void> => {
  await (await contentScriptWorld(page, extensionId)).evaluate('chrome.storage.local.get = () => { /* never answers */ };');
};

/** The Library answers once the function this returns is called */
export const holdLibrary = async (page: Page, extensionId: string): Promise<() => Promise<unknown>> => {
  const world = await contentScriptWorld(page, extensionId);
  await world.evaluate(`{
    const area = chrome.storage.local;
    const get = area.get.bind(area);
    const asked = [];
    area.get = (keys, done) => { asked.push(() => { get(keys, done); }); };
    globalThis.__readLibrary = () => { area.get = get; for (const read of asked) { read(); } };
  }`);
  return () => world.evaluate('__readLibrary()');
};
