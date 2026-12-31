import { beforeEach, describe, expect, it, vi } from 'vitest';

import { withGrantedPermissionsLock } from '../../services/grantedPermissionsLock';
import { StorageManager } from '../../services/storage';
import { getChromeMock } from '../../test/mocks';
import { FakeLockManager, installNavigatorLocks } from '../../test/utils/FakeLockManager';
import { pauseRead, settle, settledWithin, slowClear } from '../../test/utils/storageGates';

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
// It leaves for another page: chrome.tabs.onUpdated tells of that one
const LEAVING_TAB = { id: 23, url: 'https://chat.example.com/slow', status: 'loading', pendingUrl: 'https://chat.example.com/next' } as chrome.tabs.Tab;
const OTHER_TAB = { id: 24, url: 'https://other.example.com/', status: 'complete' } as chrome.tabs.Tab;
const BROWSER_TAB = { id: 25, url: 'chrome://newtab/', status: 'complete' } as chrome.tabs.Tab;
const DISCARDED_TAB = { id: 26, url: 'https://chat.example.com/old', status: 'unloaded', discarded: true } as chrome.tabs.Tab;
const TABS = [HTTPS_TAB, HTTP_TAB, LEAVING_TAB, OTHER_TAB, BROWSER_TAB, DISCARDED_TAB];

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

/** The service worker's answer waits for no tab (My-Prompt-Manager-uyew): waits for its attempts to end */
const attemptsEnded = () => new Promise((resolve) => { setTimeout(resolve, 20); });

/** The answer, or 'none' when it does not come: a page that never answers must not hold it */
const answerOf = (sent: Promise<unknown>): Promise<unknown> =>
  Promise.race([sent, new Promise((resolve) => { setTimeout(() => { resolve('none'); }, 200); })]);

/**
 * The page of a tab runs no script, as while an alert() of it is open, until the test lets it. Every
 * other tab answers
 */
