import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { getChromeMock } from '../../test/mocks';
import { startInjectorsAMinuteAgo } from '../../test/utils/injectorStartTime';
import { ContentScriptInjector } from '../background';

startInjectorsAMinuteAgo(ContentScriptInjector);

describe('ContentScriptInjector integration', () => {
  beforeEach(() => {
    const chromeMock = getChromeMock() as any;
    chromeMock.storage.local.get.mockResolvedValue({
      promptLibrarySettings: {
        enabledSites: ['chatgpt.com'],
        customSites: []
      }
    });
    chromeMock.tabs.get.mockResolvedValue({
      id: 1,
      url: 'https://chatgpt.com',
      status: 'complete'
    } as chrome.tabs.Tab);
    chromeMock.permissions.contains.mockImplementation(
      async ({ origins }: chrome.permissions.Permissions) => {
        if (!origins?.[0]) {
          return false;
        }
        try {
          const url = new URL(origins[0].replace('/*', ''));
          return url.hostname === 'chatgpt.com';
        } catch {
          return false;
        }
      }
    );
    chromeMock.runtime.getManifest.mockReturnValue({ content_scripts: [{ js: ['content.js'] }] });
    chromeMock.runtime.getURL.mockImplementation((path: string) => path);
    chromeMock.scripting.executeScript.mockResolvedValue([{ result: true }]);
    (globalThis as { fetch: typeof fetch }).fetch = vi.fn().mockResolvedValue({} as Response);
  });

  it('injects the content script when permissions allow it', async () => {
    const chromeMock = getChromeMock() as any;
    chromeMock.scripting.executeScript
      .mockResolvedValueOnce([{ result: true }])
      .mockResolvedValueOnce([{ result: { isInjected: false, orphanedElements: 0 } }])
      .mockResolvedValueOnce([]);

    const injector = new ContentScriptInjector();
    await injector.injectIfNeeded(1);

    expect(chromeMock.scripting.executeScript).toHaveBeenCalledTimes(3);
    const lastCall = chromeMock.scripting.executeScript.mock.calls.at(-1)?.[0];
    expect(lastCall).toMatchObject({ files: expect.arrayContaining(['content.js']) });
  });

  it('does not attempt injection when permissions are denied', async () => {
    const chromeMock = getChromeMock() as any;
    chromeMock.permissions.contains.mockResolvedValue(false);

    const injector = new ContentScriptInjector();
    await injector.injectIfNeeded(1);

    expect(chromeMock.scripting.executeScript).not.toHaveBeenCalled();
  });

  it('skips restricted URLs', async () => {
    const chromeMock = getChromeMock() as any;
    chromeMock.tabs.get.mockResolvedValue({
      id: 2,
      url: 'chrome://settings',
      status: 'complete'
    } as chrome.tabs.Tab);

    const injector = new ContentScriptInjector();
    await injector.injectIfNeeded(2);

    expect(chromeMock.scripting.executeScript).not.toHaveBeenCalled();
  });

  describe('on a Custom site', () => {
    const openCustomSite = (customSites: unknown[]) => {
      const chromeMock = getChromeMock() as any;
      chromeMock.storage.local.get.mockResolvedValue({
        promptLibrarySettings: { enabledSites: [], customSites }
      });
      chromeMock.tabs.get.mockResolvedValue({
        id: 4,
        url: 'https://chat.example.com/thread',
        status: 'complete'
      } as chrome.tabs.Tab);
      chromeMock.permissions.contains.mockResolvedValue(true);
      chromeMock.scripting.executeScript
        .mockResolvedValueOnce([{ result: true }])
        .mockResolvedValueOnce([{ result: { isInjected: false, orphanedElements: 0 } }])
        .mockResolvedValueOnce([]);
      return chromeMock;
    };
    const injectedFiles = (chromeMock: any): unknown[] =>
      chromeMock.scripting.executeScript.mock.calls.filter(([options]: [{ files?: string[] }]) => options.files);

    it('injects the content script when the Custom site is on', async () => {
      const chromeMock = openCustomSite([
        { hostname: 'chat.example.com', displayName: 'Example chat', enabled: true, dateAdded: 1 }
      ]);

      await new ContentScriptInjector().injectIfNeeded(4);

      expect(injectedFiles(chromeMock)).toHaveLength(1);
    });

    it('runs no script, a probe included, on its http page when Chrome granted it over https alone (My-Prompt-Manager-qsy6)', async () => {
      const chromeMock = openCustomSite([
        { hostname: 'chat.example.com', displayName: 'Example chat', enabled: true, dateAdded: 1 }
      ]);
      chromeMock.tabs.get.mockResolvedValue({ id: 4, url: 'http://chat.example.com:3000/thread', status: 'complete' } as chrome.tabs.Tab);
      chromeMock.permissions.contains.mockImplementation(
        async ({ origins = [] }: chrome.permissions.Permissions) => origins.every((origin) => origin === 'https://chat.example.com/*')
      );

      await new ContentScriptInjector().injectIfNeeded(4);

      expect(chromeMock.scripting.executeScript).not.toHaveBeenCalled();
    });

    it('injects nothing when the Custom site is off', async () => {
      const chromeMock = openCustomSite([
        { hostname: 'chat.example.com', displayName: 'Example chat', enabled: false, dateAdded: 1 }
      ]);

      await new ContentScriptInjector().injectIfNeeded(4);

      expect(injectedFiles(chromeMock)).toHaveLength(0);
    });

    it('injects nothing when the stored entry of the Custom site is malformed', async () => {
      // No display name and no date: the content script would find the site turned off
      const chromeMock = openCustomSite([{ hostname: 'chat.example.com', enabled: true }]);

      await new ContentScriptInjector().injectIfNeeded(4);

      expect(injectedFiles(chromeMock)).toHaveLength(0);
    });
  });

  it('clears tracking state during cleanup', () => {
    const injector = new ContentScriptInjector();
    (injector as any).injectedTabs.add(3);
    (injector as any).injectionPromises.set(3, Promise.resolve());
    (injector as any).orphanedTabs.add(3);

    injector.cleanup(3);

    const internal = injector as any;
    expect(internal.injectedTabs.has(3)).toBe(false);
    expect(internal.injectionPromises.has(3)).toBe(false);
    expect(internal.orphanedTabs.has(3)).toBe(false);
  });

  it('classifies injection errors correctly', () => {
    const injector = new ContentScriptInjector();
    const classify = injector as unknown as {
      classifyInjectionError: (error: Error, tabId: number) => string;
    };

    const scenarios: Array<[Error, string]> = [
      [new Error('No permission to inject into chatgpt.com'), 'permission'],
      [new Error('tab access denied for tab'), 'tab_access_denied'],
      [new Error('interrupted by user'), 'network'],
      [new Error('No tab with id: 1'), 'page_gone'],
      [new Error('violates CSP'), 'security'],
      [new Error('unexpected'), 'unknown']
    ];

    scenarios.forEach(([error, expected]) => {
      const result = classify.classifyInjectionError(error, 1);
      expect(result).toBe(expected);
    });
  });

  describe('an injection that fails', () => {
    let consoleError: MockInstance<typeof console.error>;
    beforeEach(() => {
      consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => {
      consoleError.mockRestore();
    });

    /**
     * The content script's file injection fails with `message`, after the probe script ran and found the
     * page without the content script, as when the page changes between the two
     */
    const failTheContentScriptWith = (message: string) => {
      const chromeMock = getChromeMock() as any;
      // Reset first: a test above leaves answers queued with mockResolvedValueOnce that it never used
      chromeMock.scripting.executeScript.mockReset().mockImplementation(async ({ files }: { files?: string[] }) => {
        if (files) {
          throw new Error(message);
        }
        // The probe script runs, and finds no content script on the page
        return [{ result: { isInjected: false, orphanedElements: 0 } }];
      });
      return chromeMock;
    };
    const injectedTheContentScript = (chromeMock: any): boolean =>
      chromeMock.scripting.executeScript.mock.calls.some(([options]: [{ files?: string[] }]) => options.files);

    describe('because its page went away (My-Prompt-Manager-grbe)', () => {
      // Chrome's words, seen in a probe of chrome.scripting.executeScript on Chromium 158 (tab closed, window
      // closed or tab discarded while the injection ran, tab moved to another page before it), but the two
      // read in Chromium's source: extensions/browser/script_executor.cc, api/execute_code_function.cc
      const PAGE_GONE: Array<[string, string]> = [
        ['the tab closed before the call', 'No tab with id: 1'],
        ['the tab closed, or was discarded, while the script was on its way', 'Frame with ID 0 was removed.'],
        ['the tab went with the frame still waiting (source)', 'Tab containing frame with ID 0 was removed.'],
        ['the tab closed, in the words of chrome.tabs.executeScript (source)', 'The tab was closed.'],
        [
          'the tab moved to a site without permission',
          'Cannot access contents of url "https://example.com/". Extension manifest must request permission to access this host.'
        ],
        [
          'the tab was discarded',
          'Cannot access contents of the page. Extension manifest must request permission to access the respective host.'
        ],
        ['the tab moved to a chrome:// page', 'Cannot access a chrome:// URL'],
        ['the tab moved to an error page', 'Frame with ID 0 is showing error page']
      ];

      it.each(PAGE_GONE)('%s: logs no error', async (_, message) => {
        const chromeMock = failTheContentScriptWith(message);

        await new ContentScriptInjector().injectIfNeeded(1);

        expect(injectedTheContentScript(chromeMock)).toBe(true);
        expect(consoleError).not.toHaveBeenCalled();
      });

      it.each(PAGE_GONE)('%s: a forced injection says the tab is no longer available, and logs no error', async (_, message) => {
        failTheContentScriptWith(message);

        const result = await new ContentScriptInjector().forceInjectContentScript(1);

        expect(result).toEqual({ success: false, error: 'Tab is no longer available.', cause: message });
        expect(consoleError).not.toHaveBeenCalled();
      });

      it('a forced injection into a tab closed before it starts logs no error', async () => {
        const chromeMock = getChromeMock() as any;
        // chrome.tabs.get ends Chrome's message with a period
        chromeMock.tabs.get.mockRejectedValue(new Error('No tab with id: 1.'));

        const result = await new ContentScriptInjector().forceInjectContentScript(1);

        expect(result).toEqual({ success: false, error: 'Tab is no longer available.', cause: 'No tab with id: 1.' });
        expect(consoleError).not.toHaveBeenCalled();
      });
    });

    describe('otherwise', () => {
      const UNEXPECTED: Array<[string, string]> = [
        ["Chrome cannot load the content script's file", "Could not load file: 'content.js'."],
        ["the page's renderer is not running", 'Frame with ID 0 is not ready'],
        ['Chrome names a tab, for a frame the extension asked for wrongly', 'No frame with id 7 in tab with id 1'],
        ['the words of a page gone inside another message', 'Injection failed: Frame with ID 0 was removed. Retry later.'],
        ["a site refused, in words that are not Chrome's whole message", 'Cannot access contents of url "https://example.com/"'],
        ['anything else', 'unexpected']
      ];

      it.each(UNEXPECTED)('%s: logs it as an unexpected failure', async (_, message) => {
        failTheContentScriptWith(message);

        await new ContentScriptInjector().injectIfNeeded(1);

        expect(consoleError).toHaveBeenCalledWith(
          '[MyPromptManager]',
          'Unexpected injection failure for tab 1',
          expect.objectContaining({ error: expect.objectContaining({ message }) })
        );
      });

      it.each(UNEXPECTED)('%s: a forced injection returns the error and logs it', async (_, message) => {
        failTheContentScriptWith(message);

        const result = await new ContentScriptInjector().forceInjectContentScript(1);

        expect(result).toEqual({ success: false, error: message, cause: message });
        expect(consoleError).toHaveBeenCalledWith(
          '[MyPromptManager]',
          'Force injection failed for tab 1',
          expect.objectContaining({ error: expect.objectContaining({ message }) })
        );
      });
    });
  });
});
