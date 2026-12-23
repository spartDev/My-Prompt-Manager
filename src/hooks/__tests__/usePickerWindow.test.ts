import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RETRY_FAILURE_HOLD_MS } from '../../constants/ui';
import { followedTabs } from '../../test/helpers/followed-tabs';
import { withTheWorkAccountHost } from '../../test/helpers/work-account-host';
import type { CustomSite } from '../../types';
import { permissionRequestUnderWay } from '../usePermissionRequest';
import { usePickerWindow } from '../usePickerWindow';

const activeTabAt = (url: string, id = 1) => {
  vi.mocked(chrome.tabs.query).mockResolvedValue([{ id, url, title: 'Copilot' } as chrome.tabs.Tab] as never);
};

/** Sends the hook's listener what the service worker sends every extension page */
const fromTheServiceWorker = (message: { type: string; data?: unknown }) => {
  const listener = vi.mocked(chrome.runtime.onMessage.addListener).mock.lastCall?.[0] as
    | ((message: { type: string; data?: unknown }) => void)
    | undefined;
  expect(listener, 'the hook listens to the service worker').toBeDefined();
  act(() => { listener?.(message); });
};

/** The name the hook gave the pick it last asked START_ELEMENT_PICKER for */
const sentPickId = (): unknown => vi.mocked(chrome.runtime.sendMessage).mock.calls
  .map(([message]) => message as { type?: string; data?: { pickId?: unknown } })
  .filter((message) => message.type === 'START_ELEMENT_PICKER')
  .at(-1)?.data?.pickId;

/** The hook, its picker started on the active tab (the side panel's, or the picker window's original tab) */
const pickingOnTab1 = async (interfaceMode: 'popup' | 'sidepanel' = 'sidepanel') => {
  vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ success: true, tabId: 1 } as never);
  const hook = renderHook(() => usePickerWindow({ interfaceMode, siteConfigs: {}, customSites: [] }));
  await act(async () => { await hook.result.current.startElementPicker(); });
  expect(hook.result.current.pickerState.pickingElement).toBe(true);
  return hook;
};

