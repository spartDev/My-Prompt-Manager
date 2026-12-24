import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { ICON_PLACEMENT_REPAIRS_KEY } from '../../services/iconPlacementRepairs';
import { withoutWritten } from '../../test/helpers/icon-placement-repairs';
import { getChromeMock } from '../../test/mocks';

vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn()
}));

type MessageListener = (
  message: { type: string; attempt?: string; data?: Record<string, unknown> },
  sender: chrome.runtime.MessageSender,
  sendResponse: (response?: unknown) => void
) => boolean | undefined;

const CLAUDE_TAB = { id: 7, windowId: 3, url: 'https://claude.ai/new', active: true } as chrome.tabs.Tab;
const SEND_BUTTON = 'button[aria-label="Send"]';

/**
 * Loads the service worker afresh, as Chrome does when it starts it again: nothing it held in
 * memory is left, while chrome.storage keeps what was written. Returns its runtime.onMessage listener.
 */
async function startServiceWorker(): Promise<MessageListener> {
  vi.resetModules();
  const addListener = vi.mocked(getChromeMock().runtime.onMessage.addListener);
  addListener.mockClear();
  await import('../background');
  const listener = addListener.mock.calls[addListener.mock.calls.length - 1]?.[0];
  if (!listener) {
    throw new Error('The service worker did not register a runtime.onMessage listener');
  }
  return listener as unknown as MessageListener;
}

/** The attempt the last activation sent to the tab names: the start whose picker the page holds */
const lastAttempt = (tabId: number | undefined) => vi.mocked(chrome.tabs.sendMessage).mock.calls
  .filter(([sentTo, message]) => sentTo === tabId && (message as { type?: string }).type === 'ACTIVATE_ELEMENT_PICKER')
  .map(([, message]) => (message as { attempt?: string }).attempt)
  .at(-1);

/**
 * Sends a message to the service worker and waits for its answer. An ELEMENT_SELECTED names the start of
 * the last activation sent to its tab, as the page's picker does, unless the test gives it an `attempt`
 */
function send(listener: MessageListener, message: { type: string; attempt?: string; data?: Record<string, unknown> }, sender: chrome.runtime.MessageSender = {}): Promise<unknown> {
  const sent = message.type === 'ELEMENT_SELECTED' ? { attempt: lastAttempt(sender.tab?.id), ...message } : message;
  return new Promise((resolve) => {
    listener(sent, sender, resolve);
  });
}

/** Chrome's answer to runtime.sendMessage when no extension page is open to receive it */
const NO_RECEIVER = 'Could not establish connection. Receiving end does not exist.';

/** The ELEMENT_PICKER_CANCELLED notices the service worker sent the extension pages, in order */
const toldCancelled = () => vi.mocked(chrome.runtime.sendMessage).mock.calls
  .map(([message]) => message as { type?: string })
  .filter((message) => message.type === 'ELEMENT_PICKER_CANCELLED');
/** The notice that the pick a page named `pickId` ended in the tab (My-Prompt-Manager-nzbl) */
const pickCancelled = (tabId: number | undefined, pickId: string) => ({ type: 'ELEMENT_PICKER_CANCELLED', data: { tabId, pickId } });
/** The activations sent to the tabs, each answered, or failed, only when the test says */
const holdPickActivations = () => {
  const held: Array<{ attempt?: string; answer: () => void; fail: (error: Error) => void }> = [];
  vi.mocked(chrome.tabs.sendMessage).mockImplementation((_tabId: number, message: unknown) => {
    const { type, attempt } = message as { type?: string; attempt?: string };
    return type === 'ACTIVATE_ELEMENT_PICKER'
      ? new Promise((resolve, reject) => { held.push({ attempt, answer: () => { resolve(undefined); }, fail: reject }); })
      : Promise.resolve(undefined);
  });
  return held;
};
/** The answer of a start a stop ended that was not its own */
const PICKER_STOPPED_ANSWER = { success: false, error: 'The element picker was stopped' };

/**
 * Runs `act` with chrome.runtime.sendMessage a plain function that answers as `answer` does, then waits
 * a moment, and returns the messages sent and the rejections left unhandled meanwhile. A vi.fn handles
 * each promise it returns, so through one a rejection the service worker leaves unhandled passes unseen
 */
async function withPlainSendMessage(answer: () => Promise<unknown>, act: () => Promise<void>): Promise<{ sent: unknown[]; unhandled: unknown[] }> {
  const runtime = getChromeMock().runtime;
  const spiedSendMessage = runtime.sendMessage;
  const sent: unknown[] = [];
  const unhandled: unknown[] = [];
  const noteUnhandled = (reason: unknown) => { unhandled.push(reason); };
  process.on('unhandledRejection', noteUnhandled);
  Object.assign(runtime, {
    sendMessage: (message: unknown) => {
      sent.push(message);
      return answer();
    }
  });
  try {
    await act();
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  } finally {
    Object.assign(runtime, { sendMessage: spiedSendMessage });
    process.off('unhandledRejection', noteUnhandled);
  }
  return { sent, unhandled };
}

// A picker opens only where Chrome lets the extension in: it holds the access to every page, unless a test takes it back
beforeEach(() => {
  vi.mocked(chrome.permissions.contains).mockResolvedValue(true as never);
});

const storedRepairs = async (): Promise<unknown> => withoutWritten((await chrome.storage.local.get(ICON_PLACEMENT_REPAIRS_KEY))[ICON_PLACEMENT_REPAIRS_KEY]);

describe('background: placing the icon of a built-in Platform', () => {
  beforeEach(() => {
    const chromeMock = getChromeMock();
    Object.assign(chromeMock.tabs, { get: vi.fn().mockResolvedValue(CLAUDE_TAB) });
    Object.assign(chromeMock.tabs, { update: vi.fn().mockResolvedValue(CLAUDE_TAB) });
  });

  it('stores the pick when the service worker was stopped between opening the picker and the click', async () => {
    const beforeRestart = await startServiceWorker();
    expect(await send(beforeRestart, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai' } }))
      .toEqual({ success: true, tabId: CLAUDE_TAB.id });

    // Chrome stops the idle service worker while the user hovers, and starts it again for the click
    const afterRestart = await startServiceWorker();
    const response = await send(
      afterRestart,
      { type: 'ELEMENT_SELECTED', data: { selector: SEND_BUTTON } },
      { tab: CLAUDE_TAB }
    );

    expect(response).toEqual({ success: true });
    expect(await storedRepairs()).toEqual({
      'claude.ai': { override: { mode: 'custom', placement: 'before', selector: SEND_BUTTON } }
    });
  });

  it('stores nothing for a pick of the page itself, and says so', async () => {
    const listener = await startServiceWorker();
    await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai' } });

    const response = await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: 'body', elementType: 'body' } }, { tab: CLAUDE_TAB });

    expect(response).toEqual({ success: false, error: 'The pick names no element of this platform' });
    expect(await storedRepairs()).toBeUndefined();
  });

  it('keeps no session once the pick is stored, so a second click stores nothing', async () => {
    const listener = await startServiceWorker();
    await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai' } });
    await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: SEND_BUTTON } }, { tab: CLAUDE_TAB });

    const again = await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: 'textarea' } }, { tab: CLAUDE_TAB });

    expect(again).toEqual({ success: false, error: 'No active picker session' });
  });

  it('forgets the session of a tab that closes while the user picks', async () => {
    const listener = await startServiceWorker();
    await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai' } });

    const onRemoved = vi.mocked(getChromeMock().tabs.onRemoved.addListener).mock.calls.at(-1)?.[0];
    onRemoved?.(CLAUDE_TAB.id as number, { windowId: 3, isWindowClosing: false });

    await vi.waitFor(async () => {
      expect(await chrome.storage.session.get(null)).toEqual({});
    });
  });

  it('refuses for good a placement report from a tab that is not on a built-in Platform', async () => {
    const listener = await startServiceWorker();

    const response = await send(
      listener,
      { type: 'ICON_PLACEMENT_REPORTED', data: { placement: 'overlay' } },
      { tab: { ...CLAUDE_TAB, url: 'https://example.com/chat' } }
    );

    expect(response).toEqual({ success: false, error: expect.any(String), permanent: true });
    expect(await storedRepairs()).toBeUndefined();
  });

  it('records no placement from a prerendered page, which is not its tab\'s page yet', async () => {
    const listener = await startServiceWorker();

    const response = await send(
      listener,
      { type: 'ICON_PLACEMENT_REPORTED', data: { placement: 'overlay' } },
      { tab: CLAUDE_TAB, documentLifecycle: 'prerender' }
    );

    expect(response).toEqual({ success: false, error: expect.any(String) });
    expect(await storedRepairs()).toBeUndefined();
  });

  it('answers a placement report it could not save without marking it permanent, so it is sent again', async () => {
    const listener = await startServiceWorker();
    vi.mocked(chrome.storage.local.set).mockRejectedValueOnce(new Error('QUOTA_BYTES quota exceeded'));

    const response = await send(listener, { type: 'ICON_PLACEMENT_REPORTED', data: { placement: 'overlay' } }, { tab: CLAUDE_TAB });

    expect(response).toEqual({ success: false, error: expect.stringContaining('quota') });
    expect(response).not.toHaveProperty('permanent');
  });
});

