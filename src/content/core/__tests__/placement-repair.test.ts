/**
 * The placement reports a content script sends the service worker (src/content/core/placement-repair.ts):
 * when they differ from the last one this tab delivered, again after a report the service worker did
 * not save (unless it refused it for good), and again when the service worker may have forgotten it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ICON_PLACEMENT_REPAIRS_KEY } from '../../../services/iconPlacementRepairs';
import { withTheWorkAccountHost } from '../../../test/helpers/work-account-host';
import { getElementFingerprintGenerator } from '../../utils/element-fingerprint';
import { PLACEMENT_REPORT_MESSAGE, PlacementRepair } from '../placement-repair';

vi.mock('../../utils/logger', () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }));

const PICK = { mode: 'custom', placement: 'before', selector: '#send' };
const flush = () => new Promise((done) => setTimeout(done, 0));

describe('PlacementRepair.report', () => {
  let repair: PlacementRepair;
  const sent = () => vi.mocked(chrome.runtime.sendMessage).mock.calls
    .map(([message]) => message as unknown as { type: string; data: { placement: string } })
    .filter((message) => message.type === PLACEMENT_REPORT_MESSAGE)
    .map((message) => message.data.placement);

  beforeEach(async () => {
    await chrome.storage.local.clear();
    vi.mocked(chrome.runtime.sendMessage).mockReset();
    vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ success: true } as never);
    repair = new PlacementRepair('claude.ai', vi.fn());
  });

  afterEach(() => {
    // Its pageshow listener would answer the next test's events
    repair.dispose();
  });

  it('sends nothing when storage already says the icon is in the toolbar', async () => {
    await repair.load();

    repair.report('toolbar');

    expect(sent()).toEqual([]);
  });

  /** Storage changes as the service worker writes them, with the event the content script follows */
  const storageChange = (repairs: unknown) => {
    for (const [listener] of vi.mocked(chrome.storage.onChanged.addListener).mock.calls) {
      (listener as (changes: Record<string, chrome.storage.StorageChange>, area: string) => void)(
        { [ICON_PLACEMENT_REPAIRS_KEY]: { newValue: repairs } },
        'local'
      );
    }
  };

  describe('at copilot.cloud.microsoft, once ticket My-Prompt-Manager-j74b gives it back to M365 Copilot', () => {
    withTheWorkAccountHost();

    it('sends its Toolbar while another host of its Platform has a repair, which only this report can clear', async () => {
      // m365.cloud.microsoft redirects a work account here: its repair waits for a report of this host
      await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'm365.cloud.microsoft': { status: 'overlay' } } });
      const atRedirect = new PlacementRepair('copilot.cloud.microsoft', vi.fn());
      try {
        await atRedirect.load();
        expect(atRedirect.positioning).toBeNull();

        atRedirect.report('toolbar');

        expect(sent()).toEqual(['toolbar']);
      } finally {
        atRedirect.dispose();
      }
    });

    it('sends its Toolbar once another host of its Platform gets a repair', async () => {
      const atRedirect = new PlacementRepair('copilot.cloud.microsoft', vi.fn());
      try {
        await atRedirect.load();
        atRedirect.report('toolbar');
        expect(sent()).toEqual([]);

        storageChange({ 'm365.cloud.microsoft': { status: 'overlay' } });
        await flush();

        expect(sent()).toEqual(['toolbar']);
      } finally {
        atRedirect.dispose();
      }
    });

    it('stays silent in its Toolbar at m365.cloud.microsoft while only copilot.cloud.microsoft, where it redirects, has a repair', async () => {
      await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'copilot.cloud.microsoft': { status: 'overlay' } } });
      const atSource = new PlacementRepair('m365.cloud.microsoft', vi.fn());
      try {
        await atSource.load();

        atSource.report('toolbar');

        expect(sent()).toEqual([]);
      } finally {
        atSource.dispose();
      }
    });

    it('stays silent in its Toolbar while only a linked Platform has a repair', async () => {
      await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'copilot.microsoft.com': { status: 'overlay' } } });
      const atRedirect = new PlacementRepair('copilot.cloud.microsoft', vi.fn());
      try {
        await atRedirect.load();

        atRedirect.report('toolbar');

        expect(sent()).toEqual([]);
      } finally {
        atRedirect.dispose();
      }
    });

  });

  it('sends the toolbar report that drops an override stored with no status, as after a late pick', async () => {
    await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { override: PICK } } });
    await repair.load();
    expect(repair.positioning).toEqual(PICK);

    repair.report('toolbar');
    await flush();
    repair.report('toolbar');

    expect(sent()).toEqual(['toolbar']);
  });

  it('keeps the pick when its icon is in the Toolbar, for when the chain fails in this tab', async () => {
    await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'override', override: PICK } } });
    await repair.load();

    repair.report('toolbar');

    // Another tab still needs it, so storage keeps it and sends no change: this tab keeps it too
    expect(repair.positioning).toEqual(PICK);
  });

  it('sends its own placement though storage already has that status from another tab', async () => {
    vi.mocked(chrome.storage.onChanged.addListener).mockClear();
    await repair.load();

    // Another tab of the Platform reports the overlay, then the user picks there
    storageChange({ 'claude.ai': { status: 'overlay' } });
    repair.report('overlay');
    await flush();
    storageChange({ 'claude.ai': { status: 'override', override: PICK } });
    repair.report('override');

    // The service worker counts this tab only from its own reports
    expect(sent()).toEqual(['overlay', 'override']);
  });

  it('sends its Toolbar again when a pick is stored with no status, so the service worker drops it', async () => {
    vi.mocked(chrome.storage.onChanged.addListener).mockClear();
    await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'overlay' } } });
    await repair.load();
    repair.report('toolbar');
    await flush();

    // The overlay tab moved to the Toolbar and the pick came after: an override with no status
    storageChange({ 'claude.ai': { override: PICK } });
    repair.report('toolbar');

    expect(sent()).toEqual(['toolbar', 'toolbar']);
  });

  it('stays silent in its Toolbar when the repair is dropped, then stored again', async () => {
    vi.mocked(chrome.storage.onChanged.addListener).mockClear();
    await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'overlay' } } });
    await repair.load();
    repair.report('toolbar');
    await flush();

    // The service worker still holds this tab's Toolbar
    storageChange({});
    storageChange({ 'claude.ai': { status: 'overlay' } });

    expect(sent()).toEqual(['toolbar']);
  });

  it('sends its placement again once storage dropped the repair it was counted for', async () => {
    vi.mocked(chrome.storage.onChanged.addListener).mockClear();
    await repair.load();
    repair.report('overlay');
    await flush();

    // Clear All Data
    storageChange({});
    repair.report('overlay');

    expect(sent()).toEqual(['overlay', 'overlay']);
  });

  /** happy-dom's PageTransitionEvent drops `persisted`: the event is built with it */
  const pageShow = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));

  it('sends its placement again when the page comes back from the back/forward cache', async () => {
    await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'override', override: PICK } } });
    await repair.load();
    repair.report('toolbar');
    await flush();

    pageShow(false);
    await flush();
    expect(sent()).toEqual(['toolbar']);

    // The service worker forgot the tab when it left the Platform; its icon, in the Toolbar, is not placed again
    pageShow(true);
    await flush();

    expect(sent()).toEqual(['toolbar', 'toolbar']);
  });

  it('reads the repair again when the page comes back from the back/forward cache', async () => {
    const onOverrideChange = vi.fn();
    repair = new PlacementRepair('claude.ai', onOverrideChange);
    await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'override', override: PICK } } });
    await repair.load();
    repair.report('override');
    await flush();

    // While the page was frozen, the pick was dropped, with no storage event to the page
    vi.mocked(chrome.storage.local.get).mockResolvedValueOnce({} as never);
    pageShow(true);
    await flush();

    expect(repair.positioning).toBeNull();
    expect(onOverrideChange).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual(['override']);
  });

  it('counts a Toolbar from a back/forward cache restore once a repair was stored meanwhile', async () => {
    await repair.load();
    repair.report('toolbar');

    // Stored while the page was frozen, with no storage event to the page
    vi.mocked(chrome.storage.local.get).mockResolvedValueOnce({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'override', override: PICK } } } as never);
    pageShow(true);
    await flush();

    expect(sent()).toEqual(['toolbar']);
  });

  it('follows a repair stored by another tab while it reads storage', async () => {
    vi.mocked(chrome.storage.onChanged.addListener).mockClear();
    let answer: (value: unknown) => void = () => undefined;
    vi.mocked(chrome.storage.local.get).mockImplementationOnce((() => new Promise((resolve) => { answer = resolve; })) as never);
    const loading = repair.load();

    // Another tab reports the overlay before the read answers, with what storage held before
    storageChange({ 'claude.ai': { status: 'overlay' } });
    answer({});
    await loading;
    repair.report('toolbar');

    expect(sent()).toEqual(['toolbar']);
  });

  it('sends nothing from a prerendered page until it becomes the tab\'s page', async () => {
    await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'override', override: PICK } } });
    Object.defineProperty(document, 'prerendering', { value: true, configurable: true });
    try {
      await repair.load();
      repair.report('override');
      await flush();
      expect(sent()).toEqual([]);
    } finally {
      Object.defineProperty(document, 'prerendering', { value: false, configurable: true });
    }

    document.dispatchEvent(new Event('prerenderingchange'));
    await flush();

    expect(sent()).toEqual(['override']);
  });

  it('drops a read still going on when it was disposed of: loaded again, it keeps what the newer read says', async () => {
    const repairs = (selector: string) => ({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'override', override: { ...PICK, selector } } } });
    const read = vi.mocked(chrome.storage.local.get).getMockImplementation() as unknown as (keys: unknown) => Promise<unknown>;
    let answer: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { answer = resolve; });
    await chrome.storage.local.set(repairs('#old'));
    vi.mocked(chrome.storage.local.get).mockImplementationOnce((async (keys: unknown) => {
      const result = await read(keys);
      await held;
      return result;
    }) as never);
    const old = repair.load();
    await flush();

    // The page's injector is cleaned up, the user picks another element in another tab, the injector starts again
    repair.dispose();
    await chrome.storage.local.set(repairs('#new'));
    await repair.load();
    expect(repair.positioning?.selector).toBe('#new');
    answer();
    await old;

    expect(repair.positioning?.selector).toBe('#new');
  });

  it('keeps a storage change made during the read of a back/forward cache restore', async () => {
    vi.mocked(chrome.storage.onChanged.addListener).mockClear();
    await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'override', override: PICK } } });
    await repair.load();
    repair.report('toolbar');
    await flush();

    let answer: (value: unknown) => void = () => undefined;
    vi.mocked(chrome.storage.local.get).mockImplementationOnce((() => new Promise((resolve) => { answer = resolve; })) as never);
    pageShow(true);
    // The pick is dropped before the read answers with what storage held before
    storageChange({});
    answer({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'override', override: PICK } } });
    await flush();

    expect(repair.positioning).toBeNull();
  });

  it('sends its placement after a back/forward cache restore whose read a storage event overtook', async () => {
    vi.mocked(chrome.storage.onChanged.addListener).mockClear();
    await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'overlay', override: PICK } } });
    await repair.load();
    repair.report('override');
    await flush();

    let answer: (value: unknown) => void = () => undefined;
    vi.mocked(chrome.storage.local.get).mockImplementationOnce((() => new Promise((resolve) => { answer = resolve; })) as never);
    pageShow(true);
    // Another tab's report changes the status, not the pick, before the read answers
    storageChange({ 'claude.ai': { status: 'override', override: PICK } });
    answer({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'overlay', override: PICK } } });
    await flush();

    // The service worker forgot the tab: it is counted again
    expect(sent()).toEqual(['override', 'override']);
  });

  it('keeps its pick and sends its placement when the read of a back/forward cache restore fails', async () => {
    await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'override', override: PICK } } });
    await repair.load();
    repair.report('override');
    await flush();

    vi.mocked(chrome.storage.local.get).mockRejectedValueOnce(new Error('Extension context invalidated'));
    pageShow(true);
    await flush();

    expect(repair.positioning).toEqual(PICK);
    expect(sent()).toEqual(['override', 'override']);
  });

  it('takes a read that throws at the call, as on an orphaned page, for a failed read', async () => {
    await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'override', override: PICK } } });
    await repair.load();
    repair.report('override');
    await flush();

    // Every extension API throws at the call there, the message included
    vi.mocked(chrome.storage.local.get).mockImplementationOnce(() => { throw new Error('Extension context invalidated'); });
    vi.mocked(chrome.runtime.sendMessage).mockImplementationOnce(() => { throw new Error('Extension context invalidated'); });
    expect(() => pageShow(true)).not.toThrow();
    await flush();

    expect(repair.positioning).toEqual(PICK);
    expect(vi.mocked(chrome.runtime.sendMessage)).toHaveBeenCalledTimes(2);

    // Not delivered: the next placement is sent again
    repair.report('override');
    expect(sent()).toEqual(['override', 'override', 'override']);
  });

  it('sends the first placement again after the repair is loaded again', async () => {
    await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'override', override: PICK } } });
    await repair.load();
    repair.report('override');
    await flush();

    await repair.load();
    repair.report('override');

    expect(sent()).toEqual(['override', 'override']);
  });

  it('sends its Toolbar, placed before the Platform had a repair, once the repair is stored', async () => {
    vi.mocked(chrome.storage.onChanged.addListener).mockClear();
    await repair.load();
    repair.report('toolbar');
    expect(sent()).toEqual([]);

    // Another tab of the Platform reports the overlay: this tab is counted with its Toolbar, once
    storageChange({ 'claude.ai': { status: 'overlay' } });
    await flush();
    storageChange({ 'claude.ai': { status: 'override', override: PICK } });

    expect(sent()).toEqual(['toolbar']);
  });

  it('sends the first placement of the page when the Platform has a repair, though storage says the same', async () => {
    await chrome.storage.local.set({ [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'override', override: PICK } } });
    await repair.load();

    repair.report('override');
    await flush();
    repair.report('override');

    // Once: the service worker now knows this tab's placement
    expect(sent()).toEqual(['override']);
  });

  it('sends a report again when the service worker did not save the one before', async () => {
    await repair.load();
    vi.mocked(chrome.runtime.sendMessage).mockResolvedValueOnce({ success: false, error: 'Storage refused' } as never);

    repair.report('overlay');
    await flush();
    repair.report('overlay');
    await flush();
    repair.report('overlay');

    expect(sent()).toEqual(['overlay', 'overlay']);
  });

  it('does not send a report again that the service worker refuses for good', async () => {
    await repair.load();
    vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ success: false, error: 'Not a placement report of a built-in platform', permanent: true } as never);

    repair.report('overlay');
    await flush();
    repair.report('overlay');

    expect(sent()).toEqual(['overlay']);
  });

  it('sends a report again when the service worker did not answer', async () => {
    await repair.load();
    vi.mocked(chrome.runtime.sendMessage).mockRejectedValueOnce(new Error('Receiving end does not exist'));

    repair.report('overlay');
    await flush();
    repair.report('overlay');

    expect(sent()).toEqual(['overlay', 'overlay']);
  });
});

