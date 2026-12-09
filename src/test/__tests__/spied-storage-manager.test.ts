/**
 * The StorageManager that src/test/setup.ts spies on is a new instance in each test
 * (My-Prompt-Manager-vm73): the test after one that leaves a write of the Prompts pending gets an
 * instance other than that test's, and saves without waiting for that write. The save alone would
 * pass with one instance for every test of the file: its AsyncMutex takes the Prompts' lock in the
 * navigator.locks setup.ts gives each test (My-Prompt-Manager-sab3), so the write left pending holds
 * that lock in its own test either way. So the second test compares the instances
 * (My-Prompt-Manager-lgzb); locks-across-tests.cases.ts covers the other locks of the stored data.
 *
 * A test that calls vi.restoreAllMocks() puts the real getInstance() back, setup.ts's spies
 * among the spies it restores; the next test gets the spies and its own instances again
 * (My-Prompt-Manager-km3w).
 *
 * The tests of each describe run in order: one leaves a state the next one meets.
 */

import { afterAll, describe, expect, it, vi } from 'vitest';

import { PromptManager } from '../../services/promptManager';
import { StorageManager } from '../../services/storage';
import { DEFAULT_CATEGORY, type Prompt } from '../../types';
import { getMockPromptManager, getMockStorageManager } from '../mocks';
import { pauseWrite, settledWithin } from '../utils/storageGates';

describe('StorageManager.getInstance() from one test to the next', () => {
  // The StorageManager the first test gets, the write it leaves pending, and what lets that write
  // through once the file is done
  let storageManagerOfTheTestBefore: StorageManager | undefined;
  let pending: Promise<Prompt> | undefined;
  let release = (): void => undefined;

  afterAll(async () => {
    release();
    await pending;
  });

  it('lets a test leave a write of the Prompts pending, the Prompts\' lock held', async () => {
    storageManagerOfTheTestBefore = StorageManager.getInstance();
    const gate = pauseWrite('prompts');
    release = gate.resume;

    pending = storageManagerOfTheTestBefore.savePrompt({ title: 'Left pending', content: 'Body', category: DEFAULT_CATEGORY });
    await gate.reached;
  });

  // One save into the in-memory storage, with no timer to wait for: the test takes milliseconds (a
  // median of 1.7 ms over 20 runs at a load of 27 to 33 on 10 cores), more on a busier machine. The
  // bound names a save that waits on the lock the test before holds, before the test's own 5 s timeout
  // would
  it('gives the next test a StorageManager of its own, which writes the Prompts without waiting for the write the test before left pending', async () => {
    const storageManager = StorageManager.getInstance();

    expect(storageManager, 'StorageManager.getInstance() returns the instance the test before got')
      .not.toBe(storageManagerOfTheTestBefore);

    const saved = await settledWithin(
      3000,
      storageManager.savePrompt({ title: 'Saved', content: 'Body', category: DEFAULT_CATEGORY })
    );

    expect((await chrome.storage.local.get('prompts')).prompts).toEqual([saved]);
  });
});

describe('StorageManager.getInstance() in the test after one that calls vi.restoreAllMocks()', () => {
  it('lets a test restore every spy, the getInstance() spies of setup.ts among them', () => {
    vi.restoreAllMocks();

    expect(vi.isMockFunction(StorageManager.getInstance)).toBe(false);
    expect(vi.isMockFunction(PromptManager.getInstance)).toBe(false);
  });

  it('returns the spied StorageManager and PromptManager of this test again', () => {
    const storageManager = StorageManager.getInstance();
    const promptManager = PromptManager.getInstance();

    expect(vi.isMockFunction(StorageManager.getInstance)).toBe(true);
    expect(storageManager).toBe(getMockStorageManager());
    expect(vi.isMockFunction(storageManager.savePrompt)).toBe(true);
    expect(vi.isMockFunction(PromptManager.getInstance)).toBe(true);
    expect(promptManager).toBe(getMockPromptManager());
    expect(vi.isMockFunction(promptManager.createPrompt)).toBe(true);
  });
});
