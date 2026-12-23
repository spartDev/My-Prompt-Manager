/**
 * The click on the toolbar icon in side panel mode (My-Prompt-Manager-qsy6): it adds the content script
 * only where a page load does, that is in a page whose own origin Chrome granted, scheme included, and
 * whose site is on. On the http page of a Custom site that is on and that Chrome did not grant over http,
 * it leaves the side panel it opens a word on how to give access; anywhere else it says nothing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SITE_SETTINGS_KEY } from '../../services/siteSettings';
import { getChromeMock } from '../../test/mocks';

vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn()
}));

type ClickListener = (tab: chrome.tabs.Tab) => void;
type MessageListener = (message: unknown, sender: chrome.runtime.MessageSender, sendResponse: (response: unknown) => void) => boolean;

const WINDOW = 7;
const tabAt = (id: number, url: string): chrome.tabs.Tab => ({ id, url, status: 'complete', windowId: WINDOW }) as chrome.tabs.Tab;

const CHATGPT = tabAt(1, 'https://chatgpt.com/');
const CLAUDE = tabAt(2, 'https://claude.ai/new');
const SITE_HTTPS = tabAt(3, 'https://chat.example.com/thread');
const SITE_HTTP = tabAt(4, 'http://chat.example.com:3000/thread');
const OTHER_HTTP = tabAt(5, 'http://other.example.com/');
const BROWSER_PAGE = tabAt(6, 'chrome://newtab/');

const HTTPS_GRANT = 'https://chat.example.com/*';
const HTTP_GRANT = 'http://chat.example.com/*';

const customSite = (enabled: boolean) => ({ hostname: 'chat.example.com', displayName: 'Example chat', enabled, dateAdded: 1 });

const storeSiteSettings = (settings: { platformChoices?: Record<string, boolean>; customSites?: unknown[] }): Promise<void> =>
  chrome.storage.local.set({ [SITE_SETTINGS_KEY]: { platformChoices: {}, customSites: [], ...settings } });

/** What the side panel of the window finds waiting, taken once */
const takeNotice = async (): Promise<boolean> => {
  const { takeSiteAccessNotice } = await import('../../services/siteAccessNotice');
  return takeSiteAccessNotice();
};