describe('background: the icon placement of each tab of a Platform', () => {
  const OTHER_CLAUDE_TAB = { id: 8, windowId: 3, url: 'https://claude.ai/chat/1', active: false } as chrome.tabs.Tab;
  const report = (listener: MessageListener, tab: chrome.tabs.Tab, placement: string) =>
    send(listener, { type: 'ICON_PLACEMENT_REPORTED', data: { placement } }, { tab });
  /** Runs every listener the service worker registered for this tab event */
  const tabEvent = (event: 'onRemoved' | 'onUpdated' | 'onReplaced', ...args: unknown[]) => {
    for (const [listener] of vi.mocked(getChromeMock().tabs[event].addListener).mock.calls) {
      (listener as (...eventArgs: unknown[]) => void)(...args);
    }
  };
  /** The pick stored for Claude in the first tab, whose toolbar changed; the other tab's toolbar is found */
  const pickInClaudeTab = async (listener: MessageListener) => {
    await report(listener, CLAUDE_TAB, 'overlay');
    await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'overlay', override: { mode: 'custom', placement: 'before', selector: SEND_BUTTON } } } });
    await report(listener, CLAUDE_TAB, 'override');
  };

  it('keeps the pick while the tab that needs it is open, and drops it once that tab closed', async () => {
    const listener = await startServiceWorker();
    await pickInClaudeTab(listener);

    expect(await report(listener, OTHER_CLAUDE_TAB, 'toolbar')).toEqual({ success: true });
    expect(await storedRepairs()).toMatchObject({ 'claude.ai': { status: 'override' } });

    tabEvent('onRemoved', CLAUDE_TAB.id, {});
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    await report(listener, OTHER_CLAUDE_TAB, 'toolbar');
    expect(await storedRepairs()).toEqual({});
  });

  it('keeps the placement of a tab whose page Chrome replaced, under its new id', async () => {
    const listener = await startServiceWorker();
    await report(listener, OTHER_CLAUDE_TAB, 'toolbar');
    await pickInClaudeTab(listener);

    // The tab's page is swapped: it still needs the pick under its new id, then closes under it
    vi.mocked(chrome.tabs.get).mockResolvedValue({ ...CLAUDE_TAB, id: 42 } as never);
    tabEvent('onReplaced', 42, CLAUDE_TAB.id);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    await report(listener, OTHER_CLAUDE_TAB, 'toolbar');
    expect(await storedRepairs()).toMatchObject({ 'claude.ai': { status: 'override' } });

    tabEvent('onRemoved', 42, {});
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(await storedRepairs()).toEqual({});
  });

  it('forgets a replaced tab whose placement could not be moved', async () => {
    const listener = await startServiceWorker();
    await report(listener, OTHER_CLAUDE_TAB, 'toolbar');
    await pickInClaudeTab(listener);

    vi.mocked(chrome.tabs.get).mockResolvedValue({ ...CLAUDE_TAB, id: 42 } as never);
    vi.mocked(chrome.storage.session.set).mockRejectedValueOnce(new Error('QUOTA_BYTES quota exceeded'));
    tabEvent('onReplaced', 42, CLAUDE_TAB.id);
    await new Promise((resolve) => { setTimeout(resolve, 20); });

    // The old id is gone all the same: the pick no tab is known to need is dropped
    expect(await storedRepairs()).toEqual({});
  });

  it('forgets a replaced tab whose new page is not on the Platform', async () => {
    const listener = await startServiceWorker();
    await report(listener, OTHER_CLAUDE_TAB, 'toolbar');
    await pickInClaudeTab(listener);

    vi.mocked(chrome.tabs.get).mockResolvedValue({ ...CLAUDE_TAB, id: 42, url: 'https://example.com/' } as never);
    tabEvent('onReplaced', 42, CLAUDE_TAB.id);
    await new Promise((resolve) => { setTimeout(resolve, 20); });

    expect(await storedRepairs()).toEqual({});
  });

  describe('after an extension update, which empties session storage', () => {
    /** The update: session storage is emptied, the service worker starts again, Chrome tells it of the update */
    const update = async (tabs: chrome.tabs.Tab[]) => {
      await chrome.storage.session.clear();
      vi.mocked(chrome.tabs.query).mockResolvedValue(tabs as never);
      // The tabs are still open as the update found them
      vi.mocked(chrome.tabs.get).mockImplementation((async (tabId: number) => tabs.find((tab) => tab.id === tabId)) as never);
      const listener = await startServiceWorker();
      const onInstalled = vi.mocked(getChromeMock().runtime.onInstalled.addListener).mock.calls.at(-1)?.[0];
      onInstalled?.({ reason: 'update', previousVersion: '1.0.0' } as chrome.runtime.InstalledDetails);
      await vi.waitFor(async () => {
        expect((await chrome.storage.session.get('iconPlacementTabs')).iconPlacementTabs).toBeDefined();
      });
      return listener;
    };

    it.each([
      ['re-injected later', { ...CLAUDE_TAB }],
      ['discarded by Memory Saver', { ...CLAUDE_TAB, discarded: true }]
    ])('keeps the pick when a tab reports its Toolbar while the tab on the override, %s, has not reported', async (_case, onOverride) => {
      const before = await startServiceWorker();
      await report(before, OTHER_CLAUDE_TAB, 'toolbar');
      await pickInClaudeTab(before);

      const listener = await update([OTHER_CLAUDE_TAB, onOverride as chrome.tabs.Tab]);
      await report(listener, OTHER_CLAUDE_TAB, 'toolbar');
      expect(await storedRepairs()).toMatchObject({ 'claude.ai': { status: 'override' } });

      // Every tab reported again, none off the Toolbar: the pick is dropped as before
      await report(listener, CLAUDE_TAB, 'toolbar');
      expect(await storedRepairs()).toEqual({});
    });

    it('counts the open tabs before it re-injects any, so no new content script reports first', async () => {
      const before = await startServiceWorker();
      await report(before, OTHER_CLAUDE_TAB, 'toolbar');
      await pickInClaudeTab(before);
      // What the service worker knew of the tabs when it started re-injecting one (its permission check
      // of the tab's host; the grants of the hosts to grant are read before, to leave out those not granted)
      const knownAtInjection: unknown[] = [];
      vi.mocked(chrome.permissions.contains).mockImplementation((async ({ origins }: chrome.permissions.Permissions) => {
        if (origins?.[0]?.includes('claude.ai')) {
          knownAtInjection.push((await chrome.storage.session.get('iconPlacementTabs')).iconPlacementTabs);
        }
        return false;
      }) as never);

      await update([OTHER_CLAUDE_TAB, CLAUDE_TAB]);
      await vi.waitFor(() => { expect(knownAtInjection.length).toBeGreaterThan(0); });

      expect(knownAtInjection[0]).toEqual({ 'claude.ai': { [String(OTHER_CLAUDE_TAB.id)]: 'waiting', [String(CLAUDE_TAB.id)]: 'waiting' } });
    });

    it('counts no tab of a Platform the user turned off: no content script of it reports again', async () => {
      const before = await startServiceWorker();
      await report(before, OTHER_CLAUDE_TAB, 'toolbar');
      await pickInClaudeTab(before);
      await chrome.storage.local.set({ promptLibrarySettings: { platformChoices: { 'claude.ai': false }, customSites: [] } });
      await chrome.storage.session.clear();
      vi.mocked(chrome.tabs.query).mockResolvedValue([OTHER_CLAUDE_TAB, CLAUDE_TAB] as never);
      await startServiceWorker();
      const onInstalled = vi.mocked(getChromeMock().runtime.onInstalled.addListener).mock.calls.at(-1)?.[0];

      onInstalled?.({ reason: 'update', previousVersion: '1.0.0' } as chrome.runtime.InstalledDetails);
      await vi.waitFor(() => { expect(chrome.tabs.query).toHaveBeenCalledWith({}); });
      await new Promise((resolve) => { setTimeout(resolve, 50); });

      expect((await chrome.storage.session.get('iconPlacementTabs')).iconPlacementTabs).toBeUndefined();
    });
  });

  describe('after a browser restart, which empties session storage', () => {
    const M365_TAB = { id: 11, windowId: 3, url: 'https://m365.cloud.microsoft/chat', active: false } as chrome.tabs.Tab;
    const REDIRECTED_TAB = { id: 12, windowId: 3, url: 'https://copilot.cloud.microsoft/chat', active: true } as chrome.tabs.Tab;
    const M365_PICK = { mode: 'custom', placement: 'before', selector: SEND_BUTTON };

    /** The browser starts again with the tabs restored: the service worker starts, then Chrome tells it of the startup */
    const restart = async (tabs: chrome.tabs.Tab[], start = startServiceWorker) => {
      await chrome.storage.session.clear();
      vi.mocked(chrome.tabs.query).mockResolvedValue(tabs as never);
      // The restored tabs are still open as the service worker read them
      vi.mocked(chrome.tabs.get).mockImplementation((async (tabId: number) => tabs.find((tab) => tab.id === tabId)) as never);
      const listener = await start();
      for (const [onStartup] of vi.mocked(getChromeMock().runtime.onStartup.addListener).mock.calls) {
        (onStartup as () => void)();
      }
      await new Promise((resolve) => { setTimeout(resolve, 50); });
      return listener;
    };

    describe('with a tab at copilot.cloud.microsoft, the host of M365 Copilot the user granted', () => {
      /** The service worker starts with every host granted, copilot.cloud.microsoft included */
      const startWithTheWorkAccountHost = async (): Promise<MessageListener> => {
        vi.mocked(chrome.permissions.contains).mockResolvedValue(true as never);
        return startServiceWorker();
      };

      it('keeps the pick of a restored M365 Copilot tab when a tab at its other host reports first', async () => {
        await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'm365.cloud.microsoft': { status: 'override', override: M365_PICK } } });

        const listener = await restart([M365_TAB, REDIRECTED_TAB], startWithTheWorkAccountHost);
        expect(await report(listener, REDIRECTED_TAB, 'overlay')).toEqual({ success: true });

        expect(await storedRepairs()).toMatchObject({ 'm365.cloud.microsoft': { status: 'override', override: M365_PICK } });
      });

      it('keeps the pick of a restored M365 Copilot tab when the tab at its other host reports while the open tabs are read', async () => {
        await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'm365.cloud.microsoft': { status: 'override', override: M365_PICK } } });
        await chrome.storage.session.clear();
        const tabs = [M365_TAB, REDIRECTED_TAB];
        vi.mocked(chrome.tabs.get).mockImplementation((async (tabId: number) => tabs.find((tab) => tab.id === tabId)) as never);
        const listener = await startWithTheWorkAccountHost();
        // The restored tab at copilot.cloud.microsoft reports while the service worker reads the open tabs
        let reported: Promise<unknown> = Promise.resolve();
        vi.mocked(chrome.tabs.query).mockImplementation((async () => {
          reported = report(listener, REDIRECTED_TAB, 'overlay');
          await new Promise((resolve) => { setTimeout(resolve, 10); });
          return tabs;
        }) as never);

        for (const [onStartup] of vi.mocked(getChromeMock().runtime.onStartup.addListener).mock.calls) {
          (onStartup as () => void)();
        }
        await vi.waitFor(() => { expect(chrome.tabs.query).toHaveBeenCalled(); });
        expect(await reported).toEqual({ success: true });

        expect(await storedRepairs()).toMatchObject({ 'm365.cloud.microsoft': { status: 'override', override: M365_PICK } });
      });

    });

    it('drops it once the restored tab reports its Toolbar, as before the restart', async () => {
      await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'm365.cloud.microsoft': { status: 'override', override: M365_PICK } } });

      const listener = await restart([M365_TAB]);
      await report(listener, M365_TAB, 'toolbar');

      expect(await storedRepairs()).toEqual({});
    });
  });

  it('forgets a tab that leaves the Platform, not one that moves within it', async () => {
    const listener = await startServiceWorker();
    await pickInClaudeTab(listener);

    tabEvent('onUpdated', CLAUDE_TAB.id, { url: 'https://claude.ai/chat/2' }, { ...CLAUDE_TAB, url: 'https://claude.ai/chat/2' });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    await report(listener, OTHER_CLAUDE_TAB, 'toolbar');
    expect(await storedRepairs()).toMatchObject({ 'claude.ai': { status: 'override' } });

    // A change with no new URL (a title, a load status) is not a move
    tabEvent('onUpdated', CLAUDE_TAB.id, { status: 'complete', title: 'Claude' }, CLAUDE_TAB);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    await report(listener, OTHER_CLAUDE_TAB, 'toolbar');
    expect(await storedRepairs()).toMatchObject({ 'claude.ai': { status: 'override' } });

    tabEvent('onUpdated', CLAUDE_TAB.id, { url: 'https://example.com/' }, { ...CLAUDE_TAB, url: 'https://example.com/' });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    await report(listener, OTHER_CLAUDE_TAB, 'toolbar');
    expect(await storedRepairs()).toEqual({});
  });
});

describe('background: the picker window of a Custom site, across a service worker restart', () => {
  const PAGE_TAB = { id: 11, windowId: 3, url: 'https://example.com/chat', active: true } as chrome.tabs.Tab;
  const PICKER_WINDOW_ID = 42;

  beforeEach(() => {
    const chromeMock = getChromeMock();
    Object.assign(chromeMock.tabs, {
      get: vi.fn().mockResolvedValue(PAGE_TAB),
      update: vi.fn().mockResolvedValue(PAGE_TAB)
    });
    Object.assign(chromeMock.windows, { create: vi.fn().mockResolvedValue({ id: PICKER_WINDOW_ID }) });
  });

  /** Opens the picker window, then the Element picker from it, as the Custom site flow does */
  const openPicker = async (): Promise<void> => {
    const listener = await startServiceWorker();
    expect(await send(listener, { type: 'OPEN_PICKER_WINDOW', data: { tabId: PAGE_TAB.id } })).toEqual({ success: true });
    expect(await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: PAGE_TAB.id } }, { tab: { id: 99, windowId: PICKER_WINDOW_ID } as chrome.tabs.Tab }))
      .toEqual({ success: true, tabId: PAGE_TAB.id });
  };

  it('brings the picker window back to the front after a pick made once the service worker restarted', async () => {
    await openPicker();
    vi.mocked(chrome.windows.update).mockClear();

    const afterRestart = await startServiceWorker();
    expect(await send(afterRestart, { type: 'ELEMENT_SELECTED', data: { selector: '#send' } }, { tab: PAGE_TAB })).toEqual({ success: true });

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'ELEMENT_PICKER_RESULT' }));
    expect(chrome.windows.update).toHaveBeenCalledWith(PICKER_WINDOW_ID, { focused: true });
  });

  // The page that asked for a pick holds it on the tab (src/utils/holdPick.ts): its window closed ends that
  // pick alone. The service worker ended every pick, a side panel's on another tab too (My-Prompt-Manager-r8cr)
  it('forgets the picker window that closes, after a service worker restart too, and ends no pick itself', async () => {
    await openPicker();
    const session = `pickerSession:${String(PAGE_TAB.id)}`;

    await startServiceWorker();
    const onWindowRemoved = vi.mocked(getChromeMock().windows.onRemoved.addListener).mock.calls.at(-1)?.[0];
    onWindowRemoved?.(PICKER_WINDOW_ID);

    await vi.waitFor(async () => {
      expect(Object.keys(await chrome.storage.session.get(null))).toEqual([session]);
    });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(Object.keys(await chrome.storage.session.get(null))).toEqual([session]);
    expect(chrome.tabs.sendMessage).not.toHaveBeenCalledWith(PAGE_TAB.id, expect.objectContaining({ type: 'DEACTIVATE_ELEMENT_PICKER' }));
  });

  it.each([
    ['names the pick to the page, whose picker then waits for the page that asked to hold it', { pickId: 'form-pick' }],
    ['names none to the page for a pick no page holds', {}]
  ])('%s', async (_name, pick) => {
    const listener = await startServiceWorker();

    await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: PAGE_TAB.id, ...pick } });

    expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(PAGE_TAB.id, { type: 'ACTIVATE_ELEMENT_PICKER', source: 'background', attempt: expect.any(String), ...pick });
  });

  it('leaves a start in flight alone when a window other than the picker window closes', async () => {
    const listener = await startServiceWorker();
    expect(await send(listener, { type: 'OPEN_PICKER_WINDOW', data: { tabId: PAGE_TAB.id } })).toEqual({ success: true });
    const onWindowRemoved = vi.mocked(getChromeMock().windows.onRemoved.addListener).mock.calls.at(-1)?.[0];
    let answerActivation: () => void = () => undefined;
    vi.mocked(chrome.tabs.sendMessage).mockImplementation((_tabId: number, message: unknown) =>
      (message as { type?: string }).type === 'ACTIVATE_ELEMENT_PICKER'
        ? new Promise((resolve) => { answerActivation = () => { resolve(undefined); }; })
        : Promise.resolve(undefined));

    const started = send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: PAGE_TAB.id } }, { tab: { id: 99, windowId: PICKER_WINDOW_ID } as chrome.tabs.Tab });
    await vi.waitFor(() => { expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(PAGE_TAB.id, expect.objectContaining({ type: 'ACTIVATE_ELEMENT_PICKER' })); });
    // Another browser window closes while the page activates the picker; its closing is handled first
    onWindowRemoved?.(PICKER_WINDOW_ID + 1);
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    answerActivation();

    expect(await started).toEqual({ success: true, tabId: PAGE_TAB.id });
    expect((await chrome.storage.session.get('pickerWindow')).pickerWindow).toEqual({ windowId: PICKER_WINDOW_ID, originalTabId: PAGE_TAB.id });
    expect(await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: '#send' } }, { tab: PAGE_TAB })).toEqual({ success: true });
  });

  it('does not write back the picker window when it closes while a pick brings it to the front', async () => {
    await openPicker();
    const listener = await startServiceWorker();
    const onWindowRemoved = vi.mocked(getChromeMock().windows.onRemoved.addListener).mock.calls.at(-1)?.[0];
    vi.mocked(chrome.windows.update).mockImplementationOnce(async () => {
      // The user closes the picker window as it comes to the front, and its closing is handled first
      onWindowRemoved?.(PICKER_WINDOW_ID);
      await vi.waitFor(async () => {
        expect(await chrome.storage.session.get('pickerWindow')).toEqual({});
      });
      return { id: PICKER_WINDOW_ID } as chrome.windows.Window;
    });

    await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: '#send' } }, { tab: PAGE_TAB });

    await vi.waitFor(async () => {
      expect(await chrome.storage.session.get(null)).toEqual({});
    });
  });

  it('keeps a picker window opened since when an older one closes', async () => {
    await openPicker();
    const listener = await startServiceWorker();
    const onWindowRemoved = vi.mocked(getChromeMock().windows.onRemoved.addListener).mock.calls.at(-1)?.[0];
    vi.mocked(chrome.windows.create).mockResolvedValue({ id: 43 } as never);

    // A new picker window opens as the old one closes
    const reopened = send(listener, { type: 'OPEN_PICKER_WINDOW', data: { tabId: PAGE_TAB.id } });
    onWindowRemoved?.(PICKER_WINDOW_ID);
    await reopened;
    await new Promise((resolve) => { setTimeout(resolve, 20); });

    expect((await chrome.storage.session.get('pickerWindow')).pickerWindow).toEqual({ windowId: 43, originalTabId: PAGE_TAB.id });
  });

  it('keeps a picker window opened for another tab while a pick tries to bring a closed one to the front', async () => {
    await openPicker();
    const listener = await startServiceWorker();
    vi.mocked(chrome.windows.create).mockResolvedValue({ id: 43 } as never);
    vi.mocked(chrome.windows.update).mockImplementationOnce(async () => {
      // Window 42 is gone; the user opened the picker again, for tab 12
      await send(listener, { type: 'OPEN_PICKER_WINDOW', data: { tabId: 12 } });
      throw new Error('No window with id: 42');
    });

    await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: '#send' } }, { tab: PAGE_TAB });

    expect((await chrome.storage.session.get('pickerWindow')).pickerWindow).toEqual({ windowId: 43, originalTabId: 12 });
  });
});

