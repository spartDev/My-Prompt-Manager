/**
 * E2E: a `//` typed in a field the page replaces (My-Prompt-Manager-0c6i, My-Prompt-Manager-p7a4)
 *
 * ChatGPT shows a <textarea> while it loads, then puts its editor there and carries the text over. A
 * `//` typed just before was lost: it stayed in the text with no Prompt selector, or it left the text and
 * the selector closed with the <textarea>. The selector now follows the `//` into the new field.
 *
 * Only that `//`. One the user did not type (a draft the page restores), one the user went on from, or
 * one whose caret is not right after it any more opens nothing, and the text stays as it is.
 */

import type { Page } from '@playwright/test';

import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { fieldText, insertionPill, undoButton } from '../fixtures/insertion-flow';
import { enterKeys, expectSelectorOpen, openPromptSelector, promptSelector, promptsButton } from '../fixtures/platform-pages';
import { type Exchange, exchangeField, FIELD, openExchangePage } from '../fixtures/replaced-field-page';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const SCREENSHOT_DIR = 'test-results/replaced-field';
const prompt = createPromptSeed({ id: 'summary', title: 'Summarize', content: 'Summarize this.', category: DEFAULT_CATEGORY });
/**
 * Past the second in which the new field is looked for, and the quarter of a second the open selector
 * takes at most to see its field gone: what a `//` does in the new field is done by then
 */
const SETTLED_MS = 1500;

