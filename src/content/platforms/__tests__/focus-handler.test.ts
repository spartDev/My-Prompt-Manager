/**
 * An Insertion gives its input field the focus, and the page can answer with a focus handler of
 * its own: one that selects everything, moves the caret or locks the field. Whatever it does, the
 * Prompt goes where the user left the caret, or over the text the user selected, the rest of the
 * draft stays, and a locked field is left as it was, the Insertion failed (CONTEXT.md, Insertion).
 *
 * In Chromium the Prompt selector has given a contenteditable the focus before any strategy runs
 * (selectInsertionPoint): tests/e2e/content/caret-insertion.spec.ts proves the whole way. Here each
 * strategy is called on its own, on a field that has no focus yet.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { editorCommand } from '../../../test/helpers/editor-command';
import { actAsLexicalEditor } from '../../../test/helpers/lexical-editor';
import { readInputText, textAround, textBeforeCaret } from '../../selector/inputText';
import type { PlatformStrategy } from '../base-strategy';
import { ChatGPTStrategy } from '../chatgpt-strategy';
import { ClaudeStrategy } from '../claude-strategy';
import { CopilotStrategy } from '../copilot-strategy';
import { DefaultStrategy } from '../default-strategy';
import { GeminiStrategy } from '../gemini-strategy';
import { MistralStrategy } from '../mistral-strategy';
import { PerplexityStrategy } from '../perplexity-strategy';

vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  isDebugMode: vi.fn().mockReturnValue(false),
  showDebugNotification: vi.fn()
}));

const DRAFT = 'before selected after';

type TextControl = HTMLTextAreaElement | HTMLInputElement;
const isTextControl = (field: HTMLElement): field is TextControl =>
  field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement;

/** The text node the draft is in, in a contenteditable field */
const draftNode = (field: HTMLElement): Text => {
  let node: Node = field;
  while (node.firstChild) {
    node = node.firstChild;
  }
  return node as Text;
};

/** Selects the draft from `start` to `end`, as the user or a focus handler does */
const select = (field: HTMLElement, start: number, end: number): void => {
  if (isTextControl(field)) {
    field.setSelectionRange(start, end);
  } else {
    document.getSelection()?.setBaseAndExtent(draftNode(field), start, draftNode(field), end);
  }
};

const control = (tag: 'textarea' | 'input') => (): HTMLElement =>
  Object.assign(document.createElement(tag), { value: DRAFT });

/** The same field in a page served as application/xhtml+xml, which keeps its tag name lowercase */
const inXhtml = (make: () => HTMLElement) => (): HTMLElement => {
  const field = make();
  return Object.defineProperty(field, 'tagName', { value: field.tagName.toLowerCase() });
};

/** A contenteditable field, its draft in one paragraph, over the page's editing command or without one */
const editable = (execCommand: ((field: HTMLElement) => Document['execCommand']) | null) => (): HTMLElement => {
  const field = document.createElement('div');
  field.setAttribute('contenteditable', 'true');
  field.setAttribute('role', 'textbox');
  document.execCommand = execCommand ? execCommand(field) : vi.fn().mockReturnValue(false);
  // After the stand-in for the Lexical editor, which starts empty
  field.innerHTML = `<p><span>${DRAFT}</span></p>`;
  return field;
};

/** A contenteditable field with the class its Platform's editor has */
const editorOf = (className: string) => (): HTMLElement => Object.assign(editable(editorCommand)(), { className });

/**
 * Gemini's editor with its Quill instance on it. As Quill does, `getSelection(true)` gives the
 * editor the focus, then reads the page's selection; its text ends with a line break of its own.
 */
const quillEditor = (): HTMLElement => {
  const field = editorOf('ql-editor')();
  const quill = {
    getSelection: (focus = false) => {
      if (focus) {
        field.focus();
      }
      const selection = document.getSelection();
      const around = selection?.rangeCount ? textAround(field, selection.getRangeAt(0)) : null;
      return around ? { index: around.before.length, length: DRAFT.length - around.before.length - around.after.length } : null;
    },
    getText: () => `${draftNode(field).data}\n`,
    getLength: () => draftNode(field).length + 1,
    deleteText: (index: number, length: number) => { draftNode(field).deleteData(index, length); },
    insertText: (index: number, text: string) => { draftNode(field).insertData(index, text); },
    setSelection: (index: number, length = 0) => { select(field, index, index + length); }
  };
  return Object.assign(field, { __quill: quill });
};

