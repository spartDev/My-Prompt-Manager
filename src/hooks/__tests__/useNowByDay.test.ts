import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useNowByDay } from '../useNowByDay';

const at = (time: string): number => Date.parse(time);

describe('useNowByDay (My-Prompt-Manager-tysr)', () => {
  const systemTimeZone = process.env.TZ;

  beforeEach(() => {
    process.env.TZ = 'Europe/Paris';
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    if (systemTimeZone === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = systemTimeZone;
    }
  });

  /** The hook mounted at `time`, counting its renders */
  const mountAt = (time: string) => {
    vi.setSystemTime(at(time));
    let renders = 0;
    const { result, unmount } = renderHook(() => {
      renders++;
      return useNowByDay();
    });
    return { result, unmount, renders: () => renders };
  };

  /** The page hidden or shown again: the document says so with the same event */
  const visibilityChanges = () => {
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  };

  it('keeps the time it read, with no render, until midnight', () => {
    const { result, renders } = mountAt('2026-12-23T00:00:10+01:00');

    // 23:59:10, a look every minute and one as the page shows again
    act(() => { vi.advanceTimersByTime((24 * 60 - 1) * 60_000); });
    visibilityChanges();

    expect(result.current).toBe(at('2026-12-23T00:00:10+01:00'));
    expect(renders()).toBe(1);
  });

  it('reads the time again within a minute of each midnight', () => {
    const { result, renders } = mountAt('2026-12-23T23:59:10+01:00');

    act(() => { vi.advanceTimersByTime(60_000); });
    expect(result.current).toBe(at('2026-12-24T00:00:10+01:00'));

    act(() => { vi.advanceTimersByTime(24 * 60 * 60_000); });
    expect(result.current).toBe(at('2026-12-25T00:00:10+01:00'));
    expect(renders()).toBe(3);
  });

  it('reads it as the page shows again, when the computer slept through midnight and its timers with it', () => {
    const { result } = mountAt('2026-12-23T22:00:00+01:00');

    vi.setSystemTime(at('2026-12-24T08:30:00+01:00'));
    expect(result.current).toBe(at('2026-12-23T22:00:00+01:00'));
    visibilityChanges();

    expect(result.current).toBe(at('2026-12-24T08:30:00+01:00'));
  });

  it('reads it once the time zone has changed, on the same date too', () => {
    const { result } = mountAt('2026-12-23T12:00:00+01:00');

    process.env.TZ = 'Europe/London';
    act(() => { vi.advanceTimersByTime(60_000); });

    expect(result.current).toBe(at('2026-12-23T12:01:00+01:00'));
  });

  it('keeps it across the change of summer time, whose day is 25 hours long', () => {
    const { result } = mountAt('2026-10-25T00:30:00+02:00');

    act(() => { vi.advanceTimersByTime(24 * 60 * 60_000); });
    expect(result.current).toBe(at('2026-10-25T00:30:00+02:00'));

    act(() => { vi.advanceTimersByTime(30 * 60_000); });
    expect(result.current).toBe(at('2026-10-26T00:00:00+01:00'));
  });

  it('looks no more once unmounted', () => {
    const removeEventListener = vi.spyOn(document, 'removeEventListener');
    const { unmount } = mountAt('2026-12-23T12:00:00+01:00');
    expect(vi.getTimerCount()).toBe(1);

    unmount();

    expect(vi.getTimerCount()).toBe(0);
    expect(removeEventListener).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
    removeEventListener.mockRestore();
  });
});
