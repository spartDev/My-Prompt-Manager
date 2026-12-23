import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RETRY_FAILURE_HOLD_MS } from '../../constants/ui';
import { type BusyResult, useBusyButton, useBusyButtons } from '../useBusyButton';

/** Work the test ends when it chooses: `end` resolves it with its result */
const heldWork = () => {
  let end: (result: BusyResult) => void = () => undefined;
  const work = vi.fn(() => new Promise<BusyResult>((resolve) => { end = resolve; }));
  return { work, end: (result: BusyResult) => { end(result); } };
};

// The Loading State of docs/DESIGN_GUIDELINES.md, for a button that keeps the keyboard while it is
// busy (My-Prompt-Manager-tg6l): busy at the press, a press meanwhile doing nothing, a success ending
// it at once and a failure no sooner than RETRY_FAILURE_HOLD_MS after the press
describe('useBusyButton', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('is busy from the press until work that succeeds ends, and no longer: a success is not held', async () => {
    const { result } = renderHook(() => useBusyButton());
    const { work, end } = heldWork();

    expect(result.current.busy).toBe(false);
    act(() => { void result.current.run(work); });
    expect(result.current.busy).toBe(true);

    await act(async () => { end(undefined); await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.busy).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does nothing for a press while it is busy', async () => {
    const { result } = renderHook(() => useBusyButton());
    const first = heldWork();
    const second = vi.fn(() => Promise.resolve<BusyResult>(undefined));

    // Twice: in the same task as the press, before the busy state is committed, and once it is shown
    act(() => {
      void result.current.run(first.work);
      void result.current.run(second);
    });
    act(() => { void result.current.run(second); });

    expect(second).not.toHaveBeenCalled();
    await act(async () => { first.end(undefined); await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.busy).toBe(false);
  });

  it(`holds a failure that comes at once until ${String(RETRY_FAILURE_HOLD_MS)} ms after the press, then shows it in the same commit as the idle button`, async () => {
    const { result } = renderHook(() => useBusyButton());
    const busyWhenShown: boolean[] = [];
    const showFailure = vi.fn(() => { busyWhenShown.push(result.current.busy); });

    act(() => { void result.current.run(() => Promise.resolve<BusyResult>(showFailure)); });
    await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS - 1); });
    expect(result.current.busy).toBe(true);
    expect(showFailure).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(showFailure).toHaveBeenCalledTimes(1);
    // Called before the busy state ends, which then commits with what it showed
    expect(busyWhenShown).toEqual([true]);
    expect(result.current.busy).toBe(false);
  });

  it('shows a failure that comes after the hold as soon as it comes', async () => {
    const { result } = renderHook(() => useBusyButton());
    const { work, end } = heldWork();
    const showFailure = vi.fn();

    act(() => { void result.current.run(work); });
    await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS + 200); });
    expect(result.current.busy).toBe(true);

    await act(async () => { end(showFailure); await vi.advanceTimersByTimeAsync(0); });
    expect(showFailure).toHaveBeenCalledTimes(1);
    expect(result.current.busy).toBe(false);
  });

  it('can be pressed again once a held failure has shown', async () => {
    const { result } = renderHook(() => useBusyButton());
    const again = vi.fn(() => Promise.resolve<BusyResult>(undefined));

    act(() => { void result.current.run(() => Promise.resolve<BusyResult>(() => undefined)); });
    await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS); });
    act(() => { void result.current.run(again); });

    expect(again).toHaveBeenCalledTimes(1);
  });

  it('unmounted during the hold, shows the failure at once and leaves no timer behind', async () => {
    const { result, unmount } = renderHook(() => useBusyButton());
    const showFailure = vi.fn();

    act(() => { void result.current.run(() => Promise.resolve<BusyResult>(showFailure)); });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(showFailure).not.toHaveBeenCalled();

    unmount();
    await act(async () => { await Promise.resolve(); });

    expect(showFailure).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

// Several controls, each busy for its own work: Settings' switches of AI sites, by hostname
// (My-Prompt-Manager-6bvn). A control waits for its own work alone; the others stay free
describe('useBusyButtons', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('makes busy only the control pressed, until its work that succeeds ends, and no longer', async () => {
    const { result } = renderHook(() => useBusyButtons());
    const { work, end } = heldWork();

    expect(result.current.busy.size).toBe(0);
    act(() => { void result.current.run('claude.ai', work); });
    expect([...result.current.busy]).toEqual(['claude.ai']);

    await act(async () => { end(undefined); await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.busy.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does nothing for a press of a control while it is busy, and runs another control meanwhile', async () => {
    const { result } = renderHook(() => useBusyButtons());
    const first = heldWork();
    const again = vi.fn(() => Promise.resolve<BusyResult>(undefined));
    const other = heldWork();

    // Twice: in the same task as the press, before the busy state is committed, and once it is shown
    act(() => {
      void result.current.run('claude.ai', first.work);
      void result.current.run('claude.ai', again);
    });
    act(() => { void result.current.run('claude.ai', again); });
    act(() => { void result.current.run('chatgpt.com', other.work); });

    expect(again).not.toHaveBeenCalled();
    expect(other.work).toHaveBeenCalledTimes(1);
    expect([...result.current.busy].sort()).toEqual(['chatgpt.com', 'claude.ai']);

    await act(async () => { first.end(undefined); await vi.advanceTimersByTimeAsync(0); });
    expect([...result.current.busy]).toEqual(['chatgpt.com']);
    await act(async () => { other.end(undefined); await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.busy.size).toBe(0);
  });

  it(`holds a failure until ${String(RETRY_FAILURE_HOLD_MS)} ms after its own press, then shows it in the same commit as its idle control, the others unheld`, async () => {
    const { result } = renderHook(() => useBusyButtons());
    const busyWhenShown: string[][] = [];
    const showFailure = vi.fn(() => { busyWhenShown.push([...result.current.busy]); });
    const other = heldWork();

    act(() => { void result.current.run('claude.ai', () => Promise.resolve<BusyResult>(showFailure)); });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    act(() => { void result.current.run('chatgpt.com', other.work); });
    await act(async () => { other.end(undefined); await vi.advanceTimersByTimeAsync(0); });
    expect([...result.current.busy]).toEqual(['claude.ai']);

    await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS - 101); });
    expect(showFailure).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(showFailure).toHaveBeenCalledTimes(1);
    expect(busyWhenShown).toEqual([['claude.ai']]);
    expect(result.current.busy.size).toBe(0);
  });

  it('unmounted during holds, shows each failure at once and leaves no timer behind', async () => {
    const { result, unmount } = renderHook(() => useBusyButtons());
    const failures = [vi.fn(), vi.fn()];

    act(() => {
      void result.current.run('claude.ai', () => Promise.resolve<BusyResult>(failures[0]));
      void result.current.run('chatgpt.com', () => Promise.resolve<BusyResult>(failures[1]));
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });

    unmount();
    await act(async () => { await Promise.resolve(); });

    for (const showFailure of failures) {
      expect(showFailure).toHaveBeenCalledTimes(1);
    }
    expect(vi.getTimerCount()).toBe(0);
  });
});
