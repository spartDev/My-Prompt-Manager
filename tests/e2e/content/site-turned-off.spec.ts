/**
 * E2E: a Platform turned off in Settings (My-Prompt-Manager-9rq3)
 *
 * The privacy policy says that on a site you turned off the extension's script does not listen to
 * the focus, the keys or the text you type, and does not follow the page's address
 * (privacy-policy.md, "What the extension reads on a site"). On the Claude stand-in, turned off, the
 * built content script starts and follows the Site settings, but it has none of those listeners: it
 * hears only its own errors and the page being hidden or left. Turned on without a reload, the
 * Prompts button and `//` come back, with those listeners; turned off again, they go.
 * src/content/core/__tests__/injector-site-off.test.ts proves as well that the injector reads no
 * address of the page while its site is off, and forgets the fields that held the focus when the
 * site is turned off.
 *
 * The content script's listeners are those DevTools lists for the page's document and window in the
 * extension's own world of the page (`DOMDebugger.getEventListeners` over CDP): the content script
 * runs in that world, the page's own scripts in another, whose listeners are not listed.
 */

import type { Page } from '@playwright/test';

import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { expectSelectorOpen, openPlatform, PLATFORM_FIELD, promptSelector, promptsButton } from '../fixtures/platform-pages';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const prompt = createPromptSeed({ id: 'summary', title: 'Summarize', content: 'Summarize this thread.', category: DEFAULT_CATEGORY });

/** Turns Claude on or off as its switch in Settings does: in the Site settings in storage, which the content script follows */
const switchClaude = (storage: ExtensionStorage, on: boolean) =>
  storage.seed({ promptLibrarySettings: { platformChoices: { 'claude.ai': on }, customSites: [], debugMode: false } });

/** A listener of the content script: on the page's document or window, and the event it hears */
type Listener = `${'document' | 'window'} ${string}`;

/**
 * The extension's world in the page, where its content script runs, reached over CDP. `listeners`
 * lists, sorted, the listeners that world has on the page's document and window.
 */
const contentScriptWorld = async (page: Page, extensionId: string) => {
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
    listeners: async () => [...(await listenersOf('document')), ...(await listenersOf('window'))].sort(),
    detach: () => cdp.detach(),
  };
};

/** What the content script listens to on a site turned off: its own errors, and the page being hidden or left */
const IDLE: Listener[] = ['document visibilitychange', 'window beforeunload', 'window error', 'window pagehide', 'window unhandledrejection'];

/**
 * What a page turned off while open keeps of its time on, none of it the focus, the keys, the text
 * or the address: React's listener of the selection changes, which React adds to the document the
 * first time the Prompt selector renders and never takes off, and the icon placement repair's
 * listeners of the page shown again from the back/forward cache or activated after a prerender
 * (src/content/core/placement-repair.ts), which the injector's full cleanup takes off.
 */
const KEPT_FROM_ITS_TIME_ON: Listener[] = ['document prerenderingchange', 'document selectionchange', 'window pageshow'];

/** Among the listeners of a site turned on: of the focus (where the caret is the user's), of the keys (`//`) and of the address */
const ON_A_SITE_TURNED_ON: Listener[] = ['document focusin', 'document keydown', 'window popstate'];

/** Types `//` in Claude's field and waits for the Prompt selector, then closes it */
const openAndCloseByTyping = async (page: Page) => {
  await page.locator(PLATFORM_FIELD.claude).click();
  await page.keyboard.type('//');
  await expectSelectorOpen(page);
  await page.keyboard.press('Escape');
  await expect(promptSelector(page)).toBeHidden();
};

test.describe('A Platform turned off in Settings', () => {
  test('the content script hears neither the focus, the keys, the text typed nor the address; turned on, the Prompts button and // come back without a reload; turned off again, they go', async ({ context, storage, extensionId }) => {
    await seedLibrary(storage, { prompts: [prompt], settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup' } });
    await switchClaude(storage, false);
    const page = await openPlatform(context, 'claude');
    const world = await contentScriptWorld(page, extensionId);
    await expect.poll(world.started, { message: 'the content script has read the Site settings' }).toBe(true);

    expect(await world.listeners()).toEqual(IDLE);
    await expect(promptsButton(page)).toHaveCount(0);

    // Turned on, the page as it is: the Prompts button is placed and // opens the selector
    await switchClaude(storage, true);
    await expect(promptsButton(page)).toHaveCount(1);
    expect(await world.listeners()).toEqual(expect.arrayContaining(ON_A_SITE_TURNED_ON));
    await openAndCloseByTyping(page);

    // Turned off again: the button goes, and so do the listeners of the focus, the keys and the address
    await switchClaude(storage, false);
    await expect(promptsButton(page)).toHaveCount(0);
    await expect.poll(world.listeners).toEqual([...IDLE, ...KEPT_FROM_ITS_TIME_ON].sort());

    // And on once more: all of it comes back
    await switchClaude(storage, true);
    await expect(promptsButton(page)).toHaveCount(1);
    expect(await world.listeners()).toEqual(expect.arrayContaining(ON_A_SITE_TURNED_ON));
    await openAndCloseByTyping(page);

    await world.detach();
  });
});