describe('background: a click on the toolbar icon', () => {
  let granted: Set<string>;
  /** The tabs that hold the content script, in the order they got it */
  let scripted: number[];
  let Logger: typeof import('../../utils/logger');
  let click: ClickListener;
  let onMessage: MessageListener;

  beforeEach(async () => {
    const mock = getChromeMock();
    const tabs = [CHATGPT, CLAUDE, SITE_HTTPS, SITE_HTTP, OTHER_HTTP, BROWSER_PAGE];
    granted = new Set(['https://chatgpt.com/*', 'https://claude.ai/*']);
    scripted = [];
    vi.mocked(chrome.permissions.contains).mockImplementation((async ({ origins = [] }: chrome.permissions.Permissions) =>
      origins.every((origin) => granted.has(origin))) as never);
    vi.mocked(chrome.tabs.get).mockImplementation((async (tabId: number) => tabs.find(({ id }) => id === tabId)) as never);
    // Chrome lets every script in, as activeTab did in 2.0.1: what keeps one out is the extension's own check
    vi.mocked(chrome.scripting.executeScript).mockImplementation((async (injection: { target: { tabId: number }; files?: string[] }) => {
      const { tabId } = injection.target;
      if (injection.files) {
        scripted.push(tabId);
        return [{ result: undefined }];
      }
      return [{ result: { isInjected: scripted.includes(tabId), orphanedElements: 0 } }];
    }) as never);
    Object.assign(chrome, { sidePanel: { open: vi.fn().mockResolvedValue(undefined) } });
    Object.assign(chrome.windows, { getCurrent: vi.fn().mockResolvedValue({ id: WINDOW }) });
    Object.assign(chrome.tabs, { update: vi.fn().mockResolvedValue(undefined) });

    vi.resetModules();
    const addClick = vi.mocked(mock.action.onClicked.addListener);
    const addMessage = vi.mocked(mock.runtime.onMessage.addListener);
    addClick.mockClear();
    addMessage.mockClear();
    await import('../background');
    Logger = await import('../../utils/logger');
    const clickListeners = addClick.mock.calls.map(([listener]) => listener as ClickListener);
    click = (tab) => {
      for (const listener of clickListeners) {
        listener(tab);
      }
    };
    onMessage = addMessage.mock.calls[0]?.[0] as MessageListener;
  });

  /** Clicks in the tab, then in ChatGPT's, on and granted: once that one has its script, the first click has ended */
  const clickAndWait = async (tab: chrome.tabs.Tab): Promise<void> => {
    click(tab);
    click(CHATGPT);
    await vi.waitFor(() => { expect(scripted).toContain(CHATGPT.id); });
    await new Promise((resolve) => setTimeout(resolve, 20));
  };

  describe('adds the content script', () => {
    it('to a page of a Platform that is on', async () => {
      click(CLAUDE);
      await vi.waitFor(() => { expect(scripted).toEqual([CLAUDE.id]); });
    });

    it.each([
      ['https', SITE_HTTPS, HTTPS_GRANT],
      ['http', SITE_HTTP, HTTP_GRANT]
    ] as const)('to the %s page of a Custom site that is on, granted over that scheme alone, whatever its port', async (_scheme, tab, grant) => {
      granted.add(grant);
      await storeSiteSettings({ customSites: [customSite(true)] });

      click(tab);

      await vi.waitFor(() => { expect(scripted).toEqual([tab.id]); });
      expect(await takeNotice()).toBe(false);
    });
  });

  describe('adds nothing', () => {
    it('to a page of a Custom site turned off, though Chrome granted it', async () => {
      granted.add(HTTPS_GRANT);
      await storeSiteSettings({ customSites: [customSite(false)] });

      await clickAndWait(SITE_HTTPS);

      expect(scripted).toEqual([CHATGPT.id]);
    });

    it('to a page of a Custom site removed, which keeps its grant in Chrome', async () => {
      granted.add(HTTPS_GRANT);

      await clickAndWait(SITE_HTTPS);

      expect(scripted).toEqual([CHATGPT.id]);
    });

    it('to a page of a Platform turned off', async () => {
      await storeSiteSettings({ platformChoices: { 'claude.ai': false } });

      await clickAndWait(CLAUDE);

      expect(scripted).toEqual([CHATGPT.id]);
    });

    it('to the http page of a site granted over https alone: Chrome is asked for the origin of the page, and no other', async () => {
      granted.add(HTTPS_GRANT);
      await storeSiteSettings({ customSites: [customSite(true)] });

      await clickAndWait(SITE_HTTP);

      expect(scripted).toEqual([CHATGPT.id]);
      const asked = vi.mocked(chrome.permissions.contains).mock.calls.flatMap(([permissions]) => (permissions as chrome.permissions.Permissions).origins ?? []);
      expect(asked).toContain(HTTP_GRANT);
      expect(asked).not.toContain(HTTPS_GRANT);
      // An ordinary event, not a fault: nothing in the log
      expect(Logger.warn).not.toHaveBeenCalled();
      expect(Logger.error).not.toHaveBeenCalled();
    });
  });

  // The click is what opens the side panel, so it comes before the switch: the script it added, idle, was
  // what started on the page once the site was turned on
  describe('in a tab whose site is off, the site then turned on', () => {
    it.each([
      ['a Custom site', SITE_HTTPS, { customSites: [customSite(false)] }, { customSites: [customSite(true)] }],
      ['a Platform', CLAUDE, { platformChoices: { 'claude.ai': false } }, { platformChoices: { 'claude.ai': true } }]
    ] as const)('adds the content script then, with no reload and no second click: %s', async (_site, tab, off, on) => {
      granted.add(HTTPS_GRANT);
      await storeSiteSettings({ ...off, customSites: 'customSites' in off ? [...off.customSites] : [] });
      await clickAndWait(tab);

      await storeSiteSettings({ ...on, customSites: 'customSites' in on ? [...on.customSites] : [] });

      await vi.waitFor(() => { expect(scripted).toContain(tab.id); });
    });

    it('adds nothing while another site is turned on, nor to a tab no click was made in', async () => {
      granted.add(HTTPS_GRANT);
      await storeSiteSettings({ platformChoices: { 'claude.ai': false }, customSites: [customSite(false)] });
      await clickAndWait(SITE_HTTPS);

      await storeSiteSettings({ platformChoices: { 'claude.ai': true }, customSites: [customSite(false)] });
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(scripted).toEqual([CHATGPT.id]);
    });

    it('forgets a tab once closed', async () => {
      granted.add(HTTPS_GRANT);
      await storeSiteSettings({ customSites: [customSite(false)] });
      await clickAndWait(SITE_HTTPS);
      expect(await chrome.storage.session.get(null)).not.toEqual({});

      const onRemoved = vi.mocked(getChromeMock().tabs.onRemoved.addListener).mock.calls.at(-1)?.[0];
      onRemoved?.(SITE_HTTPS.id as number, { windowId: WINDOW, isWindowClosing: false });

      await vi.waitFor(async () => { expect(await chrome.storage.session.get(null)).toEqual({}); });
    });
  });

  describe('says how to give access', () => {
    it.each([
      ['granted over https alone', [HTTPS_GRANT]],
      ['whose access was taken back in Chrome', []]
    ])('on the http page of a Custom site that is on, %s, once', async (_case, grants) => {
      grants.forEach((grant) => granted.add(grant));
      await storeSiteSettings({ customSites: [customSite(true)] });

      click(SITE_HTTP);

      await vi.waitFor(async () => { expect(await takeNotice()).toBe(true); });
      expect(await takeNotice()).toBe(false);
    });

    it.each([
      ['a Platform that is on', CLAUDE, true],
      ['a site not added', OTHER_HTTP, true],
      ['a page of the browser', BROWSER_PAGE, true],
      ['the http page of a Custom site turned off', SITE_HTTP, false],
      ['the https page of a Custom site that is on', SITE_HTTPS, true]
    ])('and nothing on %s', async (_page, tab, enabled) => {
      granted.add(tab === SITE_HTTPS ? HTTP_GRANT : HTTPS_GRANT);
      await storeSiteSettings({ customSites: [customSite(enabled)] });

      click(tab);
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(await takeNotice()).toBe(false);
      expect(Logger.warn).not.toHaveBeenCalled();
      expect(Logger.error).not.toHaveBeenCalled();
    });

    it('no longer once the next click, made elsewhere, has come: no side panel opened to say it', async () => {
      granted.add(HTTPS_GRANT);
      await storeSiteSettings({ customSites: [customSite(true)] });
      click(SITE_HTTP);
      await vi.waitFor(async () => { expect(await chrome.storage.session.get(null)).not.toEqual({}); });

      await clickAndWait(OTHER_HTTP);

      expect(await takeNotice()).toBe(false);
    });
  });

  it('leaves the Element picker its own way in: it opens on the http page of a site not added, once Chrome granted that page', async () => {
    granted.add('http://other.example.com/*');
    const answer = new Promise((resolve) => {
      onMessage({ type: 'START_ELEMENT_PICKER', data: { tabId: OTHER_HTTP.id } }, {} as chrome.runtime.MessageSender, resolve);
    });

    await vi.waitFor(() => { expect(scripted).toEqual([OTHER_HTTP.id]); });
    expect(await answer).toMatchObject({ success: true });
  });
});
