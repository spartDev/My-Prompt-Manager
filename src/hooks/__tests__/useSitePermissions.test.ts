import { renderHook } from '@testing-library/react';
import type { Mock } from 'vitest';
import { beforeEach, describe, expect, it } from 'vitest';

import { hostnameOriginPatterns, originPatternOf, useSitePermissions } from '../useSitePermissions';

// My-Prompt-Manager-v3hk: the host permission a Custom site is granted follows its address's scheme
describe('originPatternOf: the host permission an address needs', () => {
  it.each([
    ['http://localhost:3000/chat', 'http://localhost/*'],
    ['http://192.168.1.20:8080/', 'http://192.168.1.20/*'],
    ['http://ollama.lan/c/1?x=2#top', 'http://ollama.lan/*'],
    ['https://chat.example.org/', 'https://chat.example.org/*'],
    ['https://Chat.Example.org:8443/a', 'https://chat.example.org/*'],
  ])('%s needs %s: its own scheme and hostname, every port and path', (address, origin) => {
    expect(originPatternOf(new URL(address))).toBe(origin);
  });
});

describe('hostnameOriginPatterns: a hostname with no address', () => {
  it('is https and http of it', () => {
    expect(hostnameOriginPatterns('ollama.lan')).toEqual(['https://ollama.lan/*', 'http://ollama.lan/*']);
  });
});

describe('useSitePermissions', () => {
  const tabsOpen = (urls: (string | undefined)[], granted: string[] = []) => {
    (chrome.tabs.query as unknown as Mock).mockResolvedValue(urls.map((url, index) => ({ id: index + 1, url })));
    (chrome.permissions.contains as unknown as Mock).mockImplementation(({ origins }: chrome.permissions.Permissions) =>
      Promise.resolve(origins?.every((origin) => granted.includes(origin)) ?? false));
  };

  beforeEach(() => {
    (chrome.permissions.request as unknown as Mock).mockResolvedValue(true);
  });

  it('requestSitePermission asks for https and http of the hostname in one request', async () => {
    const { result } = renderHook(() => useSitePermissions());

    await expect(result.current.requestSitePermission('ollama.lan')).resolves.toBe(true);

    expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
    expect(chrome.permissions.request).toHaveBeenCalledWith({ origins: ['https://ollama.lan/*', 'http://ollama.lan/*'] });
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'REQUEST_PERMISSION', data: { origins: ['https://ollama.lan/*', 'http://ollama.lan/*'] } });
  });

  it('checkPermission checks the address\'s own scheme, every port', async () => {
    tabsOpen([], ['http://localhost/*']);
    const { result } = renderHook(() => useSitePermissions());

    await expect(result.current.checkPermission('http://localhost:3000/chat')).resolves.toBe(true);
    await expect(result.current.checkPermission('https://localhost:3000/chat')).resolves.toBe(false);
  });

  describe('requestOpenTabOrigins', () => {
    it('asks once for the origins of the open tabs not granted yet, each once', async () => {
      tabsOpen(['http://ollama.lan:3000/chat', 'http://ollama.lan/b', undefined, 'https://ollama.lan/'], ['https://ollama.lan/*']);
      const { result } = renderHook(() => useSitePermissions());

      await expect(result.current.requestOpenTabOrigins('ollama.lan')).resolves.toBe(true);

      expect(chrome.tabs.query).toHaveBeenCalledWith({ url: '*://ollama.lan/*' });
      expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
      expect(chrome.permissions.request).toHaveBeenCalledWith({ origins: ['http://ollama.lan/*'] });
    });

    // Review round 1: the service worker's own re-request after REQUEST_PERMISSION needs the click's
    // user activation, gone when the person answers Chrome's prompt more than 5 s after the click. An
    // injection asked for each tab needs none
    it('once granted, asks the service worker to inject into each open tab of the origins granted', async () => {
      tabsOpen(['http://ollama.lan:3000/chat', 'http://ollama.lan/b', undefined, 'https://ollama.lan/'], ['https://ollama.lan/*']);
      const { result } = renderHook(() => useSitePermissions());

      await expect(result.current.requestOpenTabOrigins('ollama.lan')).resolves.toBe(true);

      const injections = (chrome.runtime.sendMessage as unknown as Mock).mock.calls
        .map(([message]) => message as { type: string; data?: { tabId?: number } })
        .filter((message) => message.type === 'REQUEST_INJECTION');
      // The tabs on http, ids 1 and 2; not the https tab, granted before, nor the one with no address
      expect(injections).toEqual([
        { type: 'REQUEST_INJECTION', data: { tabId: 1 } },
        { type: 'REQUEST_INJECTION', data: { tabId: 2 } },
      ]);
    });

    it('injects into every granted tab even when the service worker\'s own re-request fails', async () => {
      tabsOpen(['http://ollama.lan/chat']);
      (chrome.runtime.sendMessage as unknown as Mock).mockImplementation((message: { type: string }) =>
        Promise.resolve(message.type === 'REQUEST_PERMISSION' ? { success: false, error: 'This function must be called during a user gesture' } : { success: true }));
      const { result } = renderHook(() => useSitePermissions());

      await expect(result.current.requestOpenTabOrigins('ollama.lan')).resolves.toBe(true);

      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'REQUEST_INJECTION', data: { tabId: 1 } });
    });

    // Review round 2: a REQUEST_PERMISSION that rejects (the service worker restarting, say) does not take the grant back
    it('injects into every granted tab even when the message to the service worker rejects', async () => {
      tabsOpen(['http://ollama.lan/chat']);
      (chrome.runtime.sendMessage as unknown as Mock).mockImplementation((message: { type: string }) =>
        (message.type === 'REQUEST_PERMISSION' ? Promise.reject(new Error('Could not establish connection. Receiving end does not exist.')) : Promise.resolve({ success: true })));
      const { result } = renderHook(() => useSitePermissions());

      await expect(result.current.requestOpenTabOrigins('ollama.lan')).resolves.toBe(true);

      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'REQUEST_INJECTION', data: { tabId: 1 } });
    });

    it('asks for nothing with no tab open, or every one granted', async () => {
      const { result } = renderHook(() => useSitePermissions());

      tabsOpen([]);
      await expect(result.current.requestOpenTabOrigins('ollama.lan')).resolves.toBe(false);
      tabsOpen(['http://ollama.lan/'], ['http://ollama.lan/*']);
      await expect(result.current.requestOpenTabOrigins('ollama.lan')).resolves.toBe(false);

      expect(chrome.permissions.request).not.toHaveBeenCalled();
    });

    it('resolves false when Chrome refuses or fails', async () => {
      tabsOpen(['http://ollama.lan/']);
      const { result } = renderHook(() => useSitePermissions());

      (chrome.permissions.request as unknown as Mock).mockResolvedValueOnce(false);
      await expect(result.current.requestOpenTabOrigins('ollama.lan')).resolves.toBe(false);
      (chrome.permissions.request as unknown as Mock).mockRejectedValueOnce(new Error('This function must be called during a user gesture'));
      await expect(result.current.requestOpenTabOrigins('ollama.lan')).resolves.toBe(false);

      // Neither REQUEST_PERMISSION nor REQUEST_INJECTION
      expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    });
  });
});