describe('PlacementRepair.findAnchor', () => {
  let repair: PlacementRepair;
  const FINGERPRINT = { primary: { id: 'send' } } as never;

  beforeEach(async () => {
    await chrome.storage.local.clear();
    document.body.innerHTML = '<button id="send">Send</button><button id="moved">Moved</button>';
    await chrome.storage.local.set({
      [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'override', override: { ...PICK, fingerprint: FINGERPRINT } } }
    });
    repair = new PlacementRepair('claude.ai', vi.fn());
    await repair.load();
  });

  afterEach(() => {
    repair.dispose();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('finds the picked element by its fingerprint first', () => {
    const moved = document.getElementById('moved');
    vi.spyOn(getElementFingerprintGenerator(), 'findElement').mockReturnValue(moved);

    expect(repair.findAnchor()).toBe(moved);
  });

  it('by its selector only, scores no element by the fingerprint', () => {
    const scored = vi.spyOn(getElementFingerprintGenerator(), 'findElement')
      .mockReturnValue(document.getElementById('moved'));

    expect(repair.findAnchor({ bySelectorOnly: true })).toBe(document.getElementById('send'));
    expect(scored).not.toHaveBeenCalled();
  });

  // CodeRabbit on PR #639: a pick keeps no text, so twins that differ only by their text fit its
  // fingerprint as well; the first must not take the icon, the selector names the one picked
  it('finds the picked element by its selector when its fingerprint fits another element as well', async () => {
    document.body.innerHTML = '<div><button type="button" name="action">Summarize</button></div>'
      + '<div><button type="button" name="action">Translate</button></div>';
    const [, translate] = Array.from(document.querySelectorAll('button'));
    await chrome.storage.local.set({
      [ICON_PLACEMENT_REPAIRS_KEY]: {
        'claude.ai': {
          status: 'override',
          override: { ...PICK, selector: 'div:nth-of-type(2) > button', fingerprint: getElementFingerprintGenerator().generate(translate) }
        }
      }
    });
    const twins = new PlacementRepair('claude.ai', vi.fn());
    await twins.load();

    try {
      expect(twins.findAnchor()).toBe(translate);
    } finally {
      twins.dispose();
    }
  });

  // Copilot on PR #639: `#action`, stored by a release before je37, matches both icon buttons, and the
  // first took the icon of a pick of the second
  it('finds the second of two buttons with the same id, picked before, whose selector matches both', async () => {
    document.body.innerHTML = '<div><button type="button" id="action"></button><button type="button" id="action"></button></div>';
    const second = document.querySelectorAll('button')[1];
    const fingerprint = getElementFingerprintGenerator().generate(second);
    await chrome.storage.local.set({
      [ICON_PLACEMENT_REPAIRS_KEY]: { 'claude.ai': { status: 'override', override: { ...PICK, selector: '#action', fingerprint } } }
    });
    const before = new PlacementRepair('claude.ai', vi.fn());
    await before.load();

    try {
      expect(before.findAnchor()).toBe(second);
    } finally {
      before.dispose();
    }
  });

  // CodeRabbit on PR #639, pass 2: picked second of two siblings that differ only by their text and
  // its class `SendAction`, Send is put first by the page; Attach now stands at the place picked, and
  // that place alone must not take the icon there
  it('finds the picked element by its selector when another one now stands at the place it was picked at', async () => {
    document.body.innerHTML = '<div><button type="button" name="action">Attach</button>'
      + '<button type="button" name="action" class="SendAction">Send</button></div>';
    const fingerprint = getElementFingerprintGenerator().generate(document.querySelectorAll('button')[1]);
    document.body.innerHTML = '<div><button type="button" name="action" class="SendAction">Send</button>'
      + '<button type="button" name="action">Attach</button></div>';
    await chrome.storage.local.set({
      [ICON_PLACEMENT_REPAIRS_KEY]: {
        'claude.ai': { status: 'override', override: { ...PICK, selector: 'button.SendAction', fingerprint } }
      }
    });
    const swapped = new PlacementRepair('claude.ai', vi.fn());
    await swapped.load();

    try {
      expect(swapped.findAnchor()?.textContent).toBe('Send');
    } finally {
      swapped.dispose();
    }
  });

  // My-Prompt-Manager-891m: Send of the third form is now Stop, so it scores below the two others, which tie.
  // The selector still names it: refusing it for its score would take the icon from the element picked
  it('finds the picked element by its selector after a tie, though it now scores below the ones that tie', async () => {
    document.body.innerHTML = `<main>${'<form><button type="button" aria-label="Send"></button></form>'.repeat(3)}</main>`;
    const [, , third] = Array.from(document.querySelectorAll('button'));
    const fingerprint = getElementFingerprintGenerator().generate(third);
    third.setAttribute('aria-label', 'Stop');
    await chrome.storage.local.set({
      [ICON_PLACEMENT_REPAIRS_KEY]: {
        'claude.ai': { status: 'override', override: { ...PICK, selector: 'main > form:nth-of-type(3) > button', fingerprint } }
      }
    });
    const stopping = new PlacementRepair('claude.ai', vi.fn());
    await stopping.load();

    try {
      expect(stopping.findAnchor()).toBe(third);
    } finally {
      stopping.dispose();
    }
  });

  // My-Prompt-Manager-891m: the page makes its ids anew at each load, so the selector finds nothing. Until the
  // page has settled, the toolbar there can as well be another than the one picked, which still has to render
  it('finds the second of two icon buttons under an id the page has made anew since the pick, once it has settled', async () => {
    const toolbar = (id: string) => `<div id="${id}">${'<button type="button" class="icon" data-testid="toolbar-button"></button>'.repeat(2)}</div>`;
    document.body.innerHTML = toolbar('ember123');
    const fingerprint = getElementFingerprintGenerator().generate(document.querySelectorAll('button')[1]);
    document.body.innerHTML = toolbar('ember456');
    await chrome.storage.local.set({
      [ICON_PLACEMENT_REPAIRS_KEY]: {
        'claude.ai': { status: 'override', override: { ...PICK, selector: '#ember123 > button:nth-of-type(2)', fingerprint } }
      }
    });
    const nextVisit = new PlacementRepair('claude.ai', vi.fn());
    await nextVisit.load();

    try {
      expect(nextVisit.findAnchor()).toBeNull();
      expect(nextVisit.findAnchor({ settled: true })).toBe(document.querySelectorAll('button')[1]);
    } finally {
      nextVisit.dispose();
    }
  });

  // My-Prompt-Manager-891m: three buttons have the id 2.0.1 stored as the selector, and the first, a submit
  // button, fits the pick less than the two others: 2.0.1 took the first of those two, the one picked
  it('finds the button 2.0.1 found, on the page it was picked on, when another with its id comes before it', async () => {
    const action = (type: string) => `<div><button type="${type}" id="action"></button></div>`;
    document.body.innerHTML = action('submit') + action('button') + action('button');
    const picked = document.querySelectorAll('button')[1];
    const { meta, ...fingerprint } = getElementFingerprintGenerator().generate(picked);
    await chrome.storage.local.set({
      [ICON_PLACEMENT_REPAIRS_KEY]: {
        'claude.ai': {
          status: 'override',
          // 2.0.1 kept the address of the page, which marks its picks
          override: { ...PICK, selector: '#action', fingerprint: { ...fingerprint, meta: { ...meta, url: 'https://claude.ai/new' } } }
        }
      }
    });
    const before = new PlacementRepair('claude.ai', vi.fn());
    await before.load();

    try {
      expect(before.findAnchor()).toBe(picked);
    } finally {
      before.dispose();
    }
  });
});
