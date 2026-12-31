/**
 * Which keys typed right after a `//` are held as the search of its Prompt selector, and which field has
 * them when the selector does not open. In Chrome: tests/e2e/content/selector-fast-typing.spec.ts.
 */

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HeldLetters, keepWaitingEnter } from '../heldLetters';

const textarea = (value: string): HTMLTextAreaElement => {
  const field = document.body.appendChild(document.createElement('textarea'));
  field.value = value;
  field.setSelectionRange(value.length, value.length);
  return field;
};
const key = (name: string, how: KeyboardEventInit = {}): KeyboardEvent => new KeyboardEvent('keydown', { key: name, cancelable: true, ...how });

afterEach(() => {
  document.body.innerHTML = '';
  // The keys these tests leave down are heard no more
  const blur = new Event('blur');
  Object.defineProperty(blur, 'isTrusted', { value: true });
  window.dispatchEvent(blur);
});

describe('the keys held', () => {
  it.each<[string, KeyboardEventInit, held: [first: boolean, after: boolean]]>([
    ['a', {}, [true, true]],
    ['A', { shiftKey: true }, [true, true]],
    ['é', {}, [true, true]],
    ['字', {}, [true, true]],
    // A letter of two UTF-16 units, from the keyboard of a script such as Adlam
    ['\u{1E900}', {}, [true, true]],
    ['1', {}, [true, true]],
    ['-', {}, [true, true]],
    // Text, right after a //
    [' ', {}, [false, true]],
    ['/', {}, [false, true]],
    // The one that would send the message without its Prompt; a line break would not send it
    ['Enter', {}, [false, true]],
    ['Enter', { metaKey: true }, [false, true]],
    ['Enter', { shiftKey: true }, [false, false]],
    ['Enter', { altKey: true }, [false, false]],
    ['Backspace', {}, [false, false]],
    ['ArrowLeft', {}, [false, false]],
    ['Escape', {}, [false, false]],
    ['Tab', {}, [false, false]],
    ['F1', {}, [false, false]],
    // Shortcuts, and what Alt types
    ['v', { metaKey: true }, [false, false]],
    ['v', { ctrlKey: true }, [false, false]],
    ['œ', { altKey: true }, [false, false]],
    // The browser writes what an input method composes, whatever is done with its keys
    ['Dead', {}, [false, false]],
    ['k', { keyCode: 229 }, [false, false]],
    ['k', { isComposing: true }, [false, false]],
    ['Process', { keyCode: 229 }, [false, false]],
    ['Enter', { isComposing: true }, [false, false]],
  ])('%s %j', (name, how, [first, after]) => {
    const letters = new HeldLetters(textarea(''), null);
    const alone = key(name, how);
    expect([letters.hold(alone), alone.defaultPrevented]).toEqual([first, first]);

    const following = new HeldLetters(textarea(''), null);
    following.hold(key('s'));
    const next = key(name, how);
    expect([following.hold(next), next.defaultPrevented]).toEqual([after, after]);
    expect(following.text).toBe(after && name !== 'Enter' ? `s${name}` : 's');
  });
});

/** `event` as Chrome sends it for the user, heard on `target`; `at`, when the key was pressed. Returns whether the page has it. */
const byUser = (event: Event, target: EventTarget = document.body, at?: number): boolean => {
  Object.defineProperty(event, 'isTrusted', { value: true });
  if (at !== undefined) {
    Object.defineProperty(event, 'timeStamp', { value: at });
  }
  const page = vi.fn();
  document.addEventListener(event.type, page, { capture: true, once: true });
  target.dispatchEvent(event);
  document.removeEventListener(event.type, page, true);
  return page.mock.calls.length === 1 && !event.defaultPrevented;
};
const pressed = (name: string, how: KeyboardEventInit = {}, type = 'keydown'): KeyboardEvent =>
  new KeyboardEvent(type, { key: name, code: name, bubbles: true, composed: true, cancelable: true, ...how });
const up = (name: string): boolean => byUser(pressed(name, {}, 'keyup'));

