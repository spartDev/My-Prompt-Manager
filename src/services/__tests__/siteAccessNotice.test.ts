import { beforeEach, describe, expect, it, vi } from 'vitest';

import { noteActionClick, onSiteAccessNotice, takeSiteAccessNotice } from '../siteAccessNotice';

type ChangeListener = (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void;

const THIS_WINDOW = 7;
const OTHER_WINDOW = 8;

describe('siteAccessNotice: a click Chrome refused, said by the side panel of its window', () => {
  beforeEach(() => {
    Object.assign(chrome.windows, { getCurrent: vi.fn().mockResolvedValue({ id: THIS_WINDOW }) });
  });

  it('is taken once', async () => {
    await noteActionClick(THIS_WINDOW, true);

    expect(await takeSiteAccessNotice()).toBe(true);
    expect(await takeSiteAccessNotice()).toBe(false);
    expect(await chrome.storage.session.get(null)).toEqual({});
  });

  it('is taken back by the next click of the window, when that one is not refused', async () => {
    await noteActionClick(THIS_WINDOW, true);
    await noteActionClick(THIS_WINDOW, false);

    expect(await takeSiteAccessNotice()).toBe(false);
  });

  it('waits for the side panel of its own window', async () => {
    await noteActionClick(OTHER_WINDOW, true);
    expect(await takeSiteAccessNotice()).toBe(false);

    vi.mocked(chrome.windows.getCurrent).mockResolvedValue({ id: OTHER_WINDOW } as never);
    expect(await takeSiteAccessNotice()).toBe(true);
  });

  it('keeps no address of the page', async () => {
    await noteActionClick(THIS_WINDOW, true);

    expect(Object.values(await chrome.storage.session.get(null))).toEqual([true]);
  });

  it('calls back when a click is refused, not when it is taken, nor for another key or area; and no more once stopped', () => {
    const listeners: ChangeListener[] = [];
    vi.mocked(chrome.storage.onChanged.addListener).mockImplementation((listener) => { listeners.push(listener as ChangeListener); });
    const listener = vi.fn();
    const stop = onSiteAccessNotice(listener);
    const [handler] = listeners;

    handler({ 'siteAccessRefused:7': { newValue: true } }, 'session');
    expect(listener).toHaveBeenCalledTimes(1);

    handler({ 'siteAccessRefused:7': { oldValue: true } }, 'session');
    handler({ 'pendingLibraryReview:7': { newValue: { kind: 'neverUsed' } } }, 'session');
    handler({ 'siteAccessRefused:7': { newValue: true } }, 'local');
    expect(listener).toHaveBeenCalledTimes(1);

    stop();
    expect(chrome.storage.onChanged.removeListener).toHaveBeenCalledWith(handler);
  });
});
