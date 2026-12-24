import { act, renderHook, waitFor } from '@testing-library/react';
import type { Mock } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Logger } from '../../utils';
import { useHostGrants } from '../useHostGrants';

/**
 * Chrome's grants of the hosts to grant, read on mount and on every change Chrome reports. `held`
 * stands for what Chrome holds; a test calls the listener the hook registered, as Chrome does.
 */

const origin = (host: string): string => `https://${host}/*`;
let held: Set<string>;

const contains = (): Mock => chrome.permissions.contains as unknown as Mock;
const onAdded = (): { addListener: Mock; removeListener: Mock } => chrome.permissions.onAdded as never;

const readFromHeld = ({ origins }: { origins: string[] }): Promise<boolean> =>
  Promise.resolve(origins.every((value) => held.has(value)));

const deferred = <T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

describe('useHostGrants', () => {
  beforeEach(() => {
    held = new Set();
    contains().mockImplementation(readFromHeld);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads Chrome on mount: null until then, then each host to grant', async () => {
    held.add(origin('copilot.cloud.microsoft'));
    const { result } = renderHook(() => useHostGrants());

    expect(result.current.grants).toBeNull();
    await waitFor(() => { expect(result.current.grants).toEqual({ 'copilot.com': false, 'copilot.cloud.microsoft': true }); });
    expect(result.current.readFailed).toBe(false);
  });

  it('never shows the read of the mount over a change heard while it ran', async () => {
    const slow = { 'copilot.com': deferred<boolean>(), 'copilot.cloud.microsoft': deferred<boolean>() };
    contains().mockImplementation(({ origins }: { origins: string[] }) => slow[origins[0] === origin('copilot.com') ? 'copilot.com' : 'copilot.cloud.microsoft'].promise);
    const { result } = renderHook(() => useHostGrants());

    // The user grants copilot.com elsewhere while the first read is out: Chrome reports it, read at once
    contains().mockImplementation(readFromHeld);
    held.add(origin('copilot.com'));
    const listener = onAdded().addListener.mock.calls[0][0] as () => void;
    await act(async () => { listener(); await Promise.resolve(); });
    await waitFor(() => { expect(result.current.grants).toEqual({ 'copilot.com': true, 'copilot.cloud.microsoft': false }); });

    // The first read ends now, with what Chrome held before the grant
    await act(async () => {
      slow['copilot.com'].resolve(false);
      slow['copilot.cloud.microsoft'].resolve(false);
      await Promise.resolve();
    });
    expect(result.current.grants).toEqual({ 'copilot.com': true, 'copilot.cloud.microsoft': false });
  });

  it('readAgain resolves with what it read, and shows it', async () => {
    const { result } = renderHook(() => useHostGrants());
    await waitFor(() => { expect(result.current.grants).not.toBeNull(); });

    held.add(origin('copilot.com'));
    let read: unknown;
    await act(async () => { read = await result.current.readAgain(); });

    expect(read).toEqual({ 'copilot.com': true, 'copilot.cloud.microsoft': false });
    expect(result.current.grants).toEqual(read);
  });

  // CodeRabbit 5044541006 on PR #689: a change Chrome reports is read at once, and that read can start before
  // the one that follows a press and fail while it runs. Its failure stood for the newer answer
  it('a read of a change that fails while a newer one runs does not hide what the newer one reads', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => { /* logged */ });
    const { result } = renderHook(() => useHostGrants());
    await waitFor(() => { expect(result.current.grants).not.toBeNull(); });
    const older = deferred<boolean>();
    const newer = deferred<boolean>();

    contains().mockReturnValue(older.promise);
    const listener = onAdded().addListener.mock.calls[0][0] as () => void;
    act(() => { listener(); });
    contains().mockReturnValue(newer.promise);
    let read: Promise<unknown> = Promise.resolve();
    act(() => { read = result.current.readAgain(); });
    await act(async () => { older.reject(new Error('Extension context invalidated')); await Promise.resolve(); });
    await act(async () => { newer.resolve(true); await read; });

    await waitFor(() => { expect(result.current.grants).toEqual({ 'copilot.com': true, 'copilot.cloud.microsoft': true }); });
    expect(result.current.readFailed).toBe(false);
  });

  it('a read of a change that fails while an older one runs does not let the older one show: Chrome is read once more', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => { /* logged */ });
    const { result } = renderHook(() => useHostGrants());
    await waitFor(() => { expect(result.current.grants).not.toBeNull(); });
    const older = deferred<boolean>();
    const newer = deferred<boolean>();

    contains().mockReturnValue(older.promise);
    let read: Promise<unknown> = Promise.resolve();
    act(() => { read = result.current.readAgain(); });
    contains().mockReturnValue(newer.promise);
    const listener = onAdded().addListener.mock.calls[0][0] as () => void;
    act(() => { listener(); });
    held.add(origin('copilot.com'));
    contains().mockImplementation(readFromHeld);
    await act(async () => { newer.reject(new Error('Extension context invalidated')); await Promise.resolve(); });
    await waitFor(() => { expect(result.current.grants).toEqual({ 'copilot.com': true, 'copilot.cloud.microsoft': false }); });
    await act(async () => { older.resolve(false); await read; });

    expect(result.current.grants).toEqual({ 'copilot.com': true, 'copilot.cloud.microsoft': false });
    expect(result.current.readFailed).toBe(false);
  });

  it('a read of a change that fails with no other under way is said, once Chrome read again fails too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => { /* logged */ });
    const { result } = renderHook(() => useHostGrants());
    await waitFor(() => { expect(result.current.grants).not.toBeNull(); });

    contains().mockRejectedValue(new Error('Extension context invalidated'));
    const listener = onAdded().addListener.mock.calls[0][0] as () => void;
    act(() => { listener(); });

    await waitFor(() => { expect(result.current.readFailed).toBe(true); });
  });

  it('says when Chrome cannot be read, and recovers at the next read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => { /* logged */ });
    contains().mockRejectedValue(new Error('Extension context invalidated'));
    const { result } = renderHook(() => useHostGrants());

    await waitFor(() => { expect(result.current.readFailed).toBe(true); });
    expect(result.current.grants).toBeNull();

    contains().mockImplementation(readFromHeld);
    let read: unknown;
    await act(async () => { read = await result.current.readAgain(); });
    expect(read).toEqual({ 'copilot.com': false, 'copilot.cloud.microsoft': false });
    expect(result.current.readFailed).toBe(false);
  });

  // My-Prompt-Manager-tr4z: the row of a Custom site reads its own access, not the hosts to grant
  it.each([
    ['the hosts to grant', undefined, "Couldn't read the grants of the hosts to grant"],
    ['a Custom site', () => Promise.reject(new Error('Extension context invalidated')), "Couldn't read the access to a Custom site"]
  ])('a failed read of %s is logged as such, as it mounts and after a change', async (_what, readGrants, message) => {
    const logged = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
    contains().mockRejectedValue(new Error('Extension context invalidated'));
    const { result } = renderHook(() => useHostGrants(readGrants));
    await waitFor(() => { expect(result.current.readFailed).toBe(true); });
    expect(logged.mock.calls.map(([said]) => said)).toEqual([message]);

    const listener = onAdded().addListener.mock.calls[0][0] as () => void;
    act(() => { listener(); });

    await waitFor(() => { expect(logged).toHaveBeenCalledTimes(3); });
    expect(new Set(logged.mock.calls.map(([said]) => said))).toEqual(new Set([message]));
  });
});
