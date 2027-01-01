/**
 * E2E: what the user types while the Prompt selector closes (My-Prompt-Manager-kedx)
 *
 * Escape closes the selector with an animation of 180 ms. The input field has the focus back as it
 * starts, so a `//` typed at once opens the selector again and any other text lands in the field; both
 * used to go to the search field of the selector that was leaving, and were lost.
 *
 * Escape and what follows are sent together: a wait between them would let the animation end first and
 * prove nothing. A click on the close button or on the Prompts button returns before the next key is
 * sent, so on a slow machine those keys can come after the animation.
 *
 * The popover still takes the pointer while it leaves. A press on it then, such as the second one of a
 * double click on Close, inserts nothing and leaves the focus where it is, or every key typed after it is
 * lost. Those presses go through CDP, which sends them one behind the other and takes a pen and a finger
 * too, and each test asserts that they reached the selector while it was closing.
 */

import type { CDPSession, Locator, Page } from '@playwright/test';

import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { type EditorFixture, expectSelectorOpen, openPlatform, PLATFORM_FIELD, type PlatformFixture, promptSelector, promptsButton } from '../fixtures/platform-pages';
import { createPromptSeed, seedLibrary } from '../utils/storage';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOT_DIR = 'test-results/selector-closing';
const prompt = createPromptSeed({ id: 'summary', title: 'Summarize', content: 'Summarize this thread.', category: DEFAULT_CATEGORY });
/** Past the closing animation: what it could still take away is gone by then */
const CLOSING_OVER_MS = 500;

/** Opens the Platform with a draft in its field and the Prompt selector opened by a `//` typed after it */
const openOverADraft = async (storage: ExtensionStorage, open: () => Promise<Page>, platform: PlatformFixture | EditorFixture, theme: 'light' | 'dark' = 'light') => {
  await seedLibrary(storage, { prompts: [prompt], settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup', theme } });
  const page = await open();
  await expect(promptsButton(page)).toHaveCount(1);
  const field = page.locator(PLATFORM_FIELD[platform]);
  await field.click();
  await page.keyboard.type('My draft //');
  await expectSelectorOpen(page);
  await expectText(page, platform, 'My draft');
  return { page, field };
};

/** What the field holds, without the spaces and the line an editor keeps at its end */
const expectText = (page: Page, platform: PlatformFixture | EditorFixture, text: string) =>
  expect.poll(() => page.locator(PLATFORM_FIELD[platform]).evaluate((element) =>
    (element instanceof HTMLTextAreaElement ? element.value : (element.textContent ?? '')).replace(/\u00a0/g, ' ').trim())).toBe(text);

type Pointer = 'mouse' | 'pen' | 'touch';
interface Point { x: number; y: number }

/** Waits for the opening animation of the selector, and of its rows, to end: a point measured before is not where they are */
const selectorAtRest = (page: Page) => promptSelector(page).evaluate(async (element) => {
  await Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished.catch(() => undefined)));
});

const centerOf = async (locator: Locator): Promise<Point> => {
  const box = await locator.boundingBox();
  if (!box) { throw new Error('nothing to press: the element is not laid out'); }
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

/** The inputs of one press, sent without waiting for the page. Chrome makes the click of a tap itself */
const press = (cdp: CDPSession, point: Point, pointerType: Pointer = 'mouse', clickCount = 1): Promise<unknown>[] =>
  pointerType === 'touch'
    ? [cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] }), cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })]
    : (['mousePressed', 'mouseReleased'] as const).map((type) => cdp.send('Input.dispatchMouseEvent', { type, ...point, button: 'left', clickCount, pointerType }));

const pressEscape = (cdp: CDPSession): Promise<unknown>[] =>
  (['keyDown', 'keyUp'] as const).map((type) => cdp.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }));

/** Notes each press of the page from now on: on the selector while it is open, on it while it leaves, or on the page */
const notePresses = (page: Page) => page.evaluate(() => {
  const noted: string[] = [];
  Object.assign(window, { notedPresses: noted });
  window.addEventListener('mousedown', (event) => {
    const host = event.target instanceof Element && event.target.id === 'mpm-prompt-selector' ? event.target : null;
    const closing = host?.shadowRoot?.querySelector('[role="dialog"]')?.getAttribute('data-closing');
    noted.push(host ? (closing === 'true' ? 'leaving selector' : 'open selector') : 'page');
  }, true);
});
/** The presses noted since the last call */
const pressesNoted = (page: Page) => page.evaluate(() => (window as unknown as { notedPresses: string[] }).notedPresses.splice(0));