describe('background: a picker that could not be activated leaves no session', () => {
  beforeEach(() => {
    Object.assign(getChromeMock().tabs, {
      get: vi.fn().mockResolvedValue(CLAUDE_TAB),
      update: vi.fn().mockResolvedValue(CLAUDE_TAB)
    });
  });

  it.each([
    ['the content script does not answer the activation', () => {
      vi.mocked(chrome.tabs.sendMessage).mockRejectedValue(new Error('Could not establish connection'));
    }],
    ['the content script cannot be injected', () => {
      vi.mocked(chrome.scripting.executeScript).mockRejectedValue(new Error('Cannot access contents of the page'));
    }]
  ])('stores no session when %s', async (_case, fail) => {
    const listener = await startServiceWorker();
    fail();

    const response = await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai' } });

    expect(response).toMatchObject({ success: false });
    await vi.waitFor(async () => {
      expect(await chrome.storage.session.get(null)).toEqual({});
    });
  });

  describe('while the content script just injected does not listen yet', () => {
    const NO_LISTENER = 'Could not establish connection. Receiving end does not exist.';
    /** The tab has no content script: the start injects it */
    const notInjected = () => {
      vi.mocked(chrome.permissions.contains).mockResolvedValue(true as never);
      vi.mocked(chrome.tabs.get).mockResolvedValue({ ...CLAUDE_TAB, status: 'complete' } as never);
      vi.mocked(chrome.scripting.executeScript).mockImplementation((async (injection: { func?: unknown }) =>
        (injection.func ? [{ result: false }] : [{ result: undefined }])) as never);
    };
    const activations = () => vi.mocked(chrome.tabs.sendMessage).mock.calls
      .filter(([, message]) => (message as { type: string }).type === 'ACTIVATE_ELEMENT_PICKER');

    it('activates the picker once it listens, a moment later', async () => {
      const listener = await startServiceWorker();
      notInjected();
      let tries = 0;
      vi.mocked(chrome.tabs.sendMessage).mockImplementation(async (_tabId: number, message: unknown) => {
        if ((message as { type: string }).type === 'ACTIVATE_ELEMENT_PICKER' && ++tries < 3) {
          throw new Error(NO_LISTENER);
        }
        return undefined;
      });

      const response = await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai' } });

      expect(response).toMatchObject({ success: true });
      expect(tries).toBe(3);
    });

    it('fails at once in a tab just injected that answers another error than not listening', async () => {
      const listener = await startServiceWorker();
      notInjected();
      vi.mocked(chrome.tabs.sendMessage).mockRejectedValue(new Error('The page is gone'));

      const response = await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai' } });

      expect(response).toMatchObject({ success: false });
      expect(activations()).toHaveLength(1);
    });

    it('fails at once in a tab whose content script was already there, which then does not listen at all', async () => {
      const listener = await startServiceWorker();
      vi.mocked(chrome.tabs.sendMessage).mockRejectedValue(new Error(NO_LISTENER));

      const response = await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai' } });

      expect(response).toMatchObject({ success: false });
      expect(activations()).toHaveLength(1);
    });

    /**
     * The retries run on fake timers: each step lands inside a known retry window, whatever the
     * load of the machine. The first activation is sent within RETRY_WINDOW, the next one 100 ms on
     */
    const RETRY_WINDOW = 50;
    const onFakeTimers = async (steps: () => Promise<void>) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
      try {
        await steps();
      } finally {
        vi.useRealTimers();
      }
    };
    const neverListening = () => {
      vi.mocked(chrome.tabs.sendMessage).mockImplementation(async (_tabId: number, message: unknown) => {
        if ((message as { type: string }).type === 'ACTIVATE_ELEMENT_PICKER') {
          throw new Error(NO_LISTENER);
        }
        return undefined;
      });
    };
    const answered = (pending: Promise<unknown>) => {
      const result: { response?: unknown } = {};
      void pending.then((response) => { result.response = response; });
      return result;
    };

    it('sends no activation again once the start is stopped', async () => {
      const listener = await startServiceWorker();
      notInjected();
      neverListening();
      await onFakeTimers(async () => {
        const started = answered(send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai' } }));
        await vi.advanceTimersByTimeAsync(RETRY_WINDOW);
        expect(activations()).toHaveLength(1);

        await send(listener, { type: 'STOP_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id } });
        await vi.advanceTimersByTimeAsync(300);

        expect(started.response).toMatchObject({ success: false });
        expect(activations()).toHaveLength(1);
      });
    });

    it('sends no activation again once the tab is closed', async () => {
      const listener = await startServiceWorker();
      notInjected();
      neverListening();
      await onFakeTimers(async () => {
        const started = answered(send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai' } }));
        await vi.advanceTimersByTimeAsync(RETRY_WINDOW);
        expect(activations()).toHaveLength(1);

        vi.mocked(chrome.tabs.get).mockRejectedValue(new Error(`No tab with id: ${String(CLAUDE_TAB.id)}.`));
        await vi.advanceTimersByTimeAsync(300);

        expect(started.response).toEqual({ success: false, error: 'The tab was closed' });
        expect(activations()).toHaveLength(1);
      });
    });

    it('sends no activation again once the start is stopped while it checks the tab is open', async () => {
      const listener = await startServiceWorker();
      notInjected();
      neverListening();
      await onFakeTimers(async () => {
        const started = answered(send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai' } }));
        await vi.advanceTimersByTimeAsync(RETRY_WINDOW);
        expect(activations()).toHaveLength(1);

        // The stop lands while the start asks whether the tab is still open
        vi.mocked(chrome.tabs.get).mockImplementation((async () => {
          await send(listener, { type: 'STOP_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id } });
          return { ...CLAUDE_TAB, status: 'complete' };
        }) as never);
        await vi.advanceTimersByTimeAsync(300);

        expect(started.response).toMatchObject({ success: false });
        expect(activations()).toHaveLength(1);
      });
    });

    it('gives up once it has not listened for five seconds', async () => {
      const listener = await startServiceWorker();
      notInjected();
      neverListening();
      await onFakeTimers(async () => {
        const started = answered(send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai' } }));
        await vi.advanceTimersByTimeAsync(4_800);
        expect(started.response).toBeUndefined();
        await vi.advanceTimersByTimeAsync(400);
        expect(started.response).toMatchObject({ success: false });
        const sent = activations().length;

        await vi.advanceTimersByTimeAsync(1_000);
        expect(activations()).toHaveLength(sent);
      });
    });

    it('stores the session of the older start when its activation, sent again, reaches the page after a newer start\'s', async () => {
      const listener = await startServiceWorker();
      notInjected();
      let listening = false;
      let held: string | undefined;
      vi.mocked(chrome.tabs.sendMessage).mockImplementation(async (_tabId: number, message: unknown) => {
        const sent = message as { type: string; attempt?: string };
        if (!listening) {
          throw new Error(NO_LISTENER);
        }
        if (sent.type === 'ACTIVATE_ELEMENT_PICKER') {
          held = sent.attempt;
        }
        return undefined;
      });
      await onFakeTimers(async () => {
        const older = answered(send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai' } }));
        await vi.advanceTimersByTimeAsync(RETRY_WINDOW);
        expect(activations()).toHaveLength(1);
        const [[, firstActivation]] = activations();
        const olderAttempt = (firstActivation as { attempt: string }).attempt;

        // The newer start activates, and is answered, before the older one sends again
        listening = true;
        const newer = answered(send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai' } }));
        await vi.advanceTimersByTimeAsync(RETRY_WINDOW / 2);
        expect(newer.response).toMatchObject({ success: true });
        expect(older.response).toBeUndefined();

        await vi.advanceTimersByTimeAsync(300);
        expect(older.response).toMatchObject({ success: true });

        // The older start's activation reached the page last: the session stored names it
        expect(held).toBe(olderAttempt);
        const [session] = Object.values(await chrome.storage.session.get(null)) as Array<{ attempt: string }>;
        expect(session?.attempt).toBe(olderAttempt);
      });
    });
  });

  it('deactivates the picker it activated when its session cannot be stored', async () => {
    const listener = await startServiceWorker();
    const messages: string[] = [];
    vi.mocked(chrome.tabs.sendMessage).mockImplementation(async (_tabId: number, message: unknown) => {
      messages.push((message as { type?: string }).type ?? '');
      return undefined;
    });
    vi.mocked(chrome.storage.session.set).mockRejectedValueOnce(new Error('Session storage quota exceeded'));

    const response = await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai' } });

    expect(response).toEqual({ success: false, error: 'Session storage quota exceeded' });
    expect(messages.filter((type) => type.endsWith('_ELEMENT_PICKER'))).toEqual(['ACTIVATE_ELEMENT_PICKER', 'DEACTIVATE_ELEMENT_PICKER']);
    // It ends its own activation, not one a start since made in the same tab
    const [activation, deactivation] = pickerMessages();
    expect(deactivation?.attempt).toBe(activation?.attempt);
    expect(await chrome.storage.session.get(null)).toEqual({});
  });

  it('ends only its own activation when stopped, so a start made after the stop in the same tab keeps its picker', async () => {
    const listener = await startServiceWorker();
    const answer = holdActivations();

    const stoppedStart = startOn(listener);
    await vi.waitFor(() => { expect(pickerMessages()).toHaveLength(1); });
    expect(await send(listener, { type: 'STOP_ELEMENT_PICKER' })).toEqual({ success: true });
    const laterStart = startOn(listener);
    await answer(0, true);
    await answer(1, true);

    expect(await stoppedStart).toEqual({ success: false, error: 'The element picker was stopped' });
    expect(await laterStart).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    // Each start's messages in their order; the two starts' may interleave either way
    const ofType = (type: string) => pickerMessages().filter((message) => message.type === type);
    const [stoppedActivation, laterActivation] = ofType('ACTIVATE_ELEMENT_PICKER');
    const [deactivation, ...more] = ofType('DEACTIVATE_ELEMENT_PICKER');
    expect(more).toEqual([]);
    expect(deactivation).toMatchObject({ attempt: stoppedActivation?.attempt });
    expect(deactivation?.attempt).not.toBe(laterActivation?.attempt);
    const stored = (await chrome.storage.session.get(`pickerSession:${CLAUDE_TAB.id}`))[`pickerSession:${CLAUDE_TAB.id}`];
    expect(stored).toMatchObject({ attempt: laterActivation?.attempt });
  });

  it('stores no session for a start that activates while the stop reads the sessions', async () => {
    const listener = await startServiceWorker();
    const answer = holdActivations();
    // The stop's read of the sessions answers only once the start activated and asked to store its own
    let releaseRead: () => void = () => undefined;
    let reading = false;
    const realGet = vi.mocked(chrome.storage.session.get).getMockImplementation() as (keys?: unknown) => Promise<Record<string, unknown>>;
    vi.mocked(chrome.storage.session.get).mockImplementation(((keys?: unknown) => {
      const result = realGet(keys);
      if (reading || keys !== null) {
        return result;
      }
      reading = true;
      return new Promise((resolve) => { releaseRead = () => { resolve(result); }; });
    }) as never);

    const started = startOn(listener);
    await vi.waitFor(() => { expect(pickerMessages()).toHaveLength(1); });
    const stopped = send(listener, { type: 'STOP_ELEMENT_PICKER' });
    await vi.waitFor(() => { expect(reading).toBe(true); });
    await answer(0, true);
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    releaseRead();

    expect(await stopped).toEqual({ success: true });
    expect(await started).toEqual({ success: false, error: 'The element picker was stopped' });
    expect(pickerMessages().map(({ type }) => type)).toEqual(['ACTIVATE_ELEMENT_PICKER', 'DEACTIVATE_ELEMENT_PICKER']);
    expect(await chrome.storage.session.get(null)).toEqual({});
  });

  it('stores the session of the activation the page holds when the answers come back out of order', async () => {
    const listener = await startServiceWorker();
    const answer = holdActivations();

    const earlier = startOn(listener);
    const later = startOn(listener);
    // The page received both, in send order, so it holds the later one; its answer comes back first
    await answer(1, true);
    await answer(0, true);

    expect(await later).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    expect(await earlier).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    const [, laterActivation] = pickerMessages();
    const key = `pickerSession:${CLAUDE_TAB.id}`;
    expect((await chrome.storage.session.get(key))[key]).toMatchObject({ attempt: laterActivation?.attempt });

    // So a stop ends the picker the page holds
    expect(await send(listener, { type: 'STOP_ELEMENT_PICKER' })).toEqual({ success: true });
    expect(pickerMessages().at(-1)).toMatchObject({ type: 'DEACTIVATE_ELEMENT_PICKER', attempt: laterActivation?.attempt });
  });

  it('sends no activation for a start stopped before it activates', async () => {
    const listener = await startServiceWorker();
    vi.mocked(chrome.tabs.sendMessage).mockResolvedValue(undefined);
    // The content script is being injected when the stop comes
    let finishInjection: () => void = () => undefined;
    vi.mocked(chrome.scripting.executeScript).mockImplementationOnce(() =>
      new Promise((resolve) => { finishInjection = () => { resolve([{ result: true }] as never); }; }));

    const started = startOn(listener);
    await vi.waitFor(() => { expect(chrome.scripting.executeScript).toHaveBeenCalled(); });
    expect(await send(listener, { type: 'STOP_ELEMENT_PICKER' })).toEqual({ success: true });
    finishInjection();

    expect(await started).toEqual({ success: false, error: 'The element picker was stopped' });
    expect(pickerMessages()).toEqual([]);
    expect(await chrome.storage.session.get(null)).toEqual({});
  });

  it('forgets the older session whose picker it took over when its session cannot be stored', async () => {
    const listener = await startServiceWorker();
    expect(await startOn(listener)).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    vi.mocked(chrome.storage.session.set).mockRejectedValueOnce(new Error('Session storage quota exceeded'));

    // The page takes the later activation over the older picker, then the later start ends it
    expect(await startOn(listener)).toEqual({ success: false, error: 'Session storage quota exceeded' });

    expect(pickerMessages().at(-1)).toMatchObject({ type: 'DEACTIVATE_ELEMENT_PICKER', attempt: pickerMessages().at(-2)?.attempt });
    expect(await chrome.storage.session.get(null)).toEqual({});
  });

  it('counts a start whose session write failed among those a cancel stops', async () => {
    const listener = await startServiceWorker();
    expect(await startOn(listener)).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    const key = `pickerSession:${CLAUDE_TAB.id}`;
    const older = (await chrome.storage.session.get(key))[key];
    // The later start's write fails, and its removal of the older session too; its deactivation waits
    vi.mocked(chrome.storage.session.set).mockRejectedValueOnce(new Error('Session storage quota exceeded'));
    vi.mocked(chrome.storage.session.remove).mockRejectedValueOnce(new Error('Session storage quota exceeded'));
    let releaseDeactivate: () => void = () => undefined;
    let deactivating = false;
    vi.mocked(chrome.tabs.sendMessage).mockImplementation((_tabId: number, message: unknown) => {
      if ((message as { type?: string }).type !== 'DEACTIVATE_ELEMENT_PICKER') {
        return Promise.resolve(undefined);
      }
      deactivating = true;
      return new Promise((resolve) => { releaseDeactivate = () => { resolve(undefined); }; });
    });

    const later = startOn(listener);
    await vi.waitFor(() => { expect(deactivating).toBe(true); });
    expect((await chrome.storage.session.get(key))[key]).toEqual(older);
    // The page cancels the later picker (Escape) while that start ends it
    const attempt = pickerMessages().filter(({ type }) => type === 'ACTIVATE_ELEMENT_PICKER').at(-1)?.attempt;
    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt }, { tab: CLAUDE_TAB })).toEqual({ success: true });
    releaseDeactivate();

    expect(await later).toMatchObject({ success: false });
    expect(await chrome.storage.session.get(null)).toEqual({});
  });

  /** The ACTIVATE and DEACTIVATE messages sent to the tab, in order */
  const pickerMessages = () => vi.mocked(chrome.tabs.sendMessage).mock.calls
    .map(([, message]) => message as { type?: string; attempt?: string })
    .filter((message) => message.type?.endsWith('_ELEMENT_PICKER'));

  /** The activation of the picker in the tab: answered when the test says, for each START in turn */
  const holdActivations = () => {
    const answers: Array<(ok: boolean) => void> = [];
    vi.mocked(chrome.tabs.sendMessage).mockImplementation((_tabId: number, message: unknown) => {
      if ((message as { type?: string }).type !== 'ACTIVATE_ELEMENT_PICKER') {
        return Promise.resolve(undefined);
      }
      return new Promise((resolve, reject) => {
        answers.push((ok) => { if (ok) { resolve(undefined); } else { reject(new Error('Could not establish connection')); } });
      });
    });
    return async (index: number, ok: boolean) => {
      await vi.waitFor(() => { expect(answers.length).toBeGreaterThan(index); });
      answers[index]?.(ok);
    };
  };
  const startOn = (listener: MessageListener) =>
    send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai' } });

  it('keeps the session of a newer start when an older start on the same tab fails', async () => {
    const listener = await startServiceWorker();
    const answer = holdActivations();

    const older = startOn(listener);
    const newer = startOn(listener);
    await answer(0, false);
    await answer(1, true);

    expect(await older).toMatchObject({ success: false });
    expect(await newer).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: SEND_BUTTON } }, { tab: CLAUDE_TAB })).toEqual({ success: true });
  });

  it('keeps the session of an older start, whose picker is active, when a newer start on the same tab fails', async () => {
    const listener = await startServiceWorker();
    const answer = holdActivations();

    const older = startOn(listener);
    await vi.waitFor(() => { expect(lastAttempt(CLAUDE_TAB.id)).toBeDefined(); });
    // The page never heard the newer activation: its picker names the older start
    const attempt = lastAttempt(CLAUDE_TAB.id);
    const newer = startOn(listener);
    await answer(0, true);
    await answer(1, false);

    expect(await older).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    expect(await newer).toMatchObject({ success: false });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(await send(listener, { type: 'ELEMENT_SELECTED', attempt, data: { selector: SEND_BUTTON } }, { tab: CLAUDE_TAB })).toEqual({ success: true });
    expect(await storedRepairs()).toEqual({ 'claude.ai': { override: { mode: 'custom', placement: 'before', selector: SEND_BUTTON } } });
  });

  it('leaves no session when two starts on one tab both fail', async () => {
    const listener = await startServiceWorker();
    const answer = holdActivations();

    const older = startOn(listener);
    const newer = startOn(listener);
    await answer(0, false);
    await answer(1, false);

    expect(await older).toMatchObject({ success: false });
    expect(await newer).toMatchObject({ success: false });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    expect(await chrome.storage.session.get(null)).toEqual({});
  });

  // Guards the pick's take: its read and its removal are one step, so a start cannot land between them
  it('keeps the session of a start that lands while a pick takes its own (one step)', async () => {
    const listener = await startServiceWorker();
    await startOn(listener);
    let activations = 0;
    vi.mocked(chrome.tabs.sendMessage).mockImplementation(async (_tabId: number, message: unknown) => {
      if ((message as { type?: string }).type === 'ACTIVATE_ELEMENT_PICKER') {
        activations += 1;
      }
      return undefined;
    });
    // The pick's read of its session answers only once a new start is active and storing its own
    const sessionKey = `pickerSession:${CLAUDE_TAB.id}`;
    let releaseRead: () => void = () => undefined;
    let held = false;
    const realGet = vi.mocked(chrome.storage.session.get).getMockImplementation() as (keys?: unknown) => Promise<Record<string, unknown>>;
    vi.mocked(chrome.storage.session.get).mockImplementation(((keys?: unknown) => {
      const result = realGet(keys);
      if (held || keys !== sessionKey) {
        return result;
      }
      held = true;
      return new Promise((resolve) => { releaseRead = () => { resolve(result); }; });
    }) as never);

    const picked = send(listener, { type: 'ELEMENT_SELECTED', data: { selector: SEND_BUTTON } }, { tab: CLAUDE_TAB });
    await vi.waitFor(() => { expect(held).toBe(true); });
    const restarted = startOn(listener);
    await vi.waitFor(() => { expect(activations).toBe(1); });
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    releaseRead();

    expect(await picked).toEqual({ success: true });
    expect(await restarted).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    expect(await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: SEND_BUTTON } }, { tab: CLAUDE_TAB })).toEqual({ success: true });
  });

  it('keeps the session of a start that lands while the stop deactivates the pickers', async () => {
    const listener = await startServiceWorker();
    await startOn(listener);
    let releaseDeactivate: () => void = () => undefined;
    vi.mocked(chrome.tabs.sendMessage).mockImplementation((_tabId: number, message: unknown) =>
      (message as { type?: string }).type === 'DEACTIVATE_ELEMENT_PICKER'
        ? new Promise((resolve) => { releaseDeactivate = () => { resolve(undefined); }; })
        : Promise.resolve(undefined));

    const stopped = send(listener, { type: 'STOP_ELEMENT_PICKER' });
    await vi.waitFor(() => { expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(CLAUDE_TAB.id, expect.objectContaining({ type: 'DEACTIVATE_ELEMENT_PICKER' })); });
    expect(await startOn(listener)).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    releaseDeactivate();

    expect(await stopped).toEqual({ success: true });
    // The stop ends the activation it saw, not the one of the start since
    const [firstActivation, deactivation, secondActivation] = pickerMessages();
    expect(deactivation).toMatchObject({ type: 'DEACTIVATE_ELEMENT_PICKER', attempt: firstActivation?.attempt });
    expect(secondActivation?.attempt).not.toBe(firstActivation?.attempt);
    expect(await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: SEND_BUTTON } }, { tab: CLAUDE_TAB })).toEqual({ success: true });
  });

  // Guards the chain of session changes: the stop's read and its removal are one step
  it('keeps the session of a start that lands while the stop reads what to remove (one step)', async () => {
    const listener = await startServiceWorker();
    await startOn(listener);
    // The stop reads the sessions to remove; that read answers only once a new start was sent
    let releaseRead: () => void = () => undefined;
    let deactivating = false;
    vi.mocked(chrome.tabs.sendMessage).mockImplementation(async (_tabId: number, message: unknown) => {
      if ((message as { type?: string }).type === 'DEACTIVATE_ELEMENT_PICKER') {
        deactivating = true;
      }
      return undefined;
    });
    const realGet = vi.mocked(chrome.storage.session.get).getMockImplementation();
    vi.mocked(chrome.storage.session.get).mockImplementation(((keys?: unknown) => {
      const result = (realGet as (keys?: unknown) => Promise<Record<string, unknown>>)(keys);
      if (!deactivating || keys !== null) {
        return result;
      }
      deactivating = false;
      return new Promise((resolve) => { releaseRead = () => { resolve(result); }; });
    }) as never);

    const stopped = send(listener, { type: 'STOP_ELEMENT_PICKER' });
    await vi.waitFor(() => { expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(CLAUDE_TAB.id, expect.objectContaining({ type: 'DEACTIVATE_ELEMENT_PICKER' })); });
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    const restarted = startOn(listener);
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    releaseRead();

    expect(await stopped).toEqual({ success: true });
    expect(await restarted).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    expect(await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: SEND_BUTTON } }, { tab: CLAUDE_TAB })).toEqual({ success: true });
  });
});

