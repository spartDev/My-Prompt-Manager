import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RETRY_FAILURE_HOLD_MS } from '../../constants/ui';
import { withTheWorkAccountHost } from '../../test/helpers/work-account-host';
import { usePickerWindow } from '../usePickerWindow';

const activeTabAt = (url: string) => {
  vi.mocked(chrome.tabs.query).mockResolvedValue([{ id: 1, url, title: 'Copilot' } as chrome.tabs.Tab] as never);
};

describe('usePickerWindow: whether the site of the current tab is integrated', () => {
  beforeEach(() => {
    vi.mocked(chrome.tabs.query).mockReset();
  });

  it.each(['https://m365.cloud.microsoft/chat', 'https://claude.ai/new'])(
    'is integrated at %s, a host of a Platform, whatever rows Settings lists',
    async (url) => {
      activeTabAt(url);

      const { result } = renderHook(() => usePickerWindow({ interfaceMode: 'popup', siteConfigs: {}, customSites: [] }));

      await waitFor(() => {
        expect(result.current.currentTabState.currentTabUrl).toBe(url);
      });
      expect(result.current.currentTabState.isCurrentSiteIntegrated).toBe(true);
    }
  );

  // copilot.cloud.microsoft is no Platform's host in 2.0.0 (ticket My-Prompt-Manager-totf)
  it.each(['https://chat.example.com/', 'https://copilot.cloud.microsoft/chat'])('is not integrated at %s, a site that is no Platform and no Custom site', async (url) => {
    activeTabAt(url);

    const { result } = renderHook(() => usePickerWindow({ interfaceMode: 'popup', siteConfigs: {}, customSites: [] }));

    await waitFor(() => {
      expect(result.current.currentTabState.currentTabUrl).toBe(url);
    });
    expect(result.current.currentTabState.isCurrentSiteIntegrated).toBe(false);
  });

  describe('once ticket My-Prompt-Manager-j74b gives copilot.cloud.microsoft back to M365 Copilot', () => {
    withTheWorkAccountHost();

    it('is integrated at copilot.cloud.microsoft, a host of a Platform without a row of its own in Settings', async () => {
      activeTabAt('https://copilot.cloud.microsoft/chat');

      const { result } = renderHook(() => usePickerWindow({ interfaceMode: 'popup', siteConfigs: {}, customSites: [] }));

      await waitFor(() => {
        expect(result.current.currentTabState.currentTabUrl).toBe('https://copilot.cloud.microsoft/chat');
      });
      expect(result.current.currentTabState.isCurrentSiteIntegrated).toBe(true);
    });
  });
});

// My-Prompt-Manager-hwzy: Pick Element follows the Loading State while the Element picker starts, as
// Add Site does: busy at the press, a press meanwhile doing nothing, a failure held from the press
describe('usePickerWindow: Pick Element while the Element picker starts', () => {
  beforeEach(() => {
    vi.mocked(chrome.tabs.query).mockReset();
    activeTabAt('https://chat.example.com/');
    vi.mocked(chrome.permissions.contains).mockResolvedValue(false as never);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('picks from the press, and a second press while Chrome asks starts nothing: one permission request', async () => {
    let answer: (granted: boolean) => void = () => undefined;
    vi.mocked(chrome.permissions.request).mockImplementation((() => new Promise<boolean>((resolve) => { answer = resolve; })) as never);
    const { result } = renderHook(() => usePickerWindow({ interfaceMode: 'sidepanel', siteConfigs: {}, customSites: [] }));

    let first: Promise<void> = Promise.resolve();
    act(() => { first = result.current.startElementPicker(); });
    expect(result.current.pickerState.pickingElement).toBe(true);
    await waitFor(() => { expect(chrome.permissions.request).toHaveBeenCalledTimes(1); });

    act(() => { void result.current.startElementPicker(); });
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 50); }); });
    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
    expect(result.current.pickerState.pickingElement).toBe(true);

    await act(async () => {
      answer(false);
      await first;
    });
    expect(result.current.pickerState.pickingElement).toBe(false);
    expect(result.current.pickerState.pickerError).toBe('Permission denied. Please grant access to use the element picker on this site.');
  });

  it(`Chrome refuses at once: still picking, nothing said, until ${String(RETRY_FAILURE_HOLD_MS)} ms after the press; then the error, picking no more`, async () => {
    const { result } = renderHook(() => usePickerWindow({ interfaceMode: 'sidepanel', siteConfigs: {}, customSites: [] }));
    vi.useFakeTimers();
    vi.mocked(chrome.permissions.request).mockResolvedValue(false as never);

    act(() => { void result.current.startElementPicker(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(RETRY_FAILURE_HOLD_MS - 1); });
    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
    expect(result.current.pickerState.pickingElement).toBe(true);
    expect(result.current.pickerState.pickerError).toBeNull();

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(result.current.pickerState.pickingElement).toBe(false);
    expect(result.current.pickerState.pickerError).toBe('Permission denied. Please grant access to use the element picker on this site.');
  });

  it('started, it picks until the page sends the element, past the hold', async () => {
    const { result } = renderHook(() => usePickerWindow({ interfaceMode: 'sidepanel', siteConfigs: {}, customSites: [] }));
    vi.mocked(chrome.permissions.request).mockResolvedValue(true as never);
    vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ success: true } as never);

    await act(async () => { await result.current.startElementPicker(); });
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'START_ELEMENT_PICKER', data: { tabId: 1 } });
    expect(result.current.pickerState.pickingElement).toBe(true);
    expect(result.current.pickerState.pickerError).toBeNull();
  });
});
