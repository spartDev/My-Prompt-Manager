/**
 * E2E: a chat left open while the extension is updated or turned off (My-Prompt-Manager-j2vd)
 *
 * Chrome leaves the content script of the version before running in the open tab, without its
 * extension: it hears no change of the Site settings any more. It used to keep its listeners of the
 * focus, of the keys and of the address after the site was turned off, until the tab reloaded, and to
 * place its own Prompts button over that of the next version's script, again and again. It now stands
 * down by itself, and listens to no more than on a site turned off.
 *
 * The update is a real one: the build at a higher version copied over the loaded folder, then the
 * Reload of chrome://extensions (fixtures/extension-update.ts).
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { BrowserContext, Page } from '@playwright/test';

import { DEFAULT_CATEGORY, DEFAULT_SETTINGS } from '../../../src/types';
import { contentScriptWorld, IDLE, type Listener, ON_A_SITE_TURNED_ON } from '../fixtures/content-script-world';
import { createStorageController, expect, launchExtensionContext, test, waitForBackgroundTarget, waitForFirstInstallRecords } from '../fixtures/extension';
import { copyBuildAt, updateExtensionInPlace } from '../fixtures/extension-update';
import { expectSelectorOpen, openPlatform, PLATFORM_FIELD, promptSelector, promptsButton } from '../fixtures/platform-pages';
import { createPromptSeed, seedLibrary } from '../utils/storage';

const prompt = createPromptSeed({ id: 'summary', title: 'Summarize', content: 'Summarize this thread.', category: DEFAULT_CATEGORY });
/** React's listener of the selection changes: it never takes it off once the Prompt selector has rendered */
const REACTS: Listener = 'document selectionchange';

/** The instance of the content script whose Prompts button is in the page, or how many buttons there are when not one */
const buttonOwner = (page: Page) => page.evaluate(() => {
  const buttons = [...document.querySelectorAll('.prompt-library-pill')];
  return buttons.length === 1 ? buttons[0].getAttribute('data-instance-id') : `${String(buttons.length)} buttons`;
});

const typeSlashes = async (page: Page) => {
  await page.locator(PLATFORM_FIELD.claude).click();
  await page.keyboard.type('//');
  await expectSelectorOpen(page);
};

/** A browser on a profile and an extension folder of its own, with Claude open and `//` used there once */
const openBeforeTheUpdate = async () => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'playwright-update-profile-'));
  const extensionPath = await fs.mkdtemp(path.join(os.tmpdir(), 'playwright-update-extension-'));
  copyBuildAt(extensionPath, '2.0.1');
  const context = await launchExtensionContext(profile, extensionPath);
  const dispose = async (): Promise<void> => {
    await context.close();
    await fs.rm(profile, { recursive: true, force: true });
    await fs.rm(extensionPath, { recursive: true, force: true });
  };
  try {
    const background = await waitForBackgroundTarget(context);
    const extensionId = new URL(background.url()).host;
    const storage = createStorageController(background);
    await waitForFirstInstallRecords(storage);
    await seedLibrary(storage, { prompts: [prompt], settings: { ...DEFAULT_SETTINGS, interfaceMode: 'popup' } });

    const page = await openPlatform(context, 'claude');
    await expect(promptsButton(page)).toHaveCount(1);
    const world = await contentScriptWorld(page, extensionId);
    await typeSlashes(page);
    await page.keyboard.press('Escape');
    await expect(promptSelector(page)).toBeHidden();
    expect(await world.listeners()).toEqual(expect.arrayContaining(ON_A_SITE_TURNED_ON));
    return { context, extensionId, extensionPath, page, world, owner: await buttonOwner(page), dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
};

/** Turns the extension off with its switch of chrome://extensions */
const turnOffExtension = async (context: BrowserContext, extensionId: string) => {
  const extensions = await context.newPage();
  await extensions.goto('chrome://extensions');
  await extensions.evaluate((id) => (chrome as unknown as { management: { setEnabled(id: string, on: boolean): Promise<void> } }).management.setEnabled(id, false), extensionId);
  await extensions.close();
};

test.describe('A chat left open while the extension changes under it', () => {
  test('updated: the script of the version before stands down, the next one works alone, and the site turned off leaves none listening', async () => {
    test.slow();
    const { context, extensionId, extensionPath, page, world, owner, dispose } = await openBeforeTheUpdate();
    try {
      const worker = await updateExtensionInPlace(context, extensionId, extensionPath, '2.0.2');

      // The version before listens to no more than on a site turned off
      await expect.poll(world.listeners).toEqual([...IDLE, REACTS].sort());
      // The next one has its Prompts button, and keeps it: nothing takes it away and places another
      await expect.poll(() => buttonOwner(page)).toMatch(/^prompt-lib-/);
      const next = await buttonOwner(page);
      expect(next).not.toBe(owner);
      for (let look = 0; look < 10; look++) {
        await page.waitForTimeout(300);
        expect(await buttonOwner(page)).toBe(next);
      }
      await typeSlashes(page);
      await page.keyboard.press('Escape');
      await expect(promptSelector(page)).toBeHidden();
      await expect(page.locator(PLATFORM_FIELD.claude)).toHaveText('');

      // Claude turned off in Settings: no button, and the version before still listens to nothing more
      await createStorageController(worker).seed({ promptLibrarySettings: { platformChoices: { 'claude.ai': false }, customSites: [], debugMode: false } });
      await expect(promptsButton(page)).toHaveCount(0);
      await page.waitForTimeout(1500);
      await expect(promptsButton(page)).toHaveCount(0);
      expect(await world.listeners()).toEqual([...IDLE, REACTS].sort());
    } finally {
      await dispose();
    }
  });

  test('turned off in chrome://extensions: its Prompts button and its listeners leave the page', async () => {
    test.slow();
    const { context, extensionId, page, world, dispose } = await openBeforeTheUpdate();
    try {
      await turnOffExtension(context, extensionId);

      await expect(promptsButton(page)).toHaveCount(0);
      expect(await world.listeners()).toEqual([...IDLE, REACTS].sort());
      await page.locator(PLATFORM_FIELD.claude).click();
      await page.keyboard.type('// stays');
      await expect(page.locator(PLATFORM_FIELD.claude)).toHaveText('// stays');
    } finally {
      await dispose();
    }
  });
});