describe('background: a pick cancelled in one tab', () => {
  const OTHER_TAB = { id: 8, windowId: 3, url: 'https://claude.ai/chat/1', active: false } as chrome.tabs.Tab;

  beforeEach(() => {
    Object.assign(getChromeMock().tabs, {
      get: vi.fn().mockResolvedValue(CLAUDE_TAB),
      update: vi.fn().mockResolvedValue(CLAUDE_TAB)
    });
  });

  it('ends only that tab\'s pick: a pick open in another tab goes on', async () => {
    Object.assign(getChromeMock().tabs, {
      get: vi.fn(async (tabId: number) => (tabId === OTHER_TAB.id ? OTHER_TAB : CLAUDE_TAB)),
      update: vi.fn().mockResolvedValue(CLAUDE_TAB)
    });
    const listener = await startServiceWorker();
    await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai', pickId: 'claude-pick' } });
    await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: OTHER_TAB.id, repairHostname: 'claude.ai', pickId: 'other-pick' } });
    const attempt = lastAttempt(CLAUDE_TAB.id);
    vi.mocked(chrome.tabs.sendMessage).mockClear();

    // The other tab reloads: its picker sends PICKER_CANCELLED as its page unloads
    expect(await send(listener, { type: 'PICKER_CANCELLED' }, { tab: OTHER_TAB })).toEqual({ success: true });

    expect(Object.keys(await chrome.storage.session.get(null))).toEqual([`pickerSession:${CLAUDE_TAB.id}`]);
    expect(toldCancelled()).toEqual([pickCancelled(OTHER_TAB.id, 'other-pick')]);
    expect(chrome.tabs.sendMessage).not.toHaveBeenCalledWith(CLAUDE_TAB.id, expect.objectContaining({ type: 'DEACTIVATE_ELEMENT_PICKER' }));
    expect(await send(listener, { type: 'ELEMENT_SELECTED', attempt, data: { selector: SEND_BUTTON } }, { tab: CLAUDE_TAB })).toEqual({ success: true });
  });

  it('stops a start still activating in that tab, and only there', async () => {
    Object.assign(getChromeMock().tabs, {
      get: vi.fn(async (tabId: number) => (tabId === OTHER_TAB.id ? OTHER_TAB : CLAUDE_TAB)),
      update: vi.fn().mockResolvedValue(CLAUDE_TAB)
    });
    const listener = await startServiceWorker();
    await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai', pickId: 'first' } });
    // A new start in each tab, its activation answered only when the test says
    const answers = new Map<number, () => void>();
    vi.mocked(chrome.tabs.sendMessage).mockImplementation((tabId: number, message: unknown) =>
      (message as { type?: string }).type === 'ACTIVATE_ELEMENT_PICKER'
        ? new Promise((resolve) => { answers.set(tabId, () => { resolve(undefined); }); })
        : Promise.resolve(undefined));
    const restarted = send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai', pickId: 'restart' } });
    const otherStart = send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: OTHER_TAB.id, repairHostname: 'claude.ai', pickId: 'other' } });
    await vi.waitFor(() => { expect(answers.size).toBe(2); });

    // The user presses Escape on the picker of the first tab before the new start activates there
    expect(await send(listener, { type: 'PICKER_CANCELLED' }, { tab: CLAUDE_TAB })).toEqual({ success: true });
    answers.get(CLAUDE_TAB.id as number)?.();
    answers.get(OTHER_TAB.id as number)?.();

    // Stopped by the user on the page, which the extension pages are told: no failure (My-Prompt-Manager-nzbl)
    expect(await restarted).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    expect(await otherStart).toEqual({ success: true, tabId: OTHER_TAB.id });
    // It ends its own activation, by its attempt
    const restartActivation = vi.mocked(chrome.tabs.sendMessage).mock.calls
      .filter(([tabId, message]) => tabId === CLAUDE_TAB.id && (message as { type?: string }).type === 'ACTIVATE_ELEMENT_PICKER')
      .at(-1)?.[1] as { attempt?: string } | undefined;
    expect(restartActivation?.attempt).toEqual(expect.any(String));
    expect(chrome.tabs.sendMessage).toHaveBeenLastCalledWith(CLAUDE_TAB.id, { type: 'DEACTIVATE_ELEMENT_PICKER', source: 'background', attempt: restartActivation?.attempt });
    expect(Object.keys(await chrome.storage.session.get(null))).toEqual([`pickerSession:${OTHER_TAB.id}`]);
    // The start it stopped, then the session it forgot: the other tab's pick goes on
    expect(toldCancelled()).toEqual([pickCancelled(CLAUDE_TAB.id, 'restart'), pickCancelled(CLAUDE_TAB.id, 'first')]);
  });

  it('keeps the session of a later start when the cancel of an earlier picker comes after it was stored', async () => {
    const listener = await startServiceWorker();
    await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai', pickId: 'earlier' } });
    const activations = () => vi.mocked(chrome.tabs.sendMessage).mock.calls
      .map(([, message]) => message as { type?: string; attempt?: string })
      .filter((message) => message.type === 'ACTIVATE_ELEMENT_PICKER');
    const earlier = activations()[0]?.attempt;
    expect(await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai', pickId: 'later' } }))
      .toEqual({ success: true, tabId: CLAUDE_TAB.id });
    const later = activations()[1]?.attempt;
    vi.mocked(chrome.tabs.sendMessage).mockClear();

    // The page sent the cancel of the earlier picker (Escape) before the later activation reached it,
    // and the service worker handles it last
    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt: earlier }, { tab: CLAUDE_TAB })).toEqual({ success: true });

    const key = `pickerSession:${CLAUDE_TAB.id}`;
    expect((await chrome.storage.session.get(key))[key]).toMatchObject({ attempt: later });
    expect(chrome.tabs.sendMessage).not.toHaveBeenCalled();
    // The later start's session told the earlier pick it replaced; the cancel ends nothing more
    expect(toldCancelled()).toEqual([pickCancelled(CLAUDE_TAB.id, 'earlier')]);
    expect(await send(listener, { type: 'ELEMENT_SELECTED', attempt: later, data: { selector: SEND_BUTTON } }, { tab: CLAUDE_TAB })).toEqual({ success: true });
  });

  it('forgets the session of the start whose picker the page cancelled', async () => {
    const listener = await startServiceWorker();
    await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai', pickId: 'pick' } });
    const activation = vi.mocked(chrome.tabs.sendMessage).mock.calls
      .map(([, message]) => message as { type?: string; attempt?: string })
      .find((message) => message.type === 'ACTIVATE_ELEMENT_PICKER');

    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt: activation?.attempt }, { tab: CLAUDE_TAB })).toEqual({ success: true });

    expect(await chrome.storage.session.get(null)).toEqual({});
    expect(toldCancelled()).toEqual([pickCancelled(CLAUDE_TAB.id, 'pick')]);
  });

  /** The ACTIVATE messages sent to the tab, each answered only when the test says */
  const holdTabActivations = () => {
    const held: Array<{ attempt?: string; answer: () => void }> = [];
    vi.mocked(chrome.tabs.sendMessage).mockImplementation((_tabId: number, message: unknown) => {
      const { type, attempt } = message as { type?: string; attempt?: string };
      return type === 'ACTIVATE_ELEMENT_PICKER'
        ? new Promise((resolve) => { held.push({ attempt, answer: () => { resolve(undefined); } }); })
        : Promise.resolve(undefined);
    });
    return held;
  };
  /** A start on the tab, named `pickId` as Add a custom site names its pick, so the notices say which picks a cancel ends */
  const startOnTab = (listener: MessageListener, pickId: string) =>
    send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai', pickId } });

  it('forgets an earlier session when the page cancels the picker of a start still in flight', async () => {
    const listener = await startServiceWorker();
    expect(await startOnTab(listener, 'earlier')).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    const held = holdTabActivations();
    const later = startOnTab(listener, 'later');
    await vi.waitFor(() => { expect(held).toHaveLength(1); });

    // The page received the later activation, then the user pressed Escape: the cancel names the later start
    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt: held[0]?.attempt }, { tab: CLAUDE_TAB })).toEqual({ success: true });
    held[0]?.answer();

    expect(await later).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    expect(await chrome.storage.session.get(null)).toEqual({});
    expect(toldCancelled()).toEqual([pickCancelled(CLAUDE_TAB.id, 'later'), pickCancelled(CLAUDE_TAB.id, 'earlier')]);
  });

  it('keeps the session of a start activated after the start whose picker the page cancelled', async () => {
    const listener = await startServiceWorker();
    // The first activation is answered only when the test says; the later ones at once
    let answerFirst: () => void = () => undefined;
    const activations: Array<string | undefined> = [];
    vi.mocked(chrome.tabs.sendMessage).mockImplementation((_tabId: number, message: unknown) => {
      const { type, attempt } = message as { type?: string; attempt?: string };
      if (type !== 'ACTIVATE_ELEMENT_PICKER') {
        return Promise.resolve(undefined);
      }
      activations.push(attempt);
      return activations.length === 1
        ? new Promise((resolve) => { answerFirst = () => { resolve(undefined); }; })
        : Promise.resolve(undefined);
    });
    const first = startOnTab(listener, 'first');
    await vi.waitFor(() => { expect(activations).toHaveLength(1); });
    // The page cancelled the first picker (Escape), then received the activation of a later start,
    // which the service worker stored before it handled the cancel
    expect(await startOnTab(listener, 'later')).toEqual({ success: true, tabId: CLAUDE_TAB.id });

    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt: activations[0] }, { tab: CLAUDE_TAB })).toEqual({ success: true });
    answerFirst();

    expect(await first).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    const key = `pickerSession:${CLAUDE_TAB.id}`;
    expect((await chrome.storage.session.get(key))[key]).toMatchObject({ attempt: activations[1] });
    // Only the first pick ended: the page that started the later one still picks (My-Prompt-Manager-nzbl)
    expect(toldCancelled()).toEqual([pickCancelled(CLAUDE_TAB.id, 'first')]);
  });

  it('forgets a session kept between two starts in flight when the cancel stops the later one', async () => {
    const listener = await startServiceWorker();
    // The first and third activations are answered only when the test says; the second at once
    const held = new Map<number, () => void>();
    const activations: Array<string | undefined> = [];
    vi.mocked(chrome.tabs.sendMessage).mockImplementation((_tabId: number, message: unknown) => {
      const { type, attempt } = message as { type?: string; attempt?: string };
      if (type !== 'ACTIVATE_ELEMENT_PICKER') {
        return Promise.resolve(undefined);
      }
      activations.push(attempt);
      const index = activations.length;
      return index === 2
        ? Promise.resolve(undefined)
        : new Promise((resolve) => { held.set(index, () => { resolve(undefined); }); });
    });
    const first = startOnTab(listener, 'first');
    await vi.waitFor(() => { expect(activations).toHaveLength(1); });
    expect(await startOnTab(listener, 'second')).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    const third = startOnTab(listener, 'third');
    await vi.waitFor(() => { expect(activations).toHaveLength(3); });

    // The page took the first activation, then Escape, then the second and third: it holds the third,
    // which the cancel stops; the second start's session has no picker left
    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt: activations[0] }, { tab: CLAUDE_TAB })).toEqual({ success: true });
    held.get(1)?.();
    held.get(3)?.();

    expect(await first).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    // The cancel named the first start: the third, which it stops too, answers that the picker was
    // stopped, which tells its page, and is told of by no notice (Copilot on PR #892)
    expect(await third).toEqual(PICKER_STOPPED_ANSWER);
    expect(await chrome.storage.session.get(null)).toEqual({});
    expect(toldCancelled()).toEqual([pickCancelled(CLAUDE_TAB.id, 'first'), pickCancelled(CLAUDE_TAB.id, 'second')]);
  });

  it('forgets a session stored before the service worker restarted when the page cancels a start made after it', async () => {
    // Two starts before the restart: the session's activation is not the first one sent
    const beforeRestart = await startServiceWorker();
    expect(await startOnTab(beforeRestart, 'first')).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    expect(await startOnTab(beforeRestart, 'second')).toEqual({ success: true, tabId: CLAUDE_TAB.id });

    const afterRestart = await startServiceWorker();
    const held = holdTabActivations();
    const later = startOnTab(afterRestart, 'after-restart');
    await vi.waitFor(() => { expect(held).toHaveLength(1); });
    expect(await send(afterRestart, { type: 'PICKER_CANCELLED', attempt: held[0]?.attempt }, { tab: CLAUDE_TAB })).toEqual({ success: true });
    held[0]?.answer();

    expect(await later).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    expect(await chrome.storage.session.get(null)).toEqual({});
    // The second start's session told the first pick it replaced, before the restart
    expect(toldCancelled()).toEqual([pickCancelled(CLAUDE_TAB.id, 'first'), pickCancelled(CLAUDE_TAB.id, 'after-restart'), pickCancelled(CLAUDE_TAB.id, 'second')]);
  });

  it('keeps the session of a start already storing it when the cancel of an earlier picker comes', async () => {
    const listener = await startServiceWorker();
    await startOnTab(listener, 'earlier');
    const key = `pickerSession:${CLAUDE_TAB.id}`;
    const earlier = ((await chrome.storage.session.get(key))[key] as { attempt?: string }).attempt;
    // The next session write waits until the test says
    let releaseWrite: () => void = () => undefined;
    let writing = false;
    const realSet = vi.mocked(chrome.storage.session.set).getMockImplementation() as (items: Record<string, unknown>) => Promise<void>;
    vi.mocked(chrome.storage.session.set).mockImplementationOnce(((items: Record<string, unknown>) => {
      writing = true;
      return new Promise<void>((resolve) => { releaseWrite = () => { void realSet(items).then(resolve); }; });
    }) as never);
    vi.mocked(chrome.tabs.sendMessage).mockClear();

    // The page took the later activation after the Escape on the earlier picker; the later start is
    // storing its session when the cancel comes
    const later = startOnTab(listener, 'later');
    await vi.waitFor(() => { expect(writing).toBe(true); });
    const cancelled = send(listener, { type: 'PICKER_CANCELLED', attempt: earlier }, { tab: CLAUDE_TAB });
    releaseWrite();

    expect(await later).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    expect(await cancelled).toEqual({ success: true });
    expect(chrome.tabs.sendMessage).not.toHaveBeenCalledWith(CLAUDE_TAB.id, expect.objectContaining({ type: 'DEACTIVATE_ELEMENT_PICKER' }));
    // The earlier session went with the later start's write, which told its pick; nothing more ends now
    expect(toldCancelled()).toEqual([pickCancelled(CLAUDE_TAB.id, 'earlier')]);
    expect(await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: SEND_BUTTON } }, { tab: CLAUDE_TAB })).toEqual({ success: true });
  });

  // Guards the cancel's step: its read and its removal are one step, so a start cannot store in between
  it('keeps the session of a start that stores while a cancel reads the session (one step)', async () => {
    const listener = await startServiceWorker();
    await startOnTab(listener, 'earlier');
    const key = `pickerSession:${CLAUDE_TAB.id}`;
    const earlier = ((await chrome.storage.session.get(key))[key] as { attempt?: string }).attempt;
    // The cancel's read of the session answers only once a new start asked to store its own
    let releaseRead: () => void = () => undefined;
    let held = false;
    const realGet = vi.mocked(chrome.storage.session.get).getMockImplementation() as (keys?: unknown) => Promise<Record<string, unknown>>;
    vi.mocked(chrome.storage.session.get).mockImplementation(((keys?: unknown) => {
      const result = realGet(keys);
      if (held || keys !== key) {
        return result;
      }
      held = true;
      return new Promise((resolve) => { releaseRead = () => { resolve(result); }; });
    }) as never);
    let activations = 0;
    vi.mocked(chrome.tabs.sendMessage).mockImplementation(async (_tabId: number, message: unknown) => {
      if ((message as { type?: string }).type === 'ACTIVATE_ELEMENT_PICKER') {
        activations += 1;
      }
      return undefined;
    });

    const cancelled = send(listener, { type: 'PICKER_CANCELLED', attempt: earlier }, { tab: CLAUDE_TAB });
    await vi.waitFor(() => { expect(held).toBe(true); });
    const restarted = startOnTab(listener, 'later');
    await vi.waitFor(() => { expect(activations).toBe(1); });
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    releaseRead();

    expect(await cancelled).toEqual({ success: true });
    expect(await restarted).toEqual({ success: true, tabId: CLAUDE_TAB.id });
    // Only the earlier pick ended: the page that started the later one, begun during the cancel's read, still picks
    expect(toldCancelled()).toEqual([pickCancelled(CLAUDE_TAB.id, 'earlier')]);
    expect(await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: SEND_BUTTON } }, { tab: CLAUDE_TAB })).toEqual({ success: true });
  });

  // A late cancel of an earlier picker, as "Place the icon" starts: it opened no picker, so it answers
  // that the picker was stopped, and the popup shows it, never success (Copilot on PR #892)
  it('stops a start that has not activated yet in that tab: it sends no activation, and answers that the picker was stopped', async () => {
    const listener = await startServiceWorker();
    vi.mocked(chrome.tabs.sendMessage).mockResolvedValue(undefined);
    // The content script is being injected when the user presses Escape on the picker of the tab
    let finishInjection: () => void = () => undefined;
    vi.mocked(chrome.scripting.executeScript).mockImplementationOnce(() =>
      new Promise((resolve) => { finishInjection = () => { resolve([{ result: true }] as never); }; }));

    const started = startOnTab(listener, 'pick');
    await vi.waitFor(() => { expect(chrome.scripting.executeScript).toHaveBeenCalled(); });
    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt: 'an-earlier-start' }, { tab: CLAUDE_TAB })).toEqual({ success: true });
    finishInjection();

    expect(await started).toEqual(PICKER_STOPPED_ANSWER);
    expect(chrome.tabs.sendMessage).not.toHaveBeenCalledWith(CLAUDE_TAB.id, expect.objectContaining({ type: 'ACTIVATE_ELEMENT_PICKER' }));
    expect(await chrome.storage.session.get(null)).toEqual({});
    expect(toldCancelled()).toEqual([]);
  });
});

