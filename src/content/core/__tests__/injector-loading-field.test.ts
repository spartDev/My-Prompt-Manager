/**
 * A `//` typed in the field ChatGPT shows while it loads, which stops its events at the window, then
 * leaves the page (loadingField.ts). The real injector and Prompt selector controller.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { PromptLibraryInjector } from '../injector';

vi.mock('../../utils/logger', () => ({
  info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(),
  isDebugMode: vi.fn().mockReturnValue(false), refreshDebugMode: vi.fn(), showDebugNotification: vi.fn()
}));
vi.mock('../../selector/font', () => ({ SELECTOR_FONT_FAMILY: 'MPM Schibsted Grotesk', loadSelectorFont: vi.fn().mockResolvedValue(true) }));

const prompt = { id: 'p1', title: 'Summarize', content: 'Summarize this thread.', category: 'Uncategorized', createdAt: 1, updatedAt: 1 };
const BOX = new DOMRect(100, 100, 400, 50);
const lay = <T extends HTMLElement>(field: T): T => Object.assign(field, { getBoundingClientRect: () => BOX, getClientRects: () => [BOX] });
const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

// The first opening of the selector loads its React: here, not within a wait of a test on a busy machine
beforeAll(async () => { await import('../../selector/render'); }, 60_000);

describe('A // typed in the field ChatGPT shows while it loads', () => {
  let injector: PromptLibraryInjector;
  let field: HTMLTextAreaElement;
  let editor: HTMLElement;
  const stop = (event: Event): void => { if (event.target === field) { event.stopPropagation(); } };
  const STOPPED = ['keydown', 'beforeinput', 'input', 'paste', 'compositionstart', 'pointerdown', 'click'];
  const popover = (): Element | null => document.getElementById('mpm-prompt-selector')?.shadowRoot?.querySelector('[role="dialog"]') ?? null;
  const type = (value: string): void => {
    field.value = value;
    field.setSelectionRange(value.length, value.length);
    field.dispatchEvent(new InputEvent('input', { data: '/', inputType: 'insertText', bubbles: true, composed: true }));
  };
  /** Holds the Library's read, once the // is out of the text, until the function it gives is called */
  const holdLibrary = (): { reading: () => boolean; go: () => void } => {
    let go = (): void => undefined;
    let reading = false;
    const gate = new Promise<void>((resolve) => { go = resolve; });
    const owner = injector as unknown as { loadSelectorLibrary: () => Promise<unknown> };
    const read = owner.loadSelectorLibrary.bind(injector);
    vi.spyOn(owner, 'loadSelectorLibrary').mockImplementation(async () => { reading = true; await gate; return read(); });
    return { reading: () => reading, go };
  };

  beforeEach(async () => {
    (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://chatgpt.com/');
    field = lay(document.createElement('textarea'));
    field.dataset.hasText = 'false';
    editor = lay(document.createElement('div'));
    editor.className = 'ProseMirror';
    editor.setAttribute('contenteditable', 'true');
    editor.innerHTML = '<p>Hi </p>';
    document.body.append(field);
    for (const event of STOPPED) {
      window.addEventListener(event, stop, true);
    }
    await chrome.storage.local.set({ prompts: [prompt] });
    injector = new PromptLibraryInjector();
    await injector.initialize();
    await vi.waitFor(() => { expect(document.querySelector('[data-prompt-library-icon]')).not.toBeNull(); });
    field.focus();
  });
  afterEach(() => {
    injector.cleanup();
    for (const event of STOPPED) {
      window.removeEventListener(event, stop, true);
    }
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('opens the selector, over the editor that took the place of the field while the Library loaded', async () => {
    const library = holdLibrary();
    type('Hi //');
    await vi.waitFor(() => { expect(library.reading()).toBe(true); });
    expect(field.value).toBe('Hi ');
    field.replaceWith(editor);
    library.go();
    await vi.waitFor(() => { expect(popover()).not.toBeNull(); });
  });

  it('opens it as well when the field was replaced as the // left its text, before the Library was read', async () => {
    const exchange = (): void => { if (field.value === 'Hi ') { field.replaceWith(editor); } };
    window.addEventListener('input', exchange, true);
    onTestFinished(() => { window.removeEventListener('input', exchange, true); });
    type('Hi //');
    await vi.waitFor(() => { expect(popover()).not.toBeNull(); });
    expect(editor.isConnected).toBe(true);
  });

  it('leaves a // the document does not hear in a field ChatGPT does not mark, and hears one in its editor there', async () => {
    delete field.dataset.hasText;
    type('Hi //');
    await pause(100);
    expect([field.value, popover()]).toEqual(['Hi //', null]);

    // The editor's own events reach the document, as those of a <textarea> the page does not stop
    for (const event of STOPPED) {
      window.removeEventListener(event, stop, true);
    }
    type('Hi //');
    await vi.waitFor(() => { expect(popover()).not.toBeNull(); });
    expect(field.value).toBe('Hi ');
  });

  it('a press in the field, which the page stops at its window, closes the selector', async () => {
    type('Hi //');
    await vi.waitFor(() => { expect(popover()).not.toBeNull(); });
    field.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    await vi.waitFor(() => { expect(popover()).toBeNull(); });
    expect(field.isConnected).toBe(true);
  });

  it.each(['the loading field', 'the editor that took its place'])('a key in %s before the selector shows drops the opening', async (where) => {
    const library = holdLibrary();
    type('Hi //');
    await vi.waitFor(() => { expect(library.reading()).toBe(true); });
    if (where !== 'the loading field') {
      field.replaceWith(editor);
    }
    const key = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, composed: true });
    Object.defineProperty(key, 'isTrusted', { value: true });
    (field.isConnected ? field : editor).dispatchEvent(key);
    library.go();
    await pause(100);
    expect(popover()).toBeNull();
  });
});
