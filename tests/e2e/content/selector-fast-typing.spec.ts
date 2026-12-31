/**
 * E2E: letters typed fast right after a `//`, before its Prompt selector shows (My-Prompt-Manager-hlok)
 *
 * On a live page 40 to 110 ms pass between the second slash and the selector, and a key comes every 30 to
 * 80. The first letter used to drop the opening: the search stayed in the message, for the next Enter to
 * send. It is now held out of the field with those after it, and the selector opens on their search. When
 * it does not open, the field has them back, in order and before anything else.
 */

import type { BrowserContext, Page } from '@playwright/test';

import { DEFAULT_SETTINGS } from '../../../src/types';
import { contentScriptWorld } from '../fixtures/content-script-world';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { fieldText, insertionPill } from '../fixtures/insertion-flow';
import { draft, type Fixture, type HeldWindow, openDraft, pressKey, pressPaste, prompt, search, typeAtPace, typeHeld, typeLetters } from '../fixtures/keys-in-a-burst';
import { FIELD, openLoadingPage } from '../fixtures/loading-field-page';
import { enterKeys, PLATFORM_FIELD, promptSelector } from '../fixtures/platform-pages';
import { seedLibrary } from '../utils/storage';

/** A <textarea>, one React holds, an editor with no library, and those of ChatGPT, Perplexity and Microsoft 365 Copilot */
const FIELDS = ['copilot', 'chatgpt', 'claude', 'chatgpt-editor', 'perplexity-editor', 'm365copilot-editor'] as const satisfies readonly Fixture[];

/** Has the page work for `busyMs` each time its field changes: as it hears of it, or in a task after it */
const keepBusy = (page: Page, platform: Fixture, busyMs: number, when: 'at once' | 'in a task') => page.evaluate(([selector, ms, moment]) => {
  const work = (): void => {
    const start = performance.now();
    while (performance.now() - start < ms) { /* the page works */ }
  };
  const onChange = (): void => { if (moment === 'at once') { work(); } else { setTimeout(work, 0); } };
  const field = document.querySelector(selector);
  if (field instanceof HTMLTextAreaElement) {
    field.addEventListener('input', onChange);
  } else if (field) {
    // Lexical cancels beforeinput and writes the character itself: no input event
    new MutationObserver(onChange).observe(field, { subtree: true, childList: true, characterData: true });
  }
}, [PLATFORM_FIELD[platform], busyMs, when] as const);

/** Types `//` and sends `keys` once it is out of the field: the Library is not read yet, nor React loaded */
const typeSlashesThen = async (page: Page, platform: Fixture, keys: () => Promise<unknown>[]): Promise<void> => {
  await page.evaluate((selector) => {
    const field = document.querySelector<HTMLElement>(selector);
    const text = (): string => (field instanceof HTMLTextAreaElement ? field.value : field?.textContent) ?? '';
    let typed = false;
    const look = (): void => {
      typed ||= text().includes('//');
      if (!typed || text().includes('/')) { return; }
      observer.disconnect();
      document.removeEventListener('input', look);
      (window as unknown as HeldWindow).__holdPage();
    };
    const observer = new MutationObserver(look);
    if (field) { observer.observe(field, { subtree: true, childList: true, characterData: true }); }
    document.addEventListener('input', look);
  }, PLATFORM_FIELD[platform]);
  await typeHeld(page, () => page.keyboard.type('//'), keys);
};

/** The selector does not show, now or a moment later, and what is typed next goes on in the field */
const expectStillInField = async (page: Page, platform: Fixture, text: string): Promise<void> => {
  await expect.poll(() => draft(page, platform)).toBe(text);
  await page.waitForTimeout(200);
  await expect(promptSelector(page)).toBeHidden();
  await page.keyboard.type('.');
  expect(await draft(page, platform)).toBe(`${text}.`);
  expect(await enterKeys(page)).toBe(0);
};

