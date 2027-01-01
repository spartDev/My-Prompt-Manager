/**
 * The Prompt selector's controller, with the real components rendered into its shadow root.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Prompt } from '../../types/index';
import { PromptSelectorController, SELECTOR_HOST_ID, type SelectorCallbacks } from '../controller';

import { library, prompt } from './selector.fixtures';

vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  isDebugMode: vi.fn().mockReturnValue(false)
}));

vi.mock('../font', () => ({
  SELECTOR_FONT_FAMILY: 'MPM Schibsted Grotesk',
  loadSelectorFont: vi.fn().mockResolvedValue(true)
}));

const theme = vi.hoisted(() => ({
  current: 'light' as 'light' | 'dark',
  observers: new Set<(theme: 'light' | 'dark') => void>()
}));

vi.mock('../../utils/theme-manager', () => ({
  ThemeManager: {
    getInstance: () => ({
      getCurrentTheme: () => theme.current,
      addObserver: (observer: (theme: 'light' | 'dark') => void) => { theme.observers.add(observer); },
      removeObserver: (observer: (theme: 'light' | 'dark') => void) => { theme.observers.delete(observer); }
    })
  }
}));

describe('PromptSelectorController', () => {
  let field: HTMLTextAreaElement;
  let button: HTMLButtonElement;
  let callbacks: { [K in keyof Required<SelectorCallbacks>]: ReturnType<typeof vi.fn> };
  let controller: PromptSelectorController;

  const shadow = (): ShadowRoot | null => document.getElementById(SELECTOR_HOST_ID)?.shadowRoot ?? null;
  const dialog = (): HTMLElement | null => shadow()?.querySelector<HTMLElement>('[role="dialog"]') ?? null;
  const row = (id: string): HTMLElement | null => shadow()?.querySelector<HTMLElement>(`[data-prompt-id="${id}"]`) ?? null;
  const press = (key: string, target: Element | null = shadow()?.querySelector('[role="listbox"]') ?? null): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, composed: true, cancelable: true });
    target?.dispatchEvent(event);
    return event;
  };
  const pill = (): HTMLElement | null => shadow()?.querySelector<HTMLElement>('[role="status"]') ?? null;
  const undoButton = (): HTMLButtonElement | null => pill()?.querySelector('button') ?? null;
  const sweep = (): HTMLElement | null => shadow()?.querySelector<HTMLElement>('.mpm-sweep') ?? null;
  /** Opens the selector, chooses p1 and waits for the confirmation of its Insertion. */
  const inserted = async (): Promise<void> => {
    await controller.open(field, button);
    await opened();
    row('p1')?.click();
    await vi.waitFor(() => { expect(pill()).not.toBeNull(); });
  };
  const opened = async (): Promise<void> => {
    await vi.waitFor(() => { expect(dialog()).not.toBeNull(); });
  };
  const closed = async (): Promise<void> => {
    await vi.waitFor(() => { expect(dialog()).toBeNull(); });
  };

  beforeEach(() => {
    theme.current = 'light';
    theme.observers.clear();
    field = document.createElement('textarea');
    // The test DOM lays nothing out: the input field gets a place in the window
    field.getBoundingClientRect = () => new DOMRect(100, 400, 500, 60);
    button = document.createElement('button');
    document.body.append(field, button);
    callbacks = {
      loadLibrary: vi.fn().mockResolvedValue(library),
      insert: vi.fn().mockResolvedValue(true),
      restore: vi.fn().mockResolvedValue(true),
      onOpenChange: vi.fn()
    };
    controller = new PromptSelectorController(callbacks as unknown as SelectorCallbacks);
  });

  afterEach(() => {
    controller.destroy();
    document.body.innerHTML = '';
  });

  it('removes a host left in the page by an earlier instance of the content script', () => {
    const stale = document.createElement('div');
    stale.id = SELECTOR_HOST_ID;
    document.body.appendChild(stale);

    const fresh = new PromptSelectorController(callbacks as unknown as SelectorCallbacks);

    expect(document.getElementById(SELECTOR_HOST_ID)).toBeNull();
    fresh.destroy();
  });

  it('renders nothing in the page until it opens', () => {
    expect(document.getElementById(SELECTOR_HOST_ID)).toBeNull();
    expect(controller.isOpen).toBe(false);
  });

  it('opens in a shadow root on body, with its stylesheet inside and none in the page', async () => {
    await controller.open(field, button);
    await opened();

    const host = document.getElementById(SELECTOR_HOST_ID);
    expect(host?.parentElement).toBe(document.body);
    expect(shadow()?.querySelector('style')?.textContent).toContain('.mpm-popover');
    expect(document.head.querySelectorAll('style')).toHaveLength(0);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(controller.isOpen).toBe(true);
    expect(callbacks.onOpenChange).toHaveBeenCalledWith(true, button);
  });

  it('is a dialog with a label, tabs and a listbox that points at its selected row', async () => {
    await controller.open(field, button);
    await opened();

    expect(dialog()?.getAttribute('aria-label')).toBe('Insert a prompt');
    expect(dialog()?.getAttribute('aria-modal')).toBe('true');
    expect(shadow()?.querySelector('[role="tablist"]')).not.toBeNull();
    expect([...(shadow()?.querySelectorAll('[role="tab"]') ?? [])].map((tab) => tab.textContent)).toEqual(['All', 'Pinned', 'Recent', 'Work', 'Home', 'Empty']);
    const listbox = shadow()?.querySelector('[role="listbox"]');
    expect(listbox?.getAttribute('aria-activedescendant')).toBe(row('p2')?.id);
    expect(row('p2')?.getAttribute('aria-selected')).toBe('true');
    expect(row('p3')?.textContent).toContain('2 variables');
  });

  it('keeps the focus in a search field that takes no room until text is typed or composed', async () => {
    await controller.open(field, button);
    await opened();
    const search = shadow()?.querySelector<HTMLInputElement>('input.mpm-search');

    expect(shadow()?.activeElement).toBe(search);
    expect(search?.getAttribute('data-collapsed')).toBe('true');
    expect(search?.getAttribute('aria-activedescendant')).toBe(row('p2')?.id);
    expect(shadow()?.querySelector('h2')?.textContent).toBe('Insert a prompt');

    // An input method starts composing: the field shows before any text is committed
    search?.dispatchEvent(new Event('compositionstart', { bubbles: true }));
    await vi.waitFor(() => { expect(search?.getAttribute('data-collapsed')).toBe('false'); });
    expect(shadow()?.querySelector('h2')).toBeNull();
    // Keys of a composition are the input method's, not the selector's
    const composingKey = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true, cancelable: true, isComposing: true });
    search?.dispatchEvent(composingKey);
    expect(composingKey.defaultPrevented).toBe(false);
    expect(dialog()?.getAttribute('data-closing')).toBe('false');
  });

  // React subscribes to the store after it has moved the focus, and used to do it in a task of its own:
  // a key typed in between found a search field that kept only the last letter (My-Prompt-Manager-gmrk)
  it('keeps every letter typed at once, in order, as its search field takes the focus', async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    const type = (text: string): void => {
      const search = shadow()?.activeElement as HTMLInputElement;
      for (const letter of text) {
        setter?.call(search, search.value + letter);
        search.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      }
    };
    // Before any other task of the page: the letters were waiting for it
    document.addEventListener('focusin', () => { queueMicrotask(() => { type('report'); }); }, { once: true });
    await controller.open(field, button);
    await vi.waitFor(() => { expect(shadow()?.querySelector('.mpm-search')?.getAttribute('data-collapsed')).toBe('false'); });

    expect(shadow()?.querySelector<HTMLInputElement>('.mpm-search')?.value).toBe('report');
    expect([...(shadow()?.querySelectorAll('[role="option"]') ?? [])].map((option) => option.getAttribute('data-prompt-id'))).toEqual(['p4']);
  });

  it('has the focus once it has opened, not in a later task: no key typed as it opens goes to the input field', async () => {
    field.focus();
    await controller.open(field, button);

    expect(shadow()?.activeElement?.className).toBe('mpm-search');
  });

  describe('over a page that reacts as it opens', () => {
    const watchPage = (react: () => void): void => {
      new MutationObserver((_records, observer) => { observer.disconnect(); react(); })
        .observe(document.body, { childList: true, subtree: true, attributeFilter: ['aria-expanded'] });
    };

    beforeEach(() => {
      field.focus();
      callbacks.onOpenChange.mockImplementation((open: boolean) => { button.setAttribute('aria-expanded', String(open)); });
    });

    // Its host stays in the page: the first opening adds it, a later one only turns the button on
    it.each(['enter the page', 'turn the Prompts button on'])('keeps the focus when the page gives it to its own field as it sees the selector %s', async (sees) => {
      if (sees === 'turn the Prompts button on') {
        await controller.open(field, button);
        controller.close();
        await closed();
        expect(document.activeElement).toBe(field);
      }
      const reacted = vi.fn(() => { field.focus(); });
      watchPage(reacted);
      await controller.open(field, button);

      expect(reacted).toHaveBeenCalledOnce();
      expect(shadow()?.activeElement?.className).toBe('mpm-search');
    });

    it('leaves the focus in the input field when the page removes the selector as it sees it enter', async () => {
      watchPage(() => { document.getElementById(SELECTOR_HOST_ID)?.remove(); });
      await controller.open(field, button);

      expect(document.activeElement).toBe(field);
    });

    it('shows nothing when the page closes it as it sees it enter', async () => {
      watchPage(() => { controller.toggle(field, button); });
      await controller.open(field, button);

      expect(dialog()).toBeNull();
      expect(document.activeElement).toBe(field);
      await vi.waitFor(() => { expect(button.getAttribute('aria-expanded')).toBe('false'); });
    });

    it('closes when the page clicks the Prompts button as its field loses the focus', async () => {
      field.addEventListener('blur', () => { controller.toggle(field, button); }, { once: true });
      await controller.open(field, button);

      expect(controller.isOpen).toBe(false);
      await closed();
    });

    it('takes the focus back, once, when the page gives it to its field in a task just after', async () => {
      const reacted = vi.fn(() => { field.focus(); });
      watchPage(() => { setTimeout(reacted, 0); });
      await controller.open(field, button);
      await vi.waitFor(() => { expect(reacted).toHaveBeenCalledOnce(); });
      await vi.waitFor(() => { expect(shadow()?.activeElement?.className).toBe('mpm-search'); });

      field.focus();
      await new Promise((resolve) => { setTimeout(resolve, 50); });
      expect(document.activeElement).toBe(field);
    });

    // The keys that wait are handled before any timer: a letter would go in the page's field (My-Prompt-Manager-wxe4)
    it.each([['a promise', 'microtask'], ['a task', 'task']])('takes the focus back as soon as the script of the page that took it in %s is done', async (_when, moment) => {
      const after: unknown[] = [];
      const reacted = vi.fn(() => {
        field.focus();
        setTimeout(() => { after.push(shadow()?.activeElement?.className); }, 0);
        // Past the page's own microtasks, and before any task
        queueMicrotask(() => { queueMicrotask(() => { after.push(shadow()?.activeElement?.className); }); });
      });
      watchPage(() => { if (moment === 'task') { setTimeout(reacted, 0); } else { void Promise.resolve().then(reacted); } });
      await controller.open(field, button);
      await vi.waitFor(() => { expect(after).toHaveLength(2); });

      expect(after).toEqual(['mpm-search', 'mpm-search']);
    });

    it('takes the focus back again when the page takes it in a promise, then in its next task', async () => {
      const again = vi.fn(() => { field.focus(); });
      watchPage(() => { setTimeout(again, 0); void Promise.resolve().then(() => { field.focus(); }); });
      await controller.open(field, button);
      await vi.waitFor(() => { expect(again).toHaveBeenCalledOnce(); });
      await vi.waitFor(() => { expect(shadow()?.activeElement?.className).toBe('mpm-search'); });
    });

    it('closes for good when the page takes it out as it opens: the next opening shows', async () => {
      watchPage(() => { document.getElementById(SELECTOR_HOST_ID)?.remove(); });
      await controller.open(field, button);

      expect(controller.isOpen).toBe(false);
      expect(button.getAttribute('aria-expanded')).toBe('false');
      controller.toggle(field, button);
      await opened();
    });

    it('leaves the focus in the input field when Escape closes it at once', async () => {
      await controller.open(field, button);
      press('Escape');
      await new Promise((resolve) => { setTimeout(resolve, 50); });
      expect(document.activeElement).toBe(field);
    });
  });

  describe('opened by a //, with the letters typed since', () => {
    const search = (): HTMLInputElement | null => shadow()?.querySelector<HTMLInputElement>('.mpm-search') ?? null;
    /** Past the task in which the page can still react to the opening */
    const pageIsDone = () => new Promise((resolve) => { setTimeout(resolve, 10); });

    beforeEach(() => {
      field.value = 'Draft ';
      field.focus();
      field.setSelectionRange(6, 6);
    });

    it('opens on their search, read as it shows, its caret after them', async () => {
      let letters = 're';
      const opening = controller.open(field, null, null, () => letters);
      letters = 'report';

      await opening;
      expect([search()?.value, search()?.selectionStart, shadow()?.activeElement === search()]).toEqual(['report', 6, true]);
      expect([...(shadow()?.querySelectorAll('[role="option"]') ?? [])].map((option) => option.getAttribute('data-prompt-id'))).toEqual(['p4']);
      expect(field.value).toBe('Draft ');
    });

    it('leaves them to who holds them when it is closed while it loads, or cannot load', async () => {
      const takeTyped = vi.fn(() => 'su');
      const opening = controller.open(field, null, null, takeTyped);
      controller.close();
      await opening;

      callbacks.loadLibrary.mockRejectedValueOnce(new Error('storage down'));
      await controller.open(field, null, null, takeTyped);
      expect(takeTyped).not.toHaveBeenCalled();
      expect(field.value).toBe('Draft ');
    });

    describe('the page moving the user to another field', () => {
      const other = document.createElement('input');
      other.type = 'password';
      const heard = vi.fn();
      for (const type of ['blur', 'focusout', 'change']) { other.addEventListener(type, heard); }
      beforeEach(() => {
        document.body.append(other);
        heard.mockClear();
      });
      afterEach(() => { other.remove(); });
      /** Opens as `open` does, the page doing `meanwhile` before the Library is read */
      const openedAfter = async (open: () => Promise<void>, meanwhile: () => void): Promise<void> => {
        let read: () => void = () => { /* set below */ };
        callbacks.loadLibrary.mockReturnValueOnce(new Promise((resolve) => { read = () => { resolve(library); }; }));
        const opening = open();
        meanwhile();
        read();
        await opening;
      };

      it('while it loads: it stays closed, that field hears nothing, and the letters are left to who holds them', async () => {
        const takeTyped = vi.fn(() => 'su');
        await openedAfter(() => controller.open(field, button, null, takeTyped), () => { other.focus(); });

        expect([controller.isOpen, document.getElementById(SELECTOR_HOST_ID), document.activeElement === other]).toEqual([false, null, true]);
        expect(heard).not.toHaveBeenCalled();
        expect(takeTyped).not.toHaveBeenCalled();
        expect(callbacks.onOpenChange).not.toHaveBeenCalled();

        // The next // opens
        field.focus();
        await controller.open(field, button, null, takeTyped);
        expect(search()?.value).toBe('su');
      });

      it('while it loads, and giving the focus back: it opens', async () => {
        await openedAfter(() => controller.open(field, button, null, () => 'su'), () => { other.focus(); field.focus(); });
        expect([search()?.value, shadow()?.activeElement === search()]).toEqual(['su', true]);
      });

      it('to the one in the place of the field typed in: it opens there; to a password beside it, it does not', async () => {
        const next = document.body.appendChild(document.createElement('textarea'));
        for (const [focused, opens] of [[other, false], [next, true]] as const) {
          const old = document.body.appendChild(document.createElement('textarea'));
          await openedAfter(() => controller.open(old, button, () => ({ field: next, point: null }), () => ''), () => { old.remove(); focused.focus(); });
          expect(controller.isOpen).toBe(opens);
        }
        next.remove();
      });

      it('as it enters the page: it closes, takes no focus, and its letters wait for the user to be back', async () => {
        field.value = 'Hi ';
        field.setSelectionRange(3, 3);
        callbacks.onOpenChange.mockImplementationOnce(() => { other.focus(); });
        await controller.open(field, button, null, () => 'su');

        expect([controller.isOpen, document.activeElement === other, field.value]).toEqual([false, true, 'Hi ']);
        expect(heard).not.toHaveBeenCalled();
        field.focus();
        expect(field.value).toBe('Hi su');
      });

      it('once it has entered, then closing it: that field keeps the focus', async () => {
        await controller.open(field, button, null, () => 'su');
        const draft = field.value;
        other.focus();
        controller.close();

        expect([document.activeElement === other, field.value]).toEqual([true, draft]);
        expect(heard).not.toHaveBeenCalled();
        field.focus();
        expect(field.value).toBe(`${draft}su`);
      });

      it('as it enters the page, and the first field gone: its letters are gone with it', async () => {
        const draft = field.value;
        callbacks.onOpenChange.mockImplementationOnce(() => { other.focus(); });
        await controller.open(field, button, null, () => 'su');
        field.remove();
        button.focus();
        document.body.append(field);
        field.focus();
        expect(field.value).toBe(draft);
      });

      // Not a field: the user did not press it to close the selector either
      it.each([
        ['takes the selector out', () => { document.getElementById(SELECTOR_HOST_ID)?.remove(); }],
        ['closes the selector', () => { controller.close(); }],
      ])('to a button, as it %s, just entered: the button keeps the focus, and the letters wait', async (_what, close) => {
        const draft = field.value;
        const signIn = document.body.appendChild(document.createElement('button'));
        await controller.open(field, button, null, () => 'su');
        signIn.focus();
        close();
        await Promise.resolve();

        expect([controller.isOpen, document.activeElement === signIn, field.value]).toEqual([false, true, draft]);
        field.focus();
        expect(field.value).toBe(`${draft}su`);
      });

      it('once it is open for good, then closing it: its field has the focus back from a button, not from another field', async () => {
        const signIn = document.body.appendChild(document.createElement('button'));
        const draft = field.value;
        for (const [moved, focused] of [[signIn, field], [other, other]]) {
          await controller.open(field, button, null, () => 'su');
          await pageIsDone();
          moved.focus();
          controller.close();
          expect([document.activeElement === focused, field.value]).toEqual([true, draft]);
          await closed();
        }
      });

      describe('inside the editor itself, or making a password of the field', () => {
        const text = document.createElement('input');
        const editor = document.createElement('div');
        const inner = document.createElement('input');
        beforeEach(() => {
          text.type = 'text';
          text.value = '';
          inner.type = 'password';
          editor.contentEditable = 'true';
          editor.tabIndex = 0;
          editor.innerHTML = '<p>Hi </p>';
          editor.append(inner);
          document.body.append(text, editor);
        });
        afterEach(() => {
          text.remove();
          editor.remove();
        });
        const places = [
          ['a password in the editor', editor, inner, () => { inner.focus(); }],
          ['a password in the editor, which the page locks', editor, inner, () => { editor.contentEditable = 'false'; inner.focus(); }],
          ['the field, a password now', text, text, () => { text.type = 'password'; }],
        ] as const;

        it.each(places)('%s: while it loads, it stays closed, and takes neither the focus nor the letters', async (_what, target, place, move) => {
          const takeTyped = vi.fn(() => 'su');
          target.focus();
          await openedAfter(() => controller.open(target, button, null, takeTyped), move);
          expect([controller.isOpen, document.activeElement === place, takeTyped.mock.calls.length]).toEqual([false, true, 0]);
        });

        it.each(places)('%s: as it enters, it closes, and the letters are not typed there', async (_what, target, place, move) => {
          target.focus();
          callbacks.onOpenChange.mockImplementationOnce(() => { move(); place.focus(); });
          await controller.open(target, button, null, () => 'su');
          await pageIsDone();
          expect([controller.isOpen, document.activeElement === place, place.value]).toEqual([false, true, '']);
        });

        it.each(places)('%s: once it has entered, that field keeps the focus, should the page close it too', async (_what, target, place, move) => {
          for (const close of [() => { /* not closed */ }, () => { controller.close(); }]) {
            target.focus();
            await controller.open(target, button, null, () => 'su');
            move();
            place.focus();
            close();
            expect(document.activeElement).toBe(place);
            await pageIsDone();
            expect([document.activeElement === place, place.value]).toEqual([true, '']);
            controller.destroy();
            text.type = 'text';
          }
        });

        it('a password in the editor, as the page then closes it: the password keeps the focus, and the letters wait for the editor', async () => {
          editor.focus();
          await controller.open(editor, button, null, () => 'su');
          inner.focus();
          controller.close();
          expect([document.activeElement === inner, inner.value, editor.textContent]).toEqual([true, '', 'Hi ']);
          editor.focus();
          expect([inner.value, editor.textContent]).toEqual(['', 'Hi su']);
        });

        // Opened from the Prompts button on a field that takes no Prompt: the next Enter would send its form
        it('a password the page gives the focus to as it closes does not keep it: the Prompts button has it', async () => {
          text.type = 'password';
          document.body.append(button);
          button.focus();
          await controller.open(text, button);
          await pageIsDone();
          text.focus();
          controller.close();
          expect(document.activeElement).toBe(button);
        });

        it('nor does it as the page gives it the focus while the selector opens: the search has it back', async () => {
          text.type = 'password';
          document.body.append(button);
          button.focus();
          await controller.open(text, button);
          text.focus();
          await pageIsDone();
          expect(shadow()?.activeElement).toBe(search());
        });
      });

      it('the Prompts button opens it as before', async () => {
        await openedAfter(() => controller.open(field, button), () => { other.focus(); });
        expect(shadow()?.activeElement).toBe(search());
      });

      describe('the letters of a // waiting for them to be back', () => {
        beforeEach(() => {
          field.value = 'Hi there';
          field.setSelectionRange(3, 3);
          other.focus();
          controller.waiting.type('su ', () => ({ field, point: { start: 3, end: 3 } }));
          // The browser's editing command, which the test DOM lacks
          document.execCommand = (_command, _showsUi, text = '') => {
            const { selectionStart: at, value } = field;
            field.value = `${value.slice(0, at)}${text}${value.slice(at)}`;
            field.setSelectionRange(at + text.length, at + text.length);
            field.dispatchEvent(new InputEvent('input', { bubbles: true }));
            return true;
          };
        });
        afterEach(() => { delete (document as Partial<Document>).execCommand; });

        it('the Prompts button opens it, the letters in the field, and a Prompt goes after them', async () => {
          // An editor that draws its text again, and puts its caret back, once it has them
          field.addEventListener('input', () => {
            field.setSelectionRange(0, 0);
            queueMicrotask(() => { field.setSelectionRange(6, 6); });
          }, { once: true });
          let into: unknown;
          callbacks.insert.mockImplementationOnce((_prompt, _content, target: HTMLTextAreaElement) => {
            into = [target.value, target.selectionStart, target.selectionEnd];
            return Promise.resolve(true);
          });
          await controller.open(field, button);
          expect([field.value, shadow()?.activeElement === search(), controller.isOpen]).toEqual(['Hi su there', true, true]);
          await opened();
          row('p1')?.click();
          await vi.waitFor(() => { expect(pill()).not.toBeNull(); });
          expect(into).toEqual(['Hi su there', 6, 6]);
        });

        it('closed with no Prompt, it leaves the caret after them', async () => {
          await controller.open(field, button);
          controller.close();
          expect([document.activeElement === field, field.value, field.selectionStart]).toEqual([true, 'Hi su there', 6]);
        });

        it.each([
          ['a second press on the Prompts button', () => { controller.toggle(field, button); }],
          ['the site turned off', () => { controller.destroy(); }],
        ])('an opening that %s cancels as it loads takes the focus from nobody', async (_what, cancel) => {
          await openedAfter(() => { controller.toggle(field, button); return Promise.resolve(); }, cancel);
          await Promise.resolve();
          await pageIsDone();
          expect([document.activeElement === other, field.value, controller.isOpen]).toEqual([true, 'Hi there', false]);
        });

        it('destroyed, it forgets them', () => {
          controller.destroy();
          field.focus();
          expect(field.value).toBe('Hi there');
        });
      });
    });

    it('leaves the page an Enter that waits after a click of the user, which closed it', async () => {
      field.value = '';
      await controller.open(field, button, null, () => 're');
      const click = new Event('pointerdown', { bubbles: true, composed: true });
      Object.defineProperty(click, 'isTrusted', { value: true });
      document.body.dispatchEvent(click);
      expect([controller.isOpen, field.value]).toEqual([false, 're']);
      expect(enterPressed(5, field)).toBe(true);
    });

    it.each([
      ['presses the Prompts button', () => { controller.toggle(field, button); }],
      ['presses the Prompts button, which has the focus then', () => { button.focus(); controller.toggle(field, button); }],
      ['takes the selector out', () => { document.getElementById(SELECTOR_HOST_ID)?.remove(); }],
      ['presses elsewhere', () => { document.body.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true })); }],
      ['has the site turned off', () => { controller.destroy(); }],
    ])('gives them to the input field when the page %s as it opens', async (_what, close) => {
      callbacks.onOpenChange.mockImplementationOnce(() => { queueMicrotask(close); });

      await controller.open(field, button, null, () => 'su');

      expect(field.value).toBe('Draft su');
      expect(controller.isOpen).toBe(false);
      await pageIsDone();
      await closed();
      expect(field.value).toBe('Draft su');
    });

    it('gives them to the input field as soon as the page has taken the selector out, not in a later task', async () => {
      await controller.open(field, button, null, () => 'su');
      document.getElementById(SELECTOR_HOST_ID)?.remove();
      await Promise.resolve();
      expect(field.value).toBe('Draft su');
    });

    /** An Enter pressed `ago` ms ago that Chrome handles now, in `target`. Returns whether the page has it */
    const enterPressed = (ago: number, target: HTMLElement): boolean => {
      const event = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, composed: true, cancelable: true });
      Object.defineProperties(event, { isTrusted: { value: true }, timeStamp: { value: performance.now() - ago } });
      return target.dispatchEvent(event);
    };

    it.each([
      ['presses the Prompts button', () => { controller.toggle(field, button); }],
      ['takes the selector out', () => { document.getElementById(SELECTOR_HOST_ID)?.remove(); }],
      ['has the site turned off', () => { controller.destroy(); }],
    ])('keeps the Enter that waits from the page when it %s as it opens, not the next one', async (_what, close) => {
      await controller.open(field, button, null, () => '');
      close();
      await Promise.resolve();
      expect(controller.isOpen).toBe(false);

      const other = document.body.appendChild(document.createElement('input'));
      expect([enterPressed(1000, other), enterPressed(1000, field), enterPressed(-1000, field)]).toEqual([true, false, true]);
      other.remove();
    });

    it('leaves the page the Enter that waits when the user has closed it, or the page later', async () => {
      await controller.open(field, button, null, () => '');
      press('Escape');
      expect([controller.isOpen, enterPressed(1000, field)]).toEqual([false, true]);
      await closed();

      await controller.open(field, button, null, () => '');
      await pageIsDone();
      controller.toggle(field, button);
      expect([controller.isOpen, enterPressed(1000, field)]).toEqual([false, true]);
    });

    it('gives the input field what the search holds by then, letters typed in it included', async () => {
      await controller.open(field, button, null, () => 'su');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(search(), 'sum');
      search()?.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      controller.toggle(field, button);

      expect(field.value).toBe('Draft sum');
    });

    it('closed by the user, or later, the search goes with it', async () => {
      await controller.open(field, button, null, () => 'su');
      press('Escape');
      press('Escape');
      expect([controller.isOpen, field.value]).toEqual([false, 'Draft ']);
      await closed();

      await controller.open(field, button, null, () => 'su');
      await pageIsDone();
      controller.toggle(field, button);
      await closed();
      expect(field.value).toBe('Draft ');
    });

    it('inserts the Prompt chosen at once in place of nothing: the letters were its search', async () => {
      await controller.open(field, button, null, () => 'report');
      press('Enter');
      await vi.waitFor(() => { expect(callbacks.insert).toHaveBeenCalledOnce(); });
      expect(field.value).toBe('Draft ');
    });
  });

  it('follows the extension theme, when it opens and when the theme changes', async () => {
    theme.current = 'dark';
    await controller.open(field, button);
    await opened();
    const host = document.getElementById(SELECTOR_HOST_ID);

    expect(host?.getAttribute('data-theme')).toBe('dark');
    for (const observer of theme.observers) {
      observer('light');
    }
    expect(host?.getAttribute('data-theme')).toBe('light');
  });

  it('keeps the keys typed in the selector from the page, and handles them', async () => {
    const reachedPage = vi.fn();
    document.addEventListener('keydown', reachedPage);
    await controller.open(field, button);
    await opened();

    const down = press('ArrowDown');
    await vi.waitFor(() => { expect(row('p5')?.getAttribute('aria-selected')).toBe('true'); });
    const enter = press('Enter');

    expect(down.defaultPrevented).toBe(true);
    expect(enter.defaultPrevented).toBe(true);
    expect(reachedPage).not.toHaveBeenCalled();
    document.removeEventListener('keydown', reachedPage);
  });

  it('inserts the chosen Prompt as saved, once the selector has closed', async () => {
    await controller.open(field, button);
    await opened();

    row('p1')?.click();
    expect(callbacks.insert).not.toHaveBeenCalled();
    await vi.waitFor(() => { expect(dialog()?.getAttribute('data-closing')).toBe('true'); });

    await closed();
    expect(callbacks.insert).toHaveBeenCalledWith(library.prompts[0], 'Content p1', field, { bearers: 1, rank: 0, createdAt: 1 });
    expect(callbacks.onOpenChange).toHaveBeenLastCalledWith(false, button);
    expect(controller.isOpen).toBe(false);
  });

  it('fills the Variables in: an empty one stays as written, one written twice is filled twice', async () => {
    await controller.open(field, button);
    await opened();
    row('p3')?.click();
    await vi.waitFor(() => { expect(shadow()?.querySelector('.mpm-fill')).not.toBeNull(); });

    const inputs = [...(shadow()?.querySelectorAll<HTMLInputElement>('input.mpm-variable') ?? [])];
    expect(inputs.map((input) => input.getAttribute('aria-label'))).toEqual(['name', 'topic', 'name']);
    expect(inputs.map((input) => input.placeholder)).toEqual(['name', 'topic', 'name']);
    expect(dialog()?.getAttribute('aria-label')).toBe('Fill in the variables of Title p3');

    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(inputs[0], 'Ada');
    inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
    await vi.waitFor(() => { expect(inputs[2].value).toBe('Ada'); });
    expect(inputs[0].style.width).toBe('5ch');
    expect(inputs[1].style.width).toBe('6ch');

    press('Enter', inputs[0]);
    await closed();
    expect(callbacks.insert).toHaveBeenCalledWith(library.prompts[2], 'Dear Ada, about {{topic}}. Bye Ada', field, { bearers: 1, rank: 0, createdAt: 1 });
  });

  it('Escape in the variables step goes back to the list; Escape there closes and gives the focus back', async () => {
    await controller.open(field, button);
    await opened();
    row('p3')?.click();
    await vi.waitFor(() => { expect(shadow()?.querySelector('.mpm-fill')).not.toBeNull(); });

    press('Escape', shadow()?.querySelector('input.mpm-variable') ?? null);
    await vi.waitFor(() => { expect(shadow()?.querySelector('[role="listbox"]')).not.toBeNull(); });
    expect(row('p3')?.getAttribute('aria-selected')).toBe('true');

    press('Escape');
    await closed();
    expect(callbacks.insert).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(field);
  });

  // The closing animation runs 180 ms (My-Prompt-Manager-kedx)
  describe('while the closing animation runs', () => {
    const CLOSING_OVER_MS = 250;
    const wait = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

    beforeEach(async () => {
      field.value = 'My draft';
      field.focus();
      field.setSelectionRange(3, 3);
      await controller.open(field, button);
      await opened();
      expect(document.activeElement).toBe(document.getElementById(SELECTOR_HOST_ID));
    });

    it('closed with nothing to insert, the input field has the focus back at once, with its caret, and keeps what is typed there', async () => {
      press('Escape');
      expect(document.activeElement).toBe(field);
      expect([field.selectionStart, field.selectionEnd]).toEqual([3, 3]);
      expect(controller.isOpen).toBe(false);

      // Typed before the selector has left: neither the text nor the caret after it is touched since
      field.value = 'My new draft';
      field.setSelectionRange(7, 7);
      const focus = vi.spyOn(field, 'focus');
      controller.close();
      await closed();
      expect(field.value).toBe('My new draft');
      expect([field.selectionStart, field.selectionEnd]).toEqual([7, 7]);
      expect(focus).not.toHaveBeenCalled();
      expect(callbacks.onOpenChange).toHaveBeenLastCalledWith(false, button);
    });

    it('opened again, the new selector stays: the end of the first closing does not take it', async () => {
      press('Escape');
      // Rendered first, as between two keys of a user: opened again before React sees it close, the
      // selector is the same one to React, and its search field does not take the focus again
      await vi.waitFor(() => { expect(dialog()?.getAttribute('data-closing')).toBe('true'); }, { interval: 5 });
      await controller.open(field, button);
      await opened();
      await wait(CLOSING_OVER_MS);

      expect(dialog()?.getAttribute('data-closing')).toBe('false');
      expect(controller.isOpen).toBe(true);
      expect(shadow()?.activeElement).toBe(shadow()?.querySelector('input.mpm-search'));
    });

    it('with a Prompt to insert it is still open, and the focus waits for the Prompt', async () => {
      press('Enter');
      expect(dialog()).not.toBeNull();
      expect(controller.isOpen).toBe(true);
      expect(document.activeElement).not.toBe(field);

      await closed();
      expect(callbacks.insert).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => { expect(document.activeElement).toBe(field); });
    });

    // The default action of a mousedown moves the focus: to what is pressed, or to nothing
    const pressed = (target: Element | null | undefined): boolean => {
      const event = new MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true });
      target?.dispatchEvent(event);
      return event.defaultPrevented;
    };

    it('a press on the popover that leaves takes the focus from nothing; one on the open popover does', async () => {
      const parts = (): Element[] => [...(dialog()?.querySelectorAll('h2, .mpm-search, .mpm-close, [role="tab"], .mpm-row, .mpm-footer') ?? [])];
      expect(parts().length).toBeGreaterThan(5);
      expect(parts().map(pressed)).toEqual(parts().map(() => false));

      press('Escape');
      expect(parts().map(pressed)).toEqual(parts().map(() => true));
      await closed();

      await controller.open(field, button);
      await opened();
      expect(parts().map(pressed)).toEqual(parts().map(() => false));
    });

    it('a press on it while it leaves with a Prompt to insert, or on the page, keeps its default', async () => {
      press('Enter');
      expect(pressed(dialog()?.querySelector('h2'))).toBe(false);
      await closed();
      await vi.waitFor(() => { expect(pill()).not.toBeNull(); });
      expect(pressed(undoButton())).toBe(false);

      await controller.open(field, button);
      await opened();
      press('Escape');
      expect(pressed(button)).toBe(false);
    });

    it('a click on it while it leaves changes nothing: no Prompt inserted, and the focus stays in the input field', async () => {
      press('Escape');
      for (const part of [...(dialog()?.querySelectorAll<HTMLElement>('.mpm-close, [role="tab"], .mpm-row') ?? [])]) {
        part.click();
        expect(document.activeElement).toBe(field);
      }
      await closed();
      await wait(CLOSING_OVER_MS);
      expect(callbacks.insert).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(field);
    });
  });

  it('toggle closes an open selector: a second click on the Prompts button', async () => {
    controller.toggle(field, button);
    await opened();

    controller.toggle(field, button);
    await closed();
    expect(callbacks.insert).not.toHaveBeenCalled();
  });

  it('closes on a click outside, but not on the Prompts button, and leaves the focus where the user put it', async () => {
    const elsewhere = document.createElement('input');
    document.body.appendChild(elsewhere);
    await controller.open(field, button);
    await opened();

    button.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    dialog()?.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    expect(dialog()?.getAttribute('data-closing')).toBe('false');

    elsewhere.focus();
    elsewhere.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    await closed();
    expect(document.activeElement).toBe(elsewhere);
  });

  it('takes the button that replaces its trigger: it says open, is not outside, and closes on a second click', async () => {
    await controller.open(field, button);
    await opened();
    const replacement = document.createElement('button');
    document.body.appendChild(replacement);
    button.remove();

    controller.setTrigger(replacement);
    expect(callbacks.onOpenChange).toHaveBeenLastCalledWith(true, replacement);

    // A press on the new button is not a click outside: the selector stays for toggle to close it
    replacement.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    expect(dialog()?.getAttribute('data-closing')).toBe('false');
    controller.toggle(field, replacement);
    await closed();
    expect(callbacks.onOpenChange).toHaveBeenLastCalledWith(false, replacement);
  });

  it('opens with the button that replaced its trigger while it was still loading', async () => {
    const loaded: { resolve?: (value: typeof library) => void } = {};
    callbacks.loadLibrary.mockReturnValueOnce(new Promise((resolve) => { loaded.resolve = resolve; }));
    const replacement = document.createElement('button');
    document.body.appendChild(replacement);

    const opening = controller.open(field, button);
    button.remove();
    controller.setTrigger(replacement);
    loaded.resolve?.(library);
    await opening;
    await opened();

    expect(callbacks.onOpenChange).toHaveBeenLastCalledWith(true, replacement);
    // The new button is the trigger: a press on it is not a click outside
    replacement.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
    expect(dialog()?.getAttribute('data-closing')).toBe('false');
  });

  it('inserts nothing when it is destroyed while it closes with an Insertion pending', async () => {
    await controller.open(field, button);
    await opened();
    row('p1')?.click();

    controller.destroy();
    await new Promise((resolve) => setTimeout(resolve, 250));

    expect(callbacks.insert).not.toHaveBeenCalled();
  });

  it('closes without inserting when the Platform removes the input field', async () => {
    await controller.open(field, button);
    await opened();

    field.remove();
    await closed();
    expect(callbacks.insert).not.toHaveBeenCalled();
    expect(callbacks.onOpenChange).toHaveBeenLastCalledWith(false, button);
  });

  it('does not insert when the input field is removed while the selector closes', async () => {
    await controller.open(field, button);
    await opened();

    row('p1')?.click();
    field.remove();
    await closed();
    expect(callbacks.insert).not.toHaveBeenCalled();
    // The user is told: the Prompt went nowhere, and there is nothing to undo
    await vi.waitFor(() => { expect(pill()?.textContent).toBe("Couldn't insert “Title p1”"); });
    expect(undoButton()).toBeNull();
    expect(sweep()).toBeNull();
  });

  it('drops an opening that was closed before its Library had loaded', async () => {
    const loaded: { resolve?: (value: typeof library) => void } = {};
    callbacks.loadLibrary.mockReturnValue(new Promise((resolve) => { loaded.resolve = resolve; }));

    const opening = controller.open(field, button);
    controller.close();
    loaded.resolve?.(library);
    await opening;

    expect(dialog()).toBeNull();
    expect(controller.isOpen).toBe(false);
  });

  it('a second click while the first opening is still loading cancels it, and a third opens', async () => {
    const loaded: { resolve?: (value: typeof library) => void } = {};
    callbacks.loadLibrary.mockReturnValueOnce(new Promise((resolve) => { loaded.resolve = resolve; }));

    controller.toggle(field, button);
    controller.toggle(field, button);
    loaded.resolve?.(library);
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(dialog()).toBeNull();
    expect(controller.isOpen).toBe(false);
    expect(callbacks.loadLibrary).toHaveBeenCalledTimes(1);

    controller.toggle(field, button);
    await opened();
  });

  it('an opening destroyed while it loads does not swallow the next click', async () => {
    callbacks.loadLibrary.mockReturnValueOnce(new Promise(() => { /* never resolves */ }));
    controller.toggle(field, button);

    // The site is disabled, then enabled again: the same controller is used
    controller.destroy();
    controller.toggle(field, button);

    await opened();
  });

  it('an opening that fails late leaves a later, healthy selector open', async () => {
    const first: { reject?: (reason: Error) => void } = {};
    callbacks.loadLibrary.mockReturnValueOnce(new Promise((_resolve, reject) => { first.reject = reject; }));

    controller.toggle(field, button);
    controller.toggle(field, button);
    controller.toggle(field, button);
    await opened();

    first.reject?.(new Error('storage down'));
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(dialog()?.getAttribute('data-closing')).toBe('false');
    expect(controller.isOpen).toBe(true);
  });

  it('opens on All again after a tab was shown', async () => {
    await controller.open(field, button);
    await opened();
    press('ArrowRight');
    await vi.waitFor(() => { expect(shadow()?.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('Pinned'); });

    controller.close();
    await closed();
    await controller.open(field, button);
    await opened();
    expect(shadow()?.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe('All');
  });

  it('reads the Library again at each opening', async () => {
    await controller.open(field, button);
    await opened();
    controller.close();
    await closed();
    await controller.open(field, button);
    await opened();

    expect(callbacks.loadLibrary).toHaveBeenCalledTimes(2);
  });

  it('says so when the Library is empty', async () => {
    callbacks.loadLibrary.mockResolvedValue({ prompts: [], categories: [] });
    await controller.open(field, button);
    await opened();

    expect(dialog()?.textContent).toContain('No prompts yet. Add some in the extension popup!');
  });

  it('destroy removes the host and the theme observer', async () => {
    await controller.open(field, button);
    await opened();

    controller.destroy();

    expect(document.getElementById(SELECTOR_HOST_ID)).toBeNull();
    expect(theme.observers.size).toBe(0);
    expect(controller.isOpen).toBe(false);
  });

  it('survives a Library that fails to load', async () => {
    callbacks.loadLibrary.mockRejectedValue(new Error('storage down'));

    await expect(controller.open(field, button)).resolves.toBeUndefined();
    expect(controller.isOpen).toBe(false);
  });

  describe('where the Prompt goes', () => {
    let editor: HTMLElement;

    beforeEach(() => {
      editor = document.createElement('div');
      editor.setAttribute('contenteditable', 'true');
      editor.textContent = 'before after';
      editor.getBoundingClientRect = () => new DOMRect(100, 400, 500, 60);
      document.body.append(editor);
    });

    /** The selection of the page, when it is in the editor. */
    const selectionInEditor = (): { start: number; end: number } | null => {
      const selection = document.getSelection();
      const range = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
      return range && editor.contains(range.startContainer) ? { start: range.startOffset, end: range.endOffset } : null;
    };

    it('hands the editor over with the selection it had when the selector opened', async () => {
      const text = editor.firstChild as Text;
      document.getSelection()?.setBaseAndExtent(text, 7, text, 12);
      let atInsertion: { start: number; end: number } | null = null;
      callbacks.insert.mockImplementation(() => {
        atInsertion = selectionInEditor();
        return Promise.resolve(true);
      });

      await controller.open(editor, button);
      await opened();
      // The focus is in the selector by now: the page's selection has left the editor
      document.getSelection()?.removeAllRanges();
      row('p1')?.click();
      await vi.waitFor(() => { expect(pill()).not.toBeNull(); });

      expect(atInsertion).toEqual({ start: 7, end: 12 });
    });

    it('gives the caret back with the focus when the selector closes without an Insertion', async () => {
      const text = editor.firstChild as Text;
      document.getSelection()?.collapse(text, 7);

      await controller.open(editor, button);
      await opened();
      // The focus is in the selector by now: the page's selection has left the editor
      document.getSelection()?.removeAllRanges();
      press('Escape');
      await closed();

      expect(selectionInEditor()).toEqual({ start: 7, end: 7 });
      expect(callbacks.insert).not.toHaveBeenCalled();
    });

    it('leaves the caret where the Platform put it, right after the Prompt', async () => {
      field.value = 'before after';
      field.focus();
      field.setSelectionRange(7, 7);
      callbacks.insert.mockImplementation((_prompt: unknown, content: string) => {
        const caret = field.selectionStart;
        field.value = field.value.slice(0, caret) + content + field.value.slice(field.selectionEnd);
        field.setSelectionRange(caret + content.length, caret + content.length);
        return Promise.resolve(true);
      });

      await inserted();

      expect(field.value).toBe('before Content p1after');
      expect(document.activeElement).toBe(field);
      expect([field.selectionStart, field.selectionEnd]).toEqual([17, 17]);
    });

    it('puts the caret at the end of an editor the Insertion left without one', async () => {
      callbacks.insert.mockImplementation((_prompt: unknown, content: string) => {
        editor.textContent = content;
        document.getSelection()?.removeAllRanges();
        return Promise.resolve(true);
      });

      await controller.open(editor, button);
      await opened();
      row('p1')?.click();
      await vi.waitFor(() => { expect(pill()).not.toBeNull(); });

      expect(selectionInEditor()).toEqual({ start: 1, end: 1 });
    });

    it('a textarea the user was never in takes the Prompt after what it holds', async () => {
      // A draft the Platform put back: the caret of a field nobody was in reads as its start
      const restored = document.createElement('textarea');
      restored.getBoundingClientRect = () => new DOMRect(100, 400, 500, 60);
      document.body.append(restored);
      restored.value = 'draft';
      restored.setSelectionRange(0, 0);
      let atInsertion: number | null = null;
      callbacks.insert.mockImplementation(() => {
        atInsertion = restored.selectionStart;
        return Promise.resolve(true);
      });

      await controller.open(restored, button);
      await opened();
      row('p1')?.click();
      await vi.waitFor(() => { expect(pill()).not.toBeNull(); });

      expect(atInsertion).toBe(5);
    });

    it('a textarea the user put the caret at the start of takes the Prompt there', async () => {
      field.value = 'draft';
      field.focus();
      field.setSelectionRange(0, 0);
      let atInsertion: number | null = null;
      callbacks.insert.mockImplementation(() => {
        atInsertion = field.selectionStart;
        return Promise.resolve(true);
      });

      await inserted();

      expect(atInsertion).toBe(0);
    });

    describe('the fields the user was in, noted while it follows the focus (My-Prompt-Manager-9rq3)', () => {
      /** Puts the caret at the start of the field's draft, then takes the focus to the Prompts button */
      const leaveAtStart = (): void => {
        field.value = 'draft';
        field.focus();
        field.setSelectionRange(0, 0);
        button.focus();
      };
      /** Where in the field the Prompt chosen from `selector` goes */
      const insertedAt = async (selector: PromptSelectorController): Promise<number | null> => {
        let at: number | null = null;
        callbacks.insert.mockImplementation(() => {
          at = field.selectionStart;
          return Promise.resolve(true);
        });
        await selector.open(field, button);
        await opened();
        row('p1')?.click();
        await vi.waitFor(() => { expect(pill()).not.toBeNull(); });
        return at;
      };

      it('a textarea the user left with the caret at its start takes the Prompt there', async () => {
        controller.followFocus();
        leaveAtStart();

        expect(await insertedAt(controller)).toBe(0);
      });

      it('the field that has the focus when it starts following counts as one the user was in', async () => {
        field.value = 'draft';
        field.focus();
        field.setSelectionRange(0, 0);
        controller.followFocus();
        button.focus();

        expect(await insertedAt(controller)).toBe(0);
      });

      it('has no listener of the focus until it follows it: the injector of a site turned off never asks it to', async () => {
        const addListener = vi.spyOn(document, 'addEventListener');
        const idle = new PromptSelectorController(callbacks as unknown as SelectorCallbacks);
        const types = addListener.mock.calls.map(([type]) => type);
        addListener.mockRestore();
        leaveAtStart();

        expect(types).toEqual([]);
        // A caret at the start of a field it did not see the user in is no caret of theirs
        expect(await insertedAt(idle)).toBe(5);
        idle.destroy();
      });

      it('destroyed, it stops following the focus: a field the user goes in meanwhile is not noted', async () => {
        controller.followFocus();
        const removeListener = vi.spyOn(document, 'removeEventListener');
        controller.destroy();
        const removed = removeListener.mock.calls.map(([type, , options]) => [type, options]);
        removeListener.mockRestore();
        // In the field while it is destroyed, then followed again with the focus elsewhere
        leaveAtStart();
        controller.followFocus();

        expect(removed).toContainEqual(['focusin', true]);
        expect(await insertedAt(controller)).toBe(5);
      });

      it('destroyed then followed again, as the injector starts over on an in-page navigation, it still knows the fields the user was in', async () => {
        controller.followFocus();
        leaveAtStart();
        controller.destroy();
        controller.followFocus();

        expect(await insertedAt(controller)).toBe(0);
      });

      it('forgetFocus forgets the fields the user was in, as the injector does when the site is turned off', async () => {
        controller.followFocus();
        leaveAtStart();
        controller.destroy();
        controller.forgetFocus();
        controller.followFocus();

        expect(await insertedAt(controller)).toBe(5);
      });
    });
  });

  // My-Prompt-Manager-zhye: a Send button picked on a Custom site took the keyboard back after a
  // refused Insertion or Escape, and the next Enter or Space pressed it, which sent the page's form
  describe('where the keyboard goes once the selector has closed', () => {
    /** `element` in the page, with a place in the window. */
    const placed = <T extends HTMLElement>(element: T): T => {
      element.getBoundingClientRect = () => new DOMRect(100, 400, 500, 60);
      document.body.append(element);
      return element;
    };
    const input = (type: string, value = '') => (): HTMLElement => {
      const made = document.createElement('input');
      made.type = type;
      made.value = value;
      return placed(made);
    };
    const textarea = ({ disabled = false, readOnly = false } = {}) => (): HTMLElement => {
      const made = document.createElement('textarea');
      made.disabled = disabled;
      made.readOnly = readOnly;
      return placed(made);
    };
    const element = (tag: string, attributes: Record<string, string> = {}) => (): HTMLElement => {
      const made = document.createElement(tag);
      for (const [name, value] of Object.entries(attributes)) {
        made.setAttribute(name, value);
      }
      made.textContent = 'Send';
      return placed(made);
    };

    const TEXT_FIELDS: [string, () => HTMLElement][] = [
      ['a textarea', textarea()],
      ['an <input type="text">', input('text')],
      ['a contenteditable element', element('div', { contenteditable: 'true' })]
    ];

    // What a Custom site's selector can name, and no Prompt goes in
    const REFUSED_FIELDS: [string, () => HTMLElement][] = [
      ['a Send button, an <input type="submit">', input('submit', 'Send')],
      ['a <button>', element('button')],
      ['a checkbox', input('checkbox')],
      ['a password field', input('password')],
      ['a disabled textarea', textarea({ disabled: true })],
      ['a read-only textarea', textarea({ readOnly: true })],
      ['an element that is not editable', element('div', { tabindex: '0' })]
    ];

    /** Opens the selector from the Prompts button, which a click or Enter on it gives the focus. */
    const openFromButton = async (target: HTMLElement): Promise<void> => {
      button.focus();
      await controller.open(target, button);
      await opened();
    };
    /** Chooses p1 in the open selector and waits for the confirmation, or the failure, of its Insertion. */
    const choose = async (): Promise<void> => {
      row('p1')?.click();
      await vi.waitFor(() => { expect(pill()).not.toBeNull(); });
    };
    const closeWithEscape = async (): Promise<void> => {
      press('Escape');
      await closed();
    };

    it.each(TEXT_FIELDS)('after a failed Insertion, %s takes the keyboard back, though the Prompts button opened the selector', async (_kind, make) => {
      const target = make();
      callbacks.insert.mockResolvedValue(false);

      await openFromButton(target);
      await choose();

      expect(pill()?.getAttribute('data-kind')).toBe('failed');
      expect(document.activeElement).toBe(target);
    });

    it.each(TEXT_FIELDS)('after Escape, %s takes the keyboard back, though the Prompts button opened the selector', async (_kind, make) => {
      const target = make();

      await openFromButton(target);
      await closeWithEscape();

      expect(document.activeElement).toBe(target);
    });

    // A page served as application/xhtml+xml keeps its tag names lowercase ('textarea'): its
    // <textarea> is one all the same, and takes the keyboard back as on an HTML page
    it.each(TEXT_FIELDS.slice(0, 2))('after a failed Insertion and after Escape, %s of an XHTML page takes the keyboard back', async (_kind, make) => {
      const target = make();
      // happy-dom gives every HTML element an uppercase tag name, as an HTML document does
      Object.defineProperty(target, 'tagName', { value: target.tagName.toLowerCase() });
      callbacks.insert.mockResolvedValue(false);

      await openFromButton(target);
      await choose();
      expect(document.activeElement).toBe(target);

      await openFromButton(target);
      await closeWithEscape();
      expect(document.activeElement).toBe(target);
    });

    it.each(REFUSED_FIELDS)('after a refused Insertion into %s, the Prompts button that opened the selector takes the keyboard, not the field', async (_kind, make) => {
      const target = make();
      callbacks.insert.mockResolvedValue(false);

      await openFromButton(target);
      await choose();

      expect(pill()?.getAttribute('data-kind')).toBe('failed');
      expect(document.activeElement).toBe(button);
    });

    it.each(REFUSED_FIELDS)('nor does %s keep the keyboard the page gave it while the selector was closing', async (_kind, make) => {
      const target = make();
      callbacks.insert.mockResolvedValue(false);

      await openFromButton(target);
      // The selector takes the focus back once more as it enters: later, the page keeps it
      await new Promise((resolve) => { setTimeout(resolve, 10); });
      row('p1')?.click();
      target.focus();
      await vi.waitFor(() => { expect(pill()).not.toBeNull(); });

      expect(document.activeElement).toBe(button);
    });

    // Its value would have to be read for an Undo, and a strategy only refuses it (My-Prompt-Manager-ljuc)
    it('a password is given to no strategy: the Insertion is refused at once', async () => {
      const password = input('password')();

      await openFromButton(password);
      await choose();

      expect(pill()?.getAttribute('data-kind')).toBe('failed');
      expect(callbacks.insert).not.toHaveBeenCalled();
    });

    it.each(REFUSED_FIELDS)('after Escape over %s, the Prompts button that opened the selector takes the keyboard, not the field', async (_kind, make) => {
      const target = make();

      await openFromButton(target);
      await closeWithEscape();

      expect(callbacks.insert).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(button);
    });

    it('its Close button gives the keyboard to the Prompts button, not to a Send button', async () => {
      const send = input('submit', 'Send')();

      await openFromButton(send);
      shadow()?.querySelector<HTMLButtonElement>('button[aria-label="Close"]')?.click();
      await closed();

      expect(callbacks.insert).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(button);
    });

    it('a second click on the Prompts button leaves the keyboard on it, not on a Send button', async () => {
      const send = input('submit', 'Send')();

      await openFromButton(send);
      // The click focuses the button it presses
      button.focus();
      controller.toggle(send, button);
      await closed();

      expect(document.activeElement).toBe(button);
    });

    // The closing animation runs 180 ms: the keyboard goes back as it starts (My-Prompt-Manager-kedx)
    const WAYS_TO_CLOSE: [string, (send: HTMLElement) => void][] = [
      ['Escape', () => { press('Escape'); }],
      ['its Close button', () => { shadow()?.querySelector<HTMLButtonElement>('button[aria-label="Close"]')?.click(); }],
      ['a second click on the Prompts button', (send) => { controller.toggle(send, button); }]
    ];

    it.each(WAYS_TO_CLOSE)('%s over a Send button gives the keyboard to the Prompts button at once, while the selector is still leaving', async (_way, close) => {
      const send = input('submit', 'Send')();
      const pressed = vi.spyOn(send, 'focus');
      await openFromButton(send);

      close(send);
      expect([dialog() !== null, controller.isOpen]).toEqual([true, false]);
      expect(document.activeElement).toBe(button);

      // A press on the popover that leaves does not take it
      const onLeaving = new MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true });
      dialog()?.querySelector('h2')?.dispatchEvent(onLeaving);
      expect(onLeaving.defaultPrevented).toBe(true);

      await closed();
      expect(document.activeElement).toBe(button);
      expect(pressed).not.toHaveBeenCalled();
    });

    it('gives the keyboard back once: gone on to another control while the selector leaves, the user stays there', async () => {
      const send = input('submit', 'Send')();
      const elsewhere = input('text')();
      await openFromButton(send);

      press('Escape');
      elsewhere.focus();
      controller.close();
      await closed();

      expect(document.activeElement).toBe(elsewhere);
    });

    // The page's own focus handler makes the field read-only (My-Prompt-Manager-ikk3): it takes no
    // Prompt from then on, and Enter in a read-only <input> still sends its form
    it('gives the keyboard to the Prompts button when the page locks the field as it takes the focus', async () => {
      for (const leave of [closeWithEscape, choose]) {
        callbacks.insert.mockResolvedValue(false);
        const locked = input('text')() as HTMLInputElement;
        locked.addEventListener('focus', () => { locked.readOnly = true; });

        await openFromButton(locked);
        expect(locked.readOnly).toBe(false);
        await leave();

        expect(locked.readOnly).toBe(true);
        expect(document.activeElement).toBe(button);
      }
    });

    /** The two ways the page's focus handler gets to lock the field: the selector gives it the focus back, or the strategy does */
    const WAYS_TO_LOCK: [string, () => Promise<void>][] = [
      ['after Escape', closeWithEscape],
      ['after a refused Insertion', async () => {
        callbacks.insert.mockImplementation((_prompt, _content, field: HTMLElement) => {
          field.focus();
          return Promise.resolve(false);
        });
        await choose();
      }]
    ];

    // With no control to give the keyboard to, the read-only field kept it, and Enter sent its form
    it.each(WAYS_TO_LOCK)('%s, takes the keyboard from a field the page locks as it takes the Prompts button away', async (_way, leave) => {
      const locked = input('text')() as HTMLInputElement;
      locked.addEventListener('focus', () => {
        locked.readOnly = true;
        button.remove();
      });

      await openFromButton(locked);
      await leave();

      expect(locked.readOnly).toBe(true);
      expect(document.activeElement).toBe(document.body);
    });

    /** A one-line field the page locks as it takes the focus, which it gives to `next` */
    const handingOverTo = (next: HTMLElement): HTMLInputElement => {
      const locked = input('text')() as HTMLInputElement;
      locked.addEventListener('focus', () => {
        locked.readOnly = true;
        next.focus();
      });
      return locked;
    };
    const inShadowRoot = (make: () => HTMLElement): HTMLElement => {
      const host = placed(document.createElement('div'));
      const made = make();
      host.attachShadow({ mode: 'open' }).append(made);
      return made;
    };

    describe.each(WAYS_TO_LOCK)('%s, when the page gives the keyboard to another control as it locks the field', (_way, leave) => {
      it.each<[string, () => HTMLElement]>([
        ['its full editor', element('div', { contenteditable: 'true', tabindex: '0' })],
        ['another one-line field', input('text')],
        ['its full editor in an open shadow root', () => inShadowRoot(element('div', { contenteditable: 'true', tabindex: '0' }))]
      ])('leaves it on %s, which the user types in', async (_kind, make) => {
        const next = make();
        const root = next.getRootNode() as Document | ShadowRoot;

        await openFromButton(handingOverTo(next));
        await leave();

        expect(root.activeElement).toBe(next);
      });

      // The next Enter would press it and send the page's form
      it.each<[string, () => HTMLElement]>([
        ['an <input type="submit">', input('submit', 'Send')],
        ['a <button type="button">', element('button', { type: 'button' })],
        ['a <button> in an open shadow root', () => inShadowRoot(element('button'))]
      ])('gives it to the Prompts button, not to its Send button, %s', async (_kind, make) => {
        await openFromButton(handingOverTo(make()));
        await leave();

        expect(document.activeElement).toBe(button);
      });

      it('leaves its Send button without it when the Prompts button is gone too', async () => {
        const send = element('button')();
        const locked = handingOverTo(send);
        locked.addEventListener('focus', () => { button.remove(); });

        await openFromButton(locked);
        await leave();

        expect(document.activeElement).toBe(document.body);
      });
    });

    // The page's Send button here is where the user went, not where the page's handler did
    it('leaves the keyboard on the Send button the user tabbed to while the selector was closing, though the Prompt is refused', async () => {
      const send = input('submit', 'Send')();
      callbacks.insert.mockResolvedValue(false);
      await openFromButton(textarea({ readOnly: true })());

      row('p1')?.click();
      send.focus();
      await vi.waitFor(() => { expect(pill()).not.toBeNull(); });

      expect(pill()?.getAttribute('data-kind')).toBe('failed');
      expect(document.activeElement).toBe(send);
    });

    it('leaves the keyboard on the Send button the user tabbed to while the Platform refused the Prompt', async () => {
      const send = input('submit', 'Send')();
      callbacks.insert.mockImplementation(async () => {
        const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, composed: true });
        Object.defineProperty(tab, 'isTrusted', { value: true });
        document.body.dispatchEvent(tab);
        send.focus();
        await Promise.resolve();
        return false;
      });
      await openFromButton(textarea({ readOnly: true })());
      await choose();

      expect(pill()?.getAttribute('data-kind')).toBe('failed');
      expect(document.activeElement).toBe(send);
    });

    // The document names the web component as the active element: the user is in the field all the same
    it('confirms the Insertion in a field of an open shadow root the focus went back to while the selector was closing', async () => {
      const target = inShadowRoot(textarea());
      await openFromButton(target);

      row('p1')?.click();
      target.focus();
      await vi.waitFor(() => { expect(callbacks.insert).toHaveBeenCalledTimes(1); });
      await vi.waitFor(() => { expect(pill()).not.toBeNull(); });

      expect(pill()?.getAttribute('data-kind')).toBe('inserted');
    });

    it('gives the keyboard back to the control that had it when the selector opened', async () => {
      const send = input('submit', 'Send')();
      const elsewhere = input('text')();
      callbacks.insert.mockResolvedValue(false);
      // Opened by the Platform with no click on the Prompts button, which then had no focus
      elsewhere.focus();

      await controller.open(send, button);
      await opened();
      await choose();

      expect(document.activeElement).toBe(elsewhere);
    });

    it('gives the keyboard back to the control inside an open shadow root of the page that had it', async () => {
      const send = input('submit', 'Send')();
      // A web component of the page: the control inside it has the focus, and the document
      // names its host as the active element
      const host = placed(document.createElement('div'));
      const inner = document.createElement('button');
      host.attachShadow({ mode: 'open' }).append(inner);
      inner.focus();
      expect([document.activeElement, host.shadowRoot?.activeElement]).toEqual([host, inner]);

      await controller.open(send, button);
      await opened();
      await closeWithEscape();

      expect(host.shadowRoot?.activeElement).toBe(inner);
      expect(document.activeElement).toBe(host);
    });

    it('gives it to the Prompts button when the field itself had it as the selector opened', async () => {
      const send = input('submit', 'Send')();
      send.focus();

      await controller.open(send, button);
      await opened();
      await closeWithEscape();

      expect(document.activeElement).toBe(button);
    });

    it('gives it to the button that replaced the Prompts button while the selector was open', async () => {
      const send = input('submit', 'Send')();
      callbacks.insert.mockResolvedValue(false);
      await openFromButton(send);

      // The Platform rendered its toolbar again: the button that had the focus is gone
      const replacement = document.createElement('button');
      document.body.append(replacement);
      button.remove();
      controller.setTrigger(replacement);
      await choose();

      expect(document.activeElement).toBe(replacement);
    });

    it('leaves the field without the keyboard when neither the control nor the Prompts button is in the page', async () => {
      const locked = textarea({ readOnly: true })();
      callbacks.insert.mockImplementation(() => {
        button.remove();
        return Promise.resolve(false);
      });

      await openFromButton(locked);
      await choose();

      expect(document.activeElement).not.toBe(locked);
      expect(document.activeElement).not.toBe(button);
    });

    it('leaves the keyboard where the user put it when they clicked elsewhere while the Platform refused the Prompt', async () => {
      const locked = textarea({ readOnly: true })();
      const elsewhere = input('text')();
      callbacks.insert.mockImplementation(async () => {
        const click = new Event('pointerdown', { bubbles: true, composed: true });
        Object.defineProperty(click, 'isTrusted', { value: true });
        elsewhere.dispatchEvent(click);
        elsewhere.focus();
        await Promise.resolve();
        return false;
      });

      await openFromButton(locked);
      await choose();

      expect(pill()?.getAttribute('data-kind')).toBe('failed');
      expect(document.activeElement).toBe(elsewhere);
    });
  });

  describe('after an Insertion', () => {
    it('confirms it: the pill names the Prompt and offers Undo, the sweep covers the field, the caret is at the end', async () => {
      field.value = 'Draft';
      callbacks.insert.mockImplementation((_prompt: unknown, content: string) => {
        field.value = content;
        return Promise.resolve(true);
      });

      await inserted();

      expect(dialog()).toBeNull();
      expect(pill()?.textContent).toBe('Inserted “Title p1”Undo');
      expect(pill()?.getAttribute('data-kind')).toBe('inserted');
      expect(undoButton()?.textContent).toBe('Undo');
      expect(sweep()?.getAttribute('aria-hidden')).toBe('true');
      expect(sweep()?.style.width).toBe('500px');
      expect(document.activeElement).toBe(field);
      expect(field.selectionStart).toBe('Content p1'.length);
    });

    it('Undo puts back the text the field held before, through the Platform, and the pill goes', async () => {
      field.value = '  Draft, kept exactly\n';
      callbacks.insert.mockImplementation((_prompt: unknown, content: string) => {
        field.value = content;
        return Promise.resolve(true);
      });
      callbacks.restore.mockImplementation((text: string) => {
        field.value = text;
        return Promise.resolve(true);
      });
      await inserted();

      undoButton()?.click();

      await vi.waitFor(() => { expect(pill()).toBeNull(); });
      expect(callbacks.restore).toHaveBeenCalledTimes(1);
      expect(callbacks.restore).toHaveBeenCalledWith('  Draft, kept exactly\n', field);
      expect(callbacks.insert).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => { expect(document.activeElement).toBe(field); });
      expect(field.selectionStart).toBe(field.value.length);
    });

    it('says so when Undo fails: the Prompt is still in the field, and there is no second Undo', async () => {
      callbacks.restore.mockResolvedValue(false);
      await inserted();

      undoButton()?.click();

      await vi.waitFor(() => { expect(pill()?.textContent).toBe("Couldn't undo “Title p1”"); });
      expect(pill()?.getAttribute('data-kind')).toBe('undoFailed');
      expect(undoButton()).toBeNull();
      expect(sweep()).toBeNull();
      expect(document.activeElement).toBe(field);
    });

    it('says so when Undo throws', async () => {
      callbacks.restore.mockRejectedValue(new Error('boom'));
      await inserted();

      undoButton()?.click();

      await vi.waitFor(() => { expect(pill()?.getAttribute('data-kind')).toBe('undoFailed'); });
    });

    it('keeps its right edge on the field, no wider than the window leaves room for', async () => {
      await inserted();

      const width = document.documentElement.clientWidth || window.innerWidth;
      expect(pill()?.style.right).toBe(`${String(width - 600)}px`);
      expect(pill()?.style.left).toBe('');
      expect(pill()?.style.maxWidth).toBe('420px');
    });

    it('starts at the left margin when the field ends near the left of the window', async () => {
      // A narrow field at the left: its right edge is 150px from the left of the window
      field.getBoundingClientRect = () => new DOMRect(10, 400, 140, 40);

      await inserted();

      expect(pill()?.style.left).toBe('8px');
      expect(pill()?.style.right).toBe('');
    });

    it('says so when the Insertion failed: no Undo, no sweep', async () => {
      callbacks.insert.mockResolvedValue(false);

      await inserted();

      expect(pill()?.textContent).toBe("Couldn't insert “Title p1”");
      expect(pill()?.getAttribute('data-kind')).toBe('failed');
      expect(undoButton()).toBeNull();
      expect(sweep()).toBeNull();
    });

    it('says so when the Platform replaces the input field while it takes the text', async () => {
      callbacks.insert.mockImplementation(() => {
        field.remove();
        return Promise.resolve(false);
      });

      await inserted();

      expect(pill()?.textContent).toBe("Couldn't insert “Title p1”");
      expect(undoButton()).toBeNull();
    });

    it('offers no Undo for a field that is gone, even when the Platform reported the text as inserted', async () => {
      callbacks.insert.mockImplementation(() => {
        field.remove();
        return Promise.resolve(true);
      });

      await inserted();

      expect(pill()?.getAttribute('data-kind')).toBe('failed');
      expect(undoButton()).toBeNull();
      expect(sweep()).toBeNull();
    });

    it('offers no Undo when the user typed in the field while the Platform took the text', async () => {
      callbacks.insert.mockImplementation(async (_prompt: unknown, content: string) => {
        field.value = content;
        // The user's own key, which a script cannot send: a trusted event
        const key = new KeyboardEvent('keydown', { key: 'a', bubbles: true, composed: true });
        Object.defineProperty(key, 'isTrusted', { value: true });
        field.dispatchEvent(key);
        field.value += 'a';
        await Promise.resolve();
        return true;
      });
      await controller.open(field, button);
      await opened();
      field.setSelectionRange(0, 0);

      row('p1')?.click();
      await closed();
      await vi.waitFor(() => { expect(callbacks.insert).toHaveBeenCalledTimes(1); });
      await new Promise((resolve) => { setTimeout(resolve, 50); });

      expect(pill()).toBeNull();
      expect(field.value).toBe('Content p1a');
    });

    it.each([
      ['a click elsewhere', 'pointerdown', false],
      ['a key pressed outside the field (Tab to another control)', 'keydown', false],
      ['a paste in the field', 'paste', true],
      ['a composed character in the field', 'compositionstart', true]
    ])('offers no Undo, and leaves the focus alone, after %s while the Platform took the text', async (_what, type, onField) => {
      const elsewhere = document.createElement('input');
      document.body.append(elsewhere);
      callbacks.insert.mockImplementation(async () => {
        const action = new Event(type, { bubbles: true, composed: true });
        Object.defineProperty(action, 'isTrusted', { value: true });
        (onField ? field : elsewhere).dispatchEvent(action);
        elsewhere.focus();
        await Promise.resolve();
        return true;
      });
      await controller.open(field, button);
      await opened();

      row('p1')?.click();
      await closed();
      await vi.waitFor(() => { expect(callbacks.insert).toHaveBeenCalledTimes(1); });
      await new Promise((resolve) => { setTimeout(resolve, 50); });

      expect(pill()).toBeNull();
      expect(document.activeElement).toBe(elsewhere);
    });

    it.each(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'])('still confirms, with Undo, when the user only presses %s during the Insertion', async (key) => {
      callbacks.insert.mockImplementation(() => {
        const pressed = new KeyboardEvent('keydown', { key, bubbles: true, composed: true });
        Object.defineProperty(pressed, 'isTrusted', { value: true });
        field.dispatchEvent(pressed);
        return Promise.resolve(true);
      });

      await inserted();

      expect(pill()?.getAttribute('data-kind')).toBe('inserted');
      expect(undoButton()).not.toBeNull();
    });

    it('still confirms when a script sends a key during the Insertion: only the user\'s keys count', async () => {
      callbacks.insert.mockImplementation(() => {
        field.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true, composed: true }));
        return Promise.resolve(true);
      });

      await inserted();

      expect(undoButton()).not.toBeNull();
    });

    it('shows nothing, and leaves the focus alone, when the selector is opening again as the Insertion ends', async () => {
      const elsewhere = document.createElement('input');
      document.body.append(elsewhere);
      callbacks.insert.mockImplementation(async () => {
        // The user clicks the Prompts button again while the Platform takes the text; the
        // Library of that opening is still being read when the Insertion ends
        callbacks.loadLibrary.mockReturnValue(new Promise(() => { /* still loading */ }));
        void controller.open(field, button);
        elsewhere.focus();
        await Promise.resolve();
        return true;
      });
      await controller.open(field, button);
      await opened();

      row('p1')?.click();
      await closed();
      await vi.waitFor(() => { expect(callbacks.insert).toHaveBeenCalledTimes(1); });
      await new Promise((resolve) => { setTimeout(resolve, 50); });

      expect(pill()).toBeNull();
      expect(document.activeElement).toBe(elsewhere);
    });

    it('shows nothing, and leaves the focus alone, when the controller is destroyed while the Platform takes the text', async () => {
      const elsewhere = document.createElement('input');
      document.body.append(elsewhere);
      let written: () => void = () => { /* set below */ };
      callbacks.insert.mockImplementation(() => new Promise<boolean>((resolve) => { written = () => { resolve(true); }; }));
      await controller.open(field, button);
      await opened();
      row('p1')?.click();
      await closed();
      await vi.waitFor(() => { expect(callbacks.insert).toHaveBeenCalledTimes(1); });

      // The site is disabled, then enabled again and the selector opened and closed: the controller
      // is alive when the earlier Insertion ends
      controller.destroy();
      await controller.open(field, button);
      await opened();
      controller.close(false);
      await closed();
      elsewhere.focus();
      written();
      await new Promise((resolve) => { setTimeout(resolve, 50); });

      expect(pill()).toBeNull();
      expect(document.activeElement).toBe(elsewhere);
    });

    it('leaves the focus alone when the controller is destroyed while the Platform puts the text back (Undo)', async () => {
      const elsewhere = document.createElement('input');
      document.body.append(elsewhere);
      let restored: () => void = () => { /* set below */ };
      callbacks.restore.mockImplementation(() => new Promise<boolean>((resolve) => { restored = () => { resolve(true); }; }));
      await inserted();
      undoButton()?.click();
      await vi.waitFor(() => { expect(callbacks.restore).toHaveBeenCalledTimes(1); });

      // The site is turned off before the Platform's editor has answered
      controller.destroy();
      elsewhere.focus();
      restored();
      await new Promise((resolve) => { setTimeout(resolve, 50); });

      expect(document.activeElement).toBe(elsewhere);
    });

    it('says a failure to a user who clicked elsewhere meanwhile, without taking the focus back', async () => {
      const elsewhere = document.createElement('input');
      document.body.append(elsewhere);
      callbacks.insert.mockImplementation(async () => {
        const click = new Event('pointerdown', { bubbles: true, composed: true });
        Object.defineProperty(click, 'isTrusted', { value: true });
        elsewhere.dispatchEvent(click);
        elsewhere.focus();
        await Promise.resolve();
        return false;
      });

      await inserted();

      expect(pill()?.textContent).toBe("Couldn't insert “Title p1”");
      expect(document.activeElement).toBe(elsewhere);
    });

    it('inserts but shows nothing, and leaves the focus alone, when the user clicks elsewhere while the selector closes', async () => {
      const elsewhere = document.createElement('input');
      document.body.append(elsewhere);
      await controller.open(field, button);
      await opened();

      row('p1')?.click();
      await vi.waitFor(() => { expect(dialog()?.getAttribute('data-closing')).toBe('true'); });
      // During the closing animation, before the Insertion starts
      elsewhere.focus();
      elsewhere.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true }));
      await closed();
      await vi.waitFor(() => { expect(callbacks.insert).toHaveBeenCalledTimes(1); });
      await new Promise((resolve) => { setTimeout(resolve, 50); });

      expect(pill()).toBeNull();
      expect(document.activeElement).toBe(elsewhere);
    });

    it('inserts but shows nothing, and leaves the focus alone, when the user tabs to another control while the selector closes', async () => {
      const elsewhere = document.createElement('input');
      document.body.append(elsewhere);
      await controller.open(field, button);
      await opened();

      row('p1')?.click();
      await vi.waitFor(() => { expect(dialog()?.getAttribute('data-closing')).toBe('true'); });
      // Shift+Tab during the closing animation: the focus moves, with no click
      elsewhere.focus();
      await closed();
      await vi.waitFor(() => { expect(callbacks.insert).toHaveBeenCalledTimes(1); });
      await new Promise((resolve) => { setTimeout(resolve, 50); });

      expect(pill()).toBeNull();
      expect(document.activeElement).toBe(elsewhere);
    });

    it('says the failure when the field is gone, even to a user who pressed a key elsewhere meanwhile', async () => {
      const elsewhere = document.createElement('input');
      document.body.append(elsewhere);
      callbacks.insert.mockImplementation(async () => {
        const key = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, composed: true });
        Object.defineProperty(key, 'isTrusted', { value: true });
        elsewhere.dispatchEvent(key);
        elsewhere.focus();
        field.remove();
        await Promise.resolve();
        return true;
      });

      await inserted();

      expect(pill()?.textContent).toBe("Couldn't insert “Title p1”");
      expect(undoButton()).toBeNull();
      expect(document.activeElement).toBe(elsewhere);
    });

    it('says so when the Insertion throws', async () => {
      callbacks.insert.mockRejectedValue(new Error('boom'));

      await inserted();

      expect(pill()?.getAttribute('data-kind')).toBe('failed');
    });

    it('draws no sweep under reduced motion', async () => {
      const matchMedia = vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({ matches: query.includes('reduce') }) as MediaQueryList);

      await inserted();

      expect(pill()?.getAttribute('data-kind')).toBe('inserted');
      expect(sweep()).toBeNull();
      matchMedia.mockRestore();
    });

    it('leaves when the user types in the input field', async () => {
      await inserted();

      field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: 'a' }));

      await vi.waitFor(() => { expect(pill()).toBeNull(); });
    });

    it('leaves when the user sends the message with Enter', async () => {
      await inserted();

      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));

      await vi.waitFor(() => { expect(pill()).toBeNull(); });
    });

    it('leaves when the field is emptied without a key (the send button was clicked)', async () => {
      callbacks.insert.mockImplementation((_prompt: unknown, content: string) => {
        field.value = content;
        return Promise.resolve(true);
      });
      await inserted();

      // Right away, before the watch has run once
      field.value = '';

      await vi.waitFor(() => { expect(pill()).toBeNull(); });
    });

    it('stays when the editor only lays the inserted text out again', async () => {
      callbacks.insert.mockImplementation(() => {
        field.value = 'Two lines\nof text';
        return Promise.resolve(true);
      });
      await inserted();

      field.value = 'Two lines\n\nof  text\n';
      await new Promise((resolve) => { setTimeout(resolve, 600); });

      expect(pill()?.getAttribute('data-leaving')).toBeNull();
    });

    it('takes its baseline from an editor that shows the text a moment later', async () => {
      await inserted();
      expect(field.value).toBe('');

      field.value = 'Content p1';
      await new Promise((resolve) => { setTimeout(resolve, 600); });
      expect(pill()?.getAttribute('data-leaving')).toBeNull();

      field.value = '';
      await vi.waitFor(() => { expect(pill()).toBeNull(); });
    });

    it('leaves after 2.8s, but stays while it is hovered or focused, until neither holds it', async () => {
      await inserted();
      // React renders on a message channel, which the fake timers leave alone
      const rendered = (): Promise<void> => new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => { channel.port1.close(); resolve(); };
        channel.port2.postMessage(null);
      });
      const leaving = async (): Promise<boolean> => {
        await rendered();
        await rendered();
        return pill() === null || pill()?.getAttribute('data-leaving') === 'true';
      };
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        // The pointer comes on the pill before the time is up: it stays
        pill()?.dispatchEvent(new MouseEvent('mouseenter'));
        vi.advanceTimersByTime(10_000);
        expect(await leaving()).toBe(false);

        // The focus comes on Undo, then the pointer leaves: the focus still holds it
        undoButton()?.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
        pill()?.dispatchEvent(new MouseEvent('mouseleave'));
        vi.advanceTimersByTime(10_000);
        expect(await leaving()).toBe(false);

        // The pointer comes back, then the focus leaves: the pointer still holds it
        pill()?.dispatchEvent(new MouseEvent('mouseenter'));
        undoButton()?.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
        vi.advanceTimersByTime(10_000);
        expect(await leaving()).toBe(false);

        // Neither: 2.8s later it leaves, not before
        pill()?.dispatchEvent(new MouseEvent('mouseleave'));
        vi.advanceTimersByTime(2799);
        expect(await leaving()).toBe(false);
        vi.advanceTimersByTime(1);
        expect(await leaving()).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    });

    describe('Undo by keyboard', () => {
      it('Tab in the input field takes the focus to Undo, and the page does not get the key', async () => {
        await inserted();
        const onPage = vi.fn();
        field.addEventListener('keydown', onPage);

        const tab = press('Tab', field);

        expect(shadow()?.activeElement).toBe(undoButton());
        expect(tab.defaultPrevented).toBe(true);
        expect(onPage).not.toHaveBeenCalled();
      });

      it.each([
        ['Shift+Tab', { shiftKey: true }],
        ['Ctrl+Tab', { ctrlKey: true }],
        ['Alt+Tab', { altKey: true }],
        ['Cmd+Tab', { metaKey: true }],
        ['Tab while a character is composed', { isComposing: true }]
      ])('%s in the input field is left to the page', async (_what, init) => {
        await inserted();
        const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, composed: true, cancelable: true, ...init });

        field.dispatchEvent(tab);

        expect(tab.defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(field);
      });

      it('Tab elsewhere in the page is left to the page', async () => {
        await inserted();
        button.focus();

        const tab = press('Tab', button);

        expect(tab.defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(button);
      });

      it('Tab is left to the page when the confirmation offers no Undo', async () => {
        callbacks.insert.mockResolvedValue(false);
        await inserted();
        expect(pill()?.getAttribute('data-kind')).toBe('failed');

        const tab = press('Tab', field);

        expect(tab.defaultPrevented).toBe(false);
      });

      it('Tab is left to the page once the confirmation leaves', async () => {
        await inserted();
        // Typing in the field makes the confirmation leave: it fades out, then is gone
        field.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
        await vi.waitFor(() => { expect(pill()?.getAttribute('data-leaving')).toBe('true'); });

        const fading = press('Tab', field);
        await vi.waitFor(() => { expect(pill()).toBeNull(); });
        const gone = press('Tab', field);

        expect(fading.defaultPrevented).toBe(false);
        expect(gone.defaultPrevented).toBe(false);
        expect(document.activeElement).toBe(field);
      });

      it('Shift+Tab on Undo takes the focus back to the input field', async () => {
        await inserted();
        press('Tab', field);
        expect(shadow()?.activeElement).toBe(undoButton());

        const back = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, composed: true, cancelable: true });
        undoButton()?.dispatchEvent(back);

        expect(document.activeElement).toBe(field);
        expect(back.defaultPrevented).toBe(true);
        expect(pill()).not.toBeNull();
      });
    });

    it('goes when the selector opens again, and with it its Undo', async () => {
      await inserted();

      await controller.open(field, button);
      await opened();

      expect(pill()).toBeNull();
    });

    it('goes when the controller is destroyed', async () => {
      await inserted();

      controller.destroy();

      expect(document.getElementById(SELECTOR_HOST_ID)).toBeNull();
    });
  });

  // Storage too full for a read to give the later one its own id (My-Prompt-Manager-3dh7): found by its id, the later
  // one's row inserted the first one's text, and the two rows had one element id and one React key
  describe('two Prompts that share an id (My-Prompt-Manager-nbve, My-Prompt-Manager-vfly)', () => {
    const SHARED = 'restored-\uFFFD';
    const weekly = prompt(SHARED, { title: 'Weekly report', content: '  Summarize my week\nin five lines.\n', createdAt: 10 });
    const standup = prompt(SHARED, { title: 'Standup notes', content: 'List what I did <yesterday>:\n\n  - one line each  ', createdAt: 20 });
    const review = prompt('review', { title: 'Code review', content: 'Review this diff.', createdAt: 30 });

    const rows = (): HTMLElement[] => [...(shadow()?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
    const titleOf = (option: Element | null | undefined): string => option?.querySelector('.mpm-row-title')?.textContent ?? '';
    const titled = (title: string): HTMLElement => rows().find((option) => titleOf(option) === title) as HTMLElement;
    const search = (): HTMLInputElement => shadow()?.querySelector('input.mpm-search') as HTMLInputElement;
    /** The one row selected, once the search field and the listbox both name it, and nothing but it */
    const selected = (): string => {
      const options = rows().filter((option) => option.getAttribute('aria-selected') === 'true');
      expect(options).toHaveLength(1);
      for (const owner of [search(), shadow()?.querySelector('[role="listbox"]')]) {
        const named = rows().filter((option) => option.id === owner?.getAttribute('aria-activedescendant'));
        expect(named).toEqual(options);
      }
      return titleOf(options[0]);
    };
    const type = (text: string): void => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(search(), text);
      search().dispatchEvent(new Event('input', { bubbles: true }));
    };
    const openOn = async (...prompts: Prompt[]): Promise<void> => {
      callbacks.loadLibrary.mockResolvedValue({ prompts, categories: [] });
      await controller.open(field, button);
      await vi.waitFor(() => { expect(rows()).toHaveLength(prompts.length); });
    };
    /** Chooses the row titled `title` */
    const choose = async (title: string, by: 'keyboard' | 'pointer'): Promise<void> => {
      if (by === 'pointer') {
        titled(title).click();
        return;
      }
      for (let i = rows().indexOf(titled(selected())); i < rows().indexOf(titled(title)); i++) {
        press('ArrowDown');
      }
      await vi.waitFor(() => { expect(selected()).toBe(title); });
      press('Enter');
    };
    /** What the controller handed over for Insertion */
    const insertedCall = async (): Promise<unknown[]> => {
      await closed();
      expect(callbacks.insert).toHaveBeenCalledTimes(1);
      return callbacks.insert.mock.calls[0] as unknown[];
    };

    it.each(['keyboard', 'pointer'] as const)('the second chosen by %s: its own text, Verbatim, handed over with its rank under the id', async (by) => {
      await openOn(weekly, standup, review);
      await choose('Standup notes', by);

      const [chosen, content, target, asRead] = await insertedCall();
      expect(chosen).toBe(standup);
      expect(content).toBe(standup.content);
      expect(target).toBe(field);
      expect(asRead).toEqual({ bearers: 2, rank: 1, createdAt: 20 });
      await vi.waitFor(() => { expect(pill()?.textContent).toContain('Standup notes'); });
    });

    it.each(['keyboard', 'pointer'] as const)('the second, with Variables, chosen by %s: its own step, and its own text filled in', async (by) => {
      const dear = prompt(SHARED, { title: 'Dear', content: 'Dear {{name}},', createdAt: 10 });
      const bye = prompt(SHARED, { title: 'Bye', content: 'Bye {{name}}.\n{{ sender }}', createdAt: 20 });
      await openOn(dear, bye);
      await choose('Bye', by);
      await vi.waitFor(() => { expect(dialog()?.getAttribute('aria-label')).toBe('Fill in the variables of Bye'); });
      expect(shadow()?.querySelector('.mpm-fill-text')?.textContent).toBe('Bye .\n');

      // Back to the list, its row is still the one selected
      press('Escape', shadow()?.querySelector('input.mpm-variable') ?? null);
      await vi.waitFor(() => { expect(rows()).toHaveLength(2); });
      expect(selected()).toBe('Bye');
      press('Enter');
      await vi.waitFor(() => { expect(shadow()?.querySelectorAll('input.mpm-variable')).toHaveLength(2); });

      const name = shadow()?.querySelector('input.mpm-variable') as HTMLInputElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(name, 'Ada');
      name.dispatchEvent(new Event('input', { bubbles: true }));
      await vi.waitFor(() => { expect(name.dataset.filled).toBe('true'); });
      press('Enter', name);

      expect(await insertedCall()).toEqual([bye, 'Bye Ada.\n{{ sender }}', field, { bearers: 2, rank: 1, createdAt: 20 }]);
    });

    it('each has a row of its own to React and to aria-activedescendant, which follows the arrows and the pointer', async () => {
      const reactErrors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        await openOn(weekly, standup, review);
        expect(new Set(rows().map((option) => option.id)).size).toBe(3);
        expect(selected()).toBe('Weekly report');

        for (const title of ['Standup notes', 'Code review']) {
          press('ArrowDown');
          await vi.waitFor(() => { expect(selected()).toBe(title); });
        }
        titled('Standup notes').dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
        await vi.waitFor(() => { expect(selected()).toBe('Standup notes'); });
        // "Encountered two children with the same key"
        expect(reactErrors).not.toHaveBeenCalled();
      } finally {
        reactErrors.mockRestore();
      }
    });

    it('a search that finds only the second selects it and inserts it; its row keeps its element id, never the first one\'s', async () => {
      await openOn(weekly, standup, review);
      const ids = new Map(rows().map((option) => [titleOf(option), option.id]));

      type('standup');
      await vi.waitFor(() => { expect(rows()).toHaveLength(1); });
      expect(selected()).toBe('Standup notes');
      expect(rows()[0].id).toBe(ids.get('Standup notes'));

      // The search left, then typed again
      press('Escape', search());
      await vi.waitFor(() => { expect(rows()).toHaveLength(3); });
      expect(selected()).toBe('Weekly report');
      expect(rows().map((option) => option.id)).toEqual([...ids.values()]);
      type('one line');
      await vi.waitFor(() => { expect(rows()).toHaveLength(1); });
      press('Enter', search());

      expect((await insertedCall()).slice(0, 2)).toEqual([standup, standup.content]);
    });

    it('the second pinned, listed before the first: each row inserts its own Prompt, its rank the stored one', async () => {
      const pinned = { ...standup, pinned: true };
      await openOn(weekly, pinned, review);
      expect(rows().map(titleOf)).toEqual(['Standup notes', 'Weekly report', 'Code review']);
      expect(selected()).toBe('Standup notes');
      await choose('Weekly report', 'keyboard');

      expect(await insertedCall()).toEqual([weekly, weekly.content, field, { bearers: 2, rank: 0, createdAt: 10 }]);
    });

    it('two copies of one Prompt: the row chosen is told by its place, not by its text', async () => {
      const copy = { ...weekly };
      await openOn(weekly, copy);
      rows()[1].click();

      const [chosen, , , asRead] = await insertedCall();
      expect(chosen).toBe(copy);
      expect(asRead).toEqual({ bearers: 2, rank: 1, createdAt: 10 });
    });

    it('opened again once the second has an id of its own: the same list, each Prompt alone under its id', async () => {
      await openOn(weekly, standup, review);
      await vi.waitFor(() => { expect(selected()).toBe('Weekly report'); });
      press('Escape');
      const own = { ...standup, id: 'standup-own' };
      await openOn(weekly, own, review);
      await vi.waitFor(() => { expect(selected()).toBe('Weekly report'); });
      await choose('Standup notes', 'keyboard');

      expect(await insertedCall()).toEqual([own, own.content, field, { bearers: 1, rank: 0, createdAt: 20 }]);
    });
  });
});
