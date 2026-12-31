/**
 * What a cleanup of the injector stops (My-Prompt-Manager-1cwo, bwcs, 3zqx and ggif). A cleanup is the
 * page being left (`cleanup()`), an in-page navigation, which cleans up then starts again, the site
 * turned off in Settings (a partial cleanup, which keeps following the Site settings), or the extension
 * gone from under the script, updated or removed (My-Prompt-Manager-j2vd). Whatever was
 * waiting then, a read of storage, a timer, a `//` or an Insertion, ends there: it sets nothing up on
 * the page, opens nothing and writes nothing. What a start sets up after it runs once.
 *
 * The real injector, Prompt selector controller and strategies, on the storage fake of
 * src/test/setup.ts. The timers are fake: a queued one runs only when a test says so.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { DefaultStrategy } from '../../platforms/default-strategy';
import { PlatformManager } from '../../platforms/platform-manager';
import { ThemeManager } from '../../utils/theme-manager';
import { PromptLibraryInjector } from '../injector';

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

/** Turns Claude on or off as its switch in Settings does: in the Site settings in storage, which the content script follows */
const switchClaude = (on: boolean): Promise<void> =>
  chrome.storage.local.set({ promptLibrarySettings: { platformChoices: { 'claude.ai': on }, customSites: [], debugMode: false } });

const prompt = { id: 'p1', title: 'Summarize', content: 'Summarize this thread.', category: 'Uncategorized', createdAt: 1, updatedAt: 1 };

/** The listeners on the page's document and window, and of the extension's events, added and not removed since */
let listening: { on: string; type: string; listener: unknown; capture: boolean }[];
/** The mutation observers that watch the page */
let watching: Set<MutationObserver>;
let injector: PromptLibraryInjector;
/** Gives the events of the extension and the reads of storage, which outlive a test, what they did before it */
let putBack: (() => void)[];

const captureOf = (options: unknown): boolean =>
  typeof options === 'boolean' ? options : Boolean((options as AddEventListenerOptions | undefined)?.capture);

const noteListeners = (on: string, target: EventTarget): void => {
  const add = target.addEventListener.bind(target);
  const remove = target.removeEventListener.bind(target);
  vi.spyOn(target, 'addEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) => {
    listening.push({ on, type, listener, capture: captureOf(options) });
    add(type, listener, options);
  });
  vi.spyOn(target, 'removeEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) => {
    const at = listening.findIndex((entry) => entry.on === on && entry.type === type && entry.listener === listener && entry.capture === captureOf(options));
    if (at >= 0) {
      listening.splice(at, 1);
    }
    remove(type, listener, options);
  });
};

const noteExtensionEvent = (on: string, event: { addListener: unknown; removeListener: unknown }): void => {
  const add = vi.mocked(event.addListener as (listener: unknown) => void);
  const remove = vi.mocked(event.removeListener as (listener: unknown) => void);
  const adding = add.getMockImplementation() ?? (() => undefined);
  const removing = remove.getMockImplementation() ?? (() => undefined);
  putBack.push(() => {
    add.mockImplementation(adding);
    remove.mockImplementation(removing);
  });
  add.mockImplementation((listener) => {
    listening.push({ on, type: 'event', listener, capture: false });
    adding(listener);
  });
  remove.mockImplementation((listener) => {
    listening = listening.filter((entry) => entry.on !== on || entry.listener !== listener);
    removing(listener);
  });
};

/** The page's listeners of these types, each as `target type` */
const listenersOf = (...types: string[]): string[] =>
  listening.filter(({ type }) => types.includes(type)).map(({ on, type }) => `${on} ${type}`).sort();

/** All that runs in the page for the content script, and its Prompts buttons */
const running = () => ({
  listeners: listening.map(({ on, type, capture }) => `${on} ${type}${capture ? ' (capture)' : ''}`).sort(),
  observers: watching.size,
  timers: vi.getTimerCount(),
  themeObservers: (ThemeManager.getInstance() as unknown as { observers: Set<unknown> }).observers.size,
  buttons: buttons().length
});
const buttons = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-prompt-library-icon]')];

/** Lets what waits for a promise go on, with no timer run */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 100; turn++) {
    await Promise.resolve();
  }
};

