/**
 * The hosts the user grants (tickets My-Prompt-Manager-1c88 and My-Prompt-Manager-j74b): copilot.com
 * for Copilot and copilot.cloud.microsoft for M365 Copilot, which the manifest does not list. The
 * service worker injects the content script there only while Chrome holds the grant, follows every
 * grant and revoke Chrome tells it of (chrome.permissions.onAdded and onRemoved), and tells the
 * content script of the open tabs there (HOST_GRANT_CHANGED). The same at a Custom site
 * (My-Prompt-Manager-1k9a), each page by its own origin. The Element picker open on such a page is in
 * background.placement.test.ts.
 */

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import type { HostGrantChangedMessage } from '../../services/hostGrants';
import { SITE_SETTINGS_KEY } from '../../services/siteSettings';
import { getChromeMock } from '../../test/mocks';

vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn()
}));

type MessageListener = (
  message: { type: string; data?: Record<string, unknown> },
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void
) => boolean | undefined;
type UpdatedListener = (tabId: number, changeInfo: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) => void;
type RemovedListener = (tabId: number) => void;
type InstalledListener = (details: chrome.runtime.InstalledDetails) => void;

const COPILOT_COM_TAB = { id: 21, url: 'https://copilot.com/chats/1', status: 'complete' } as chrome.tabs.Tab;
const WORK_TAB = { id: 22, url: 'https://copilot.cloud.microsoft/chat', status: 'complete' } as chrome.tabs.Tab;
const CLAUDE_TAB = { id: 23, url: 'https://claude.ai/new', status: 'complete' } as chrome.tabs.Tab;
const OTHER_SITE_TAB = { id: 24, url: 'https://example.com/', status: 'complete' } as chrome.tabs.Tab;

/** A word of the service worker on the page's own origin, as the page takes it */
type GrantHeard = Omit<HostGrantChangedMessage, 'origin'>;

/** What the user grants when Chrome's site access is "On all sites" */
const ALL_SITES = '*://*/*';

/**
 * The browser as the service worker sees it: the open tabs, the grants Chrome holds (a hostname, over
 * https; an origin pattern, such as http://custom-site.example/*; or ALL_SITES; the manifest's hosts are
 * always held), and the pages: a tab holds the content script once it was injected
 * there, until it reloads. Chrome refuses to run a script where the extension has no host permission.
 * A tab at a host the user withheld (Chrome's site access "On click", or the toggle in
 * chrome://extensions) runs no script of the extension and never settles one, even once the host is
 * granted again (seen on Chrome for Testing 158), until its page reloads. A page busy as it loads
 * (a long task) or held by a dialog runs a script and hears a message only once it is done, in the
 * order they were sent (tests/e2e/content/hosts-to-grant.spec.ts, "Held by a dialog").
 */
function browser(tabs: chrome.tabs.Tab[], granted: Set<string>) {
  const MANIFEST_HOSTS = ['claude.ai', 'chatgpt.com', 'gemini.google.com', 'www.perplexity.ai', 'chat.mistral.ai', 'copilot.microsoft.com', 'm365.cloud.microsoft'];
  const withScript = new Set<number>();
  const stuck = new Set<number>();
  const busyUntil = new Map<number, Promise<void>>();
  const pageOf = (tabId: number): URL => new URL(tabs.find((tab) => tab.id === tabId)?.url ?? 'about:blank');
  const holds = ({ protocol, hostname }: URL): boolean =>
    (protocol === 'https:' && (MANIFEST_HOSTS.includes(hostname) || granted.has(hostname)))
    || granted.has(`${protocol}//${hostname}/*`)
    || granted.has(ALL_SITES);
  const injections: number[] = [];
  /** What each page took: its content script leaves a word on another origin (HostGrant) */
  const messages: Array<{ tabId: number; message: GrantHeard }> = [];

  vi.mocked(chrome.tabs.query).mockResolvedValue(tabs as never);
  vi.mocked(chrome.tabs.get).mockImplementation((async (tabId: number) => {
    const tab = tabs.find((candidate) => candidate.id === tabId);
    if (!tab) {
      throw new Error(`No tab with id: ${String(tabId)}`);
    }
    return tab;
  }) as never);
  vi.mocked(chrome.permissions.contains).mockImplementation((async ({ origins }: chrome.permissions.Permissions) => {
    return holds(new URL((origins?.[0] ?? '').replace('/*', '/')));
  }) as never);
  vi.mocked(chrome.scripting.executeScript).mockImplementation((async (injection: { target: { tabId: number }; files?: string[]; func?: () => unknown }) => {
    const { tabId } = injection.target;
    await busyUntil.get(tabId);
    if (stuck.has(tabId)) {
      return new Promise(() => undefined);
    }
    if (!holds(pageOf(tabId))) {
      throw new Error('Cannot access contents of the page. Extension manifest must request permission to access the respective host.');
    }
    if (injection.files) {
      injections.push(tabId);
      withScript.add(tabId);
      return [{ result: undefined }];
    }
    // The marker check reads window.__promptLibraryInjected; the probe returns true
    return String(injection.func).includes('__promptLibraryInjected')
      ? [{ result: { isInjected: withScript.has(tabId), orphanedElements: 0 } }]
      : [{ result: true }];
  }) as never);
  vi.mocked(chrome.tabs.sendMessage).mockImplementation((async (tabId: number, message: HostGrantChangedMessage) => {
    if (!withScript.has(tabId)) {
      throw new Error('Could not establish connection. Receiving end does not exist.');
    }
    await busyUntil.get(tabId);
    const { origin, ...heard } = message;
    if (message.type === 'HOST_GRANT_CHANGED' && origin === pageOf(tabId).origin) {
      messages.push({ tabId, message: heard });
    }
  }) as never);

  return {
    injections,
    messages,
    /** The page reloads: its content script goes with it, and it runs the extension's scripts again */
    reload(tabId: number) {
      withScript.delete(tabId);
      stuck.delete(tabId);
    },
    /** The page of the tab is busy: until the function returned is called, it runs no script and answers no message */
    busy(tabId: number): () => void {
      let done = (): void => undefined;
      busyUntil.set(tabId, new Promise<void>((resolve) => { done = resolve; }));
      return () => { done(); };
    },
    /** The user withholds the host of these tabs: Chrome removes its grant, and never settles a script run in them */
    withhold(hostname: string, ...tabIds: number[]) {
      granted.delete(hostname);
      tabIds.forEach((tabId) => stuck.add(tabId));
    },
    hasScript: (tabId: number) => withScript.has(tabId),
  };
}

/** Loads the service worker afresh, as Chrome starts it, and returns the listeners it registered */
async function startServiceWorker() {
  vi.resetModules();
  const chromeMock = getChromeMock();
  for (const event of [
    chromeMock.runtime.onMessage,
    chromeMock.runtime.onInstalled,
    chromeMock.tabs.onUpdated,
    chromeMock.tabs.onRemoved,
    chromeMock.permissions.onAdded,
    chromeMock.permissions.onRemoved
  ]) {
    vi.mocked(event.addListener).mockClear();
  }
  const background = await import('../background');
  const Logger = await import('../../utils/logger');
  const listeners = <T>(event: { addListener: unknown }): T[] =>
    vi.mocked(event.addListener as (listener: T) => void).mock.calls.map(([listener]) => listener);

  const onMessage = listeners<MessageListener>(chromeMock.runtime.onMessage).at(-1);
  if (!onMessage) {
    throw new Error('The service worker did not register a runtime.onMessage listener');
  }
  return {
    Logger,
    PAGE_PROBE_TIMEOUT_MS: background.PAGE_PROBE_TIMEOUT_MS,
    PICKER_PAGE_WAIT_MS: background.PICKER_PAGE_WAIT_MS,
    granted: () => { for (const listener of listeners<() => void>(chromeMock.permissions.onAdded)) { listener(); } },
    revoked: () => { for (const listener of listeners<() => void>(chromeMock.permissions.onRemoved)) { listener(); } },
    loaded: (tab: chrome.tabs.Tab) => {
      for (const listener of listeners<UpdatedListener>(chromeMock.tabs.onUpdated)) {
        listener(tab.id as number, { status: 'complete' }, tab);
      }
    },
    /** A new page starts loading in the tab */
    loading: (tab: chrome.tabs.Tab) => {
      for (const listener of listeners<UpdatedListener>(chromeMock.tabs.onUpdated)) {
        listener(tab.id as number, { status: 'loading' }, tab);
      }
    },
    closed: (tab: chrome.tabs.Tab) => {
      for (const listener of listeners<RemovedListener>(chromeMock.tabs.onRemoved)) {
        listener(tab.id as number);
      }
    },
    installed: (details: chrome.runtime.InstalledDetails) => {
      for (const listener of listeners<InstalledListener>(chromeMock.runtime.onInstalled)) {
        listener(details);
      }
    },
    ask: (message: { type: string; data?: Record<string, unknown> }, sender: chrome.runtime.MessageSender) =>
      new Promise<unknown>((resolve) => { onMessage(message, sender, resolve); })
  };
}

