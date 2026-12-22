/**
 * E2E: the Prompt selector across an in-page navigation (My-Prompt-Manager-0t9z)
 *
 * A chat Platform changes the page's address without a reload (`history.pushState`: a new chat, the
 * first message sent) and most often keeps its composer. The content script starts over 1 to 2 s
 * later, which used to take the Prompt selector away: a `//` typed around that moment was lost, out
 * of the field with no selector. The restart now waits until the user is done in the selector.
 *
 * On the Claude stand-in. A page is looked at 3 s after its address changed, past the restart:
 * nothing on the page tells that a restart waits.
 */

import type { Page } from '@playwright/test';

import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { insertionPill, tabToUndo } from '../fixtures/insertion-flow';
import { choosePrompt, expectSelectorOpen, openPlatform, openPromptSelector, PLATFORM_FIELD, promptRow, promptSelector, promptsButton } from '../fixtures/platform-pages';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const prompt = createPromptSeed({ id: 'summary', title: 'Summarize', content: 'Summarize this thread.', category: DEFAULT_CATEGORY });
const RESTART_OVER_MS = 3000;

const openClaude = async (storage: ExtensionStorage, open: () => Promise<Page>) => {
  await seedLibrary(storage, { prompts: [prompt], settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup' } });
  const page = await open();
  await expect(promptsButton(page)).toHaveCount(1);
  return { page, field: page.locator(PLATFORM_FIELD.claude) };
};

/** Changes the page's address as the Platform does, and marks the Prompts button: a restart places another one */
const navigate = (page: Page, to: string) => page.evaluate((path) => {
  document.querySelector('.prompt-library-pill')?.setAttribute('data-e2e-before', '');
  history.pushState({}, '', path);
}, `/chat/${to}`);

/** Waits until the content script has started over: one Prompts button, not the one marked by `navigate` */
const expectStartedOver = async (page: Page) => {
  await expect(page.locator('.prompt-library-pill:not([data-e2e-before])')).toHaveCount(1);
  await expect(promptsButton(page)).toHaveCount(1);
};

test.describe('The Prompt selector across an in-page navigation that keeps the composer', () => {
  test('a // typed 0.5 to 2.5 s after it opens the selector, or stays in the field: it is never lost', async ({ context, storage }) => {
    test.setTimeout(120_000);
    const { page, field } = await openClaude(storage, () => openPlatform(context, 'claude'));

    for (const after of [500, 900, 1200, 1500, 1800, 2100, 2500]) {
      await field.click();
      await navigate(page, String(after));
      await page.waitForTimeout(after);
      await page.keyboard.type('//');
      await page.waitForTimeout(RESTART_OVER_MS - after);

      // The // leaves the field before the Library is read and React loaded: a selector not there yet
      // may still open on a busy machine. One a restart took away never comes back
      const opened = await promptSelector(page).waitFor({ state: 'visible', timeout: 10_000 }).then(() => true, () => false);
      if (opened) {
        await page.keyboard.press('Escape');
        await expect(promptSelector(page)).toBeHidden();
      } else {
        expect(await field.textContent(), `a // typed ${String(after)} ms after the navigation opened no selector: it is still in the field`).toContain('//');
      }
      await expectStartedOver(page);
      await field.evaluate((element) => { element.textContent = ''; });
    }
  });

  test('a selector already open stays, inserts its Prompt, and the content script starts over after it', async ({ context, storage }) => {
    const { page, field } = await openClaude(storage, () => openPlatform(context, 'claude'));
    await openPromptSelector(page);

    await navigate(page, 'kept');
    await page.waitForTimeout(RESTART_OVER_MS);
    await expect(promptSelector(page)).toBeVisible();
    await promptRow(page, prompt.id).click();
    await expect(insertionPill(page)).toBeVisible();
    await expect(field).toHaveText('Summarize this thread.');

    await expectStartedOver(page);
    await field.press('Space');
    await page.keyboard.type('//');
    await expectSelectorOpen(page);
  });

  test('the Undo of a Prompt just inserted stays with it', async ({ context, storage }) => {
    const { page, field } = await openClaude(storage, () => openPlatform(context, 'claude'));
    await field.click();
    await page.keyboard.type('My draft ');
    await navigate(page, 'undo');
    await choosePrompt(page, prompt.id);
    await expect(insertionPill(page)).toBeVisible();
    // The confirmation stays while its Undo has the focus
    await tabToUndo(page);

    await page.waitForTimeout(RESTART_OVER_MS);
    await page.keyboard.press('Enter');

    await expect(field).toHaveText('My draft');
    await expectStartedOver(page);
  });
});

test('An in-page navigation that replaces the composer under an open Prompt selector closes it and moves the Prompts button', async ({ context, storage }) => {
  const { page, field } = await openClaude(storage, () => openPlatform(context, 'claude'));
  await openPromptSelector(page);

  await navigate(page, 'replaced');
  await field.evaluate((element) => {
    const composer = element.parentElement;
    const next = composer?.cloneNode(true) as HTMLElement;
    for (const button of next.querySelectorAll('.prompt-library-pill')) { button.remove(); }
    next.setAttribute('data-e2e-next', '');
    composer?.replaceWith(next);
  });

  await expect(promptSelector(page)).toBeHidden();
  await expectStartedOver(page);
  await page.waitForTimeout(RESTART_OVER_MS);
  await expect(page.locator('[data-e2e-next] .prompt-library-pill')).toHaveCount(1);
  await expect(promptsButton(page)).toHaveCount(1);
  await field.click();
  await page.keyboard.type('//');
  await expectSelectorOpen(page);
});