/** Holds the `nth` read of storage from now on, once it has read, until `resume` */
const holdRead = (nth: number): { held: () => boolean; resume: () => void } => {
  const fake = vi.mocked(chrome.storage.local.get).getMockImplementation();
  const read = fake as unknown as (keys: unknown) => Promise<Record<string, unknown>>;
  putBack.push(() => { vi.mocked(chrome.storage.local.get).mockImplementation(fake as NonNullable<typeof fake>); });
  let resume: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { resume = resolve; });
  let reads = 0;
  let held = false;
  vi.mocked(chrome.storage.local.get).mockImplementation((async (keys: unknown, callback?: (result: Record<string, unknown>) => void) => {
    reads += 1;
    const mine = reads === nth;
    const result = await read(keys);
    if (mine) {
      held = true;
      await gate;
    }
    callback?.(result);
    return result;
  }) as never);
  return { held: () => held, resume };
};

const FIELD_BOX = { x: 0, y: 0, top: 100, left: 100, right: 500, bottom: 150, width: 400, height: 50, toJSON: () => ({}) };
/** Claude's composer. `shown` false: in the page, but not laid out yet */
const composer = ({ shown = true } = {}): HTMLElement => {
  const field = document.createElement('div');
  field.className = 'ProseMirror';
  field.setAttribute('contenteditable', 'true');
  field.setAttribute('role', 'textbox');
  let laidOut = shown;
  // As in Chrome, an element out of the page has no box
  field.getBoundingClientRect = () => (laidOut && field.isConnected ? FIELD_BOX : { ...FIELD_BOX, width: 0, height: 0 });
  return Object.assign(field, { show: () => { laidOut = true; } });
};

/** Types the second slash of a `//` at the end of the field: the character is written, then heard */
const typeSlashes = (field: HTMLElement, draft = 'Draft //'): void => {
  field.textContent = draft;
  document.getSelection()?.collapse(field.firstChild, draft.length);
  field.dispatchEvent(new InputEvent('input', { data: '/', inputType: 'insertText', bubbles: true, composed: true }));
};

const start = async (): Promise<void> => {
  await injector.initialize();
  await settle();
};

// The first opening of the selector loads its React: here, not within a wait of a test on a busy machine
beforeAll(async () => { await import('../../selector/render'); }, 60_000);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  setURL('https://claude.ai/new');
  document.body.innerHTML = '';
  listening = [];
  watching = new Set();
  putBack = [];
  noteListeners('document', document);
  noteListeners('window', window);
  noteExtensionEvent('runtime.onMessage', chrome.runtime.onMessage);
  noteExtensionEvent('storage.onChanged', chrome.storage.onChanged);
  const Observer = globalThis.MutationObserver;
  vi.stubGlobal('MutationObserver', class extends Observer {
    observe(target: Node, options?: MutationObserverInit): void {
      watching.add(this);
      super.observe(target, options);
    }
    disconnect(): void {
      watching.delete(this);
      super.disconnect();
    }
  });
  await chrome.storage.local.set({ prompts: [prompt] });
  ThemeManager.getInstance();
  await settle();
  injector = new PromptLibraryInjector();
});

afterEach(() => {
  injector.cleanup();
  ThemeManager.getInstance().cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const restore of putBack.reverse()) {
    restore();
  }
  document.body.innerHTML = '';
});

