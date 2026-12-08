/**
 * The StorageManager that src/test/setup.ts spies on is a new instance in each test, its locks
 * included: a write a test leaves pending holds its key's lock in that test only, never in the
 * tests after it (My-Prompt-Manager-vm73). Its AsyncMutex takes those locks in the navigator.locks
 * setup.ts gives each test (locks-across-tests.cases.ts covers the other locks of the stored data).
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
  // The write the first test leaves pending, and what lets it through once the file is done
  let pending: Promise<Prompt> | undefined;
  let release = (): void => undefined;

  afterAll(async () => {
    release();
    await pending;
  });

  it('lets a test leave a write of the Prompts pending, the Prompts\' lock held', async () => {
    const gate = pauseWrite('prompts');
    release = gate.resume;

    pending = StorageManager.getInstance().savePrompt({ title: 'Left pending', content: 'Body', category: DEFAULT_CATEGORY });
    await gate.reached;
  });

  // One save into the in-memory storage: 2 ms, run alone at a load of 85 on 10 cores. The bound
  // names a save that waits on the lock the test before holds, before the test's own 5 s timeout would
  it('writes the Prompts in the next test without waiting for the write the test before left pending', async () => {
    const saved = await settledWithin(
      3000,
      StorageManager.getInstance().savePrompt({ title: 'Saved', content: 'Body', category: DEFAULT_CATEGORY })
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
