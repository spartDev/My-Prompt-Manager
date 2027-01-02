/**
 * On a site turned off in Settings the content script does not listen to the focus, the keys or the
 * text typed, and does not follow the page's address (My-Prompt-Manager-9rq3). It reads the Site
 * settings and follows their changes, and its injector reads no address of the page. Turned on, it
 * follows the focus and the address; turned off again, it lets both go, and forgets the fields the
 * user was in. A restart of the injector while the site stays on (an in-page
 * navigation, an edit of the Custom site) keeps them: the caret the user left is still theirs. The letters
 * typed after a `//` that wait for the user to be back in its field are forgotten by each of these cleanups.
 *
 * The real injector and the real Prompt selector controller, on the storage fake of
 * src/test/setup.ts. tests/e2e/content/site-turned-off.spec.ts proves the listeners of the built
 * extension, and privacy-policy.md ("What the extension reads on a site") says it.
 */

import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { ThemeManager } from '../../utils/theme-manager';
import { PromptLibraryInjector } from '../injector';

// Quiet, and reading no address of the page itself: an error the real logger writes holds it
vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  isDebugMode: vi.fn().mockReturnValue(false),
  refreshDebugMode: vi.fn(),
  showDebugNotification: vi.fn()
}));

vi.mock('../../selector/font', () => ({
  SELECTOR_FONT_FAMILY: 'MPM Schibsted Grotesk',
  loadSelectorFont: vi.fn().mockResolvedValue(true)
}));

const setURL = (url: string): void => {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
};

type Target = 'document' | 'window';

interface Listener {
  target: Target;
  type: string;
  listener: unknown;
  capture: boolean;
}

/** Each string `root` holds, however deep, in its objects, arrays, maps and sets, but none of the page's nodes */
const textHeldBy = (root: unknown): string[] => {
  const seen = new WeakSet<object>();
  const found: string[] = [];
  const visit = (value: unknown): void => {
    if (typeof value === 'string') {
      found.push(value);
      return;
    }
    if (value === null || typeof value !== 'object' || seen.has(value) || value instanceof Node || value === window) {
      return;
    }
    seen.add(value);
    const inside = value instanceof Map ? [...value.keys(), ...value.values()] : value instanceof Set ? [...value] : Object.values(value);
    inside.forEach(visit);
  };
  visit(root);
  return found;
};

/** The listeners on the page's document and window, added and not removed since */
let listening: Listener[];
let injector: PromptLibraryInjector | null = null;

const captureOf = (options: unknown): boolean =>
  typeof options === 'boolean' ? options : Boolean((options as AddEventListenerOptions | undefined)?.capture);

/** Notes the listeners added to `on` and removed from it, then lets the page take them as it would */
const noteListeners = (target: Target, on: EventTarget): void => {
  const add = on.addEventListener.bind(on);
  const remove = on.removeEventListener.bind(on);
  vi.spyOn(on, 'addEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) => {
    listening.push({ target, type, listener, capture: captureOf(options) });
    add(type, listener, options);
  });
  vi.spyOn(on, 'removeEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) => {
    const at = listening.findIndex((entry) => entry.target === target && entry.type === type && entry.listener === listener && entry.capture === captureOf(options));
    if (at >= 0) {
      listening.splice(at, 1);
    }
    remove(type, listener, options);
  });
};

/** The page's listeners of these types, as `target type`, `(capture)` after one that listens in the capture phase */
const listenersOf = (...types: string[]): string[] =>
  listening
    .filter((entry) => types.includes(entry.type))
    .map((entry) => `${entry.target} ${entry.type}${entry.capture ? ' (capture)' : ''}`)
    .sort();
/** The listeners that hear the focus move in the page */
const focusListeners = (): string[] => listenersOf('focus', 'focusin', 'focusout', 'blur');
/** The `//` listener, which the start on a site that is on adds and every cleanup takes off */
const SLASH_LISTENER = 'document keydown (capture)';

beforeEach(() => {
  listening = [];
  noteListeners('document', document);
  noteListeners('window', window);
});