const settle = () => new Promise((resolve) => { setTimeout(resolve, 30); });
const grantMessage = (granted: boolean): GrantHeard => ({ type: 'HOST_GRANT_CHANGED', granted });

describe('background: the hosts the user grants', () => {
  beforeEach(() => {
    vi.mocked(chrome.runtime.getManifest).mockReturnValue({ content_scripts: [{ js: ['content.js'] }] } as never);
  });

  describe('as a page loads there', () => {
    it.each([COPILOT_COM_TAB, WORK_TAB])('injects nothing at $url before the user grants it', async (tab) => {
      const page = browser([tab], new Set());
      const worker = await startServiceWorker();

      worker.loaded(tab);
      await settle();

      expect(page.injections).toEqual([]);
    });

    it.each([COPILOT_COM_TAB, WORK_TAB])('injects the content script at $url once the user granted it', async (tab) => {
      const page = browser([tab], new Set([new URL(tab.url as string).hostname]));
      const worker = await startServiceWorker();

      worker.loaded(tab);

      await vi.waitFor(() => { expect(page.injections).toEqual([tab.id]); });
    });

    it('injects nothing at a granted host while the user has its Platform off', async () => {
      await chrome.storage.local.set({ [SITE_SETTINGS_KEY]: { platformChoices: { 'copilot.microsoft.com': false }, customSites: [] } });
      const page = browser([COPILOT_COM_TAB, WORK_TAB], new Set(['copilot.com', 'copilot.cloud.microsoft']));
      const worker = await startServiceWorker();

      worker.loaded(COPILOT_COM_TAB);
      worker.loaded(WORK_TAB);
      await settle();

      expect(page.injections).toEqual([]);
    });

    it('injects the content script again when the page at a granted host reloads: the manifest gives it none there', async () => {
      const page = browser([WORK_TAB], new Set(['copilot.cloud.microsoft']));
      const worker = await startServiceWorker();
      worker.loaded(WORK_TAB);
      await vi.waitFor(() => { expect(page.injections).toEqual([WORK_TAB.id]); });

      page.reload(WORK_TAB.id as number);
      worker.loaded(WORK_TAB);

      await vi.waitFor(() => { expect(page.injections).toEqual([WORK_TAB.id, WORK_TAB.id]); });
    });
  });

  describe('a Custom site the user kept at a host to grant (added before the host was its Platform\'s)', () => {
    const keptAt = async (enabled: boolean, platformChoices: Record<string, boolean>) => {
      await chrome.storage.local.set({
        [SITE_SETTINGS_KEY]: {
          platformChoices,
          customSites: [{ hostname: 'copilot.cloud.microsoft', displayName: 'Work Copilot', enabled, dateAdded: 1 }]
        }
      });
    };

    it('runs there while it is on, though the user turned Copilot off', async () => {
      await keptAt(true, { 'copilot.microsoft.com': false, 'm365.cloud.microsoft': false });
      const page = browser([WORK_TAB], new Set(['copilot.cloud.microsoft']));
      const worker = await startServiceWorker();

      worker.loaded(WORK_TAB);

      await vi.waitFor(() => { expect(page.injections).toEqual([WORK_TAB.id]); });
    });

    it('keeps the extension off there while it is off, though Copilot is on', async () => {
      await keptAt(false, {});
      const page = browser([WORK_TAB], new Set(['copilot.cloud.microsoft']));
      const worker = await startServiceWorker();

      worker.loaded(WORK_TAB);
      await settle();

      expect(page.injections).toEqual([]);
    });
  });

  describe('when the user grants or revokes a host', () => {
    it('gives the content script to the open tabs of the host granted, and to no other tab', async () => {
      const granted = new Set<string>();
      const page = browser([CLAUDE_TAB, COPILOT_COM_TAB, WORK_TAB, OTHER_SITE_TAB], granted);
      const worker = await startServiceWorker();

      granted.add('copilot.com');
      worker.granted();

      await vi.waitFor(() => { expect(page.injections).toEqual([COPILOT_COM_TAB.id]); });
      await settle();
      expect(page.injections).toEqual([COPILOT_COM_TAB.id]);
      // The grant was told before the injection, to tabs with no content script: the one injected
      // asks for it as it starts (GET_HOST_GRANT)
      expect(page.messages).toEqual([]);
    });

    it('tells the content script at a host revoked to stop, and gives none to the page reloaded there', async () => {
      const granted = new Set(['copilot.cloud.microsoft']);
      const page = browser([WORK_TAB, CLAUDE_TAB], granted);
      const worker = await startServiceWorker();
      worker.loaded(WORK_TAB);
      await vi.waitFor(() => { expect(page.injections).toEqual([WORK_TAB.id]); });

      granted.delete('copilot.cloud.microsoft');
      worker.revoked();
      await vi.waitFor(() => { expect(page.messages).toEqual([{ tabId: WORK_TAB.id, message: grantMessage(false) }]); });

      page.reload(WORK_TAB.id as number);
      worker.loaded(WORK_TAB);
      await settle();
      expect(page.injections).toEqual([WORK_TAB.id]);
    });

    it('starts the content script a revoke stopped again when the user grants the host again, without injecting a second one', async () => {
      const granted = new Set(['copilot.com']);
      const page = browser([COPILOT_COM_TAB], granted);
      const worker = await startServiceWorker();
      worker.loaded(COPILOT_COM_TAB);
      await vi.waitFor(() => { expect(page.injections).toEqual([COPILOT_COM_TAB.id]); });

      granted.delete('copilot.com');
      worker.revoked();
      await vi.waitFor(() => { expect(page.messages.map(({ message }) => message)).toEqual([grantMessage(false)]); });
      granted.add('copilot.com');
      worker.granted();

      await vi.waitFor(() => {
        expect(page.messages.map(({ message }) => message)).toEqual([grantMessage(false), grantMessage(true)]);
      });
      expect(page.injections).toEqual([COPILOT_COM_TAB.id]);
    });

    it('leaves a tab on the grant Chrome holds last, whatever order the passes would end in', async () => {
      const granted = new Set(['copilot.com']);
      const page = browser([COPILOT_COM_TAB], granted);
      const worker = await startServiceWorker();
      worker.loaded(COPILOT_COM_TAB);
      await vi.waitFor(() => { expect(page.injections).toEqual([COPILOT_COM_TAB.id]); });
      // The grant's pass read the host granted; the user revokes it while its message is on its way,
      // which takes long to arrive: the revoke's pass must not overtake it
      const deliver = vi.mocked(chrome.tabs.sendMessage).getMockImplementation();
      vi.mocked(chrome.tabs.sendMessage).mockImplementationOnce((async (...args: Parameters<typeof chrome.tabs.sendMessage>) => {
        granted.delete('copilot.com');
        worker.revoked();
        await new Promise((resolve) => { setTimeout(resolve, 40); });
        return deliver?.(...args);
      }) as never);

      worker.granted();

      await vi.waitFor(() => { expect(page.messages).toHaveLength(2); });
      expect(page.messages.map(({ message }) => message)).toEqual([grantMessage(true), grantMessage(false)]);
    });

    describe('a tab there that does not answer: a dialog holds its page', () => {
      afterEach(() => {
        vi.useRealTimers();
      });

      /** Both hosts granted, a content script in each tab, the page of `held` held. Fake timers from there */
      const withHeldTab = async (held: chrome.tabs.Tab, others: chrome.tabs.Tab[]) => {
        const granted = new Set(['copilot.com', 'copilot.cloud.microsoft']);
        const tabs = [held, ...others];
        const page = browser(tabs, granted);
        const worker = await startServiceWorker();
        tabs.forEach((tab) => { worker.loaded(tab); });
        await vi.waitFor(() => { expect(page.injections).toHaveLength(tabs.length); });
        const release = page.busy(held.id as number);
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const heardBy = (tab: chrome.tabs.Tab) => page.messages.filter(({ tabId }) => tabId === tab.id).map(({ message }) => message);
        return { granted, page, worker, release, heardBy };
      };
      const SECOND_TAB = { id: 25, url: 'https://copilot.com/chats/2', status: 'complete' } as chrome.tabs.Tab;

      it('holds back no other tab: a second one at the same host hears the revoke at once', async () => {
        const { granted, worker, heardBy } = await withHeldTab(COPILOT_COM_TAB, [SECOND_TAB]);

        granted.delete('copilot.com');
        worker.revoked();
        await vi.advanceTimersByTimeAsync(0);

        expect(heardBy(SECOND_TAB)).toEqual([grantMessage(false)]);
        expect(heardBy(COPILOT_COM_TAB)).toEqual([]);
      });

      it('holds back the next pass for as long as a page probe, no longer: the other host follows its revoke, then its grant', async () => {
        const { granted, worker, heardBy } = await withHeldTab(COPILOT_COM_TAB, [WORK_TAB]);

        granted.delete('copilot.cloud.microsoft');
        worker.revoked();
        await vi.advanceTimersByTimeAsync(0);
        expect(heardBy(WORK_TAB)).toEqual([grantMessage(false)]);

        granted.add('copilot.cloud.microsoft');
        worker.granted();
        await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS);

        expect(heardBy(WORK_TAB)).toEqual([grantMessage(false), grantMessage(true)]);
        expect(worker.Logger.warn).not.toHaveBeenCalled();
      });

      it.each([
        ['revoked then granted, on, with no second content script', [false, true]],
        ['revoked, granted, then revoked, off', [false, true, false]]
      ])('ends, once its dialog closes, on the grant Chrome holds then: %s', async (_name, changes) => {
        const { granted, page, worker, release, heardBy } = await withHeldTab(COPILOT_COM_TAB, []);
        for (const isGranted of changes) {
          if (isGranted) {
            granted.add('copilot.com');
            worker.granted();
          } else {
            granted.delete('copilot.com');
            worker.revoked();
          }
          await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS);
        }
        expect(heardBy(COPILOT_COM_TAB)).toEqual([]);

        release();
        await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS);

        expect(heardBy(COPILOT_COM_TAB)).toEqual(changes.map((isGranted) => grantMessage(isGranted)));
        expect(page.injections).toEqual([COPILOT_COM_TAB.id]);
      });

      it.each([
        ['the wait for the old page runs out', false],
        ['the old page goes', true]
      ])('revoked, then moved to a granted host, gets the content script there, though %s while the new page is busy as it loads', async (_name, oldPageGoes) => {
        const tab = { ...COPILOT_COM_TAB };
        const { granted, page, worker, release } = await withHeldTab(tab, []);
        granted.delete('copilot.com');
        worker.revoked();
        await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS / 2);

        tab.url = WORK_TAB.url;
        page.reload(COPILOT_COM_TAB.id as number);
        worker.loading(tab);
        const newPageReady = page.busy(COPILOT_COM_TAB.id as number);
        worker.loaded(tab);
        await vi.advanceTimersByTimeAsync(0);
        if (oldPageGoes) {
          release();
          await vi.advanceTimersByTimeAsync(0);
        } else {
          await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS / 2);
        }
        expect(page.injections).toEqual([COPILOT_COM_TAB.id]);

        newPageReady();
        await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS);

        expect(page.injections).toEqual([COPILOT_COM_TAB.id, COPILOT_COM_TAB.id]);
      });

      it('leaves no timer behind once the page has answered', async () => {
        const { granted, worker, release, heardBy } = await withHeldTab(COPILOT_COM_TAB, []);
        granted.delete('copilot.com');
        worker.revoked();
        await vi.advanceTimersByTimeAsync(0);
        expect(vi.getTimerCount()).toBe(1);

        release();
        await vi.advanceTimersByTimeAsync(0);

        expect(heardBy(COPILOT_COM_TAB)).toEqual([grantMessage(false)]);
        expect(vi.getTimerCount()).toBe(0);
      });
    });

    it('logs nothing for a tab with no content script to tell', async () => {
      const granted = new Set<string>();
      browser([COPILOT_COM_TAB, WORK_TAB], granted);
      const worker = await startServiceWorker();

      worker.revoked();
      await settle();

      expect(worker.Logger.warn).not.toHaveBeenCalled();
      expect(worker.Logger.error).not.toHaveBeenCalled();
    });
  });

  /** My-Prompt-Manager-1k9a: up to then the service worker followed the grants of the hosts to grant alone */
  describe('when the user grants or revokes a Custom site', () => {
    const SITE = 'custom-site.example';
    const HTTPS_TAB = { id: 31, url: `https://${SITE}/chat`, status: 'complete' } as chrome.tabs.Tab;
    const HTTP_TAB = { id: 32, url: `http://${SITE}:3000/chat`, status: 'complete' } as chrome.tabs.Tab;
    const HTTPS_ORIGIN = `https://${SITE}/*`;
    const HTTP_ORIGIN = `http://${SITE}/*`;
    /** With the element picked for its Prompts button */
    const STORED_SITE = { hostname: SITE, displayName: 'Team notes', enabled: true, dateAdded: 1, positioning: { mode: 'custom', selector: '#send', placement: 'before' } };
    const storeSite = async (site: Record<string, unknown> = STORED_SITE) => {
      const settings = { platformChoices: {}, customSites: [site], debugMode: false };
      await chrome.storage.local.set({ [SITE_SETTINGS_KEY]: settings });
      return settings;
    };
    const storedSettings = async () => (await chrome.storage.local.get(SITE_SETTINGS_KEY))[SITE_SETTINGS_KEY];
    const heardBy = (page: ReturnType<typeof browser>, tab: chrome.tabs.Tab) =>
      page.messages.filter(({ tabId }) => tabId === tab.id).map(({ message }) => message);

    /** How Chrome answers chrome.permissions.contains, for a test that answers late or not at all */
    const readsGrants = () => vi.mocked(chrome.permissions.contains).getMockImplementation() as unknown as (permissions: chrome.permissions.Permissions) => Promise<boolean>;

    /** The service worker, the site in the Site settings, and a content script in each tab */
    const withScriptIn = async (tabs: chrome.tabs.Tab[], grants: string[]) => {
      const granted = new Set(grants);
      const page = browser(tabs, granted);
      const worker = await startServiceWorker();
      tabs.forEach((tab) => { worker.loaded(tab); });
      await vi.waitFor(() => { expect(page.injections).toHaveLength(tabs.length); });
      return { granted, page, worker };
    };

    it('tells each open tab there to stop, and injects nothing in a page loaded there since', async () => {
      await storeSite();
      const second = { ...HTTPS_TAB, id: 33 };
      const { granted, page, worker } = await withScriptIn([HTTPS_TAB, second], [HTTPS_ORIGIN]);

      granted.delete(HTTPS_ORIGIN);
      worker.revoked();
      await vi.waitFor(() => {
        expect(page.messages).toEqual([
          { tabId: HTTPS_TAB.id, message: grantMessage(false) },
          { tabId: second.id, message: grantMessage(false) }
        ]);
      });

      page.reload(HTTPS_TAB.id as number);
      worker.loaded(HTTPS_TAB);
      await settle();
      expect(page.injections).toEqual([HTTPS_TAB.id, second.id]);
    });

    it('granted again, starts the content script a page kept, and injects one in a page loaded meanwhile, with no reload', async () => {
      await storeSite();
      const second = { ...HTTPS_TAB, id: 33 };
      const { granted, page, worker } = await withScriptIn([HTTPS_TAB, second], [HTTPS_ORIGIN]);
      granted.delete(HTTPS_ORIGIN);
      worker.revoked();
      page.reload(second.id);
      worker.loaded(second);
      await settle();

      granted.add(HTTPS_ORIGIN);
      worker.granted();

      await vi.waitFor(() => {
        expect(heardBy(page, HTTPS_TAB)).toEqual([grantMessage(false), grantMessage(true)]);
        expect(page.injections).toEqual([HTTPS_TAB.id, second.id, second.id]);
      });
    });

    it('follows a revoke the service worker, stopped since the page loaded, is started for', async () => {
      await storeSite();
      const { granted, page } = await withScriptIn([HTTPS_TAB], [HTTPS_ORIGIN]);

      granted.delete(HTTPS_ORIGIN);
      (await startServiceWorker()).revoked();

      await vi.waitFor(() => { expect(page.messages).toEqual([{ tabId: HTTPS_TAB.id, message: grantMessage(false) }]); });
    });

    it.each([
      ['http', HTTP_ORIGIN, [grantMessage(true)], [grantMessage(false)]],
      ['https', HTTPS_ORIGIN, [grantMessage(false)], [grantMessage(true)]]
    ])('granted over both schemes, then revoked over %s alone, stops its pages of that scheme and no other', async (_scheme, origin, toHttps, toHttp) => {
      await storeSite();
      const { granted, page, worker } = await withScriptIn([HTTPS_TAB, HTTP_TAB], [HTTPS_ORIGIN, HTTP_ORIGIN]);

      granted.delete(origin);
      worker.revoked();

      await vi.waitFor(() => { expect(page.messages).toHaveLength(2); });
      expect(heardBy(page, HTTPS_TAB)).toEqual(toHttps);
      expect(heardBy(page, HTTP_TAB)).toEqual(toHttp);
    });

    it('"On all sites" taken back at once: every page that ran by it stops, one granted on its own and a Platform\'s go on', async () => {
      await storeSite();
      const { granted, page, worker } = await withScriptIn([HTTPS_TAB, HTTP_TAB, COPILOT_COM_TAB, WORK_TAB, CLAUDE_TAB], [ALL_SITES, 'copilot.cloud.microsoft']);

      granted.delete(ALL_SITES);
      worker.revoked();

      await vi.waitFor(() => { expect(page.messages).toHaveLength(4); });
      for (const tab of [HTTPS_TAB, HTTP_TAB, COPILOT_COM_TAB]) {
        expect(heardBy(page, tab)).toEqual([grantMessage(false)]);
      }
      expect(heardBy(page, WORK_TAB)).toEqual([grantMessage(true)]);
      expect(heardBy(page, CLAUDE_TAB)).toEqual([]);
    });

    it.each([true, false])('leaves the site as stored, its switch (on: %s) and the element picked for its Prompts button, through a revoke and a grant', async (enabled) => {
      const settings = await storeSite({ ...STORED_SITE, enabled });
      const granted = new Set([HTTPS_ORIGIN]);
      browser([HTTPS_TAB], granted);
      const worker = await startServiceWorker();

      granted.delete(HTTPS_ORIGIN);
      worker.revoked();
      await settle();
      granted.add(HTTPS_ORIGIN);
      worker.granted();
      await settle();

      expect(await storedSettings()).toEqual(settings);
    });

    it('injects nothing as the site is granted again while its switch is off', async () => {
      await storeSite({ ...STORED_SITE, enabled: false });
      const granted = new Set<string>();
      const page = browser([HTTPS_TAB], granted);
      const worker = await startServiceWorker();

      granted.add(HTTPS_ORIGIN);
      worker.granted();
      await settle();

      expect(page.injections).toEqual([]);
    });

    it('granted while Memory Saver has a tab of the site discarded: logs nothing, and the page gets its content script as it loads', async () => {
      await storeSite();
      const tab: chrome.tabs.Tab = { ...HTTPS_TAB, status: 'unloaded', discarded: true };
      const page = browser([tab], new Set([HTTPS_ORIGIN]));
      const worker = await startServiceWorker();
      // Past the time a tab the extension cannot reach is taken for one an update left
      const started = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(started + 60_000);
      try {
        worker.granted();
        await settle();
        expect(worker.Logger.warn).not.toHaveBeenCalled();
        expect(page.injections).toEqual([]);

        tab.status = 'complete';
        worker.loaded(tab);
        await vi.waitFor(() => { expect(page.injections).toEqual([tab.id]); });
      } finally {
        clock.mockRestore();
      }
    });

    // Removed from Settings with its page open, then added again: Chrome grants it before it is saved, and
    // the content script the revoke stopped would have stayed off
    it('tells the page of a site removed from the Site settings too: its content script waits there for the site to be added again', async () => {
      await storeSite();
      const { granted, page, worker } = await withScriptIn([HTTPS_TAB], [HTTPS_ORIGIN]);
      granted.delete(HTTPS_ORIGIN);
      worker.revoked();
      await settle();
      await chrome.storage.local.set({ [SITE_SETTINGS_KEY]: { platformChoices: {}, customSites: [], debugMode: false } });

      granted.add(HTTPS_ORIGIN);
      worker.granted();

      await vi.waitFor(() => { expect(heardBy(page, HTTPS_TAB)).toEqual([grantMessage(false), grantMessage(true)]); });
    });

    it('adds nothing to a page whose load was under way as the site is revoked', async () => {
      await storeSite();
      const granted = new Set([HTTPS_ORIGIN]);
      const page = browser([HTTPS_TAB], granted);
      const worker = await startServiceWorker();
      const done = page.busy(HTTPS_TAB.id as number);
      worker.loaded(HTTPS_TAB);
      await vi.waitFor(() => { expect(chrome.scripting.executeScript).toHaveBeenCalled(); });

      granted.delete(HTTPS_ORIGIN);
      worker.revoked();
      done();
      await settle();

      expect(page.injections).toEqual([]);
    });

    it('leaves alone a tab that went to another site while Chrome answered: that page keeps its content script', async () => {
      await storeSite();
      const tab = { ...HTTPS_TAB };
      const { granted, page, worker } = await withScriptIn([tab], [HTTPS_ORIGIN, 'copilot.com']);
      const answer = readsGrants();
      vi.mocked(chrome.permissions.contains).mockImplementationOnce((async (permissions: chrome.permissions.Permissions) => {
        // Chrome answers for the page the tab leaves: the next one has loaded, and got its content script, by then
        const revoked = await answer(permissions);
        tab.url = COPILOT_COM_TAB.url;
        worker.loading(tab);
        return revoked;
      }) as never);

      granted.delete(HTTPS_ORIGIN);
      worker.revoked();
      await settle();

      expect(page.messages).toEqual([]);
    });

    it('a tab that moves to a granted page while Chrome answers on the one before: the injection of its new page goes on', async () => {
      await storeSite();
      const tab = { ...HTTPS_TAB };
      const { granted, page, worker } = await withScriptIn([tab], [HTTPS_ORIGIN, 'copilot.com']);
      const answer = readsGrants();
      let done = (): void => undefined;
      vi.mocked(chrome.scripting.executeScript).mockClear();
      vi.mocked(chrome.permissions.contains).mockImplementationOnce((async (permissions: chrome.permissions.Permissions) => {
        const revoked = await answer(permissions);
        // The next page has loaded by then, busy still: its injection is under way
        tab.url = COPILOT_COM_TAB.url;
        page.reload(tab.id as number);
        done = page.busy(tab.id as number);
        worker.loading(tab);
        worker.loaded(tab);
        await vi.waitFor(() => { expect(chrome.scripting.executeScript).toHaveBeenCalled(); });
        return revoked;
      }) as never);

      granted.delete(HTTPS_ORIGIN);
      worker.revoked();
      await vi.waitFor(() => { expect(chrome.scripting.executeScript).toHaveBeenCalled(); });
      await settle();
      done();

      await vi.waitFor(() => { expect(page.injections).toEqual([tab.id, tab.id]); });
      expect(page.messages).toEqual([]);
    });

    it('names the origin it tells of, port included, for the page the tab may have moved to by then', async () => {
      await storeSite();
      const { granted, worker } = await withScriptIn([HTTP_TAB], [HTTP_ORIGIN]);

      granted.delete(HTTP_ORIGIN);
      worker.revoked();
      await settle();

      expect(vi.mocked(chrome.tabs.sendMessage).mock.calls).toContainEqual([
        HTTP_TAB.id, { type: 'HOST_GRANT_CHANGED', origin: `http://${SITE}:3000`, granted: false }
      ]);
    });

    it('a tab that moves to a granted page as Chrome says where it is: that page takes no word on the one before, and its injection goes on', async () => {
      await storeSite();
      const tab = { ...HTTPS_TAB };
      const { granted, page, worker } = await withScriptIn([tab], [HTTPS_ORIGIN, 'copilot.com']);
      const attempts: Array<() => void> = [];
      vi.mocked(chrome.tabs.get).mockImplementationOnce((async () => {
        // Chrome's answer is of the page before; the next one has loaded by the time it is read, busy still
        const before = { ...tab };
        tab.url = COPILOT_COM_TAB.url;
        page.reload(tab.id as number);
        attempts.push(page.busy(tab.id as number));
        worker.loading(tab);
        worker.loaded(tab);
        await vi.waitFor(() => { expect(chrome.scripting.executeScript).toHaveBeenCalled(); });
        return before;
      }) as never);
      vi.mocked(chrome.scripting.executeScript).mockClear();

      granted.delete(HTTPS_ORIGIN);
      worker.revoked();
      await vi.waitFor(() => { expect(attempts).toHaveLength(1); });
      await settle();
      attempts[0]?.();

      await vi.waitFor(() => { expect(page.injections).toEqual([tab.id, tab.id]); });
      await settle();
      expect(page.injections).toEqual([tab.id, tab.id]);
      expect(page.messages).toEqual([]);
    });

    it('tells nothing to a tab whose grant Chrome could not read, and logs it: the other tabs follow', async () => {
      await storeSite();
      const { granted, page, worker } = await withScriptIn([HTTPS_TAB, COPILOT_COM_TAB], [HTTPS_ORIGIN, 'copilot.com']);
      const answer = readsGrants();
      vi.mocked(chrome.permissions.contains).mockImplementation((async (permissions: chrome.permissions.Permissions) => {
        if (permissions.origins?.[0] === HTTPS_ORIGIN) {
          throw new Error('unavailable');
        }
        return answer(permissions);
      }) as never);

      granted.clear();
      worker.revoked();

      await vi.waitFor(() => { expect(page.messages).toEqual([{ tabId: COPILOT_COM_TAB.id, message: grantMessage(false) }]); });
      expect(worker.Logger.warn).toHaveBeenCalledTimes(1);
    });

    it('asks Chrome nothing of the tab of a Platform\'s own host, nor of a page no site has, and tells them nothing', async () => {
      const others = ['https://claude.ai/new', 'https://copilot.microsoft.com/', 'https://m365.cloud.microsoft/chat', 'chrome://extensions/', 'file:///notes.html', undefined]
        .map((url, index) => ({ id: 40 + index, url, status: 'complete' }) as chrome.tabs.Tab);
      browser(others, new Set());
      const worker = await startServiceWorker();

      worker.granted();
      worker.revoked();
      await settle();

      expect(chrome.permissions.contains).not.toHaveBeenCalled();
      expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
      expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
    });
  });

  /**
   * Chrome never settles a script run in a tab at a host the user withheld, even once the host is
   * granted again: no wait on such a tab may hold back the message to its content script, the
   * passes after it, or a later injection in it. Fake timers: each step lands past the bound of a
   * page probe (PAGE_PROBE_TIMEOUT_MS), whatever the load of the machine.
   */
  describe('when the user withholds a host: a script run in its tabs never settles', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    /** The tab at copilot.cloud.microsoft, granted and with its content script */
    const withScriptAtWork = async (others: chrome.tabs.Tab[] = []) => {
      const granted = new Set(['copilot.cloud.microsoft', 'copilot.com']);
      const page = browser([WORK_TAB, ...others], granted);
      const worker = await startServiceWorker();
      worker.loaded(WORK_TAB);
      await vi.waitFor(() => { expect(page.injections).toEqual([WORK_TAB.id]); });
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      return { granted, page, worker };
    };
    const toWork = (page: ReturnType<typeof browser>) =>
      page.messages.filter(({ tabId }) => tabId === WORK_TAB.id).map(({ message }) => message);

    it('tells the content script there to stop at once', async () => {
      const { page, worker } = await withScriptAtWork();

      page.withhold('copilot.cloud.microsoft', WORK_TAB.id as number);
      worker.revoked();

      await vi.waitFor(() => { expect(toWork(page)).toEqual([grantMessage(false)]); });
    });

    it('holds back no later pass: the grants and revokes after it reach every tab, in order', async () => {
      const { granted, page, worker } = await withScriptAtWork([COPILOT_COM_TAB]);
      worker.loaded(COPILOT_COM_TAB);
      await vi.waitFor(() => { expect(page.injections).toEqual([WORK_TAB.id, COPILOT_COM_TAB.id]); });

      const toCopilotCom = () => page.messages.filter(({ tabId }) => tabId === COPILOT_COM_TAB.id).map(({ message }) => message);

      page.withhold('copilot.cloud.microsoft', WORK_TAB.id as number);
      worker.revoked();
      await vi.waitFor(() => { expect(toCopilotCom()).toEqual([grantMessage(true)]); });
      // Granted again: its tab still never settles a script, and the pass tries to inject there
      granted.add('copilot.cloud.microsoft');
      worker.granted();
      await vi.waitFor(() => { expect(toCopilotCom()).toEqual([grantMessage(true), grantMessage(true)]); });
      granted.delete('copilot.com');
      worker.revoked();

      await vi.waitFor(() => {
        expect(toCopilotCom()).toEqual([grantMessage(true), grantMessage(true), grantMessage(false)]);
        expect(toWork(page)).toEqual([grantMessage(false), grantMessage(true), grantMessage(true)]);
      });
    });

    it('holds back no later injection in the tab: once its page reloads, it gets the content script again', async () => {
      const { granted, page, worker } = await withScriptAtWork();
      page.withhold('copilot.cloud.microsoft', WORK_TAB.id as number);
      worker.revoked();
      await vi.waitFor(() => { expect(toWork(page)).toEqual([grantMessage(false)]); });
      // Granted again: the pass tries to inject, and Chrome never settles its access test
      granted.add('copilot.cloud.microsoft');
      worker.granted();
      await vi.waitFor(() => { expect(toWork(page)).toEqual([grantMessage(false), grantMessage(true)]); });
      await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS);

      page.reload(WORK_TAB.id as number);
      worker.loaded(WORK_TAB);

      await vi.waitFor(() => { expect(page.injections).toEqual([WORK_TAB.id, WORK_TAB.id]); });
    });

    it('holds back no later injection in the tab when its page loaded as the user withheld its host: the revoke forgets the check under way', async () => {
      const { granted, page, worker } = await withScriptAtWork();
      // The page reports a load before Chrome tells the service worker of the withhold: the check of
      // its content script (the marker) never settles
      page.withhold('copilot.cloud.microsoft', WORK_TAB.id as number);
      worker.loaded(WORK_TAB);
      worker.revoked();
      await vi.waitFor(() => { expect(toWork(page)).toEqual([grantMessage(false)]); });
      await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS);

      granted.add('copilot.cloud.microsoft');
      page.reload(WORK_TAB.id as number);
      worker.loaded(WORK_TAB);

      await vi.waitFor(() => { expect(page.injections).toEqual([WORK_TAB.id, WORK_TAB.id]); });
    });

    it('a check the revoke forgot leaves, as it ends, the attempt of the grant since under way: one content script', async () => {
      const page = browser([COPILOT_COM_TAB], new Set(['copilot.com']));
      const worker = await startServiceWorker();
      const granted = new Set(['copilot.com']);
      vi.mocked(chrome.permissions.contains).mockImplementation((async ({ origins }: chrome.permissions.Permissions) =>
        granted.has(new URL((origins?.[0] ?? '').replace('/*', '/')).hostname)) as never);
      const firstDone = page.busy(COPILOT_COM_TAB.id as number);
      worker.loaded(COPILOT_COM_TAB);
      await vi.waitFor(() => { expect(chrome.scripting.executeScript).toHaveBeenCalled(); });

      granted.clear();
      worker.revoked();
      await settle();
      const secondDone = page.busy(COPILOT_COM_TAB.id as number);
      granted.add('copilot.com');
      worker.granted();
      await vi.waitFor(() => { expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(2); });
      // The first check ends with the grant's own attempt under way
      firstDone();
      await settle();
      expect(page.injections).toEqual([]);
      secondDone();

      await vi.waitFor(() => { expect(page.injections).toEqual([COPILOT_COM_TAB.id]); });
      await settle();
      expect(page.injections).toEqual([COPILOT_COM_TAB.id]);
    });

    it('answers the Element picker started in such a tab with an error, rather than never', async () => {
      const { granted, page, worker } = await withScriptAtWork();
      Object.assign(getChromeMock().tabs, { update: vi.fn().mockResolvedValue(WORK_TAB) });
      page.withhold('copilot.cloud.microsoft', WORK_TAB.id as number);
      granted.add('copilot.cloud.microsoft');

      const answer: { response?: unknown } = {};
      void worker.ask({ type: 'START_ELEMENT_PICKER', data: { tabId: WORK_TAB.id } }, {}).then((response) => { answer.response = response; });
      // Waited for as a page busy as it loads would be, then given up on
      await vi.advanceTimersByTimeAsync(worker.PICKER_PAGE_WAIT_MS - 1_000);
      expect(answer.response).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1_000);

      // The tab counts as one no script reaches: a reload of its page lets the extension in again
      await vi.waitFor(() => { expect(answer.response).toEqual({ success: false, error: expect.stringMatching(/refresh/) }); });
    });
  });

  /**
   * Chrome gives a tab `loading` again while its page loads a frame it added after its load event, and
   * tells chrome.tabs.onUpdated nothing as that starts nor ends. A service worker that starts late looks
   * at the tab in that time: a page refused then never got its Prompts button.
   */
  describe('a tab Chrome calls loading as the service worker looks at it', () => {
    const CUSTOM_TAB = { id: 25, url: 'https://custom-site.example/', status: 'complete' } as chrome.tabs.Tab;

    beforeEach(async () => {
      await chrome.storage.local.set({
        [SITE_SETTINGS_KEY]: { platformChoices: {}, customSites: [{ hostname: 'custom-site.example', displayName: 'Team notes', enabled: true, dateAdded: 1 }] }
      });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    /** The service worker, and the page of `loaded` in the state given: Chrome told of its load, then its tab changed */
    const lookedAt = async (loaded: chrome.tabs.Tab, now: Partial<chrome.tabs.Tab>, granted = [new URL(loaded.url as string).hostname]) => {
      const tab = { ...loaded, ...now };
      const page = browser([tab], new Set(granted));
      const worker = await startServiceWorker();
      return { tab, page, worker };
    };

    it.each([COPILOT_COM_TAB, WORK_TAB, CUSTOM_TAB])('gives the content script to the page at $url that loads a frame it added, once', async (loaded) => {
      const { tab, page, worker } = await lookedAt(loaded, { status: 'loading' });

      worker.loaded(loaded);
      await vi.waitFor(() => { expect(page.injections).toEqual([loaded.id]); });

      // Its frame done, a later look finds the content script there
      tab.status = 'complete';
      worker.granted();
      await settle();
      expect(page.injections).toEqual([loaded.id]);
    });

    it.each([COPILOT_COM_TAB, WORK_TAB, CUSTOM_TAB])('runs no script in the page at $url while the tab leaves it, and gives the next page one content script', async (loaded) => {
      const { tab, page, worker } = await lookedAt(loaded, { status: 'loading', pendingUrl: `${loaded.url as string}?next` });

      worker.loaded(loaded);
      await settle();
      expect(chrome.scripting.executeScript).not.toHaveBeenCalled();

      Object.assign(tab, { status: 'loading', url: `${loaded.url as string}?next`, pendingUrl: undefined });
      worker.loading(tab);
      tab.status = 'complete';
      worker.loaded(tab);
      await vi.waitFor(() => { expect(page.injections).toEqual([loaded.id]); });
      await settle();
      expect(page.injections).toEqual([loaded.id]);
    });

    it('adds nothing to the next page when Chrome has not granted its host', async () => {
      const { tab, page, worker } = await lookedAt(COPILOT_COM_TAB, { status: 'loading', pendingUrl: 'https://copilot.cloud.microsoft/' }, ['copilot.com']);
      worker.loaded(COPILOT_COM_TAB);
      await settle();

      Object.assign(tab, { status: 'complete', url: 'https://copilot.cloud.microsoft/', pendingUrl: undefined });
      worker.loaded(tab);
      await settle();

      expect(page.injections).toEqual([]);
      expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
    });

    it('runs no script in a tab Memory Saver discarded', async () => {
      const { worker } = await lookedAt(COPILOT_COM_TAB, { status: 'unloaded', discarded: true });

      worker.granted();
      await settle();

      expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
    });

    it.each([COPILOT_COM_TAB, CUSTOM_TAB])('waits past the bound of a probe for the page at $url, and gives it one content script', async (loaded) => {
      const { tab, page, worker } = await lookedAt(loaded, { status: 'loading' });
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const ready = page.busy(loaded.id as number);

      worker.loaded(loaded);
      await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS * 2);
      expect(page.injections).toEqual([]);
      tab.status = 'complete';
      worker.loaded(tab);
      ready();

      await vi.waitFor(() => { expect(page.injections).toEqual([loaded.id]); });
      await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS * 2);
      expect(page.injections).toEqual([loaded.id]);
    });

    it('starts nothing from the late answer of a page the tab is leaving by then', async () => {
      const { tab, page, worker } = await lookedAt(COPILOT_COM_TAB, { status: 'loading' });
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const ready = page.busy(COPILOT_COM_TAB.id as number);
      worker.loaded(COPILOT_COM_TAB);
      await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS * 2);

      tab.pendingUrl = 'https://copilot.com/next';
      ready();
      await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS * 2);

      expect(page.injections).toEqual([]);
    });

    describe('the Element picker started there', () => {
      const pickAt = async (now: Partial<chrome.tabs.Tab>) => {
        const { tab, page, worker } = await lookedAt(CUSTOM_TAB, now);
        Object.assign(getChromeMock().tabs, { update: vi.fn().mockResolvedValue(tab) });
        return { page, response: await worker.ask({ type: 'START_ELEMENT_PICKER', data: { tabId: CUSTOM_TAB.id } }, {}) };
      };

      it('starts on a page that loads a frame it added, given its content script first', async () => {
        const { page, response } = await pickAt({ status: 'loading' });

        expect(response).toEqual({ success: true, tabId: CUSTOM_TAB.id });
        expect(page.injections).toEqual([CUSTOM_TAB.id]);
      });

      it('is refused on a page the tab is leaving, which gets nothing', async () => {
        const { page, response } = await pickAt({ status: 'loading', pendingUrl: 'https://custom-site.example/next' });

        expect(response).toMatchObject({ success: false });
        expect(page.injections).toEqual([]);
      });
    });
  });

  /**
   * A page busy as it loads (a long task) runs a script of the extension only once it is done, past
   * the bound of a page probe (PAGE_PROBE_TIMEOUT_MS): it gets the content script then, as it did
   * before the bound, and the Element picker starts there (review round 1 of tickets
   * My-Prompt-Manager-1c88 and My-Prompt-Manager-j74b: a page busy 3.5 s got no Prompts button).
   */
  describe('a page busy as it loads, past the bound of a page probe', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const CUSTOM_TAB = { id: 25, url: 'https://custom-site.example/', status: 'complete' } as chrome.tabs.Tab;

    /** The service worker, with the page of `tab` busy as it loads */
    const busyAt = async (tab: chrome.tabs.Tab, granted: string[]) => {
      const page = browser([tab], new Set(granted));
      const worker = await startServiceWorker();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const done = page.busy(tab.id as number);
      return { page, worker, done };
    };

    it.each([COPILOT_COM_TAB, WORK_TAB])('gets the content script at $url once it is done, at its first load', async (tab) => {
      const { page, worker, done } = await busyAt(tab, [new URL(tab.url as string).hostname]);

      worker.loaded(tab);
      await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS * 2);
      expect(page.injections).toEqual([]);
      done();

      await vi.waitFor(() => { expect(page.injections).toEqual([tab.id]); });
    });

    it('gets the content script on a Custom site once it is done', async () => {
      await chrome.storage.local.set({
        [SITE_SETTINGS_KEY]: { platformChoices: {}, customSites: [{ hostname: 'custom-site.example', displayName: 'Probe', enabled: true, dateAdded: 1 }] }
      });
      const { page, worker, done } = await busyAt(CUSTOM_TAB, ['custom-site.example']);

      worker.loaded(CUSTOM_TAB);
      await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS * 2);
      expect(page.injections).toEqual([]);
      done();

      await vi.waitFor(() => { expect(page.injections).toEqual([CUSTOM_TAB.id]); });
    });

    it('gets one content script, whatever loads and grants came while it was busy', async () => {
      const { page, worker, done } = await busyAt(COPILOT_COM_TAB, ['copilot.com']);

      worker.loaded(COPILOT_COM_TAB);
      await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS * 2);
      // Each one ends past the bound, and holds back none after it
      worker.loaded(COPILOT_COM_TAB);
      worker.granted();
      await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS * 2);
      expect(page.injections).toEqual([]);
      done();

      await vi.waitFor(() => { expect(page.injections).toEqual([COPILOT_COM_TAB.id]); });
      await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS * 2);
      expect(page.injections).toEqual([COPILOT_COM_TAB.id]);
    });

    // Its probes answered, only the Element picker gives the content script itself a time
    it('waits as long as it takes for a page held at the content script itself, and logs nothing', async () => {
      const { page, worker, done } = await busyAt(COPILOT_COM_TAB, ['copilot.com']);
      done();
      const runScript = vi.mocked(chrome.scripting.executeScript).getMockImplementation() as (injection: { files?: string[] }) => Promise<unknown>;
      let free = (): void => undefined;
      vi.mocked(chrome.scripting.executeScript).mockImplementation((async (injection: { files?: string[] }) => {
        if (injection.files) {
          await new Promise<void>((resolve) => { free = resolve; });
        }
        return runScript(injection);
      }) as never);

      // Past the first seconds of the service worker, when a tab that refuses its script is logged by none
      const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_000);
      onTestFinished(() => { now.mockRestore(); });

      worker.loaded(COPILOT_COM_TAB);
      await vi.advanceTimersByTimeAsync(worker.PICKER_PAGE_WAIT_MS * 2);
      expect(page.injections).toEqual([]);
      free();

      await vi.waitFor(() => { expect(page.injections).toEqual([COPILOT_COM_TAB.id]); });
      expect(worker.Logger.warn).not.toHaveBeenCalled();
      expect(worker.Logger.error).not.toHaveBeenCalled();
    });

    it('starts nothing from the answer of a page the tab left: the next page loads on its own', async () => {
      const { page, worker, done } = await busyAt(COPILOT_COM_TAB, ['copilot.com']);
      worker.loaded(COPILOT_COM_TAB);
      await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS * 2);

      worker.loading(COPILOT_COM_TAB);
      done();
      await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS * 2);
      expect(page.injections).toEqual([]);

      worker.loaded(COPILOT_COM_TAB);
      await vi.waitFor(() => { expect(page.injections).toEqual([COPILOT_COM_TAB.id]); });
    });

    it('starts nothing once the host is revoked meanwhile', async () => {
      const granted = new Set(['copilot.com']);
      const page = browser([COPILOT_COM_TAB], granted);
      const worker = await startServiceWorker();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const done = page.busy(COPILOT_COM_TAB.id as number);
      worker.loaded(COPILOT_COM_TAB);
      await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS * 2);

      granted.delete('copilot.com');
      worker.revoked();
      done();
      await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS * 2);

      expect(page.injections).toEqual([]);
    });

    describe('the Element picker started there', () => {
      /** A page at copilot.cloud.microsoft with its content script, then busy */
      const pickerOnBusyPage = async (named: { pickId?: string } = {}) => {
        const page = browser([WORK_TAB], new Set(['copilot.cloud.microsoft']));
        const worker = await startServiceWorker();
        worker.loaded(WORK_TAB);
        await vi.waitFor(() => { expect(page.injections).toEqual([WORK_TAB.id]); });
        Object.assign(getChromeMock().tabs, { update: vi.fn().mockResolvedValue(WORK_TAB) });
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const done = page.busy(WORK_TAB.id as number);
        const answer: { response?: unknown } = {};
        void worker.ask({ type: 'START_ELEMENT_PICKER', data: { tabId: WORK_TAB.id, ...named } }, {}).then((response) => { answer.response = response; });
        return { page, worker, done, answer };
      };

      it('starts once the page is done, rather than asking for a refresh', async () => {
        const { page, worker, done, answer } = await pickerOnBusyPage();
        await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS * 2);
        expect(answer.response).toBeUndefined();

        done();

        await vi.waitFor(() => { expect(answer.response).toEqual({ success: true, tabId: WORK_TAB.id }); });
        // The content script it had: none injected again
        expect(page.injections).toEqual([WORK_TAB.id]);
      });

      // The form that asked given up, or Settings left (My-Prompt-Manager-nzbl): no error, and at once,
      // not once the page answers nor after PICKER_PAGE_WAIT_MS
      it('is answered within 100 ms when the page that asked gives its pick up, and never starts', async () => {
        const { worker, done, answer } = await pickerOnBusyPage({ pickId: 'the-pick' });
        await vi.advanceTimersByTimeAsync(300);
        expect(answer.response).toBeUndefined();

        void worker.ask({ type: 'STOP_ELEMENT_PICKER', data: { pickId: 'the-pick' } }, {});
        await vi.advanceTimersByTimeAsync(100);

        expect(answer.response).toEqual({ success: true, tabId: WORK_TAB.id });
        done();
        await vi.advanceTimersByTimeAsync(1_000);
        expect(vi.mocked(chrome.tabs.sendMessage).mock.calls.map(([, message]) => (message as { type?: string }).type)).not.toContain('ACTIVATE_ELEMENT_PICKER');
      });

      it('is answered as stopped when the user stops it while it waits', async () => {
        const { worker, answer } = await pickerOnBusyPage();
        await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS * 2);

        void worker.ask({ type: 'STOP_ELEMENT_PICKER' }, {});
        await vi.advanceTimersByTimeAsync(1_000);

        expect(answer.response).toEqual({ success: false, error: 'The element picker was stopped' });
      });
    });

    // The start runs several scripts in the page, one after the other: free for one, a page can be held at the
    // next (CodeRabbit on PR #952, My-Prompt-Manager-jkgw)
    describe('the Element picker started there, the page free for a moment then held again', () => {
      /**
       * The picker started in a page granted, which is held once it has run `scripts` scripts of the start. A site
       * being added has no content script yet; `withScript`: one a service worker Chrome stopped since gave it
       */
      const pickerOnPageHeldAfter = async (scripts: number, { withScript = false, ...named }: { withScript?: boolean; pickId?: string } = {}) => {
        const tabs = [CUSTOM_TAB];
        const granted = new Set(['custom-site.example']);
        const page = browser(tabs, granted);
        Object.assign(getChromeMock().tabs, { update: vi.fn().mockResolvedValue(CUSTOM_TAB) });
        if (withScript) {
          await (await startServiceWorker()).ask({ type: 'START_ELEMENT_PICKER', data: { tabId: CUSTOM_TAB.id } }, {});
          expect(page.injections).toEqual([CUSTOM_TAB.id]);
        }
        const worker = await startServiceWorker();
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const runScript = vi.mocked(chrome.scripting.executeScript).getMockImplementation() as (injection: unknown) => Promise<unknown>;
        let free = (): void => undefined;
        let ran = 0;
        vi.mocked(chrome.scripting.executeScript).mockImplementation((async (injection: unknown) => {
          const result = await runScript(injection);
          ran += 1;
          if (ran === scripts) {
            free = page.busy(CUSTOM_TAB.id as number);
          }
          return result;
        }) as never);
        const activations = () => vi.mocked(chrome.tabs.sendMessage).mock.calls.filter(([, message]) => (message as { type?: string }).type === 'ACTIVATE_ELEMENT_PICKER').length;
        const activatedBefore = activations();
        const answer: { response?: unknown } = {};
        void worker.ask({ type: 'START_ELEMENT_PICKER', data: { tabId: CUSTOM_TAB.id, ...named } }, {}).then((response) => { answer.response = response; });
        await vi.advanceTimersByTimeAsync(0);
        expect(ran).toBe(scripts);
        return { tabs, granted, page, worker, answer, free: () => { free(); }, activated: () => activations() - activatedBefore };
      };

      it.each([
        ['its content script there', 1, { withScript: true }],
        ['no content script yet, held at the first look for it', 1, {}],
        ['no content script yet, held as its injection starts', 2, {}],
        ['no content script yet, held at the second look for it', 3, {}],
        ['no content script yet, held at the content script itself', 4, {}]
      ])('starts once the page is free, rather than asking for a refresh: %s', async (_case, scripts, options) => {
        const { page, worker, answer, free, activated } = await pickerOnPageHeldAfter(scripts, options);
        await vi.advanceTimersByTimeAsync(worker.PICKER_PAGE_WAIT_MS - 1_000);
        expect(answer.response).toBeUndefined();

        free();

        await vi.waitFor(() => { expect(answer.response).toEqual({ success: true, tabId: CUSTOM_TAB.id }); });
        expect(activated()).toBe(1);
        expect(page.injections).toEqual([CUSTOM_TAB.id]);
      });

      it.each([
        ['at the first look for its content script', 1],
        ['as its injection starts', 2],
        ['at the second look for it', 3],
        ['at the content script itself', 4]
      ])('asks for a refresh of a page that stays held %s, and never starts', async (_step, scripts) => {
        const { worker, answer, free, activated } = await pickerOnPageHeldAfter(scripts);

        await vi.advanceTimersByTimeAsync(worker.PICKER_PAGE_WAIT_MS * 2);

        await vi.waitFor(() => { expect(answer.response).toEqual({ success: false, error: expect.stringMatching(/refresh/) }); });
        free();
        await vi.advanceTimersByTimeAsync(1_000);
        expect(activated()).toBe(0);
      });

      it('never starts once the page that asked gives its pick up meanwhile, which answers no failure', async () => {
        const { worker, answer, free, activated } = await pickerOnPageHeldAfter(1, { pickId: 'the-pick' });
        await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS * 3);

        void worker.ask({ type: 'STOP_ELEMENT_PICKER', data: { pickId: 'the-pick' } }, {});
        free();

        await vi.waitFor(() => { expect(answer.response).toEqual({ success: true, tabId: CUSTOM_TAB.id }); });
        await vi.advanceTimersByTimeAsync(1_000);
        expect(activated()).toBe(0);
      });

      // Its script then fails for that very reason: the user's own stop, which the form shows no error for
      it.each([
        ['the user takes the access to the page back', 'its content script there', { withScript: true }],
        ['the user takes the access to the page back', 'no content script yet', {}],
        ['the user closes the tab', 'its content script there', { withScript: true }],
        ['the user closes the tab', 'no content script yet', {}]
      ])('answers no failure when %s meanwhile (%s), and tells the page that asked its pick ended', async (stop, _script, options) => {
        const { tabs, granted, worker, answer, free, activated } = await pickerOnPageHeldAfter(1, { pickId: 'the-pick', ...options });
        await vi.advanceTimersByTimeAsync(worker.PAGE_PROBE_TIMEOUT_MS * 2);
        expect(answer.response).toBeUndefined();

        if (stop === 'the user closes the tab') {
          tabs.length = 0;
          worker.closed(CUSTOM_TAB);
        } else {
          granted.clear();
          worker.revoked();
        }
        await vi.advanceTimersByTimeAsync(0);
        free();

        await vi.waitFor(() => { expect(answer.response).toEqual({ success: true, tabId: CUSTOM_TAB.id }); });
        expect(vi.mocked(chrome.runtime.sendMessage).mock.calls.map(([message]) => message)).toEqual([{ type: 'ELEMENT_PICKER_CANCELLED', data: { tabId: CUSTOM_TAB.id, pickId: 'the-pick' } }]);
        expect(activated()).toBe(0);
      });
    });
  });

  describe('a content script that asks, as it starts, whether its host is granted', () => {
    it.each([
      [true, new Set(['copilot.com'])],
      [false, new Set<string>()]
    ])('is answered granted: %s for the host of its own tab', async (granted, hosts) => {
      browser([COPILOT_COM_TAB], hosts);
      const worker = await startServiceWorker();

      expect(await worker.ask({ type: 'GET_HOST_GRANT' }, { tab: COPILOT_COM_TAB })).toEqual({ granted });
    });

    // My-Prompt-Manager-1k9a: by the page's own scheme, as the service worker injects (My-Prompt-Manager-qsy6)
    it.each([
      ['https://custom-site.example/chat', true],
      ['http://custom-site.example:3000/chat', false]
    ])('is answered at %s, a Custom site granted over https alone: %s', async (url, granted) => {
      const tab = { id: 31, url } as chrome.tabs.Tab;
      browser([tab], new Set(['https://custom-site.example/*']));
      const worker = await startServiceWorker();

      expect(await worker.ask({ type: 'GET_HOST_GRANT' }, { tab })).toEqual({ granted });
    });

    it('is answered for its tab, never for a host the message names', async () => {
      browser([CLAUDE_TAB], new Set(['copilot.com']));
      const worker = await startServiceWorker();

      expect(await worker.ask({ type: 'GET_HOST_GRANT', data: { hostname: 'copilot.com' } }, { tab: CLAUDE_TAB }))
        .toEqual({ error: expect.any(String) });
      expect(await worker.ask({ type: 'GET_HOST_GRANT' }, {})).toEqual({ error: expect.any(String) });
    });
  });

  describe('on an update of the extension', () => {
    const UPDATE = { reason: 'update', previousVersion: '2.0.0' } as chrome.runtime.InstalledDetails;

    it('gives the content script again to the tabs of a granted host, and leaves out, with no warning, those of a host not granted', async () => {
      const page = browser([CLAUDE_TAB, COPILOT_COM_TAB, WORK_TAB], new Set(['copilot.cloud.microsoft']));
      const worker = await startServiceWorker();

      worker.installed(UPDATE);

      await vi.waitFor(() => { expect(page.injections).toEqual([CLAUDE_TAB.id, WORK_TAB.id]); });
      await settle();
      expect(page.injections).toEqual([CLAUDE_TAB.id, WORK_TAB.id]);
      expect(worker.Logger.warn).not.toHaveBeenCalled();
    });
  });
});
