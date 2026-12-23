import { beforeEach, describe, expect, it, vi } from 'vitest';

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

const CUSTOM_SITE = { hostname: 'chat.example.com', displayName: 'Example chat', enabled: true, dateAdded: 1 };
const HTTPS_TAB = { id: 21, url: 'https://chat.example.com/thread', status: 'complete' } as chrome.tabs.Tab;
const HTTP_TAB = { id: 22, url: 'http://chat.example.com:3000/thread', status: 'complete' } as chrome.tabs.Tab;
const LOADING_TAB = { id: 23, url: 'https://chat.example.com/slow', status: 'loading' } as chrome.tabs.Tab;
const OTHER_TAB = { id: 24, url: 'https://other.example.com/', status: 'complete' } as chrome.tabs.Tab;
const BROWSER_TAB = { id: 25, url: 'chrome://newtab/', status: 'complete' } as chrome.tabs.Tab;
const TABS = [HTTPS_TAB, HTTP_TAB, LOADING_TAB, OTHER_TAB, BROWSER_TAB];

/** Chrome's match pattern `<scheme>://<host>/*` against an address: every port, `*.` for any subdomain, a `*` scheme for http and https */
const matches = (pattern: string, address: string): boolean => {
  const [, scheme = '', host = ''] = /^(\*|https?):\/\/([^/]+)\/\*$/.exec(pattern) ?? [];
  const url = new URL(address);
  const schemeMatches = scheme === '*' ? /^https?:$/.test(url.protocol) : url.protocol === `${scheme}:`;
  const hostMatches = host === '*' || url.hostname === host || (host.startsWith('*.') && url.hostname.endsWith(host.slice(1)));
  return schemeMatches && hostMatches;
};

/** Whether an origin pattern is inside a granted one: the same scheme, the same host or one the granted wildcard covers */
const covers = (granted: string, origin: string): boolean => granted === origin || matches(granted, origin.replace('*.', 'any.'));

/** The tabs Chrome has open, and the origins it granted */
const givenChrome = (tabs: chrome.tabs.Tab[], granted: string[]): void => {
  vi.mocked(chrome.permissions.contains).mockImplementation((async ({ origins = [] }: chrome.permissions.Permissions) =>
    origins.every((origin) => granted.some((held) => covers(held, origin)))) as never);
  // A call with no user gesture, as the service worker's are once the click's 5 s have passed
  vi.mocked(chrome.permissions.request).mockRejectedValue(new Error('This function must be called during a user gesture') as never);
  vi.mocked(chrome.tabs.query).mockImplementation((async ({ url, status }: chrome.tabs.QueryInfo) => {
    // Chrome takes an empty list as no filter
    const patterns = url === undefined ? [] : [url].flat();
    return tabs.filter((tab) => (status === undefined || tab.status === status)
      && (patterns.length === 0 || patterns.some((pattern) => matches(pattern, tab.url ?? ''))));
  }) as never);
  vi.mocked(chrome.tabs.get).mockImplementation((async (tabId: number) => tabs.find((tab) => tab.id === tabId)) as never);
  // A function runs in the page (here, the test's document): no content script there yet
  vi.mocked(chrome.scripting.executeScript).mockImplementation((async (injection: { func?: () => unknown }) =>
    [{ result: injection.func ? injection.func() : undefined }]) as never);
};

const givenSites = (customSites: unknown[]): Promise<void> =>
  chrome.storage.local.set({ promptLibrarySettings: { platformChoices: {}, customSites } });

/**
 * Loads the service worker afresh, as Chrome does when it starts it again for a message: nothing it held
 * in memory is left. Returns what sends it a message and waits for its answer, and its Logger
 */
async function startServiceWorker() {
  vi.resetModules();
  const addListener = vi.mocked(getChromeMock().runtime.onMessage.addListener);
  addListener.mockClear();
  await import('../background');
  const Logger = await import('../../utils/logger');
  const listener = addListener.mock.calls.at(-1)?.[0] as unknown as MessageListener;
  const send = (type: string, data: Record<string, unknown>): Promise<unknown> =>
    new Promise((resolve) => { listener({ type, data }, {}, resolve); });
  return { send, Logger };
}

/** The tabs a script was run in, the probes included */
const touchedTabs = (): (number | undefined)[] =>
  [...new Set(vi.mocked(chrome.scripting.executeScript).mock.calls.map(([injection]) => injection.target.tabId))];

/** The tabs that got the content script's file */
const injectedTabs = (): (number | undefined)[] =>
  vi.mocked(chrome.scripting.executeScript).mock.calls
    .filter(([injection]) => 'files' in injection)
    .map(([injection]) => injection.target.tabId);

/**
 * REQUEST_PERMISSION: a page of the extension says Chrome granted origins. The person may have answered
 * Chrome's prompt long after the click, when no call of the service worker has a user gesture any more
 * (My-Prompt-Manager-uyew)
 */
