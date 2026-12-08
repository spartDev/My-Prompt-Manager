/**
 * The shared chrome.storage.local fake (src/test/setup.ts) answers both ways Chrome does: a
 * promise when no callback is passed, and the callback, with nothing returned, when one is.
 * The content script reads storage with callbacks, so its tests can use the fake as it is.
 * Like Chrome, it keeps values apart from the code that wrote or read them.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('chrome.storage.local fake', () => {
  beforeEach(async () => {
    await chrome.storage.local.set({ greeting: 'hello', count: 1 });
  });

  it('returns a promise when no callback is passed', async () => {
    expect(await chrome.storage.local.get(['greeting', 'missing'])).toEqual({ greeting: 'hello' });
    await expect(chrome.storage.local.set({ count: 2 })).resolves.toBeUndefined();
    await expect(chrome.storage.local.remove('greeting')).resolves.toBeUndefined();
    expect(await chrome.storage.local.get(null)).toEqual({ count: 2 });
    await expect(chrome.storage.local.clear()).resolves.toBeUndefined();
    expect(await chrome.storage.local.get(null)).toEqual({});
  });

  it('passes what get read to the callback, and returns nothing', async () => {
    const callback = vi.fn();

    expect(chrome.storage.local.get(['greeting', 'missing'], callback)).toBeUndefined();

    await vi.waitFor(() => {
      expect(callback).toHaveBeenCalledWith({ greeting: 'hello' });
    });
  });

  it('reads everything when get is given only a callback', async () => {
    const callback = vi.fn();

    expect(chrome.storage.local.get(callback)).toBeUndefined();

    await vi.waitFor(() => {
      expect(callback).toHaveBeenCalledWith({ greeting: 'hello', count: 1 });
    });
  });

  it.each([
    ['set', (done: () => void) => chrome.storage.local.set({ count: 2 }, done), { greeting: 'hello', count: 2 }],
    ['remove', (done: () => void) => chrome.storage.local.remove('greeting', done), { count: 1 }],
    ['clear', (done: () => void) => chrome.storage.local.clear(done), {}]
  ])('calls back with no arguments once %s is done, and returns nothing', async (_method, write, expected) => {
    // Reads storage at the moment it is called back
    const done = vi.fn(() => chrome.storage.local.get(null));

    expect(write(done)).toBeUndefined();

    await vi.waitFor(() => {
      expect(done).toHaveBeenCalledTimes(1);
    });
    expect(done).toHaveBeenCalledWith();
    await expect(done.mock.results[0]?.value).resolves.toEqual(expected);
  });

  it('keeps a written value apart from its writer, its readers and the change listeners', async () => {
    const written = { names: ['Work'] };
    const changes: chrome.storage.StorageChange[] = [];
    const listener = (change: Record<string, chrome.storage.StorageChange>) => {
      changes.push(change.library);
      (change.library.newValue as typeof written).names.push('changed by a listener');
    };
    chrome.storage.onChanged.addListener(listener);

    await chrome.storage.local.set({ library: written });
    written.names.push('changed by its writer');
    const read = (await chrome.storage.local.get('library')).library as typeof written;
    read.names.push('changed by a reader');
    await chrome.storage.local.set({ library: { names: ['Personal'] } });
    chrome.storage.onChanged.removeListener(listener);

    expect(await chrome.storage.local.get('library')).toEqual({ library: { names: ['Personal'] } });
    expect(changes).toEqual([
      { oldValue: undefined, newValue: { names: ['Work', 'changed by a listener'] } },
      { oldValue: { names: ['Work'] }, newValue: { names: ['Personal', 'changed by a listener'] } }
    ]);
  });

  it('does the changes made together one after another, as Chrome does: each replaces the value of the one before', async () => {
    await chrome.storage.local.set({ count: 1 });
    const changes: chrome.storage.StorageChange[] = [];
    const listener = (change: Record<string, chrome.storage.StorageChange>) => {
      changes.push(change.count);
    };
    chrome.storage.onChanged.addListener(listener);

    await Promise.all([
      chrome.storage.local.set({ count: 2 }),
      chrome.storage.local.set({ count: 3 }),
      chrome.storage.local.remove('count'),
      chrome.storage.local.set({ count: 4 }),
      chrome.storage.local.clear(),
      chrome.storage.local.set({ count: 5 })
    ]);
    chrome.storage.onChanged.removeListener(listener);

    expect(changes).toEqual([
      { oldValue: 1, newValue: 2 },
      { oldValue: 2, newValue: 3 },
      { oldValue: 3, newValue: undefined },
      { oldValue: undefined, newValue: 4 },
      { oldValue: 4, newValue: undefined },
      { oldValue: undefined, newValue: 5 }
    ]);
    expect(await chrome.storage.local.get(null)).toEqual({ count: 5 });
  });

  it('gives each change of the changes made together an old value of its own', async () => {
    await chrome.storage.local.set({ library: { names: ['Work'] } });
    const oldValues: { names: string[] }[] = [];
    const listener = (change: Record<string, chrome.storage.StorageChange>) => {
      const oldValue = change.library.oldValue as { names: string[] } | undefined;
      oldValue?.names.push('changed by a listener');
      if (oldValue) {
        oldValues.push(oldValue);
      }
    };
    chrome.storage.onChanged.addListener(listener);

    await Promise.all([
      chrome.storage.local.set({ library: { names: ['Personal'] } }),
      chrome.storage.local.set({ library: { names: ['Drafts'] } }),
      chrome.storage.local.remove('library'),
      chrome.storage.local.set({ library: { names: ['Archive'] } }),
      chrome.storage.local.clear(),
      chrome.storage.local.set({ library: { names: ['Later'] } })
    ]);
    chrome.storage.onChanged.removeListener(listener);

    // Each old value holds its own name and the one change the listener made to it, never another change's
    expect(oldValues).toHaveLength(4);
    for (const { names } of oldValues) {
      expect(names).toEqual([expect.any(String), 'changed by a listener']);
    }
  });

  it('gives the change listeners the value stored, even when its writer changes it before the write is done', async () => {
    const written = { names: ['Work'] };
    const newValues: unknown[] = [];
    const listener = (change: Record<string, chrome.storage.StorageChange>) => {
      newValues.push(change.library.newValue);
    };
    chrome.storage.onChanged.addListener(listener);

    const writing = chrome.storage.local.set({ library: written });
    written.names.push('changed by its writer');
    await writing;
    chrome.storage.onChanged.removeListener(listener);

    const { library } = await chrome.storage.local.get('library');
    expect(library).toEqual({ names: ['Work'] });
    expect(newValues).toEqual([library]);
  });

  it('copies a value once to write it, once more when a change listener listens, and once to read it', async () => {
    const copies = vi.spyOn(globalThis, 'structuredClone');
    const library = Array.from({ length: 3 }, (_, i) => ({ id: String(i) }));

    await chrome.storage.local.set({ library });
    expect(copies).toHaveBeenCalledTimes(1);
    await chrome.storage.local.get('library');
    expect(copies).toHaveBeenCalledTimes(2);

    const listener = vi.fn();
    chrome.storage.onChanged.addListener(listener);
    await chrome.storage.local.set({ library });
    await chrome.storage.local.remove('library');
    await chrome.storage.local.set({ library });
    await chrome.storage.local.clear();
    chrome.storage.onChanged.removeListener(listener);

    // The values a removal or a clear drops go to the listeners uncopied
    expect(listener).toHaveBeenCalledTimes(4);
    expect(copies).toHaveBeenCalledTimes(6);
    copies.mockRestore();
  });

  it('leaves chrome.runtime.lastError as the test set it', async () => {
    const lastError = { message: 'Storage error' };
    Reflect.set(chrome.runtime, 'lastError', lastError);
    const callback = vi.fn(() => chrome.runtime.lastError);

    chrome.storage.local.get('greeting', callback);

    await vi.waitFor(() => {
      expect(callback).toHaveBeenCalledTimes(1);
    });
    expect(callback.mock.results[0]?.value).toBe(lastError);
    expect(chrome.runtime.lastError).toBe(lastError);
  });
});