// Chrome grants this extension http and https origins alone (the manifest's optional_host_permissions),
// and refuses every extension the Web Store's hosts whatever it holds (extension_urls::IsWebstoreDomain)
const PAGES_OUT_OF_REACH = [
  ['this extension’s own page, the popup opened in a tab', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/src/popup.html'],
  ['another extension’s page', 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/index.html'],
  ['Chrome’s Extensions page', 'chrome://extensions/'],
  ['the New Tab page', 'chrome://newtab/'],
  ['the Chrome Web Store', 'https://chromewebstore.google.com/detail/my-prompt-manager/abc'],
  ['the Chrome Web Store’s former address', 'https://chrome.google.com/webstore/category/extensions'],
  ['the Chrome Web Store, its host written with a trailing dot', 'https://chromewebstore.google.com./'],
  ['a file on the computer', 'file:///Users/me/notes.html'],
  ['a blank page', 'about:blank'],
  ['a page’s source', 'view-source:https://chat.example.com/'],
  ['a data: page', 'data:text/html,<p>hello</p>']
];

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

  // My-Prompt-Manager-2pfa: the tab's own custom site removed, "Add a custom site" is on in the commit
  // that removes its row, which hands it the keyboard the row had
  it('follows the custom sites of each render: the tab\'s own site removed, it is no longer integrated in that render; added back, it is again', async () => {
    activeTabAt('https://wiki.example.com/start');
    const own: CustomSite = { hostname: 'wiki.example.com', displayName: 'Wiki', enabled: true, dateAdded: 1 };

    const { result, rerender } = renderHook(
      ({ customSites }: { customSites: CustomSite[] }) => usePickerWindow({ interfaceMode: 'popup', siteConfigs: {}, customSites }),
      { initialProps: { customSites: [own] } }
    );
    await waitFor(() => {
      expect(result.current.currentTabState.currentTabUrl).toBe('https://wiki.example.com/start');
    });
    expect(result.current.currentTabState.isCurrentSiteIntegrated).toBe(true);

    rerender({ customSites: [] });
    expect(result.current.currentTabState.isCurrentSiteIntegrated).toBe(false);

    rerender({ customSites: [own] });
    expect(result.current.currentTabState.isCurrentSiteIntegrated).toBe(true);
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

// My-Prompt-Manager-fou2: the form offered such a page, "Current page detected", and filled its address and name in
describe('usePickerWindow: the current tab on a page Chrome keeps extensions out of', () => {
  it.each(PAGES_OUT_OF_REACH)('on %s (%s): offers no address and no title, as with no active tab', async (_page, url) => {
    activeTabAt(url);

    const { result } = renderHook(() => usePickerWindow({ interfaceMode: 'popup', siteConfigs: {}, customSites: [] }));
    await act(async () => { await Promise.resolve(); });

    expect(chrome.tabs.query).toHaveBeenCalled();
    expect(result.current.currentTabState).toEqual({
      currentTabUrl: null, currentTabTitle: null, isCurrentSiteIntegrated: false, currentSiteHostname: 'this website'
    });
  });

  it.each(['https://chat.example.com/', 'http://localhost:3000/chat', 'https://mail.google.com/mail/u/0/'])('at %s, a site: offers its address and title', async (url) => {
    activeTabAt(url);

    const { result } = renderHook(() => usePickerWindow({ interfaceMode: 'popup', siteConfigs: {}, customSites: [] }));

    await waitFor(() => {
      expect(result.current.currentTabState).toMatchObject({ currentTabUrl: url, currentTabTitle: 'Copilot' });
    });
  });
});

// My-Prompt-Manager-uhbg: the form was named after the address, path and query included
describe('usePickerWindow: the current tab on a page that has given no title', () => {
  const titleOf = async (url: string, title: string) => {
    vi.mocked(chrome.tabs.query).mockImplementation((() => Promise.resolve([{ id: 1, url, title }])) as never);
    const { result } = renderHook(() => usePickerWindow({ interfaceMode: 'popup', siteConfigs: {}, customSites: [] }));
    await waitFor(() => { expect(result.current.currentTabState.currentTabUrl).toBe(url); });
    return result.current.currentTabState.currentTabTitle;
  };

  // As Chromium 158 titles them, measured: "www." dropped, but where the domain starts with it; and between
  // two invisible marks, U+202A and U+202C, an address shown with right-to-left letters
  it.each([
    ['https://acme.example.com/', 'acme.example.com'],
    ['https://www.acme.example.com/', 'acme.example.com'],
    ['https://www.acme.example.com/c/1?q=my+secret', 'acme.example.com/c/1?q=my+secret'],
    ['http://www.acme.example.com:3000/app', 'acme.example.com:3000/app'],
    ['https://www.xn--bcher-kva.example/', 'b\u00fccher.example'],
    ['https://www.xn--bcher-kva.example/x', 'b\u00fccher.example/x'],
    ['https://www.com/', 'www.com'],
    ['https://www.com/app', 'www.com/app'],
    ['https://acme.example.com/%D7%A9%D7%9C', '\u202aacme.example.com/\u05e9\u05dc\u202c'],
    ['https://xn--mgbh0fb.xn--kgbechtv/', '\u202a\u0645\u062b\u0627\u0644.\u0625\u062e\u062a\u0628\u0627\u0631\u202c'],
    ['http://localhost:3000/', 'localhost:3000'],
    ['https://xn--bcher-kva.example/', 'b\u00fccher.example'],
    ['http://localhost:56884/app/c/123?model=x', 'localhost:56884/app/c/123?model=x'],
    ['https://acme.example.com/c/a%20b#top', 'acme.example.com/c/a b#top'],
    ['https://xn--bcher-kva.example/lesen', 'b\u00fccher.example/lesen'],
    ['https://acme.example.com/app?model=x', 'https://acme.example.com/app?model=x'],
    ['https://acme.example.com/app', '']
  ])('at %s, titled "%s" by Chrome, its address in place of a title: no title', async (url, title) => {
    expect(await titleOf(url, title)).toBeNull();
  });

  it.each(['Acme Chat', 'acme.example.com - Home', 'acme.example.com: chat', 'other.example.com', 'Acme/Chat?'])(
    'a title of the page\'s own, "%s", is kept', async (title) => {
      expect(await titleOf('https://acme.example.com/app', title)).toBe(title);
    }
  );

  // Chrome's own is all lowercase, and holds the path, the query and the fragment of an address that has one
  it.each([
    ['https://duck.ai/', 'Duck.ai'],
    ['http://localhost:3000/', 'Localhost:3000'],
    ['https://xn--bcher-kva.example/', 'B\u00fccher.example'],
    ['https://www.acme.example.com/', 'WWW.Acme.example.com'],
    ['https://www.example.com/', 'Example.com'],
    ['https://www.example.com/news/today', 'example.com'],
    ['https://example.com/news/today', 'example.com'],
    ['http://localhost:3000/app', 'localhost:3000'],
    ['https://xn--bcher-kva.example/lesen', 'b\u00fccher.example'],
    ['https://www.acme.example.com/chat', 'www.acme.example.com'],
    ['https://acme.example.com/?model=x', 'acme.example.com'],
    ['https://acme.example.com/#top', 'acme.example.com']
  ])('at %s, a page that titles itself with its domain, "%s": its title is kept', async (url, title) => {
    expect(await titleOf(url, title)).toBe(title);
  });
});

// My-Prompt-Manager-uhbg: Settings read the current tab once per visit
describe('usePickerWindow: the side panel follows the active tab of its window', () => {
  const WIKI = { id: 1, url: 'https://wiki.example.com/start', title: 'Wiki' };
  const NOTES = { id: 2, url: 'https://notes.example.com/', title: 'Notes' };
  const CLAUDE = { id: 3, url: 'https://claude.ai/new', title: 'Claude' };
  const customSites: CustomSite[] = [{ hostname: 'wiki.example.com', displayName: 'Wiki', enabled: true, dateAdded: 1 }];

  let tabs: ReturnType<typeof followedTabs>;
  beforeEach(() => { tabs = followedTabs(WIKI); });
  afterEach(() => {
    tabs.restore();
    window.history.replaceState(null, '', '/');
  });

  const renderInThe = async (context: 'popup' | 'sidepanel') => {
    const hook = renderHook(() => usePickerWindow({ context, interfaceMode: 'sidepanel', siteConfigs: {}, customSites }));
    await act(async () => { await Promise.resolve(); });
    return hook;
  };

  it('another tab activated: its address, its title and whether its site is integrated take the place of the last one\'s', async () => {
    const { result } = await renderInThe('sidepanel');
    expect(result.current.currentTabState).toMatchObject({ currentTabUrl: WIKI.url, isCurrentSiteIntegrated: true });

    await tabs.switchTo(NOTES);
    expect(result.current.currentTabState).toEqual({
      currentTabUrl: NOTES.url, currentTabTitle: 'Notes', isCurrentSiteIntegrated: false, currentSiteHostname: 'notes.example.com'
    });

    // The tab closed, Chrome activates another
    await tabs.switchTo(CLAUDE);
    expect(result.current.currentTabState).toMatchObject({ currentTabUrl: CLAUDE.url, currentTabTitle: 'Claude', isCurrentSiteIntegrated: true });
  });

  it('the active tab goes to another address, then its page gives its title: both followed', async () => {
    const { result } = await renderInThe('sidepanel');

    await tabs.updateActive({ url: 'https://other.example.com/', title: 'other.example.com', status: 'loading' });
    expect(result.current.currentTabState).toMatchObject({
      currentTabUrl: 'https://other.example.com/', currentTabTitle: null, isCurrentSiteIntegrated: false
    });

    await tabs.updateActive({ title: 'Other' });
    expect(result.current.currentTabState.currentTabTitle).toBe('Other');
  });

  it.each([
    ['a tab whose page has no address yet', { id: 4, url: '', pendingUrl: 'https://notes.example.com/' }],
    ['a tab whose address Chrome does not give', { id: 4 }],
    ['the New Tab page', { id: 4, url: 'chrome://newtab/', title: 'New Tab' }]
  ])('%s activated: nothing is offered, the last tab\'s site no longer described; then its address, once it has one', async (_tab, tab) => {
    const { result } = await renderInThe('sidepanel');

    await tabs.switchTo(tab);
    expect(result.current.currentTabState).toEqual({
      currentTabUrl: null, currentTabTitle: null, isCurrentSiteIntegrated: false, currentSiteHostname: 'this website'
    });

    await tabs.updateActive({ url: NOTES.url, title: 'Notes', status: 'loading' });
    expect(result.current.currentTabState).toMatchObject({ currentTabUrl: NOTES.url, currentTabTitle: 'Notes' });
  });

  it('a fast series of switches: the last one wins, whatever the order Chrome answers in', async () => {
    const { result } = await renderInThe('sidepanel');
    const answers: ((tab: { id: number }) => void)[] = [];
    vi.mocked(chrome.tabs.query).mockImplementation((() => new Promise((resolve) => { answers.push((tab) => { resolve([tab]); }); })) as never);

    await tabs.switchTo(NOTES);
    await tabs.switchTo(CLAUDE);
    await act(async () => { answers[1](CLAUDE); await Promise.resolve(); });
    await act(async () => { answers[0](NOTES); await Promise.resolve(); });

    expect(answers).toHaveLength(2);
    expect(result.current.currentTabState.currentTabUrl).toBe(CLAUDE.url);
  });

  it('a read Chrome refuses after a switch: nothing is offered, rather than the last tab', async () => {
    const { result } = await renderInThe('sidepanel');
    vi.mocked(chrome.tabs.query).mockRejectedValue(new Error('Tabs cannot be queried right now') as never);

    await tabs.switchTo(NOTES);

    expect(result.current.currentTabState).toMatchObject({ currentTabUrl: null, currentTabTitle: null, isCurrentSiteIntegrated: false });
  });

  it('reads its own window alone, and nothing for a tab in the background or a change of neither address nor title', async () => {
    await renderInThe('sidepanel');
    vi.mocked(chrome.tabs.query).mockClear();

    await tabs.sendOnly('onUpdated', NOTES.id, { url: NOTES.url }, { ...NOTES, active: false });
    await tabs.sendOnly('onUpdated', WIKI.id, { status: 'complete' }, { ...WIKI, active: true });
    expect(chrome.tabs.query).not.toHaveBeenCalled();

    // A tab activated in another window: its own is read again, never that one
    await tabs.sendOnly('onActivated', { tabId: 9, windowId: 2 });
    expect(vi.mocked(chrome.tabs.query).mock.calls).toEqual([[{ active: true, currentWindow: true }]]);
  });

  it('Settings left: no listener stays, and a read still under way changes nothing', async () => {
    const { result, unmount } = await renderInThe('sidepanel');
    expect(tabs.listening()).toEqual({ onActivated: 1, onUpdated: 1 });
    let answer: (tabs: unknown[]) => void = () => undefined;
    vi.mocked(chrome.tabs.query).mockImplementation((() => new Promise((resolve) => { answer = resolve; })) as never);
    await tabs.switchTo(NOTES);

    unmount();
    await act(async () => { answer([NOTES]); await Promise.resolve(); });

    expect(tabs.listening()).toEqual({ onActivated: 0, onUpdated: 0 });
    expect(result.current.currentTabState.currentTabUrl).toBe(WIKI.url);
  });

  it('the popup and the picker window follow no tab', async () => {
    await renderInThe('popup');
    expect(tabs.listening()).toEqual({ onActivated: 0, onUpdated: 0 });

    window.history.replaceState(null, '', '/src/popup.html?picker=true&originalTabId=7');
    await renderInThe('sidepanel');
    expect(tabs.listening()).toEqual({ onActivated: 0, onUpdated: 0 });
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
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'START_ELEMENT_PICKER', data: { tabId: 1, pickId: expect.any(String) } });
    expect(result.current.pickerState.pickingElement).toBe(true);
    expect(result.current.pickerState.pickerError).toBeNull();
  });
});

// My-Prompt-Manager-ovxt: on a page Chrome lets no extension into, Pick Element asked Chrome for that
// page's origin, which Chrome cannot grant, and said "Permission denied. Please grant access...", as
// though the user had refused something they were never offered
describe('usePickerWindow: Pick Element on a page Chrome keeps extensions out of', () => {
  const outOfReach =
    'Pick Element works on websites only: Chrome keeps extensions out of chrome:// pages, extension pages and the Chrome Web Store. Close My Prompt Manager, go to the site you want to add, then open My Prompt Manager there and try again.';

  // As Chrome answers this extension: an origin of a web page not granted yet, granted when asked; any
  // other an invalid pattern, which both calls reject
  const asChromeAnswers = (granted: boolean) => ({ origins }: chrome.permissions.Permissions) =>
    (origins ?? []).every((origin) => /^https?:\/\//.test(origin))
      ? Promise.resolve(granted)
      : Promise.reject(new Error(`Invalid value for origin pattern ${String(origins)}`));

  beforeEach(() => {
    vi.mocked(chrome.tabs.query).mockReset();
    vi.mocked(chrome.permissions.contains).mockImplementation(asChromeAnswers(false) as never);
    vi.mocked(chrome.permissions.request).mockImplementation(asChromeAnswers(true) as never);
    vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ success: true } as never);
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  const expectNothingAskedNorStarted = () => {
    expect(chrome.permissions.contains).not.toHaveBeenCalled();
    expect(chrome.permissions.request).not.toHaveBeenCalled();
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
  };

  it.each(PAGES_OUT_OF_REACH)('on %s (%s), in the side panel: says Chrome keeps extensions out, not "Permission denied", and asks Chrome nothing', async (_page, url) => {
    activeTabAt(url);
    const { result } = renderHook(() => usePickerWindow({ interfaceMode: 'sidepanel', siteConfigs: {}, customSites: [] }));

    await act(async () => { await result.current.startElementPicker(); });

    expect(result.current.pickerState.pickerError).toBe(outOfReach);
    expect(result.current.pickerState.pickingElement).toBe(false);
    expectNothingAskedNorStarted();
  });

  it('in the action popup: says so, opens no picker window and keeps the popup open', async () => {
    activeTabAt('chrome://extensions/');
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    const { result } = renderHook(() => usePickerWindow({ interfaceMode: 'popup', siteConfigs: {}, customSites: [] }));

    await act(async () => { await result.current.startElementPicker(); });

    expect(result.current.pickerState.pickerError).toBe(outOfReach);
    expectNothingAskedNorStarted();
    expect(close).not.toHaveBeenCalled();
    close.mockRestore();
  });

  it('in the picker window, whose original tab is one of those pages: says so', async () => {
    window.history.replaceState(null, '', '/src/popup.html?picker=true&originalTabId=7');
    vi.mocked(chrome.tabs.get).mockResolvedValue({ id: 7, url: 'https://chromewebstore.google.com/' } as never);
    const { result } = renderHook(() => usePickerWindow({ interfaceMode: 'popup', siteConfigs: {}, customSites: [] }));

    await act(async () => { await result.current.startElementPicker(); });

    expect(result.current.pickerState.pickerError).toBe(outOfReach);
    expectNothingAskedNorStarted();
  });

  // Only the Web Store's own hosts: Google's other sites, and plain http, are sites Chrome can grant
  it.each([
    ['https://mail.google.com/mail/u/0/', 'https://mail.google.com/*'],
    ['https://chromewebstore.google.com.example.com/', 'https://chromewebstore.google.com.example.com/*'],
    ['http://localhost:3000/chat', 'http://localhost/*']
  ])('on %s, asks Chrome for %s and starts the picker once granted', async (url, origin) => {
    activeTabAt(url);
    const { result } = renderHook(() => usePickerWindow({ interfaceMode: 'sidepanel', siteConfigs: {}, customSites: [] }));

    await act(async () => { await result.current.startElementPicker(); });

    expect(chrome.permissions.request).toHaveBeenCalledWith({ origins: [origin] });
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'START_ELEMENT_PICKER', data: { tabId: 1, pickId: expect.any(String) } });
    expect(result.current.pickerState.pickerError).toBeNull();
  });
});

// My-Prompt-Manager-79c8: the page the element was picked on comes with the pick, for Add Site to refuse
// one made on another site's page
describe('usePickerWindow: the element picked', () => {
  beforeEach(() => {
    vi.mocked(chrome.tabs.query).mockReset();
    activeTabAt('https://chat.example.com/');
    vi.mocked(chrome.permissions.contains).mockResolvedValue(true as never);
    vi.mocked(chrome.runtime.onMessage.addListener).mockClear();
  });

  /** ELEMENT_PICKER_RESULT for the pick the hook last started, by its name, as the service worker forwards it */
  const pickerResult = (data: Record<string, unknown>) => {
    fromTheServiceWorker({ type: 'ELEMENT_PICKER_RESULT', data: { ...data, pickId: sentPickId() } });
  };
  type Hook = Awaited<ReturnType<typeof pickingOnTab1>>;
  /** Pick Element pressed again: a new pick, named afresh */
  const pickAgain = async ({ result }: Hook) => {
    await act(async () => { await result.current.startElementPicker(); });
  };

  it('comes with the hostname of the page it was picked on, which a reset forgets', async () => {
    const { result } = await pickingOnTab1();
    expect(result.current.pickerState.pickedHostname).toBeNull();

    pickerResult({ selector: '#notes', elementType: 'textarea', hostname: 'chat.example.com' });

    expect(result.current.pickerState).toMatchObject({ customSelector: '#notes', pickedHostname: 'chat.example.com', pickingElement: false });

    act(() => { result.current.resetPickerState(); });
    expect(result.current.pickerState).toMatchObject({ customSelector: '', elementFingerprint: null, pickedHostname: null });
  });

  it('a pick that names no page has no hostname, and one picked since takes its own', async () => {
    const hook = await pickingOnTab1();
    pickerResult({ selector: '#notes', hostname: 'chat.example.com' });

    await pickAgain(hook);
    pickerResult({ selector: '#composer' });
    expect(hook.result.current.pickerState).toMatchObject({ customSelector: '#composer', pickedHostname: null });

    await pickAgain(hook);
    pickerResult({ selector: '#composer', hostname: '' });
    expect(hook.result.current.pickerState.pickedHostname).toBeNull();

    await pickAgain(hook);
    pickerResult({ selector: '#prompt', hostname: 'www.example.org' });
    expect(hook.result.current.pickerState).toMatchObject({ customSelector: '#prompt', pickedHostname: 'www.example.org' });
  });

  // Copilot on PR #892: the service worker sends the element picked to every extension page. A side
  // panel whose pick a picker window's replaced on the same tab, told so, may pick again, on another tab:
  // the element of the picker window's pick is not its own, and would end its new pick with a selector
  // of the other page, Add Site saving it
  it('takes only the element of the pick it named: the result of the pick that replaced its own leaves its new pick under way', async () => {
    const hook = await pickingOnTab1();
    const replaced = sentPickId();
    fromTheServiceWorker({ type: 'ELEMENT_PICKER_CANCELLED', data: { tabId: 1, pickId: replaced } });
    expect(hook.result.current.pickerState.pickingElement).toBe(false);
    activeTabAt('https://wiki.example.com/', 2);
    vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ success: true, tabId: 2 } as never);
    await pickAgain(hook);
    const own = sentPickId();
    expect(own).not.toBe(replaced);

    // The element the user picked for the picker window, on the first tab
    fromTheServiceWorker({ type: 'ELEMENT_PICKER_RESULT', data: { selector: '#composer', hostname: 'chat.example.com', pickId: 'the-picker-window-pick' } });

    expect(hook.result.current.pickerState).toMatchObject({ pickingElement: true, customSelector: '', pickedHostname: null, elementFingerprint: null });

    // Its own pick's end still reaches it
    fromTheServiceWorker({ type: 'ELEMENT_PICKER_RESULT', data: { selector: '#article', hostname: 'wiki.example.com', pickId: own } });
    expect(hook.result.current.pickerState).toMatchObject({ pickingElement: false, customSelector: '#article', pickedHostname: 'wiki.example.com' });
  });

  it.each([
    ['naming no pick', {}],
    ['naming a pick that is no string', { pickId: 1 }],
    ['of the pick it named before', 'before']
  ] as const)('a result %s changes nothing: it goes on picking', async (_case, naming) => {
    const hook = await pickingOnTab1();
    const before = sentPickId();
    await pickAgain(hook);

    fromTheServiceWorker({ type: 'ELEMENT_PICKER_RESULT', data: { selector: '#composer', ...(naming === 'before' ? { pickId: before } : naming) } });

    expect(hook.result.current.pickerState).toMatchObject({ pickingElement: true, customSelector: '' });
  });
});

