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
 * One listener goes later: that of a key typed after a `//` and still down as the site is turned off
 * (My-Prompt-Manager-hlok). An Enter held down would repeat on the page and send the message.
 *
 * The content script's listeners are read over CDP (fixtures/content-script-world.ts).
 */

import type { Page } from '@playwright/test';

import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { contentScriptWorld, holdLibrary, IDLE, type Listener, ON_A_SITE_TURNED_ON } from '../fixtures/content-script-world';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { draft, openDraft, typeAtPace } from '../fixtures/keys-in-a-burst';
import { enterKeys, expectSelectorOpen, openPlatform, PLATFORM_FIELD, promptSelector, promptsButton } from '../fixtures/platform-pages';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const prompt = createPromptSeed({ id: 'summary', title: 'Summarize', content: 'Summarize this thread.', category: DEFAULT_CATEGORY });

/** Turns Claude on or off as its switch in Settings does: in the Site settings in storage, which the content script follows */
const switchClaude = (storage: ExtensionStorage, on: boolean) =>
  storage.seed({ promptLibrarySettings: { platformChoices: { 'claude.ai': on }, customSites: [], debugMode: false } });

/**
 * What a page turned off while open keeps of its time on, none of it the focus, the keys, the text
 * or the address: React's listener of the selection changes, which React adds to the document the
 * first time the Prompt selector renders and never takes off, and the icon placement repair's
 * listeners of the page shown again from the back/forward cache or activated after a prerender
 * (src/content/core/placement-repair.ts), which the injector's full cleanup takes off.
 */
const KEPT_FROM_ITS_TIME_ON: Listener[] = ['document prerenderingchange', 'document selectionchange', 'window pageshow'];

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

  test('with an Enter typed after a // still held down: the page has none of it, and nothing listens once it is up', async ({ context, storage, extensionId }) => {
    const { page, cdp } = await openDraft(context, storage, 'claude');
    const world = await contentScriptWorld(page, extensionId);
    const listeners = async () => (await world.listeners()).filter((listener) => !KEPT_FROM_ITS_TIME_ON.includes(listener));
    // Some sites send the message as Enter goes up
    await page.evaluate(() => {
      document.addEventListener('keyup', ({ key }) => { document.body.dataset.up = `${document.body.dataset.up ?? ''}${key} `; });
    });
    const keysUp = () => page.evaluate(() => document.body.dataset.up ?? '');
    // Never read: the opening goes on until the site is turned off
    await holdLibrary(page, extensionId);
    await typeAtPace(cdp, '//su', 30);
    const enter = (type: 'keyDown' | 'keyUp', autoRepeat = false) =>
      cdp.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, autoRepeat, ...(type === 'keyDown' && { text: '\r' }) });
    await enter('keyDown');

    await switchClaude(storage, false);
    await expect(promptsButton(page)).toHaveCount(0);
    // The letters are the field's again, and the keys are all the script still hears
    await expect.poll(() => draft(page, 'claude')).toBe('Hi su');
    expect(await listeners()).toEqual([...IDLE, 'window blur', 'window keydown', 'window keyup'].sort());
    await enter('keyDown', true);
    expect([await enterKeys(page), await draft(page, 'claude')]).toEqual([0, 'Hi su']);

    await enter('keyUp');
    await expect.poll(listeners).toEqual(IDLE);
    expect(await keysUp()).not.toContain('Enter');
    // The next one is the page's
    await page.keyboard.press('Enter');
    expect([await enterKeys(page), await keysUp()]).toEqual([1, expect.stringContaining('Enter')]);
    await world.detach();
  });
});
