import { renderHook } from '@testing-library/react';
import type { Mock } from 'vitest';
import { beforeEach, describe, expect, it } from 'vitest';

import { withGrantedPermissionsLock } from '../../services/grantedPermissionsLock';
import { StorageManager } from '../../services/storage';
import { settledWithin } from '../../test/utils/storageGates';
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

    // The service worker adds the content script to the open tabs of those origins, if the site is still
    // on (background.permission.test.ts, My-Prompt-Manager-uyew): the page names no tab itself
    it('once granted, tells the service worker the origins granted, and nothing more', async () => {
      tabsOpen(['http://ollama.lan:3000/chat', 'http://ollama.lan/b', undefined, 'https://ollama.lan/'], ['https://ollama.lan/*']);
      const { result } = renderHook(() => useSitePermissions());

      await expect(result.current.requestOpenTabOrigins('ollama.lan')).resolves.toBe(true);

      expect((chrome.runtime.sendMessage as unknown as Mock).mock.calls).toEqual([
        [{ type: 'REQUEST_PERMISSION', data: { origins: ['http://ollama.lan/*'] } }],
      ]);
    });

    it('a service worker that does not take the message does not take the grant back', async () => {
      tabsOpen(['http://ollama.lan/chat']);
      (chrome.runtime.sendMessage as unknown as Mock).mockRejectedValue(new Error('Could not establish connection. Receiving end does not exist.'));
      const { result } = renderHook(() => useSitePermissions());

      await expect(result.current.requestOpenTabOrigins('ollama.lan')).resolves.toBe(true);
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

      // The service worker is told nothing
      expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    });
  });

  describe('requestLostSiteAccess', () => {
    it('asks for what was taken back, and tells the service worker once granted', async () => {
      await chrome.storage.local.set({ grantedPermissions: ['http://ollama.lan/*'] });
      const { result } = renderHook(() => useSitePermissions());

      await expect(result.current.requestLostSiteAccess('ollama.lan')).resolves.toBe(true);

      expect((chrome.permissions.request as unknown as Mock).mock.calls).toEqual([[{ origins: ['http://ollama.lan/*'] }]]);
      expect((chrome.runtime.sendMessage as unknown as Mock).mock.calls).toEqual([[{ type: 'REQUEST_PERMISSION', data: { origins: ['http://ollama.lan/*'] } }]]);
    });

    it('given back meanwhile in Chrome, it asks nothing', async () => {
      tabsOpen([], ['https://ollama.lan/*']);
      const { result } = renderHook(() => useSitePermissions());

      await expect(result.current.requestLostSiteAccess('ollama.lan')).resolves.toBe(true);

      expect(chrome.permissions.request).not.toHaveBeenCalled();
    });

    it('resolves false when the user refuses, rejects when Chrome cannot be asked: the row says which', async () => {
      const { result } = renderHook(() => useSitePermissions());

      (chrome.permissions.request as unknown as Mock).mockResolvedValueOnce(false);
      await expect(result.current.requestLostSiteAccess('ollama.lan')).resolves.toBe(false);
      (chrome.permissions.request as unknown as Mock).mockRejectedValueOnce(new Error('This function must be called during a user gesture'));
      await expect(result.current.requestLostSiteAccess('ollama.lan')).rejects.toThrow('user gesture');
      expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
    });
  });

  // My-Prompt-Manager-x1fg: Chrome takes a request only while the click counts, and its prompt stays open as long as
  // the person leaves it. The service worker takes the lock of the record once the page has Chrome's answer
  describe('the lock of the origins allowed (grantedPermissions)', () => {
    const REQUESTS: [string, (permissions: ReturnType<typeof useSitePermissions>) => Promise<boolean>][] = [
      ['requestPermissionForOrigin', (permissions) => permissions.requestPermissionForOrigin('https://ollama.lan/*')],
      ['requestSitePermission', (permissions) => permissions.requestSitePermission('ollama.lan')],
      ['requestOpenTabOrigins', (permissions) => permissions.requestOpenTabOrigins('ollama.lan')],
      ['requestLostSiteAccess', (permissions) => permissions.requestLostSiteAccess('ollama.lan')],
    ];

    it.each(REQUESTS)('%s asks Chrome without waiting for it, held in another window', async (_name, request) => {
      tabsOpen(['http://ollama.lan/']);
      const { result } = renderHook(() => useSitePermissions());
      let letGo: () => void = () => undefined;
      const held = withGrantedPermissionsLock(() => new Promise<void>((resolve) => { letGo = resolve; }));

      await expect(settledWithin(3000, request(result.current))).resolves.toBe(true);

      expect(chrome.permissions.request).toHaveBeenCalledTimes(1);
      letGo();
      await held;
    });

    it.each(REQUESTS)('%s holds no lock while Chrome\'s prompt is open: Clear All Data goes through', async (_name, request) => {
      tabsOpen(['http://ollama.lan/']);
      let refuse: (granted: boolean) => void = () => undefined;
      const asked = new Promise<void>((resolve) => {
        (chrome.permissions.request as unknown as Mock).mockImplementationOnce(() => {
          resolve();
          return new Promise<boolean>((answer) => { refuse = answer; });
        });
      });
      const { result } = renderHook(() => useSitePermissions());

      const requested = request(result.current);
      await asked;
      await expect(settledWithin(3000, StorageManager.getInstance().clearAllData())).resolves.toBeUndefined();

      refuse(false);
      await expect(requested).resolves.toBe(false);
    });
  });

  describe('injectIntoOpenTabs, for a site just saved', () => {
    it('asks the service worker for the content script in each loaded tab of the hostname, whatever its scheme and port', async () => {
      tabsOpen(['http://ollama.lan:3000/chat', 'https://ollama.lan/']);
      const { result } = renderHook(() => useSitePermissions());

      await result.current.injectIntoOpenTabs('ollama.lan');

      expect(chrome.tabs.query).toHaveBeenCalledWith({ url: '*://ollama.lan/*' });
      expect((chrome.runtime.sendMessage as unknown as Mock).mock.calls).toEqual([
        [{ type: 'REQUEST_INJECTION', data: { tabId: 1 } }],
        [{ type: 'REQUEST_INJECTION', data: { tabId: 2 } }],
      ]);
    });

    it('asks for a page that still loads a frame it added, not for a tab leaving for another page nor one discarded', async () => {
      (chrome.tabs.query as unknown as Mock).mockResolvedValue([
        { id: 1, url: 'https://ollama.lan/', status: 'loading' },
        { id: 2, url: 'https://ollama.lan/', status: 'loading', pendingUrl: 'https://ollama.lan/next' },
        { id: 3, url: 'https://ollama.lan/', status: 'unloaded', discarded: true },
        { id: 4, url: 'https://ollama.lan/', status: 'complete' },
      ]);
      const { result } = renderHook(() => useSitePermissions());

      await result.current.injectIntoOpenTabs('ollama.lan');

      expect((chrome.runtime.sendMessage as unknown as Mock).mock.calls).toEqual([
        [{ type: 'REQUEST_INJECTION', data: { tabId: 1 } }],
        [{ type: 'REQUEST_INJECTION', data: { tabId: 4 } }],
      ]);
    });

    it('never rejects: tabs that cannot be read, or a service worker that does not answer', async () => {
      const { result } = renderHook(() => useSitePermissions());

      (chrome.tabs.query as unknown as Mock).mockRejectedValueOnce(new Error('tabs API error'));
      await expect(result.current.injectIntoOpenTabs('ollama.lan')).resolves.toBeUndefined();
      tabsOpen(['http://ollama.lan/']);
      (chrome.runtime.sendMessage as unknown as Mock).mockRejectedValue(new Error('Could not establish connection. Receiving end does not exist.'));
      await expect(result.current.injectIntoOpenTabs('ollama.lan')).resolves.toBeUndefined();
    });
  });
});