const holdThePageOf = (tabId: number | undefined): (() => void) => {
  let letItAnswer: () => void = () => undefined;
  const held = new Promise<void>((resolve) => { letItAnswer = resolve; });
  vi.mocked(chrome.scripting.executeScript).mockImplementation((async (injection: { target: { tabId: number }; func?: () => unknown }) => {
    if (injection.target.tabId === tabId) {
      await held;
    }
    return [{ result: injection.func ? injection.func() : undefined }];
  }) as never);
  return letItAnswer;
};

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
    await attemptsEnded();

    expect(chrome.permissions.request).not.toHaveBeenCalled();
    expect(Logger.error).not.toHaveBeenCalled();
    expect(injectedTabs()).toEqual([HTTPS_TAB.id, HTTP_TAB.id]);
    // One that leaves gets it from chrome.tabs.onUpdated on its next page; no other tab is touched
    expect(touchedTabs()).toEqual([HTTPS_TAB.id, HTTP_TAB.id]);
    expect(Logger.warn).not.toHaveBeenCalled();
  });

  // Chrome says nothing as such a page is done: it would wait for a reload (My-Prompt-Manager-1c88)
  it('a tab whose page still loads a frame it added gets the content script too', async () => {
    const loadingAFrame = { ...HTTPS_TAB, status: 'loading' } as chrome.tabs.Tab;
    givenChrome([loadingAFrame, LEAVING_TAB], ['https://chat.example.com/*']);
    const { send } = await startServiceWorker();

    await send('REQUEST_PERMISSION', { origins: ['https://chat.example.com/*'] });
    await attemptsEnded();

    expect(injectedTabs()).toEqual([loadingAFrame.id]);
  });

  // My-Prompt-Manager-tr4z: the row of a Custom site says that an access allowed, and held no more, is off
  it.each([
    ['added again, removed since: afresh', [], ['https://notes.example.com/*', 'https://chat.example.com/*']],
    ['stored: with what was allowed before', [CUSTOM_SITE], ['http://chat.example.com/*', 'https://notes.example.com/*', 'https://chat.example.com/*']],
    ['stored, turned off: with what was allowed before', [{ ...CUSTOM_SITE, enabled: false }], ['http://chat.example.com/*', 'https://notes.example.com/*', 'https://chat.example.com/*']]
  ])('records the origins allowed of a site %s, another site\'s kept', async (_site, sites, recorded) => {
    await givenSites(sites);
    await chrome.storage.local.set({ grantedPermissions: ['http://chat.example.com/*', 'https://notes.example.com/*'] });
    givenChrome([], ['https://chat.example.com/*']);
    const { send } = await startServiceWorker();

    await send('REQUEST_PERMISSION', { origins: ['https://chat.example.com/*'] });

    expect((await chrome.storage.local.get('grantedPermissions')).grantedPermissions).toEqual(recorded);
  });

  it('keeps what Chrome still holds of a hostname no stored site has: Pick Element was allowed it just before Add Site asked', async () => {
    await givenSites([]);
    await chrome.storage.local.set({ grantedPermissions: ['http://chat.example.com/*'] });
    givenChrome([], ['https://chat.example.com/*', 'http://chat.example.com/*']);
    const { send } = await startServiceWorker();

    await send('REQUEST_PERMISSION', { origins: ['https://chat.example.com/*'] });

    expect((await chrome.storage.local.get('grantedPermissions')).grantedPermissions).toEqual(['http://chat.example.com/*', 'https://chat.example.com/*']);
  });

  it.each([
    ['the Site settings', () => {
      const get = vi.mocked(chrome.storage.local.get);
      const read = get.getMockImplementation() as (keys: unknown) => Promise<unknown>;
      get.mockImplementation(((keys: unknown) =>
        [keys].flat().includes('promptLibrarySettings') ? Promise.reject(new Error('storage unavailable')) : read(keys)) as never);
    }],
    ['what Chrome holds', () => {
      vi.mocked(chrome.permissions.contains).mockImplementation((({ origins = [] }: chrome.permissions.Permissions) =>
        origins.includes('http://chat.example.com/*') ? Promise.reject(new Error('unavailable')) : Promise.resolve(true)) as never);
    }]
  ])('a read of %s that fails drops nothing from the record: the origin just allowed is added, no error logged', async (_what, failTheRead) => {
    await givenSites([]);
    await chrome.storage.local.set({ grantedPermissions: ['http://chat.example.com/*'] });
    givenChrome([], ['https://chat.example.com/*']);
    const { send, Logger } = await startServiceWorker();
    await attemptsEnded();
    failTheRead();

    await expect(send('REQUEST_PERMISSION', { origins: ['https://chat.example.com/*'] })).resolves.toEqual({ success: true });

    expect((await chrome.storage.local.get('grantedPermissions')).grantedPermissions).toEqual(['http://chat.example.com/*', 'https://chat.example.com/*']);
    expect(Logger.error).not.toHaveBeenCalled();
  });

  it('origins Chrome does not hold: nothing is asked, no tab is touched and no error is logged', async () => {
    givenChrome(TABS, []);
    const { send, Logger } = await startServiceWorker();

    await expect(send('REQUEST_PERMISSION', { origins: ['https://chat.example.com/*'] })).resolves.toEqual({ success: false });
    await attemptsEnded();

    expect(chrome.permissions.request).not.toHaveBeenCalled();
    expect(touchedTabs()).toEqual([]);
    expect(Logger.error).not.toHaveBeenCalled();
  });

  it('only the https origin of a site granted: its http tab is not touched', async () => {
    givenChrome(TABS, ['https://chat.example.com/*']);
    const { send, Logger } = await startServiceWorker();

    await send('REQUEST_PERMISSION', { origins: ['https://chat.example.com/*'] });
    await attemptsEnded();

    expect(touchedTabs()).toEqual([HTTPS_TAB.id]);
    expect(injectedTabs()).toEqual([HTTPS_TAB.id]);
    expect(Logger.warn).not.toHaveBeenCalled();
  });

  it('a wildcard host: only the tabs of a site that is on get the content script', async () => {
    givenChrome(TABS, ['https://*.example.com/*']);
    const { send, Logger } = await startServiceWorker();

    await expect(send('REQUEST_PERMISSION', { origins: ['https://*.example.com/*'] })).resolves.toEqual({ success: true });
    await attemptsEnded();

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
    await attemptsEnded();

    expect(touchedTabs()).toEqual([]);
    expect(Logger.error).not.toHaveBeenCalled();
  });

  it('a message that names no origin touches no tab', async () => {
    givenChrome(TABS, ['https://chat.example.com/*']);
    const { send, Logger } = await startServiceWorker();

    await expect(send('REQUEST_PERMISSION', {})).resolves.toEqual({ success: false });
    await attemptsEnded();

    expect(touchedTabs()).toEqual([]);
    expect(Logger.error).not.toHaveBeenCalled();
  });

  it('the list of the origins granted that cannot be written costs the tabs nothing', async () => {
    givenChrome(TABS, ['https://chat.example.com/*']);
    const { send, Logger } = await startServiceWorker();
    vi.mocked(chrome.storage.local.set).mockRejectedValue(new Error('QUOTA_BYTES quota exceeded'));

    await send('REQUEST_PERMISSION', { origins: ['https://chat.example.com/*'] });
    await attemptsEnded();

    expect(injectedTabs()).toEqual([HTTPS_TAB.id]);
    expect(Logger.error).toHaveBeenCalledTimes(1);
  });
});

