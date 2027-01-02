/**
 * E2E: the page moves the user to another field while the Prompt selector of a `//` opens (My-Prompt-Manager-qxto)
 *
 * The selector used to open all the same and take the focus: the rest of what the user typed there, a password
 * for one, showed in clear in its search. An opening now lives only while what the user types goes to the field
 * of the `//`, to the one in its place, or to none. In another field it is dropped, which takes nothing from
 * that field: no key, no focus, no caret, no event. The letters typed after the `//` are in the draft once the
 * user is back in it: until then no button, link or dialog of the page loses the focus to the draft either. A site
 * turned off, or another page, forgets them.
 */

import type { BrowserContext, Page } from '@playwright/test';

import { DEFAULT_SETTINGS } from '../../../src/types';
import { contentScriptWorld, holdLibrary, type Listener, silenceLibrary } from '../fixtures/content-script-world';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { fieldText } from '../fixtures/insertion-flow';
import { draft, type Fixture, type HeldWindow, openDraft, pressKey, prompt, search, typeAtPace, typeHeld, typeLetters } from '../fixtures/keys-in-a-burst';
import { FIELD, openLoadingPage } from '../fixtures/loading-field-page';
import { enterKeys, PLATFORM_FIELD, promptSelector, promptsButton } from '../fixtures/platform-pages';
import { seedLibrary } from '../utils/storage';

const FRAME_URL = 'https://sign-in.example/';
const PASSWORD = '<input id="other" type="password">';
/** The other fields a page can move the user to; #host is what holds one out of the page's own document */
const OTHERS = {
  'a password': PASSWORD,
  'a password in a modal dialog': `<dialog>${PASSWORD}</dialog>`,
  'a text field': '<input id="other">',
  'a number': '<input id="other" type="number">',
  'another editor': '<div id="other" contenteditable="true"></div>',
  'a password in a shadow root': '<div id="host" data-root="open"></div>',
  'a password in a closed shadow root': '<div id="host" data-root="closed"></div>',
  'a password in a frame': '<iframe id="host" src="about:blank"></iframe>',
  'a password in a frame of another site': `<iframe id="host" src="${FRAME_URL}"></iframe>`,
} as const;
type Other = keyof typeof OTHERS;

type OtherWindow = { __other: HTMLElement; __heard: string[] };

/** Adds the field to the page. Returns what moves the user there, what it holds, and what it has heard since of the focus it lost and of a change */
const addOther = async (page: Page, other: Other) => {
  await page.route(`${FRAME_URL}**`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: PASSWORD }));
  await page.evaluate(([markup, password]) => {
    document.body.insertAdjacentHTML('beforeend', markup);
    const host = document.querySelector<HTMLElement>('#host[data-root]');
    const root = host?.attachShadow({ mode: host.dataset.root as ShadowRootMode });
    if (root) { root.innerHTML = password; }
    const frame = document.querySelector<HTMLIFrameElement>('iframe[src="about:blank"]')?.contentDocument;
    if (frame) { frame.body.innerHTML = password; }
    (window as unknown as OtherWindow).__other = (root ?? frame ?? document).querySelector('#other') as HTMLElement;
  }, [OTHERS[other], PASSWORD] as const);
  // The page's script reaches the field of another site no more than this one's
  const field = other.includes('frame') ? page.frameLocator('#host').locator('#other') : await page.evaluateHandle(() => (window as unknown as OtherWindow).__other);
  if ('waitFor' in field) { await field.waitFor(); }
  // Typed here as `unknown`: a locator and a handle are both asked with evaluate
  const ask = <T>(what: (element: HTMLElement) => T): Promise<T> => (field as { evaluate: (what: (element: HTMLElement) => T) => Promise<T> }).evaluate(what);
  return {
    focus: async (): Promise<void> => {
      await page.evaluate(() => { document.querySelector('dialog')?.showModal(); });
      await ask((element) => {
        element.focus();
        const heard: string[] = [];
        (element.ownerDocument.defaultView as unknown as OtherWindow).__heard = heard;
        for (const type of ['blur', 'focusout', 'change']) {
          element.addEventListener(type, () => { heard.push(type); });
        }
      });
    },
    text: () => ask((element) => 'value' in element ? element.value : element.textContent),
    heard: () => ask((element) => (element.ownerDocument.defaultView as unknown as OtherWindow).__heard),
  };
};