// My-Prompt-Manager-nzbl: Add Site and Cancel wait while Pick Element starts, not while it picks on the
// page, however long that takes: the form tells the start from the pick
describe('usePickerWindow: the start of the Element picker, told from the pick', () => {
  beforeEach(() => {
    vi.mocked(chrome.tabs.query).mockReset();
    activeTabAt('https://chat.example.com/');
    vi.mocked(chrome.permissions.contains).mockResolvedValue(false as never);
  });

  it('starting from the press until the picker has started; then picking alone, until the page sends the element', async () => {
    let answer: (granted: boolean) => void = () => undefined;
    vi.mocked(chrome.permissions.request).mockImplementation((() => new Promise<boolean>((resolve) => { answer = resolve; })) as never);
    vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ success: true, tabId: 1 } as never);
    const { result } = renderHook(() => usePickerWindow({ interfaceMode: 'sidepanel', siteConfigs: {}, customSites: [] }));
    expect(result.current.pickerState).toMatchObject({ startingPicker: false, pickingElement: false });

    let start: Promise<void> = Promise.resolve();
    act(() => { start = result.current.startElementPicker(); });
    expect(result.current.pickerState).toMatchObject({ startingPicker: true, pickingElement: true });
    await waitFor(() => { expect(chrome.permissions.request).toHaveBeenCalledTimes(1); });
    expect(result.current.pickerState).toMatchObject({ startingPicker: true, pickingElement: true });

    await act(async () => {
      answer(true);
      await start;
    });
    expect(result.current.pickerState).toMatchObject({ startingPicker: false, pickingElement: true });
  });
});

