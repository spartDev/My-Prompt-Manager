/**
 * The input field of a Custom site, where any page can be: `//` leaves alone a field that takes no
 * Prompt (My-Prompt-Manager-ljuc).
 *
 * The real injector, Prompt selector controller, PlatformManager and DefaultStrategy, on the
 * storage fake of src/test/setup.ts, which holds a Custom site. The timers are fake.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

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

const prompt = { id: 'p1', title: 'Summarize', content: 'Summarize this thread.', category: 'Uncategorized', createdAt: 1, updatedAt: 1 };

let injector: PromptLibraryInjector;

const selectorOpen = (): boolean => (injector as unknown as { selector: { isOpen: boolean } }).selector.isOpen;
const detected = (): HTMLElement | null => (injector as unknown as { state: { currentTextarea: HTMLElement | null } }).state.currentTextarea;

/** Past the detection a change of the page or a focus asks for, the read of a `//` and the opening of the selector */
const comeToRest = () => vi.advanceTimersByTimeAsync(2000);

/** Starts the content script on the page, a Custom site whose picked element is `picked`, if any */
const startOn = async (page: string, picked?: string): Promise<void> => {
  document.body.innerHTML = page;
  for (const element of document.body.querySelectorAll<HTMLElement>('*')) {
    // happy-dom lays nothing out: every element of these pages shows
    element.getBoundingClientRect = () => ({ x: 0, y: 0, top: 100, left: 100, right: 500, bottom: 150, width: 400, height: 50, toJSON: () => ({}) });
  }
  await chrome.storage.local.set({
    prompts: [prompt],
    promptLibrarySettings: {
      platformChoices: {},
      debugMode: false,
      customSites: [{
        hostname: 'notes.example',
        displayName: 'Notes',
        enabled: true,
        dateAdded: 1,
        ...(picked === undefined ? {} : { positioning: { mode: 'custom', selector: picked, placement: 'after' } })
      }]
    }
  });
  injector = new PromptLibraryInjector();
  await injector.initialize();
  await comeToRest();
};

const elementOf = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

// The first opening of the selector loads its React: here, not within a wait of a test on a busy machine
beforeAll(async () => { await import('../../selector/render'); }, 60_000);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL('https://notes.example/');
});

