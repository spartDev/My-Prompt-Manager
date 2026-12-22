/**
 * Unit tests for DefaultStrategy
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { editorCommand, MULTILINE_PROMPT } from '../../../test/helpers/editor-command';
import { expectNoMarkupIn, HOSTILE_TEXTS } from '../../../test/helpers/hostile-text';
import { readInputText, textAround, textBeforeCaret } from '../../selector/inputText';
import type { UIElementFactory } from '../../ui/element-factory';
import { DefaultStrategy } from '../default-strategy';

// Mock Logger
vi.mock('../../utils/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
  isDebugMode: vi.fn().mockReturnValue(false),
  showDebugNotification: vi.fn()
}));


describe('DefaultStrategy', () => {
  let strategy: DefaultStrategy;
  let mockTextarea: HTMLTextAreaElement;
  let mockInput: HTMLInputElement;
  let mockContentEditableDiv: HTMLElement;
  let mockUIFactory: UIElementFactory;

  beforeEach(() => {
    strategy = new DefaultStrategy();
    
    mockTextarea = document.createElement('textarea');
    mockInput = document.createElement('input');
    mockInput.type = 'text';
    
    mockContentEditableDiv = document.createElement('div');
    mockContentEditableDiv.contentEditable = 'true';
    
    mockUIFactory = {
      createFloatingIcon: vi.fn().mockReturnValue(document.createElement('button'))
    } as any;

    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('constructor', () => {
    it('should create Default strategy with correct configuration', () => {
      expect(strategy.name).toBe('default');
      expect(strategy.priority).toBe(0);
      expect(strategy.getSelectors()).toEqual([
        'textarea',
        'input[type="text"]',
        'div[contenteditable="true"]',
        '[role="textbox"]'
      ]);
    });
  });

  describe('canHandle', () => {
    it('should always return true as fallback strategy', () => {
      expect(strategy.canHandle(mockTextarea)).toBe(true);
      expect(strategy.canHandle(mockInput)).toBe(true);
      expect(strategy.canHandle(mockContentEditableDiv)).toBe(true);
      expect(strategy.canHandle(document.createElement('div'))).toBe(true);
      expect(strategy.canHandle(document.createElement('span'))).toBe(true);
    });
  });

  describe('getSelectors', () => {
    it('should return generic selectors', () => {
      const selectors = strategy.getSelectors();
      expect(selectors).toContain('textarea');
      expect(selectors).toContain('input[type="text"]');
      expect(selectors).toContain('div[contenteditable="true"]');
      expect(selectors).toContain('[role="textbox"]');
    });
  });

  describe('createIcon', () => {
    it('should create floating icon using UI factory', () => {
      const icon = strategy.createIcon(mockUIFactory);
      
      expect(mockUIFactory.createFloatingIcon).toHaveBeenCalled();
      expect(icon).toBeInstanceOf(HTMLElement);
    });
  });

  describe('insert', () => {
    beforeEach(() => {
      // Mock DOM methods
      vi.spyOn(mockTextarea, 'focus').mockImplementation(() => undefined);
      vi.spyOn(mockTextarea, 'dispatchEvent').mockImplementation(() => true);
      vi.spyOn(mockInput, 'focus').mockImplementation(() => undefined);
      vi.spyOn(mockInput, 'dispatchEvent').mockImplementation(() => true);
      vi.spyOn(mockContentEditableDiv, 'focus').mockImplementation(() => undefined);
      vi.spyOn(mockContentEditableDiv, 'dispatchEvent').mockImplementation(() => true);
    });

    it('should insert content into textarea', async () => {
      const result = await strategy.insert(mockTextarea, 'test content');
      
      expect(result.success).toBe(true);
      expect(result.method).toBe('default');
      expect(mockTextarea.value).toBe('test content');
      expect(mockTextarea.focus).toHaveBeenCalled();
    });

    it('should insert content into input', async () => {
      const result = await strategy.insert(mockInput, 'test content');
      
      expect(result.success).toBe(true);
      expect(result.method).toBe('default');
      expect(mockInput.value).toBe('test content');
      expect(mockInput.focus).toHaveBeenCalled();
    });

    it('should insert content into contenteditable div', async () => {
      const result = await strategy.insert(mockContentEditableDiv, 'test content');
      
      expect(result.success).toBe(true);
      expect(result.method).toBe('default');
      expect(mockContentEditableDiv.textContent).toBe('test content');
      expect(mockContentEditableDiv.focus).toHaveBeenCalled();
    });

    it('should dispatch input and change events for textarea', async () => {
      await strategy.insert(mockTextarea, 'test content');
      
      expect(mockTextarea.dispatchEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'input',
          bubbles: true
        })
      );
      expect(mockTextarea.dispatchEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'change',
          bubbles: true
        })
      );
    });

    it('should dispatch input and change events for input', async () => {
      await strategy.insert(mockInput, 'test content');
      
      expect(mockInput.dispatchEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'input',
          bubbles: true
        })
      );
      expect(mockInput.dispatchEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'change',
          bubbles: true
        })
      );
    });

    it('should dispatch input event for contenteditable div', async () => {
      await strategy.insert(mockContentEditableDiv, 'test content');
      
      expect(mockContentEditableDiv.dispatchEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'input',
          bubbles: true
        })
      );
    });

    it('reports failure on an element that holds no editable text, and sets no content', async () => {
      const unknownElement = document.createElement('span');
      vi.spyOn(unknownElement, 'focus').mockImplementation(() => undefined);
      vi.spyOn(unknownElement, 'dispatchEvent').mockImplementation(() => true);

      const result = await strategy.insert(unknownElement, 'test content');

      // A success here would count a use for an Insertion that put nothing in (My-Prompt-Manager-etsf)
      expect(result).toEqual({ success: false, error: 'The input field holds no editable text' });
      expect(unknownElement.textContent).toBe('');
    });

    it('should handle errors gracefully', async () => {
      vi.spyOn(mockTextarea, 'focus').mockImplementation(() => {
        throw new Error('Focus failed');
      });
      
      const result = await strategy.insert(mockTextarea, 'test content');
      
      expect(result.success).toBe(false);
      expect(result.error).toBe('Focus failed');
    });

    it('should log debug message on successful insertion', async () => {
      const Logger = await import('../../utils/logger');
      
      await strategy.insert(mockTextarea, 'test content');
      
      expect(Logger.debug).toHaveBeenCalledWith('[default] Default insertion successful', {});
    });

    it('should log error message on failed insertion', async () => {
      const Logger = await import('../../utils/logger');
      const error = new Error('Test error');
      
      vi.spyOn(mockTextarea, 'focus').mockImplementation(() => {
        throw error;
      });
      
      await strategy.insert(mockTextarea, 'test content');
      
      expect(Logger.error).toHaveBeenCalledWith('[default] Default insertion failed', error, {});
    });
  });

  describe('fallback behavior', () => {
    it('handles any element type, and reports failure on one that holds no editable text', async () => {
      const elements = [
        document.createElement('div'),
        document.createElement('span'),
        document.createElement('p'),
        document.createElement('section')
      ];

      for (const element of elements) {
        vi.spyOn(element, 'focus').mockImplementation(() => undefined);
        vi.spyOn(element, 'dispatchEvent').mockImplementation(() => true);

        expect(strategy.canHandle(element)).toBe(true);

        const result = await strategy.insert(element, 'test');
        expect(result.success).toBe(false);
        expect(element.textContent).toBe('');
      }
    });

    it('should have lowest priority', () => {
      expect(strategy.priority).toBe(0);
    });

    it('should provide generic selectors for common input types', () => {
      const selectors = strategy.getSelectors();
      expect(selectors.length).toBeGreaterThan(0);
      expect(selectors).toContain('textarea');
      expect(selectors).toContain('input[type="text"]');
    });
  });

  describe('element type detection', () => {
    it('should correctly identify textarea elements', async () => {
      const result = await strategy.insert(mockTextarea, 'textarea content');
      expect(mockTextarea.value).toBe('textarea content');
      expect(result.success).toBe(true);
    });

    it('should correctly identify input elements', async () => {
      const result = await strategy.insert(mockInput, 'input content');
      expect(mockInput.value).toBe('input content');
      expect(result.success).toBe(true);
    });

    it('should correctly identify contenteditable elements', async () => {
      const result = await strategy.insert(mockContentEditableDiv, 'contenteditable content');
      expect(mockContentEditableDiv.textContent).toBe('contenteditable content');
      expect(result.success).toBe(true);
    });

    it('should handle mixed case contentEditable attribute', async () => {
      const mixedCaseDiv = document.createElement('div');
      mixedCaseDiv.contentEditable = 'true'; // Set the property directly
      vi.spyOn(mixedCaseDiv, 'focus').mockImplementation(() => undefined);
      vi.spyOn(mixedCaseDiv, 'dispatchEvent').mockImplementation(() => true);
      
      const result = await strategy.insert(mixedCaseDiv, 'mixed case content');
      expect(mixedCaseDiv.textContent).toBe('mixed case content');
      expect(result.success).toBe(true);
    });
  });

  describe.each(HOSTILE_TEXTS)('hostile-looking text %j', (text) => {
    it('is set as the value of a textarea', async () => {
      document.body.appendChild(mockTextarea);

      const result = await strategy.insert(mockTextarea, text);

      expect(result.success).toBe(true);
      expect(mockTextarea.value).toBe(text);
      expectNoMarkupIn(document.body, ['textarea']);

      mockTextarea.remove();
    });

    it('is set as the value of an input', async () => {
      document.body.appendChild(mockInput);

      const result = await strategy.insert(mockInput, text);

      expect(result.success).toBe(true);
      expect(mockInput.value).toBe(text);
      expectNoMarkupIn(document.body, ['input']);

      mockInput.remove();
    });

    it('is set as the text of a contenteditable element', async () => {
      const result = await strategy.insert(mockContentEditableDiv, text);

      expect(result.success).toBe(true);
      expect(mockContentEditableDiv.textContent).toBe(text);
      expectNoMarkupIn(mockContentEditableDiv);
    });
  });
});

describe('DefaultStrategy: a Prompt keeps its line breaks in a rich text editor', () => {
  let editor: HTMLElement;

  beforeEach(() => {
    editor = document.createElement('div');
    editor.className = 'ProseMirror';
    editor.setAttribute('contenteditable', 'true');
    // An empty editor, with no caret in it
    editor.innerHTML = '<p><br></p>';
    document.body.appendChild(editor);
    document.getSelection()?.removeAllRanges();
  });

  afterEach(() => {
    editor.remove();
  });

  it('handles the editor', () => {
    expect(new DefaultStrategy('example.com').canHandle(editor)).toBe(true);
  });

  it('goes through the editing command, so the editor builds a paragraph per line', async () => {
    document.execCommand = editorCommand(editor);

    const result = await new DefaultStrategy('example.com').insert(editor, MULTILINE_PROMPT);

    expect(result.success).toBe(true);
    expect(document.execCommand).toHaveBeenCalledWith('insertText', false, MULTILINE_PROMPT);
    expect(readInputText(editor)).toBe(MULTILINE_PROMPT);
    expect(Array.from(editor.children).map((child) => child.textContent)).toEqual([
      '  You are a reviewer.', 'End with a verdict.', '', 'Diff:', ''
    ]);
  });

  it('writes the lines itself, one <br> between two, when the editing command is refused', async () => {
    document.execCommand = vi.fn().mockReturnValue(false);

    const result = await new DefaultStrategy('example.com').insert(editor, MULTILINE_PROMPT);

    expect(result.success).toBe(true);
    expect(readInputText(editor)).toBe(MULTILINE_PROMPT);
    expect(editor.textContent).not.toContain('\n');
  });

  it('fails when the editor does not keep the text', async () => {
    document.execCommand = vi.fn().mockReturnValue(false);
    editor.addEventListener('input', () => {
      editor.textContent = 'rewritten by the page';
    });

    const result = await new DefaultStrategy('example.com').insert(editor, MULTILINE_PROMPT);

    expect(result.success).toBe(false);
  });

  it.each(HOSTILE_TEXTS)('inserts hostile-looking text %j as text', async (text) => {
    document.execCommand = editorCommand(editor);

    await new DefaultStrategy('example.com').insert(editor, text);

    expect(readInputText(editor)).toBe(text);
    // The paragraph is the stand-in editor's own structure
    expectNoMarkupIn(editor, ['p']);
  });
});

describe('DefaultStrategy: an Insertion goes where the caret is', () => {
  let textarea: HTMLTextAreaElement;

  beforeEach(() => {
    textarea = document.createElement('textarea');
    document.body.appendChild(textarea);
  });

  afterEach(() => {
    textarea.remove();
  });

  it('keeps the text before and after the caret of a textarea, and leaves the caret after the Prompt', async () => {
    textarea.value = 'before after';
    textarea.setSelectionRange(7, 7);

    const result = await new DefaultStrategy('example.com').insert(textarea, 'PROMPT ');

    expect(result.success).toBe(true);
    expect(textarea.value).toBe('before PROMPT after');
    expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([14, 14]);
  });

  it('replaces the text selected in a textarea', async () => {
    textarea.value = 'before selected after';
    textarea.setSelectionRange(7, 15);

    await new DefaultStrategy('example.com').insert(textarea, 'PROMPT');

    expect(textarea.value).toBe('before PROMPT after');
    expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([13, 13]);
  });

  describe('in a contenteditable', () => {
    let field: HTMLElement;

    /** Puts the caret, or a selection, in the only text node of the field. */
    const select = (start: number, end = start): void => {
      const text = field.firstChild as Text;
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, end);
      const selection = document.getSelection() as Selection;
      selection.removeAllRanges();
      selection.addRange(range);
    };

    beforeEach(() => {
      field = document.createElement('div');
      field.setAttribute('contenteditable', 'true');
      field.textContent = 'before after';
      document.body.appendChild(field);
      document.getSelection()?.removeAllRanges();
    });

    afterEach(() => {
      field.remove();
    });

    it('keeps the text before and after the caret, through the editing command', async () => {
      document.execCommand = editorCommand(field);
      select(7);

      const result = await new DefaultStrategy('example.com').insert(field, 'PROMPT ');

      expect(result.success).toBe(true);
      expect(document.execCommand).toHaveBeenCalledWith('insertText', false, 'PROMPT ');
      expect(readInputText(field)).toBe('before PROMPT after');
      expect(textBeforeCaret(field)).toBe('before PROMPT ');
    });

    it('replaces the selected text', async () => {
      document.execCommand = editorCommand(field);
      select(7, 12);

      await new DefaultStrategy('example.com').insert(field, 'PROMPT');

      expect(readInputText(field)).toBe('before PROMPT');
    });

    it('goes after what the field holds when the caret is not in the field', async () => {
      document.execCommand = editorCommand(field);

      const result = await new DefaultStrategy('example.com').insert(field, ' PROMPT');

      expect(result.success).toBe(true);
      expect(readInputText(field)).toBe('before after PROMPT');
    });

    it('writes the text itself around the caret, line breaks included, when the editing command is refused', async () => {
      document.execCommand = vi.fn().mockReturnValue(false);
      select(7);

      const result = await new DefaultStrategy('example.com').insert(field, 'one\ntwo ');

      expect(result.success).toBe(true);
      expect(readInputText(field)).toBe('before one\ntwo after');
      expect(textBeforeCaret(field)).toBe('before one\ntwo ');
    });

    it('leaves the caret at the start of the line after a Prompt that ends with a line break, when it writes the text itself', async () => {
      document.execCommand = vi.fn().mockReturnValue(false);
      select(7);

      await new DefaultStrategy('example.com').insert(field, 'PROMPT\n');

      expect(readInputText(field)).toBe('before PROMPT\nafter');
      const caret = document.getSelection()?.getRangeAt(0) as Range;
      expect(caret.collapsed).toBe(true);
      expect(textAround(field, caret)).toEqual({ before: 'before PROMPT\n', after: 'after' });
    });

    it('tells the page of the Prompt alone when it writes the text itself, not of the text around it', async () => {
      document.execCommand = vi.fn().mockReturnValue(false);
      select(7);
      const heard: (string | null)[] = [];
      field.addEventListener('input', (event) => heard.push((event as InputEvent).data));

      await new DefaultStrategy('example.com').insert(field, 'PROMPT ');

      // An editor that takes the data of an input event as new text would insert the draft again
      expect(heard).toEqual(['PROMPT ']);
    });

    it('fails, and writes nothing over the field, when the page does not keep the text', async () => {
      document.execCommand = vi.fn().mockReturnValue(false);
      select(7);
      field.addEventListener('input', () => {
        field.textContent = 'rewritten by the page';
      });

      const result = await new DefaultStrategy('example.com').insert(field, 'PROMPT ');

      expect(result.success).toBe(false);
    });
  });
});