// My-Prompt-Manager-nzbl, item 5: Escape on the page cancels the pick there, and the service worker
// answered the page alone: the side panel's Pick Element stayed on "Picking..." with its spinner turning,
// until Cancel, which took the fields typed with it. The service worker tells every extension page
// (ELEMENT_PICKER_CANCELLED, with the tab), and the page that started the pick on that tab picks no more
describe('usePickerWindow: a pick cancelled on the page', () => {
  beforeEach(() => {
    vi.mocked(chrome.tabs.query).mockReset();
    activeTabAt('https://chat.example.com/');
    vi.mocked(chrome.permissions.contains).mockResolvedValue(true as never);
    vi.mocked(chrome.runtime.onMessage.addListener).mockClear();
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('on the tab it picks on: it picks no more, Pick Element free again, with no error; the element picked before stays', async () => {
    const { result } = await pickingOnTab1();
    fromTheServiceWorker({ type: 'ELEMENT_PICKER_RESULT', data: { selector: '#notes', hostname: 'chat.example.com', pickId: sentPickId() } });
    await act(async () => { await result.current.startElementPicker(); });
    expect(result.current.pickerState.pickingElement).toBe(true);

    fromTheServiceWorker({ type: 'ELEMENT_PICKER_CANCELLED', data: { tabId: 1, pickId: sentPickId() } });

    expect(result.current.pickerState).toMatchObject({
      pickingElement: false,
      startingPicker: false,
      pickerError: null,
      customSelector: '#notes',
      pickedHostname: 'chat.example.com'
    });
  });

  it('in the picker window, on its original tab: it picks no more', async () => {
    window.history.replaceState(null, '', '/src/popup.html?picker=true&originalTabId=1');
    vi.mocked(chrome.tabs.get).mockResolvedValue({ id: 1, url: 'https://chat.example.com/' } as never);
    const { result } = await pickingOnTab1('popup');
    expect(sentPickId()).toEqual(expect.any(String));

    fromTheServiceWorker({ type: 'ELEMENT_PICKER_CANCELLED', data: { tabId: 1, pickId: sentPickId() } });

    expect(result.current.pickerState.pickingElement).toBe(false);
  });

  // The service worker names the picks a cancel ends: one of another page, or an earlier one of this
  // page, on the tab this page picks on is not this pick (Copilot on PR #892)
  it.each([
    ['naming another pick on the tab it picks on', { tabId: 1, pickId: 'another-page-pick' }],
    ['naming the tab it picks on and no pick', { tabId: 1 }],
    ['naming a pick that is no string', { tabId: 1, pickId: 1 }],
    ['naming nothing', undefined]
  ])('a cancel %s changes nothing: it goes on picking', async (_case, data) => {
    const { result } = await pickingOnTab1();

    fromTheServiceWorker({ type: 'ELEMENT_PICKER_CANCELLED', data });

    expect(result.current.pickerState.pickingElement).toBe(true);
  });

  it('names each pick afresh: the end of its earlier pick, told late, leaves the pick under way on the same tab alone', async () => {
    const { result } = await pickingOnTab1();
    const earlier = sentPickId();
    fromTheServiceWorker({ type: 'ELEMENT_PICKER_RESULT', data: { selector: '#notes', hostname: 'chat.example.com', pickId: earlier } });
    await act(async () => { await result.current.startElementPicker(); });
    const later = sentPickId();
    expect(later).toEqual(expect.any(String));
    expect(later).not.toBe(earlier);

    fromTheServiceWorker({ type: 'ELEMENT_PICKER_CANCELLED', data: { tabId: 1, pickId: earlier } });
    expect(result.current.pickerState.pickingElement).toBe(true);

    fromTheServiceWorker({ type: 'ELEMENT_PICKER_CANCELLED', data: { tabId: 1, pickId: later } });
    expect(result.current.pickerState.pickingElement).toBe(false);
  });

  it('a cancel with no pick under way changes nothing, and a pick started since is not cancelled by it', async () => {
    vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ success: true, tabId: 1 } as never);
    const { result } = renderHook(() => usePickerWindow({ interfaceMode: 'sidepanel', siteConfigs: {}, customSites: [] }));

    fromTheServiceWorker({ type: 'ELEMENT_PICKER_CANCELLED', data: { tabId: 1, pickId: 'a-pick-of-another-page' } });
    expect(result.current.pickerState.pickingElement).toBe(false);

    await act(async () => { await result.current.startElementPicker(); });
    expect(result.current.pickerState.pickingElement).toBe(true);
  });

  it('a pick cancelled once its picker is active, before the start has its answer: picking no more once it has', async () => {
    let started: (response: { success: boolean; tabId: number }) => void = () => undefined;
    vi.mocked(chrome.runtime.sendMessage).mockImplementation((() => new Promise((resolve) => { started = resolve; })) as never);
    const { result } = renderHook(() => usePickerWindow({ interfaceMode: 'sidepanel', siteConfigs: {}, customSites: [] }));
    let start: Promise<void> = Promise.resolve();
    act(() => { start = result.current.startElementPicker(); });
    await waitFor(() => { expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: 'START_ELEMENT_PICKER', data: { tabId: 1, pickId: expect.any(String) } }); });

    fromTheServiceWorker({ type: 'ELEMENT_PICKER_CANCELLED', data: { tabId: 1, pickId: sentPickId() } });
    await act(async () => {
      started({ success: true, tabId: 1 });
      await start;
    });

    expect(result.current.pickerState).toMatchObject({ pickingElement: false, startingPicker: false, pickerError: null });
    expect(chrome.tabs.connect, 'a pick that has ended is held by nothing').not.toHaveBeenCalled();
  });
});