// My-Prompt-Manager-x1fg: the record is read, changed and written back under a lock of its own
describe('background: the record of the origins allowed, changed from two places at once (REQUEST_PERMISSION)', () => {
  const HTTPS_ORIGIN = 'https://chat.example.com/*';
  const HTTP_ORIGIN = 'http://chat.example.com/*';
  const NOTES_ORIGIN = 'https://notes.example.com/*';
  /** An operation that waits for a lock nobody lets go of fails its test before Vitest's own 5 s do */
  const BOUND_MS = 3000;

  const recorded = async (): Promise<unknown> => (await chrome.storage.local.get('grantedPermissions')).grantedPermissions;

  it('two requests at once, from two windows: the record holds the origins of both', async () => {
    await givenSites([CUSTOM_SITE]);
    givenChrome([], [HTTPS_ORIGIN, NOTES_ORIGIN]);
    const { send } = await startServiceWorker();

    await Promise.all([HTTPS_ORIGIN, NOTES_ORIGIN].map((origin) => send('REQUEST_PERMISSION', { origins: [origin] })));

    expect(await recorded()).toEqual([HTTPS_ORIGIN, NOTES_ORIGIN]);
  });

  it('keeps an origin another window is granted while a request finds that Chrome does not hold it', async () => {
    await givenSites([]);
    await chrome.storage.local.set({ grantedPermissions: [HTTP_ORIGIN] });
    const granted = [HTTPS_ORIGIN];
    givenChrome([], granted);
    const { send } = await startServiceWorker();
    await attemptsEnded();
    // Chrome's answer on http, read before the other window is granted it, comes after
    const contains = vi.mocked(chrome.permissions.contains);
    const read = contains.getMockImplementation() as unknown as (permissions: chrome.permissions.Permissions) => Promise<boolean>;
    let letItAnswer: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { letItAnswer = resolve; });
    const readBefore = new Promise<void>((reached) => {
      contains.mockImplementation((async (permissions: chrome.permissions.Permissions) => {
        const answer = await read(permissions);
        if (!answer) {
          reached();
          await held;
        }
        return answer;
      }) as never);
    });

    const first = send('REQUEST_PERMISSION', { origins: [HTTPS_ORIGIN] });
    await readBefore;
    granted.push(HTTP_ORIGIN);
    const second = send('REQUEST_PERMISSION', { origins: [HTTP_ORIGIN] });
    await attemptsEnded();
    letItAnswer();
    await Promise.all([first, second]);

    expect(await recorded()).toEqual([HTTPS_ORIGIN, HTTP_ORIGIN]);
  });

  describe.each([
    ['Clear All Data', () => StorageManager.getInstance().clearAllData()],
    ['Reset Data', () => StorageManager.getInstance().resetData()]
  ])('%s in another window', (_name, clear) => {
    beforeEach(async () => {
      await givenSites([CUSTOM_SITE]);
      await chrome.storage.local.set({ grantedPermissions: [NOTES_ORIGIN] });
      givenChrome([], [HTTPS_ORIGIN]);
    });

    it('during a request that has read the record: the old origins do not come back', async () => {
      const { send } = await startServiceWorker();
      const { reached, resume } = pauseRead('grantedPermissions');

      const answered = send('REQUEST_PERMISSION', { origins: [HTTPS_ORIGIN] });
      await reached;
      const cleared = clear();
      await settle();
      resume();
      await settledWithin(BOUND_MS, Promise.all([answered, cleared]));

      // It waited for the request, whose origin it cleared with the rest
      expect(await chrome.storage.local.get(null)).toEqual({});
    });

    it('running as a request comes: the origin just allowed alone is recorded, on the emptied store', async () => {
      const { send } = await startServiceWorker();
      const removing = slowClear();

      const cleared = clear();
      await removing;
      const answered = send('REQUEST_PERMISSION', { origins: [HTTPS_ORIGIN] });

      await expect(settledWithin(BOUND_MS, Promise.all([answered, cleared]))).resolves.toEqual([{ success: true }, undefined]);
      expect(await chrome.storage.local.get(null)).toEqual({ grantedPermissions: [HTTPS_ORIGIN] });
    });
  });

  // One that held it as it asked for another could wait for Clear All Data, which waits for this one
  it('takes the lock of the record alone, never with another', async () => {
    await givenSites([CUSTOM_SITE]);
    givenChrome(TABS, [HTTPS_ORIGIN]);
    const { send } = await startServiceWorker();
    await attemptsEnded();
    const locks = new FakeLockManager();
    installNavigatorLocks(locks);

    await send('REQUEST_PERMISSION', { origins: [HTTPS_ORIGIN] });
    await attemptsEnded();

    expect(locks.log).toEqual(['acquire GrantedPermissions:grantedPermissions', 'release GrantedPermissions:grantedPermissions']);
  });

  it('the lock held in another window, as while it clears all data: the open tabs get the content script meanwhile, the answer comes after', async () => {
    await givenSites([CUSTOM_SITE]);
    givenChrome(TABS, [HTTPS_ORIGIN]);
    const { send } = await startServiceWorker();
    let letGo: () => void = () => undefined;
    let held: Promise<void> = Promise.resolve();
    await new Promise<void>((holding) => {
      held = withGrantedPermissionsLock(() => new Promise<void>((resolve) => {
        letGo = resolve;
        holding();
      }));
    });

    const answered = send('REQUEST_PERMISSION', { origins: [HTTPS_ORIGIN] });
    await vi.waitFor(() => { expect(injectedTabs()).toEqual([HTTPS_TAB.id]); });
    await expect(answerOf(answered)).resolves.toBe('none');
    expect(await recorded()).toBeUndefined();

    letGo();
    await held;
    await expect(settledWithin(BOUND_MS, answered)).resolves.toEqual({ success: true });
    expect(await recorded()).toEqual([HTTPS_ORIGIN]);
  });

  it('a record that cannot be written lets go of the lock: the next request is recorded', async () => {
    await givenSites([CUSTOM_SITE]);
    givenChrome([], [HTTPS_ORIGIN, NOTES_ORIGIN]);
    const { send } = await startServiceWorker();
    await attemptsEnded();
    vi.mocked(chrome.storage.local.set).mockRejectedValueOnce(new Error('QUOTA_BYTES quota exceeded'));

    await expect(send('REQUEST_PERMISSION', { origins: [HTTPS_ORIGIN] })).resolves.toMatchObject({ success: false });
    await expect(settledWithin(BOUND_MS, send('REQUEST_PERMISSION', { origins: [NOTES_ORIGIN] }))).resolves.toEqual({ success: true });

    expect(await recorded()).toEqual([NOTES_ORIGIN]);
  });
});