/**
 * Stands in for `document.execCommand` in a contenteditable="plaintext-only" field, simplified:
 * `insertText` puts the text in place of what is selected as one text node, its line breaks kept
 * as characters, and leaves the caret right after it. Chromium 158 lays the lines out as <div>
 * blocks instead (`before|after` and 'one\ntwo\n\nthree ' give
 * `before one<div>two</div><div><br></div><div>three after</div>`), which custom-site.spec.ts
 * checks in the browser. The simplification is enough here: readInputText reads both layouts as
 * the same text, so the strategy's own checks pass or fail alike. A command is refused when the
 * selection is not in the field, and any other command is refused.
 */
const plainTextCommand = (field: HTMLElement) =>
  vi.fn((command: string, _showUi?: boolean, value?: string): boolean => {
    const selection = field.ownerDocument.getSelection();
    if (command !== 'insertText' || !selection || selection.rangeCount === 0) {
      return false;
    }
    const range = selection.getRangeAt(0);
    if (!field.contains(range.startContainer) || !field.contains(range.endContainer)) {
      return false;
    }
    range.deleteContents();
    const text = field.ownerDocument.createTextNode(value ?? '');
    range.insertNode(text);
    selection.collapse(text, text.length);
    return true;
  });

// My-Prompt-Manager-etsf: the contentEditable of such a field reads 'plaintext-only', not 'true',
// and the Insertion put nothing in it while it reported success
describe('DefaultStrategy: a contenteditable="plaintext-only" field', () => {
  let field: HTMLElement;
  let strategy: DefaultStrategy;

  /** Puts the caret, or a selection, in the only text node of the field. */
  const select = (start: number, end = start): void => {
    const text = field.firstChild as Text;
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, end);
    const selection = document.getSelection() as Selection;
    selection.removeAllRanges();
    selection.addRange(range);
  };

  beforeEach(() => {
    strategy = new DefaultStrategy('example.com');
    // A field a custom site's [role="textbox"] finds
    field = document.createElement('div');
    field.setAttribute('contenteditable', 'plaintext-only');
    field.setAttribute('role', 'textbox');
    field.textContent = 'before after';
    document.body.appendChild(field);
    document.getSelection()?.removeAllRanges();
  });

  afterEach(() => {
    field.remove();
  });

  it('inserts the Prompt where the caret is, through the editing command', async () => {
    document.execCommand = plainTextCommand(field);
    select(7);
    expect(field.contentEditable).toBe('plaintext-only');

    const result = await strategy.insert(field, 'PROMPT ');

    expect(result).toEqual({ success: true, method: 'default' });
    expect(document.execCommand).toHaveBeenCalledWith('insertText', false, 'PROMPT ');
    expect(readInputText(field)).toBe('before PROMPT after');
    expect(textBeforeCaret(field)).toBe('before PROMPT ');
  });

  it('replaces the selected text', async () => {
    document.execCommand = plainTextCommand(field);
    select(7, 12);

    await strategy.insert(field, 'PROMPT');

    expect(readInputText(field)).toBe('before PROMPT');
    expect(textBeforeCaret(field)).toBe('before PROMPT');
  });

  it('goes after what the field holds when the caret is not in the field', async () => {
    document.execCommand = plainTextCommand(field);

    const result = await strategy.insert(field, ' PROMPT');

    expect(result.success).toBe(true);
    expect(readInputText(field)).toBe('before after PROMPT');
  });

  it('keeps the Prompt Verbatim: the spaces at its start and its line breaks, as text', async () => {
    document.execCommand = plainTextCommand(field);
    select(7);

    await strategy.insert(field, MULTILINE_PROMPT);

    expect(readInputText(field)).toBe(`before ${MULTILINE_PROMPT}after`);
    expect(textBeforeCaret(field)).toBe(`before ${MULTILINE_PROMPT}`);
    // The stand-in adds no element, so none here was made by the strategy from the Prompt. In
    // Chromium the field also holds its <div> line layout (custom-site.spec.ts)
    expectNoMarkupIn(field);
  });

  it('writes the text itself around the caret, line breaks included, when the editing command is refused', async () => {
    // src/test/setup.ts refuses every editing command
    select(7);

    const result = await strategy.insert(field, MULTILINE_PROMPT);

    expect(result.success).toBe(true);
    expect(readInputText(field)).toBe(`before ${MULTILINE_PROMPT}after`);
    // The Prompt ends with a line break: the caret is at the start of the line after it
    const caret = document.getSelection()?.getRangeAt(0) as Range;
    expect(caret.collapsed).toBe(true);
    expect(textAround(field, caret)).toEqual({ before: `before ${MULTILINE_PROMPT}`, after: 'after' });
    // One <br> between two lines, written by the strategy itself; the rest is text
    expectNoMarkupIn(field, ['br']);
  });

  it.each(HOSTILE_TEXTS)('inserts hostile-looking text %j as text', async (text) => {
    document.execCommand = plainTextCommand(field);
    field.textContent = '';

    const result = await strategy.insert(field, text);

    expect(result.success).toBe(true);
    expect(readInputText(field)).toBe(text);
    expectNoMarkupIn(field);
  });

  it('fails when the page does not keep the text', async () => {
    select(7);
    field.addEventListener('input', () => {
      field.textContent = 'rewritten by the page';
    });

    const result = await strategy.insert(field, 'PROMPT ');

    expect(result.success).toBe(false);
  });

  it('can be undone: the field takes back the text it held', async () => {
    document.execCommand = plainTextCommand(field);
    select(7);
    await strategy.insert(field, MULTILINE_PROMPT);

    const result = await strategy.restore(field, 'before after');

    expect(result).toEqual({ success: true, method: 'restore-execCommand' });
    expect(readInputText(field)).toBe('before after');
  });
});