// The picker leaves the tab once the port closes, with this page: a closed side panel sends no message
describe('usePickerWindow: the pick held on its tab (My-Prompt-Manager-r8cr)', () => {
  beforeEach(() => {
    vi.mocked(chrome.tabs.query).mockReset();
    activeTabAt('https://chat.example.com/');
    vi.mocked(chrome.permissions.contains).mockResolvedValue(true as never);
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('in the side panel: by a port to the active tab, named by the pick', async () => {
    await pickingOnTab1();

    expect(chrome.tabs.connect).toHaveBeenCalledExactlyOnceWith(1, { name: sentPickId(), frameId: 0 });
  });

  it('in the picker window: by a port to its original tab', async () => {
    window.history.replaceState(null, '', '/src/popup.html?picker=true&originalTabId=12');
    vi.mocked(chrome.tabs.get).mockResolvedValue({ id: 12, url: 'https://chat.example.com/' } as never);

    await pickingOnTab1('popup');

    expect(chrome.tabs.connect).toHaveBeenCalledExactlyOnceWith(12, { name: sentPickId(), frameId: 0 });
  });

  /** What Chrome does of the port the hook opened last: a word of the picker's, then its closing, or its closing alone */
  const portCloses = ({ word }: { word: boolean }) => {
    const port = vi.mocked(chrome.tabs.connect).mock.results.at(-1)?.value as chrome.runtime.Port;
    const heard = (event: { addListener: unknown }) => { for (const [listener] of vi.mocked(event.addListener as (listener: () => void) => void).mock.calls) { listener(); } };
    act(() => {
      if (word) { heard(port.onMessage); }
      heard(port.onDisconnect);
    });
  };
  const stops = () => vi.mocked(chrome.runtime.sendMessage).mock.calls
    .map(([message]) => message as { type?: string; data?: unknown })
    .filter(({ type }) => type === 'STOP_ELEMENT_PICKER').map(({ data }) => data);

  // The page's own message is lost while the service worker is stopped (My-Prompt-Manager-34hd)
  it('closed with no word of the picker, the page left or reloaded: it picks no more, with no error, and the service worker forgets the pick', async () => {
    const { result } = await pickingOnTab1();
    fromTheServiceWorker({ type: 'ELEMENT_PICKER_RESULT', data: { selector: '#send', hostname: 'chat.example.com', pickId: sentPickId() } });
    await act(async () => { await result.current.startElementPicker(); });
    expect(result.current.pickerState.pickingElement).toBe(true);

    portCloses({ word: false });

    expect(result.current.pickerState).toMatchObject({ pickingElement: false, pickerError: null, customSelector: '#send', pickedHostname: 'chat.example.com' });
    expect(stops()).toEqual([{ pickId: sentPickId() }]);
  });

  it('closed with the word of the picker, as it is just before the element comes: it picks until the element is there', async () => {
    const { result } = await pickingOnTab1();

    portCloses({ word: true });

    expect(result.current.pickerState.pickingElement).toBe(true);
    expect(stops()).toEqual([]);
    fromTheServiceWorker({ type: 'ELEMENT_PICKER_RESULT', data: { selector: '#send', pickId: sentPickId() } });
    expect(result.current.pickerState).toMatchObject({ pickingElement: false, customSelector: '#send' });
  });

  it('the port of an earlier pick, closed late, leaves the pick started since under way', async () => {
    const { result } = await pickingOnTab1();
    const earlier = vi.mocked(chrome.tabs.connect).mock.results[0]?.value as chrome.runtime.Port;
    act(() => { result.current.resetPickerState(); });
    await act(async () => { await result.current.startElementPicker(); });

    act(() => { for (const [listener] of vi.mocked(earlier.onDisconnect.addListener).mock.calls) { listener(earlier); } });

    expect(result.current.pickerState.pickingElement).toBe(true);
  });

  it('a start that fails holds nothing', async () => {
    vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ success: false, error: 'The tab was closed' } as never);
    const { result } = renderHook(() => usePickerWindow({ interfaceMode: 'sidepanel', siteConfigs: {}, customSites: [] }));

    await act(async () => { await result.current.startElementPicker(); });

    expect(chrome.tabs.connect).not.toHaveBeenCalled();
  });
});