/** Types `//` in the draft, which holds `text`, and the letters after it once it is out: the selector then waits for the Library */
const typeSlashes = async (page: Page, cdp: Awaited<ReturnType<typeof openDraft>>['cdp'], platform: Fixture, letters: string, text = 'Hi '): Promise<void> => {
  await typeAtPace(cdp, '//', 30);
  await expect.poll(() => draft(page, platform)).toBe(text);
  await typeAtPace(cdp, letters, 10);
};

/** The user comes back to the draft: `text` is there, and what they type next goes on after it */
const expectBack = async (page: Page, platform: Fixture, text: string): Promise<void> => {
  await page.evaluate(() => { document.querySelector('dialog')?.close(); });
  await page.locator(PLATFORM_FIELD[platform]).click();
  await expect.poll(() => draft(page, platform)).toBe(text);
  await page.keyboard.type('.');
  expect(await draft(page, platform)).toBe(`${text}.`);
  await expect(promptSelector(page)).toBeHidden();
  expect(await enterKeys(page)).toBe(0);
};

// A <textarea>, a contenteditable editor, and Lexical, which draws its text and puts its caret back by itself
test.describe('What the user types in the field the page moved them to is in it', () => {
  const cases: [Fixture, Other][] = [
    ...(['copilot', 'chatgpt-editor', 'perplexity-editor'] as const).flatMap((platform) =>
      (['a password', 'another editor', 'a password in a shadow root', 'a password in a frame'] as const).map((other): [Fixture, Other] => [platform, other])),
    ['copilot', 'a text field'],
    ['claude', 'a number'],
    ['claude', 'a password in a closed shadow root'],
    ['claude', 'a password in a modal dialog'],
    ['perplexity-editor', 'a password in a modal dialog'],
    ['perplexity-editor', 'a password in a frame of another site'],
  ];
  // How many keys come there before the Library: at a key every 100 ms, one for a Library read in 100 ms, four for
  // 400 ms. Never: the letters are held for a second, and the user types on past it
  const openings = [['', 0], ['', 4], ['su', 1], ['su', 4], ['su', 'never']] as const;
  for (const [platform, other] of cases) {
    for (const [letters, keys] of openings) {
      test(`${platform}: "//${letters}", then ${other}, ${keys === 'never' ? 'the Library silent' : `the Library after ${String(keys)} keys`}`, async ({ context, storage, extensionId }) => {
        const { page, cdp } = await openDraft(context, storage, platform);
        const field = await addOther(page, other);
        const readLibrary = await holdLibrary(page, extensionId);
        await typeSlashes(page, cdp, platform, letters);
        await field.focus();
        const text = other === 'a number' ? '1234567890123' : 'password12345';
        if (keys === 'never') {
          await typeAtPace(cdp, text, 100);
        } else {
          await typeAtPace(cdp, text.slice(0, keys), 20);
          await readLibrary();
          await page.waitForTimeout(150);
          await expect(promptSelector(page)).toBeHidden();
          await typeAtPace(cdp, text.slice(keys), 20);
        }

        expect(await field.text()).toBe(text);
        expect(await field.heard()).toEqual([]);
        await expect(promptSelector(page)).toBeHidden();
        await expectBack(page, platform, `Hi ${letters}`);
      });
    }
  }

  for (const platform of ['copilot', 'chatgpt-editor', 'perplexity-editor'] as const) {
    test(`${platform}: moved as the page hears the second slash, which then stays in the draft: no character there is deleted`, async ({ context, storage }) => {
      const { page, cdp } = await openDraft(context, storage, platform);
      const field = await addOther(page, 'a password');
      await page.evaluate((selector) => {
        const draftField = document.querySelector<HTMLElement>(selector);
        // After the editor's own listener there. Moved before it, as the character is written, Lexical keeps its caret
        // before the character, and puts it back there once the user is back, with no extension in the page too
        draftField?.addEventListener('input', function look() {
          const text = draftField instanceof HTMLTextAreaElement ? draftField.value : draftField?.textContent;
          if (!text?.includes('//')) { return; }
          draftField?.removeEventListener('input', look);
          const { __other: other } = window as unknown as OtherWindow;
          (other as HTMLInputElement).value = 'pass';
          other.focus();
        });
      }, PLATFORM_FIELD[platform]);
      await typeAtPace(cdp, '//word', 30);
      await page.waitForTimeout(300);
      expect(await field.text()).toBe('password');
      await expectBack(page, platform, 'Hi //');
    });

    test(`${platform}: moved as the selector enters the page, which closes before it takes the focus`, async ({ context, storage }) => {
      const { page, cdp } = await openDraft(context, storage, platform);
      const field = await addOther(page, 'a password');
      await page.evaluate(() => {
        new MutationObserver((_records, observer) => {
          if (!document.getElementById('mpm-prompt-selector')) { return; }
          observer.disconnect();
          (window as unknown as HeldWindow).__holdPage();
          (window as unknown as OtherWindow).__other.focus();
        }).observe(document.body, { childList: true });
      });
      await typeHeld(page, () => page.keyboard.type('//'), () => typeLetters(cdp, 'password'));
      await page.waitForTimeout(300);
      expect(await field.text()).toBe('password');
      await expectBack(page, platform, 'Hi ');
    });
  }
});