// My-Prompt-Manager-etsf: an Insertion that does nothing must say so, or the injector counts a use
describe('DefaultStrategy: an element that holds no editable text', () => {
  const cases: [string, () => HTMLElement][] = [
    ['a <div>', () => document.createElement('div')],
    ['a <span>', () => document.createElement('span')],
    ['a <div role="textbox"> with no contenteditable', () => {
      const element = document.createElement('div');
      element.setAttribute('role', 'textbox');
      return element;
    }],
    ['a contenteditable="false" element', () => {
      const element = document.createElement('div');
      element.setAttribute('contenteditable', 'false');
      return element;
    }]
  ];

  it.each(cases)('reports failure on %s, and writes nothing into it', async (_name, make) => {
    const element = make();
    element.textContent = 'held';
    document.body.appendChild(element);
    document.execCommand = vi.fn().mockReturnValue(true);

    const result = await new DefaultStrategy('example.com').insert(element, 'PROMPT');

    expect(result).toEqual({ success: false, error: 'The input field holds no editable text' });
    expect(element.textContent).toBe('held');
    expect(document.execCommand).not.toHaveBeenCalled();
    element.remove();
  });
});

// My-Prompt-Manager-ikk3: on a Custom site the input field can be the element the user picked. A
// picked <input type="submit" value="Send"> became 'SendPROMPT', and the Insertion reported success
// and counted a use: its value is the button's label, which the page reads back as it was set
describe('DefaultStrategy: an <input> or a <textarea> that takes no Prompt', () => {
  /** The field the keyboard is in before the Insertion: a refusal leaves it there */
  let elsewhere: HTMLTextAreaElement;

  beforeEach(() => {
    elsewhere = document.createElement('textarea');
    document.body.appendChild(elsewhere);
    elsewhere.focus();
  });

  afterEach(() => {
    elsewhere.remove();
  });

  /** Inserts into `field`, in the page, and checks that the Insertion failed and changed nothing */
  const expectRefused = async (field: HTMLInputElement | HTMLTextAreaElement, value: string): Promise<void> => {
    document.body.appendChild(field);
    const heard: string[] = [];
    field.addEventListener('input', () => heard.push('input'));
    field.addEventListener('change', () => heard.push('change'));
    expect(document.activeElement).toBe(elsewhere);

    const result = await new DefaultStrategy('example.com').insert(field, 'PROMPT');

    expect(result).toEqual({ success: false, error: 'The input field holds no editable text' });
    expect(field.value).toBe(value);
    // The page is told of no change, and the keyboard stays where it was: a refused Send button
    // that took the focus would take the user's next Enter
    expect(heard).toEqual([]);
    expect(document.activeElement).toBe(elsewhere);
    field.remove();
  };

  /** Each type, with a value of its own the Insertion must leave as it is */
  const types: [type: string, value: string][] = [
    ['submit', 'Send'],
    ['button', 'Send'],
    ['reset', 'Clear'],
    ['image', 'Send'],
    ['checkbox', 'on'],
    ['radio', 'on'],
    ['hidden', 'draft-42'],
    // The user types in it, but its value is masked and a credential (PROMPT_INPUT_TYPES)
    ['password', 'held'],
    // The browser drops a value it cannot read as one of these: main emptied them, or reset them
    ['number', '3'],
    ['range', '20'],
    ['color', '#112233'],
    ['date', '2026-12-14'],
    ['file', '']
  ];

  it.each(types)('reports failure on an <input type="%s">, and leaves it as it was', async (type, value) => {
    const input = document.createElement('input');
    input.type = type;
    input.value = value;

    await expectRefused(input, value);
  });

  /** A field of a type that takes a Prompt, which the user cannot type in */
  const locked: [name: string, make: () => HTMLInputElement | HTMLTextAreaElement][] = [
    ['a disabled text <input>', () => Object.assign(document.createElement('input'), { disabled: true })],
    ['a read-only text <input>', () => Object.assign(document.createElement('input'), { readOnly: true })],
    ['a read-only search <input>', () => Object.assign(document.createElement('input'), { type: 'search', readOnly: true })],
    ['a disabled <textarea>', () => Object.assign(document.createElement('textarea'), { disabled: true })],
    ['a read-only <textarea>', () => Object.assign(document.createElement('textarea'), { readOnly: true })]
  ];

  it.each(locked)('reports failure on %s, and leaves it as it was', async (_name, make) => {
    const field = make();
    field.value = 'held';

    await expectRefused(field, 'held');
  });
});

