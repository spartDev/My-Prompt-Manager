/**
 * E2E: letters typed fast right after a `//`, before its Prompt selector shows (My-Prompt-Manager-hlok)
 *
 * On a live page 40 to 110 ms pass between the second slash and the selector, and a key comes every 30 to
 * 80. The first letter used to drop the opening: the search stayed in the message, for the next Enter to
 * send. It is now held out of the field with those after it, and the selector opens on their search. When
 * it does not open, the field has them back, in order and before anything else.
 */

import type { BrowserContext, CDPSession, Page } from '@playwright/test';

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

/** The Library never answers: the opening ends another way */
const silenceLibrary = async (page: Page, extensionId: string): Promise<void> => {
  await (await contentScriptWorld(page, extensionId)).evaluate('chrome.storage.local.get = () => { /* never answers */ };');
};

/** The Library answers once the function this returns is called */
const holdLibrary = async (page: Page, extensionId: string): Promise<() => Promise<unknown>> => {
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

/** The keys the page hears go up from now on */
const keysUp = (page: Page) => page.evaluateHandle(() => {
  const heard: string[] = [];
  document.addEventListener('keyup', (event) => { heard.push(event.key); });
  return heard;
});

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
      const ups = await keysUp(page);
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
      await silenceLibrary(page, extensionId);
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

  // Typed there with the browser's editing command, the letters need the focus for a moment: the page does not notice
  for (const [what, html, modal, start] of [
    ['a field', '<input id="taker" value="abcdef">', false, 'Hi '],
    ['a modal dialog', '<dialog open><input id="taker" value="abcdef"></dialog>', true, 'Hi '],
    ['a modal dialog', '<dialog open><input id="taker" value="abcdef"></dialog>', true, ''],
    ['a popover that closes as it loses the focus', '<dialog open><input id="taker" value="abcdef"></dialog>', false, 'Hi '],
    ['another editor', '<div id="taker" contenteditable="true">abcdef</div>', false, 'Hi '],
  ] as const) {
    for (const platform of FIELDS) {
      test(`${platform}, "${start}//summ": the page moves the focus to ${what}, which keeps it with its caret`, async ({ context, storage }) => {
        const { page, cdp } = await openDraft(context, storage, platform, start);
        await page.evaluate(([markup, isModal]) => {
          let letters = 0;
          window.addEventListener('keyup', (event) => {
            if (event.key === '/' || ++letters !== 4) { return; }
            document.body.insertAdjacentHTML('beforeend', markup);
            const dialog = document.querySelector('dialog');
            if (isModal) { dialog?.close(); dialog?.showModal(); }
            dialog?.addEventListener('focusout', () => { dialog.close(); });
            const taker = document.querySelector<HTMLElement>('#taker');
            taker?.focus();
            if (taker instanceof HTMLInputElement) { taker.setSelectionRange(3, 3); } else { getSelection()?.collapse(taker?.firstChild ?? null, 3); }
            // The opening is cancelled
            document.querySelector<HTMLElement>('.prompt-library-pill')?.click();
          }, true);
        }, [html, modal] as const);
        await typeSlashesThen(page, platform, () => typeLetters(cdp, 'summ'));
        await expect.poll(() => draft(page, platform)).toBe(`${start}summ`);
        await expect(page.locator('#taker')).toBeFocused();
        await page.keyboard.type('X');
        expect(await page.locator('#taker').evaluate((taker) => taker instanceof HTMLInputElement ? taker.value : taker.textContent)).toBe('abcXdef');
        // The editor has them, not the page alone: it draws its text again as the user goes on
        await page.waitForTimeout(200);
        await page.evaluate(() => { document.querySelector('dialog')?.remove(); document.querySelector('#taker')?.remove(); });
        await page.locator(PLATFORM_FIELD[platform]).click();
        await page.keyboard.type('.');
        expect(await draft(page, platform)).toBe(`${start}summ.`);
      });
    }
  }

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
    await silenceLibrary(page, extensionId);
    await typeAtPace(cdp, 'Hi //summ', 30);
    await expect.poll(() => text(page)).toBe('Hi summ');
    await expect(page.locator(FIELD)).toHaveAttribute('contenteditable', 'true');
    await expect(promptSelector(page)).toBeHidden();
  });

  test.describe('the focus is in another field once its editor is there', () => {
    const FIELDS_ELSEWHERE = [
      ['a password in a dialog', '<dialog><input id="other" type="password"></dialog>'],
      ['a text field', '<input id="other">'],
      ['another editor', '<div id="other" contenteditable="true"></div>'],
    ] as const;
    /** What the user does there, and what the field then holds */
    const ACTIONS: readonly (readonly [what: string, act: (cdp: CDPSession) => Promise<unknown>, then: string])[] = [
      ['the keys', (cdp) => typeAtPace(cdp, 'pass', 10), 'pass'],
      ['the text that comes with no key', (cdp) => cdp.send('Input.insertText', { text: '🙂' }), '🙂'],
      ['the paste', (cdp) => Promise.all(pressPaste(cdp)), 'PASTED'],
      ['the composed word', async (cdp) => {
        await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'y', code: 'KeyY', windowsVirtualKeyCode: 229 });
        await cdp.send('Input.imeSetComposition', { text: 'や', selectionStart: 1, selectionEnd: 1 });
        await cdp.send('Input.insertText', { text: '約' });
      }, '約'],
    ];
    for (const [other, html] of FIELDS_ELSEWHERE) {
      for (const [what, act, then] of ACTIONS) {
        for (const before of ['', 'su']) {
          test(`${other} has ${what}${before && `, and the draft the "${before}" typed before`}`, async ({ context, storage, extensionId }) => {
            const { page, cdp } = await openLoading(context, storage, 40);
            await context.grantPermissions(['clipboard-read', 'clipboard-write']);
            await page.evaluate(() => navigator.clipboard.writeText('PASTED'));
            const readLibrary = await holdLibrary(page, extensionId);
            await typeAtPace(cdp, `Hi //${before}`, 30);
            await expect(page.locator(FIELD)).toHaveAttribute('contenteditable', 'true');
            await page.evaluate((markup) => {
              document.body.insertAdjacentHTML('beforeend', markup);
              document.querySelector('dialog')?.showModal();
              document.querySelector<HTMLElement>('#other')?.focus();
            }, html);
            await act(cdp);
            await readLibrary();
            await page.waitForTimeout(300);
            await expect(promptSelector(page)).toBeHidden();
            await expect(page.locator('#other')).toBeFocused();
            expect(await page.locator('#other').evaluate((field) => field instanceof HTMLInputElement ? field.value : field.textContent)).toBe(then);
            expect((await text(page)).trimEnd()).toBe(`Hi ${before}`.trimEnd());
          });
        }
      }
    }
  });
});