test.describe('The letters typed after the // are in the draft once the user is back in it', () => {
  // The two that a click does not show: the page gives the focus back itself, or its dialog does as it closes
  const ways = {
    'on a click': (page: Page, platform: Fixture) => page.locator(PLATFORM_FIELD[platform]).click(),
    'as the page gives it the focus': (page: Page, platform: Fixture) => page.evaluate((selector) => { document.querySelector<HTMLElement>(selector)?.focus(); }, PLATFORM_FIELD[platform]),
    'as the dialog closes': (page: Page) => page.evaluate(() => { document.querySelector('dialog')?.close(); }),
  } as const;
  for (const platform of ['copilot', 'chatgpt', 'claude', 'chatgpt-editor', 'perplexity-editor', 'm365copilot-editor'] as const) {
    for (const [way, comeBack] of Object.entries(ways)) {
      test(`${platform}: ${way}, at the place of the //, before the next key`, async ({ context, storage, extensionId }) => {
        const { page, cdp } = await openDraft(context, storage, platform);
        await page.keyboard.type('there');
        for (let i = 0; i < 'there'.length; i++) { await page.keyboard.press('ArrowLeft'); }
        const field = await addOther(page, way === 'as the dialog closes' ? 'a password in a modal dialog' : 'a password');
        await silenceLibrary(page, extensionId);
        await typeAtPace(cdp, '//', 30);
        await expect.poll(() => draft(page, platform)).toBe('Hi there');
        await typeAtPace(cdp, 'su ', 10);
        await field.focus();
        await typeAtPace(cdp, 'pass', 20);
        // The second is over: they are the draft's, which the user is not in
        await page.waitForTimeout(1100);
        expect([await field.text(), await field.heard(), await draft(page, platform)]).toEqual(['pass', [], 'Hi there']);

        await comeBack(page, platform);
        await expect.poll(() => draft(page, platform)).toBe('Hi su there');
        if (way !== 'on a click') {
          await page.keyboard.type('X');
          expect(await draft(page, platform)).toBe('Hi su Xthere');
        }
        // Once: the next time, nothing is left to write
        await field.focus();
        await page.evaluate(() => { document.querySelector('dialog')?.close(); });
        await page.locator(PLATFORM_FIELD[platform]).click();
        await page.waitForTimeout(100);
        expect(await draft(page, platform)).toBe(way === 'on a click' ? 'Hi su there' : 'Hi su Xthere');
      });
    }
  }
});

