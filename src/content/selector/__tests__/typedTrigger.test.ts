/**
 * A `//` followed into the field that takes the place of the one it was typed in: which field, with
 * which text and which caret (My-Prompt-Manager-0c6i, My-Prompt-Manager-p7a4). In a real page:
 * tests/e2e/content/replaced-field.spec.ts.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isGone, TypedTrigger } from '../typedTrigger';

const SELECTORS = ['textarea', '[[not a selector', 'input', 'div[contenteditable="true"]'];
const wanted = (): boolean => true;

/** The test DOM lays nothing out: a field that shows gets a place in the window */
const show = <T extends HTMLElement>(field: T): T => {
  field.getBoundingClientRect = () => new DOMRect(0, 0, 400, 40);
  document.body.append(field);
  return field;
};

const textarea = (value: string, caret = value.length): HTMLTextAreaElement => {
  const field = show(document.createElement('textarea'));
  field.value = value;
  field.focus();
  field.setSelectionRange(caret, caret);
  return field;
};

/** An editor, one paragraph per line, with the caret `offset` characters into its last text; the focus stays where it is without one */
const editor = (lines: string[], offset?: number): HTMLDivElement => {
  const field = document.createElement('div');
  field.contentEditable = 'true';
  field.tabIndex = 0;
  for (const line of lines) {
    const paragraph = document.createElement('p');
    paragraph.append(line === '' ? document.createElement('br') : line);
    field.append(paragraph);
  }
  show(field);
  if (offset !== undefined) {
    field.focus();
    const last = field.lastElementChild?.firstChild;
    document.getSelection()?.collapse(last instanceof Text ? last : field.lastElementChild, offset);
  }
  return field;
};

const typedIn = (field: HTMLElement): TypedTrigger => {
  const typed = TypedTrigger.in(field, () => SELECTORS);
  if (!typed) { throw new Error('no // before the caret'); }
  return typed;
};

/** The `//` typed in a textarea holding `value`, and taken out of it, before the page removes the textarea */
const takenOut = (value: string, caret = value.length): TypedTrigger => {
  const field = textarea(value, caret);
  const typed = typedIn(field);
  typed.markRemoved();
  field.remove();
  return typed;
};

/** The text on each side of the caret the `//` was followed to */
const around = (point: unknown): [string, string] | null => {
  if (!(point instanceof Range)) { return null; }
  const text = point.startContainer.textContent ?? '';
  return [text.slice(0, point.startOffset), text.slice(point.startOffset)];
};

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('isGone', () => {
  it('a field out of the page, or left in it without a box, itself or by what holds it', () => {
    const field = textarea('');
    expect(isGone(field)).toBe(false);
    field.style.display = 'none';
    expect(isGone(field)).toBe(true);
    field.style.display = '';
    document.body.style.display = 'none';
    expect(isGone(field)).toBe(true);
    document.body.style.display = '';
    field.remove();
    expect(isGone(field)).toBe(true);
  });
});

