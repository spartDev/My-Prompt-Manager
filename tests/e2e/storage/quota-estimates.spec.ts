/**
 * E2E: the quota counts the bytes Chrome counts, to the byte (My-Prompt-Manager-7cnp)
 *
 * StorageManager refuses a write that would take Chrome storage past 98% of QUOTA_BYTES, from what it
 * counts the write adds (docs/SERVICES_AND_HOOKS.md, "StorageManager: quota"). The first test sets values
 * from an extension page and reads Chrome's own count of each, getBytesInUse: storedSize
 * (src/utils/storageQuota.ts), which every count is made of, gives it to the byte, the numbers Chrome
 * writes as doubles included: each number of the table whose forms the unit test of storedSize checks
 * (src/test/helpers/chrome-number-forms.ts, My-Prompt-Manager-4bam). The others make a real write from
 * the popup, the time fixed, three times over the same store: with room to spare, which measures how
 * much Chrome storage grows; with room for just that growth under 98%, where the write goes through; and
 * with a byte less, where it is refused and nothing is written. Counting a byte short, the extension
 * would let the third through; a byte over, it would refuse the second.
 */

import type { Locator, Page } from '@playwright/test';

import { readPrompt } from '../../../src/services/promptAdmission';
import { defaultSiteSettings, SITE_SETTINGS_KEY } from '../../../src/services/siteSettings';
import { CHROME_NUMBER_FORMS } from '../../../src/test/helpers/chrome-number-forms';
import { DEFAULT_SETTINGS, type Settings } from '../../../src/types';
import { QUOTA_THRESHOLDS, storedSize } from '../../../src/utils/storageQuota';
import { WELCOME_KEY } from '../../../src/welcome/storage';
import { type ExtensionStorage, expect, test } from '../fixtures/extension';
import { FILLER_KEY } from '../utils/storageFiller';

/** A time Chrome writes in 18 bytes, as it writes most: 1.797181234567e+12 */
const NOW = 1_797_181_234_567;

const settings: Settings = { ...DEFAULT_SETTINGS, interfaceMode: 'popup' };
const defaultCategory = { id: 'default-category', name: 'Uncategorized' };
const work = { id: 'work', name: 'Work' };

/** A Prompt as a Release before 1.8.0 stored it: no usageCount, no lastUsedAt */
const beforeUsage = (id: string): Record<string, unknown> => ({
  id,
  title: `Stored before 1.8.0 ${id}`,
  content: 'Written before usage was counted',
  category: 'Work',
  createdAt: 1_735_689_600_123,
  updatedAt: 1_735_689_600_123
});

/** A Prompt stored without a Category */
const withoutCategory: Record<string, unknown> = {
  id: 'no-category',
  title: 'Stored without a Category',
  content: 'Read in Uncategorized',
  createdAt: 1_735_689_600_123,
  updatedAt: 1_735_689_600_123,
  usageCount: 0,
  lastUsedAt: 1_735_689_600_123
};

/** A Prompt as this Release stores it */
const current = (id: string): Record<string, unknown> => ({
  id,
  title: `Stored now ${id}`,
  content: 'Written by this Release',
  category: 'Work',
  createdAt: 1_797_000_000_000,
  updatedAt: 1_797_000_000_000,
  usageCount: 2,
  lastUsedAt: 1_797_100_000_000
});

const chromeBytesInUse = (page: Page, keys: string[] | null = null): Promise<number> =>
  page.evaluate((which) => chrome.storage.local.getBytesInUse(which), keys);

/** What the Library takes in Chrome storage: the keys of the Prompts and of the Categories */
const libraryBytes = (page: Page): Promise<number> => chromeBytesInUse(page, ['prompts', 'categories']);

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

/** Fills Chrome storage with a key of the tests' until it holds `target` bytes, to the byte */
const fillTo = (page: Page, target: number): Promise<number> =>
  page.evaluate(async ({ key, bytes }) => {
    const local = chrome.storage.local;
    const used = await local.getBytesInUse(null);
    // The key and the quotes of its JSON count too
    await local.set({ [key]: 'x'.repeat(bytes - used - key.length - 2) });
    return local.getBytesInUse(null);
  }, { key: FILLER_KEY, bytes: target });