afterEach(() => {
  injector?.cleanup();
  injector = null;
  ThemeManager.getInstance().cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('The content script on a site turned off', () => {
  /** The conversation open in the page: an address of the page the script kept would hold it */
  const CONVERSATION = 'conversation-9rq3';
  /** Each read of the page's address */
  let addressReads: MockInstance<() => string>;

  /** Turns Claude on or off as its switch in Settings does: in the Site settings in storage, which the content script follows */
  const switchClaude = (on: boolean) =>
    chrome.storage.local.set({ promptLibrarySettings: { platformChoices: { 'claude.ai': on }, customSites: [], debugMode: false } });

  /**
   * Whether the injector holds the page's address, in any field however deep. Storage holds no
   * element picked here, so the address could only be one the script read from the page.
   */
  const keepsTheAddress = (): boolean => textHeldBy(injector).some((text) => text.includes(CONVERSATION));

  /** Starts the content script on the page, Claude turned off */
  const startTurnedOff = async (): Promise<void> => {
    await switchClaude(false);
    injector = new PromptLibraryInjector();
    await injector.initialize();
  };

  beforeEach(() => {
    setURL(`https://claude.ai/chat/${CONVERSATION}`);
    document.body.innerHTML = '<div class="ProseMirror" contenteditable="true" role="textbox"></div>';
    // From the page's start on: going to the page read its address
    addressReads = vi.spyOn(window.location, 'href', 'get');
  });

  it('has no listener of the focus, of the keys or of the address, and reads no address of the page', async () => {
    await startTurnedOff();

    // Each claim on its own: one that fails does not hide the others
    expect.soft(focusListeners()).toEqual([]);
    // Nor of the keys, the text typed or the page's history
    expect.soft(listenersOf('keydown', 'beforeinput', 'input', 'popstate', 'hashchange')).toEqual([]);
    expect.soft(addressReads).not.toHaveBeenCalled();
    expect.soft(keepsTheAddress()).toBe(false);
  });

  it('turned on, it follows the focus and the address; turned off again, it lets both go', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    await startTurnedOff();

    await switchClaude(true);
    // The `//` listener marks the start on the site turned on
    await vi.waitFor(() => { expect(listenersOf('keydown')).toEqual([SLASH_LISTENER]); });
    // The Prompt selector's, which notes the fields the user is in (followFocus), and the injector's,
    // which places the Prompts button
    expect(focusListeners()).toEqual(['document focusin', 'document focusin (capture)']);
    addressReads.mockClear();
    await vi.advanceTimersByTimeAsync(2000);
    expect(addressReads).toHaveBeenCalled();
    expect(keepsTheAddress()).toBe(true);

    await switchClaude(false);
    // The `//` listener goes with the start
    await vi.waitFor(() => { expect(listenersOf('keydown')).toEqual([]); });
    expect.soft(focusListeners()).toEqual([]);
    addressReads.mockClear();
    await vi.advanceTimersByTimeAsync(2000);
    expect.soft(addressReads).not.toHaveBeenCalled();
    expect.soft(keepsTheAddress()).toBe(false);
  });
});

describe('The fields the user was in, across the starts of the content script', () => {
  const SITE = { hostname: 'chat.example.com', displayName: 'Example', enabled: true, dateAdded: 1, positioning: { mode: 'custom', placement: 'after', selector: '#msg' } };
  /** The Custom site's Site settings, written as Settings writes them */
  const storeSite = (site: Record<string, unknown>) =>
    chrome.storage.local.set({ promptLibrarySettings: { platformChoices: {}, customSites: [site], debugMode: false } });
  const field = (): HTMLTextAreaElement => document.getElementById('msg') as HTMLTextAreaElement;
  /** The user puts the caret at the start of their draft, then goes to another control of the page */
  const leaveAtStart = (): void => {
    field().value = 'draft';
    field().focus();
    field().setSelectionRange(0, 0);
    (document.getElementById('elsewhere') as HTMLElement).focus();
  };
  /** Where the Prompt would go in the field: the caret the selector reads as it opens, null for after the field's text */
  const whereThePromptGoes = (): unknown =>
    (injector as unknown as { selector: { insertionPoint(target: HTMLElement): unknown } }).selector.insertionPoint(field());
  /** Waits until the content script has started again on the site, after `cleanedUp` was called */
  const startedAgain = async (cleanedUp: MockInstance): Promise<void> => {
    await vi.waitFor(() => {
      expect(cleanedUp).toHaveBeenCalled();
      expect(listenersOf('keydown')).toEqual([SLASH_LISTENER]);
    });
  };

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    setURL('https://chat.example.com/c/1');
    document.body.innerHTML = '<textarea id="msg"></textarea><button id="elsewhere" type="button">Other chat</button>';
    await storeSite(SITE);
    injector = new PromptLibraryInjector();
    await injector.initialize();
    leaveAtStart();
  });

  it('an in-page navigation starts it over and keeps them: the caret the user left at the start of their draft is still theirs', async () => {
    expect(whereThePromptGoes()).toMatchObject({ start: 0, end: 0 });
    const cleanedUp = vi.spyOn(injector as PromptLibraryInjector, 'cleanup');

    setURL('https://chat.example.com/c/2');
    await vi.advanceTimersByTimeAsync(2100);
    await startedAgain(cleanedUp);

    expect(whereThePromptGoes()).toMatchObject({ start: 0, end: 0 });
  });

  it('an edit of the Custom site starts it over and keeps them', async () => {
    const cleanedUp = vi.spyOn(injector as unknown as { partialCleanup(): void }, 'partialCleanup');

    await storeSite({ ...SITE, positioning: { ...SITE.positioning, placement: 'before' } });
    await startedAgain(cleanedUp);

    expect(whereThePromptGoes()).toMatchObject({ start: 0, end: 0 });
  });

  it('turned off, it forgets them: turned on again, a caret left at the start of the draft is no longer taken for the user\'s', async () => {
    await storeSite({ ...SITE, enabled: false });
    await vi.waitFor(() => { expect(listenersOf('keydown')).toEqual([]); });
    await storeSite(SITE);
    await vi.waitFor(() => { expect(listenersOf('keydown')).toEqual([SLASH_LISTENER]); });

    expect(whereThePromptGoes()).toBeNull();
  });

  it('turned off as an in-page navigation starts it over, it forgets them too', async () => {
    const restarting = injector as PromptLibraryInjector;
    const state = (restarting as unknown as { state: { isInitialized: boolean; isSiteEnabled: boolean } }).state;
    const cleanup = restarting.cleanup.bind(restarting);
    // The user turns the site off in Settings as the restart begins: the write lands after the
    // cleanup, before the start reads the Site settings, so no change of them turns the site off
    vi.spyOn(restarting, 'cleanup').mockImplementationOnce(() => {
      cleanup();
      void storeSite({ ...SITE, enabled: false });
    });

    setURL('https://chat.example.com/c/2');
    await vi.advanceTimersByTimeAsync(2100);
    await vi.waitFor(() => { expect({ initialized: state.isInitialized, on: state.isSiteEnabled }).toEqual({ initialized: true, on: false }); });
    await storeSite(SITE);
    await vi.waitFor(() => { expect(listenersOf('keydown')).toEqual([SLASH_LISTENER]); });

    expect(whereThePromptGoes()).toBeNull();
  });
});

