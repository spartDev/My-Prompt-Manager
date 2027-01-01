/**
 * E2E: a `//` typed in the field ChatGPT shows while it loads (My-Prompt-Manager-0c6i, My-Prompt-Manager-p7a4)
 *
 * ChatGPT first shows a <textarea> whose events it stops at its window, then puts its editor there with
 * the text carried over. A `//` typed meanwhile opened nothing, or its selector closed with the
 * <textarea>. The Prompt selector now hears it, and moves over the editor.
 *
 * Only there: with any other field in that place, or at another address, the selector closes as it did,
 * and on the other Platforms and on a Custom site nothing changes.
 */

import type { Page } from '@playwright/test';

import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { contentScriptWorld } from '../fixtures/content-script-world';
import { CUSTOM_SITE_EXTENSION_PATH, CUSTOM_SITE_HOSTNAME, CUSTOM_SITE_URL } from '../fixtures/custom-site-build';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { fieldText, insertionPill, undoButton } from '../fixtures/insertion-flow';
import { editorHtml, exchangeField, exchangeTextarea, FIELD, openComposer, openLoadingPage } from '../fixtures/loading-field-page';
import { enterKeys, expectSelectorOpen, openPlatform, openPromptSelector, PLATFORM_FIELD, PLATFORM_FIXTURES, promptSelector, promptsButton } from '../fixtures/platform-pages';
import { createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOT_DIR = 'test-results/loading-field';
const prompt = createPromptSeed({ id: 'summary', title: 'Summarize', content: 'Summarize this.', category: DEFAULT_CATEGORY });
/** Past the 250 ms the open selector takes at most to see its field gone, and the 180 ms it takes to leave */
const SETTLED_MS = 1000;

const seed = (storage: ExtensionStorage, theme: 'light' | 'dark' = 'light') =>
  seedLibrary(storage, { prompts: [prompt], settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup', theme } });

const search = (page: Page) => promptSelector(page).getByRole('combobox', { name: 'Search prompts' });
const text = (page: Page) => fieldText(page.locator(FIELD));
const isEditor = (page: Page) => page.locator(FIELD).evaluate((field) => !(field instanceof HTMLTextAreaElement));

/** Types 'Hi there', then `//` before "there", or only `//` */
const typeSlashes = async (page: Page, draft: 'Hi there' | '' = '') => {
  await page.keyboard.type(draft);
  for (const _letter of draft === '' ? '' : 'there') {
    await page.keyboard.press('ArrowLeft');
  }
  await page.keyboard.type('//');
};

/** The selector is over the editor, with the keyboard, and stays */
const expectOverTheEditor = async (page: Page, left: string) => {
  await expectSelectorOpen(page);
  await expect.poll(() => isEditor(page)).toBe(true);
  await page.waitForTimeout(SETTLED_MS);
  await expect(promptSelector(page)).toHaveAttribute('data-closing', 'false');
  await expect(search(page)).toBeFocused();
  expect(await text(page)).toBe(left);
};

const expectClosed = async (page: Page) => {
  await page.waitForTimeout(SETTLED_MS);
  await expect(promptSelector(page)).toBeHidden();
};

type World = Awaited<ReturnType<typeof contentScriptWorld>>;
/** The listeners of the focus: those of a page with no selector open, which an open one adds nothing to */
const focusListeners = async (world: World) => (await world.listeners()).filter((listener) => / focus(in|out)$/.test(listener));
/** What the content script hears of the slash and, with the selector open, of the press outside: on the document; `also` the rest */
const expectHeardOnDocument = async (world: World, focus: string[], also: string[] = []) => {
  await expect.poll(async () => (await world.listeners()).filter((listener) => / (beforeinput|input|keydown|pointerdown)$/.test(listener)))
    .toEqual(['document beforeinput', 'document input', 'document keydown', 'document pointerdown', ...also]);
  expect(await focusListeners(world)).toEqual(focus);
};

test.describe('A // typed in the <textarea> ChatGPT shows while it loads', () => {
  for (const after of [0, 20, 100, 300, 700]) {
    for (const draft of ['Hi there', ''] as const) {
      test(`the editor comes ${String(after)} ms after ${draft === '' ? 'two slashes typed at once' : "'Hi //there'"}: the selector is over it, with ${draft === '' ? 'an empty field' : "'Hi there'"}`, async ({ context, storage }) => {
        await seed(storage);
        const page = await openLoadingPage(context, { after });
        await typeSlashes(page, draft);
        await expectOverTheEditor(page, draft);

        await page.keyboard.press('Enter');
        await expect(insertionPill(page)).toHaveAttribute('data-kind', 'inserted');
        expect(await text(page)).toBe(draft === '' ? prompt.content : `Hi ${prompt.content}there`);
        expect(await enterKeys(page), 'the Enter that chose the Prompt sent no message').toBe(0);
        await undoButton(page).click();
        await expect.poll(() => text(page)).toBe(draft);
      });
    }
  }

  // That is before its search field had the focus, until My-Prompt-Manager-gmrk: the selector closed
  test('the editor comes as the selector enters the page: the selector is over it, with the keyboard', async ({ context, storage }) => {
    await seed(storage);
    const page = await openLoadingPage(context);
    await page.evaluate(() => {
      new MutationObserver((_records, observer) => {
        if (document.getElementById('mpm-prompt-selector')) {
          observer.disconnect();
          (window as unknown as { __exchange: () => void }).__exchange();
        }
      }).observe(document.body, { childList: true });
    });
    await typeSlashes(page, 'Hi there');
    await expectOverTheEditor(page, 'Hi there');
  });

  test('the editor comes in the task that writes the second slash: the // stays, as typed', async ({ context, storage }) => {
    await seed(storage);
    const page = await openLoadingPage(context, { after: 'same task', focusAt: [250] });
    await typeSlashes(page, 'Hi there');
    await expectClosed(page);
    expect(await text(page)).toBe('Hi //there');
    // The next one, in the editor, opens it
    await page.keyboard.type(' //');
    await expectSelectorOpen(page);
  });

  test('another <textarea> comes first, then the editor: the selector follows twice, with its search', async ({ context, storage }) => {
    await seed(storage);
    const page = await openLoadingPage(context);
    await typeSlashes(page, 'Hi there');
    await expectSelectorOpen(page);
    await page.keyboard.type('summ');
    await exchangeTextarea(page);
    await page.waitForTimeout(SETTLED_MS);
    await exchangeField(page);
    await expectOverTheEditor(page, 'Hi there');
    await expect(search(page)).toHaveValue('summ');
  });

  test('Enter or Escape right after the exchange: the Prompt goes in the editor, or the caret goes back in it', async ({ context, storage }) => {
    await seed(storage);
    for (const wait of [0, 60]) {
      const page = await openLoadingPage(context);
      await typeSlashes(page, 'Hi there');
      await expect(search(page)).toBeFocused();
      await exchangeField(page);
      await page.waitForTimeout(wait);
      await page.keyboard.press('Enter');
      await expect(insertionPill(page)).toHaveAttribute('data-kind', 'inserted');
      expect(await text(page)).toBe(`Hi ${prompt.content}there`);
      await page.close();
    }
    const page = await openLoadingPage(context);
    await typeSlashes(page, 'Hi there');
    await expect(search(page)).toBeFocused();
    await exchangeField(page);
    await page.keyboard.press('Escape');
    await page.keyboard.type('you ');
    await expect.poll(() => text(page)).toBe('Hi you there');
  });

  test('the page gives its editor the focus while the selector is open over it: the keys stay in the selector', async ({ context, storage }) => {
    await seed(storage);
    for (const after of [0, 300]) {
      const page = await openLoadingPage(context, { after, focusAt: [600, 900] });
      await typeSlashes(page);
      await expectSelectorOpen(page);
      await expect.poll(() => isEditor(page)).toBe(true);
      await page.waitForTimeout(1500);
      await expect(search(page)).toBeFocused();
      await page.keyboard.type('summ');
      await expect(search(page)).toHaveValue('summ');
      expect(await text(page)).toBe('');
      await page.keyboard.press('Enter');
      await expect(insertionPill(page)).toHaveAttribute('data-kind', 'inserted');
      expect(await enterKeys(page), 'nothing was sent to the page').toBe(0);
      await page.close();
    }
  });

  /** The keyboard is in the selector, over the editor: a search, then Enter, go there and not to the page */
  const expectKeysInTheSelector = async (page: Page) => {
    await expectOverTheEditor(page, 'Hi there');
    await page.keyboard.type('summ');
    await expect(search(page)).toHaveValue('summ');
    await page.keyboard.press('Enter');
    await expect(insertionPill(page)).toHaveAttribute('data-kind', 'inserted');
    expect(await text(page)).toBe(`Hi ${prompt.content}there`);
    expect(await enterKeys(page), 'nothing was sent to the page').toBe(0);
  };

  test('the editor comes after a press on the footer of the selector, which takes no focus: the keys go to the selector', async ({ context, storage }) => {
    await seed(storage);
    const page = await openLoadingPage(context);
    await typeSlashes(page, 'Hi there');
    await expect(search(page)).toBeFocused();
    await promptSelector(page).locator('.mpm-footer').click();
    await expect(search(page)).not.toBeFocused();
    await expectSelectorOpen(page);
    await exchangeField(page);
    await expectKeysInTheSelector(page);
  });

  test('the editor comes while another tab is in front: the keys go to the selector once the user is back', async ({ context, storage }) => {
    await seed(storage);
    const page = await openLoadingPage(context);
    await typeSlashes(page, 'Hi there');
    await expect(search(page)).toBeFocused();
    // Playwright gives every page the focus; without that, the page has it only while it is in front
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    const other = await context.newPage();
    await other.bringToFront();
    await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(false);
    await exchangeField(page);
    await page.waitForTimeout(SETTLED_MS);
    await page.bringToFront();
    await expect.poll(() => page.evaluate(() => document.hasFocus())).toBe(true);
    await expectKeysInTheSelector(page);
  });

  test('a <textarea> the page does not mark keeps its //, as typed', async ({ context, storage }) => {
    await seed(storage);
    const page = await openLoadingPage(context, { after: 300, unmarked: true });
    await typeSlashes(page, 'Hi there');
    await expectClosed(page);
    expect(await text(page)).toBe('Hi //there');
  });

  // The page stops the press in its <textarea> before the document hears it
  test('a click back in the <textarea> closes the selector, opened by // or by the Prompts button', async ({ context, storage }) => {
    await seed(storage);
    const page = await openLoadingPage(context);
    for (const open of [() => typeSlashes(page), () => openPromptSelector(page)]) {
      await open();
      await expectSelectorOpen(page);
      const field = await page.locator(FIELD).boundingBox();
      await page.mouse.click((field?.x ?? 0) + 450, (field?.y ?? 0) + 10);
      await expect(promptSelector(page)).toBeHidden();
      await expect(page.locator(FIELD)).toBeFocused();
    }
  });

  test('a // the user did not type, or the // of a URL, opens nothing', async ({ context, storage }) => {
    await seed(storage);
    for (const draft of ['https://example.com', 'const a = 1; // the first', 'Notes //']) {
      const page = await openLoadingPage(context, { draft });
      await exchangeField(page);
      await expectClosed(page);
      expect(await text(page)).toBe(draft);
      await page.close();
    }
    const page = await openLoadingPage(context, { after: 100 });
    await page.keyboard.type('https://');
    await expectClosed(page);
    expect(await text(page)).toBe('https://');
  });

  test('ChatGPT turned off: the selector goes from over the editor, and a // opens nothing', async ({ context, storage }) => {
    await seed(storage);
    const page = await openLoadingPage(context, { after: 100 });
    await typeSlashes(page);
    await expectOverTheEditor(page, '');
    await storage.seed({ promptLibrarySettings: { platformChoices: { 'chatgpt.com': false }, customSites: [], debugMode: false } });
    await expect(promptSelector(page)).toBeHidden();
    await page.locator(FIELD).click();
    await page.keyboard.type('//');
    await expectClosed(page);
    expect(await text(page)).toBe('//');
  });

  for (const theme of ONE_THEME) {
    test(`${theme}: the selector stands by the editor, with its Prompts button`, async ({ context, storage }) => {
      await seed(storage, theme);
      const page = await openLoadingPage(context, { after: 300 });
      await typeSlashes(page);
      await expectOverTheEditor(page, '');
      await expect(promptsButton(page)).toHaveCount(1);
      const field = await page.locator(FIELD).boundingBox();
      expect((await promptSelector(page).boundingBox())?.x).toBeCloseTo(field?.x ?? 0, 0);
      await page.screenshot({ path: `${SCREENSHOT_DIR}/${theme}.png` });
    });
  }
});

test.describe('With another field in that place, the selector closes and inserts nothing', () => {
  const OTHERS: readonly [string, { instead?: string; address?: string }, string[]][] = [
    ['the editor of another conversation, at its address', { address: '/c/another' }, ['']],
    ['a field for instructions', { instead: '<textarea class="field" placeholder="Instructions"></textarea>' }, ['']],
    ['an editor in a dialog', { instead: `<div role="dialog">${editorHtml()}</div>` }, ['']],
    ['two editors', { instead: editorHtml() + editorHtml() }, ['', '']],
    ['an editor with another text', { instead: editorHtml('Notes //') }, ['Notes //']],
  ];
  for (const [name, exchange, texts] of OTHERS) {
    test(name, async ({ context, storage }) => {
      await seed(storage);
      const page = await openLoadingPage(context);
      await typeSlashes(page);
      await expectSelectorOpen(page);
      await exchangeField(page, exchange);
      await expectClosed(page);
      const fields = await page.locator(FIELD).all();
      expect(await Promise.all(fields.map(fieldText))).toEqual(texts);
    });
  }
});

test.describe('On the other Platforms, nothing changes', () => {
  test('Back to another conversation closes the selector', async ({ context, storage }) => {
    await seed(storage);
    const page = await openComposer(context, 'https://claude.ai/chat/a', editorHtml(), `
      history.pushState('b', '', '/chat/b');
      addEventListener('popstate', () => { document.querySelector('.field').outerHTML = ${JSON.stringify(editorHtml())}; document.querySelector('.field').focus(); });
    `);
    await typeSlashes(page);
    await expectSelectorOpen(page);
    await page.goBack();
    await expectClosed(page);
    expect(await text(page)).toBe('');
  });

  for (const url of ['https://claude.ai/new', 'https://chatgpt.com/']) {
    test(`${new URL(url).hostname}: a page that builds its field again at each input keeps the //`, async ({ context, storage }) => {
      await seed(storage);
      for (const again of ['build()', 'requestAnimationFrame(build)']) {
        const page = await openComposer(context, url, '<textarea class="field"></textarea>', `
          const build = () => { const old = document.querySelector('.field'); const next = old.cloneNode(); next.value = old.value; old.replaceWith(next); next.focus(); next.setSelectionRange(next.value.length, next.value.length); };
          document.addEventListener('input', () => { ${again}; });
        `);
        await page.keyboard.type('Hi //', { delay: 60 });
        await expectClosed(page);
        expect(await text(page)).toBe('Hi //');
        await page.close();
      }
    });
  }

  for (const platform of PLATFORM_FIXTURES) {
    // On ChatGPT, those of the window are for its loading field alone
    const also = platform === 'chatgpt' ? ['window beforeinput', 'window input', 'window keydown'] : [];
    test(`${platform}: the slash and the press outside are heard on the document`, async ({ context, storage, extensionId }) => {
      await seed(storage);
      const page = await openPlatform(context, platform);
      await expect(promptsButton(page)).toHaveCount(1);
      const world = await contentScriptWorld(page, extensionId);
      const focus = await focusListeners(world);
      await page.locator(PLATFORM_FIELD[platform]).click();
      await page.keyboard.type('//', { delay: 60 });
      await expectSelectorOpen(page);
      await expectHeardOnDocument(world, focus, also);
      await world.detach();
    });
  }
});

test.describe('On a Custom site, nothing changes', () => {
  test.use({ extensionPath: CUSTOM_SITE_EXTENSION_PATH });

  const openCustomSite = async (storage: ExtensionStorage, open: () => Promise<Page>) => {
    await seed(storage);
    await storage.seed({ promptLibrarySettings: { platformChoices: {}, customSites: [{ hostname: CUSTOM_SITE_HOSTNAME, displayName: 'Custom', enabled: true, dateAdded: Date.now() }], debugMode: false } });
    return open();
  };

  test('the slash and the press outside are heard on the document', async ({ context, storage, extensionId }) => {
    const page = await openCustomSite(storage, () => openComposer(context, CUSTOM_SITE_URL, '<textarea class="field"></textarea>'));
    const world = await contentScriptWorld(page, extensionId);
    const focus = await focusListeners(world);
    await typeSlashes(page);
    await expectSelectorOpen(page);
    await expectHeardOnDocument(world, focus);
    await world.detach();
  });

  test('with the chat box hidden, a // typed in another field stays there', async ({ context, storage }) => {
    const page = await openCustomSite(storage, () => openComposer(context, CUSTOM_SITE_URL, `
      <div id="chat"><textarea class="field"></textarea></div><div id="tasks" style="display: none"><input class="field" type="text"></div>`));
    // The click made the injector look for the chat box, 100 ms later: found while it shows, it stays the chat box
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      for (const [id, display] of [['chat', 'none'], ['tasks', '']] as const) { document.getElementById(id)?.style.setProperty('display', display); }
    });
    await page.locator(FIELD).click();
    await page.keyboard.type('// call Ann', { delay: 60 });
    await expectClosed(page);
    expect(await text(page)).toBe('// call Ann');
  });
});