test.describe('Letters typed fast after the // are the search', () => {
  // The page works for 60 ms at each change of its field, as the live ones do; 30 and 80 ms are a fast typist's keys
  for (const platform of ['chatgpt-editor', 'perplexity-editor'] as const) {
    for (const when of ['at once', 'in a task'] as const) {
      for (const delay of [30, 80]) {
        for (const text of ['', 'Hi ']) {
          test(`${platform}, busy ${when}: "${text}//summ", a key every ${String(delay)} ms`, async ({ context, storage }) => {
            const { page, cdp } = await openDraft(context, storage, platform, text);
            await keepBusy(page, platform, 60, when);
            await typeAtPace(cdp, '//summ', delay);
            await expect(search(page)).toHaveValue('summ');
            expect(await draft(page, platform)).toBe(text);
          });
        }
      }
    }
  }

  // The first opening of a page is slower: React is not loaded yet. The later ones only read the Library
  test('six letters at once are the search, in order, 20 times in a row', async ({ context, storage }) => {
    const { page, cdp } = await openDraft(context, storage, 'claude');
    for (let time = 1; time <= 20; time++) {
      await typeSlashesThen(page, 'claude', () => typeLetters(cdp, 'summar'));
      await expect(search(page), `time ${String(time)}`).toHaveValue('summar');
      // The caret is after them
      await page.keyboard.type('i');
      await expect(search(page), `time ${String(time)}`).toHaveValue('summari');
      expect(await draft(page, 'claude'), `time ${String(time)}`).toBe('Hi ');
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await expect(promptSelector(page)).toBeHidden();
    }
  });

  for (const platform of FIELDS) {
    test(`${platform}: Enter then inserts the Prompt they find, and an Enter typed with them sends nothing`, async ({ context, storage }) => {
      const { page, cdp } = await openDraft(context, storage, platform);
      // Some sites send as the key goes up
      const ups = await page.evaluateHandle(() => {
        const heard: string[] = [];
        document.addEventListener('keyup', (event) => { heard.push(event.key); });
        return heard;
      });
      await typeSlashesThen(page, platform, () => [...typeLetters(cdp, 'summar'), ...pressKey(cdp, 'Enter')]);
      await expect(search(page)).toHaveValue('summar');
      await page.keyboard.press('Enter');
      await expect(insertionPill(page)).toHaveAttribute('data-kind', 'inserted');
      expect(await draft(page, platform)).toBe(`Hi ${prompt.content}`);
      expect(await enterKeys(page)).toBe(0);
      expect(await ups.jsonValue(), 'the two slashes alone go up on the page').toEqual(['/', '/']);
    });
  }

  test('a Library read in half a second: the letters wait for it', async ({ context, storage, extensionId }) => {
    const { page, cdp } = await openDraft(context, storage, 'claude');
    const world = await contentScriptWorld(page, extensionId);
    await world.evaluate(`{
      const area = chrome.storage.local;
      const get = area.get.bind(area);
      area.get = (keys, done) => { setTimeout(() => { get(keys, done); }, 500); };
    }`);
    await typeAtPace(cdp, '//summ', 30);
    await expect(search(page)).toHaveValue('summ');
    expect(await draft(page, 'claude')).toBe('Hi ');
  });
});

