/**
 * E2E: Chrome's own refusal of a write past its quota reaches the user as a full storage
 * (My-Prompt-Manager-khzm)
 *
 * StorageManager refuses a write that would take Chrome storage past 98% itself (checkQuotaBeforeWrite),
 * but seven writes go through unchecked (docs/SERVICES_AND_HOOKS.md, "StorageManager: quota"), and another
 * context can fill the store between a check and its write: those meet Chrome's own refusal. The first
 * test records Chrome's message from an extension page, and the extension must read it as a quota
 * refusal (isQuotaRefusal of src/utils/storageQuota.ts), so a Chrome that changes it fails here. The
 * second holds a save's write after its quota check, fills the store from the service worker meanwhile,
 * then lets the write go: Chrome refuses it, and the storage warning opens, in light
 * (test-results/chrome-quota-refusal/).
 */

import type { Page } from '@playwright/test';

import { isQuotaRefusal } from '../../../src/utils/storageQuota';
import { expect, test } from '../fixtures/extension';
import { seedLibrary } from '../utils/storage';
import { backgroundWorker } from '../utils/storageFiller';
import { ONE_THEME } from '../utils/themes';

const SCREENSHOT_DIR = 'test-results/chrome-quota-refusal';

/** The message of the storage warning for a write Chrome refused past its quota */
const FULL_STORAGE = 'Storage quota exceeded. Please delete some prompts to free up space.';

type HeldWrite = { armed: boolean; held: boolean; release?: () => void };
type HoldingWindow = Window & { __heldWrite?: HeldWrite };

/** In the popup, from its first script: once armed, the next write of the Prompts waits until the test lets it go */
const holdTheNextPromptsWrite = (): void => {
  const state: HeldWrite = { armed: false, held: false };
  (window as HoldingWindow).__heldWrite = state;
  const local = chrome.storage.local;
  const set = local.set.bind(local) as (items: Record<string, unknown>) => Promise<void>;
  (local as unknown as { set: (items: Record<string, unknown>) => Promise<void> }).set = (items) => {
    if (!state.armed || state.held || !Object.keys(items).includes('prompts')) {
      return set(items);
    }
    state.held = true;
    return new Promise((resolve, reject) => {
      state.release = () => { set(items).then(resolve, reject); };
    });
  };
};

const armTheHold = (page: Page): Promise<void> =>
  page.evaluate(() => { const state = (window as HoldingWindow).__heldWrite; if (state) { state.armed = true; } });

const writeHeld = (page: Page): Promise<boolean> =>
  page.evaluate(() => (window as HoldingWindow).__heldWrite?.held === true);

const releaseTheHeldWrite = (page: Page): Promise<void> =>
  page.evaluate(() => { (window as HoldingWindow).__heldWrite?.release?.(); });

const chromeBytesInUse = (page: Page) => page.evaluate(() => chrome.storage.local.getBytesInUse(null));

/** Once the writes that follow a load have landed: Chrome storage has stopped changing */
const storageSettled = async (page: Page): Promise<void> => {
  let previous = -1;
  await expect.poll(async () => {
    const now = await chromeBytesInUse(page);
    const settled = now === previous;
    previous = now;
    return settled;
  }, { intervals: [500] }).toBe(true);
};

test.describe("Chrome's own refusal of a write past its quota", () => {
  test('Chrome rejects a write past QUOTA_BYTES, from an extension page, with its quota message', async ({ page, storage, extensionId }) => {
    await storage.reset();
    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
    await storageSettled(page);

    const recorded = await page.evaluate(async () => {
      const local = chrome.storage.local;
      const quota = local.QUOTA_BYTES;
      const key = 'e2eFiller';
      // Full to 10 bytes of the quota: the key and the quotes of its JSON count too
      await local.set({ [key]: 'x'.repeat(quota - (await local.getBytesInUse(null)) - key.length - 2 - 10) });
      const free = quota - (await local.getBytesInUse(null));
      const viaPromise = await local.set({ over: 'x'.repeat(100) }).then(
        () => null,
        (error: unknown) => (error instanceof Error ? error.message : String(error))
      );
      const viaCallback = await new Promise<string | null>((resolve) => {
        local.set({ over: 'x'.repeat(100) }, () => { resolve(chrome.runtime.lastError?.message ?? null); });
      });
      await local.remove(key);
      return { quota, free, viaPromise, viaCallback };
    });
    const version = page.context().browser()?.version() ?? 'unknown';
    console.log(`Chrome ${version} refuses a write past QUOTA_BYTES with: ${JSON.stringify(recorded.viaPromise)}`);

    expect(recorded.quota).toBe(10_485_760);
    expect(recorded.free).toBe(10);
    expect(recorded.viaPromise).not.toBeNull();
    expect(recorded.viaCallback).toBe(recorded.viaPromise);
    expect(isQuotaRefusal(new Error(recorded.viaPromise ?? ''))).toBe(true);
  });

  for (const theme of ONE_THEME) {
    test(`a save whose write Chrome refuses, the store filled after its quota check, opens the storage warning (${theme})`, async ({ page, context, storage, extensionId, extensionErrors }) => {
      // The editor logs the refusal of its save twice, as the save's and as its form's
      extensionErrors.allow('Failed to save prompt', 'Chrome refuses the write of the Prompts, the store filled to the byte before it lands');
      extensionErrors.allow('Failed to submit prompt form', 'the same refusal, as the editor form reports it');
      await seedLibrary(storage, { settings: { theme } });
      await page.addInitScript(holdTheNextPromptsWrite);
      await page.setViewportSize({ width: 400, height: 600 });
      await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
      await expect(page.getByTestId('library-empty')).toBeVisible();
      await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
      await storageSettled(page);

      await page.getByTestId('library-empty').getByRole('button', { name: /write your first prompt/i }).click();
      await page.getByLabel('Title').fill('Meeting notes');
      await page.getByLabel('Content', { exact: true }).fill('Summarize the transcript below in five bullets.');
      await armTheHold(page);
      const save = page.getByRole('button', { name: 'Save', exact: true });
      await save.click();

      // The save has passed its quota check and waits to write: the service worker fills the store to the byte
      await expect.poll(() => writeHeld(page)).toBe(true);
      const free = await (await backgroundWorker(context)).evaluate(async () => {
        const local = chrome.storage.local;
        const key = 'e2eFiller';
        await local.set({ [key]: 'x'.repeat(local.QUOTA_BYTES - (await local.getBytesInUse(null)) - key.length - 2) });
        return local.QUOTA_BYTES - (await local.getBytesInUse(null));
      });
      expect(free).toBe(0);

      await releaseTheHeldWrite(page);

      const warning = page.getByRole('dialog', { name: 'Storage Limit Reached' });
      await expect(warning).toBeVisible();
      await expect(warning.getByText(FULL_STORAGE, { exact: true })).toBeVisible();
      expect(await storage.getPrompts()).toEqual([]);
      await page.screenshot({ path: `${SCREENSHOT_DIR}/storage-warning-${theme}.png` });

      // Closed, the warning gives the keyboard back to Save; the form keeps what was typed and says why
      await page.keyboard.press('Escape');
      await expect(warning).toHaveCount(0);
      await expect(save).toBeFocused();
      await expect(page.getByRole('alert')).toHaveText(FULL_STORAGE);
      await expect(page.getByLabel('Content', { exact: true })).toHaveValue('Summarize the transcript below in five bullets.');
    });
  }
});
