/**
 * Which keys typed right after a `//` are held as the search of its Prompt selector, and which field has
 * them when the selector does not open. In Chrome: tests/e2e/content/selector-fast-typing.spec.ts.
 */

import { afterAll, afterEach, beforeEach, describe, expect, it, type MockInstance, onTestFinished, vi } from 'vitest';

import { HeldLetters, keepWaitingEnter, WaitingLetters } from '../heldLetters';
import { SELECTOR_HOST_ID } from '../host';

const textarea = (value: string): HTMLTextAreaElement => {
  const field = document.body.appendChild(document.createElement('textarea'));
  field.value = value;
  field.setSelectionRange(value.length, value.length);
  return field;
};
/** The letters that wait in these tests */
const waiting = new WaitingLetters();
const key = (name: string, how: KeyboardEventInit = {}): KeyboardEvent => new KeyboardEvent('keydown', { key: name, cancelable: true, ...how });

afterEach(() => {
  waiting.forget();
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
    const field = textarea('');
    field.focus();
    const letters = new HeldLetters(field, null);
    for (const name of names) {
      letters.hold(pressed(name));
    }
    return letters;
  };
  beforeEach(() => { add.mockClear(); remove.mockClear(); });
  afterAll(() => { add.mockRestore(); remove.mockRestore(); });

  it('go up unheard by the page, each once, even when the letters are the field\'s again; a key pressed before is heard', () => {
    const letters = holding('s', 'Enter');
    letters.giveBack(waiting);

    expect([up('/'), up('s'), up('s'), up('Enter'), up('Enter')]).toEqual([true, false, true, false, true]);
    expect(listening()).toBe(0);
  });

  it('an Enter does not repeat on the page; a letter does, and then goes up there', () => {
    holding('s', 'Enter').giveBack(waiting);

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

  it('in another field, the page hears them go up and repeat', () => {
    for (const type of ['keyup', 'keydown']) {
      holding('s', 'Enter');
      const other = textarea('');
      other.focus();
      expect(byUser(pressed('Enter', { repeat: type === 'keydown' }, type), other)).toBe(true);
      expect(byUser(pressed('s', {}, 'keyup'), other)).toBe(true);
      other.remove();
    }
  });

  it('in the field ChatGPT put in the place of theirs, they go up unheard too', () => {
    const [old, next] = [textarea('Hi '), textarea('Hi ')];
    const letters = new HeldLetters(old, () => ({ field: next, point: null }));
    letters.hold(pressed('s'));
    letters.hold(pressed('Enter'));
    old.remove();
    next.focus();
    expect([byUser(pressed('Enter', { repeat: true }), next), byUser(pressed('Enter', {}, 'keyup'), next)]).toEqual([false, false]);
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
  let field: HTMLTextAreaElement;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    field = textarea('Hi ');
    field.focus();
  });
  afterEach(() => {
    vi.runAllTimers();
    vi.useRealTimers();
  });

  it('is kept from the page, going up and repeating too, when it was pressed before; the next one is the page\'s', () => {
    const before = performance.now() - 5;
    keepWaitingEnter(() => field);

    expect([byUser(pressed('s'), field, before), up('s')]).toEqual([true, true]);
    expect(byUser(pressed('Enter'), field, before)).toBe(false);
    expect([byUser(pressed('Enter', { repeat: true }), field), up('Enter')]).toEqual([false, false]);
    expect([byUser(pressed('Enter'), field, performance.now() + 5), up('Enter')]).toEqual([true, true]);
  });

  it.each<[string, KeyboardEventInit]>([['with Shift', { shiftKey: true }], ['with Alt', { altKey: true }], ['of an input method', { isComposing: true }]])('%s is a line break or a word: the page has it', (_which, how) => {
    keepWaitingEnter(() => field);
    expect(byUser(pressed('Enter', how), field, 0)).toBe(true);
  });

  it('in a field inside the editor, it is that field\'s', () => {
    const editor = document.body.appendChild(document.createElement('div'));
    editor.contentEditable = 'true';
    editor.tabIndex = 0;
    const inner = editor.appendChild(document.createElement('input'));
    keepWaitingEnter(() => editor);
    expect([inner, editor].map((target) => { target.focus(); return byUser(pressed('Enter'), target, 0); })).toEqual([true, false]);
  });

  it('in another field, it is that field\'s; and after a second none is looked at', () => {
    keepWaitingEnter(() => field);
    expect(byUser(pressed('Enter'), textarea(''), 0)).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(byUser(pressed('Enter'), field, 0)).toBe(true);
  });

  it('pressed after a click of the user, which waited too, it is the page\'s; a click of a script changes nothing', () => {
    keepWaitingEnter(() => field);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(byUser(pressed('Enter'), field, 0)).toBe(false);
    byUser(new Event('pointerdown', { bubbles: true }));
    expect(byUser(pressed('Enter'), field, 0)).toBe(true);
  });

  it('still down as the page moves the user to another field, it is that field\'s: it goes up there', () => {
    keepWaitingEnter(() => field);
    expect(byUser(pressed('Enter'), field, 0)).toBe(false);
    const password = document.body.appendChild(document.createElement('input'));
    password.type = 'password';
    password.focus();
    expect(byUser(pressed('Enter', {}, 'keyup'), password)).toBe(true);
  });
});

describe('where the letters are typed', () => {
  /** Where a key heard on `target` is typed: here, in another field, or in none */
  const typedIn = (letters: HeldLetters, target: EventTarget): 'here' | 'elsewhere' | 'nowhere' => {
    let where: ReturnType<typeof typedIn> = 'nowhere';
    window.addEventListener('keydown', (event) => {
      const [here, elsewhere] = [letters.isTypedHere(event), letters.isTypedElsewhere(event)];
      expect(here && elsewhere).toBe(false);
      if (here) { where = 'here'; } else if (elsewhere) { where = 'elsewhere'; }
    }, { capture: true, once: true });
    target.dispatchEvent(pressed('s'));
    return where;
  };

  it('is the field; once it left the page, the one in its place or none, and never another one, a password among them', () => {
    const [old, next, other] = [textarea('Hi '), textarea('Hi '), textarea('')];
    const password = document.body.appendChild(document.createElement('input'));
    password.type = 'password';
    const inPlace = new HeldLetters(old, () => ({ field: next, point: null }));
    const unknown = new HeldLetters(old, () => null);
    const gone = new HeldLetters(old, null);
    const button = document.body.appendChild(document.createElement('button'));
    const targets = [next, other, password, button, document.body, document.documentElement];
    const [here, elsewhere, nowhere] = ['here', 'elsewhere', 'nowhere'];

    expect([old, ...targets].map((target) => typedIn(inPlace, target))).toEqual([here, elsewhere, elsewhere, elsewhere, nowhere, nowhere, nowhere]);
    old.remove();
    expect(targets.map((target) => typedIn(inPlace, target))).toEqual([here, elsewhere, elsewhere, nowhere, here, here]);
    expect(targets.map((target) => typedIn(unknown, target))).toEqual([elsewhere, elsewhere, elsewhere, nowhere, here, here]);
    expect(targets.map((target) => typedIn(gone, target))).toEqual([elsewhere, elsewhere, elsewhere, nowhere, nowhere, nowhere]);
  });

  it('is not the field once the page made a password of it, nor a password inside the editor', () => {
    const field = document.body.appendChild(document.createElement('input'));
    const letters = new HeldLetters(field, null);
    field.focus();
    expect(typedIn(letters, field)).toBe('here');
    field.type = 'password';
    expect(typedIn(letters, field)).toBe('elsewhere');

    const editor = document.body.appendChild(document.createElement('div'));
    editor.contentEditable = 'true';
    editor.innerHTML = '<p>Hi </p><input type="password">';
    const inEditor = new HeldLetters(editor, null);
    field.blur();
    // An editor the page locks for now is the same field, and its password is still another
    for (const editable of ['true', 'false']) {
      editor.contentEditable = editable;
      expect([editor, editor.querySelector('p') as HTMLElement, editor.querySelector('input') as HTMLElement].map((target) => typedIn(inEditor, target)))
        .toEqual(['here', 'here', 'elsewhere']);
    }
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

    letters.giveBack(waiting);
    letters.giveBack(waiting);

    expect([field.value, letters.text]).toEqual(['Hi a  B / c ', '']);
  });

  it('are not written once the selector has them', () => {
    const field = textarea('Hi ');
    const letters = holding(field, 'summ');
    expect(letters.take()).toBe('summ');
    letters.giveBack(waiting);
    expect(field.value).toBe('Hi ');
  });

  it('go where the field ChatGPT put in the place of its loading one has its caret, once it has the focus', () => {
    const [old, next, other] = [textarea('Hi '), textarea('Hi there'), textarea('')];
    old.remove();
    holding(old, 'summ ', () => ({ field: next, point: { start: 3, end: 3 } })).giveBack(waiting);
    expect([next.value, document.activeElement === document.body]).toEqual(['Hi there', true]);
    next.focus();
    expect([next.value, other.value]).toEqual(['Hi summ there', '']);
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

    letters.giveBack(waiting);
    expect([field.textContent, document.activeElement === other]).toEqual(['Hi there', true]);
    // Focused again, the editor has its caret at its start
    document.getSelection()?.collapse(field.firstChild?.firstChild ?? null, 0);
    field.focus();

    expect(field.textContent).toBe('Hi sthere');
  });

  it('go where the caret is now, in an editor that has drawn its text again since the last letter, then lost the focus', () => {
    const field = document.body.appendChild(document.createElement('div'));
    field.contentEditable = 'true';
    field.tabIndex = 0;
    field.innerHTML = '<p>Hi there</p>';
    const caretIn = (): void => { document.getSelection()?.collapse(field.firstChild?.firstChild ?? null, 3); };
    caretIn();
    const letters = new HeldLetters(field, null);
    letters.hold(key('s'));
    field.innerHTML = '<p>Hi there</p>';
    caretIn();

    letters.giveBack(waiting);
    document.getSelection()?.collapse(field.firstChild?.firstChild ?? null, 0);
    field.focus();

    expect(field.textContent).toBe('Hi sthere');
  });

  it('go where the caret was, not beside the field inside the editor that has the focus meanwhile, where Chrome puts the selection', () => {
    const field = document.body.appendChild(document.createElement('div'));
    field.contentEditable = 'true';
    field.tabIndex = 0;
    field.innerHTML = '<p>Hi there</p><div contenteditable="false"><input type="password"></div>';
    const [text, inner] = [field.firstChild?.firstChild ?? null, field.querySelector('input') as HTMLInputElement];
    field.focus();
    document.getSelection()?.collapse(text, 3);
    const letters = holding(field, 's');
    inner.focus();
    document.getSelection()?.collapse(inner.parentNode, 0);

    letters.giveBack(waiting);
    field.focus();

    expect([field.textContent, inner.value]).toEqual(['Hi sthere', '']);
  });

  it('go to the Platform\'s input field that has the focus when theirs left the page, and to no other field', () => {
    const [old, next, search] = [textarea('Hi '), textarea('Hi '), textarea('')];
    const isInputField = (element: HTMLElement): boolean => element === next;
    old.remove();
    const gone = (): HeldLetters => {
      const letters = new HeldLetters(old, null, isInputField);
      for (const letter of 'summ') { letters.hold(key(letter)); }
      return letters;
    };
    search.focus();
    gone().giveBack(waiting);
    next.focus();
    expect([next.value, search.value]).toEqual(['Hi ', '']);

    gone().giveBack(waiting);
    expect([next.value, search.value]).toEqual(['Hi summ', '']);
  });

  it('are gone with a field that leaves the page while they wait: the next to have the focus can be another conversation\'s', () => {
    const [field, other] = [textarea('Hi '), textarea('')];
    const letters = new HeldLetters(field, null, () => true);
    letters.hold(key('s'));
    other.focus();
    letters.giveBack(waiting);
    field.remove();
    const next = textarea('');
    next.focus();
    expect([next.value, other.value]).toEqual(['', '']);
  });
});

describe('the letters that wait for the user to be back', () => {
  let add: MockInstance<typeof window.addEventListener>;
  let remove: MockInstance<typeof window.removeEventListener>;
  beforeEach(() => {
    add = vi.spyOn(window, 'addEventListener');
    remove = vi.spyOn(window, 'removeEventListener');
  });
  afterEach(() => {
    add.mockRestore();
    remove.mockRestore();
  });
  const press = (target: EventTarget): void => { target.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true })); };
  const setURL = (url: string): void => { (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url); };
  /** Adds what `markup` draws, and gives it the focus */
  const focused = (markup: string, root: ParentNode & Node = document.body): HTMLElement => {
    const drawn = document.createElement('div');
    drawn.innerHTML = markup;
    const control = root.appendChild(drawn.firstElementChild as HTMLElement);
    control.focus();
    return control;
  };

  it.each([
    ['a password', '<input type="password">'],
    ['an editor', '<div contenteditable="true" tabindex="0">abc</div>'],
    ['a button', '<button type="button">Sign in</button>'],
    ['a link', '<a href="#sign-in">Sign in</a>'],
    ['a checkbox', '<input type="checkbox">'],
    ['a dialog', '<div role="dialog" tabindex="-1"></div>'],
  ])('leave the focus to %s, and are typed once, at their place, as soon as their field has it', (_what, markup) => {
    const field = textarea('Hi there');
    const other = focused(markup);
    const heard = vi.fn();
    for (const type of ['blur', 'focusout', 'change', 'input']) { other.addEventListener(type, heard); }

    waiting.type('su ', () => ({ field, point: { start: 3, end: 3 } }));
    // Neither a press nor a focus that comes back there changes anything
    for (const target of [other, field, document.body]) { press(target); }
    other.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect([field.value, heard.mock.calls.length, document.activeElement === other]).toEqual(['Hi there', 0, true]);

    field.focus();
    expect(field.value).toBe('Hi su there');
    other.focus();
    field.focus();
    expect(field.value).toBe('Hi su there');
  });

  it('leave the focus to nothing, and to the search of the Prompt selector', () => {
    const field = textarea('Hi ');
    waiting.type('su', () => ({ field, point: null }));
    press(document.body);
    expect([field.value, document.activeElement === document.body]).toEqual(['Hi ', true]);

    const host = document.body.appendChild(document.createElement('div'));
    host.id = SELECTOR_HOST_ID;
    const search = focused('<input type="text">', host.attachShadow({ mode: 'open' }));
    host.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect([field.value, host.shadowRoot?.activeElement === search]).toEqual(['Hi ', true]);
  });

  it('go with a field the page made a password of: they are not typed in it, nor once it shows as text again', () => {
    const field = document.body.appendChild(document.createElement('input'));
    const other = textarea('');
    other.focus();
    waiting.type('su', () => ({ field, point: null }));
    field.type = 'password';
    field.focus();
    expect(field.value).toBe('');
    other.focus();
    field.type = 'text';
    field.focus();
    expect(field.value).toBe('');

    // One by the time they are given back: forgotten at once, before the focus moves
    field.type = 'password';
    waiting.type('su', () => ({ field, point: null }));
    field.type = 'text';
    field.blur();
    field.focus();
    expect(field.value).toBe('');
  });

  it('wait for an editor the page locks for now', () => {
    const field = document.body.appendChild(document.createElement('div'));
    field.contentEditable = 'false';
    field.tabIndex = 0;
    waiting.type('su', () => ({ field, point: null }));
    textarea('').focus();
    field.contentEditable = 'true';
    field.focus();
    expect(field.textContent).toBe('su');
  });

  it('go with their field', () => {
    const [field, other] = [textarea('Hi '), textarea('')];
    let isThere = true;
    const findPlace = vi.fn(() => isThere ? { field, point: null } : null);
    waiting.type('su', findPlace);
    isThere = false;
    other.focus();
    findPlace.mockClear();
    isThere = true;
    field.focus();
    expect(field.value).toBe('Hi ');
    expect(findPlace).not.toHaveBeenCalled();
    // Gone before they wait
    isThere = false;
    other.focus();
    waiting.type('su', findPlace);
    isThere = true;
    field.focus();
    expect(field.value).toBe('Hi ');
  });

  it('go with the address of the page: the same field is then in another conversation', () => {
    const [field, home] = [textarea('Hi '), window.location.href];
    onTestFinished(() => { setURL(home); });
    setURL('https://claude.ai/chat/one');
    const letters = new HeldLetters(field, null);
    letters.hold(key('s'));
    setURL('https://claude.ai/chat/two');
    // The page went there while they were held
    letters.giveBack(waiting);
    field.focus();
    expect(field.value).toBe('Hi ');

    field.blur();
    waiting.type('u', () => ({ field, point: null }));
    setURL('https://claude.ai/chat/three');
    expect([waiting.bringBack(field), document.activeElement === field]).toEqual([false, false]);
    field.focus();
    // For good: back at the address they were typed at too
    field.blur();
    setURL('https://claude.ai/chat/two');
    field.focus();
    expect(field.value).toBe('Hi ');
  });

  it('are typed all the same in a field that kept the focus as the address changed', () => {
    const [field, home] = [textarea('Hi '), window.location.href];
    onTestFinished(() => { setURL(home); });
    field.focus();
    const letters = new HeldLetters(field, null);
    letters.hold(key('s'));
    setURL('https://claude.ai/chat/two');
    letters.giveBack(waiting);
    expect(field.value).toBe('Hi s');
  });

  it('are forgotten when asked, and nothing listens to the focus any more', () => {
    const field = textarea('Hi ');
    waiting.type('su', () => ({ field, point: null }));
    expect(add.mock.calls.map(([type]) => type)).toEqual(['focusin']);
    waiting.forget();
    expect(remove.mock.calls).toEqual(add.mock.calls);
    // Typed, or gone with their field, they leave no listener either
    for (const isThere of [true, false]) {
      field.value = 'Hi ';
      let there = true;
      waiting.type('su', () => there ? { field, point: null } : null);
      there = isThere;
      remove.mockClear();
      field.focus();
      expect([field.value, remove.mock.calls.length]).toEqual([isThere ? 'Hi su' : 'Hi ', 1]);
      field.blur();
    }
  });

  it('listen to nothing when typed at once, where the caret of their field is', () => {
    const field = textarea('Hi there');
    field.focus();
    field.setSelectionRange(3, 3);
    waiting.type('su ', () => ({ field, point: null }));
    expect([field.value, add.mock.calls.length]).toEqual(['Hi su there', 0]);
  });

  it('are typed once, even when the page moves the focus away and back as it hears them', () => {
    const [field, other] = [textarea('Hi '), textarea('')];
    waiting.type('su', () => ({ field, point: null }));
    field.addEventListener('input', () => { other.focus(); field.focus(); });
    field.focus();
    expect(field.value).toBe('Hi su');
  });

  it('go each to their own field', () => {
    const fields = [textarea('one '), textarea('two ')];
    for (const field of fields) { waiting.type(field.value.slice(0, 1), () => ({ field, point: null })); }
    fields[1].focus();
    expect(fields.map(({ value }) => value)).toEqual(['one ', 'two t']);
    fields[0].focus();
    expect(fields.map(({ value }) => value)).toEqual(['one o', 'two t']);
  });

  it('are typed as the extension itself brings the user back to their field, and to no other', () => {
    const [field, other] = [textarea('Hi '), textarea('')];
    expect(waiting.bringBack(field)).toBe(false);
    expect(document.activeElement).toBe(document.body);
    waiting.type('su', () => ({ field, point: null }));
    expect([waiting.bringBack(other), document.activeElement === document.body]).toEqual([false, true]);
    const focus = vi.spyOn(field, 'focus');
    expect([waiting.bringBack(field), document.activeElement === field, field.value]).toEqual([true, true, 'Hi su']);
    expect(waiting.bringBack(field)).toBe(false);
    // The page stays where the user scrolled it
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
  });

  it('wait on in a field that cannot have the focus, behind a modal dialog', () => {
    const field = textarea('Hi ');
    const { focus } = field;
    field.focus = () => { /* refused */ };
    waiting.type('su', () => ({ field, point: null }));
    expect([waiting.bringBack(field), field.value]).toEqual([false, 'Hi ']);
    field.focus = focus;
    field.focus();
    expect(field.value).toBe('Hi su');
  });

  it('are typed as their field is given the focus while another window has it, which no event tells', () => {
    const field = textarea('Hi ');
    const silence = (event: Event): void => { event.stopImmediatePropagation(); };
    window.addEventListener('focusin', silence, true);
    onTestFinished(() => { window.removeEventListener('focusin', silence, true); });
    waiting.type('su', () => ({ field, point: null }));
    expect([waiting.bringBack(field), field.value]).toEqual([true, 'Hi su']);
  });
});