/** `field` in the page, holding `value`, and the names of the events the page hears from it */
const inPage = <T extends HTMLInputElement | HTMLTextAreaElement>(field: T, value: string): { field: T; heard: string[] } => {
  document.body.appendChild(field);
  field.value = value;
  const heard: string[] = [];
  field.addEventListener('input', () => heard.push('input'));
  field.addEventListener('change', () => heard.push('change'));
  return { field, heard };
};

// Pull request #841, CodeRabbit: the browser dropped the line breaks of a Prompt put in an <input>.
// The Insertion was said to have failed, and the field held the rest of the Prompt all the same
describe('DefaultStrategy: a Prompt an <input> cannot hold as it is', () => {
  it.each([
    ['a line break in a text <input>', { type: 'text' }, 'First line\nSecond line'],
    ['a line break at the end of a search <input>', { type: 'search' }, 'PROMPT\n'],
    ['a Windows line break in a tel <input>', { type: 'tel' }, 'First line\r\nSecond line'],
    ['a line break in a url <input>', { type: 'url' }, 'First line\nSecond line'],
    ['a space at the end of a url <input>', { type: 'url' }, 'PROMPT '],
    ['a space at the end of an email <input>', { type: 'email' }, 'PROMPT '],
    ['a space after a comma in an <input type="email" multiple>', { type: 'email', multiple: true }, 'First, second']
  ])('fails on %s, and leaves the field as it was', async (_name, kind, prompt) => {
    const { field, heard } = inPage(Object.assign(document.createElement('input'), kind), 'held');

    const result = await new DefaultStrategy('example.com').insert(field, prompt);

    expect(result).toEqual({ success: false, error: 'The input field did not keep the text' });
    expect(field.value).toBe('held');
    expect(heard).toEqual([]);
    field.remove();
  });

  it('still takes a Prompt of several lines in a <textarea>', async () => {
    const { field, heard } = inPage(document.createElement('textarea'), '');

    const result = await new DefaultStrategy('example.com').insert(field, MULTILINE_PROMPT);

    expect(result).toEqual({ success: true, method: 'default' });
    expect(field.value).toBe(MULTILINE_PROMPT);
    expect(heard).toEqual(['input', 'change']);
    field.remove();
  });
});