describe('the keys held that are still down', () => {
  const add = vi.spyOn(window, 'addEventListener');
  const remove = vi.spyOn(window, 'removeEventListener');
  /** The listeners on the window that these tests left */
  const listening = (): number => {
    const left = new Set<string>();
    const calls = [...add.mock.calls.map((call, i) => ({ call, at: add.mock.invocationCallOrder[i], on: true })), ...remove.mock.calls.map((call, i) => ({ call, at: remove.mock.invocationCallOrder[i], on: false }))];
    for (const { call: [type], on } of calls.sort((one, other) => one.at - other.at)) {
      if (on) { left.add(type); } else { left.delete(type); }
    }
    return left.size;
  };
  const holding = (...names: string[]): HeldLetters => {
    const letters = new HeldLetters(textarea(''), null);
    for (const name of names) {
      letters.hold(pressed(name));
    }
    return letters;
  };
  beforeEach(() => { add.mockClear(); remove.mockClear(); });
  afterAll(() => { add.mockRestore(); remove.mockRestore(); });

  it('go up unheard by the page, each once, even when the letters are the field\'s again; a key pressed before is heard', () => {
    const letters = holding('s', 'Enter');
    letters.giveBack();

    expect([up('/'), up('s'), up('s'), up('Enter'), up('Enter')]).toEqual([true, false, true, false, true]);
    expect(listening()).toBe(0);
  });

  it('an Enter does not repeat on the page; a letter does, and then goes up there', () => {
    holding('s', 'Enter').giveBack();

    expect([byUser(pressed('Enter', { repeat: true })), byUser(pressed('Enter', { repeat: true })), up('Enter')]).toEqual([false, false, false]);
    expect([byUser(pressed('s', { repeat: true })), up('s')]).toEqual([true, true]);
    expect(listening()).toBe(0);
  });

  it('a letter that repeats while the letters are held is one more', () => {
    const letters = holding('s');
    const again = pressed('s', { repeat: true });
    expect(byUser(again)).toBe(true);
    letters.hold(again);
    expect([letters.text, up('s'), up('s')]).toEqual(['ss', false, true]);
  });

  it('pressed again, it went up unheard: the page has it', () => {
    holding('s', 'Enter');
    expect([byUser(pressed('Enter')), up('Enter')]).toEqual([true, true]);
    expect(listening()).not.toBe(0);
    expect(up('s')).toBe(false);
    expect(listening()).toBe(0);
  });

  it('the window that loses the focus would not hear them: nothing listens any more. A field that loses it changes nothing', () => {
    holding('s', 'Enter');
    byUser(new Event('blur'), textarea(''));
    window.dispatchEvent(new Event('blur'));
    expect(listening()).not.toBe(0);

    byUser(new Event('blur'), window);
    expect(listening()).toBe(0);
    expect(up('Enter')).toBe(true);
  });

  it('are not what a script of the page sends', () => {
    holding('s', 'Enter');
    const heard = vi.fn();
    document.addEventListener('keyup', heard, { once: true });
    document.body.dispatchEvent(pressed('Enter', {}, 'keyup'));
    expect(heard).toHaveBeenCalledOnce();
    expect(up('Enter')).toBe(false);
  });
});

describe('an Enter that waits as the page closes the selector', () => {
  const isForField = (event: Event): boolean => event.target === document.body;

  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout'] }); });
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
  });

  it('is kept from the page, going up and repeating too, when it was pressed before; the next one is the page\'s', () => {
    const before = performance.now() - 5;
    keepWaitingEnter(isForField);

    expect([byUser(pressed('s'), document.body, before), up('s')]).toEqual([true, true]);
    expect(byUser(pressed('Enter'), document.body, before)).toBe(false);
    expect([byUser(pressed('Enter', { repeat: true })), up('Enter')]).toEqual([false, false]);
    expect([byUser(pressed('Enter'), document.body, performance.now() + 5), up('Enter')]).toEqual([true, true]);
  });

  it.each<[string, KeyboardEventInit]>([['with Shift', { shiftKey: true }], ['with Alt', { altKey: true }], ['of an input method', { isComposing: true }]])('%s is a line break or a word: the page has it', (_which, how) => {
    keepWaitingEnter(isForField);
    expect(byUser(pressed('Enter', how), document.body, 0)).toBe(true);
  });

  it('in another field, it is that field\'s; and after a second none is looked at', () => {
    keepWaitingEnter(isForField);
    expect(byUser(pressed('Enter'), textarea(''), 0)).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(byUser(pressed('Enter'), document.body, 0)).toBe(true);
  });
});

