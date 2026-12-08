/**
 * The StorageManager that src/test/setup.ts spies on is a new instance in each test, its locks
 * included: a write a test leaves pending holds its key's lock in that test only, never in the
 * tests after it (My-Prompt-Manager-vm73). happy-dom has no navigator.locks, so those locks are
 * the in-memory queue of the instance's AsyncMutex.
 *
 * The tests of this file run in order: the second writes the key the first leaves locked.
 */

import { afterAll, describe, expect, it, vi } from 'vitest';

import { StorageManager } from '../../services/storage';
import { DEFAULT_CATEGORY, type Prompt } from '../../types';
import { settledWithin } from '../utils/storageGates';

type Write = (items: Record<string, unknown>) => Promise<void>;

describe('StorageManager.getInstance() from one test to the next', () => {
  // The write the first test leaves pending, and what lets it through once the file is done
  let pending: Promise<Prompt> | undefined;
  let release = (): void => undefined;

  afterAll(async () => {
    release();
    await pending;
  });

  it('lets a test leave a write of the Prompts pending, the Prompts\' lock held', async () => {
    const write = vi.mocked(chrome.storage.local.set).getMockImplementation() as unknown as Write;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let held!: () => void;
    const reached = new Promise<void>((resolve) => { held = resolve; });
    vi.mocked(chrome.storage.local.set).mockImplementation(async (items: Record<string, unknown>) => {
      if ('prompts' in items) {
        held();
        await gate;
      }
      return write(items);
    });

    pending = StorageManager.getInstance().savePrompt({ title: 'Left pending', content: 'Body', category: DEFAULT_CATEGORY });
    await reached;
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