/** What a key presses, beside the password the page moved the user to */
const CONTROLS = {
  'a button': ['<button id="control" type="button">Sign in</button>', 'Enter'],
  'a link': ['<a id="control" href="#sign-in">Sign in</a>', 'Enter'],
  'a checkbox': ['<input id="control" type="checkbox">', 'Space'],
} as const;

/** Adds a dialog of the page, not a modal one, with a password and `control` after it. `trapped`, it keeps the focus as Radix's do */
const addDialog = async (page: Page, control: keyof typeof CONTROLS, trapped = false) => {
  await page.evaluate(([markup, password, keepsFocus]) => {
    document.body.insertAdjacentHTML('beforeend', `<div id="dialog" role="dialog" tabindex="-1">${password}${markup}</div>`);
    const dialog = document.getElementById('dialog') as HTMLElement;
    const pressed = { times: 0 };
    Object.assign(window, { __pressed: pressed });
    document.getElementById('control')?.addEventListener('click', (event) => {
      pressed.times++;
      if (event.currentTarget instanceof HTMLAnchorElement) { event.preventDefault(); }
    });
    let last: HTMLElement | null = null;
    document.addEventListener('focusin', (event) => {
      if (!keepsFocus || !dialog.isConnected) { return; }
      if (dialog.contains(event.target as Node)) { last = event.target as HTMLElement; } else { last?.focus(); }
    });
  }, [CONTROLS[control][0], PASSWORD, trapped] as const);
  return {
    focus: (id: 'other' | 'control' | 'dialog') => page.evaluate((focused) => { document.getElementById(focused)?.focus(); }, id),
    focused: () => page.evaluate(() => document.activeElement?.id),
    pressed: () => page.evaluate(() => (window as unknown as { __pressed: { times: number } }).__pressed.times),
    remove: () => page.evaluate(() => { document.getElementById('dialog')?.remove(); }),
  };
};

