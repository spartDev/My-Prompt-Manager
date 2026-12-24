/**
 * The content script's entry (src/content/index.ts) on a page left while it starts, then shown again
 * from the back/forward cache (My-Prompt-Manager-1cwo and 3zqx). The start reads storage, and Chrome
 * can fire `pagehide` meanwhile: the entry then cleans up the injector that is still starting. That
 * injector stops there, and the page shown again gets a new one, alone. `beforeunload` alone is not the
 * page left: Chrome fires it for a link that starts a download too (My-Prompt-Manager-xiz2).
 *
 * The real entry and injector, on the storage fake of src/test/setup.ts, on Claude's page.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  isDebugMode: vi.fn().mockReturnValue(false),
  refreshDebugMode: vi.fn(),
  showDebugNotification: vi.fn()
}));

vi.mock('../selector/font', () => ({
  SELECTOR_FONT_FAMILY: 'MPM Schibsted Grotesk',
  loadSelectorFont: vi.fn().mockResolvedValue(true)
}));

const buttons = (): number => document.querySelectorAll('[data-prompt-library-icon]').length;
/** The content script's instance and whether it is started, as its debug access gives them */
const script = () => window.__promptLibraryDebug as unknown as { getInstance(): unknown; isInitialized(): boolean; cleanup(): void };

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 100; turn++) {
    await Promise.resolve();
  }
};

type Read = (keys: unknown) => Promise<Record<string, unknown>>;
/** Holds the reads of storage from now on until `resume`, as `waiting` counts them */
const holdReads = () => {
  const fake = vi.mocked(chrome.storage.local.get).getMockImplementation() as unknown as Read;
  const putBack = (): void => { vi.mocked(chrome.storage.local.get).mockImplementation(fake as never); };
  let resume: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { resume = resolve; });
  let waiting = 0;
  vi.mocked(chrome.storage.local.get).mockImplementation((async (keys: unknown) => {
    const result = await fake(keys);
    waiting += 1;
    await gate;
    return result;
  }) as never);
  return { waiting: () => waiting, putBack, resume };
};

/** The page is left, then shown again from the back/forward cache, as Chrome tells it */
const leave = (): void => {
  window.dispatchEvent(new Event('pagehide'));
  document.dispatchEvent(new Event('visibilitychange'));
};
const comeBack = async (): Promise<void> => {
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(100);
};