// Some sites send as Enter goes up; and it repeats, held down for long
test.describe('An Enter held with the letters, still down once the opening is over', () => {
  const enter = (cdp: CDPSession, type: 'keyDown' | 'keyUp', autoRepeat = false) =>
    cdp.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, autoRepeat, ...(type === 'keyDown' && { text: '\r' }) });
  const removeSelector = (page: Page) => page.evaluate(() => {
    new MutationObserver((_records, observer) => {
      const host = document.getElementById('mpm-prompt-selector');
      if (host) { observer.disconnect(); host.remove(); }
    }).observe(document.body, { childList: true });
  });

  for (const how of ['another key drops the opening', 'the second is over', 'the page takes the selector out'] as const) {
    test(`${how}: the page hears it neither repeat nor go up, and hears the next one`, async ({ context, storage, extensionId }) => {
      const { page, cdp } = await openDraft(context, storage, 'copilot');
      const ups = await keysUp(page);
      await (how === 'the page takes the selector out' ? removeSelector(page) : silenceLibrary(page, extensionId));
      await typeSlashesThen(page, 'copilot', () => [...typeLetters(cdp, 'summ'), enter(cdp, 'keyDown')]);
      if (how === 'another key drops the opening') { await Promise.all(pressKey(cdp, 'ArrowLeft')); }
      await expect.poll(() => draft(page, 'copilot')).toBe('Hi summ');
      await enter(cdp, 'keyDown', true);
      await enter(cdp, 'keyUp');
      expect([await enterKeys(page), await draft(page, 'copilot')]).toEqual([0, 'Hi summ']);
      expect(await ups.jsonValue()).not.toContain('Enter');

      await Promise.all(pressKey(cdp, 'Enter'));
      expect(await enterKeys(page)).toBe(1);
      expect(await ups.jsonValue()).toContain('Enter');
    });
  }

  test('the selector shows: it inserts nothing until Enter is pressed again', async ({ context, storage }) => {
    const { page, cdp } = await openDraft(context, storage, 'copilot');
    await typeSlashesThen(page, 'copilot', () => [...typeLetters(cdp, 'summ'), enter(cdp, 'keyDown')]);
    await expect(search(page)).toBeFocused();
    await enter(cdp, 'keyDown', true);
    await enter(cdp, 'keyUp');
    await expect(search(page)).toHaveValue('summ');
    expect(await draft(page, 'copilot')).toBe('Hi ');
    await Promise.all(pressKey(cdp, 'Enter'));
    await expect(insertionPill(page)).toHaveAttribute('data-kind', 'inserted');
    expect(await enterKeys(page)).toBe(0);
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
        for (const keys of ['held', 'waiting'] as const) {
          test(`${platform}: it ${closing} ${when}, ${keys === 'held' ? 'the letters and Enter held' : 'letters and Enter waiting'}: the letters are in the field, and nothing is sent`, async ({ context, storage }) => {
            const { page, cdp } = await openDraft(context, storage, platform);
            const ups = await keysUp(page);
            const closed = page.evaluate(([way, moment, holds]) => new Promise<void>((resolve) => {
              const close = (): void => {
                if (holds) { (window as unknown as HeldWindow).__holdPage(); }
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
            }), [closing, when, keys === 'waiting'] as const);
            const typed = () => [...typeLetters(cdp, 'summ'), ...pressKey(cdp, 'Enter')];
            await (keys === 'held' ? typeSlashesThen(page, platform, typed) : typeHeld(page, () => page.keyboard.type('//'), typed));
            await closed;
            await expectStillInField(page, platform, 'Hi summ');
            expect(await ups.jsonValue()).not.toContain('Enter');
          });
        }
      }
    }
  }
});
