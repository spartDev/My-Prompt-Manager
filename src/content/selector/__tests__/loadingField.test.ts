/**
 * Which field takes the place of the one ChatGPT shows while it loads, and where its caret goes. The
 * page's handler and the exchange itself are in tests/e2e/content/loading-field.spec.ts.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getAllSupportedHostnames } from '../../../config/platforms';
import { heardOn, replacementOf, slashTargets } from '../loadingField';

const CHATGPT = 'chatgpt.com';

/** Shows `field`: the test DOM lays nothing out */
const show = <T extends HTMLElement>(field: T, parent: HTMLElement = document.body): T => {
  field.getClientRects = () => [new DOMRect(0, 0, 400, 60)] as unknown as DOMRectList;
  parent.append(field);
  return field;
};
const textarea = (value: string, marked = true): HTMLTextAreaElement => {
  const field = document.createElement('textarea');
  field.value = value;
  if (marked) {
    field.dataset.hasText = String(value !== '');
  }
  return field;
};
/** ChatGPT's editor: one paragraph per line, one text node in each */
const editor = (text: string): HTMLElement => {
  const field = document.createElement('div');
  field.className = 'ProseMirror';
  field.setAttribute('contenteditable', 'true');
  field.innerHTML = text.split('\n').map((line) => `<p>${line || '<br>'}</p>`).join('');
  return field;
};

describe('heardOn', () => {
  const hosts = [...getAllSupportedHostnames(), 'custom-site.example', 'chatgpt.com.example', ''];

  it('is the window for the loading field of ChatGPT, the document on every other Platform and on a Custom site', () => {
    const loading = textarea('');
    expect(hosts.filter((host) => heardOn(loading, host) === window)).toEqual([CHATGPT]);
    expect(hosts.filter((host) => heardOn(loading, host) !== window && heardOn(loading, host) !== document)).toEqual([]);
    expect(hosts.filter((host) => slashTargets(host).includes(window))).toEqual([CHATGPT]);
    expect(hosts.filter((host) => slashTargets(host)[0] !== document)).toEqual([]);
  });

  it('is the document for the editor of ChatGPT, and for a <textarea> it does not mark', () => {
    expect([editor(''), textarea('', false)].map((field) => heardOn(field, CHATGPT))).toEqual([document, document]);
  });
});

describe('replacementOf', () => {
  let old: HTMLTextAreaElement;

  beforeEach(() => {
    old = show(textarea('Hi there'));
  });
  afterEach(() => {
    document.body.innerHTML = '';
    history.replaceState(null, '', '/');
  });

  it('follows nothing on another Platform or a Custom site, nor from a field ChatGPT does not mark as loading', () => {
    expect(replacementOf(old, 'claude.ai')).toBeNull();
    expect(replacementOf(old, 'custom-site.example')).toBeNull();
    expect(replacementOf(show(textarea('', false)), CHATGPT)).toBeNull();
    expect(replacementOf(show(editor('')), CHATGPT)).toBeNull();
  });

  it.each([
    ['Hi there', 3, 0, 3],
    ['', 0, 0, 0],
    ['One\n\nThree', 4, 1, 0],
    ['One\n\nThree', 7, 2, 2]
  ])('finds the editor that holds %j, its caret at %i in the same place', (text, caret, paragraph, offset) => {
    old.value = text;
    const find = replacementOf(old, CHATGPT);
    old.remove();
    const next = show(editor(text));

    const found = find?.(old, { start: caret, end: caret });
    expect(found?.field).toBe(next);
    const place = found?.point as Range;
    expect(next.children[paragraph].contains(place.startContainer)).toBe(true);
    expect([place.startOffset, place.collapsed]).toEqual([offset, true]);
  });

  it('puts the caret after the text when the user was never in the loading field', () => {
    const find = replacementOf(old, CHATGPT);
    old.remove();
    show(editor('Hi there'));
    expect(find?.(old, null)?.point).toMatchObject({ startOffset: 'Hi there'.length });
  });

  it('finds another loading field, then the editor that follows it', () => {
    const find = replacementOf(old, CHATGPT);
    old.remove();
    const second = show(textarea('Hi there'));
    const point = { start: 3, end: 3 };
    expect(find?.(old, point)).toEqual({ field: second, point });
    second.remove();
    const next = show(editor('Hi there'));
    expect(find?.(second, point)?.field).toBe(next);
    // The editor itself is not followed
    next.remove();
    show(editor('Hi there'));
    expect(find?.(next, point)).toBeNull();
  });

  const dialog = (): HTMLElement => {
    const box = document.createElement('div');
    box.setAttribute('role', 'dialog');
    document.body.append(box);
    return box;
  };
  it.each<[string, () => void]>([
    ['no field', () => undefined],
    ['another text', () => show(editor('Hi //there'))],
    ['an editor that does not show', () => { show(editor('Hi there')).getClientRects = () => [] as unknown as DOMRectList; }],
    ['two editors', () => { show(editor('Hi there')); show(editor('')); }],
    ['an editor in a dialog', () => show(editor('Hi there'), dialog())],
    ['a field ChatGPT does not mark', () => show(textarea('Hi there', false))],
    ['the same text in other paragraphs', () => { show(editor('')).innerHTML = '<div><p>Hi there</p></div>'; }],
    ['another address', () => { show(editor('Hi there')); history.replaceState(null, '', '/c/another'); }]
  ])('finds none with %s', (_name, exchange) => {
    const find = replacementOf(old, CHATGPT);
    old.remove();
    exchange();
    expect(find?.(old, { start: 3, end: 3 })).toBeNull();
  });

  it('finds none when the editor holds the text otherwise than one paragraph per line', () => {
    old.value = 'One\nTwo\nSix';
    const find = replacementOf(old, CHATGPT);
    old.remove();
    show(editor('')).innerHTML = '<div><p>One</p><p>Two</p></div><p>Six</p>';
    expect(find?.(old, { start: 5, end: 5 })).toBeNull();
  });

  it('finds none that showed already when the // was typed', () => {
    show(editor('Hi there'));
    const find = replacementOf(old, CHATGPT);
    old.remove();
    expect(find?.(old, { start: 3, end: 3 })).toBeNull();
  });
});