describe('background: a pick cancelled on its page, told to the extension pages (My-Prompt-Manager-nzbl)', () => {
  /** A Custom site's page, where Add a custom site picks; Claude's, where Place the icon does */
  const SITE_TAB = { id: 11, windowId: 3, url: 'https://chat.example.com/', active: true } as chrome.tabs.Tab;
  const TABS = [SITE_TAB, CLAUDE_TAB];

  beforeEach(() => {
    Object.assign(getChromeMock().tabs, {
      get: vi.fn(async (tabId: number) => TABS.find((tab) => tab.id === tabId) ?? CLAUDE_TAB),
      update: vi.fn().mockResolvedValue(SITE_TAB)
    });
  });

  /** Pick Element in the side panel's form: the site's tab, no Platform to repair, the pick named as the form names it */
  const startOnSite = (listener: MessageListener, pickId = 'site-pick') =>
    send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: SITE_TAB.id, pickId } });

  it('tells them which pick the page cancelled, by the name its page gave it, and its tab', async () => {
    const listener = await startServiceWorker();
    expect(await startOnSite(listener)).toEqual({ success: true, tabId: SITE_TAB.id });

    // Escape on the page: the cancel names the start whose picker it ends
    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt: lastAttempt(SITE_TAB.id) }, { tab: SITE_TAB })).toEqual({ success: true });

    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'site-pick')]);
    expect(await chrome.storage.session.get(null)).toEqual({});
  });

  it.each([
    ['Place the icon, which names no pick: nothing waits on it', { repairHostname: 'claude.ai' }],
    ['a pick named by no string', { repairHostname: 'claude.ai', pickId: 42 }],
    ['a pick named by an empty string', { repairHostname: 'claude.ai', pickId: '' }],
    ['a pick named by a string longer than an id', { repairHostname: 'claude.ai', pickId: 'x'.repeat(101) }]
  ])('tells them nothing for %s', async (_pick, data) => {
    const listener = await startServiceWorker();
    expect(await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, ...data } })).toEqual({ success: true, tabId: CLAUDE_TAB.id });

    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt: lastAttempt(CLAUDE_TAB.id) }, { tab: CLAUDE_TAB })).toEqual({ success: true });

    expect(await chrome.storage.session.get(null)).toEqual({});
    expect(toldCancelled()).toEqual([]);
  });

  it('names only the pick cancelled: a pick open in another tab goes on', async () => {
    const listener = await startServiceWorker();
    await startOnSite(listener);
    await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai', pickId: 'claude-pick' } });

    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt: lastAttempt(CLAUDE_TAB.id) }, { tab: CLAUDE_TAB })).toEqual({ success: true });

    expect(toldCancelled()).toEqual([pickCancelled(CLAUDE_TAB.id, 'claude-pick')]);
    expect(await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: '#notes' } }, { tab: SITE_TAB })).toEqual({ success: true });
  });

  it('tells them nothing more for the cancel of a stale attempt, which ends nothing', async () => {
    const listener = await startServiceWorker();
    await startOnSite(listener, 'earlier');
    const earlier = lastAttempt(SITE_TAB.id);
    expect(await startOnSite(listener, 'later')).toEqual({ success: true, tabId: SITE_TAB.id });
    // The later start's session replaced the earlier pick's, and told it
    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'earlier')]);

    // The cancel of the earlier picker, handled after the later start stored its session: the page holds the later picker
    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt: earlier }, { tab: SITE_TAB })).toEqual({ success: true });

    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'earlier')]);
    expect(await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: '#notes' } }, { tab: SITE_TAB })).toEqual({ success: true });
  });

  it('tells them nothing more for a cancel that comes once the pick has ended', async () => {
    const listener = await startServiceWorker();
    await startOnSite(listener);
    const attempt = lastAttempt(SITE_TAB.id);
    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt }, { tab: SITE_TAB })).toEqual({ success: true });

    // The page then unloads, or a cancel comes again: there is nothing left to end
    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt }, { tab: SITE_TAB })).toEqual({ success: true });
    expect(await send(listener, { type: 'PICKER_CANCELLED' }, { tab: SITE_TAB })).toEqual({ success: true });

    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'site-pick')]);
  });

  it('tells them once when the cancel stops a start still in flight in that tab, which answers success: the user stopped it', async () => {
    const listener = await startServiceWorker();
    const held = holdPickActivations();
    const started = startOnSite(listener);
    await vi.waitFor(() => { expect(held).toHaveLength(1); });

    // The page took the activation and the user pressed Escape before the service worker had its answer
    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt: held[0]?.attempt }, { tab: SITE_TAB })).toEqual({ success: true });
    held[0]?.answer();

    expect(await started).toEqual({ success: true, tabId: SITE_TAB.id });
    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'site-pick')]);
    expect(chrome.tabs.sendMessage).toHaveBeenLastCalledWith(SITE_TAB.id, { type: 'DEACTIVATE_ELEMENT_PICKER', source: 'background', attempt: held[0]?.attempt });
    expect(await chrome.storage.session.get(null)).toEqual({});
  });

  it('tells them only the pick a start storing its session replaces, when the cancel of that earlier picker comes as it stores: it keeps its picker', async () => {
    const listener = await startServiceWorker();
    await startOnSite(listener, 'earlier');
    const earlier = lastAttempt(SITE_TAB.id);
    // The next session write waits until the test says
    let releaseWrite: () => void = () => undefined;
    let writing = false;
    const realSet = vi.mocked(chrome.storage.session.set).getMockImplementation() as (items: Record<string, unknown>) => Promise<void>;
    vi.mocked(chrome.storage.session.set).mockImplementationOnce(((items: Record<string, unknown>) => {
      writing = true;
      return new Promise<void>((resolve) => { releaseWrite = () => { void realSet(items).then(resolve); }; });
    }) as never);

    const later = startOnSite(listener, 'later');
    await vi.waitFor(() => { expect(writing).toBe(true); });
    const cancelled = send(listener, { type: 'PICKER_CANCELLED', attempt: earlier }, { tab: SITE_TAB });
    releaseWrite();

    expect(await later).toEqual({ success: true, tabId: SITE_TAB.id });
    expect(await cancelled).toEqual({ success: true });
    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'earlier')]);
  });

  // Copilot on PR #892: the activation fails once the page has cancelled (it unloaded, say)
  it.each([
    ['its own cancel, which answers success: the user stopped it, and its pick is told once', 'own', { success: true, tabId: SITE_TAB.id }, ['site-pick']],
    ['the cancel of another attempt, which answers that the picker was stopped, and is told of by no notice', 'another', PICKER_STOPPED_ANSWER, []]
  ] as const)('answers a start whose activation fails after %s', async (_case, whose, answer, told) => {
    const listener = await startServiceWorker();
    const logger = await import('../../utils/logger');
    const held = holdPickActivations();
    const started = startOnSite(listener);
    await vi.waitFor(() => { expect(held).toHaveLength(1); });

    const attempt = whose === 'own' ? held[0]?.attempt : 'an-earlier-attempt';
    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt }, { tab: SITE_TAB })).toEqual({ success: true });
    held[0]?.fail(new Error('The message port closed before a response was received.'));

    expect(await started).toEqual(answer);
    expect(toldCancelled()).toEqual(told.map((pickId) => pickCancelled(SITE_TAB.id, pickId)));
    expect(logger.error).not.toHaveBeenCalledWith('Failed to activate element picker', expect.anything(), expect.anything());
    expect(await chrome.storage.session.get(null)).toEqual({});
  });

  // Copilot on PR #892: one tab holds one picker, so the pick of the start it replaced ended there
  it('tells the pick a later start on the same tab replaces as it stores its session: the side panel\'s, then a picker window\'s', async () => {
    const listener = await startServiceWorker();
    expect(await startOnSite(listener, 'side-panel-pick')).toEqual({ success: true, tabId: SITE_TAB.id });

    expect(await startOnSite(listener, 'picker-window-pick')).toEqual({ success: true, tabId: SITE_TAB.id });
    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'side-panel-pick')]);

    // Escape on the page then ends the picker window's pick, told once too
    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt: lastAttempt(SITE_TAB.id) }, { tab: SITE_TAB })).toEqual({ success: true });
    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'side-panel-pick'), pickCancelled(SITE_TAB.id, 'picker-window-pick')]);
  });

  it('tells the pick of a form that "Place the icon" replaces on the same tab', async () => {
    const listener = await startServiceWorker();
    await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, pickId: 'form-pick' } });

    expect(await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, repairHostname: 'claude.ai' } })).toEqual({ success: true, tabId: CLAUDE_TAB.id });

    expect(toldCancelled()).toEqual([pickCancelled(CLAUDE_TAB.id, 'form-pick')]);
  });

  it('tells the pick whose session a later start removes when it cannot store its own: the page holds neither picker', async () => {
    const listener = await startServiceWorker();
    await startOnSite(listener, 'earlier');
    vi.mocked(chrome.storage.session.set).mockRejectedValueOnce(new Error('Session storage quota exceeded'));

    expect(await startOnSite(listener, 'later')).toEqual({ success: false, error: 'Session storage quota exceeded' });

    expect(await chrome.storage.session.get(null)).toEqual({});
    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'earlier')]);
  });

  it('tells the pick of a start whose activation a later one followed: the page holds the later picker', async () => {
    const listener = await startServiceWorker();
    const held = holdPickActivations();
    const earlier = startOnSite(listener, 'earlier');
    await vi.waitFor(() => { expect(held).toHaveLength(1); });
    const later = startOnSite(listener, 'later');
    await vi.waitFor(() => { expect(held).toHaveLength(2); });

    // The later activation's answer comes back first
    held[1]?.answer();
    expect(await later).toEqual({ success: true, tabId: SITE_TAB.id });
    held[0]?.answer();

    expect(await earlier).toEqual({ success: true, tabId: SITE_TAB.id });
    const key = `pickerSession:${SITE_TAB.id}`;
    expect((await chrome.storage.session.get(key))[key]).toMatchObject({ attempt: held[1]?.attempt, pickId: 'later' });
    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'earlier')]);
  });

  it('tells each pick that a stop of every picker ends', async () => {
    const listener = await startServiceWorker();
    await startOnSite(listener, 'side-panel-pick');
    await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: CLAUDE_TAB.id, pickId: 'picker-window-pick' } });

    expect(await send(listener, { type: 'STOP_ELEMENT_PICKER' })).toEqual({ success: true });

    expect(await chrome.storage.session.get(null)).toEqual({});
    expect(toldCancelled()).toHaveLength(2);
    expect(toldCancelled()).toEqual(expect.arrayContaining([pickCancelled(SITE_TAB.id, 'side-panel-pick'), pickCancelled(CLAUDE_TAB.id, 'picker-window-pick')]));
  });

  it('tells them nothing for a start a stop of every picker stops, which still answers that the picker was stopped', async () => {
    const listener = await startServiceWorker();
    const held = holdPickActivations();
    const started = startOnSite(listener);
    await vi.waitFor(() => { expect(held).toHaveLength(1); });

    expect(await send(listener, { type: 'STOP_ELEMENT_PICKER' })).toEqual({ success: true });
    held[0]?.answer();

    expect(await started).toEqual({ success: false, error: 'The element picker was stopped' });
    expect(toldCancelled()).toEqual([]);
  });

  it('makes no error of a message no extension page is open to receive', async () => {
    const listener = await startServiceWorker();
    // The logger the service worker loaded with, mocked afresh as the modules were reset
    const logger = await import('../../utils/logger');
    await startOnSite(listener);

    const { sent, unhandled } = await withPlainSendMessage(() => Promise.reject(new Error(NO_RECEIVER)), async () => {
      expect(await send(listener, { type: 'PICKER_CANCELLED', attempt: lastAttempt(SITE_TAB.id) }, { tab: SITE_TAB })).toEqual({ success: true });
    });

    expect(sent).toEqual([pickCancelled(SITE_TAB.id, 'site-pick')]);
    expect(unhandled).toEqual([]);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('logs any other failure to send it, as a warning', async () => {
    const listener = await startServiceWorker();
    const logger = await import('../../utils/logger');
    await startOnSite(listener);

    const { unhandled } = await withPlainSendMessage(() => Promise.reject(new Error('Message length exceeded maximum allowed length.')), async () => {
      expect(await send(listener, { type: 'PICKER_CANCELLED', attempt: lastAttempt(SITE_TAB.id) }, { tab: SITE_TAB })).toEqual({ success: true });
    });

    expect(unhandled).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('Could not tell the extension pages a pick was cancelled', expect.objectContaining({
      tabId: SITE_TAB.id,
      error: 'Message length exceeded maximum allowed length.'
    }));
  });
});

