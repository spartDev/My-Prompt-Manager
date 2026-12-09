/**
 * Gates on the chrome.storage.local fake of src/test/setup.ts, for tests where two contexts of the
 * extension act at once: a read, a write or a removal is held, so another context acts while it waits.
 * Each gate wraps the fake's current implementation and holds only the call it names.
 */
import { vi } from 'vitest';

type Read = (keys: unknown) => Promise<Record<string, unknown>>;
type Write = (items: Record<string, unknown>) => Promise<void>;
type Removal = (keys: string | string[]) => Promise<void>;

/** Holds the next read of `key` once it has read storage, until `resume`; `reached` resolves when it is held. */
export const pauseRead = (key: string): { reached: Promise<void>; resume: () => void } => {
  const read = vi.mocked(chrome.storage.local.get).getMockImplementation() as unknown as Read;
  let resume!: () => void;
  let held!: () => void;
  const gate = new Promise<void>((resolve) => { resume = resolve; });
  const reached = new Promise<void>((resolve) => { held = resolve; });
  let paused = false;
  vi.mocked(chrome.storage.local.get).mockImplementation(async (keys) => {
    const result = await read(keys);
    if (!paused && String(keys) === key) {
      paused = true;
      held();
      await gate;
    }
    return result;
  });
  return { reached, resume };
};

/**
 * Holds the `nth` write that sets `key` (counted from the gate on) before it writes, until `resume`;
 * `reached` resolves when it is held. The writes before and after it go through.
 */
export const pauseWrite = (key: string, nth = 1): { reached: Promise<void>; resume: () => void } => {
  const write = vi.mocked(chrome.storage.local.set).getMockImplementation() as unknown as Write;
  let resume!: () => void;
  let held!: () => void;
  const gate = new Promise<void>((resolve) => { resume = resolve; });
  const reached = new Promise<void>((resolve) => { held = resolve; });
  let writes = 0;
  vi.mocked(chrome.storage.local.set).mockImplementation(async (items: Record<string, unknown>) => {
    if (key in items) {
      writes += 1;
      if (writes === nth) {
        held();
        await gate;
      }
    }
    return write(items);
  });
  return { reached, resume };
};

/**
 * Makes the next removal of keys slow (a clear removes every key but the kept records in one
 * removal); resolves when it starts, so another context can act while it runs.
 */
export const slowClear = (): Promise<void> => {
  const remove = vi.mocked(chrome.storage.local.remove).getMockImplementation() as unknown as Removal;
  return new Promise((started) => {
    vi.mocked(chrome.storage.local.remove).mockImplementationOnce(async (keys) => {
      started();
      await new Promise((resolve) => setTimeout(resolve, 20));
      return remove(keys as string | string[]);
    });
  });
};

/** Lets every queued microtask and timer of the other contexts run */
export const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));

/** Rejects when the operations are still waiting after `ms`: one of them waits for a lock that is never released */
export const settledWithin = async <T,>(ms: number, operations: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stuck = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { reject(new Error(`still waiting after ${String(ms)} ms: a lock is never released`)); }, ms);
  });
  try {
    return await Promise.race([operations, stuck]);
  } finally {
    clearTimeout(timer);
  }
};