describe('The content script on a page left while it starts', () => {
  let lifecycle: { event: 'initialize' | 'settled' | 'cleanup'; of: unknown }[];
  let hidden: boolean;
  let removeListeners: () => void;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://claude.ai/new');
    document.body.innerHTML = '<div class="ProseMirror" contenteditable="true" role="textbox"></div>';
    (document.querySelector('.ProseMirror') as HTMLElement).getBoundingClientRect = () =>
      ({ x: 0, y: 0, top: 100, left: 100, right: 500, bottom: 150, width: 400, height: 50, toJSON: () => ({}) });
    hidden = false;
    vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);

    // Each test loads the entry anew: what the one before it listens to goes with its page
    vi.resetModules();
    const added: [EventTarget, string, EventListenerOrEventListenerObject][] = [];
    for (const target of [window, document]) {
      const add = target.addEventListener.bind(target);
      vi.spyOn(target, 'addEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
        added.push([target, type, listener]);
        add(type, listener, options);
      });
    }
    removeListeners = () => {
      for (const [target, type, listener] of added) {
        target.removeEventListener(type, listener);
        target.removeEventListener(type, listener, true);
      }
    };

    // The injector as it is, each start and cleanup of it noted
    const { PromptLibraryInjector } = await import('../core/injector');
    lifecycle = [];
    const { initialize, cleanup } = PromptLibraryInjector.prototype;
    vi.spyOn(PromptLibraryInjector.prototype, 'initialize').mockImplementation(async function (this: InstanceType<typeof PromptLibraryInjector>) {
      lifecycle.push({ event: 'initialize', of: this });
      try {
        await initialize.call(this);
      } finally {
        lifecycle.push({ event: 'settled', of: this });
      }
    });
    vi.spyOn(PromptLibraryInjector.prototype, 'cleanup').mockImplementation(function (this: InstanceType<typeof PromptLibraryInjector>) {
      lifecycle.push({ event: 'cleanup', of: this });
      cleanup.call(this);
    });
  });

  afterEach(() => {
    script().cleanup();
    removeListeners();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('pagehide cleans up an injector whose start still reads storage, and nothing of it is left', async () => {
    const reads = holdReads();
    await import('../index');
    await settle();
    expect(reads.waiting()).toBeGreaterThan(0);

    window.dispatchEvent(new Event('pagehide'));
    // The probe of 1cwo: the entry's cleanup() comes between the start's call and its end
    expect(lifecycle.map(({ event }) => event)).toEqual(['initialize', 'cleanup']);
    reads.putBack();
    reads.resume();
    await vi.advanceTimersByTimeAsync(5000);

    expect(lifecycle.map(({ event }) => event)).toEqual(['initialize', 'cleanup', 'settled']);
    expect(buttons()).toBe(0);
    expect(script().getInstance()).toBeNull();
    expect(script().isInitialized()).toBe(false);
  });

  it('shown again once that start has ended, it starts: one injector, one Prompts button', async () => {
    const reads = holdReads();
    await import('../index');
    await settle();
    hidden = true;
    leave();
    reads.putBack();
    reads.resume();
    await settle();

    hidden = false;
    await comeBack();
    await vi.advanceTimersByTimeAsync(5000);

    expect(buttons()).toBe(1);
    expect(script().getInstance()).not.toBeNull();
    expect(script().isInitialized()).toBe(true);
    const started = lifecycle.filter(({ event }) => event === 'initialize').map(({ of }) => of);
    expect(started).toHaveLength(2);
    expect(started[1]).toBe(script().getInstance());
  });

  it('shown again while that start still reads storage, it starts anew, and the first start leaves the new injector alone', async () => {
    const reads = holdReads();
    await import('../index');
    await settle();
    hidden = true;
    leave();
    reads.putBack();

    hidden = false;
    await comeBack();
    await vi.advanceTimersByTimeAsync(5000);
    const instance = script().getInstance();
    expect(instance).not.toBeNull();
    expect(script().isInitialized()).toBe(true);
    reads.resume();
    await vi.advanceTimersByTimeAsync(5000);

    expect(script().getInstance()).toBe(instance);
    expect(script().isInitialized()).toBe(true);
    expect(lifecycle.filter(({ event, of }) => event === 'cleanup' && of === instance)).toHaveLength(0);
    expect(buttons()).toBe(1);
    // It runs alone: once it is cleaned up, nothing places a button any more
    script().cleanup();
    document.body.append(document.createElement('p'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(buttons()).toBe(0);
  });

  it('a start that fails once a new one has replaced it leaves the new injector running', async () => {
    const { PromptLibraryInjector } = await import('../core/injector');
    let fail: () => void = () => undefined;
    vi.mocked(PromptLibraryInjector.prototype.initialize).mockImplementationOnce(() => new Promise((_resolve, reject) => {
      fail = () => { reject(new Error('Storage is gone')); };
    }));
    await import('../index');
    await settle();
    hidden = true;
    leave();
    hidden = false;
    await comeBack();
    await vi.advanceTimersByTimeAsync(5000);
    const instance = script().getInstance();
    expect(instance).not.toBeNull();

    fail();
    await vi.advanceTimersByTimeAsync(5000);

    expect(script().getInstance()).toBe(instance);
    expect(script().isInitialized()).toBe(true);
    expect(buttons()).toBe(1);
  });

  it('beforeunload with no pagehide, as for a link that starts a download, leaves the injector running', async () => {
    await import('../index');
    await vi.advanceTimersByTimeAsync(5000);
    const instance = script().getInstance();

    window.dispatchEvent(new Event('beforeunload'));
    await vi.advanceTimersByTimeAsync(5000);

    expect(buttons()).toBe(1);
    expect(script().getInstance()).toBe(instance);
    expect(lifecycle.map(({ event }) => event)).toEqual(['initialize', 'settled']);
  });

  it('beforeunload while it starts leaves the start to end', async () => {
    const reads = holdReads();
    await import('../index');
    await settle();
    window.dispatchEvent(new Event('beforeunload'));
    reads.putBack();
    reads.resume();
    await vi.advanceTimersByTimeAsync(5000);

    expect(buttons()).toBe(1);
    expect(script().isInitialized()).toBe(true);
  });

  // My-Prompt-Manager-j2vd
  it('left, then shown again once its extension is gone, it starts nothing and logs no error', async () => {
    await import('../index');
    await vi.advanceTimersByTimeAsync(5000);
    hidden = true;
    leave();
    const { error } = await import('../utils/logger');
    const { runtime, storage } = chrome;
    try {
      // As Chrome does it when the extension is updated or removed
      Object.assign(chrome, { runtime: undefined, storage: undefined });
      hidden = false;
      await comeBack();
      await vi.advanceTimersByTimeAsync(5000);

      expect(buttons()).toBe(0);
      expect(lifecycle.filter(({ event }) => event === 'initialize')).toHaveLength(1);
      expect(error).not.toHaveBeenCalled();
    } finally {
      Object.assign(chrome, { runtime, storage });
    }
  });

  it('left while a Prompt waits to be written, then shown again with the site turned off meanwhile, it writes nothing', async () => {
    await import('../index');
    await vi.advanceTimersByTimeAsync(5000);
    const field = document.querySelector('.ProseMirror') as HTMLElement;
    const prompt = { id: 'p1', title: 'Summarize', content: 'Summarize this thread.', category: 'Uncategorized', createdAt: 1, updatedAt: 1 };
    const { selector } = script().getInstance() as { selector: { insert(...args: unknown[]): Promise<void> } };
    // Claude's strategy waits 50 ms before it writes
    const inserting = selector.insert({ prompt, values: null }, { bearers: 1, rank: 0, createdAt: prompt.createdAt }, { target: field, trigger: null, focusBefore: null, point: null }, false);
    await vi.advanceTimersByTimeAsync(20);

    // In the back/forward cache the page's timers stand still
    hidden = true;
    leave();
    await chrome.storage.local.set({ promptLibrarySettings: { platformChoices: { 'claude.ai': false }, customSites: [], debugMode: false } });
    hidden = false;
    await comeBack();
    await vi.advanceTimersByTimeAsync(5000);
    await inserting;

    expect(field.textContent).toBe('');
    expect(buttons()).toBe(0);
  });

  it('left once it has started, then shown again, it starts anew', async () => {
    await import('../index');
    await vi.advanceTimersByTimeAsync(5000);
    expect(buttons()).toBe(1);

    hidden = true;
    leave();
    expect(buttons()).toBe(0);
    hidden = false;
    await comeBack();
    await vi.advanceTimersByTimeAsync(5000);

    expect(buttons()).toBe(1);
    expect(script().isInitialized()).toBe(true);
  });
});