afterEach(() => {
  injector.cleanup();
  ThemeManager.getInstance().cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('// in an input field that takes no Prompt (My-Prompt-Manager-ljuc)', () => {
  const HEARD = { bubbles: true, cancelable: true, composed: true };
  /** The `/` key, in a field it writes no character in */
  const pressSlash = (field: HTMLElement): void => {
    field.dispatchEvent(new KeyboardEvent('keydown', { key: '/', ...HEARD }));
  };
  /** A `/` typed in the field, which then holds `text` */
  const typeSlash = (field: HTMLInputElement | HTMLTextAreaElement, text: string): void => {
    pressSlash(field);
    const slash = { data: '/', inputType: 'insertText', ...HEARD };
    field.dispatchEvent(new InputEvent('beforeinput', slash));
    field.value = text;
    field.dispatchEvent(new InputEvent('input', slash));
  };

  /** The text the field holds and its caret, as Chromium gives them; `reads` names each read of them */
  const watchReads = (field: HTMLInputElement): { reads: string[]; text: () => string } => {
    const reads: string[] = [];
    let text = field.value;
    // Chromium has a caret in these types alone, null in any other
    const caret = () => (['text', 'search', 'url', 'tel', 'password'].includes(field.type) ? text.length : null);
    Object.defineProperties(field, {
      value: { configurable: true, get: () => { reads.push('value'); return text; }, set: (next: string) => { text = next; } },
      selectionStart: { configurable: true, get: () => { reads.push('selectionStart'); return caret(); } },
      selectionEnd: { configurable: true, get: () => { reads.push('selectionEnd'); return caret(); } }
    });
    return { reads, text: () => text };
  };

  it.each([
    'password', 'checkbox', 'radio', 'submit', 'button', 'reset', 'image', 'file', 'hidden',
    'number', 'range', 'color', 'date', 'time', 'datetime-local', 'month', 'week'
  ])('in an <input type="%s">, opens nothing, removes nothing and reads neither its value nor its caret', async (type) => {
    await startOn(`<input id="field" type="${type}">`, '#field');
    const field = elementOf<HTMLInputElement>('field');
    expect(detected()).toBe(field);
    const { reads, text } = watchReads(field);
    field.value = 'Draft //';

    // Of these types, a password alone takes the character: the others hear the key
    if (type === 'password') {
      typeSlash(field, 'Draft //');
    } else {
      pressSlash(field);
    }
    await comeToRest();

    expect(reads).toEqual([]);
    expect(text()).toBe('Draft //');
    expect(selectorOpen()).toBe(false);
  });

  it.each(['text', 'search', 'url', 'tel'])('opens the selector in an <input type="%s">, without the //', async (type) => {
    await startOn(`<input id="field" type="${type}">`, '#field');
    const field = elementOf<HTMLInputElement>('field');

    typeSlash(field, '//');
    await comeToRest();

    expect(selectorOpen()).toBe(true);
    expect(field.value).toBe('');
  });

  // The type is the one the field has as the slash is typed, not the one it had when it was
  // detected: DefaultStrategy finds a password the page shows as text, and it stays the input field
  it('follows a "Show password" button: ignored while the password is masked, opened while it is text', async () => {
    await startOn('<input id="field" type="text">');
    const field = elementOf<HTMLInputElement>('field');
    expect(detected()).toBe(field);

    field.type = 'password';
    typeSlash(field, '//');
    await comeToRest();
    expect(selectorOpen()).toBe(false);
    expect(field.value).toBe('//');

    field.type = 'text';
    typeSlash(field, '//');
    await comeToRest();
    expect(selectorOpen()).toBe(true);
    expect(field.value).toBe('');
  });

  it('reads nothing of a field the page masks as the slash is typed', async () => {
    await startOn('<input id="field" type="text">');
    const field = elementOf<HTMLInputElement>('field');
    const { reads, text } = watchReads(field);
    field.value = '//';
    field.addEventListener('keydown', () => { field.type = 'password'; });

    pressSlash(field);
    await comeToRest();

    expect(reads).toEqual([]);
    expect(text()).toBe('//');
    expect(selectorOpen()).toBe(false);
  });

  // A text field takes a Prompt by its kind, and is locked only for now
  it.each(['textarea', 'input'])('in a read-only <%s>, whose text ends with a //, the key writes nothing and changes nothing; once unlocked, // opens the selector', async (tag) => {
    await startOn(`<${tag} id="field"></${tag}>`, '#field');
    const field = elementOf<HTMLInputElement | HTMLTextAreaElement>('field');
    field.value = 'Draft //';
    field.readOnly = true;

    pressSlash(field);
    await comeToRest();
    expect(selectorOpen()).toBe(false);
    expect(field.value).toBe('Draft //');

    field.readOnly = false;
    typeSlash(field, 'Draft //');
    await comeToRest();
    expect(selectorOpen()).toBe(true);
    expect(field.value).toBe('Draft ');
  });

  it('opens the selector in a text field the page locks for a moment as each character is typed', async () => {
    await startOn('<textarea id="field"></textarea>');
    const field = elementOf<HTMLTextAreaElement>('field');
    field.addEventListener('input', () => {
      field.readOnly = true;
      window.setTimeout(() => { field.readOnly = false; }, 300);
    });

    typeSlash(field, 'Draft //');
    await comeToRest();

    expect(selectorOpen()).toBe(true);
    expect(field.value).toBe('Draft ');
  });

  // The element picked for the button's place, around an editor no selector names: an Insertion fails in it
  it('leaves the // where it is in a picked element that is not editable itself', async () => {
    await startOn('<div id="box"><span contenteditable="true">Draft //</span></div>', '#box');
    expect(detected()).toBe(elementOf('box'));
    const editor = document.querySelector('span') as HTMLElement;
    document.getSelection()?.collapse(editor.firstChild, 'Draft //'.length);

    editor.dispatchEvent(new InputEvent('input', { data: '/', inputType: 'insertText', ...HEARD }));
    await comeToRest();

    expect(selectorOpen()).toBe(false);
    expect(editor.textContent).toBe('Draft //');
  });

  it('ignores the // of a password while the injector knows no input field, and the page names one by its selector', async () => {
    await startOn('<input id="field" type="password">', '#field');
    // The Platform or the page has replaced the detected field, and the new one is not detected yet
    const replacement = document.createElement('input');
    replacement.id = 'field';
    replacement.type = 'password';
    elementOf('field').replaceWith(replacement);

    typeSlash(replacement, '//');
    await vi.advanceTimersByTimeAsync(50);

    expect(selectorOpen()).toBe(false);
    expect(replacement.value).toBe('//');
  });
});
