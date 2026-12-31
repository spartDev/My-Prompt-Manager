/**
 * Which keys typed right after a `//` are held as the search of its Prompt selector, and which field has
 * them when the selector does not open. In Chrome: tests/e2e/content/selector-fast-typing.spec.ts.
 */

import { afterEach, describe, expect, it } from 'vitest';

import { HeldLetters } from '../heldLetters';

const textarea = (value: string): HTMLTextAreaElement => {
  const field = document.body.appendChild(document.createElement('textarea'));
  field.value = value;
  field.setSelectionRange(value.length, value.length);
  return field;
};
const key = (name: string, how: KeyboardEventInit = {}): KeyboardEvent => new KeyboardEvent('keydown', { key: name, cancelable: true, ...how });

afterEach(() => {
  document.body.innerHTML = '';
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

it('a key held is heard by nobody as it goes up either; one pressed before the // is', () => {
  const letters = new HeldLetters(textarea(''), null);
  letters.hold(key('s', { code: 'KeyS' }));
  letters.hold(key('Enter', { code: 'Enter' }));
  const up = (code: string): boolean => letters.hold(new KeyboardEvent('keyup', { key: code, code, cancelable: true }));

  expect([up('Slash'), up('KeyS'), up('KeyS'), up('Enter')]).toEqual([false, true, false, true]);
  expect(letters.text).toBe('s');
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