// Pull request #841, CodeRabbit: takesPrompt was asked before the focus alone, so a field the page
// locks as it takes the focus took the Prompt, and a use was counted
describe('DefaultStrategy: a field the page locks when it takes the focus', () => {
  it.each([
    ['a text <input> made read-only', () => document.createElement('input'), { readOnly: true }],
    ['a text <input> disabled', () => document.createElement('input'), { disabled: true }],
    ['a <textarea> made read-only', () => document.createElement('textarea'), { readOnly: true }]
  ])('fails on %s, and leaves its value as it was', async (_name, make: () => HTMLInputElement | HTMLTextAreaElement, lock) => {
    const { field, heard } = inPage(make(), 'held');
    field.addEventListener('focus', () => Object.assign(field, lock));

    const result = await new DefaultStrategy('example.com').insert(field, 'PROMPT');

    expect(result).toEqual({ success: false, error: 'The input field holds no editable text' });
    expect(field.value).toBe('held');
    expect(heard).toEqual([]);
    field.remove();
  });
});

describe('DefaultStrategy: an <input> the user types text in', () => {
  /** A Prompt of one line: an <input> holds no line break */
  const PROMPT = 'Review this:  “café” & <b>naïve</b>, 50%';

  /** Each type by its attribute; null is none. A missing or unknown type is text to the browser */
  const types: [name: string, attribute: string | null][] = [
    ['text', 'text'],
    ['search', 'search'],
    ['url', 'url'],
    ['tel', 'tel'],
    ['email', 'email'],
    ['no type', null],
    ['an unknown type', 'composer'],
    ['an upper-case type', 'SEARCH']
  ];

  const inputOf = (attribute: string | null): HTMLInputElement => {
    const input = document.createElement('input');
    if (attribute !== null) {
      input.setAttribute('type', attribute);
    }
    document.body.appendChild(input);
    return input;
  };

  it.each(types)('takes the Prompt Verbatim in an <input> of %s', async (_name, attribute) => {
    const input = inputOf(attribute);

    const result = await new DefaultStrategy('example.com').insert(input, PROMPT);

    expect(result).toEqual({ success: true, method: 'default' });
    expect(input.value).toBe(PROMPT);
    input.remove();
  });

  it.each(types.filter(([name]) => name !== 'email'))('puts the Prompt where the caret is in an <input> of %s', async (_name, attribute) => {
    const input = inputOf(attribute);
    input.value = 'before after';
    input.setSelectionRange(7, 7);

    const result = await new DefaultStrategy('example.com').insert(input, 'PROMPT ');

    expect(result.success).toBe(true);
    expect(input.value).toBe('before PROMPT after');
    expect([input.selectionStart, input.selectionEnd]).toEqual([14, 14]);
    input.remove();
  });

  it('puts the Prompt after what an email <input> holds: it has no caret to read', async () => {
    const input = inputOf('email');
    input.value = 'before after';

    const result = await new DefaultStrategy('example.com').insert(input, ' PROMPT');

    expect(result.success).toBe(true);
    expect(input.value).toBe('before after PROMPT');
    input.remove();
  });

  // It has a caret once the page has made it a text field, at the start in Chromium, and never one
  // the user put there
  it('puts the Prompt after what an email <input> holds when the page makes it a text field on focus', async () => {
    const input = inputOf('email');
    input.value = 'before after';
    input.addEventListener('focus', () => {
      input.type = 'text';
      input.setSelectionRange(0, 0);
    });

    const result = await new DefaultStrategy('example.com').insert(input, ' PROMPT');

    expect(result.success).toBe(true);
    expect(input.value).toBe('before after PROMPT');
    input.remove();
  });
});

