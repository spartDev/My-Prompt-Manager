/**
 * The click on the toolbar icon in side panel mode (My-Prompt-Manager-qsy6): it adds the content script
 * only where a page load does, that is in a page whose own origin Chrome granted, scheme included, and
 * whose site is on. On the http page of a Custom site that is on and that Chrome did not grant over http,
 * the side panel it opens, or finds open, says how to give access; anywhere else it says nothing. Nothing
 * is stored.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
const COPILOT_COM = tabAt(17, 'https://copilot.com/chats/1');
const COPILOT_WORK = tabAt(18, 'https://copilot.cloud.microsoft/chat');

const HTTPS_GRANT = 'https://chat.example.com/*';
const HTTP_GRANT = 'http://chat.example.com/*';

const customSite = (enabled: boolean) => ({ hostname: 'chat.example.com', displayName: 'Example chat', enabled, dateAdded: 1 });

const storeSiteSettings = (settings: { platformChoices?: Record<string, boolean>; customSites?: unknown[] }): Promise<void> =>
  chrome.storage.local.set({ [SITE_SETTINGS_KEY]: { platformChoices: {}, customSites: [], ...settings } });

describe('background: a click on the toolbar icon', () => {
  let tabs: chrome.tabs.Tab[];
  let granted: Set<string>;
  /** The tabs that hold the content script, in the order they got it */
  let scripted: number[];
  let Logger: typeof import('../../utils/logger');
  let click: ClickListener;
  let onMessage: MessageListener;
  let PAGE_PROBE_TIMEOUT_MS: number;

  beforeEach(async () => {
    const mock = getChromeMock();
    tabs = [CHATGPT, CLAUDE, SITE_HTTPS, SITE_HTTP, OTHER_HTTP, BROWSER_PAGE, COPILOT_COM, COPILOT_WORK];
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
    // No side panel open yet: nobody hears the service worker
    vi.mocked(chrome.runtime.sendMessage).mockReset();
    vi.mocked(chrome.runtime.sendMessage).mockRejectedValue(new Error('Could not establish connection. Receiving end does not exist.') as never);
    Object.assign(chrome.tabs, { update: vi.fn().mockResolvedValue(undefined) });

    vi.resetModules();
    const addClick = vi.mocked(mock.action.onClicked.addListener);
    const addMessage = vi.mocked(mock.runtime.onMessage.addListener);
    addClick.mockClear();
    addMessage.mockClear();
    ({ PAGE_PROBE_TIMEOUT_MS } = await import('../background'));
    Logger = await import('../../utils/logger');
    const clickListeners = addClick.mock.calls.map(([listener]) => listener as ClickListener);
    click = (tab) => {
      for (const listener of clickListeners) {
        listener(tab);
      }
    };
    onMessage = addMessage.mock.calls[0]?.[0] as MessageListener;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** Clicks in the tab, then in ChatGPT's, on and granted: once that one has its script, the first click has ended */
  const clickAndWait = async (tab: chrome.tabs.Tab): Promise<void> => {
    click(tab);
    click(CHATGPT);
    await vi.waitFor(() => { expect(scripted).toContain(CHATGPT.id); });
    await new Promise((resolve) => setTimeout(resolve, 20));
  };

  /** What the side panel of a window is answered when it asks; a word is given once */
  const takeNotice = async (windowId = WINDOW): Promise<boolean> => {
    const answer = await new Promise((resolve) => {
      onMessage({ type: 'TAKE_REFUSED_CLICK', data: { windowId } }, {} as chrome.runtime.MessageSender, resolve);
    });
    return (answer as { refused: boolean }).refused;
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

  // Chrome calls a tab loading for either: only the page that stays gets the script (My-Prompt-Manager-1c88)
  it.each([
    ['adds the content script to a page that still loads a frame it added', {}, [CLAUDE.id, CHATGPT.id]],
    ['adds nothing to a page the tab is leaving, and says nothing', { pendingUrl: 'https://claude.ai/chat/1' }, [CHATGPT.id]]
  ])('%s', async (_what, leaving, expected) => {
    const loading = { ...CLAUDE, status: 'loading', ...leaving } as chrome.tabs.Tab;
    tabs.splice(tabs.indexOf(CLAUDE), 1, loading);

    await clickAndWait(loading);

    expect([...scripted].sort((a, b) => b - a)).toEqual(expected);
    expect(await takeNotice()).toBe(false);
    expect(Logger.error).not.toHaveBeenCalled();
  });

  // The hosts Copilot's row lists under "Allow in Chrome" (My-Prompt-Manager-1c88 and j74b): Copilot's
  // switch and Chrome's grant decide there, as at every site
  describe.each([
    ['copilot.com', COPILOT_COM],
    ['copilot.cloud.microsoft', COPILOT_WORK]
  ])('at %s', (hostname, tab) => {
    it('adds the content script once Chrome granted it, Copilot on', async () => {
      granted.add(`https://${hostname}/*`);
      await clickAndWait(tab);

      expect(scripted).toEqual(expect.arrayContaining([tab.id]));
      expect(await takeNotice()).toBe(false);
    });

    it.each([
      ['while Chrome has not granted it', false, true],
      ['while Copilot is off, though Chrome granted it', true, false]
    ])('adds nothing %s, and says nothing', async (_when, isGranted, isOn) => {
      if (isGranted) {
        granted.add(`https://${hostname}/*`);
      }
      await storeSiteSettings({ platformChoices: { 'copilot.microsoft.com': isOn } });
      await clickAndWait(tab);

      expect(scripted).toEqual([CHATGPT.id]);
      expect(await takeNotice()).toBe(false);
      expect(Logger.error).not.toHaveBeenCalled();
    });
  });

  describe('adds nothing', () => {
    it('to a tab that went to a site that is off before the script was in', async () => {
      await storeSiteSettings({ platformChoices: { 'claude.ai': false } });
      const moving = { ...CHATGPT, id: 8 };
      tabs.push(moving);
      let pageAnswers = (): void => undefined;
      const held = new Promise<void>((resolve) => { pageAnswers = resolve; });
      const run = vi.mocked(chrome.scripting.executeScript).getMockImplementation() as (injection: { target: { tabId: number } }) => Promise<unknown>;
      vi.mocked(chrome.scripting.executeScript).mockImplementation((async (injection: { target: { tabId: number } }) => {
        if (injection.target.tabId === moving.id) {
          await held;
        }
        return run(injection);
      }) as never);

      click(moving);
      await vi.waitFor(() => { expect(chrome.scripting.executeScript).toHaveBeenCalled(); });
      moving.url = 'https://claude.ai/new';
      pageAnswers();
      await clickAndWait(OTHER_HTTP);

      expect(scripted).toEqual([CHATGPT.id]);
      expect(Logger.error).not.toHaveBeenCalled();
    });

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

  describe('says how to give access', () => {
    it.each([
      ['granted over https alone', [HTTPS_GRANT]],
      ['whose access was taken back in Chrome', []]
    ])('on the http page of a Custom site that is on, %s, once', async (_case, grants) => {
      grants.forEach((grant) => granted.add(grant));
      await storeSiteSettings({ customSites: [customSite(true)] });

      click(SITE_HTTP);

      // A side panel already open is told, with no address
      await vi.waitFor(() => { expect(vi.mocked(chrome.runtime.sendMessage).mock.calls).toEqual([[{ type: 'ACTION_CLICK_REFUSED' }]]); });
      expect(await takeNotice(WINDOW + 1), 'the side panel of another window').toBe(false);
      expect(await takeNotice()).toBe(true);
      expect(await takeNotice()).toBe(false);
      expect(await chrome.storage.session.get(null), 'nothing is stored').toEqual({});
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
      expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
      expect(Logger.warn).not.toHaveBeenCalled();
      expect(Logger.error).not.toHaveBeenCalled();
    });

    /** Chrome's answer for the http page, held until the test gives it */
    const holdTheAnswer = (): (() => void) => {
      let give = (): void => undefined;
      const held = new Promise<void>((resolve) => { give = resolve; });
      const contains = vi.mocked(chrome.permissions.contains).getMockImplementation() as unknown as (permissions: chrome.permissions.Permissions) => Promise<boolean>;
      vi.mocked(chrome.permissions.contains).mockImplementation((async (permissions: chrome.permissions.Permissions) => {
        if (permissions.origins?.includes(HTTP_GRANT)) {
          await held;
        }
        return contains(permissions);
      }) as never);
      return give;
    };

    it('to a side panel that asks before Chrome has answered the click', async () => {
      await storeSiteSettings({ customSites: [customSite(true)] });
      const chromeAnswers = holdTheAnswer();
      click(SITE_HTTP);

      const taken = takeNotice();
      chromeAnswers();

      expect(await taken).toBe(true);
    });

    it('not once a later click was made elsewhere, though Chrome answers the first one last', async () => {
      await storeSiteSettings({ customSites: [customSite(true)] });
      const chromeAnswers = holdTheAnswer();
      click(SITE_HTTP);
      await clickAndWait(OTHER_HTTP);

      chromeAnswers();
      // The first click has ended: it tells the side panels, which then ask
      await vi.waitFor(() => { expect(chrome.runtime.sendMessage).toHaveBeenCalled(); });

      expect(await takeNotice()).toBe(false);
    });

    it('not to a side panel that asked about the first click, once a later click was made elsewhere before Chrome answered', async () => {
      await storeSiteSettings({ customSites: [customSite(true)] });
      const chromeAnswers = holdTheAnswer();
      click(SITE_HTTP);
      const taken = takeNotice();
      await clickAndWait(OTHER_HTTP);

      chromeAnswers();

      expect(await taken).toBe(false);
    });

    it('once, of two clicks refused there while the side panel waits for the word on the first', async () => {
      await storeSiteSettings({ customSites: [customSite(true)] });
      const chromeAnswers = holdTheAnswer();
      click(SITE_HTTP);
      const taken = takeNotice();
      click(SITE_HTTP);

      chromeAnswers();

      expect([await taken, await takeNotice(), await takeNotice()]).toEqual([false, true, false]);
    });

    it('once, to a side panel that asks twice before Chrome has answered', async () => {
      await storeSiteSettings({ customSites: [customSite(true)] });
      const chromeAnswers = holdTheAnswer();
      click(SITE_HTTP);
      const asked = [takeNotice(), takeNotice()];

      chromeAnswers();

      expect((await Promise.all(asked)).filter(Boolean)).toEqual([true]);
    });

    it('no longer once the next click, made elsewhere, has come: no side panel opened to say it', async () => {
      granted.add(HTTPS_GRANT);
      await storeSiteSettings({ customSites: [customSite(true)] });
      click(SITE_HTTP);
      await vi.waitFor(() => { expect(chrome.runtime.sendMessage).toHaveBeenCalled(); });

      await clickAndWait(OTHER_HTTP);

      expect(await takeNotice()).toBe(false);
    });
  });

  // The side panel the click opens waits for this word: the Element picker's longer wait is not the click's
  it('answers the side panel within the bound of a probe while the page is held, by a dialog say', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.mocked(chrome.scripting.executeScript).mockReturnValue(new Promise(() => undefined) as never);

    click(CLAUDE);
    const word = takeNotice();
    await vi.advanceTimersByTimeAsync(PAGE_PROBE_TIMEOUT_MS);

    expect(await Promise.race([word, Promise.resolve('no answer yet')])).toBe(false);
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