/** A write the user makes from the popup, and how to tell it went through or was refused */
interface Write {
  /** The store before it, written raw */
  readonly seed: Record<string, unknown>;
  /** Shows once the popup is ready for the write */
  readonly ready: (page: Page) => Locator;
  readonly make: (page: Page) => Promise<void>;
  readonly done: (page: Page, storage: ExtensionStorage) => Promise<void>;
  readonly refused: (page: Page) => Promise<void>;
}

/** The popup opened on `write.seed`, settled; the store is never touched again but by the write and the filler */
const openOn = async (page: Page, storage: ExtensionStorage, extensionId: string, write: Write): Promise<void> => {
  await page.goto('about:blank');
  await storage.reset();
  await storage.seed(write.seed);
  await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
  await expect(write.ready(page)).toBeVisible();
  await storageSettled(page);
};

/**
 * The three runs of a write: the bytes it adds as Chrome counts them, then the write with room for just
 * those under 98% (through) and with a byte less (refused, the Library as it was)
 */
const atTheThreshold = async (page: Page, storage: ExtensionStorage, extensionId: string, write: Write): Promise<void> => {
  await page.clock.setFixedTime(NOW);

  await openOn(page, storage, extensionId, write);
  const before = await libraryBytes(page);
  await write.make(page);
  await write.done(page, storage);
  const grown = (await libraryBytes(page)) - before;
  expect(grown).toBeGreaterThan(0);

  const quota = await page.evaluate(() => chrome.storage.local.QUOTA_BYTES);
  /** The most Chrome storage may hold without passing the extension's 98% */
  const limit = Math.floor(QUOTA_THRESHOLDS.DANGER * quota);

  await openOn(page, storage, extensionId, write);
  expect(await fillTo(page, limit - grown)).toBe(limit - grown);
  const fits = await libraryBytes(page);
  await write.make(page);
  await write.done(page, storage);
  expect((await libraryBytes(page)) - fits).toBe(grown);

  await openOn(page, storage, extensionId, write);
  expect(await fillTo(page, limit - grown + 1)).toBe(limit - grown + 1);
  const library = await storage.get(['prompts', 'categories']);
  await write.make(page);
  await write.refused(page);
  expect(await storage.get(['prompts', 'categories'])).toEqual(library);

  test.info().annotations.push({ type: 'bytes added', description: `${String(grown)}, through with room for them under 98%, refused with a byte less` });
};

const newPromptButton = (page: Page) => page.getByRole('button', { name: /^(Add new prompt|Write your first prompt)$/ });

/** Saving a new Prompt from the editor */
const savePrompt = (seed: Record<string, unknown>): Write => {
  const stored = Array.isArray(seed.prompts) ? seed.prompts.length : 0;
  return {
    seed,
    ready: newPromptButton,
    make: async (page) => {
      await newPromptButton(page).click();
      await page.getByLabel('Title', { exact: true }).fill('Saved at the threshold');
      await page.getByLabel('Content', { exact: true }).fill('Its bytes are counted as Chrome counts them.');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
    },
    done: async (_page, storage) => {
      await expect.poll(async () => (await storage.getPrompts()).length).toBe(stored + 1);
    },
    refused: async (page) => {
      await expect(page.getByRole('dialog', { name: 'Storage Limit Reached' })).toBeVisible();
    }
  };
};

/**
 * Adding the Packs the Welcome's last step offers. A pending Welcome over a Library with Prompts is
 * marked done and never shows, but in Debug mode, which shows it from its first step at every opening
 * and records nothing of it (CONTEXT.md, Debug mode): `overLibrary` seeds Debug mode and walks to the
 * Packs.
 */
const addPacks = (seed: Record<string, unknown>, { overLibrary }: { overLibrary: boolean }): Write => ({
  seed: overLibrary
    ? { ...seed, [SITE_SETTINGS_KEY]: { ...defaultSiteSettings(), debugMode: true } }
    : { ...seed, [WELCOME_KEY]: { status: 'pending', step: 2 } },
  ready: (page) => page.getByTestId('welcome-primary'),
  make: async (page) => {
    const welcome = page.getByTestId('welcome');
    for (const step of ['0', '1'].filter(() => overLibrary)) {
      await expect(welcome).toHaveAttribute('data-welcome-step', step);
      await page.getByTestId('welcome-primary').click();
    }
    await expect(welcome).toHaveAttribute('data-welcome-step', '2');
    await page.getByTestId('welcome-primary').click();
  },
  done: async (page) => {
    await expect(page.getByTestId('welcome')).toHaveCount(0);
  },
  refused: async (page) => {
    await expect(page.getByRole('alert')).toContainText("Couldn't add the prompts");
  }
});