describe('background: a pick whose tab closes, told to the extension pages (My-Prompt-Manager-nzbl)', () => {
  const SITE_TAB = { id: 11, windowId: 3, url: 'https://chat.example.com/', active: true } as chrome.tabs.Tab;

  beforeEach(() => {
    Object.assign(getChromeMock().tabs, {
      get: vi.fn().mockResolvedValue(SITE_TAB),
      update: vi.fn().mockResolvedValue(SITE_TAB)
    });
  });

  /** Chrome tells the service worker the tab closed: every tabs.onRemoved listener it registered */
  const closeTab = (tabId: number | undefined) => {
    for (const [listener] of vi.mocked(getChromeMock().tabs.onRemoved.addListener).mock.calls) {
      (listener as (removedTabId: number, removeInfo: chrome.tabs.OnRemovedInfo) => void)(tabId as number, { windowId: 3, isWindowClosing: false });
    }
  };
  const sessionGone = () => vi.waitFor(async () => { expect(await chrome.storage.session.get(null)).toEqual({}); });
  const pickOnSite = (listener: MessageListener) =>
    send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: SITE_TAB.id, pickId: 'site-pick' } });
  const attemptOnSite = () => vi.mocked(chrome.tabs.sendMessage).mock.calls
    .map(([, message]) => message as { type?: string; attempt?: string })
    .filter((message) => message.type === 'ACTIVATE_ELEMENT_PICKER')
    .at(-1)?.attempt;

  it('tells them once the tab closes with no cancel from its page, which a crashed or discarded page never sends', async () => {
    const listener = await startServiceWorker();
    expect(await pickOnSite(listener)).toEqual({ success: true, tabId: SITE_TAB.id });

    closeTab(SITE_TAB.id);
    await sessionGone();

    await vi.waitFor(() => { expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'site-pick')]); });
  });

  it('tells them once when the tab closes before its page\'s cancel comes: the cancel, then, ends nothing', async () => {
    const listener = await startServiceWorker();
    await pickOnSite(listener);
    const attempt = attemptOnSite();

    closeTab(SITE_TAB.id);
    await sessionGone();
    // The cancel its page sent as it unloaded, handled once the tab's session was forgotten
    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt }, { tab: SITE_TAB })).toEqual({ success: true });
    await new Promise((resolve) => { setTimeout(resolve, 10); });

    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'site-pick')]);
  });

  it('tells them once when its page\'s cancel comes before the tab closes: the close, then, forgets nothing', async () => {
    const listener = await startServiceWorker();
    await pickOnSite(listener);

    expect(await send(listener, { type: 'PICKER_CANCELLED', attempt: attemptOnSite() }, { tab: SITE_TAB })).toEqual({ success: true });
    closeTab(SITE_TAB.id);
    await new Promise((resolve) => { setTimeout(resolve, 10); });

    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'site-pick')]);
  });

  it('tells them once when the tab closes while its page\'s cancel reads the session (one step)', async () => {
    const listener = await startServiceWorker();
    await pickOnSite(listener);
    const key = `pickerSession:${SITE_TAB.id}`;
    // The cancel's read of the session answers only once the tab has closed
    let releaseRead: () => void = () => undefined;
    let held = false;
    const realGet = vi.mocked(chrome.storage.session.get).getMockImplementation() as (keys?: unknown) => Promise<Record<string, unknown>>;
    vi.mocked(chrome.storage.session.get).mockImplementation(((keys?: unknown) => {
      const result = realGet(keys);
      if (held || keys !== key) {
        return result;
      }
      held = true;
      return new Promise((resolve) => { releaseRead = () => { resolve(result); }; });
    }) as never);

    const cancelled = send(listener, { type: 'PICKER_CANCELLED', attempt: attemptOnSite() }, { tab: SITE_TAB });
    await vi.waitFor(() => { expect(held).toBe(true); });
    closeTab(SITE_TAB.id);
    releaseRead();

    expect(await cancelled).toEqual({ success: true });
    await sessionGone();
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'site-pick')]);
  });

  // Copilot on PR #892: the activation's answer can come back once the tab's close was handled
  it('tells them once when the tab closes while a start activates there: the start stores no session for the closed tab and answers success', async () => {
    const listener = await startServiceWorker();
    const held = holdPickActivations();
    const started = pickOnSite(listener);
    await vi.waitFor(() => { expect(held).toHaveLength(1); });

    closeTab(SITE_TAB.id);
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    held[0]?.answer();

    expect(await started).toEqual({ success: true, tabId: SITE_TAB.id });
    expect(await chrome.storage.session.get(null)).toEqual({});
    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'site-pick')]);
  });

  it.each([
    ['the tab closes, then its page\'s cancel comes', ['close', 'cancel']],
    ['its page\'s cancel comes, then the tab closes', ['cancel', 'close']]
  ] as const)('tells them once when, as a start activates there, %s', async (_order, order) => {
    const listener = await startServiceWorker();
    const held = holdPickActivations();
    const started = pickOnSite(listener);
    await vi.waitFor(() => { expect(held).toHaveLength(1); });

    for (const step of order) {
      if (step === 'close') {
        closeTab(SITE_TAB.id);
      } else {
        expect(await send(listener, { type: 'PICKER_CANCELLED', attempt: held[0]?.attempt }, { tab: SITE_TAB })).toEqual({ success: true });
      }
      await new Promise((resolve) => { setTimeout(resolve, 10); });
    }
    held[0]?.answer();

    expect(await started).toEqual({ success: true, tabId: SITE_TAB.id });
    expect(await chrome.storage.session.get(null)).toEqual({});
    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'site-pick')]);
  });

  it('tells them nothing when a tab with no pick closes', async () => {
    await startServiceWorker();

    closeTab(SITE_TAB.id);
    await new Promise((resolve) => { setTimeout(resolve, 10); });

    expect(toldCancelled()).toEqual([]);
  });

  it('keeps the pick of another tab when one tab closes', async () => {
    const listener = await startServiceWorker();
    await pickOnSite(listener);

    closeTab(42);
    await new Promise((resolve) => { setTimeout(resolve, 10); });

    expect(toldCancelled()).toEqual([]);
    expect(Object.keys(await chrome.storage.session.get(null))).toEqual([`pickerSession:${SITE_TAB.id}`]);
  });
});

/**
 * Chrome takes back the access to the site the picker is on (My-Prompt-Manager-u2e2): Settings, chrome://extensions
 * and Chrome's site access menu each tell the service worker with chrome.permissions.onRemoved
 */
