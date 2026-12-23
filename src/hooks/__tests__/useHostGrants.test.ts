import { act, renderHook, waitFor } from '@testing-library/react';
import type { Mock } from 'vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

const deferred = <T>(): { promise: Promise<T>; resolve: (value: T) => void } => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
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
});