test.describe('A user who goes on in the field has the letters there', () => {
  for (const platform of FIELDS) {
    // The letters are in the field before the arrow moves the caret: 'c' goes between them
    test(`${platform}: on another key`, async ({ context, storage }) => {
      const { page, cdp } = await openDraft(context, storage, platform);
      await typeSlashesThen(page, platform, () => [...typeLetters(cdp, 'a b'), ...pressKey(cdp, 'ArrowLeft'), ...typeLetters(cdp, 'c')]);
      await expect.poll(() => draft(page, platform)).toBe('Hi a cb');
      await expect(promptSelector(page)).toBeHidden();
    });

    test(`${platform}: on a paste, which goes after them`, async ({ context, storage }) => {
      const { page, cdp } = await openDraft(context, storage, platform);
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.evaluate(() => navigator.clipboard.writeText('PASTED'));
      await typeSlashesThen(page, platform, () => [...typeLetters(cdp, 'ab'), ...pressPaste(cdp)]);
      await expectStillInField(page, platform, 'Hi abPASTED');
    });

    test(`${platform}: on a click elsewhere, which takes the focus all the same`, async ({ context, storage }) => {
      const { page, cdp } = await openDraft(context, storage, platform, '');
      await page.evaluate(() => {
        const box = document.createElement('input');
        box.id = 'elsewhere';
        box.style.cssText = 'position: fixed; right: 20px; bottom: 20px; width: 120px; height: 40px;';
        document.body.append(box);
      });
      const box = await page.locator('#elsewhere').boundingBox();
      const at = { x: (box?.x ?? 0) + 20, y: (box?.y ?? 0) + 20, button: 'left', clickCount: 1 } as const;
      await typeSlashesThen(page, platform, () => [
        ...typeLetters(cdp, 'ab'),
        cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at }),
        cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at }),
        ...typeLetters(cdp, 'cd'),
      ]);
      await expect(page.locator('#elsewhere')).toHaveValue('cd');
      expect(await draft(page, platform)).toBe('ab');
      await expect(promptSelector(page)).toBeHidden();
    });

    // The key that starts the word, as an input method sends it: the browser writes, whatever is done with the key.
    // A word written by hand or by voice comes with none
    for (const [how, key] of [['with its keys', true], ['with no key', false]] as const) {
      test(`${platform}: on a word an input method composes ${how}`, async ({ context, storage }) => {
        const { page, cdp } = await openDraft(context, storage, platform);
        const compose = (text: string) => cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
        await typeSlashesThen(page, platform, () => [
          ...typeLetters(cdp, 'ab'),
          ...(key ? [cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'y', code: 'KeyY', windowsVirtualKeyCode: 229 })] : []),
          compose('y'), compose('や'), cdp.send('Input.insertText', { text: '約' }),
        ]);
        await expectStillInField(page, platform, 'Hi ab約');
      });
    }

    test(`${platform}: with the text that came with no key, as from the emoji picker`, async ({ context, storage }) => {
      const { page, cdp } = await openDraft(context, storage, platform);
      await typeSlashesThen(page, platform, () => [
        ...typeLetters(cdp, 'ab'), cdp.send('Input.insertText', { text: '🙂' }), ...pressKey(cdp, 'ArrowLeft'), ...typeLetters(cdp, 'c'),
      ]);
      await expect.poll(() => draft(page, platform)).toBe('Hi abc🙂');
      await expect(promptSelector(page)).toBeHidden();
    });

    test(`${platform}: after a second with no selector, all at once`, async ({ context, storage, extensionId }) => {
      const { page, cdp } = await openDraft(context, storage, platform);
      const world = await contentScriptWorld(page, extensionId);
      await world.evaluate('chrome.storage.local.get = () => { /* never answers */ };');
      const pressed = Date.now();
      await typeAtPace(cdp, '//summ', 30);
      await expect.poll(() => draft(page, platform)).toBe('Hi summ');
      expect(Date.now() - pressed, 'held for a second').toBeGreaterThanOrEqual(1000);
      await expectStillInField(page, platform, 'Hi summ');
    });

    test(`${platform}: when the opening is cancelled`, async ({ context, storage }) => {
      const { page, cdp } = await openDraft(context, storage, platform);
      // The page presses the Prompts button itself while the selector loads
      await page.evaluate(() => {
        let letters = 0;
        window.addEventListener('keyup', () => {
          if (++letters === 4) { document.querySelector<HTMLElement>('.prompt-library-pill')?.click(); }
        }, true);
      });
      await typeSlashesThen(page, platform, () => typeLetters(cdp, 'summ'));
      await expectStillInField(page, platform, 'Hi summ');
    });
  }

  test('a // the page puts back: the letters are after it', async ({ context, storage }) => {
    const { page, cdp } = await openDraft(context, storage, 'copilot');
    await page.evaluate((selector) => {
      const field = document.querySelector<HTMLTextAreaElement>(selector);
      let kept = '';
      field?.addEventListener('input', () => {
        // Its own draft, which only grows; and it works for 60 ms: the letters come before the // is read
        if (field.value.length < kept.length) { field.value = kept; }
        kept = field.value;
        const start = performance.now();
        while (performance.now() - start < 60) { /* the page works */ }
      });
    }, PLATFORM_FIELD.copilot);
    await typeAtPace(cdp, '//summ', 10);
    await expectStillInField(page, 'copilot', 'Hi //summ');
  });

  test('a page that takes the focus meanwhile keeps it, and the letters are in the field', async ({ context, storage, extensionId }) => {
    for (const platform of ['copilot', 'claude'] as const) {
      const { page, cdp } = await openDraft(context, storage, platform);
      const world = await contentScriptWorld(page, extensionId);
      await world.evaluate('chrome.storage.local.get = () => { /* never answers */ };');
      await page.evaluate(() => {
        const box = document.body.appendChild(document.createElement('input'));
        box.id = 'dialog';
        let letters = 0;
        window.addEventListener('keyup', (event) => { if (event.key !== '/' && ++letters === 4) { box.focus(); } }, true);
      });
      await typeAtPace(cdp, '//summ', 30);
      await expect(page.locator('#dialog')).toBeFocused();
      await expect.poll(() => draft(page, platform)).toBe('Hi summ');
      await expect(page.locator('#dialog')).toBeFocused();
      await expect(page.locator('#dialog')).toHaveValue('');
      await page.close();
    }
  });

  test('a field the page replaces meanwhile: the letters are in the one that has the focus', async ({ context, storage }) => {
    const { page, cdp } = await openDraft(context, storage, 'copilot');
    await page.evaluate((selector) => {
      let letters = 0;
      window.addEventListener('keyup', (event) => {
        if (event.key === '/' || ++letters !== 4) { return; }
        const old = document.querySelector<HTMLTextAreaElement>(selector);
        const next = old?.cloneNode() as HTMLTextAreaElement;
        next.value = old?.value ?? '';
        old?.replaceWith(next);
        next.focus();
        next.setSelectionRange(next.value.length, next.value.length);
      }, true);
    }, PLATFORM_FIELD.copilot);
    await typeSlashesThen(page, 'copilot', () => typeLetters(cdp, 'summary'));
    await expectStillInField(page, 'copilot', 'Hi summary');
  });
});