test.describe('While the letters wait, the page keeps the focus and the key that follows', () => {
  for (const platform of ['claude', 'copilot', 'perplexity-editor'] as const) {
    for (const [control, library, trapped] of [
      ['a button', 'late', false], ['a link', 'late', false], ['a checkbox', 'late', false],
      ['a button', 'silent', false], ['a button', 'late', true],
    ] as const) {
      test(`${platform}: Tab from a password to ${control}, then ${CONTROLS[control][1]}, the Library ${library}${trapped ? ', the dialog keeping the focus' : ''}`, async ({ context, storage, extensionId }) => {
        const { page, cdp } = await openDraft(context, storage, platform);
        const dialog = await addDialog(page, control, trapped);
        const readLibrary = await holdLibrary(page, extensionId);
        await typeSlashes(page, cdp, platform, 'su');
        await dialog.focus('other');
        await typeAtPace(cdp, 'pass', 20);
        if (library === 'late') { await readLibrary(); }
        await page.waitForTimeout(library === 'late' ? 200 : 1100);

        await page.keyboard.press('Tab');
        expect(await dialog.focused()).toBe('control');
        await page.keyboard.press(CONTROLS[control][1]);
        expect([await dialog.pressed(), await dialog.focused(), await draft(page, platform)]).toEqual([1, 'control', 'Hi ']);

        await dialog.remove();
        const before = await enterKeys(page);
        await page.locator(PLATFORM_FIELD[platform]).click();
        await expect.poll(() => draft(page, platform)).toBe('Hi su');
        await page.keyboard.type('.');
        expect([await draft(page, platform), await enterKeys(page) - before]).toEqual(['Hi su.', 0]);
      });
    }

    // Nothing is typed there: the opening goes on up to its limit, a second
    for (const [where, id] of [['a button', 'control'], ['a dialog', 'dialog'], ['nothing', null]] as const) {
      test(`${platform}: the page gives ${where} the focus, the Library silent`, async ({ context, storage, extensionId }) => {
        const { page, cdp } = await openDraft(context, storage, platform);
        const dialog = await addDialog(page, 'a button');
        await silenceLibrary(page, extensionId);
        await typeAtPace(cdp, '//', 30);
        await expect.poll(() => draft(page, platform)).toBe('Hi ');
        await typeAtPace(cdp, 'su', 10);
        await page.evaluate((focused) => {
          (document.activeElement as HTMLElement).blur();
          if (focused) { document.getElementById(focused)?.focus(); }
        }, id);
        const focused = await dialog.focused();
        await page.waitForTimeout(1100);
        expect([await dialog.focused(), await draft(page, platform)]).toEqual([focused, 'Hi ']);
        // On the page's own background, a click gives the focus to nothing: it does not bring the user back
        if (id === null) { await page.mouse.click(2, 2); }
        await page.keyboard.press('Enter');
        expect([await dialog.pressed(), await draft(page, platform)]).toEqual([id === 'control' ? 1 : 0, 'Hi ']);

        await dialog.remove();
        await page.locator(PLATFORM_FIELD[platform]).click();
        await expect.poll(() => draft(page, platform)).toBe('Hi su');
      });
    }

    test(`${platform}: the page gives a button the focus as it takes the selector out, just entered`, async ({ context, storage }) => {
      const { page, cdp } = await openDraft(context, storage, platform);
      const dialog = await addDialog(page, 'a button');
      await page.evaluate(() => {
        new MutationObserver((_records, observer) => {
          const host = document.getElementById('mpm-prompt-selector');
          if (!host) { return; }
          observer.disconnect();
          (window as unknown as HeldWindow).__holdPage();
          // In the page's next task, once the selector has the focus
          const { port1, port2 } = new MessageChannel();
          port1.onmessage = () => { host.remove(); document.getElementById('control')?.focus(); };
          port2.postMessage(null);
        }).observe(document.body, { childList: true });
      });
      await typeHeld(page, () => page.keyboard.type('//'), () => typeLetters(cdp, 'su'));
      await expect(promptSelector(page)).toBeHidden();
      await page.waitForTimeout(200);
      expect([await dialog.focused(), await draft(page, platform)]).toEqual(['control', 'Hi ']);
      await page.keyboard.press('Enter');
      expect([await dialog.pressed(), await enterKeys(page)]).toEqual([1, 0]);
      await dialog.remove();
      await expectBack(page, platform, 'Hi su');
    });
  }
});

test.describe('The Prompts button pressed while the letters wait', () => {
  const presses = {
    'the mouse': (page: Page) => promptsButton(page).click(),
    'the keyboard': async (page: Page) => { await promptsButton(page).focus(); await page.keyboard.press('Enter'); },
    // As an assistive technology does: the focus does not move
    'a script': (page: Page) => promptsButton(page).evaluate((button: HTMLElement) => { button.click(); }),
  } as const;
  for (const platform of ['claude', 'copilot', 'perplexity-editor', 'chatgpt-editor', 'm365copilot-editor'] as const) {
    for (const [by, press] of Object.entries(presses)) {
      test(`${platform}: by ${by}, its search has the keys, and the Prompt comes after the letters`, async ({ context, storage, extensionId }) => {
        const { page, cdp } = await openDraft(context, storage, platform);
        const field = await addOther(page, 'a password');
        const readLibrary = await holdLibrary(page, extensionId);
        await typeSlashes(page, cdp, platform, 'su');
        await field.focus();
        await typeAtPace(cdp, 'pass', 20);
        await readLibrary();
        await page.waitForTimeout(100);

        await press(page);
        await expect(search(page)).toBeFocused();
        // Closed without a Prompt, the letters are in the draft, and the caret after them
        await page.keyboard.press('Escape');
        await expect(promptSelector(page)).toBeHidden();
        await page.keyboard.type('m ');
        await expect.poll(() => draft(page, platform)).toBe('Hi sum ');

        // The same again, with a Prompt
        const readAgain = await holdLibrary(page, extensionId);
        await typeSlashes(page, cdp, platform, 'up', 'Hi sum ');
        await field.focus();
        await typeAtPace(cdp, 'word', 20);
        await readAgain();
        await page.waitForTimeout(100);
        await press(page);
        await expect(search(page)).toBeFocused();
        await typeAtPace(cdp, 'summar', 30);
        await expect(search(page)).toHaveValue('summar');
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await draft(page, platform)).trimEnd()).toBe('Hi sum upSummarize this thread.');
        expect(await field.text()).toBe('password');
      });
    }
  }
});