/** The selector a `//` opened again: it stays once the first one's animation is over, and what is typed is a search in it */
const expectOpenedAgain = async (page: Page, message?: string): Promise<void> => {
  await expectSelectorOpen(page);
  await page.waitForTimeout(CLOSING_OVER_MS);
  await expect(promptSelector(page), message).toHaveAttribute('data-closing', 'false');
  await expect(promptSelector(page).getByRole('combobox', { name: 'Search prompts' }), message).toBeFocused();
};

/** One field of each kind: plain ones, and the editors of ChatGPT, Mistral, Perplexity and Microsoft 365 Copilot */
const FIELDS: readonly (PlatformFixture | EditorFixture)[] = ['claude', 'copilot', 'chatgpt-editor', 'mistral-editor', 'perplexity-editor', 'm365copilot-editor'];

test.describe('Typing while the Prompt selector closes', () => {
  for (const platform of FIELDS) {
    test(`${platform}: Escape then // at once opens the selector again, over the draft as it was`, async ({ context, storage }) => {
      const { page } = await openOverADraft(storage, () => openPlatform(context, platform), platform);

      await Promise.all([page.keyboard.press('Escape'), page.keyboard.type('//')]);
      await expectOpenedAgain(page);
      await expectText(page, platform, 'My draft');
    });

    test(`${platform}: Escape then text at once keeps every character, after the draft`, async ({ context, storage }) => {
      const { page, field } = await openOverADraft(storage, () => openPlatform(context, platform), platform);

      await Promise.all([page.keyboard.press('Escape'), page.keyboard.type('goes on')]);
      await expectText(page, platform, 'My draft goes on');
      await expect(promptSelector(page)).toBeHidden();
      await page.waitForTimeout(CLOSING_OVER_MS);
      await expect(field).toBeFocused();
      // The caret has stayed after what was typed
      await page.keyboard.type(' and on');
      await expectText(page, platform, 'My draft goes on and on');
    });
  }

  for (const theme of ONE_THEME) {
    test(`${theme}: closed from its close button or by a second click on the Prompts button, a // typed at once opens it again`, async ({ context, storage }) => {
      const { page } = await openOverADraft(storage, () => openPlatform(context, 'claude'), 'claude', theme);
      await expect(page.locator('#mpm-prompt-selector')).toHaveAttribute('data-theme', theme);

      for (const [closing, close] of [
        ['Escape', () => page.keyboard.press('Escape')],
        ['close-button', () => promptSelector(page).getByRole('button', { name: 'Close' }).click()],
        ['prompts-button', () => promptsButton(page).click()],
      ] as const) {
        await close();
        await page.keyboard.type('//');
        await expectOpenedAgain(page, closing);
        await expectText(page, 'claude', 'My draft');
        await page.screenshot({ path: `${SCREENSHOT_DIR}/${theme}-after-${closing}.png`, animations: 'disabled' });
      }
    });
  }

  test('Escape, a click in the field, then // at once opens it again', async ({ context, storage }) => {
    const { page, field } = await openOverADraft(storage, () => openPlatform(context, 'claude'), 'claude');
    const box = await field.boundingBox();
    if (!box) { throw new Error('the field is not laid out'); }

    await Promise.all([
      page.keyboard.press('Escape'),
      page.mouse.click(box.x + box.width - 5, box.y + 10),
      page.keyboard.type('//'),
    ]);
    await expectOpenedAgain(page);
    await expectText(page, 'claude', 'My draft');
  });

  for (const platform of ['claude', 'copilot'] as const) {
    for (const pointer of ['mouse', 'pen', 'touch'] as const) {
      test(`${platform}: Close pressed twice (${pointer}), then text, which goes in the draft`, async ({ context, storage }) => {
        const { page, field } = await openOverADraft(storage, () => openPlatform(context, platform), platform);
        const cdp = await context.newCDPSession(page);
        await selectorAtRest(page);
        const close = await centerOf(promptSelector(page).getByRole('button', { name: 'Close' }));
        await notePresses(page);

        await Promise.all([...press(cdp, close, pointer), ...press(cdp, close, pointer, 2)]);
        await page.keyboard.type('goes on');
        await expectText(page, platform, 'My draft goes on');
        expect(await pressesNoted(page)).toEqual(['open selector', 'leaving selector']);

        // Still there once the selector has gone, with the caret after what was typed
        await expect(promptSelector(page)).toBeHidden();
        await page.waitForTimeout(CLOSING_OVER_MS);
        await expect(field).toBeFocused();
        await page.keyboard.type(' and on');
        await expectText(page, platform, 'My draft goes on and on');
      });
    }
  }

  test('Escape, then a press anywhere on the leaving selector, inserts nothing and keeps the focus in the draft', async ({ context, storage }) => {
    const { page, field } = await openOverADraft(storage, () => openPlatform(context, 'claude'), 'claude');
    const cdp = await context.newCDPSession(page);
    await notePresses(page);
    let draft = 'My draft';

    for (const [part, at] of [
      ['title', () => promptSelector(page).getByRole('heading', { name: 'Insert a prompt' })],
      ['row', () => promptSelector(page).getByRole('option', { name: 'Summarize' })],
      ['tab', () => promptSelector(page).getByRole('tab', { name: 'Pinned' })],
      ['footer', () => promptSelector(page).locator('.mpm-footer')],
      ['close button', () => promptSelector(page).getByRole('button', { name: 'Close' })],
    ] as const) {
      for (const pointer of ['mouse', 'pen', 'touch'] as const) {
        await selectorAtRest(page);
        const point = await centerOf(at());
        await Promise.all([...pressEscape(cdp), ...press(cdp, point, pointer)]);
        await page.keyboard.type('on');
        draft += ' on';
        await expect.soft(field, `${part}, ${pointer}`).toBeFocused();
        await expectText(page, 'claude', draft);
        expect(await pressesNoted(page), `${part}, ${pointer}`).toEqual(['leaving selector']);
        await expect(promptSelector(page)).toBeHidden();

        // Nothing comes once it has gone, and // opens it for the next one
        await page.waitForTimeout(CLOSING_OVER_MS);
        await expectText(page, 'claude', draft);
        await page.keyboard.type(' //');
        await expectSelectorOpen(page);
      }
    }
  });

  test('Close, then a press on the search field that leaves, keeps the focus in the draft', async ({ context, storage }) => {
    const { page, field } = await openOverADraft(storage, () => openPlatform(context, 'claude'), 'claude');
    const cdp = await context.newCDPSession(page);
    // The search field takes room once it holds a search
    await page.keyboard.type('Sum');
    const search = promptSelector(page).getByRole('combobox', { name: 'Search prompts' });
    await expect(search).toHaveValue('Sum');
    await selectorAtRest(page);
    const [close, box] = [await centerOf(promptSelector(page).getByRole('button', { name: 'Close' })), await centerOf(search)];
    await notePresses(page);

    await Promise.all([...press(cdp, close), ...press(cdp, box)]);
    await page.keyboard.type('goes on');
    await expectText(page, 'claude', 'My draft goes on');
    expect(await pressesNoted(page)).toEqual(['open selector', 'leaving selector']);
    await expect(field).toBeFocused();
  });

  test('Escape, then a press on the page, leaves the focus where the user puts it', async ({ context, storage }) => {
    const { page, field } = await openOverADraft(storage, () => openPlatform(context, 'claude'), 'claude');
    const cdp = await context.newCDPSession(page);
    const attach = page.getByTestId('chat-input-attach');
    await selectorAtRest(page);
    const [button, blank] = [await centerOf(attach), { x: 1000, y: 600 }];
    await notePresses(page);

    for (const [point, focused] of [[button, attach], [blank, page.locator('body')]] as const) {
      await Promise.all([...pressEscape(cdp), ...press(cdp, point)]);
      await expect(promptSelector(page)).toBeHidden();
      await page.waitForTimeout(CLOSING_OVER_MS);
      expect(await pressesNoted(page)).toEqual(['page']);
      await expect(field).not.toBeFocused();
      expect(await focused.evaluate((element) => element === document.activeElement)).toBe(true);
      await expectText(page, 'claude', 'My draft');

      await field.click();
      await pressesNoted(page);
      await page.keyboard.press('ControlOrMeta+ArrowDown');
      await page.keyboard.press('End');
      await page.keyboard.type(' //');
      await expectSelectorOpen(page);
      await selectorAtRest(page);
    }
  });
});