// Copilot and CodeRabbit on PR #892: App unmounts Settings, and the form with it, for another Section. The
// pick went on, on the page or still asking Chrome, and Settings opened again knew nothing of it: the
// element picked was dropped with no word. The pick ends with the form it was for
describe('usePickerWindow: Settings left while a pick is under way', () => {
  beforeEach(() => {
    vi.mocked(chrome.tabs.query).mockReset();
    activeTabAt('https://chat.example.com/');
    vi.mocked(chrome.permissions.contains).mockResolvedValue(true as never);
    vi.mocked(chrome.runtime.onMessage.addListener).mockClear();
    vi.mocked(chrome.runtime.sendMessage).mockClear();
  });

  /** The messages sent to the service worker, but the START of a pick */
  const sentBesidesStarts = () => vi.mocked(chrome.runtime.sendMessage).mock.calls
    .map(([message]) => message as { type?: string })
    .filter((message) => message.type !== 'START_ELEMENT_PICKER');

  it('while it picks on the page: the service worker is asked to end that pick, by its name', async () => {
    const { unmount } = await pickingOnTab1();

    unmount();

    expect(sentBesidesStarts()).toEqual([{ type: 'STOP_ELEMENT_PICKER', data: { pickId: sentPickId() } }]);
  });

  it('while Chrome asks for the site: the permission granted since starts no picker', async () => {
    vi.mocked(chrome.permissions.contains).mockResolvedValue(false as never);
    let answer: (granted: boolean) => void = () => undefined;
    vi.mocked(chrome.permissions.request).mockImplementation((() => new Promise<boolean>((resolve) => { answer = resolve; })) as never);
    const { result, unmount } = renderHook(() => usePickerWindow({ interfaceMode: 'sidepanel', siteConfigs: {}, customSites: [] }));
    let start: Promise<void> = Promise.resolve();
    act(() => { start = result.current.startElementPicker(); });
    await waitFor(() => { expect(chrome.permissions.request).toHaveBeenCalledTimes(1); });

    unmount();
    answer(true);
    await start;

    expect(sentPickId()).toBeUndefined();
    expect(sentBesidesStarts()).not.toContainEqual(expect.objectContaining({ type: 'STOP_ELEMENT_PICKER' }));
    expect(permissionRequestUnderWay()).toBe(false);
  });

  it('before the start has its answer: that pick ends too', async () => {
    vi.mocked(chrome.runtime.sendMessage).mockImplementation((() => new Promise(() => undefined)) as never);
    const { result, unmount } = renderHook(() => usePickerWindow({ interfaceMode: 'sidepanel', siteConfigs: {}, customSites: [] }));
    act(() => { void result.current.startElementPicker(); });
    await waitFor(() => { expect(sentPickId()).toEqual(expect.any(String)); });

    unmount();

    expect(sentBesidesStarts()).toEqual([{ type: 'STOP_ELEMENT_PICKER', data: { pickId: sentPickId() } }]);
  });

  it('once the pick has ended, or with none started: nothing is asked', async () => {
    const { unmount } = await pickingOnTab1();
    fromTheServiceWorker({ type: 'ELEMENT_PICKER_RESULT', data: { selector: '#notes', hostname: 'chat.example.com', pickId: sentPickId() } });
    unmount();
    renderHook(() => usePickerWindow({ interfaceMode: 'sidepanel', siteConfigs: {}, customSites: [] })).unmount();

    expect(sentBesidesStarts()).toEqual([]);
  });
});