describe('A cleanup while the injector starts', () => {
  // The Site settings, whether the site is on, the Custom site of this host, the element picked for the button
  it.each([1, 2, 3, 4])('during its read %i of storage, it leaves nothing on the page once the read is done', async (nth) => {
    document.body.append(composer());
    const idle = running();
    const read = holdRead(nth);

    const starting = injector.initialize();
    await settle();
    expect(read.held()).toBe(true);
    injector.cleanup();
    read.resume();
    await starting;
    await vi.advanceTimersByTimeAsync(5000);

    expect(running()).toEqual(idle);
    expect((injector as unknown as { state: { isInitialized: boolean } }).state.isInitialized).toBe(false);
  });

  it.each([1, 2, 3, 4])('during its read %i of storage, then a start again, as an in-page navigation does: the site is set up once', async (nth) => {
    document.body.append(composer());
    // What one start leaves running, on the same page
    await start();
    await vi.advanceTimersByTimeAsync(5000);
    const once = running();
    expect(once.buttons).toBe(1);
    injector.cleanup();

    const read = holdRead(nth);
    const first = injector.initialize();
    await settle();
    expect(read.held()).toBe(true);
    injector.cleanup();
    const second = injector.initialize();
    await settle();
    read.resume();
    await Promise.all([first, second]);
    await vi.advanceTimersByTimeAsync(5000);

    expect(running()).toEqual(once);
  });

  it('a start that resumes after a newer one read the site turned off sets nothing up, and leaves it off', async () => {
    document.body.append(composer());
    await switchClaude(false);
    await start();
    const off = running();
    // Turned on, the start waits for the Custom site's read, the first the change makes
    const read = holdRead(1);
    await switchClaude(true);
    await settle();
    expect(read.held()).toBe(true);

    injector.cleanup();
    await switchClaude(false);
    await start();
    read.resume();
    await settle();
    // Before any timer runs: the detections of a site just turned on are not set either
    expect(running()).toEqual(off);
    await vi.advanceTimersByTimeAsync(5000);

    expect(listenersOf('focusin', 'keydown', 'beforeinput', 'input', 'popstate')).toEqual([]);
    expect(running()).toEqual(off);
    // It still follows the Site settings: turned on, the button comes
    await switchClaude(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(buttons()).toHaveLength(1);
  });

  it('a change of the Site settings queued before the cleanup is not handled over the start that follows, which reads them itself', async () => {
    document.body.append(composer());
    await start();
    await vi.advanceTimersByTimeAsync(5000);
    const once = running();
    await switchClaude(false);
    await settle();

    // The start on the site turned on again waits, and two changes with it: off, then on
    const read = holdRead(1);
    await switchClaude(true);
    await settle();
    expect(read.held()).toBe(true);
    await switchClaude(false);
    await switchClaude(true);
    injector.cleanup();
    await start();
    await vi.advanceTimersByTimeAsync(5000);
    const [button] = buttons();
    expect(button).toBeDefined();
    read.resume();
    await settle();
    await vi.advanceTimersByTimeAsync(5000);

    expect(running()).toEqual(once);
    // Neither taken away by the first change nor placed again by the second
    expect(buttons()[0]).toBe(button);
  });
});

describe('The timers a cleanup stops', () => {
  /** How often the page is searched for Claude's field from now on */
  const countSearches = (): (() => number) => {
    const searches = vi.spyOn(document, 'querySelectorAll');
    return () => searches.mock.calls.filter(([selector]) => selector.includes('.ProseMirror')).length;
  };

  it('a full cleanup leaves no timer, the detection\'s retries on a page with no field included', async () => {
    const idle = running();
    await start();
    // The retry, and the watch of the page's address
    expect(vi.getTimerCount()).toBe(idle.timers + 2);

    injector.cleanup();

    expect(vi.getTimerCount()).toBe(idle.timers);
    const searches = countSearches();
    await vi.advanceTimersByTimeAsync(11_000);
    expect(searches()).toBe(0);
  });

  it('a site turned on then off at once leaves no timer: neither the retries nor the detections of a site just turned on', async () => {
    await switchClaude(false);
    await start();
    const off = running();

    await switchClaude(true);
    await settle();
    document.body.append(document.createElement('p'));
    await settle();
    // The retry, the watch of the page's address, the two detections of a site just turned on, the one of the page's change
    expect(vi.getTimerCount()).toBe(off.timers + 5);
    await switchClaude(false);
    await settle();

    expect(vi.getTimerCount()).toBe(off.timers);
    expect(running()).toEqual({ ...off, listeners: expect.arrayContaining(off.listeners) });
  });

  it('a start again after a cleanup searches the page once per retry, not once per start', async () => {
    await start();
    injector.cleanup();
    await start();
    const searches = countSearches();

    await vi.advanceTimersByTimeAsync(500);

    // Each search looks for the field with a Platform's selector, then with the catch-all ones: one names .ProseMirror
    expect(searches()).toBe(1);
  });

  it('the restart an in-page navigation set does not start the injector again once the page is left', async () => {
    document.body.append(composer());
    const idle = running();
    await start();
    setURL('https://claude.ai/chat/1');
    // The address is read every second; the restart comes a second later
    await vi.advanceTimersByTimeAsync(1000);
    injector.cleanup();

    await vi.advanceTimersByTimeAsync(5000);

    expect(running()).toEqual(idle);
  });

  it('two in-page navigations in a row start it over, and the site is set up once', async () => {
    document.body.append(composer());
    await start();
    await vi.advanceTimersByTimeAsync(5000);
    const once = running();
    const cleanup = vi.spyOn(injector, 'cleanup');

    setURL('https://claude.ai/chat/1');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await vi.advanceTimersByTimeAsync(500);
    setURL('https://claude.ai/chat/2');
    window.dispatchEvent(new PopStateEvent('popstate'));
    await vi.advanceTimersByTimeAsync(10_000);

    expect(cleanup).toHaveBeenCalled();
    expect(running()).toEqual(once);
    // And the next navigation still starts it over
    cleanup.mockClear();
    setURL('https://claude.ai/chat/3');
    await vi.advanceTimersByTimeAsync(7000);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(running()).toEqual(once);
  });
});

describe('The Prompts button is placed as soon as before, though the detections are grouped', () => {
  /** Runs the clock by steps of 10 ms until the button shows, `limit` ms at most: how long it took */
  const buttonAfter = async (limit = 3000): Promise<number> => {
    for (let elapsed = 0; elapsed <= limit; elapsed += 10) {
      if (buttons().length > 0) {
        return elapsed;
      }
      await vi.advanceTimersByTimeAsync(10);
    }
    return Number.POSITIVE_INFINITY;
  };

  beforeEach(async () => {
    await start();
    // Between two retries of the detection: only the page's changes can place the button within 300 ms
    await vi.advanceTimersByTimeAsync(600);
    expect(buttons()).toHaveLength(0);
  });

  it('100 ms after the field comes in a page at rest', async () => {
    document.body.append(composer());

    expect(await buttonAfter()).toBe(100);
  });

  it('100 ms at most after the field comes in a page that keeps changing', async () => {
    document.body.append(document.createElement('p'));
    await vi.advanceTimersByTimeAsync(50);
    document.body.append(composer());

    expect(await buttonAfter()).toBeLessThanOrEqual(100);
  });

  it('a field laid out only after the detection that waited when it came is seen by the next one', async () => {
    document.body.append(document.createElement('p'));
    await vi.advanceTimersByTimeAsync(50);
    const field = composer({ shown: false });
    document.body.append(field);
    // The detection of the first change runs at 100 ms, the field laid out at 120 ms
    await vi.advanceTimersByTimeAsync(70);
    expect(buttons()).toHaveLength(0);
    (field as unknown as { show(): void }).show();

    expect(await buttonAfter()).toBeLessThanOrEqual(80);
  });

  it('a page that never rests is still searched every 100 ms: the field is not waited for until it does', async () => {
    let changes = 0;
    const streaming = setInterval(() => {
      changes += 1;
      if (changes === 10) {
        document.body.append(composer());
      } else {
        document.body.append(document.createElement('p'));
      }
    }, 20);
    try {
      expect(await buttonAfter()).toBeLessThanOrEqual(300);
    } finally {
      clearInterval(streaming);
    }
  });
});

describe('A // typed as the site is turned off', () => {
  const selectorHost = (): HTMLElement | null => document.getElementById('mpm-prompt-selector');
  let field: HTMLElement;

  beforeEach(async () => {
    field = composer();
    document.body.append(field);
    await start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(buttons()).toHaveLength(1);
  });

  it('opens the Prompt selector on a site that stays on', async () => {
    typeSlashes(field);
    // The clock moves on at each look
    await vi.waitFor(() => { expect(selectorHost()).not.toBeNull(); });
    expect(field.textContent).toBe('Draft ');
  });

  it('opens nothing and stays in the field, when it was heard but not read yet', async () => {
    typeSlashes(field);
    await switchClaude(false);
    await settle();
    await vi.advanceTimersByTimeAsync(1000);

    expect(field.textContent).toBe('Draft //');
    expect(selectorHost()).toBeNull();
    expect(listenersOf('keydown', 'paste', 'drop', 'compositionstart', 'pointerdown')).toEqual([]);
  });

  it('whose selector still opens: its listeners go with the site, not with the opening', async () => {
    const read = holdRead(1);
    typeSlashes(field);
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    expect(read.held()).toBe(true);
    expect(listenersOf('paste', 'drop', 'compositionstart', 'pointerdown')).toEqual([
      'document compositionstart', 'document drop', 'document paste', 'document pointerdown'
    ]);

    await switchClaude(false);
    await settle();

    expect(listenersOf('keydown', 'paste', 'drop', 'compositionstart', 'pointerdown')).toEqual([]);
    read.resume();
    await settle();
    await vi.advanceTimersByTimeAsync(1000);
    expect(selectorHost()).toBeNull();
  });

  it('that the editor was asked to remove and left is not removed another way', async () => {
    // A Lexical editor that cancels the Backspaces it is sent, and draws nothing
    field.setAttribute('data-lexical-editor', 'true');
    const sent = vi.fn((event: Event) => { event.preventDefault(); });
    field.addEventListener('beforeinput', sent);
    typeSlashes(field);
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    // Asked, the editor has until the next frame
    expect(sent).toHaveBeenCalledTimes(2);

    await switchClaude(false);
    await settle();
    vi.useRealTimers();
    await new Promise((resolve) => { setTimeout(resolve, 250); });

    expect(field.textContent).toBe('Draft //');
    expect(selectorHost()).toBeNull();
  });
});

describe('An Insertion as the site is turned off, or the page left', () => {
  let field: HTMLElement;

  /** The user has chosen the Prompt, its selector has closed: Claude's strategy waits 50 ms before it writes */
  const choosePrompt = (): Promise<void> => {
    const controller = (injector as unknown as { selector: { insert(...args: unknown[]): Promise<void> } }).selector;
    return controller.insert({ prompt, values: null }, { bearers: 1, rank: 0, createdAt: prompt.createdAt }, { target: field, trigger: null, focusBefore: null, point: null }, false);
  };
  const usesReported = () => vi.mocked(chrome.runtime.sendMessage).mock.calls
    .filter(([message]) => (message as unknown as { type?: string }).type === 'PROMPT_USAGE_INCREMENT');

  beforeEach(async () => {
    field = composer();
    field.textContent = 'Draft ';
    document.body.append(field);
    await start();
    await vi.advanceTimersByTimeAsync(1000);
    vi.mocked(chrome.runtime.sendMessage).mockClear();
  });

  it('writes the Prompt on a site that stays on', async () => {
    const inserting = choosePrompt();
    await vi.advanceTimersByTimeAsync(50);
    await inserting;

    expect(field.textContent).toBe('Draft Summarize this thread.');
    expect(usesReported()).toHaveLength(1);
  });

  it('writes nothing once the site is off, counts no use, and its listeners go with the site', async () => {
    const inserting = choosePrompt();
    await vi.advanceTimersByTimeAsync(20);
    expect(listenersOf('paste', 'drop', 'compositionstart', 'pointerdown')).toHaveLength(4);

    await switchClaude(false);
    await settle();

    // Each claim on its own: one that fails does not hide the others
    expect.soft(listenersOf('keydown', 'paste', 'drop', 'compositionstart', 'pointerdown')).toEqual([]);
    const focus = vi.spyOn(field, 'focus');
    await vi.advanceTimersByTimeAsync(1000);
    await inserting;
    expect.soft(field.textContent).toBe('Draft ');
    expect.soft(focus).not.toHaveBeenCalled();
    expect.soft(usesReported()).toHaveLength(0);
  });

  // An in-page navigation waits for the Insertion before it cleans up: see the tests of that restart below
  it('writes nothing once the page is left either, and counts no use, when it is shown again and starts', async () => {
    const inserting = choosePrompt();
    await vi.advanceTimersByTimeAsync(20);

    injector.cleanup();
    await start();
    await vi.advanceTimersByTimeAsync(1000);
    await inserting;

    expect(field.textContent).toBe('Draft ');
    expect(usesReported()).toHaveLength(0);
  });
});

describe('A Custom site whose settings change while it is on', () => {
  const HOST = 'notes.example.org';
  const store = (site: Record<string, unknown>): Promise<void> => chrome.storage.local.set({
    promptLibrarySettings: {
      platformChoices: {},
      customSites: [{ hostname: HOST, displayName: 'Notes', enabled: true, dateAdded: 1, ...site }],
      debugMode: false
    }
  });

  it('stops the strategies from writing when it is turned off, not when it is edited, which starts it over', async () => {
    const stopWriting = vi.spyOn(DefaultStrategy.prototype, 'stopWriting');
    const cleanedUp = vi.spyOn(PlatformManager.prototype, 'cleanup');
    setURL(`https://${HOST}/`);
    await store({});
    injector = new PromptLibraryInjector();
    await start();

    await store({ positioning: { mode: 'custom', selector: '#toolbar', placement: 'after' } });
    await settle();
    expect(cleanedUp).toHaveBeenCalledTimes(1);
    expect(stopWriting).not.toHaveBeenCalled();

    await store({ enabled: false });
    await settle();
    expect(cleanedUp).toHaveBeenCalledTimes(2);
    expect(stopWriting).toHaveBeenCalledTimes(1);
  });
});

// The restart an in-page navigation sets, 1 to 2 s after the page's address changes (My-Prompt-Manager-0t9z)
describe('An in-page navigation while the user is in the Prompt selector', () => {
  type Controller = {
    isOpen: boolean;
    isInUse: boolean;
    close(): void;
    undo(feedback: unknown): Promise<void>;
    feedback: { kind: string } | null;
    store: { dispatch(action: unknown): void };
    insert(...args: unknown[]): Promise<void>;
  };
  const controller = (): Controller => (injector as unknown as { selector: Controller }).selector;
  let field: HTMLElement;
  let cleanup: ReturnType<typeof vi.spyOn>;
  /** What a start leaves running on the page once its selector has been open: React keeps a listener of its own */
  let atRest: ReturnType<typeof running>;

  const openByTyping = async (): Promise<void> => {
    typeSlashes(field);
    // The clock moves on at each look
    await vi.waitFor(() => { expect(controller().isOpen).toBe(true); });
  };
  const navigate = (to: string): void => {
    setURL(`https://claude.ai/chat/${to}`);
    // The address is read at once; the restart is set for a second later
    window.dispatchEvent(new PopStateEvent('popstate'));
  };

  /** Past every timer a start sets: the longest is the 5 s the button waits for the Platform's toolbar */
  const comeToRest = () => vi.advanceTimersByTimeAsync(8000);

  beforeEach(async () => {
    field = composer();
    document.body.append(field);
    await start();
    await openByTyping();
    controller().close();
    await comeToRest();
    injector.cleanup();
    await start();
    await comeToRest();
    atRest = running();
    expect(atRest.buttons).toBe(1);
    cleanup = vi.spyOn(injector, 'cleanup');
  });

  it('a page nobody uses starts over a second after its address was read, as before', async () => {
    navigate('1');
    await vi.advanceTimersByTimeAsync(999);
    expect(cleanup).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(cleanup).toHaveBeenCalledTimes(1);
    await comeToRest();
    expect(running()).toEqual(atRest);
  });

  it('a selector the // opened stays open, and the injector starts over once it is closed', async () => {
    navigate('1');
    await vi.advanceTimersByTimeAsync(500);
    await openByTyping();
    await vi.advanceTimersByTimeAsync(10_000);

    expect(controller().isOpen).toBe(true);
    expect(field.textContent).toBe('Draft ');
    expect(cleanup).not.toHaveBeenCalled();

    controller().close();
    await comeToRest();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(running()).toEqual(atRest);
  });

  it('a // whose selector still opens gets it, however long the Library takes to read', async () => {
    navigate('1');
    await vi.advanceTimersByTimeAsync(500);
    const read = holdRead(1);
    typeSlashes(field);
    await vi.advanceTimersByTimeAsync(3000);
    expect(read.held()).toBe(true);
    expect(cleanup).not.toHaveBeenCalled();
    read.resume();

    await vi.waitFor(() => { expect(controller().isOpen).toBe(true); });
    expect(field.textContent).toBe('Draft ');
  });

  it('nor is an opening from the Prompts button taken away', async () => {
    navigate('1');
    await vi.advanceTimersByTimeAsync(500);
    const read = holdRead(1);
    buttons()[0].click();
    await vi.advanceTimersByTimeAsync(3000);
    expect(read.held()).toBe(true);
    expect(cleanup).not.toHaveBeenCalled();
    read.resume();

    await vi.waitFor(() => { expect(controller().isOpen).toBe(true); });
  });

  /** A Lexical editor that takes its time: it cancels the Backspaces it is sent and draws nothing until the next frame, held here */
  const slowEditor = (): (() => number) => {
    field.setAttribute('data-lexical-editor', 'true');
    let sent = 0;
    field.addEventListener('beforeinput', (event) => { event.preventDefault(); sent++; });
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback));
    return () => sent;
  };

  /** Types a // right before the restart comes due, in an editor still taking it out when it does */
  const typeJustBeforeTheRestart = async (): Promise<void> => {
    const sent = slowEditor();
    navigate('1');
    await vi.advanceTimersByTimeAsync(990);
    typeSlashes(field);
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    expect(sent()).toBeGreaterThan(0);
    expect(controller().isOpen).toBe(false);
    await vi.advanceTimersByTimeAsync(20);
  };

  it('a // the Platform\'s editor has not removed yet is waited for as well', async () => {
    await typeJustBeforeTheRestart();

    expect(cleanup).not.toHaveBeenCalled();
  });

  it('so is the next one, after an opening that a cleanup ended', async () => {
    const read = holdRead(1);
    typeSlashes(field);
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    expect(read.held()).toBe(true);
    injector.cleanup();
    await start();
    read.resume();
    await comeToRest();
    cleanup.mockClear();

    await typeJustBeforeTheRestart();

    expect(cleanup).not.toHaveBeenCalled();
  });

  it('a Prompt the Platform is taking is confirmed, and its Undo works; then the injector starts over', async () => {
    await openByTyping();
    controller().close();
    await vi.advanceTimersByTimeAsync(200);
    navigate('1');
    await vi.advanceTimersByTimeAsync(980);
    // Claude's strategy waits 50 ms before it writes: the restart comes due meanwhile
    const inserting = controller().insert({ prompt, values: null }, { bearers: 1, rank: 0, createdAt: prompt.createdAt }, { target: field, trigger: null, focusBefore: null, point: null }, false);
    await vi.advanceTimersByTimeAsync(45);
    expect(cleanup).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    await inserting;

    expect(field.textContent).toBe('Draft Summarize this thread.');
    expect(controller().feedback?.kind).toBe('inserted');
    // The restart waits again while the Platform takes the text back
    await vi.advanceTimersByTimeAsync(1000);
    expect(cleanup).not.toHaveBeenCalled();
    const undoing = controller().undo(controller().feedback);
    expect(controller().isInUse).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    await undoing;
    expect(field.textContent).toBe('Draft ');
    await comeToRest();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(running()).toEqual(atRest);
  });

  it('to a page with another composer: the selector closes, the button moves, and the site is set up once', async () => {
    await openByTyping();
    navigate('1');
    const next = composer();
    field.replaceWith(next);
    await vi.advanceTimersByTimeAsync(2000);

    expect(controller().isOpen).toBe(false);
    expect(cleanup).toHaveBeenCalledTimes(1);
    await comeToRest();
    expect(running()).toEqual(atRest);
    expect(next.parentElement?.contains(buttons()[0])).toBe(true);
    field = next;
    await openByTyping();
  });

  it('to a page that hides the composer the selector is over: the injector starts over at once', async () => {
    await openByTyping();
    navigate('1');
    field.getBoundingClientRect = () => ({ ...FIELD_BOX, width: 0, height: 0 });
    await vi.advanceTimersByTimeAsync(1000);

    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(controller().isOpen).toBe(false);
  });

  it('to a page that hides that composer with visibility: hidden, its box kept: the injector starts over at once', async () => {
    const view = document.createElement('main');
    field.replaceWith(view);
    view.append(field);
    await openByTyping();
    navigate('1');
    view.style.visibility = 'hidden';
    await vi.advanceTimersByTimeAsync(1000);

    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(controller().isOpen).toBe(false);
  });

  it('to a page that replaces the composer as the selector closes on a Prompt: "Couldn\'t insert" is said, and stays its time', async () => {
    await openByTyping();
    navigate('1');
    // The restart is due, and waits
    await vi.advanceTimersByTimeAsync(1990);
    expect(cleanup).not.toHaveBeenCalled();
    controller().store.dispatch({ type: 'choose', index: 0 });
    // It looks again within the 180 ms the selector takes to close
    field.replaceWith(composer());
    await vi.advanceTimersByTimeAsync(200);

    expect(controller().feedback?.kind).toBe('failed');
    await vi.advanceTimersByTimeAsync(2000);
    expect(controller().feedback?.kind).toBe('failed');
    expect(cleanup).not.toHaveBeenCalled();
    await comeToRest();
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(running()).toEqual(atRest);
  });

  it('to a page that removes the selector from its body: the injector starts over at once, and // opens it again', async () => {
    await openByTyping();
    navigate('1');
    document.getElementById('mpm-prompt-selector')?.remove();
    await vi.advanceTimersByTimeAsync(1000);

    expect(cleanup).toHaveBeenCalledTimes(1);
    await openByTyping();
    expect(document.getElementById('mpm-prompt-selector')).not.toBeNull();
  });

  it('then the page left: nothing starts again', async () => {
    await openByTyping();
    navigate('1');
    await vi.advanceTimersByTimeAsync(3000);
    expect(cleanup).not.toHaveBeenCalled();
    injector.cleanup();
    await comeToRest();

    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(running()).toMatchObject({ observers: 0, timers: 0, buttons: 0 });
  });
});