describe('The letters typed after a // that wait for the user, across the cleanups of the content script', () => {
  const SITE = { hostname: 'chat.example.com', displayName: 'Example', enabled: true, dateAdded: 1, positioning: { mode: 'custom', placement: 'after', selector: '#msg' } };
  const storeSite = (site: Record<string, unknown>) =>
    chrome.storage.local.set({ promptLibrarySettings: { platformChoices: {}, customSites: [site], debugMode: false } });
  const byId = (id: string): HTMLElement => document.getElementById(id) as HTMLElement;
  const field = (): HTMLTextAreaElement => byId('msg') as HTMLTextAreaElement;
  const pressAsUser = (target: HTMLElement, key: string): void => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true });
    Object.defineProperty(event, 'isTrusted', { value: true });
    target.dispatchEvent(event);
  };

  /** Types `//su` in the field, then the page moves the user to a password, where they type on */
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    setURL('https://chat.example.com/c/1');
    document.body.innerHTML = '<textarea id="msg"></textarea><input id="password" type="password">';
    await storeSite(SITE);
    injector = new PromptLibraryInjector();
    let read: () => void = () => { /* set below */ };
    vi.spyOn(injector as unknown as { loadSelectorLibrary(): Promise<unknown> }, 'loadSelectorLibrary').mockReturnValue(new Promise((resolve) => { read = () => { resolve({ prompts: [], categories: [] }); }; }));
    await injector.initialize();
    await vi.advanceTimersByTimeAsync(200);
    field().focus();
    field().value = 'Hi //';
    field().setSelectionRange(5, 5);
    field().dispatchEvent(new InputEvent('input', { data: '/', inputType: 'insertText', bubbles: true, composed: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(field().value).toBe('Hi ');
    pressAsUser(field(), 's');
    pressAsUser(field(), 'u');
    byId('password').focus();
    pressAsUser(byId('password'), 'p');
    // The Library read, the opening is over
    read();
    await vi.advanceTimersByTimeAsync(0);
    expect([field().value, listenersOf('focusin')]).toEqual(['Hi ', ['document focusin', 'document focusin (capture)', 'window focusin (capture)']]);
  });

  it('are in the field once the user is back in it, with no cleanup meanwhile', async () => {
    await vi.advanceTimersByTimeAsync(10_000);
    field().focus();
    expect([field().value, listenersOf('focusin')]).toEqual(['Hi su', ['document focusin', 'document focusin (capture)']]);
  });

  it.each<[string, () => unknown, left: string[]]>([
    ['the site is turned off', () => storeSite({ ...SITE, enabled: false }), []],
    ['the Custom site is edited', () => storeSite({ ...SITE, positioning: { ...SITE.positioning, placement: 'before' } }), ['document focusin', 'document focusin (capture)']],
    ['the page goes to another address and keeps the field', () => { setURL('https://chat.example.com/c/2'); }, ['document focusin', 'document focusin (capture)']],
    ['the script is taken down', () => { injector?.cleanup(); }, []],
  ])('are forgotten, and their listener gone, when %s', async (_when, change, left) => {
    await change();
    await vi.advanceTimersByTimeAsync(2100);
    await vi.waitFor(() => { expect(listenersOf('focusin')).toEqual(left); });
    field().focus();
    expect([field().value, listenersOf('focusin')]).toEqual(['Hi ', left]);
  });

  it('are not typed in the field of another address, before the script has seen the page go there', () => {
    setURL('https://chat.example.com/c/2');
    field().focus();
    expect(field().value).toBe('Hi ');
  });
});