const FIELDS: { name: string; strategy: () => PlatformStrategy; make: () => HTMLElement }[] = [
  { name: 'DefaultStrategy, a <textarea>', strategy: () => new DefaultStrategy('example.com'), make: control('textarea') },
  { name: 'DefaultStrategy, an <input>', strategy: () => new DefaultStrategy('example.com'), make: control('input') },
  { name: 'DefaultStrategy, a <textarea> of an XHTML page', strategy: () => new DefaultStrategy('example.com'), make: inXhtml(control('textarea')) },
  { name: 'DefaultStrategy, an <input> of an XHTML page', strategy: () => new DefaultStrategy('example.com'), make: inXhtml(control('input')) },
  { name: 'DefaultStrategy, a contenteditable', strategy: () => new DefaultStrategy('example.com'), make: editable(editorCommand) },
  { name: 'DefaultStrategy, a contenteditable with no editing command', strategy: () => new DefaultStrategy('example.com'), make: editable(null) },
  { name: 'LexicalStrategy, a <textarea>', strategy: () => new PerplexityStrategy('www.perplexity.ai'), make: control('textarea') },
  { name: 'LexicalStrategy, an <input>', strategy: () => new PerplexityStrategy('www.perplexity.ai'), make: control('input') },
  { name: 'LexicalStrategy, its editor', strategy: () => new PerplexityStrategy('www.perplexity.ai'), make: editable(actAsLexicalEditor) },
  { name: 'LexicalStrategy, a contenteditable that takes no paste', strategy: () => new PerplexityStrategy('www.perplexity.ai'), make: editable(editorCommand) },
  { name: 'ClaudeStrategy, its editor', strategy: () => new ClaudeStrategy('claude.ai'), make: editorOf('ProseMirror') },
  { name: 'GeminiStrategy, its editor', strategy: () => new GeminiStrategy('gemini.google.com'), make: editorOf('ql-editor') },
  { name: 'GeminiStrategy, its Quill instance', strategy: () => new GeminiStrategy('gemini.google.com'), make: quillEditor },
  { name: 'ChatGPTStrategy, its <textarea>', strategy: () => new ChatGPTStrategy('chatgpt.com'), make: control('textarea') },
  { name: 'CopilotStrategy, its <textarea>', strategy: () => new CopilotStrategy('copilot.microsoft.com'), make: control('textarea') },
  { name: 'MistralStrategy, its <textarea>', strategy: () => new MistralStrategy('chat.mistral.ai'), make: control('textarea') },
  { name: 'ChatGPTStrategy, its editor', strategy: () => new ChatGPTStrategy('chatgpt.com'), make: editable(editorCommand) },
  { name: 'MistralStrategy, its editor', strategy: () => new MistralStrategy('chat.mistral.ai'), make: editable(editorCommand) }
];

const HANDLERS: { does: string; onFocus: (field: HTMLElement) => void }[] = [
  { does: 'selects everything', onFocus: (field) => { select(field, 0, DRAFT.length); } },
  { does: 'moves the caret to the start', onFocus: (field) => { select(field, 0, 0); } },
  { does: 'moves the caret to the end', onFocus: (field) => { select(field, DRAFT.length, DRAFT.length); } }
];

const LEFT: { left: string; start: number; end: number }[] = [
  { left: 'the caret at the start', start: 0, end: 0 },
  { left: 'the caret in the middle', start: 7, end: 7 },
  { left: 'a selection', start: 7, end: 15 }
];

describe.each(FIELDS)('$name: the page has a focus handler of its own', ({ strategy, make }) => {
  let field: HTMLElement;
  let elsewhere: HTMLButtonElement;
  let focused: number;

  /** The focus is elsewhere, as it is in the Prompt selector, and the page hears the field take it */
  const onFocus = (handler: (field: HTMLElement) => void): void => {
    elsewhere.focus();
    field.addEventListener('focus', () => {
      focused += 1;
      handler(field);
    });
  };

  beforeEach(() => {
    focused = 0;
    elsewhere = document.createElement('button');
    field = make();
    document.body.append(elsewhere, field);
  });

  afterEach(() => {
    field.remove();
    elsewhere.remove();
  });

  describe.each(HANDLERS)('one that $does', ({ onFocus: handler }) => {
    it.each(LEFT)('the user left $left: the Prompt goes there, and the rest of the draft stays', async ({ start, end }) => {
      onFocus(handler);
      select(field, start, end);

      const result = await strategy().insert(field, 'PROMPT ');

      expect(focused).toBe(1);
      expect(result.success).toBe(true);
      expect(readInputText(field)).toBe(`${DRAFT.slice(0, start)}PROMPT ${DRAFT.slice(end)}`);
      expect(textBeforeCaret(field)).toBe(`${DRAFT.slice(0, start)}PROMPT `);
    });
  });

  it('one that locks the field: the Insertion fails, and the field is left as it was', async () => {
    onFocus(() => {
      if (isTextControl(field)) {
        field.readOnly = true;
      } else {
        field.setAttribute('contenteditable', 'false');
      }
    });
    select(field, 7, 7);
    const held = field.innerHTML;
    const heard = vi.fn();
    field.addEventListener('input', heard);

    const result = await strategy().insert(field, 'PROMPT ');

    expect(focused).toBe(1);
    expect(result).toEqual({ success: false, error: 'The input field holds no editable text' });
    expect(readInputText(field)).toBe(DRAFT);
    expect(field.innerHTML).toBe(held);
    expect(heard).not.toHaveBeenCalled();
  });
});