const seed = (storage: ExtensionStorage, theme: 'light' | 'dark' = 'light') =>
  seedLibrary(storage, { prompts: [prompt], settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup', theme } });

const search = (page: Page) => promptSelector(page).getByRole('combobox', { name: 'Search prompts' });
const text = (page: Page) => fieldText(page.locator(FIELD));
const isEditor = (page: Page) => page.locator(FIELD).evaluate((element) => !(element instanceof HTMLTextAreaElement));

/** Types 'Hi there', then `//` before "there" */
const typeInsideADraft = async (page: Page) => {
  await page.keyboard.type('Hi there');
  for (const _letter of 'there') {
    await page.keyboard.press('ArrowLeft');
  }
  await page.keyboard.type('//');
};

/** The page has put its editor in place, and what the `//` did there is over: the selector is closed, the text as given */
const expectNothingOpened = async (page: Page, left: string) => {
  await expect.poll(() => isEditor(page)).toBe(true);
  await page.waitForTimeout(SETTLED_MS);
  await expect(promptSelector(page)).toBeHidden();
  expect(await text(page)).toBe(left);
};

/** The selector stays open over the new field, with the keyboard, and its Prompt goes where the `//` was; Undo puts the text back as it was typed */
const expectOpenOverTheEditor = async (page: Page, before: string, after: string) => {
  await expectSelectorOpen(page);
  await expect.poll(() => isEditor(page)).toBe(true);
  await page.waitForTimeout(SETTLED_MS);
  await expect(promptSelector(page)).toHaveAttribute('data-closing', 'false');
  await expect(search(page)).toBeFocused();
  expect(await text(page)).toBe(before + after);

  await page.keyboard.press('Enter');
  await expect(insertionPill(page)).toHaveAttribute('data-kind', 'inserted');
  expect(await text(page)).toBe(`${before}${prompt.content}${after}`);
  expect(await enterKeys(page), 'the Enter that chose the Prompt sent no message').toBe(0);
  await undoButton(page).click();
  await expect.poll(() => text(page)).toBe(before + after);
};

const EXCHANGES: readonly [string, Exchange][] = [
  // The live page, as read on 2026-12-23
  ['0.7 s after, on a page that stops the keys before the document hears them', { when: 700, stopsKeys: true }],
  ['between the slashes', { when: 'first slash' }],
  ['as the second slash is written', { when: 'second slash' }],
  ['as the second slash is written, its text and caret 100 ms later', { when: 'second slash', textAfter: 100 }],
  ['right after, as the selector loads', { when: 0 }],
  ['0.7 s after, under the open selector', { when: 700 }],
  ['0.7 s after, its text 100 ms later', { when: 700, textAfter: 100 }],
  ['0.7 s after, the page giving its editor the focus', { when: 700, takesFocus: true }],
  ['0.7 s after, the focus given twice, with the text 100 ms later', { when: 700, takesFocus: true, textAfter: 100 }],
  ['between the slashes, the old field left hidden', { when: 'first slash', keepsOld: true }],
  ['as the second slash is written, the old field left hidden', { when: 'second slash', keepsOld: true }],
  ['0.7 s after, the old field left hidden', { when: 700, keepsOld: true }],
];

test.describe('A // typed in a field the page replaces opens the Prompt selector over the new one', () => {
  for (const [name, exchange] of EXCHANGES) {
    test(`replaced ${name}: in an empty field, and inside a draft`, async ({ context, storage }) => {
      await seed(storage);
      const empty = await openExchangePage(context, exchange);
      await empty.keyboard.type('//');
      await expectOpenOverTheEditor(empty, '', '');
      await empty.close();

      const draft = await openExchangePage(context, exchange);
      await typeInsideADraft(draft);
      await expectOpenOverTheEditor(draft, 'Hi ', 'there');
    });
  }

  test("'Hi //there' leaves 'Hi there', on a page that stops the keys and then replaces the field", async ({ context, storage }) => {
    await seed(storage);
    const page = await openExchangePage(context, { when: 700, stopsKeys: true });
    await typeInsideADraft(page);
    await expectOpenOverTheEditor(page, 'Hi ', 'there');
  });

  test('replaced before the first slash, the old field left hidden: the // typed at once in the new one opens it', async ({ context, storage }) => {
    await seed(storage);
    const page = await openExchangePage(context, { keepsOld: true });
    await exchangeField(page);
    await page.keyboard.type('//');
    await expectOpenOverTheEditor(page, '', '');
  });

  test('a second replacement is followed too, and a search under way goes on', async ({ context, storage }) => {
    await seed(storage);
    const page = await openExchangePage(context, { takesFocus: true });
    await typeInsideADraft(page);
    await expectSelectorOpen(page);
    // Letters typed in the very instant the search field shows replace one another (React listens to
    // the selector's store a moment later), whatever the page does: not what is tested here
    await page.waitForTimeout(250);
    await page.keyboard.type('su');
    await expect(search(page)).toHaveValue('su');
    await exchangeField(page);
    await page.keyboard.type('mm');
    await expect(search(page)).toHaveValue('summ');
    await exchangeField(page);
    await page.keyboard.type('ar');
    await expect(search(page)).toHaveValue('summar');
    await expectOpenOverTheEditor(page, 'Hi ', 'there');
  });

  test('Escape gives the new field the focus, the caret where the // was', async ({ context, storage }) => {
    await seed(storage);
    const page = await openExchangePage(context, { when: 700 });
    await typeInsideADraft(page);
    await expectSelectorOpen(page);
    await expect.poll(() => isEditor(page)).toBe(true);
    await page.waitForTimeout(SETTLED_MS);
    await page.keyboard.press('Escape');
    await expect(promptSelector(page)).toBeHidden();
    await page.keyboard.type('you ');
    await expect.poll(() => text(page)).toBe('Hi you there');
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`${theme}: the selector stands by the new field, with its Prompts button`, async ({ context, storage }) => {
      await seed(storage, theme);
      const page = await openExchangePage(context, { when: 700, stopsKeys: true });
      await page.keyboard.type('//');
      await expectSelectorOpen(page);
      await expect.poll(() => isEditor(page)).toBe(true);
      await page.waitForTimeout(SETTLED_MS);
      await expect(promptsButton(page)).toHaveCount(1);
      const field = await page.locator(FIELD).boundingBox();
      const selector = await promptSelector(page).boundingBox();
      expect(selector?.x).toBeCloseTo(field?.x ?? 0, 0);
      await page.screenshot({ path: `${SCREENSHOT_DIR}/${theme}.png` });
    });
  }
});

test.describe('What opens nothing in the new field, and leaves its text as it is', () => {
  const DRAFTS = ['https://example.com', 'const a = 1; // the first', 'Notes //', '//'];

  test('a draft the page restores that holds //, with nothing typed', async ({ context, storage }) => {
    await seed(storage);
    for (const restores of DRAFTS) {
      const page = await openExchangePage(context, { restores });
      await exchangeField(page);
      await expectNothingOpened(page, restores);
      await page.close();
    }
  });

  test('a draft the page restores in place of the // typed', async ({ context, storage }) => {
    await seed(storage);
    for (const restores of DRAFTS.slice(0, 3)) {
      const page = await openExchangePage(context, { when: 'second slash', restores });
      await page.keyboard.type('//');
      await expectNothingOpened(page, restores);
      await page.close();
    }
    // The selector is open when it comes: it closes, with nothing to insert into
    const page = await openExchangePage(context, { when: 700, restores: 'Notes //' });
    await page.keyboard.type('//');
    await expectSelectorOpen(page);
    await expectNothingOpened(page, 'Notes //');
  });

  test('the // of a URL', async ({ context, storage }) => {
    await seed(storage);
    const page = await openExchangePage(context, { when: 'second slash' });
    await page.keyboard.type('https://');
    await expectNothingOpened(page, 'https://');
    await page.keyboard.type('example.com');
    expect(await text(page)).toBe('https://example.com');
  });

  test('a // the caret is not after any more, or in a field without the focus', async ({ context, storage }) => {
    await seed(storage);
    for (const caret of ['start', 'lost'] as const) {
      const page = await openExchangePage(context, { when: 'second slash', caret });
      await page.keyboard.type('Hi //');
      await expectNothingOpened(page, 'Hi //');
      await page.close();
    }
  });

  test('a // the user has gone on from: every character typed stays', async ({ context, storage }) => {
    await seed(storage);
    const page = await openExchangePage(context, { when: 'second slash', caret: 'start' });
    await page.keyboard.type('Hi //');
    // The // is looked for in the new field meanwhile
    await page.keyboard.type('Oh ');
    // The caret comes right after the //: too late, the user has gone on
    await page.keyboard.press('ControlOrMeta+ArrowRight');
    await page.keyboard.press('End');
    await expectNothingOpened(page, 'Oh Hi //');
    // The next // is another one
    await page.keyboard.type(' //');
    await expectSelectorOpen(page);
    expect((await text(page)).trimEnd()).toBe('Oh Hi //');
  });

  test('a // the user went on from while the page was too busy to hear the keys', async ({ context, storage }) => {
    await seed(storage);
    // The page takes the text as it was at the second slash: the letters typed since are its own loss
    for (const [exchange, left] of [[{}, 'Hi //sum'], [{ textAfter: 100 }, 'Hi //']] as const) {
      const page = await openExchangePage(context, { when: 'second slash', busy: 400, ...exchange });
      await page.keyboard.type('Hi /');
      // Pressed without waiting for the page: the letters are in its queue when it is free again
      await Promise.all([...'/sum'].map((key) => page.keyboard.press(key)));
      await expectNothingOpened(page, left);
      await page.close();
    }
  });

  test('a field that was there already, which the user did not type in', async ({ context, storage }) => {
    await seed(storage);
    const page = await openExchangePage(context, { beside: 'Hi ' });
    await page.keyboard.type('Hi //');
    await expectSelectorOpen(page);
    await page.locator('.field').evaluate((element) => { element.remove(); });
    await expect(promptSelector(page)).toBeHidden();
    expect(await page.locator('#beside').inputValue()).toBe('Hi ');
  });

  test('a selector opened from the Prompts button: it closes with its field, as before', async ({ context, storage }) => {
    await seed(storage);
    const page = await openExchangePage(context, {});
    await openPromptSelector(page);
    await exchangeField(page);
    await expectNothingOpened(page, '');
  });

  test('a site turned off: while the new field is looked for, under the open selector, and after', async ({ context, storage }) => {
    const turnOff = () => storage.seed({ promptLibrarySettings: { platformChoices: { 'chatgpt.com': false }, customSites: [], debugMode: false } });
    await seed(storage);
    // The // is in the new field 900 ms after it shows: the site is off by then
    const waiting = await openExchangePage(context, { when: 'second slash', textAfter: 900 });
    const open = await openExchangePage(context, { when: 700 });
    await open.keyboard.type('//');
    await expectSelectorOpen(open);
    await waiting.bringToFront();
    await waiting.keyboard.type('Hi //');
    await turnOff();
    await expectNothingOpened(waiting, 'Hi //');
    await expectNothingOpened(open, '');

    await open.bringToFront();
    await open.locator(FIELD).click();
    await open.keyboard.type('//');
    await expectNothingOpened(open, '//');
  });
});