// The form given up while Settings stays (Cancel, the "Add a custom site" row, the site added): the hook
// forgot its pick, whose picker stayed on the page, and the element clicked was dropped with no word
describe('usePickerWindow: the pick a reset gives up (My-Prompt-Manager-nzbl)', () => {
  beforeEach(() => {
    vi.mocked(chrome.tabs.query).mockReset();
    activeTabAt('https://chat.example.com/');
    vi.mocked(chrome.permissions.contains).mockResolvedValue(true as never);
    vi.mocked(chrome.runtime.onMessage.addListener).mockClear();
    vi.mocked(chrome.runtime.sendMessage).mockClear();
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  const stopsSent = () => vi.mocked(chrome.runtime.sendMessage).mock.calls
    .map(([message]) => message as { type?: string; data?: unknown })
    .filter((message) => message.type === 'STOP_ELEMENT_PICKER')
    .map((message) => message.data);

  it.each([
    ['the side panel', 'sidepanel', '/src/sidepanel.html'],
    ['the picker window', 'popup', '/src/popup.html?picker=true&originalTabId=1']
  ] as const)('in %s: that pick ends, by its name, once, leaving Settings after it included', async (_surface, interfaceMode, address) => {
    window.history.replaceState(null, '', address);
    vi.mocked(chrome.tabs.get).mockResolvedValue({ id: 1, url: 'https://chat.example.com/' } as never);
    const { result, unmount } = await pickingOnTab1(interfaceMode);

    act(() => { result.current.resetPickerState(); });
    expect(result.current.pickerState.pickingElement).toBe(false);
    act(() => { result.current.resetPickerState(); });
    unmount();

    expect(stopsSent()).toEqual([{ pickId: sentPickId() }]);
  });

  it.each([
    ['its element was clicked', 'ELEMENT_PICKER_RESULT'],
    ['the page cancelled it, or another surface replaced it', 'ELEMENT_PICKER_CANCELLED']
  ])('nothing is sent for a pick that ended as %s', async (_how, type) => {
    const { result, unmount } = await pickingOnTab1();
    fromTheServiceWorker({ type, data: { tabId: 1, selector: '#notes', pickId: sentPickId() } });

    act(() => { result.current.resetPickerState(); });
    unmount();

    expect(stopsSent()).toEqual([]);
  });

  it('a pick started right after goes on: its element comes back, and only the one given up is ended', async () => {
    const { result } = await pickingOnTab1();
    const givenUp = sentPickId();
    act(() => { result.current.resetPickerState(); });
    await act(async () => { await result.current.startElementPicker(); });
    const next = sentPickId();
    expect(next).not.toBe(givenUp);

    fromTheServiceWorker({ type: 'ELEMENT_PICKER_RESULT', data: { selector: '#notes', hostname: 'chat.example.com', pickId: next } });

    expect(result.current.pickerState).toMatchObject({ pickingElement: false, customSelector: '#notes' });
    expect(stopsSent()).toEqual([{ pickId: givenUp }]);
  });

  /** The messages that open a picker, or the window that picks */
  const opened = () => vi.mocked(chrome.runtime.sendMessage).mock.calls
    .map(([message]) => (message as { type?: string }).type)
    .filter((type) => type === 'START_ELEMENT_PICKER' || type === 'OPEN_PICKER_WINDOW');

  /** Pick Element pressed on a site Chrome is asked for: the test answers for the user */
  const askedForTheSite = async (interfaceMode: 'popup' | 'sidepanel') => {
    vi.mocked(chrome.permissions.contains).mockResolvedValue(false as never);
    vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ success: true } as never);
    let answer: (granted: boolean) => void = () => undefined;
    vi.mocked(chrome.permissions.request).mockReset();
    vi.mocked(chrome.permissions.request).mockImplementation((() => new Promise<boolean>((resolve) => { answer = resolve; })) as never);
    const { result, unmount } = renderHook(() => usePickerWindow({ interfaceMode, siteConfigs: {}, customSites: [] }));
    let start: Promise<void> = Promise.resolve();
    act(() => { start = result.current.startElementPicker(); });
    await waitFor(() => { expect(chrome.permissions.request).toHaveBeenCalledTimes(1); });
    return {
      result,
      unmount,
      grant: () => act(async () => {
        answer(true);
        await start;
      })
    };
  };

  // Copilot on PR #892: the action popup opened the picker window for a form that was gone, and closed
  it.each([
    ['the side panel', 'sidepanel', 'a reset'],
    ['the side panel', 'sidepanel', 'Settings left'],
    ['the action popup', 'popup', 'a reset'],
    ['the action popup', 'popup', 'Settings left']
  ] as const)('in %s (%s), given up by %s while Chrome asks for the site: the permission granted since opens nothing', async (_surface, interfaceMode, way) => {
    const closed = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    const { result, unmount, grant } = await askedForTheSite(interfaceMode);

    if (way === 'a reset') {
      act(() => { result.current.resetPickerState(); });
    } else {
      unmount();
    }
    await grant();

    expect(opened()).toEqual([]);
    expect(closed).not.toHaveBeenCalled();
    expect(permissionRequestUnderWay()).toBe(false);
    if (way === 'a reset') {
      expect(result.current.pickerState).toMatchObject({ startingPicker: false, pickingElement: false, pickerError: null });
    }
    closed.mockRestore();
  });

  // Copilot on PR #892: Chrome's prompt opened for a form that was gone, and the other requests waited for it
  it.each([
    ['the side panel', 'sidepanel'],
    ['the action popup', 'popup']
  ] as const)('in %s, Settings left while the site\'s permission is looked up: Chrome is asked nothing, and nothing opens', async (_surface, interfaceMode) => {
    let found: (held: boolean) => void = () => undefined;
    vi.mocked(chrome.permissions.contains).mockImplementation((() => new Promise<boolean>((resolve) => { found = resolve; })) as never);
    vi.mocked(chrome.permissions.request).mockReset();
    vi.mocked(chrome.permissions.request).mockResolvedValue(true as never);
    const { result, unmount } = renderHook(() => usePickerWindow({ interfaceMode, siteConfigs: {}, customSites: [] }));
    let start: Promise<void> = Promise.resolve();
    act(() => { start = result.current.startElementPicker(); });
    await waitFor(() => { expect(chrome.permissions.contains).toHaveBeenCalled(); });

    unmount();
    found(false);
    await start;

    expect(chrome.permissions.request).not.toHaveBeenCalled();
    expect(opened()).toEqual([]);
    expect(permissionRequestUnderWay()).toBe(false);
  });

  // Copilot on PR #892: the window opened, and its answer closed the popup, for a form that was gone
  it.each([
    ['opened', { success: true }],
    ['given up', { success: false, error: 'The element picker was stopped' }]
  ])('in the action popup, Settings left while the picker window opens: the service worker is told, by the name of its pick, and the window %s leaves the popup open', async (_what, response) => {
    const closed = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    let answer: () => void = () => undefined;
    vi.mocked(chrome.runtime.sendMessage).mockImplementation(((message: { type?: string }) => (message.type === 'OPEN_PICKER_WINDOW'
      ? new Promise((resolve) => { answer = () => { resolve(response); }; })
      : Promise.resolve({ success: true }))) as never);
    const { result, unmount } = renderHook(() => usePickerWindow({ interfaceMode: 'popup', siteConfigs: {}, customSites: [] }));
    let start: Promise<void> = Promise.resolve();
    act(() => { start = result.current.startElementPicker(); });
    await waitFor(() => { expect(opened()).toEqual(['OPEN_PICKER_WINDOW']); });
    const pickId = (vi.mocked(chrome.runtime.sendMessage).mock.lastCall?.[0] as { data?: { pickId?: unknown } } | undefined)?.data?.pickId;

    unmount();
    expect(pickId).toEqual(expect.any(String));
    expect(stopsSent()).toEqual([{ pickId }]);
    answer();
    await start;

    expect(closed).not.toHaveBeenCalled();
    expect(permissionRequestUnderWay()).toBe(false);
    closed.mockRestore();
  });

  it('in the action popup, its form still there once Chrome has the answer: the picker window opens, and the popup closes', async () => {
    const closed = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    const { grant } = await askedForTheSite('popup');

    await grant();

    expect(opened()).toEqual(['OPEN_PICKER_WINDOW']);
    expect(closed).toHaveBeenCalledTimes(1);
    closed.mockRestore();
  });
});

// The page's body itself, clicked where nothing covers it, had no selector before My-Prompt-Manager-je37
// (`body` now): the picker closed on the page and Pick Element stayed on "Picking...". A pick that names
// none ends all the same
describe('usePickerWindow: an element the page could name by no selector (My-Prompt-Manager-nzbl)', () => {
  beforeEach(() => {
    vi.mocked(chrome.tabs.query).mockReset();
    activeTabAt('https://chat.example.com/');
    vi.mocked(chrome.permissions.contains).mockResolvedValue(true as never);
    vi.mocked(chrome.runtime.onMessage.addListener).mockClear();
  });

  it('ends the pick, the element picked before kept', async () => {
    const { result } = await pickingOnTab1();
    fromTheServiceWorker({ type: 'ELEMENT_PICKER_RESULT', data: { selector: '#notes', hostname: 'chat.example.com', pickId: sentPickId() } });
    await act(async () => { await result.current.startElementPicker(); });

    fromTheServiceWorker({ type: 'ELEMENT_PICKER_RESULT', data: { selector: '', hostname: 'chat.example.com', pickId: sentPickId() } });

    expect(result.current.pickerState).toMatchObject({ pickingElement: false, pickerError: null, customSelector: '#notes' });
  });
});
