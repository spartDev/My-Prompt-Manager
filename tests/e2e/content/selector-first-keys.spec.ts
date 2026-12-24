/**
 * E2E: what the user types in the instant the Prompt selector shows (My-Prompt-Manager-gmrk)
 *
 * The selector used to open, take the focus and listen to its search field in three tasks. What was typed
 * after the first went to the page, its Enter too, which sends the message; letters typed after the second
 * replaced one another ('summar' left 'r').
 *
 * Such an instant lasts a few milliseconds. The page is held in it by a synchronous request, as a page
 * busy with its own work is, and the keys are sent meanwhile: they are the first thing Chrome gives the
 * page once it goes on.
 */

import type { BrowserContext, CDPSession, Page } from '@playwright/test';

import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { insertionPill } from '../fixtures/insertion-flow';
import { type EditorFixture, enterKeys, openPlatform, PLATFORM_FIELD, type PlatformFixture, promptSelector, promptsButton } from '../fixtures/platform-pages';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const prompt = createPromptSeed({ id: 'summary', title: 'Summarize', content: 'Summarize this thread.', category: DEFAULT_CATEGORY });
/** First in the list, and the one the last letter of 'summar' finds */
const other = createPromptSeed({ id: 'review', title: 'Review', content: 'Review this diff.', category: DEFAULT_CATEGORY });

/** Where the page is held: as the Prompts button says the selector is open, or as the selector takes the focus */
const INSTANTS = ['opens', 'takes the focus'] as const;
type Instant = (typeof INSTANTS)[number];

const HOLD_PATH = '/__e2e__/hold';
/** How long the page stays held once the keys are sent: they reach it before it goes on */
const HOLD_MS = 100;

/** Opens the Platform's page with 'Hi ' in its field */
const openDraft = async (context: BrowserContext, storage: ExtensionStorage, platform: PlatformFixture | EditorFixture) => {
  await seedLibrary(storage, { prompts: [other, prompt], settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup' } });
  const page = await openPlatform(context, platform);
  await expect(promptsButton(page)).toHaveCount(1);
  await page.locator(PLATFORM_FIELD[platform]).click();
  await page.keyboard.type('Hi ');
  return { page, cdp: await context.newCDPSession(page) };
};

/** Types `//`, and sends `keys` while the page is held in `instant` */
const typeSlashesThen = async (page: Page, instant: Instant, keys: () => Promise<unknown>[]): Promise<void> => {
  await page.evaluate(([path, at]) => {
    const hold = (): void => {
      const request = new XMLHttpRequest();
      request.open('GET', path, false);
      request.send();
    };
    if (at === 'takes the focus') {
      const onFocus = (event: FocusEvent): void => {
        if (event.target instanceof Element && event.target.id === 'mpm-prompt-selector') {
          document.removeEventListener('focusin', onFocus, true);
          hold();
        }
      };
      document.addEventListener('focusin', onFocus, true);
      return;
    }
    new MutationObserver((_records, observer) => {
      if (document.querySelector('.prompt-library-pill[aria-expanded="true"]')) {
        observer.disconnect();
        hold();
      }
    }).observe(document.body, { subtree: true, attributeFilter: ['aria-expanded'] });
  }, [HOLD_PATH, instant] as const);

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
  await page.keyboard.type('//');
  await Promise.all(await held);
};

const VIRTUAL_KEYS: Record<string, number> = { Enter: 13, Escape: 27 };

/** One key, sent without waiting for the page; with `commands`, a shortcut of the browser rather than text */
const pressKey = (cdp: CDPSession, key: string, commands?: string[]): Promise<unknown>[] => {
  const pressed = { key, code: key in VIRTUAL_KEYS ? key : `Key${key.toUpperCase()}`, windowsVirtualKeyCode: VIRTUAL_KEYS[key] ?? key.toUpperCase().charCodeAt(0) };
  const text = key === 'Enter' ? '\r' : key;
  return [
    cdp.send('Input.dispatchKeyEvent', commands || key === 'Escape' ? { type: 'rawKeyDown', ...pressed, commands } : { type: 'keyDown', ...pressed, text }),
    cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...pressed }),
  ];
};
const typeLetters = (cdp: CDPSession, letters: string): Promise<unknown>[] => [...letters].flatMap((letter) => pressKey(cdp, letter));

const search = (page: Page) => promptSelector(page).getByRole('combobox', { name: 'Search prompts' });
/** What the field holds: a <textarea>'s value, or an editor's text */
const draft = (page: Page, platform: PlatformFixture | EditorFixture) => page.locator(PLATFORM_FIELD[platform]).evaluate((element) =>
  (element instanceof HTMLTextAreaElement ? element.value : (element.textContent ?? '')).replace(/\u00a0/g, ' '));