// My-Prompt-Manager-zhye round 1: a page served as application/xhtml+xml keeps its tag names
// lowercase ('textarea'), and its fields are HTMLTextAreaElement and HTMLInputElement all the
// same. Told apart by tag name, its <textarea> was refused and kept no Prompt
describe('DefaultStrategy: the fields of a page served as XHTML', () => {
  const PROMPT = 'Summarize the thread so far in five bullet points.';

  /** `field` as an XHTML page has it: happy-dom gives an uppercase tag name, as an HTML document does */
  const asXhtml = <T extends HTMLElement>(field: T): T => {
    Object.defineProperty(field, 'tagName', { value: field.tagName.toLowerCase() });
    document.body.appendChild(field);
    return field;
  };

  it.each([
    ['a <textarea>', () => document.createElement('textarea')],
    ['an <input type="text">', () => Object.assign(document.createElement('input'), { type: 'text' })]
  ])('takes the Prompt Verbatim in %s', async (_name, make) => {
    const field = asXhtml(make());

    const result = await new DefaultStrategy('example.com').insert(field, PROMPT);

    expect(result).toEqual({ success: true, method: 'default' });
    expect(field.value).toBe(PROMPT);
    field.remove();
  });

  it('still refuses its Send button, an <input type="submit">', async () => {
    const send = asXhtml(Object.assign(document.createElement('input'), { type: 'submit', value: 'Send' }));

    const result = await new DefaultStrategy('example.com').insert(send, PROMPT);

    expect(result).toEqual({ success: false, error: 'The input field holds no editable text' });
    expect(send.value).toBe('Send');
    send.remove();
  });
});