describe('background: a pick whose page Chrome lets the extension into no more', () => {
  /** A site being added, not in the Site settings yet; the other site of the user; a host to grant, where Place the icon picks */
  const SITE_TAB = { id: 11, windowId: 3, url: 'https://chat.example.com/', active: true } as chrome.tabs.Tab;
  const OTHER_TAB = { id: 12, windowId: 3, url: 'https://notes.example.com/' } as chrome.tabs.Tab;
  const COPILOT_COM_TAB = { id: 13, windowId: 3, url: 'https://copilot.com/chats/1' } as chrome.tabs.Tab;
  const TABS = [SITE_TAB, OTHER_TAB, COPILOT_COM_TAB, CLAUDE_TAB];
  const granted = new Set<string>();

  beforeEach(() => {
    granted.clear();
    [SITE_TAB, OTHER_TAB, COPILOT_COM_TAB].forEach(({ url }) => granted.add(`${new URL(url as string).origin}/*`));
    Object.assign(getChromeMock().tabs, {
      get: vi.fn(async (tabId: number) => TABS.find((tab) => tab.id === tabId)),
      update: vi.fn().mockResolvedValue(SITE_TAB)
    });
    vi.mocked(chrome.tabs.query).mockResolvedValue(TABS as never);
    vi.mocked(chrome.permissions.contains).mockImplementation((async ({ origins }: chrome.permissions.Permissions) => granted.has(origins?.[0] ?? '')) as never);
  });

  const revoke = ({ url }: chrome.tabs.Tab) => {
    granted.delete(`${new URL(url as string).origin}/*`);
    for (const [listener] of vi.mocked(chrome.permissions.onRemoved.addListener).mock.calls) {
      (listener as () => void)();
    }
  };
  const pickIn = (listener: MessageListener, tab: chrome.tabs.Tab, data: Record<string, unknown>) =>
    send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: tab.id, ...data } });
  /** The tabs whose picker the service worker closed, in order */
  const closedIn = () => vi.mocked(chrome.tabs.sendMessage).mock.calls
    .filter(([, message]) => (message as { type?: string }).type === 'DEACTIVATE_ELEMENT_PICKER')
    .map(([tabId]) => tabId);
  const heldTabs = async () => Object.keys(await chrome.storage.session.get(null));

  it('closes the picker on the page, tells the page that asked its pick ended, and takes no element from it', async () => {
    const listener = await startServiceWorker();
    expect(await pickIn(listener, SITE_TAB, { pickId: 'site-pick' })).toEqual({ success: true, tabId: SITE_TAB.id });
    vi.mocked(chrome.storage.local.set).mockClear();

    revoke(SITE_TAB);

    await vi.waitFor(() => { expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'site-pick')]); });
    expect(closedIn()).toEqual([SITE_TAB.id]);
    expect(await heldTabs()).toEqual([]);
    // A click made before the picker had left
    expect(await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: '#send' } }, { tab: SITE_TAB })).toEqual({ success: false, error: 'No active picker session' });
    expect(vi.mocked(chrome.runtime.sendMessage).mock.calls.map(([message]) => (message as { type?: string }).type)).not.toContain('ELEMENT_PICKER_RESULT');
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  it('at a host to grant, closes the picker of Place the icon, which stores no place', async () => {
    const listener = await startServiceWorker();
    expect(await pickIn(listener, COPILOT_COM_TAB, { repairHostname: 'copilot.com' })).toEqual({ success: true, tabId: COPILOT_COM_TAB.id });

    revoke(COPILOT_COM_TAB);

    await vi.waitFor(async () => { expect(await heldTabs()).toEqual([]); });
    expect(closedIn()).toEqual([COPILOT_COM_TAB.id]);
    expect(await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: SEND_BUTTON } }, { tab: COPILOT_COM_TAB })).toMatchObject({ success: false });
    expect(await storedRepairs()).toBeUndefined();
  });

  it('closes the picker of a pick begun before Chrome stopped the service worker', async () => {
    expect(await pickIn(await startServiceWorker(), SITE_TAB, { pickId: 'site-pick' })).toEqual({ success: true, tabId: SITE_TAB.id });
    vi.mocked(chrome.permissions.onRemoved.addListener).mockClear();
    await startServiceWorker();

    revoke(SITE_TAB);

    await vi.waitFor(() => { expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'site-pick')]); });
    expect(closedIn()).toEqual([SITE_TAB.id]);
    expect(await heldTabs()).toEqual([]);
  });

  it.each([
    ['another site, granted still', OTHER_TAB, {}],
    ['a Platform the manifest lists, which Chrome is not asked about', CLAUDE_TAB, { repairHostname: 'claude.ai' }]
  ])('leaves the pick on %s to go on', async (_page, tab, data) => {
    const listener = await startServiceWorker();
    await pickIn(listener, tab, { pickId: 'kept', ...data });

    revoke(SITE_TAB);
    await new Promise((resolve) => { setTimeout(resolve, 20); });

    expect(closedIn()).not.toContain(tab.id);
    expect(toldCancelled()).toEqual([]);
    expect(await heldTabs()).toEqual([`pickerSession:${String(tab.id)}`]);
  });

  it('leaves the pick begun on the page the tab went to while Chrome answered on the one before', async () => {
    const tab = { ...SITE_TAB };
    vi.mocked(chrome.tabs.query).mockResolvedValue([{ ...tab }] as never);
    vi.mocked(chrome.tabs.get).mockImplementation((async () => tab) as never);
    const listener = await startServiceWorker();
    let begun: unknown;
    vi.mocked(chrome.permissions.contains).mockImplementationOnce((async () => {
      tab.url = OTHER_TAB.url;
      begun = await pickIn(listener, tab, { pickId: 'next-page' });
      return false;
    }) as never);

    revoke(SITE_TAB);
    await vi.waitFor(() => { expect(begun).toEqual({ success: true, tabId: tab.id }); });
    await new Promise((resolve) => { setTimeout(resolve, 20); });

    expect(closedIn()).toEqual([]);
    expect(toldCancelled()).toEqual([]);
    expect(await heldTabs()).toEqual([`pickerSession:${String(tab.id)}`]);
  });

  it('ends a start still activating there: it stores no session, and closes the picker it opened', async () => {
    const listener = await startServiceWorker();
    const held = holdPickActivations();
    const started = pickIn(listener, SITE_TAB, { pickId: 'site-pick' });
    await vi.waitFor(() => { expect(held).toHaveLength(1); });

    revoke(SITE_TAB);
    await vi.waitFor(() => { expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'site-pick')]); });
    held[0]?.answer();

    // As its own cancel on the page: the user took the access back, so the form shows no failure
    expect(await started).toEqual({ success: true, tabId: SITE_TAB.id });
    expect(await heldTabs()).toEqual([]);
    expect(vi.mocked(chrome.tabs.sendMessage).mock.calls.at(-1)?.[1]).toEqual({ type: 'DEACTIVATE_ELEMENT_PICKER', source: 'background', attempt: held[0]?.attempt });
    expect(toldCancelled()).toHaveLength(1);
  });

  // The pass over the open tabs that ends the pick comes after the one before it, which waits up to 2 s for a
  // tab that does not answer: an element clicked meanwhile was taken (CodeRabbit on PR #952, My-Prompt-Manager-jkgw)
  describe('an element clicked before the pass over the open tabs has ended the pick', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const results = () => vi.mocked(chrome.runtime.sendMessage).mock.calls
      .map(([message]) => message as { type?: string; data?: { selector?: string; pickId?: string } })
      .filter((message) => message.type === 'ELEMENT_PICKER_RESULT')
      .map(({ data }) => ({ selector: data?.selector, pickId: data?.pickId }));
    /** The click on an element, as Chrome hands it over: from the page of the tab */
    const click = (listener: MessageListener, tab: chrome.tabs.Tab, data: Record<string, unknown> = { selector: '#send' }) =>
      send(listener, { type: 'ELEMENT_SELECTED', data }, { tab, url: tab.url });

    /** A pass over the open tabs under way, held by the tab of the other site: it answers nothing. A later one waits for it */
    const holdAPass = async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      vi.mocked(chrome.tabs.sendMessage).mockImplementation(((tabId: number, message: { type?: string }) =>
        (tabId === OTHER_TAB.id && message.type === 'HOST_GRANT_CHANGED' ? new Promise(() => undefined) : Promise.resolve(undefined))) as never);
      revoke(OTHER_TAB);
      await vi.advanceTimersByTimeAsync(1_000);
    };
    const passesDone = () => vi.advanceTimersByTimeAsync(5_000);

    it('is refused, its pick ended and told once, while a tab that does not answer holds an earlier pass', async () => {
      const listener = await startServiceWorker();
      await pickIn(listener, SITE_TAB, { pickId: 'site-pick' });
      await holdAPass();
      revoke(SITE_TAB);
      await vi.advanceTimersByTimeAsync(900);
      expect(await heldTabs(), 'the pass has not reached the pick').toEqual([`pickerSession:${String(SITE_TAB.id)}`]);

      expect(await click(listener, SITE_TAB)).toMatchObject({ success: false });

      expect(results()).toEqual([]);
      expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'site-pick')]);
      expect(await heldTabs()).toEqual([]);
      await passesDone();
      expect(closedIn()).toContain(SITE_TAB.id);
      expect(toldCancelled()).toHaveLength(1);
    });

    it('stores no place for "Place the icon" at a host to grant', async () => {
      const listener = await startServiceWorker();
      await pickIn(listener, COPILOT_COM_TAB, { repairHostname: 'copilot.com' });
      await holdAPass();
      revoke(COPILOT_COM_TAB);

      expect(await click(listener, COPILOT_COM_TAB, { selector: SEND_BUTTON })).toMatchObject({ success: false });

      expect(await storedRepairs()).toBeUndefined();
    });

    it('is refused after a service worker restart, which lost the pass: the pick is still stored', async () => {
      await pickIn(await startServiceWorker(), SITE_TAB, { pickId: 'site-pick' });
      granted.clear();
      const listener = await startServiceWorker();
      expect(await heldTabs()).toEqual([`pickerSession:${String(SITE_TAB.id)}`]);

      expect(await click(listener, SITE_TAB)).toMatchObject({ success: false });

      expect(results()).toEqual([]);
      expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'site-pick')]);
      expect(await heldTabs()).toEqual([]);
    });

    it.each([
      ['the access given back by then', () => { granted.add('https://chat.example.com/*'); }],
      ['Chrome not saying whether it has the access', () => { vi.mocked(chrome.permissions.contains).mockRejectedValue(new Error('No answer')); }]
    ])('is taken, %s', async (_case, meanwhile) => {
      const listener = await startServiceWorker();
      await pickIn(listener, SITE_TAB, { pickId: 'site-pick' });
      await holdAPass();
      revoke(SITE_TAB);
      meanwhile();

      expect(await click(listener, SITE_TAB)).toEqual({ success: true });

      expect(results()).toEqual([{ selector: '#send', pickId: 'site-pick' }]);
      expect(toldCancelled()).toEqual([]);
    });

    it('is taken from a page granted whose tab shows the next one by then, which Chrome does not let it into', async () => {
      const listener = await startServiceWorker();
      await pickIn(listener, SITE_TAB, { pickId: 'site-pick' });
      granted.delete('https://notes.example.com/*');

      expect(await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: '#send' } }, { tab: { ...SITE_TAB, url: OTHER_TAB.url }, url: SITE_TAB.url })).toEqual({ success: true });

      expect(results()).toEqual([{ selector: '#send', pickId: 'site-pick' }]);
    });

    it('on a Platform the manifest lists, asks Chrome nothing', async () => {
      const listener = await startServiceWorker();
      await pickIn(listener, CLAUDE_TAB, { repairHostname: 'claude.ai' });
      vi.mocked(chrome.permissions.contains).mockClear();

      expect(await click(listener, CLAUDE_TAB, { selector: SEND_BUTTON })).toEqual({ success: true });

      expect(chrome.permissions.contains).not.toHaveBeenCalled();
    });
  });
});

// Copilot and CodeRabbit on PR #892: Settings left while its form's pick is under way, the form is gone and
// opens again with no pick: the side panel or the picker window ends the pick it named, and no other
describe('background: a pick ended by the page that asked for it (My-Prompt-Manager-nzbl)', () => {
  const SITE_TAB = { id: 11, windowId: 3, url: 'https://chat.example.com/', active: true } as chrome.tabs.Tab;

  beforeEach(() => {
    Object.assign(getChromeMock().tabs, {
      get: vi.fn(async (tabId: number) => (tabId === SITE_TAB.id ? SITE_TAB : CLAUDE_TAB)),
      update: vi.fn().mockResolvedValue(SITE_TAB)
    });
  });

  const start = (listener: MessageListener, tab: chrome.tabs.Tab, pickId: string) =>
    send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: tab.id, pickId } });
  const endPick = (listener: MessageListener, pickId: string) => send(listener, { type: 'STOP_ELEMENT_PICKER', data: { pickId } });
  /** The deactivations sent to the tabs: the tab and the start each one names */
  const deactivations = () => vi.mocked(chrome.tabs.sendMessage).mock.calls
    .filter(([, message]) => (message as { type?: string }).type === 'DEACTIVATE_ELEMENT_PICKER')
    .map(([tabId, message]) => ({ tabId, attempt: (message as { attempt?: string }).attempt }));
  const heldTabs = async () => Object.keys(await chrome.storage.session.get(null));

  it('closes its picker and forgets its session; the pick another page has open goes on', async () => {
    const listener = await startServiceWorker();
    await start(listener, SITE_TAB, 'side-panel-pick');
    await start(listener, CLAUDE_TAB, 'picker-window-pick');

    expect(await endPick(listener, 'side-panel-pick')).toEqual({ success: true });

    expect(deactivations()).toEqual([{ tabId: SITE_TAB.id, attempt: lastAttempt(SITE_TAB.id) }]);
    expect(await heldTabs()).toEqual([`pickerSession:${CLAUDE_TAB.id}`]);
    expect(await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: '#notes' } }, { tab: CLAUDE_TAB })).toEqual({ success: true });
  });

  it('ends nothing for a pick that has ended: the one that replaced it on its tab goes on', async () => {
    const listener = await startServiceWorker();
    await start(listener, SITE_TAB, 'side-panel-pick');
    await start(listener, SITE_TAB, 'picker-window-pick');

    expect(await endPick(listener, 'side-panel-pick')).toEqual({ success: true });

    expect(deactivations()).toEqual([]);
    expect(await heldTabs()).toEqual([`pickerSession:${SITE_TAB.id}`]);
  });

  // The side panel closed as its form is given up: its port ends the pick on the page too (src/utils/holdPick.ts)
  it.each([
    ['the form given up first', ['form', 'page']],
    ['the page first', ['page', 'form']]
  ] as const)('ended by its page closing too, %s: it ends once, and a pick started since on its tab goes on', async (_name, order) => {
    const listener = await startServiceWorker();
    await start(listener, SITE_TAB, 'side-panel-pick');
    const attempt = lastAttempt(SITE_TAB.id);
    const endings = {
      form: () => endPick(listener, 'side-panel-pick'),
      page: () => send(listener, { type: 'PICKER_CANCELLED', attempt }, { tab: SITE_TAB })
    };

    expect(await endings[order[0]]()).toEqual({ success: true });
    await start(listener, SITE_TAB, 'picker-window-pick');
    vi.mocked(chrome.tabs.sendMessage).mockClear();
    expect(await endings[order[1]]()).toEqual({ success: true });

    // Told by the page alone, as the form that gave it up waits on it no more
    expect(toldCancelled()).toEqual(order[0] === 'page' ? [pickCancelled(SITE_TAB.id, 'side-panel-pick')] : []);
    expect(deactivations()).toEqual([]);
    expect(await heldTabs()).toEqual([`pickerSession:${SITE_TAB.id}`]);
  });

  it('leaves the pick its form starts right after on the same tab, whichever the page hears first', async () => {
    const listener = await startServiceWorker();
    await start(listener, SITE_TAB, 'given-up');
    const givenUp = lastAttempt(SITE_TAB.id);

    // Cancel, then Pick Element in a new form, neither waiting for the other
    const ended = endPick(listener, 'given-up');
    const next = start(listener, SITE_TAB, 'next');

    expect(await ended).toEqual({ success: true });
    expect(await next).toEqual({ success: true, tabId: SITE_TAB.id });
    expect(deactivations().every(({ attempt }) => attempt === givenUp)).toBe(true);
    const key = `pickerSession:${SITE_TAB.id}`;
    expect((await chrome.storage.session.get(key))[key]).toMatchObject({ pickId: 'next' });
    expect(await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: '#notes' } }, { tab: SITE_TAB })).toEqual({ success: true });
  });

  it('a start that has sent no activation sends none, and answers no failure for its page\'s own stop', async () => {
    const listener = await startServiceWorker();
    let tabRead: (tab: chrome.tabs.Tab) => void = () => undefined;
    Object.assign(getChromeMock().tabs, { get: vi.fn(() => new Promise<chrome.tabs.Tab>((resolve) => { tabRead = resolve; })) });
    const started = start(listener, SITE_TAB, 'side-panel-pick');
    await vi.waitFor(() => { expect(chrome.tabs.get).toHaveBeenCalled(); });

    const ended = endPick(listener, 'side-panel-pick');
    tabRead(SITE_TAB);
    expect(await ended).toEqual({ success: true });

    expect(await started).toEqual({ success: true, tabId: SITE_TAB.id });
    expect(lastAttempt(SITE_TAB.id)).toBeUndefined();
    expect(await heldTabs()).toEqual([]);
  });

  it('a start whose activation the page has not answered ends once it has: its picker closes, and the pick it replaced there is told', async () => {
    const listener = await startServiceWorker();
    await start(listener, SITE_TAB, 'picker-window-pick');
    const held = holdPickActivations();
    const started = start(listener, SITE_TAB, 'side-panel-pick');
    await vi.waitFor(() => { expect(held).toHaveLength(1); });

    const ended = endPick(listener, 'side-panel-pick');
    held[0]?.answer();

    expect(await ended).toEqual({ success: true });
    await started;
    expect(deactivations()).toEqual([{ tabId: SITE_TAB.id, attempt: held[0]?.attempt }]);
    expect(await heldTabs()).toEqual([]);
    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'picker-window-pick')]);
  });
});