test.describe('The letters that wait are forgotten', () => {
  const FOCUS_AND_KEYS: Listener[] = ['window focusin', 'window pointerdown', 'window keydown', 'document focusin', 'document pointerdown', 'document keydown'];
  const letters = async (page: Page, cdp: Awaited<ReturnType<typeof openDraft>>['cdp'], platform: Fixture, extensionId: string) => {
    const field = await addOther(page, 'a password');
    const readLibrary = await holdLibrary(page, extensionId);
    await typeSlashes(page, cdp, platform, 'su');
    await field.focus();
    await typeAtPace(cdp, 'pass', 20);
    await readLibrary();
    await page.waitForTimeout(100);
    return field;
  };

  test('when the site is turned off: nothing listens to the focus or the clicks, and nothing is typed', async ({ context, storage, extensionId }) => {
    const { page, cdp } = await openDraft(context, storage, 'claude');
    const world = await contentScriptWorld(page, extensionId);
    await letters(page, cdp, 'claude', extensionId);
    await storage.seed({ promptLibrarySettings: { platformChoices: { 'claude.ai': false }, customSites: [], debugMode: false } });
    await expect(promptsButton(page)).toHaveCount(0);
    await expect.poll(async () => (await world.listeners()).filter((listener) => FOCUS_AND_KEYS.includes(listener))).toEqual([]);

    await expectBack(page, 'claude', 'Hi ');
  });

  // The page's address is looked at each second, and the injector starts over a second later
  for (const platform of ['claude', 'copilot', 'perplexity-editor'] as const) {
    for (const [when, wait] of [['at once', 0], ['once the injector has started over', 2600]] as const) {
      test(`${platform}: when the page goes to another conversation and keeps the field, the user back in it ${when}`, async ({ context, storage, extensionId }) => {
        const { page, cdp } = await openDraft(context, storage, platform);
        await letters(page, cdp, platform, extensionId);
        await page.evaluate(() => { history.pushState(null, '', '/another'); });
        await page.waitForTimeout(wait);
        await expect(promptsButton(page)).toHaveCount(1);
        await expectBack(page, platform, 'Hi ');
      });
    }
  }
});