test.describe('The quota counts what Chrome counts', () => {
  test('storedSize gives Chrome\'s own count of each value the quota measures', async ({ page, extensionId }) => {
    await page.goto(`chrome-extension://${extensionId}/src/popup.html`);
    const values: Array<[string, unknown]> = [
      // Every number whose form the unit test of storedSize checks (My-Prompt-Manager-4bam)
      ...CHROME_NUMBER_FORMS.map(([value, chrome]): [string, unknown] =>
        [`the number ${Object.is(value, -0) ? '-0' : String(value)}, which Chrome writes ${chrome}`, value]),
      ['a Prompt stored before 1.8.0', beforeUsage('old')],
      ['that Prompt as read, with its usage fields', readPrompt(beforeUsage('old'))],
      ['a Prompt stored without a Category', withoutCategory],
      ['that Prompt as read, in Uncategorized', readPrompt(withoutCategory)],
      ['a Prompt as this Release stores it', current('now')],
      ['an empty list', []],
      ['a string', 'abc'],
      ['null', null],
      ['an empty object', {}]
    ];

    const counted = await page.evaluate(async (all) => {
      const local = chrome.storage.local;
      const key = 'e2eProbe';
      const bytes: number[] = [];
      for (const [, value] of all) {
        await local.set({ [key]: value });
        bytes.push(await local.getBytesInUse(key));
      }
      await local.remove(key);
      return { key, bytes, browser: navigator.userAgent };
    }, values);

    console.log(`[quota estimates] measured in ${counted.browser}`);
    values.forEach(([name, value], index) => {
      expect(counted.key.length + storedSize(value), name).toBe(counted.bytes[index]);
    });
  });

  // The save puts back each other Prompt as it is stored, so it adds its own bytes alone (My-Prompt-Manager-omo9)
  test('saving a Prompt next to Prompts stored before 1.8.0 and one without a Category', async ({ page, storage, extensionId, extensionErrors }) => {
    test.setTimeout(120_000);
    // Its third write, a byte short, is refused: the editor logs it twice, as the save's and as its form's
    extensionErrors.allow('Failed to save prompt', 'the test leaves a byte less than the save needs under 98%, so the quota check refuses it');
    extensionErrors.allow('Failed to submit prompt form', 'the same refusal, as the editor form reports it');
    await atTheThreshold(page, storage, extensionId, savePrompt({
      prompts: [beforeUsage('old-1'), beforeUsage('old-2'), withoutCategory, current('now')],
      categories: [defaultCategory, work],
      settings,
      interfaceMode: 'popup'
    }));
  });

  // Item 2: the key and the list's brackets
  test('saving the first Prompt of a store with no prompts key, as after Clear All Data', async ({ page, storage, extensionId, extensionErrors }) => {
    test.setTimeout(120_000);
    // Its third write, a byte short, is refused: the editor logs it twice, as the save's and as its form's
    extensionErrors.allow('Failed to save prompt', 'the test leaves a byte less than the save needs under 98%, so the quota check refuses it');
    extensionErrors.allow('Failed to submit prompt form', 'the same refusal, as the editor form reports it');
    await atTheThreshold(page, storage, extensionId, savePrompt({
      categories: [defaultCategory, work],
      settings,
      interfaceMode: 'popup'
    }));
  });

  // Item 3: each list gains its entries and their commas, no more
  test('adding the Packs at the Welcome\'s end over a Library with Prompts and Categories, in Debug mode', async ({ page, storage, extensionId, extensionErrors }) => {
    test.setTimeout(120_000);
    extensionErrors.allow('Could not add the Packs at the end of the Welcome', 'the test leaves a byte less than the add needs under 98%, so the quota check refuses it');
    await atTheThreshold(page, storage, extensionId, addPacks({
      prompts: [current('now')],
      categories: [defaultCategory, work],
      settings,
      interfaceMode: 'popup'
    }, { overLibrary: true }));
  });

  test('adding the Packs at the Welcome\'s end of a first install', async ({ page, storage, extensionId, extensionErrors }) => {
    test.setTimeout(120_000);
    extensionErrors.allow('Could not add the Packs at the end of the Welcome', 'the test leaves a byte less than the add needs under 98%, so the quota check refuses it');
    await atTheThreshold(page, storage, extensionId, addPacks({ settings, interfaceMode: 'popup' }, { overLibrary: false }));
  });
});
