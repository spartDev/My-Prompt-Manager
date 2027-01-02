/**
 * Keys sent as a fast typist's reach the page: without waiting for it, while it is busy. Playwright's
 * keyboard waits for the page after each key, so a page busy with the last one never has two to handle.
 *
 * The page is held busy at a precise moment by a synchronous request (`window.__holdPage`), and the keys
 * are sent meanwhile: Chrome gives them to the page once it goes on, before any timer.
 */
import type { BrowserContext, CDPSession, Page } from '@playwright/test';

import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { createPromptSeed, seedLibrary } from '../utils/storage';

import { type ExtensionStorage, expect } from './extension';
import { type EditorFixture, openPlatform, PLATFORM_FIELD, type PlatformFixture, promptSelector, promptsButton } from './platform-pages';

export type Fixture = PlatformFixture | EditorFixture;

export const prompt = createPromptSeed({ id: 'summary', title: 'Summarize', content: 'Summarize this thread.', category: DEFAULT_CATEGORY });
/** First in the list, and the one the last letter of 'summar' finds */
const other = createPromptSeed({ id: 'review', title: 'Review', content: 'Review this diff.', category: DEFAULT_CATEGORY });

const HOLD_PATH = '/__e2e__/hold';
/** How long the page stays held once the keys are sent: they reach it before it goes on */
const HOLD_MS = 100;

/** The page's own world, where `openDraft` puts `__holdPage`: the page does nothing else until the request is answered */
export type HeldWindow = { __holdPage: () => void };

/** Opens the Platform's page with `text` in its field */
export const openDraft = async (context: BrowserContext, storage: ExtensionStorage, platform: Fixture, text = 'Hi ') => {
  await seedLibrary(storage, { prompts: [other, prompt], settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup' } });
  const page = await openPlatform(context, platform);
  await expect(promptsButton(page)).toHaveCount(1);
  await page.locator(PLATFORM_FIELD[platform]).click();
  await page.keyboard.type(text);
  await page.evaluate((path) => {
    (window as unknown as HeldWindow).__holdPage = () => {
      const request = new XMLHttpRequest();
      request.open('GET', path, false);
      request.send();
    };
  }, HOLD_PATH);
  return { page, cdp: await context.newCDPSession(page) };
};

/** Does `act`, which makes the page call `__holdPage`, and sends `keys` while the page is held */
export const typeHeld = async (page: Page, act: () => Promise<void>, keys: () => Promise<unknown>[]): Promise<void> => {
  const held = new Promise<Promise<unknown>[]>((resolve, reject) => {
    page.route(`**${HOLD_PATH}`, async (route) => {
      let answered = 0;
      const sent = keys();
      for (const key of sent) {
        void key.then(() => { answered++; });
      }
      await new Promise((goOn) => { setTimeout(goOn, HOLD_MS); });
      expect(answered, 'the page answers no key while it is held').toBe(0);
      await route.fulfill({ status: 200, body: '' });
      resolve(sent);
    }, { times: 1 }).catch(reject);
  });
  await act();
  await Promise.all(await held);
};

/** The keys that are not a letter: their code, and the number Windows gives them */
const NAMED_KEYS: Record<string, [code: string, number: number]> = {
  Enter: ['Enter', 13], Escape: ['Escape', 27], ArrowLeft: ['ArrowLeft', 37], ' ': ['Space', 32], '/': ['Slash', 191],
};
const CONTROL = process.platform === 'darwin' ? 4 : 2;

/** One key, sent without waiting for the page */
export const pressKey = (cdp: CDPSession, key: string): Promise<unknown>[] => {
  const [code, windowsVirtualKeyCode] = NAMED_KEYS[key] ?? [`Key${key.toUpperCase()}`, key.toUpperCase().charCodeAt(0)];
  const pressed = { key, code, windowsVirtualKeyCode };
  const text = key === 'Enter' ? '\r' : key;
  return [
    cdp.send('Input.dispatchKeyEvent', text.length > 1 ? { type: 'rawKeyDown', ...pressed } : { type: 'keyDown', ...pressed, text }),
    cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...pressed }),
  ];
};
export const typeLetters = (cdp: CDPSession, letters: string): Promise<unknown>[] => [...letters].flatMap((letter) => pressKey(cdp, letter));

/** Command+V, or Control+V: a shortcut of the browser rather than text */
export const pressPaste = (cdp: CDPSession): Promise<unknown>[] => {
  const pressed = { key: 'v', code: 'KeyV', windowsVirtualKeyCode: 86, modifiers: CONTROL };
  return [
    cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...pressed, commands: ['paste'] }),
    cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...pressed }),
  ];
};

/** Types `text`, a key every `delay` ms whatever the page does, as on a keyboard */
export const typeAtPace = async (cdp: CDPSession, text: string, delay: number): Promise<void> => {
  const start = performance.now();
  const sent: Promise<unknown>[] = [];
  for (const [at, key] of [...text].entries()) {
    await new Promise((goOn) => { setTimeout(goOn, Math.max(0, start + at * delay - performance.now())); });
    sent.push(...pressKey(cdp, key));
  }
  await Promise.all(sent);
};

/** The search field of the open Prompt selector */
export const search = (page: Page) => promptSelector(page).getByRole('combobox', { name: 'Search prompts' });

/** What the field holds: a <textarea>'s value, or an editor's text */
export const draft = (page: Page, platform: Fixture) => page.locator(PLATFORM_FIELD[platform]).evaluate((element) =>
  (element instanceof HTMLTextAreaElement ? element.value : (element.textContent ?? '')).replace(/\u00a0/g, ' '));