describe('where the letters are typed', () => {
  /** Whether a key heard on `target` is typed here */
  const typedIn = (letters: HeldLetters, target: EventTarget): boolean => {
    let here = false;
    window.addEventListener('keydown', (event) => { here = letters.isTypedHere(event); }, { capture: true, once: true });
    target.dispatchEvent(pressed('s'));
    return here;
  };

  it('is the field; once it left the page, the one in its place or none, and never another one, a password among them', () => {
    const [old, next, other] = [textarea('Hi '), textarea('Hi '), textarea('')];
    const password = document.body.appendChild(document.createElement('input'));
    password.type = 'password';
    const inPlace = new HeldLetters(old, () => ({ field: next, point: null }));
    const unknown = new HeldLetters(old, () => null);
    const gone = new HeldLetters(old, null);
    const targets = [next, other, password, document.body, document.documentElement];

    expect([old, ...targets].map((target) => typedIn(inPlace, target))).toEqual([true, false, false, false, false, false]);
    old.remove();
    expect(targets.map((target) => typedIn(inPlace, target))).toEqual([true, false, false, true, true]);
    expect(targets.map((target) => typedIn(unknown, target))).toEqual([false, false, false, true, true]);
    expect(targets.map((target) => typedIn(gone, target))).toEqual([false, false, false, false, false]);
  });
});

describe('the letters given back', () => {
  const holding = (field: HTMLElement, text: string, findReplacement: ConstructorParameters<typeof HeldLetters>[1] = null): HeldLetters => {
    const letters = new HeldLetters(field, findReplacement);
    for (const letter of text) {
      letters.hold(key(letter));
    }
    return letters;
  };

  it('go to the field exactly as typed, once', () => {
    const field = textarea('Hi ');
    field.focus();
    const letters = holding(field, 'a  B / c ');

    letters.giveBack();
    letters.giveBack();

    expect([field.value, letters.text]).toEqual(['Hi a  B / c ', '']);
  });

  it('are not written once the selector has them', () => {
    const field = textarea('Hi ');
    const letters = holding(field, 'summ');
    expect(letters.take()).toBe('summ');
    letters.giveBack();
    expect(field.value).toBe('Hi ');
  });

  it('go where the field ChatGPT put in the place of its loading one has its caret', () => {
    const [old, next, other] = [textarea('Hi '), textarea('Hi '), textarea('')];
    old.remove();
    other.focus();
    holding(old, 'summ', () => ({ field: next, point: { start: 3, end: 3 } })).giveBack();
    expect([next.value, other.value]).toEqual(['Hi summ', '']);
  });

  // Lexical draws its text again once the // is out: a range kept from before is then at its start
  it('go where the caret was last, in an editor that has drawn its text again since the //', () => {
    const field = document.body.appendChild(document.createElement('div'));
    field.contentEditable = 'true';
    field.tabIndex = 0;
    field.innerHTML = '<p>Hi //there</p>';
    const caretAt = (offset: number): void => { document.getSelection()?.collapse(field.firstChild?.firstChild ?? null, offset); };
    caretAt(5);
    const letters = new HeldLetters(field, null);
    field.innerHTML = '<p>Hi there</p>';
    caretAt(3);
    letters.hold(key('s'));
    const other = textarea('');
    other.focus();
    document.getSelection()?.collapse(document.body, 0);

    letters.giveBack();

    expect(field.textContent).toBe('Hi sthere');
    expect(document.activeElement).toBe(other);
  });

  it('go to the field that has the focus when theirs left the page, to none that takes no text', () => {
    const [old, next] = [textarea('Hi '), textarea('Hi ')];
    const password = document.body.appendChild(document.createElement('input'));
    password.type = 'password';
    old.remove();
    next.focus();
    holding(old, 'summ').giveBack();
    expect(next.value).toBe('Hi summ');

    password.focus();
    holding(old, 'summ', () => null).giveBack();
    expect([next.value, password.value]).toEqual(['Hi summ', '']);
  });
});