// The action popup whose Settings is left as its picker window opens: the window came for no form (PR #892)
describe('background: a picker window whose form is given up as it opens (My-Prompt-Manager-nzbl)', () => {
  const SITE_TAB = { id: 11, windowId: 3, url: 'https://chat.example.com/', active: true } as chrome.tabs.Tab;
  const open = (listener: MessageListener, pickId?: string) => send(listener, { type: 'OPEN_PICKER_WINDOW', data: { tabId: SITE_TAB.id, pickId } });
  const giveUp = (listener: MessageListener, pickId: string) => send(listener, { type: 'STOP_ELEMENT_PICKER', data: { pickId } });
  const STOPPED = { success: false, error: 'The element picker was stopped' };

  beforeEach(() => {
    Object.assign(getChromeMock().tabs, { get: vi.fn().mockResolvedValue(SITE_TAB) });
    Object.assign(getChromeMock().windows, { create: vi.fn().mockResolvedValue({ id: 42 }), remove: vi.fn().mockResolvedValue(undefined) });
  });

  it('before Chrome is asked for the window: none opens', async () => {
    const listener = await startServiceWorker();
    let tabRead: () => void = () => undefined;
    Object.assign(getChromeMock().tabs, { get: vi.fn(() => new Promise((resolve) => { tabRead = () => { resolve(SITE_TAB); }; })) });
    const opening = open(listener, 'popup-pick');

    expect(await giveUp(listener, 'popup-pick')).toEqual({ success: true });
    tabRead();

    expect(await opening).toEqual(STOPPED);
    expect(chrome.windows.create).not.toHaveBeenCalled();
  });

  it('while Chrome opens the window: it closes again, and is not the picker window', async () => {
    const listener = await startServiceWorker();
    let created: () => void = () => undefined;
    Object.assign(getChromeMock().windows, { create: vi.fn(() => new Promise((resolve) => { created = () => { resolve({ id: 42 }); }; })) });
    const opening = open(listener, 'popup-pick');
    await vi.waitFor(() => { expect(chrome.windows.create).toHaveBeenCalled(); });

    expect(await giveUp(listener, 'popup-pick')).toEqual({ success: true });
    created();

    expect(await opening).toEqual(STOPPED);
    expect(chrome.windows.remove).toHaveBeenCalledExactlyOnceWith(42);
    expect(await chrome.storage.session.get('pickerWindow')).toEqual({});
  });

  // Chrome's real order: the popup's stop reaches the service worker once Chrome has opened the window
  it.each([
    ['no other one open', undefined],
    ['an earlier one open, which is the picker window again', { windowId: 41, originalTabId: 12 }]
  ])('once Chrome has opened it, before it is recorded, %s: it closes again', async (_name, before) => {
    const listener = await startServiceWorker();
    if (before) {
      await chrome.storage.session.set({ pickerWindow: before });
    }
    const session = chrome.storage.session;
    const set = session.set as (items: Record<string, unknown>) => Promise<void>;
    let record: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { record = resolve; });
    const recording = vi.fn(async (items: Record<string, unknown>) => {
      if ('pickerWindow' in items) {
        await held;
      }
      await set.call(session, items);
    });
    Object.assign(session, { set: recording });
    onTestFinished(() => { Object.assign(session, { set }); });
    const recordAtItsClosing: unknown[] = [];
    Object.assign(getChromeMock().windows, { remove: vi.fn(async () => { recordAtItsClosing.push(await chrome.storage.session.get('pickerWindow')); }) });
    const opening = open(listener, 'popup-pick');
    await vi.waitFor(() => { expect(recording).toHaveBeenCalled(); });

    expect(await giveUp(listener, 'popup-pick')).toEqual({ success: true });
    record();

    expect(await opening).toEqual(STOPPED);
    expect(chrome.windows.remove).toHaveBeenCalledExactlyOnceWith(42);
    // Out of the record before it closes: the picker window's closing forgets the record
    expect(recordAtItsClosing).toEqual([before ? { pickerWindow: before } : {}]);
  });

  it('once the popup is answered: it closes again, an earlier one the picker window again', async () => {
    const listener = await startServiceWorker();
    await chrome.storage.session.set({ pickerWindow: { windowId: 41, originalTabId: 12 } });
    expect(await open(listener, 'popup-pick')).toEqual({ success: true });

    expect(await giveUp(listener, 'popup-pick')).toEqual({ success: true });

    expect(chrome.windows.remove).toHaveBeenCalledExactlyOnceWith(42);
    expect(await chrome.storage.session.get('pickerWindow')).toEqual({ pickerWindow: { windowId: 41, originalTabId: 12 } });
  });

  // Its closing is a picker window's too (windows.onRemoved), which ends no pick but the one it holds (My-Prompt-Manager-r8cr)
  it("its closing ends no other page's pick, and leaves the earlier window the one a pick brings to the front", async () => {
    const listener = await startServiceWorker();
    const onWindowRemoved = vi.mocked(getChromeMock().windows.onRemoved.addListener).mock.calls.at(-1)?.[0];
    Object.assign(getChromeMock().windows, { remove: vi.fn((windowId: number) => { onWindowRemoved?.(windowId); return Promise.resolve(); }) });
    await chrome.storage.session.set({ pickerWindow: { windowId: 41, originalTabId: SITE_TAB.id } });
    await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: SITE_TAB.id, pickId: 'earlier-window-pick' } });
    await open(listener, 'popup-pick');

    await giveUp(listener, 'popup-pick');
    await new Promise((resolve) => { setTimeout(resolve, 20); });

    expect(chrome.tabs.sendMessage).not.toHaveBeenCalledWith(SITE_TAB.id, expect.objectContaining({ type: 'DEACTIVATE_ELEMENT_PICKER' }));
    expect(toldCancelled()).toEqual([]);
    vi.mocked(chrome.windows.update).mockClear();
    expect(await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: '#notes' } }, { tab: SITE_TAB })).toEqual({ success: true });
    expect(chrome.windows.update).toHaveBeenCalledExactlyOnceWith(41, { focused: true });
  });

  it('a window opened since keeps its record', async () => {
    const listener = await startServiceWorker();
    await open(listener, 'popup-pick');
    await chrome.storage.session.set({ pickerWindow: { windowId: 43, originalTabId: 12 } });

    await giveUp(listener, 'popup-pick');

    expect(chrome.windows.remove).toHaveBeenCalledExactlyOnceWith(42);
    expect(await chrome.storage.session.get('pickerWindow')).toEqual({ pickerWindow: { windowId: 43, originalTabId: 12 } });
  });

  it('another page\'s pick given up closes no window', async () => {
    const listener = await startServiceWorker();
    const opening = open(listener, 'popup-pick');
    await giveUp(listener, 'side-panel-pick');
    expect(await opening).toEqual({ success: true });
    await giveUp(listener, 'side-panel-pick');

    expect(chrome.windows.remove).not.toHaveBeenCalled();
    expect(await chrome.storage.session.get('pickerWindow')).toEqual({ pickerWindow: { windowId: 42, originalTabId: SITE_TAB.id } });
  });
});

describe('background: the element picked, sent to the extension pages', () => {
  /** A Custom site's page, where Add a custom site picks */
  const SITE_TAB = { id: 11, windowId: 3, url: 'https://chat.example.com/', active: true } as chrome.tabs.Tab;

  beforeEach(() => {
    Object.assign(getChromeMock().tabs, {
      get: vi.fn().mockResolvedValue(SITE_TAB),
      update: vi.fn().mockResolvedValue(SITE_TAB)
    });
  });

  /** The pick of the site's textarea, as the content script sends it */
  const pick = (listener: MessageListener) =>
    send(listener, { type: 'ELEMENT_SELECTED', data: { selector: '#notes', hostname: 'chat.example.com' } }, { tab: SITE_TAB });

  it('makes no error of a result no extension page is open to receive', async () => {
    const listener = await startServiceWorker();
    const logger = await import('../../utils/logger');
    expect(await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: SITE_TAB.id } })).toEqual({ success: true, tabId: SITE_TAB.id });

    // The side panel that started the pick was closed before the user clicked the element
    const { sent, unhandled } = await withPlainSendMessage(() => Promise.reject(new Error(NO_RECEIVER)), async () => {
      expect(await pick(listener)).toEqual({ success: true });
    });

    expect(sent).toEqual([{ type: 'ELEMENT_PICKER_RESULT', data: { selector: '#notes', hostname: 'chat.example.com' } }]);
    expect(unhandled).toEqual([]);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  // Copilot on PR #892: every extension page hears the result; the pick's name tells the one that asked
  it('names the pick it is the element of, by the name its page gave it, never one the page sends', async () => {
    const listener = await startServiceWorker();
    await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: SITE_TAB.id, pickId: 'site-pick' } });

    expect(await send(listener, { type: 'ELEMENT_SELECTED', data: { selector: '#notes', hostname: 'chat.example.com', pickId: 'from-the-page' } }, { tab: SITE_TAB }))
      .toEqual({ success: true });

    const results = vi.mocked(chrome.runtime.sendMessage).mock.calls.map(([message]) => message as { type?: string })
      .filter((message) => message.type === 'ELEMENT_PICKER_RESULT');
    expect(results).toEqual([{ type: 'ELEMENT_PICKER_RESULT', data: { selector: '#notes', hostname: 'chat.example.com', pickId: 'site-pick' } }]);
  });

  /** The results sent to the extension pages: the element, and the pick each names */
  const results = () => vi.mocked(chrome.runtime.sendMessage).mock.calls
    .map(([message]) => message as { type?: string; data?: { selector?: string; pickId?: string } })
    .filter((message) => message.type === 'ELEMENT_PICKER_RESULT')
    .map(({ data }) => ({ selector: data?.selector, pickId: data?.pickId }));
  const startNaming = (listener: MessageListener, pickId: string) =>
    send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: SITE_TAB.id, pickId } });

  // Copilot on PR #892: a second start's picker is the page's as soon as its activation arrives, before
  // the service worker has the answer and stores its session: the element took the first pick's session
  it('an element of a second pick whose activation is not answered yet is that pick\'s, never the one it replaced', async () => {
    const listener = await startServiceWorker();
    await startNaming(listener, 'first');
    const held = holdPickActivations();
    const second = startNaming(listener, 'second');
    await vi.waitFor(() => { expect(held).toHaveLength(1); });

    const picked = pick(listener);
    await new Promise((resolve) => { setTimeout(resolve, 10); });
    expect(results(), 'nothing sent before the second start is known to hold the picker').toEqual([]);
    held[0]?.answer();

    expect(await second).toEqual({ success: true, tabId: SITE_TAB.id });
    expect(await picked).toEqual({ success: true });
    expect(results()).toEqual([{ selector: '#notes', pickId: 'second' }]);
    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'first')]);
    expect(await chrome.storage.session.get(null)).toEqual({});
  });

  it.each([
    ['of a pick another has replaced since', 'replaced'],
    ['that names no start', undefined],
    ['that names a start this service worker never made', 'never-made']
  ] as const)('refuses an element %s, and the pick under way on the tab goes on', async (_case, naming) => {
    const listener = await startServiceWorker();
    await startNaming(listener, 'first');
    const replaced = lastAttempt(SITE_TAB.id);
    await startNaming(listener, 'second');

    expect(await send(listener, { type: 'ELEMENT_SELECTED', attempt: naming === 'replaced' ? replaced : naming, data: { selector: '#old' } }, { tab: SITE_TAB }))
      .toEqual({ success: false, error: 'No active picker session' });
    expect(results()).toEqual([]);

    expect(await pick(listener)).toEqual({ success: true });
    expect(results()).toEqual([{ selector: '#notes', pickId: 'second' }]);
  });

  it('refuses an element of a second pick whose activation fails, and sends nothing', async () => {
    const listener = await startServiceWorker();
    await startNaming(listener, 'first');
    const held = holdPickActivations();
    const second = startNaming(listener, 'second');
    await vi.waitFor(() => { expect(held).toHaveLength(1); });

    const picked = pick(listener);
    held[0]?.fail(new Error('The message port closed before a response was received.'));

    expect(await second).toMatchObject({ success: false });
    expect(await picked).toEqual({ success: false, error: 'No active picker session' });
    expect(results()).toEqual([]);
    // The element says the page held the second pick's picker: the first's was gone, and its page is told
    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'first')]);
    expect(await chrome.storage.session.get(null)).toEqual({});
  });

  it('refuses an element of a second pick whose activation fails once a third has replaced it: the third goes on', async () => {
    const listener = await startServiceWorker();
    await startNaming(listener, 'first');
    const held = holdPickActivations();
    const second = startNaming(listener, 'second');
    await vi.waitFor(() => { expect(held).toHaveLength(1); });
    const picked = pick(listener);
    const third = startNaming(listener, 'third');
    await vi.waitFor(() => { expect(held).toHaveLength(2); });
    held[1]?.answer();
    expect(await third).toEqual({ success: true, tabId: SITE_TAB.id });

    held[0]?.fail(new Error('The message port closed before a response was received.'));

    expect(await second).toMatchObject({ success: false });
    expect(await picked).toEqual({ success: false, error: 'No active picker session' });
    expect(toldCancelled()).toEqual([pickCancelled(SITE_TAB.id, 'first')]);
    expect(await pick(listener)).toEqual({ success: true });
    expect(results()).toEqual([{ selector: '#notes', pickId: 'third' }]);
  });

  it('logs any other failure to send the result, as a warning', async () => {
    const listener = await startServiceWorker();
    const logger = await import('../../utils/logger');
    await send(listener, { type: 'START_ELEMENT_PICKER', data: { tabId: SITE_TAB.id } });

    const { unhandled } = await withPlainSendMessage(() => Promise.reject(new Error('Message length exceeded maximum allowed length.')), async () => {
      expect(await pick(listener)).toEqual({ success: true });
    });

    expect(unhandled).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('Could not send the element picked to the extension pages', expect.objectContaining({
      tabId: SITE_TAB.id,
      error: 'Message length exceeded maximum allowed length.'
    }));
  });
});