test.describe('The selector of a // opens', () => {
  for (const platform of ['claude', 'copilot', 'perplexity-editor', 'chatgpt-editor'] as const) {
    test(`${platform}: when the page has moved the focus to a password for an instant and given it back`, async ({ context, storage, extensionId }) => {
      const { page, cdp } = await openDraft(context, storage, platform);
      const field = await addOther(page, 'a password');
      const readLibrary = await holdLibrary(page, extensionId);
      await typeSlashes(page, cdp, platform, 'su');
      await field.focus();
      await page.waitForTimeout(50);
      await page.evaluate((selector) => { document.querySelector<HTMLElement>(selector)?.focus(); }, PLATFORM_FIELD[platform]);
      await typeAtPace(cdp, 'm', 10);
      await readLibrary();
      await expect(search(page)).toHaveValue('sum');
      await expect(search(page)).toBeFocused();
      expect([await field.text(), await draft(page, platform)]).toEqual(['', 'Hi ']);
    });
  }

  for (const [where, move] of [
    ['on a button', () => { document.body.appendChild(document.createElement('button')).focus(); }],
    ['nowhere', () => { (document.activeElement as HTMLElement).blur(); }],
    ['on a checkbox', () => { document.body.appendChild(Object.assign(document.createElement('input'), { type: 'checkbox' })).focus(); }],
  ] as const) {
    test(`when the focus is ${where}, which is no field`, async ({ context, storage, extensionId }) => {
      const { page, cdp } = await openDraft(context, storage, 'claude');
      const readLibrary = await holdLibrary(page, extensionId);
      await typeSlashes(page, cdp, 'claude', '');
      await page.evaluate(move);
      await readLibrary();
      await expect(search(page)).toBeFocused();
    });
  }

  const openLoading = async (context: BrowserContext, storage: ExtensionStorage, extensionId: string) => {
    await seedLibrary(storage, { prompts: [prompt], settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup' } });
    const page = await openLoadingPage(context, { after: 40 });
    const field = await addOther(page, 'a password');
    const readLibrary = await holdLibrary(page, extensionId);
    await typeAtPace(await context.newCDPSession(page), 'Hi //', 30);
    await expect(page.locator(FIELD)).toHaveAttribute('contenteditable', 'true');
    await field.focus();
    return { page, field, readLibrary };
  };

  test('in ChatGPT as it loads, the focus back in the editor that took the place of its field', async ({ context, storage, extensionId }) => {
    const { page, readLibrary } = await openLoading(context, storage, extensionId);
    await page.locator(FIELD).evaluate((editor: HTMLElement) => { editor.focus(); });
    await readLibrary();
    await expect(search(page)).toBeFocused();
    expect((await fieldText(page.locator(FIELD))).trimEnd()).toBe('Hi');
  });

  test('in ChatGPT as it loads, but not while the focus is still in a password', async ({ context, storage, extensionId }) => {
    const { page, field, readLibrary } = await openLoading(context, storage, extensionId);
    await readLibrary();
    await page.waitForTimeout(300);
    await expect(promptSelector(page)).toBeHidden();
    await page.keyboard.type('pass');
    expect([await field.text(), await field.heard()]).toEqual(['pass', []]);
    expect((await fieldText(page.locator(FIELD))).trimEnd()).toBe('Hi');
  });

  test('from the Prompts button, whatever field has the focus', async ({ context, storage }) => {
    const { page } = await openDraft(context, storage, 'claude');
    const field = await addOther(page, 'a password');
    await field.focus();
    await promptsButton(page).click();
    await expect(search(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(promptSelector(page)).toBeHidden();
    // Pressed by the page's script, or an assistive technology: the focus does not move
    await field.focus();
    await promptsButton(page).evaluate((button: HTMLElement) => { button.click(); });
    await expect(search(page)).toBeFocused();
  });
});

// The page is busy as the selector enters: the click and the Enter wait, and the click closes it
for (const letters of ['', 'su']) {
  test(`"//${letters}", then a click in the draft and Enter as the selector enters: that Enter is the page's`, async ({ context, storage }) => {
    const { page, cdp } = await openDraft(context, storage, 'copilot');
    const box = await page.locator(PLATFORM_FIELD.copilot).boundingBox();
    const at = { x: (box?.x ?? 0) + 60, y: (box?.y ?? 0) + 10, button: 'left', clickCount: 1 } as const;
    await page.evaluate(() => {
      new MutationObserver((_records, observer) => {
        if (!document.getElementById('mpm-prompt-selector')) { return; }
        observer.disconnect();
        (window as unknown as HeldWindow).__holdPage();
      }).observe(document.body, { childList: true });
    });
    await typeHeld(page, () => page.keyboard.type('//'), () => [
      ...typeLetters(cdp, letters),
      cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at }),
      cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at }),
      ...pressKey(cdp, 'Enter'),
    ]);
    await expect.poll(() => enterKeys(page)).toBe(1);
    expect((await draft(page, 'copilot')).trimEnd()).toBe(`Hi ${letters}`.trimEnd());
    await expect(promptSelector(page)).toBeHidden();
  });
}
