/**
 * The tests of src/test/__tests__/locks-across-tests*.test.ts, one file per test environment
 * (happy-dom, jsdom, node): a write a test leaves pending under a lock of the stored data holds that
 * lock in that test only. The next test writes under the same lock, and Clear All Data and Reset
 * Data, which take every lock (StorageManager.withEveryLock), run, each in a test of its own, without
 * waiting for it (My-Prompt-Manager-sab3).
 *
 * The tests of each describe run in order: the first leaves the write pending, the next ones meet it.
 */
import { afterAll, describe, expect, it, vi } from 'vitest';

import { withGrantedPermissionsLock } from '../../services/grantedPermissionsLock';
import { changeIconPlacementRepairs, ICON_PLACEMENT_REPAIRS_KEY } from '../../services/iconPlacementRepairs';
import { changeSiteSettings, SITE_SETTINGS_KEY } from '../../services/siteSettings';
import { StorageManager } from '../../services/storage';
import { UsageTracker } from '../../services/UsageTracker';
import { DEFAULT_CATEGORY, USAGE_STORAGE_KEY } from '../../types';
import { WELCOME_KEY, writeWelcomeRecord } from '../../welcome/storage';
import { recordInstall, WHATS_NEW_KEY } from '../../whatsNew/storage';
import { pauseWrite, settledWithin } from '../utils/storageGates';

interface LockedWrite {
  /** The lock, as the describe names it */
  lock: string;
  /** The storage key the write sets */
  key: string;
  /** Runs first in each test, so the test reaches the same StorageManager as the write it meets */
  before?: () => void;
  write: () => Promise<unknown>;
}

const LOCKED_WRITES: LockedWrite[] = [
  // The six locks a module makes once, when it loads
  { lock: 'Welcome', key: WELCOME_KEY, write: () => writeWelcomeRecord({ status: 'done' }) },
  { lock: "What's new", key: WHATS_NEW_KEY, write: () => recordInstall('1.0.0') },
  { lock: 'usage history', key: USAGE_STORAGE_KEY, write: () => UsageTracker.getInstance().record('prompt-1', 'claude', null) },
  { lock: 'Site settings', key: SITE_SETTINGS_KEY, write: () => changeSiteSettings({ type: 'setDebugMode', enabled: true }) },
  {
    lock: 'icon placement repairs',
    key: ICON_PLACEMENT_REPAIRS_KEY,
    write: () =>
      changeIconPlacementRepairs({
        type: 'setOverride',
        hostname: 'claude.ai',
        positioning: { mode: 'custom', selector: '#send', placement: 'before' }
      })
  },
  {
    lock: 'granted permissions',
    key: 'grantedPermissions',
    write: () => withGrantedPermissionsLock(() => chrome.storage.local.set({ grantedPermissions: ['https://chat.example.com/*'] }))
  },
  // The Prompts lock of the test's own StorageManager, which Node 24 and later shared through their
  // own navigator.locks under node, and of the real one a test gets back with vi.restoreAllMocks(),
  // the same instance in every test of the file
  {
    lock: 'Prompts',
    key: 'prompts',
    write: () => StorageManager.getInstance().savePrompt({ title: 'Saved', content: 'Body', category: DEFAULT_CATEGORY })
  },
  {
    lock: 'Prompts, of the real StorageManager',
    key: 'prompts',
    before: () => {
      vi.restoreAllMocks();
    },
    write: () => StorageManager.getInstance().savePrompt({ title: 'Saved', content: 'Body', category: DEFAULT_CATEGORY })
  }
];

// One write, one Clear All Data or one Reset Data into the in-memory storage, with no timer to wait for:
// each test that runs one takes milliseconds (a median of 0.6 ms over 20 runs of the three files at a
// load of 27 to 33 on 10 cores), more on a busier machine (My-Prompt-Manager-lgzb). The bound names an
// operation that waits on the lock the test before holds, before the test's own 5 s timeout would
const BOUND_MS = 3000;

export function describeLocksAcrossTests(): void {
  describe.each(LOCKED_WRITES.map((locked) => [locked.lock, locked] as const))('the %s lock from one test to the next', (_lock, { key, before, write }) => {
    // The write the first test leaves pending, and what lets it through once the describe is done
    let pending: Promise<unknown> | undefined;
    let release = (): void => undefined;

    afterAll(async () => {
      release();
      await pending;
    });

    it('lets a test leave a write pending, the lock held', async () => {
      before?.();
      const gate = pauseWrite(key);
      release = gate.resume;

      pending = write();
      await gate.reached;
    });

    it('writes in the next test without waiting for the write the test before left pending', async () => {
      before?.();

      await settledWithin(BOUND_MS, write());

      expect((await chrome.storage.local.get(key))[key]).toBeDefined();
    });

    it('clears all data in the next test without waiting for it', async () => {
      before?.();

      await expect(settledWithin(BOUND_MS, StorageManager.getInstance().clearAllData())).resolves.toBeUndefined();
    });

    it('resets data in the next test without waiting for it', async () => {
      before?.();

      await expect(settledWithin(BOUND_MS, StorageManager.getInstance().resetData())).resolves.toBeUndefined();
    });
  });
}
