import { vi } from 'vitest';

import { storedSize } from '../../utils/storageQuota';

/**
 * Storage full, as Chrome is at QUOTA_BYTES: each `chrome.storage.local.set` that makes the value stored under
 * `key` longer is refused, as Chrome refuses it, and one that does not is taken, so a deletion still frees
 * room. Over the test storage of `src/test/setup.ts`, which resets the fake before each test. Returns what
 * gives the room back. (Review round 1 of My-Prompt-Manager-3dh7: a read that repairs what it reads must not
 * fail when its write is refused.)
 */
export const refuseGrowthOf = (key: string): (() => void) => {
  const set = vi.mocked(chrome.storage.local.set);
  const write = set.getMockImplementation() as unknown as (items: Record<string, unknown>) => Promise<void>;
  set.mockImplementation((async (items: Record<string, unknown>) => {
    if (key in items) {
      const before = JSON.stringify((await chrome.storage.local.get(key))[key] ?? null).length;
      if (JSON.stringify(items[key]).length > before) {
        throw new Error('QUOTA_BYTES quota exceeded');
      }
    }
    await write(items);
  }) as never);
  return () => {
    set.mockImplementation(write as never);
  };
};

/** The bytes the whole test storage takes, counted as Chrome counts them to QUOTA_BYTES: each key's name and the value stored under it (storedSize) */
export const storeBytes = async (): Promise<number> =>
  Object.entries(await chrome.storage.local.get(null)).reduce((bytes, [key, value]) => bytes + key.length + storedSize(value), 0);

/**
 * Storage nearly full, as Chrome is close to QUOTA_BYTES, the whole store counted (storeBytes): it holds at most
 * `room` bytes more than it holds now. A `chrome.storage.local.set` that would take it past that is refused, as
 * Chrome refuses it, and any other is taken, so a write that frees room, a deletion, leaves that room to the
 * writes after it, where refuseGrowthOf refuses every write that makes one key longer
 * (My-Prompt-Manager-ejjq). Over the test storage of `src/test/setup.ts`. Resolves to what gives the room back.
 */
export const leaveRoom = async (room: number): Promise<() => void> => {
  const set = vi.mocked(chrome.storage.local.set);
  const write = set.getMockImplementation() as unknown as (items: Record<string, unknown>) => Promise<void>;
  const quota = (await storeBytes()) + room;
  set.mockImplementation((async (items: Record<string, unknown>) => {
    const after = { ...(await chrome.storage.local.get(null)), ...items };
    const bytes = Object.entries(after).reduce((sum, [key, value]) => sum + key.length + storedSize(value), 0);
    if (bytes > quota) {
      throw new Error('Resource::kQuotaBytes quota exceeded');
    }
    await write(items);
  }) as never);
  return () => {
    set.mockImplementation(write as never);
  };
};