test.describe('Typing in the instant the Prompt selector shows', () => {
  for (const instant of INSTANTS) {
    test(`as it ${instant}: six letters at once are the search, in order, 20 times in a row`, async ({ context, storage }) => {
      const { page, cdp } = await openDraft(context, storage, 'claude');
      for (let time = 1; time <= 20; time++) {
        await typeSlashesThen(page, instant, () => typeLetters(cdp, 'summar'));
        await expect(search(page), `time ${String(time)}`).toHaveValue('summar');
        expect(await draft(page, 'claude'), `time ${String(time)}`).toBe('Hi ');
        // Out of the search, then out of the selector
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        await expect(promptSelector(page)).toBeHidden();
      }
    });

    // A <textarea>, and the editors of ChatGPT and Perplexity
    for (const platform of ['copilot', 'chatgpt-editor', 'perplexity-editor'] as const) {
      test(`${platform}, as it ${instant}: the letters then Enter insert the Prompt they find, and no Enter reaches the page`, async ({ context, storage }) => {
        const { page, cdp } = await openDraft(context, storage, platform);
        await typeSlashesThen(page, instant, () => [...typeLetters(cdp, 'summar'), ...pressKey(cdp, 'Enter')]);
        await expect(insertionPill(page)).toHaveAttribute('data-kind', 'inserted');
        expect(await draft(page, platform)).toBe(`Hi ${prompt.content}`);
        expect(await enterKeys(page)).toBe(0);
      });
    }

    test(`as it ${instant}: Escape closes it, and the letters after it are in the draft`, async ({ context, storage }) => {
      const { page, cdp } = await openDraft(context, storage, 'claude');
      await typeSlashesThen(page, instant, () => [...pressKey(cdp, 'Escape'), ...typeLetters(cdp, 'you')]);
      await expect(promptSelector(page)).toBeHidden();
      expect(await draft(page, 'claude')).toBe('Hi you');
    });

    test(`as it ${instant}: an input method composes in the search`, async ({ context, storage }) => {
      const { page, cdp } = await openDraft(context, storage, 'claude');
      const compose = (text: string) => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
      await typeSlashesThen(page, instant, () => [compose('s'), compose('す'), compose('すむ'), cdp.send('Input.insertText', { text: '要' }), compose('や'), compose('やく')]);
      await expect(search(page), 'one word written, the next one being composed').toHaveValue('要やく');
      await cdp.send('Input.insertText', { text: '約' });
      await expect(search(page)).toHaveValue('要約');
      expect(await draft(page, 'claude')).toBe('Hi ');
    });
  }

  test('a paste goes in the search, whole', async ({ context, storage }) => {
    const { page, cdp } = await openDraft(context, storage, 'claude');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.evaluate(() => navigator.clipboard.writeText('Summarize this'));
    for (const instant of INSTANTS) {
      await typeSlashesThen(page, instant, () => pressKey(cdp, 'v', ['paste']));
      await expect(search(page), `as it ${instant}`).toHaveValue('Summarize this');
      expect(await draft(page, 'claude'), `as it ${instant}`).toBe('Hi ');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await expect(promptSelector(page)).toBeHidden();
    }
  });
});

/** What a page's own script does as it sees the selector enter; each gave the selector the focus last in 2.0.1 */
const REACTIONS = ['at once', 'in a promise', 'in a task'] as const;

test.describe('A page that reacts as the Prompt selector opens', () => {
  for (const when of REACTIONS) {
    test(`gives its field the focus ${when}: the letters are the search, and Enter does not reach it`, async ({ context, storage }) => {
      const { page } = await openDraft(context, storage, 'claude');
      await page.evaluate(([selector, moment]) => {
        const focusField = (): void => { document.querySelector<HTMLElement>(selector)?.focus(); };
        new MutationObserver((_records, observer) => {
          if (!document.getElementById('mpm-prompt-selector')) { return; }
          observer.disconnect();
          if (moment === 'at once') { focusField(); }
          if (moment === 'in a promise') { void Promise.resolve().then(focusField); }
          if (moment === 'in a task') { setTimeout(focusField, 0); }
        }).observe(document.body, { childList: true });
      }, [PLATFORM_FIELD.claude, when] as const);
      await page.keyboard.type('//');
      await expect(search(page)).toBeFocused();
      await page.keyboard.type('summar');
      await expect(search(page)).toHaveValue('summar');
      await page.keyboard.press('Enter');
      await expect(insertionPill(page)).toHaveAttribute('data-kind', 'inserted');
      expect(await draft(page, 'claude')).toBe(`Hi ${prompt.content}`);
      expect(await enterKeys(page)).toBe(0);
    });
  }

  test('removes the selector: its field keeps the focus, and takes the letters', async ({ context, storage }) => {
    const { page } = await openDraft(context, storage, 'claude');
    const removed = page.evaluate(() => new Promise<void>((resolve) => {
      new MutationObserver((_records, observer) => {
        const host = document.getElementById('mpm-prompt-selector');
        if (!host) { return; }
        observer.disconnect();
        host.remove();
        resolve();
      }).observe(document.body, { childList: true });
    }));
    await page.keyboard.type('//');
    await removed;
    await page.keyboard.type('you');
    expect(await draft(page, 'claude')).toBe('Hi you');
  });

  test('clicks the Prompts button as its field loses the focus: the selector closes, and the field takes the letters', async ({ context, storage }) => {
    const { page } = await openDraft(context, storage, 'claude');
    const clicked = page.evaluate((selector) => new Promise<void>((resolve) => {
      document.querySelector(selector)?.addEventListener('blur', () => {
        document.querySelector<HTMLElement>('.prompt-library-pill')?.click();
        resolve();
      }, { once: true });
    }), PLATFORM_FIELD.claude);
    await page.keyboard.type('//');
    await clicked;
    await expect(promptSelector(page)).toBeHidden();
    await page.keyboard.type('you');
    expect(await draft(page, 'claude')).toBe('Hi you');
  });
});