describe('The // right before the caret of a field', () => {
  it.each([
    ['at the start', '//', 2], ['after a space', 'Hi //', 5], ['before the rest of a draft', 'Hi //there', 5]
  ])('is one the user typed %s', (_where, value, caret) => {
    expect(TypedTrigger.in(textarea(value, caret), () => SELECTORS)).not.toBeNull();
  });

  it.each([
    ['of a URL', 'https://', 8], ['the caret is not after', 'Hi //there', 10], ['of which one slash is there', 'Hi /', 4]
  ])('is none: %s', (_which, value, caret) => {
    expect(TypedTrigger.in(textarea(value, caret), () => SELECTORS)).toBeNull();
  });

  it('is not read in a password', () => {
    const field = show(document.createElement('input'));
    field.type = 'password';
    field.value = '//';
    const read = vi.spyOn(field, 'value', 'get');
    expect(TypedTrigger.in(field, () => SELECTORS)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });
});

describe('The // still in the text, its field replaced', () => {
  const replaced = (value: string, caret = value.length): TypedTrigger => {
    const field = textarea(value, caret);
    const typed = typedIn(field);
    field.remove();
    return typed;
  };

  it('is followed into a new field with the same text, the focus, and the caret right after it', async () => {
    const typed = replaced('Hi //there', 5);
    const next = editor(['Hi //there'], 5);
    await expect(typed.next(wanted)).resolves.toEqual({ field: next, point: null });
    expect(typed.field).toBe(next);
  });

  it('waits for the text, then the caret, that come a little later', async () => {
    const typed = replaced('Hi //');
    const next = editor([''], 0);
    const followed = typed.next(wanted);
    await vi.advanceTimersByTimeAsync(200);
    next.innerHTML = '<p>Hi\u00a0//</p>';
    await vi.advanceTimersByTimeAsync(200);
    expect(typed.field).not.toBe(next);
    document.getSelection()?.collapse(next.querySelector('p')?.firstChild ?? null, 5);
    await vi.advanceTimersByTimeAsync(50);
    await expect(followed).resolves.toMatchObject({ field: next });
  });

  it.each([
    ['its caret at the start', () => editor(['Hi //'], 0)],
    ['its caret between the slashes', () => editor(['Hi //'], 4)],
    ['no focus', () => { const field = textarea('Hi //'); field.blur(); return field; }],
    ['another text that ends with a //', () => editor(['Notes //'], 8)],
    ['the text, and more', () => editor(['Hi //', 'and more'], 0)],
  ])('is not followed into a field with %s, looked for a second and no more', async (_which, other) => {
    const typed = replaced('Hi //');
    other();
    const looks = vi.spyOn(document, 'querySelectorAll');
    const followed = typed.next(wanted);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(followed).resolves.toBeNull();
    looks.mockClear();
    await vi.advanceTimersByTimeAsync(5000);
    expect(looks).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('is not followed once the user went on, nor once it is not wanted any more', async () => {
    const typed = replaced('Hi //');
    const followed = typed.next(wanted);
    typed.drop();
    await expect(followed).resolves.toBeNull();
    editor(['Hi //'], 5);
    await expect(typed.next(wanted)).resolves.toBeNull();
    await expect(replaced('Hi //').next(() => false)).resolves.toBeNull();
  });
});

describe('The // taken out of the text, its field then replaced', () => {
  it.each([
    ['an empty field', '//', 2, [''], null],
    ['the end of a draft', 'Hi //', 5, ['Hi '], ['Hi ', '']],
    ['the middle of a draft', 'Hi //there', 5, ['Hi there'], ['Hi ', 'there']],
    ['a line of a longer draft', 'One\n\nTwo //three\nFour', 11, ['One', '', 'Two three', 'Four'], ['Two ', 'three']],
    ['the start of a line', 'One\n//Two', 6, ['One', 'Two'], ['', 'Two']],
  ])('is followed with no focus, the caret where it was: %s', async (_where, value, caret, lines, sides) => {
    const typed = takenOut(value, caret);
    const next = editor(lines);
    const followed = await typed.next(wanted);
    expect(followed?.field).toBe(next);
    expect(around(followed?.point)).toEqual(sides);
  });

  it('keeps the caret the page put at that place', async () => {
    const typed = takenOut('//');
    const next = editor([''], 0);
    const followed = await typed.next(wanted);
    expect(followed?.point).toMatchObject({ startContainer: next.querySelector('p'), startOffset: 0 });
  });

  it('is followed into a textarea, at the same offset', async () => {
    const typed = takenOut('Hi //there', 5);
    const next = textarea('Hi there');
    await expect(typed.next(wanted)).resolves.toEqual({ field: next, point: { start: 3, end: 3 } });
  });

  it('is followed again when the page replaces the new field', async () => {
    const typed = takenOut('Hi //');
    const first = editor(['Hi ']);
    await typed.next(wanted);
    first.remove();
    const second = editor(['Hi ']);
    await expect(typed.next(wanted)).resolves.toMatchObject({ field: second });
  });

  it('is not followed into a field that showed already, one that holds a draft, or one that takes no Prompt', async () => {
    const beside = editor(['']);
    const typed = takenOut('//');
    editor(['Notes //']);
    const locked = show(document.createElement('textarea'));
    locked.disabled = true;
    const button = show(document.createElement('input'));
    button.type = 'submit';
    const hidden = document.createElement('textarea');
    document.body.append(hidden);
    const followed = typed.next(wanted);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(followed).resolves.toBeNull();
    expect(beside.isConnected).toBe(true);
  });

  it('is not followed into one of two new fields that both hold the text: which is the user\'s cannot be told', async () => {
    const typed = takenOut('//');
    editor(['']);
    editor(['']);
    const followed = typed.next(wanted);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(followed).resolves.toBeNull();
  });
});