describe('background: the open tabs of a site Chrome granted (REQUEST_PERMISSION)', () => {
  beforeEach(async () => {
    await givenSites([CUSTOM_SITE]);
  });

  it('origins already granted: Chrome is asked for nothing, no error is logged, and each open tab of them gets the content script', async () => {
    givenChrome(TABS, ['https://chat.example.com/*', 'http://chat.example.com/*']);
    const { send, Logger } = await startServiceWorker();

    await expect(send('REQUEST_PERMISSION', { origins: ['https://chat.example.com/*', 'http://chat.example.com/*'] })).resolves.toEqual({ success: true });

    expect(chrome.permissions.request).not.toHaveBeenCalled();
    expect(Logger.error).not.toHaveBeenCalled();
    expect(injectedTabs()).toEqual([HTTPS_TAB.id, HTTP_TAB.id]);
    // A tab still loading gets it from chrome.tabs.onUpdated once loaded; no other tab is touched
    expect(touchedTabs()).toEqual([HTTPS_TAB.id, HTTP_TAB.id]);
    expect(Logger.warn).not.toHaveBeenCalled();
  });

  it('origins Chrome does not hold: nothing is asked, no tab is touched and no error is logged', async () => {
    givenChrome(TABS, []);
    const { send, Logger } = await startServiceWorker();

    await expect(send('REQUEST_PERMISSION', { origins: ['https://chat.example.com/*'] })).resolves.toEqual({ success: false });

    expect(chrome.permissions.request).not.toHaveBeenCalled();
    expect(touchedTabs()).toEqual([]);
    expect(Logger.error).not.toHaveBeenCalled();
  });

  it('only the https origin of a site granted: its http tab is not touched', async () => {
    givenChrome(TABS, ['https://chat.example.com/*']);
    const { send, Logger } = await startServiceWorker();

    await send('REQUEST_PERMISSION', { origins: ['https://chat.example.com/*'] });

    expect(touchedTabs()).toEqual([HTTPS_TAB.id]);
    expect(injectedTabs()).toEqual([HTTPS_TAB.id]);
    expect(Logger.warn).not.toHaveBeenCalled();
  });

  it('a wildcard host: only the tabs of a site that is on get the content script', async () => {
    givenChrome(TABS, ['https://*.example.com/*']);
    const { send, Logger } = await startServiceWorker();

    await expect(send('REQUEST_PERMISSION', { origins: ['https://*.example.com/*'] })).resolves.toEqual({ success: true });

    expect(touchedTabs()).toEqual([HTTPS_TAB.id]);
    expect(Logger.error).not.toHaveBeenCalled();
  });

  it.each([
    ['turned off', [{ ...CUSTOM_SITE, enabled: false }]],
    ['removed', []]
  ])('a site %s while Chrome asked: nothing is added to its tabs', async (_change, customSites) => {
    await givenSites(customSites);
    givenChrome(TABS, ['https://chat.example.com/*']);
    const { send, Logger } = await startServiceWorker();

    await expect(send('REQUEST_PERMISSION', { origins: ['https://chat.example.com/*'] })).resolves.toEqual({ success: true });

    expect(touchedTabs()).toEqual([]);
    expect(Logger.error).not.toHaveBeenCalled();
  });

  it('a message that names no origin touches no tab', async () => {
    givenChrome(TABS, ['https://chat.example.com/*']);
    const { send, Logger } = await startServiceWorker();

    await expect(send('REQUEST_PERMISSION', {})).resolves.toEqual({ success: false });

    expect(touchedTabs()).toEqual([]);
    expect(Logger.error).not.toHaveBeenCalled();
  });

  it('the list of the origins granted that cannot be written costs the tabs nothing', async () => {
    givenChrome(TABS, ['https://chat.example.com/*']);
    const { send, Logger } = await startServiceWorker();
    vi.mocked(chrome.storage.local.set).mockRejectedValue(new Error('QUOTA_BYTES quota exceeded'));

    await send('REQUEST_PERMISSION', { origins: ['https://chat.example.com/*'] });

    expect(injectedTabs()).toEqual([HTTPS_TAB.id]);
    expect(Logger.error).toHaveBeenCalledTimes(1);
  });
});

describe('background: the open tab of a site just added (REQUEST_INJECTION)', () => {
  beforeEach(() => {
    givenChrome(TABS, ['https://chat.example.com/*']);
  });

  it('a site that is on: its tab gets the content script', async () => {
    await givenSites([CUSTOM_SITE]);
    const { send } = await startServiceWorker();

    await expect(send('REQUEST_INJECTION', { tabId: HTTPS_TAB.id })).resolves.toEqual({ success: true });

    expect(injectedTabs()).toEqual([HTTPS_TAB.id]);
  });

  it.each([
    ['turned off', [{ ...CUSTOM_SITE, enabled: false }]],
    ['removed', []]
  ])('a site %s meanwhile: nothing is added to its tab', async (_change, customSites) => {
    await givenSites(customSites);
    const { send } = await startServiceWorker();

    await send('REQUEST_INJECTION', { tabId: HTTPS_TAB.id });

    expect(touchedTabs()).toEqual([]);
  });
});