// ChatGPT puts its editor in the place of its loading field in that moment (My-Prompt-Manager-0c6i)
test.describe('Letters typed fast after the //, in ChatGPT as it loads', () => {
  const text = (page: Page) => fieldText(page.locator(FIELD));
  const openLoading = async (context: BrowserContext, storage: ExtensionStorage, after: number) => {
    await seedLibrary(storage, { prompts: [prompt], settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup' } });
    const page = await openLoadingPage(context, { after });
    // The page's own handler stops the events at its window, past this one
    await page.evaluate(() => {
      window.addEventListener('input', () => {
        setTimeout(() => {
          const start = performance.now();
          while (performance.now() - start < 60) { /* the page works */ }
        }, 0);
      }, true);
    });
    return { page, cdp: await context.newCDPSession(page) };
  };

  for (const after of [20, 100, 300]) {
    test(`its editor comes ${String(after)} ms after the slash: the letters are the search`, async ({ context, storage }) => {
      const { page, cdp } = await openLoading(context, storage, after);
      await typeAtPace(cdp, 'Hi //summ', 30);
      await expect(search(page)).toHaveValue('summ');
      await expect(page.locator(FIELD)).toHaveAttribute('contenteditable', 'true');
      expect((await text(page)).trimEnd()).toBe('Hi');
    });
  }

  test('its editor comes and the selector does not: the letters are in the editor', async ({ context, storage, extensionId }) => {
    const { page, cdp } = await openLoading(context, storage, 100);
    const world = await contentScriptWorld(page, extensionId);
    await world.evaluate('chrome.storage.local.get = () => { /* never answers */ };');
    await typeAtPace(cdp, 'Hi //summ', 30);
    await expect.poll(() => text(page)).toBe('Hi summ');
    await expect(page.locator(FIELD)).toHaveAttribute('contenteditable', 'true');
    await expect(promptSelector(page)).toBeHidden();
  });
});

test.describe('A space or a slash right after the // is text', () => {
  for (const [typed, left] of [[' note', 'Hi  note'], ['/note', 'Hi /note']] as const) {
    test(`"//${typed}": the selector stays closed`, async ({ context, storage }) => {
      const { page, cdp } = await openDraft(context, storage, 'claude');
      await typeSlashesThen(page, 'claude', () => typeLetters(cdp, typed));
      await expectStillInField(page, 'claude', left);
    });
  }
});

test.describe('A page that closes the Prompt selector as it opens', () => {
  for (const closing of ['presses the Prompts button', 'takes the selector out'] as const) {
    for (const when of ['at once', 'in a promise', 'in a task'] as const) {
      for (const platform of ['copilot', 'claude', 'perplexity-editor'] as const) {
        test(`${platform}: it ${closing} ${when}, and the letters are in the field, with those typed next`, async ({ context, storage }) => {
          const { page, cdp } = await openDraft(context, storage, platform);
          const closed = page.evaluate(([way, moment]) => new Promise<void>((resolve) => {
            const close = (): void => {
              if (way === 'takes the selector out') {
                document.getElementById('mpm-prompt-selector')?.remove();
              } else {
                document.querySelector<HTMLElement>('.prompt-library-pill')?.click();
              }
              resolve();
            };
            new MutationObserver((_records, observer) => {
              if (!document.getElementById('mpm-prompt-selector')) { return; }
              observer.disconnect();
              if (moment === 'at once') { close(); }
              if (moment === 'in a promise') { void Promise.resolve().then(close); }
              if (moment === 'in a task') { setTimeout(close, 0); }
            }).observe(document.body, { childList: true });
          }), [closing, when] as const);
          await typeSlashesThen(page, platform, () => typeLetters(cdp, 'summ'));
          await closed;
          await expectStillInField(page, platform, 'Hi summ');
        });
      }
    }
  }
});
