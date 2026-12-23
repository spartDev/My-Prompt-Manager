import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  forgetPermissionRequests,
  permissionRequestUnderWay,
  runPermissionRequest,
  usePermissionRequestUnderWay
} from '../usePermissionRequest';

/** Work the test ends when it chooses, as Chrome's prompt waits for the person */
const heldWork = () => {
  let grant: () => void = () => undefined;
  let fail: (error: Error) => void = () => undefined;
  const ended = new Promise<void>((resolve, reject) => {
    grant = resolve;
    fail = reject;
  });
  return { work: () => ended, grant, fail };
};

// My-Prompt-Manager-nzbl; the tests asked for by its review (My-Prompt-Manager-fou2)
describe('usePermissionRequest: one request for a site\'s permission at a time', () => {
  it('work that rejects ends its request, and the controls that waited for it are told', async () => {
    const { result } = renderHook(() => usePermissionRequestUnderWay());
    const { work, fail } = heldWork();
    let request: Promise<void> = Promise.resolve();
    act(() => { request = runPermissionRequest(work); });
    expect(result.current).toBe(true);

    await act(async () => {
      fail(new Error('Chrome closed the prompt'));
      await expect(request).rejects.toThrow('Chrome closed the prompt');
    });

    expect(permissionRequestUnderWay()).toBe(false);
    expect(result.current).toBe(false);
  });

  it('two requests stay under way until both have ended', async () => {
    const { result } = renderHook(() => usePermissionRequestUnderWay());
    const [first, second] = [heldWork(), heldWork()];
    let requests: Promise<void>[] = [];
    act(() => { requests = [runPermissionRequest(first.work), runPermissionRequest(second.work)]; });

    await act(async () => {
      first.grant();
      await requests[0];
    });
    expect(permissionRequestUnderWay()).toBe(true);
    expect(result.current).toBe(true);

    await act(async () => {
      second.grant();
      await requests[1];
    });
    expect(permissionRequestUnderWay()).toBe(false);
    expect(result.current).toBe(false);
  });

  it('forgetPermissionRequests: none is under way any more, and the controls that waited are told', () => {
    const { result } = renderHook(() => usePermissionRequestUnderWay());
    act(() => { void runPermissionRequest(heldWork().work); });
    expect(result.current).toBe(true);

    act(() => { forgetPermissionRequests(); });

    expect(permissionRequestUnderWay()).toBe(false);
    expect(result.current).toBe(false);
  });
});
