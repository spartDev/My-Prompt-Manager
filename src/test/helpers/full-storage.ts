import { vi } from 'vitest';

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