// Chrome leaves the script of an open page running when the extension is updated, turned off or removed
describe('A script whose extension is gone from under it', () => {
  type Chrome = { runtime?: unknown; storage?: unknown };
  /** What the injector listens to on the page while its site is on: the focus, the keys, the text, the address */
  const HEARD_ON = ['focusin', 'keydown', 'beforeinput', 'input', 'popstate'];
  let field: HTMLElement;
  /** What the page has before a start: the entry's listeners are not the injector's, and none is on */
  let idle: ReturnType<typeof running>;
  /** The timers of one injector at rest */
  let once: number;

  /** The extension's context goes, as Chrome does it: `chrome.runtime` and `chrome.storage` are undefined */
  const orphan = (): void => {
    const page = chrome as unknown as Chrome;
    const { runtime, storage } = page;
    Object.assign(page, { runtime: undefined, storage: undefined });
    comeBack = () => { Object.assign(page, { runtime, storage }); };
  };
  /** Gives the extension back to the page, for the clean-up of the test */
  let comeBack: () => void = () => undefined;
  /** The listeners on the page: those on the extension's events went with it */
  const pageListeners = (): string[] => running().listeners.filter((listener) => /^(document|window) /.test(listener));

  beforeEach(async () => {
    idle = running();
    field = composer();
    document.body.append(field);
    await start();
    await vi.advanceTimersByTimeAsync(8000);
    expect(listenersOf(...HEARD_ON)).toEqual(expect.arrayContaining(HEARD_ON.map((type) => `${type === 'popstate' ? 'window' : 'document'} ${type}`)));
    expect(buttons()).toHaveLength(1);
    once = running().timers;
  });

  afterEach(() => { comeBack(); });

  it('takes its listeners, timers and Prompts button away within a second, with nothing done on the page', async () => {
    orphan();
    await vi.advanceTimersByTimeAsync(1000);

    expect(listenersOf(...HEARD_ON, 'pageshow', 'prerenderingchange')).toEqual([]);
    expect(pageListeners()).toEqual(idle.listeners);
    expect(running()).toMatchObject({ observers: idle.observers, timers: idle.timers, themeObservers: idle.themeObservers, buttons: 0 });
  });

  // The Custom site of this host, then the element picked for the button: the page has listeners by then
  it.each([3, 4])('while a start waits for its read %i of storage, which nothing answers any more: they go within a second too', async (nth) => {
    injector.cleanup();
    const read = holdRead(nth);
    void injector.initialize();
    await settle();
    expect(read.held()).toBe(true);
    expect(pageListeners()).not.toEqual(idle.listeners);
    orphan();
    await vi.advanceTimersByTimeAsync(1000);

    expect(pageListeners()).toEqual(idle.listeners);
    expect(running()).toMatchObject({ observers: idle.observers, timers: idle.timers, themeObservers: idle.themeObservers, buttons: 0 });
  });

  it('a start that ends keeps one look a second, the one at the address', async () => {
    injector.cleanup();
    const read = holdRead(4);
    const starting = injector.initialize();
    await settle();
    // Three looks while it waits
    await vi.advanceTimersByTimeAsync(3000);
    expect(running().timers).toBe(idle.timers + 1);
    read.resume();
    await starting;
    await vi.advanceTimersByTimeAsync(8000);

    expect(buttons()).toHaveLength(1);
    expect(running().timers).toBe(once);
  });

  it('leaves in the field a // typed before that second is over', async () => {
    orphan();
    typeSlashes(field);
    await vi.advanceTimersByTimeAsync(5000);

    expect(field.textContent).toBe('Draft //');
    expect(listenersOf(...HEARD_ON)).toEqual([]);
  });

  it('places no Prompts button again when the next version takes its own away, and leaves that version its button', async () => {
    orphan();
    // The service worker of the next version removes the button it finds, then its script places another
    buttons()[0].remove();
    const next = document.createElement('div');
    next.className = 'prompt-library-pill prompt-library-cleanup-target';
    next.setAttribute('data-prompt-library-icon', 'true');
    await vi.advanceTimersByTimeAsync(50);
    document.body.append(next);
    const injected = vi.spyOn(document, 'createElement');
    await vi.advanceTimersByTimeAsync(5000);

    expect(buttons()).toEqual([next]);
    expect(injected).not.toHaveBeenCalled();
    expect(listenersOf(...HEARD_ON)).toEqual([]);
  });

  // My-Prompt-Manager-1c88 and j74b: there the script also listens for the grant of its host, on the
  // extension's messages, which went with it
  it('at copilot.com too, where it follows the grant of its host', async () => {
    injector.cleanup();
    setURL('https://copilot.com/chats/1');
    // Its host is the one it was made at: made at claude.ai, it follows no grant
    injector = new PromptLibraryInjector();
    await start();
    await vi.advanceTimersByTimeAsync(8000);
    expect(listenersOf(...HEARD_ON)).toEqual(expect.arrayContaining(['document focusin']));
    expect(vi.mocked(chrome.runtime.sendMessage)).toHaveBeenCalledWith({ type: 'GET_HOST_GRANT' });
    expect(running().listeners).toContain('runtime.onMessage event');
    const failed = vi.fn();
    window.addEventListener('error', failed);
    orphan();
    await vi.advanceTimersByTimeAsync(1000);
    window.removeEventListener('error', failed);

    expect(failed).not.toHaveBeenCalled();
    expect(pageListeners()).toEqual(idle.listeners);
    expect(running()).toMatchObject({ observers: idle.observers, timers: idle.timers, themeObservers: idle.themeObservers, buttons: 0 });
  });

  it('a page left then is cleaned up all the same', () => {
    orphan();
    expect(() => { injector.cleanup(); }).not.toThrow();

    expect(pageListeners()).toEqual(idle.listeners);
    expect(buttons()).toHaveLength(0);
  });
});
