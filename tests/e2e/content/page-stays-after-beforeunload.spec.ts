/**
 * E2E: a page asked to unload that stays (My-Prompt-Manager-xiz2)
 *
 * Chrome fires `beforeunload` for a link that starts a download, for a link answered with 204 No
 * Content, and before the "Leave site?" the user may refuse: the page stays in all three. The content
 * script used to clean up there, so the Prompts button and `//` were gone until the tab was hidden and
 * shown again. It now cleans up when the page is left (`pagehide`).
 */

import type { BrowserContext, Page } from '@playwright/test';

import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { expectSelectorOpen, openPlatform, PLATFORM_FIELD, promptRow, promptSelector, promptsButton } from '../fixtures/platform-pages';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const prompt = createPromptSeed({ id: 'summary', title: 'Summarize', content: 'Summarize this thread.', category: DEFAULT_CATEGORY });
/** A content script that cleaned up takes its button away at once; one that starts over has placed another by then */
const SETTLED_MS = 1500;

/** The Claude stand-in with a link to `path`, its Prompts button marked and its `beforeunload` events counted */
const openWithLink = async (context: BrowserContext, storage: ExtensionStorage, path: string) => {
  await seedLibrary(storage, { prompts: [prompt], settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup' } });
  const page = await openPlatform(context, 'claude');
  await expect(promptsButton(page)).toHaveCount(1);
  await page.evaluate((href) => {
    const link = document.createElement('a');
    link.href = href;
    link.textContent = 'The link';
    link.style.cssText = 'position: fixed; top: 0; right: 0';
    document.body.append(link);
    document.querySelector('.prompt-library-pill')?.setAttribute('data-e2e-before', '');
    addEventListener('beforeunload', () => { document.documentElement.dataset.asked = 'yes'; });
  }, path);
  return page;
};

const followLink = (page: Page) => page.getByRole('link', { name: 'The link' }).click({ noWaitAfter: true });

/** The page was asked to unload and stayed: its Prompts button is the one it had, and `//` inserts a Prompt */
const expectStillWorking = async (page: Page) => {
  await expect(page.locator('html')).toHaveAttribute('data-asked', 'yes');
  await page.waitForTimeout(SETTLED_MS);
  await expect(page.locator('.prompt-library-pill[data-e2e-before]')).toHaveCount(1);
  await expect(promptsButton(page)).toHaveCount(1);

  const field = page.locator(PLATFORM_FIELD.claude);
  await field.click();
  await page.keyboard.type('//');
  await expectSelectorOpen(page);
  await promptRow(page, prompt.id).click();
  await expect(promptSelector(page)).toBeHidden();
  await expect(field).toHaveText('Summarize this thread.');
};

test.describe('A page asked to unload that stays keeps its Prompts button and //', () => {
  test('a link that starts a download', async ({ context, storage }) => {
    const page = await openWithLink(context, storage, '/files/report.csv');
    await context.route('https://claude.ai/files/report.csv', (route) => route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="report.csv"' },
      body: 'a,b\n1,2\n',
    }));

    const download = page.waitForEvent('download');
    await followLink(page);
    expect((await download).suggestedFilename()).toBe('report.csv');

    await expectStillWorking(page);
  });

  test('a link answered with 204 No Content', async ({ context, storage }) => {
    const page = await openWithLink(context, storage, '/feedback');
    const answered = page.waitForResponse('https://claude.ai/feedback');
    await context.route('https://claude.ai/feedback', (route) => route.fulfill({ status: 204, body: '' }));

    await followLink(page);
    await answered;

    await expectStillWorking(page);
  });

  test('a "Leave site?" the user refuses', async ({ context, storage }) => {
    const page = await openWithLink(context, storage, '/elsewhere');
    await page.evaluate(() => { addEventListener('beforeunload', (event) => { event.preventDefault(); }); });
    const refused = page.waitForEvent('dialog').then(async (dialog) => {
      expect(dialog.type()).toBe('beforeunload');
      await dialog.dismiss();
    });

    await followLink(page);
    await refused;

    await expectStillWorking(page);
  });
});