describe('background: a page that answers no script, as while a dialog of it is open (My-Prompt-Manager-uyew)', () => {
  const ORIGINS = ['https://chat.example.com/*', 'http://chat.example.com/*'];

  beforeEach(async () => {
    await givenSites([CUSTOM_SITE]);
    givenChrome(TABS, ORIGINS);
  });

  it.each([
    ['REQUEST_PERMISSION', { origins: ORIGINS }],
    ['REQUEST_INJECTION', { tabId: HTTPS_TAB.id }]
  ])('%s is answered without waiting for the tab, which gets the content script once its page answers', async (type, data) => {
    const letItAnswer = holdThePageOf(HTTPS_TAB.id);
    const { send } = await startServiceWorker();

    await expect(answerOf(send(type, data))).resolves.toEqual({ success: true });
    expect(injectedTabs()).not.toContain(HTTPS_TAB.id);

    letItAnswer();
    await attemptsEnded();
    expect(injectedTabs()).toContain(HTTPS_TAB.id);
  });

  it('the other tabs of the site do not wait for it', async () => {
    holdThePageOf(HTTPS_TAB.id);
    const { send } = await startServiceWorker();

    void send('REQUEST_PERMISSION', { origins: ORIGINS });
    await attemptsEnded();

    expect(injectedTabs()).toEqual([HTTP_TAB.id]);
  });

  // Attempts that run together each find no content script in the page, and each add one
  it('four attempts asked for meanwhile run one after the other once it answers, and the tab gets the script once', async () => {
    const letItAnswer = holdThePageOf(HTTPS_TAB.id);
    const { send } = await startServiceWorker();
    const page = window as { __promptLibraryInjected?: boolean };
    const runScript = vi.mocked(chrome.scripting.executeScript).getMockImplementation() as (injection: { files?: string[] }) => Promise<unknown>;
    let running = 0;
    let mostAtOnce = 0;
    vi.mocked(chrome.scripting.executeScript).mockImplementation((async (injection: { files?: string[] }) => {
      running++;
      mostAtOnce = Math.max(mostAtOnce, running);
      try {
        const result = await runScript(injection);
        await new Promise((resolve) => { setTimeout(resolve, 1); });
        // The content script marks its page
        page.__promptLibraryInjected ??= injection.files ? true : undefined;
        return result;
      } finally {
        running--;
      }
    }) as never);

    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        void send('REQUEST_INJECTION', { tabId: HTTPS_TAB.id });
      }
      await attemptsEnded();
      letItAnswer();
      // Each of the four looks for the script in the page
      await vi.waitFor(() => { expect(vi.mocked(chrome.scripting.executeScript).mock.calls.length).toBeGreaterThanOrEqual(6); });
      await attemptsEnded();

      expect(mostAtOnce).toBe(1);
      expect(injectedTabs()).toEqual([HTTPS_TAB.id]);
    } finally {
      delete page.__promptLibraryInjected;
    }
  });

  it('a site turned off meanwhile: its tab gets nothing', async () => {
    const letItAnswer = holdThePageOf(HTTPS_TAB.id);
    const { send, Logger } = await startServiceWorker();
    void send('REQUEST_INJECTION', { tabId: HTTPS_TAB.id });
    await attemptsEnded();
    expect(touchedTabs()).toEqual([HTTPS_TAB.id]);

    await givenSites([{ ...CUSTOM_SITE, enabled: false }]);
    letItAnswer();
    await attemptsEnded();

    expect(injectedTabs()).toEqual([]);
    expect(Logger.error).not.toHaveBeenCalled();
  });

  it('a tab moved meanwhile to a site Chrome granted that is off: it gets nothing', async () => {
    const tab = { ...HTTPS_TAB };
    await givenSites([CUSTOM_SITE, { ...CUSTOM_SITE, hostname: 'other.example.com', enabled: false }]);
    givenChrome([tab], [...ORIGINS, 'https://other.example.com/*']);
    const letItAnswer = holdThePageOf(tab.id);
    const { send, Logger } = await startServiceWorker();
    void send('REQUEST_INJECTION', { tabId: tab.id });
    await attemptsEnded();

    tab.url = 'https://other.example.com/';
    letItAnswer();
    await attemptsEnded();

    expect(injectedTabs()).toEqual([]);
    expect(Logger.error).not.toHaveBeenCalled();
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
    await attemptsEnded();

    expect(injectedTabs()).toEqual([HTTPS_TAB.id]);
  });

  // The attempt REQUEST_PERMISSION started, before the save, may still be running, the Site settings read
  // without the site: the tab got nothing when this message joined it
  it('an attempt that read the site as not added yet still running: its tab gets the content script', async () => {
    await givenSites([]);
    const { send } = await startServiceWorker();
    const read = vi.mocked(chrome.storage.local.get).getMockImplementation();
    let endTheRead: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { endTheRead = resolve; });
    vi.mocked(chrome.storage.local.get).mockImplementationOnce((async (keys: string[]) => {
      const stored = await (read as unknown as (keys: string[]) => Promise<unknown>)(keys);
      await held;
      return stored;
    }) as never);
    void send('REQUEST_INJECTION', { tabId: HTTPS_TAB.id });
    await attemptsEnded();

    await givenSites([CUSTOM_SITE]);
    void send('REQUEST_INJECTION', { tabId: HTTPS_TAB.id });
    endTheRead();
    await attemptsEnded();

    expect(injectedTabs()).toEqual([HTTPS_TAB.id]);
  });

  it.each([
    ['turned off', [{ ...CUSTOM_SITE, enabled: false }]],
    ['removed', []]
  ])('a site %s meanwhile: nothing is added to its tab', async (_change, customSites) => {
    await givenSites(customSites);
    const { send } = await startServiceWorker();

    await send('REQUEST_INJECTION', { tabId: HTTPS_TAB.id });
    await attemptsEnded();

    expect(touchedTabs()).toEqual([]);
  });
});
