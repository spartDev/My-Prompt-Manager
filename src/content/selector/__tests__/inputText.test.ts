/**
 * The plain text of an input field, the `//` that opens the Prompt selector, and where an
 * Insertion goes in the field.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  deleteTypedTriggerByEditor,
  editorSettled,
  endsWithSelectorTrigger,
  focusAtEnd,
  insertionPointOf,
  isFocusInAnotherField,
  isInAnotherField,
  plainTextOf,
  readInputText,
  removeTypedTrigger,
  selectInsertionPoint,
  takesPrompt,
  takesPromptByKind,
  textAround,
  textBeforeCaret,
  typeAtCaret
} from '../inputText';

const editable = (html: string): HTMLDivElement => {
  const field = document.createElement('div');
  field.contentEditable = 'true';
  field.innerHTML = html;
  document.body.append(field);
  return field;
};

const textarea = (value: string, caret = value.length): HTMLTextAreaElement => {
  const field = document.createElement('textarea');
  document.body.append(field);
  field.value = value;
  field.setSelectionRange(caret, caret);
  return field;
};

/**
 * `root` and what is in it as a page served as application/xhtml+xml has them, their tag names
 * lowercase: happy-dom gives an HTML element an uppercase one, as an HTML document does
 */
const asInXhtml = <T extends Element>(root: T): T => {
  for (const element of [root, ...root.querySelectorAll('*')]) {
    Object.defineProperty(element, 'tagName', { value: element.tagName.toLowerCase() });
  }
  return root;
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('endsWithSelectorTrigger', () => {
  it.each([
    ['//', 'at the very start of the field'],
    ['Summarize this //', 'after a space'],
    ['First line\n//', 'at the start of a new line'],
    ['Tab\t//', 'after a tab'],
    ['A //', 'after a non-breaking space'],
    ['Hi /\u200B/', 'with a zero-width space an editor keeps between the slashes (Lexical, M365 Copilot)'],
    ['Hi //\uFEFF', 'with a zero-width character after the slashes']
  ])('opens on %j: %s', (before) => {
    expect(endsWithSelectorTrigger(before)).toBe(true);
  });

  it.each([
    ['https://', 'the // of a URL'],
    ['a//', 'right after a letter'],
    ['///', 'a third slash'],
    ['/', 'a single slash'],
    ['// ', 'something typed after it'],
    ['', 'an empty field'],
    ['1//', 'right after a digit'],
    ['a\u200B//', 'right after a letter, a zero-width space between'],
    ['Hi /\u200C/', 'a zero-width non-joiner between the slashes: the user wrote it (Persian, Indic scripts)'],
    ['Hi /\u200D/', 'a zero-width joiner between the slashes: the user wrote it (emoji, Indic scripts)']
  ])('does not open on %j: %s', (before) => {
    expect(endsWithSelectorTrigger(before)).toBe(false);
  });
});

describe('plainTextOf', () => {
  it('keeps the user\'s joiners as the // is read when the field itself sits in a hidden element of the page', () => {
    const wrapper = document.createElement('div');
    wrapper.setAttribute('aria-hidden', 'true');
    wrapper.innerHTML = '<div contenteditable="true">Hi /\u200C/</div>';
    document.body.append(wrapper);
    const field = wrapper.firstElementChild as HTMLElement;

    expect(plainTextOf(field)).toBe('Hi /\u200C/');
    wrapper.remove();
  });

  it('reads text that has no markup', () => {
    expect(plainTextOf(editable('Hello  world'))).toBe('Hello  world');
  });

  it('reads one line per paragraph', () => {
    expect(plainTextOf(editable('<p>First</p><p>Second</p>'))).toBe('First\nSecond');
  });

  it('keeps an empty paragraph as an empty line', () => {
    expect(plainTextOf(editable('<p>First</p><p><br></p><p>Third</p>'))).toBe('First\n\nThird');
  });

  it('reads an empty editor as no text: the <br> that keeps a paragraph open is not a line break', () => {
    expect(plainTextOf(editable('<p><br></p>'))).toBe('');
    expect(plainTextOf(editable('<p><br class="ProseMirror-trailingBreak"></p>'))).toBe('');
    expect(plainTextOf(editable('<br>'))).toBe('');
  });

  it('breaks the line on a <br> inside the text', () => {
    expect(plainTextOf(editable('First<br>Second'))).toBe('First\nSecond');
    expect(plainTextOf(editable('<p>First<br>Second</p>'))).toBe('First\nSecond');
  });

  it('reads rich content as plain text', () => {
    expect(plainTextOf(editable('<p>Some <strong>bold</strong> and <em>italic</em></p><ul><li>One</li><li>Two</li></ul>')))
      .toBe('Some bold and italic\nOne\nTwo');
  });

  it('starts a new line for a block that follows bare text', () => {
    expect(plainTextOf(editable('First<div>Second</div><div>Third</div>'))).toBe('First\nSecond\nThird');
  });

  it('ignores the indentation of the markup between two blocks', () => {
    expect(plainTextOf(editable('\n  <p>First</p>\n  <p>Second</p>\n'))).toBe('First\nSecond');
  });
});

describe('readInputText', () => {
  it('reads M365 Copilot\'s field after an Insertion as the Prompt, without the marks its menu left at the end', () => {
    const template = document.createElement('template');
    template.innerHTML = readFileSync(resolve(__dirname, '../../../../tests/fixtures/composers/m365copilot-after-insertion.html'), 'utf8');
    const field = template.content.getElementById('m365-chat-editor-target-element') as HTMLElement;
    document.body.append(field);

    expect(readInputText(field)).toBe('Rewrite the paragraph below so it is shorter, then say what you cut and why.\n\nParagraph:\n');
    field.remove();
  });

  it('keeps a joiner the user wrote in the editor\'s ordinary text', () => {
    const field = editable('<p><span data-lexical-text="true">a\u200Cb</span></p>');

    expect(readInputText(field)).toBe('a\u200Cb');
  });

  it('reads the value of a textarea and of an input, exactly', () => {
    expect(readInputText(textarea('  Two lines\n  kept  '))).toBe('  Two lines\n  kept  ');
    const input = document.createElement('input');
    input.value = 'A question';
    expect(readInputText(input)).toBe('A question');
  });

  it('reads the lines of a contenteditable', () => {
    expect(readInputText(editable('<p>First</p><p>Second</p>'))).toBe('First\nSecond');
  });
});

describe('textBeforeCaret', () => {
  it('reads a textarea up to its caret', () => {
    expect(textBeforeCaret(textarea('Hello world', 5))).toBe('Hello');
  });

  it('is null when text is selected in a textarea', () => {
    const field = textarea('Hello world');
    field.setSelectionRange(0, 5);
    expect(textBeforeCaret(field)).toBeNull();
  });

  it('reads a contenteditable up to its caret, with a line break between paragraphs', () => {
    const field = editable('<p>First</p><p>//rest</p>');
    const second = field.querySelectorAll('p')[1].firstChild as Text;
    document.getSelection()?.collapse(second, 2);
    expect(textBeforeCaret(field)).toBe('First\n//');
  });

  it('is null when the caret is outside the field', () => {
    const field = editable('<p>First</p>');
    const other = editable('<p>Other</p>');
    document.getSelection()?.collapse(other.querySelector('p')?.firstChild ?? null, 1);
    expect(textBeforeCaret(field)).toBeNull();
  });
});

describe('removeTypedTrigger', () => {
  it('removes the two characters before the caret of a textarea and keeps the rest', async () => {
    const field = textarea('Before // after', 9);
    let heard = 0;
    field.addEventListener('input', () => { heard++; });

    expect(await removeTypedTrigger(field)).toBe(true);

    expect(field.value).toBe('Before  after');
    expect(field.selectionStart).toBe(7);
    expect(heard).toBe(1);
  });

  it('leaves a textarea whose // has a character the user does not see between its slashes as it was', async () => {
    const field = textarea('Hi /\u200B/', 6);

    expect(await removeTypedTrigger(field)).toBe(false);
    expect(field.value).toBe('Hi /\u200B/');
  });

  it('reports a textarea whose own handler puts the // back', async () => {
    const field = textarea('Before //', 9);
    field.addEventListener('input', () => { field.value = 'Before //'; });

    expect(await removeTypedTrigger(field)).toBe(false);
  });

  it('reports a textarea whose own handler changes the rest of the draft', async () => {
    const field = textarea('Before // after', 9);
    field.addEventListener('input', () => { field.value = field.value.toUpperCase(); });

    expect(await removeTypedTrigger(field)).toBe(false);
  });

  it('takes the two characters out of a contenteditable that refuses the editing command, and tells the page', async () => {
    const field = editable('<p>Before // after</p>');
    const text = field.querySelector('p')?.firstChild as Text;
    document.getSelection()?.collapse(text, 9);
    const refused = vi.spyOn(document, 'execCommand').mockReturnValue(false);
    let heard = 0;
    field.addEventListener('input', () => { heard++; });

    expect(await removeTypedTrigger(field)).toBe(true);

    expect(field.textContent).toBe('Before  after');
    expect(textBeforeCaret(field)).toBe('Before ');
    expect(heard).toBe(1);
    refused.mockRestore();
  });

  describe('with the editing command of a browser', () => {
    /**
     * The browser's commands, which the test DOM lacks: `modify` extends the selection back by one
     * character of its text node, or to each of `steps` in turn (a step over an element), `delete`
     * takes the selected contents out.
     */
    const browserCommands = (steps: Array<[Node, number]> = []) => {
      const selection = document.getSelection() as Selection;
      const commandable = selection as unknown as { modify?: (alter: string, direction: string, granularity: string) => void };
      const ahead = [...steps];
      commandable.modify = () => {
        const [node, offset] = ahead.shift() ?? [selection.focusNode as Node, selection.focusOffset - 1];
        selection.extend(node, offset);
      };
      const execCommand = vi.spyOn(document, 'execCommand').mockImplementation((command: string) => {
        if (command !== 'delete') {
          return false;
        }
        selection.getRangeAt(0).deleteContents();
        return true;
      });
      return () => {
        delete commandable.modify;
        execCommand.mockRestore();
      };
    };

    it('removes a // followed by a character the user does not see, and that character with it', async () => {
      const field = editable('<p>Hi //\uFEFF</p>');
      const text = field.querySelector('p')?.firstChild as Text;
      document.getSelection()?.collapse(text, text.length);
      const restore = browserCommands();

      expect(await removeTypedTrigger(field)).toBe(true);

      expect(field.textContent).toBe('Hi ');
      restore();
    });

    it('removes a // with a zero-width space between its slashes', async () => {
      const field = editable('<p>Hi /\u200B/ there</p>');
      const text = field.querySelector('p')?.firstChild as Text;
      document.getSelection()?.collapse(text, 6);
      const restore = browserCommands();

      expect(await removeTypedTrigger(field)).toBe(true);

      expect(field.textContent).toBe('Hi  there');
      restore();
    });

    it.each([
      ['non-joiner', '\u200C'],
      ['joiner', '\u200D']
    ])('leaves alone two slashes with a zero-width %s between them', async (_name, joiner) => {
      const field = editable(`<p>Hi /${joiner}/</p>`);
      const text = field.querySelector('p')?.firstChild as Text;
      document.getSelection()?.collapse(text, 6);
      const restore = browserCommands();

      expect(await removeTypedTrigger(field)).toBe(false);

      expect(field.textContent).toBe(`Hi /${joiner}/`);
      restore();
    });

    describe('in M365 Copilot\'s editor while its slash menu is open', () => {
      /** The editor as read on the live page, the caret put after the spans the menu left */
      const slashMenuEditor = (held = '\u200B\u200C') => {
        const markup = readFileSync(resolve(__dirname, '../../../../tests/fixtures/composers/m365copilot-slash-menu.html'), 'utf8');
        // The fixture parsed as a page would parse it: its editor element is taken, its comment left
        const template = document.createElement('template');
        template.innerHTML = markup;
        const field = template.content.getElementById('m365-chat-editor-target-element') as HTMLElement;
        document.body.append(field);
        const [slashes, , marks] = Array.from(field.querySelectorAll('span[data-lexical-text]'), (span) => span.firstChild as Text | null);
        (marks as Text).data = held;
        document.getSelection()?.collapse(marks, (marks as Text).length);
        return { field, slashes: slashes as Text, marks: marks as Text };
      };
      afterEach(() => {
        document.getElementById('m365-chat-editor-target-element')?.remove();
      });

      it('reads the // before the caret: the marks of the hidden spans are not text of the field', () => {
        const { field } = slashMenuEditor();

        expect(textBeforeCaret(field)).toBe('//');
        expect(endsWithSelectorTrigger(textBeforeCaret(field) ?? '')).toBe(true);
      });

      it.each([
        ['the marks read on the live page', '\u200B\u200C'],
        ['two joiners', '\u200C\u200D']
      ])('removes the // with the spans the menu left after it, holding %s', async (_case, held) => {
        const { field, slashes, marks } = slashMenuEditor(held);
        const restore = browserCommands([[marks, 1], [marks, 0], [slashes, 1], [slashes, 0]]);

        expect(await removeTypedTrigger(field)).toBe(true);

        expect(field.querySelector('p')?.textContent).toBe('');
        restore();
      });

      it('removes the // with the caret between the marks: the mark left after it is not text of the field', async () => {
        const { field, slashes, marks } = slashMenuEditor();
        document.getSelection()?.collapse(marks, 1);
        const restore = browserCommands([[marks, 0], [slashes, 1], [slashes, 0]]);

        expect(await removeTypedTrigger(field)).toBe(true);

        expect(field.querySelector('p')?.textContent).toBe('\u200C');
        restore();
      });

      it('reads the marks of a hidden span as no text when the selection is within that span', async () => {
        const { field, slashes, marks } = slashMenuEditor('\u200C\u200D');
        const second = marks.splitText(1);
        const span = marks.parentNode as Node;
        document.getSelection()?.collapse(second, 1);
        const restore = browserCommands([[span, 0], [slashes, 1], [slashes, 0]]);

        expect(await removeTypedTrigger(field)).toBe(true);

        expect(field.querySelector('p')?.textContent).toBe('');
        restore();
      });
    });

    it('removes a // whose zero-width space is in a span of its own, as Lexical writes it', async () => {
      const field = editable('<p><span>Hi /</span><span>\u200B</span><span>/</span></p>');
      const [first, space, last] = Array.from(field.querySelectorAll('span'), (span) => span.firstChild as Text);
      document.getSelection()?.collapse(last, 1);
      const restore = browserCommands([[last, 0], [space, 0], [first, 3]]);

      expect(await removeTypedTrigger(field)).toBe(true);

      expect(field.textContent).toBe('Hi ');
      restore();
    });

    it('does not count a character the user does not see elsewhere in the field as a change', async () => {
      const field = editable('<p>\u200BHi //</p>');
      const text = field.querySelector('p')?.firstChild as Text;
      document.getSelection()?.collapse(text, text.length);
      const restore = browserCommands();

      expect(await removeTypedTrigger(field)).toBe(true);

      expect(field.textContent).toBe('\u200BHi ');
      restore();
    });

    it('removes a // that is the whole text of its own element, after another element\'s text and an icon, out of its text node', async () => {
      const field = editable('<p><i class="icon"><!-- drawn by the page --></i><b>Hi </b><span>//</span></p>');
      const bold = field.querySelector('b')?.firstChild as Text;
      const slashes = field.querySelector('span')?.firstChild as Text;
      document.getSelection()?.collapse(slashes, 2);
      // The selection starts at the end of the bold text, as Chrome puts it
      const restore = browserCommands([[slashes, 1], [bold, 3]]);
      const execCommand = vi.mocked(document.execCommand);

      expect(await removeTypedTrigger(field)).toBe(true);

      // The editing command would empty the element, which the browser then removes
      expect(execCommand).not.toHaveBeenCalled();
      expect(field.querySelector('span')?.textContent).toBe('');
      expect(field.querySelector('i.icon')).not.toBeNull();
      restore();
    });

    it.each([
      ['an image', '<img alt="">'],
      ['an icon chip the user cannot edit', '<span contenteditable="false"><svg></svg></span>'],
      ['an icon the page draws on an element with no text', '<span class="icon"><!-- drawn by the page --></span>'],
      ['an empty chip the user cannot edit, marked as text of Lexical', '<span contenteditable="false" data-lexical-text="true"></span>'],
      ['a hidden chip the user cannot edit that holds a joiner', '<span contenteditable="false" aria-hidden="true">\u200D</span>'],
      ['a hidden chip the user cannot edit, marked as text of Lexical, that holds a joiner', '<span contenteditable="false" aria-hidden="true" data-lexical-text="true">\u200C</span>'],
    ])('leaves a // with %s between its slashes as it was', async (_what, between) => {
      const field = editable(`<p>Hi /${between}/</p>`);
      const paragraph = field.querySelector('p') as HTMLElement;
      const first = paragraph.firstChild as Text;
      const last = paragraph.lastChild as Text;
      const before = paragraph.innerHTML;
      document.getSelection()?.collapse(last, 1);
      const restore = browserCommands([[last, 0], [paragraph, 1], [first, 3]]);

      expect(textBeforeCaret(field)).toBe('Hi //');
      expect(await removeTypedTrigger(field)).toBe(false);

      expect(paragraph.innerHTML).toBe(before);
      restore();
    });

    it('leaves a // with a chip the user cannot edit between its slashes, though the chip holds a zero-width space', async () => {
      const field = editable('<p>Hi /<span contenteditable="false">\u200B</span>/</p>');
      const paragraph = field.querySelector('p') as HTMLElement;
      const first = paragraph.firstChild as Text;
      const last = paragraph.lastChild as Text;
      const before = paragraph.innerHTML;
      document.getSelection()?.collapse(last, 1);
      const restore = browserCommands([[last, 0], [paragraph, 1], [first, 3]]);

      expect(await removeTypedTrigger(field)).toBe(false);

      expect(paragraph.innerHTML).toBe(before);
      restore();
    });
  });

  it('removes a // typed on a new line of a contenteditable, after a <br>', async () => {
    const field = editable('First line<br>//');
    document.getSelection()?.collapse(field.lastChild, 2);
    const refused = vi.spyOn(document, 'execCommand').mockReturnValue(false);
    expect(textBeforeCaret(field)).toBe('First line\n//');

    // The <br> is then the last thing in the field: read as the break that keeps the line open
    expect(await removeTypedTrigger(field)).toBe(true);

    expect(field.textContent).toBe('First line');
    refused.mockRestore();
  });

  it('removes a // typed in a new paragraph that the editor then fills with a <br>', async () => {
    const field = editable('<p>First line</p><p>//</p>');
    const second = field.querySelectorAll('p')[1];
    document.getSelection()?.collapse(second.firstChild, 2);
    const refused = vi.spyOn(document, 'execCommand').mockReturnValue(false);
    field.addEventListener('input', () => {
      if (second.textContent === '') {
        second.innerHTML = '<br>';
      }
    });

    expect(await removeTypedTrigger(field)).toBe(true);
    refused.mockRestore();
  });

  it('reports a contenteditable whose editor changes only the spaces of the draft on input', async () => {
    const field = editable('<p>Before // after</p>');
    document.getSelection()?.collapse(field.querySelector('p')?.firstChild ?? null, 9);
    const refused = vi.spyOn(document, 'execCommand').mockReturnValue(false);
    field.addEventListener('input', () => { field.innerHTML = '<p>Beforeafter</p>'; });

    expect(await removeTypedTrigger(field)).toBe(false);
    refused.mockRestore();
  });

  it('takes a space the browser made non-breaking, once it ends the line, as the same space', async () => {
    const field = editable('<p>Before //</p>');
    document.getSelection()?.collapse(field.querySelector('p')?.firstChild ?? null, 9);
    const refused = vi.spyOn(document, 'execCommand').mockReturnValue(false);
    field.addEventListener('input', () => { field.innerHTML = '<p>Before&nbsp;</p>'; });

    expect(await removeTypedTrigger(field)).toBe(true);
    refused.mockRestore();
  });

  it('reports a contenteditable whose editor drops the one empty line after the // on input', async () => {
    const field = editable('<p>Before //</p><p><br></p>');
    document.getSelection()?.collapse(field.querySelector('p')?.firstChild ?? null, 9);
    const refused = vi.spyOn(document, 'execCommand').mockReturnValue(false);
    field.addEventListener('input', () => { field.innerHTML = '<p>Before </p>'; });

    expect(await removeTypedTrigger(field)).toBe(false);
    refused.mockRestore();
  });

  it('reports a contenteditable whose editor drops the empty lines at the end of the draft on input', async () => {
    const field = editable('<p>Before //</p><p><br></p><p><br></p><p><br></p>');
    document.getSelection()?.collapse(field.querySelector('p')?.firstChild ?? null, 9);
    const refused = vi.spyOn(document, 'execCommand').mockReturnValue(false);
    field.addEventListener('input', () => { field.innerHTML = '<p>Before </p>'; });

    expect(await removeTypedTrigger(field)).toBe(false);
    refused.mockRestore();
  });

  it('removes a // typed after two line breaks: one of them is then the break that keeps the line open', async () => {
    const field = editable('First line<br><br>//');
    document.getSelection()?.collapse(field.lastChild, 2);
    const refused = vi.spyOn(document, 'execCommand').mockReturnValue(false);

    expect(await removeTypedTrigger(field)).toBe(true);
    refused.mockRestore();
  });

  it('reports a contenteditable whose editor puts the // back on input', async () => {
    const field = editable('<p>Before //</p>');
    document.getSelection()?.collapse(field.querySelector('p')?.firstChild ?? null, 9);
    const refused = vi.spyOn(document, 'execCommand').mockReturnValue(false);
    field.addEventListener('input', () => { field.innerHTML = '<p>Before //</p>'; });

    expect(await removeTypedTrigger(field)).toBe(false);
    refused.mockRestore();
  });

  it('reports a contenteditable whose editor changes the rest of the draft on input', async () => {
    const field = editable('<p>Before // after</p>');
    document.getSelection()?.collapse(field.querySelector('p')?.firstChild ?? null, 9);
    const refused = vi.spyOn(document, 'execCommand').mockReturnValue(false);
    field.addEventListener('input', () => { field.innerHTML = '<p>BEFORE  AFTER</p>'; });

    expect(await removeTypedTrigger(field)).toBe(false);
    refused.mockRestore();
  });

  it('reports a contenteditable whose editor drops the joiner of an emoji elsewhere in the draft on input', async () => {
    const field = editable('<p>\u{1F469}\u200D\u{1F4BB} Before //</p>');
    const text = field.querySelector('p')?.firstChild as Text;
    document.getSelection()?.collapse(text, text.length);
    const refused = vi.spyOn(document, 'execCommand').mockReturnValue(false);
    field.addEventListener('input', () => { field.innerHTML = '<p>\u{1F469}\u{1F4BB} Before </p>'; });

    expect(await removeTypedTrigger(field)).toBe(false);
    refused.mockRestore();
  });

  it('reports a // it cannot remove: the caret is not in a text node that holds it', async () => {
    const field = editable('<p><b>/</b>/</p>');
    const second = field.querySelector('p')?.lastChild as Text;
    document.getSelection()?.collapse(second, 1);
    const refused = vi.spyOn(document, 'execCommand').mockReturnValue(false);

    expect(textBeforeCaret(field)).toBe('//');
    expect(await removeTypedTrigger(field)).toBe(false);
    expect(field.textContent).toBe('//');
    refused.mockRestore();
  });

  it.each([
    ['between its slashes', 'Hi /\u200B/'],
    ['after its slashes', 'Hi //\uFEFF'],
  ])('without the editing command, leaves a // with an unseen character %s as it was', async (_where, text) => {
    const field = editable('<p></p>');
    const node = document.createTextNode(text);
    field.querySelector('p')?.append(node);
    document.getSelection()?.collapse(node, text.length);
    const refused = vi.spyOn(document, 'execCommand').mockReturnValue(false);

    expect(await removeTypedTrigger(field)).toBe(false);
    expect(node.nodeValue).toBe(text);
    refused.mockRestore();
  });

  it('leaves the field alone when the text before the caret does not end with //', async () => {
    const field = textarea('Before / after', 8);
    expect(await removeTypedTrigger(field)).toBe(false);
    expect(field.value).toBe('Before / after');
  });

  it.each([
    ['a ProseMirror, Quill or other editor', () => editable('<p>Draft //</p>')],
    ['a textarea', () => textarea('Draft //')]
  ])('sends no beforeinput to %s: only a Lexical editor is asked to delete the // itself', async (_name, make) => {
    const field = make();
    const text = field.querySelector('p')?.firstChild;
    if (text) {
      document.getSelection()?.collapse(text, 8);
    }
    vi.spyOn(document, 'execCommand').mockReturnValue(false);
    let heard = 0;
    field.addEventListener('beforeinput', () => { heard++; });

    expect(await removeTypedTrigger(field)).toBe(true);
    expect(readInputText(field)).toBe('Draft ');
    expect(heard).toBe(0);
    vi.restoreAllMocks();
  });
});

describe('the // typed in a Lexical composer (Perplexity)', () => {
  const PERPLEXITY = resolve(__dirname, '../../../../tests/fixtures/composers/perplexity.html');

  /**
   * What the editor does with a `beforeinput` that asks it to delete backward: Lexical takes the
   * selection out of its state and cancels the event; an editor may also leave the event alone, or
   * take the text out without cancelling the event.
   */
  type BeforeInput = 'cancels' | 'ignores' | 'deletes without cancelling';

  /**
   * Perplexity's composer, as its fixture holds it empty (<p><br></p>), with what Chrome and
   * Lexical do around it, enough for the //:
   * - Lexical marks the element it edits with data-lexical-editor (the sanitized fixture keeps
   *   only what the Platform's selectors read) and renders the text of a paragraph in a
   *   <span data-lexical-text="true">;
   * - a `beforeinput` that deletes backward, Lexical cancels, takes the selected text out of its
   *   state at once, and draws the field again in a microtask;
   * - Chrome's `delete` command removes the span it empties, and keeps the paragraph open with a
   *   <br>;
   * - Lexical takes a text of its own that changed, but puts back an element of its own that was
   *   removed: it renders the paragraph again from its state;
   * - a text it finds emptied, Lexical 0.38 to 0.45 (0.41 on perplexity.ai) keeps in its state as
   *   it was and takes out of the field 20 ms later, with whatever was typed in it meanwhile, in
   *   an update of its own whose commit puts its selection back in the paragraph with
   *   setBaseAndExtent: in Chrome, that takes the focus back to the field.
   */
  const lexicalComposer = (beforeInput: BeforeInput = 'cancels') => {
    document.body.innerHTML = readFileSync(PERPLEXITY, 'utf8');
    const field = document.querySelector<HTMLElement>('[contenteditable="true"][role="textbox"]');
    if (!field) {
      throw new Error('No editor in the Perplexity composer fixture');
    }
    expect(field.innerHTML).toBe('<p><br></p>');
    field.setAttribute('data-lexical-editor', 'true');
    const selection = document.getSelection() as Selection;
    let state = '';
    // Where the caret is in the state while a change waits to be drawn: a second event of the same
    // batch goes there, not to the page's selection, which still shows the text before the change
    let pending: number | null = null;
    let rendered: HTMLElement | null = null;
    // The text found emptied, while it waits for the editor's update that takes it out
    let emptied: Text | null = null;
    const render = (): void => {
      pending = null;
      // A field a test left behind is not drawn again: its selection would be the next test's
      if (!field.isConnected) {
        return;
      }
      const paragraph = document.createElement('p');
      if (state === '') {
        paragraph.append(document.createElement('br'));
        rendered = null;
      } else {
        paragraph.dir = 'ltr';
        const span = document.createElement('span');
        span.setAttribute('data-lexical-text', 'true');
        span.textContent = state;
        paragraph.append(span);
        rendered = span;
      }
      field.replaceChildren(paragraph);
      const text = rendered?.firstChild;
      if (text) {
        selection.collapse(text, state.length);
      } else {
        selection.setBaseAndExtent(paragraph, 0, paragraph, 0);
      }
    };
    field.addEventListener('beforeinput', (event) => {
      const text = rendered?.firstChild;
      const range = selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
      if (beforeInput === 'ignores' || event.inputType !== 'deleteContentBackward' || !text || !range
        || range.startContainer !== text || range.endContainer !== text) {
        return;
      }
      // At a caret, as Backspace: the character before it
      const end = pending ?? range.endOffset;
      const start = pending !== null || range.collapsed ? Math.max(0, end - 1) : range.startOffset;
      if (beforeInput === 'cancels') {
        event.preventDefault();
        state = state.slice(0, start) + state.slice(end);
        if (pending === null) {
          queueMicrotask(render);
        }
        pending = start;
      } else {
        range.setStart(text, start);
        range.deleteContents();
        state = text.textContent ?? '';
      }
    });
    field.addEventListener('input', () => {
      if (rendered?.isConnected) {
        if (rendered.textContent === '') {
          emptied = rendered.firstChild as Text;
          window.setTimeout(() => {
            emptied = null;
            state = '';
            render();
          }, 20);
        } else {
          state = rendered.textContent ?? '';
        }
      } else {
        render();
      }
    });

    Object.defineProperty(Selection.prototype, 'modify', {
      configurable: true,
      value(this: Selection, alter: string, direction: string, granularity: string) {
        if (alter === 'extend' && direction === 'backward' && granularity === 'character' && this.focusNode) {
          this.extend(this.focusNode, this.focusOffset - 1);
        }
      }
    });
    const execCommand = vi.spyOn(document, 'execCommand').mockImplementation((command) => {
      if (command !== 'delete' || selection.rangeCount === 0) {
        return false;
      }
      const range = selection.getRangeAt(0);
      const inline = range.startContainer.parentElement;
      range.deleteContents();
      if (inline?.tagName === 'SPAN' && inline.textContent === '') {
        const paragraph = inline.parentElement as HTMLElement;
        inline.remove();
        if (paragraph.childNodes.length === 0) {
          paragraph.append(document.createElement('br'));
        }
        selection.collapse(paragraph, 0);
      }
      field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
      return true;
    });

    /** A key typed in the field: in a text found emptied, it goes in that text, and with it. */
    const type = (typed: string): void => {
      if (emptied) {
        emptied.appendData(typed);
        selection.collapse(emptied, emptied.length);
        return;
      }
      state += typed;
      render();
    };
    return { field, type, execCommand };
  };

  /** Whether the promise has settled once the microtasks queued so far have run. */
  const settledNow = async (promise: Promise<void>): Promise<boolean> => {
    let settled = false;
    void promise.then(() => { settled = true; });
    await Promise.resolve();
    await Promise.resolve();
    return settled;
  };

  // The editor's 20 ms update runs on the test's clock: it never outlives the test it belongs to
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete (Selection.prototype as { modify?: unknown }).modify;
  });

  it('opens on a // typed in the empty field, and both characters are gone', async () => {
    const { field, type } = lexicalComposer();
    type('/');
    type('/');

    expect(endsWithSelectorTrigger(textBeforeCaret(field) ?? '')).toBe(true);
    expect(await removeTypedTrigger(field)).toBe(true);
    expect(readInputText(field)).toBe('');
  });

  it('opens on a // typed after a space in a draft, and the draft stays', async () => {
    const { field, type } = lexicalComposer();
    type('a //');

    expect(endsWithSelectorTrigger(textBeforeCaret(field) ?? '')).toBe(true);
    expect(await removeTypedTrigger(field)).toBe(true);
    expect(readInputText(field)).toBe('a ');
  });

  it('opens nothing on the // of https://', () => {
    const { field, type } = lexicalComposer();
    type('https://');

    expect(endsWithSelectorTrigger(textBeforeCaret(field) ?? '')).toBe(false);
  });

  it('keeps a key typed right after the // is gone (//t typed in one go)', async () => {
    const { field, type } = lexicalComposer();
    type('//');
    expect(await removeTypedTrigger(field)).toBe(true);

    type('t');
    await vi.advanceTimersByTimeAsync(20);

    expect(readInputText(field)).toBe('t');
  });

  it('lets the editor take the // out itself: no emptied text is left to wait for', async () => {
    const { field, type, execCommand } = lexicalComposer();
    type('//');
    expect(await removeTypedTrigger(field)).toBe(true);

    expect(execCommand).not.toHaveBeenCalled();
    expect(field.querySelector('span')).toBeNull();
    expect(await settledNow(editorSettled(field))).toBe(true);
    expect(document.getSelection()?.focusNode).toBe(field.querySelector('p'));
  });

  it('removes the // once from an editor that takes it out without cancelling the event', async () => {
    const { field, type, execCommand } = lexicalComposer('deletes without cancelling');
    type('a //');

    expect(await removeTypedTrigger(field)).toBe(true);
    expect(readInputText(field)).toBe('a ');
    expect(execCommand).not.toHaveBeenCalled();
  });

  describe('when the editor leaves the beforeinput alone', () => {
    it('takes the // out of its text node', async () => {
      const { field, type } = lexicalComposer('ignores');
      type('//');

      expect(await removeTypedTrigger(field)).toBe(true);
      expect(readInputText(field)).toBe('');
    });

    it('is settled once the editor has taken the emptied text out, not before', async () => {
      const { field, type } = lexicalComposer('ignores');
      type('//');
      expect(await removeTypedTrigger(field)).toBe(true);

      let settled = false;
      void editorSettled(field).then(() => { settled = true; });
      await vi.advanceTimersByTimeAsync(19);
      expect(settled).toBe(false);

      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toBe(true);
      // The selection the editor put back is the one the selector reads as the insertion point
      expect(document.getSelection()?.focusNode).toBe(field.querySelector('p'));
    });

    it('removes a // from a draft with the editing command, settled at once', async () => {
      const { field, type, execCommand } = lexicalComposer('ignores');
      type('a //');
      expect(await removeTypedTrigger(field)).toBe(true);

      expect(execCommand).toHaveBeenCalledWith('delete');
      expect(readInputText(field)).toBe('a ');
      expect(await settledNow(editorSettled(field))).toBe(true);
    });
  });
});

describe('editorSettled', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Whether the promise has settled once the microtasks queued so far have run. */
  const settledNow = async (promise: Promise<void>): Promise<boolean> => {
    let settled = false;
    void promise.then(() => { settled = true; });
    await Promise.resolve();
    await Promise.resolve();
    return settled;
  };

  it('is settled at once for a textarea', async () => {
    expect(await settledNow(editorSettled(textarea('Draft ')))).toBe(true);
  });

  it('is settled at once when the caret is in text', async () => {
    const field = editable('<p><span>Draft </span></p>');
    const text = field.querySelector('span')?.firstChild as Text;
    document.getSelection()?.collapse(text, 6);

    expect(await settledNow(editorSettled(field))).toBe(true);
  });

  it('waits for an emptied text of an inline element to leave the field', async () => {
    const field = editable('<p><span></span></p>');
    const span = field.querySelector('span') as HTMLElement;
    const emptied = document.createTextNode('');
    span.append(emptied);
    document.getSelection()?.collapse(emptied, 0);

    const settled = editorSettled(field);
    expect(await settledNow(settled)).toBe(false);

    span.remove();

    expect(await settledNow(settled)).toBe(true);
  });

  it('stops waiting after 100 ms for an editor that leaves the emptied text where it is', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const field = editable('<p><span></span></p>');
    const emptied = document.createTextNode('');
    field.querySelector('span')?.append(emptied);
    document.getSelection()?.collapse(emptied, 0);

    let settled = false;
    void editorSettled(field).then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(99);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
  });
});

describe('deleteTypedTriggerByEditor', () => {
  /**
   * An editor that writes its own DOM, as Lexical: it cancels a deleteContentBackward and deletes the
   * character before the caret itself, drawing its paragraph anew at once. It counts the events.
   */
  const ownEditor = (field: HTMLElement, { cancels = true, deletes = true } = {}) => {
    const events: string[] = [];
    field.addEventListener('beforeinput', (event) => {
      events.push(event.inputType);
      if (!cancels) {
        return;
      }
      event.preventDefault();
      const selection = document.getSelection();
      const node = selection?.focusNode;
      if (!deletes || node?.nodeType !== Node.TEXT_NODE || event.inputType !== 'deleteContentBackward') {
        return;
      }
      const offset = selection?.focusOffset ?? 0;
      const text = (node.nodeValue ?? '').slice(0, offset - 1) + (node.nodeValue ?? '').slice(offset);
      const span = document.createElement('span');
      span.setAttribute('data-lexical-text', 'true');
      span.textContent = text;
      node.parentElement?.replaceWith(span);
      if (span.firstChild) {
        selection?.collapse(span.firstChild, offset - 1);
      } else {
        selection?.collapse(span, 0);
      }
    });
    return events;
  };
  /** A contenteditable Lexical edits: it marks it with data-lexical-editor */
  const lexicalEditable = (html: string): HTMLElement => {
    const field = editable(html);
    field.setAttribute('data-lexical-editor', 'true');
    return field;
  };
  /** M365 Copilot's editor while its slash menu is open, as read live: the caret after the // */
  const slashMenuEditor = (): HTMLElement => {
    const template = document.createElement('template');
    template.innerHTML = readFileSync(resolve(__dirname, '../../../../tests/fixtures/composers/m365copilot-slash-menu.html'), 'utf8');
    const field = template.content.getElementById('m365-chat-editor-target-element') as HTMLElement;
    document.body.append(field);
    const slashes = field.querySelector('span[data-lexical-text]')?.firstChild as Text;
    document.getSelection()?.collapse(slashes, 2);
    return field;
  };

  it('has M365 Copilot\'s editor delete the //, as two presses of Backspace, and reads it gone', async () => {
    const field = slashMenuEditor();
    const events = ownEditor(field);

    const removal = deleteTypedTriggerByEditor(field);

    expect(removal).not.toBeNull();
    await expect(removal).resolves.toBe('removed');
    expect(events).toEqual(['deleteContentBackward', 'deleteContentBackward']);
    expect(plainTextOf(field)).toBe('');
  });

  it('reads the field once an editor that draws in a microtask, as Lexical, has drawn', async () => {
    const field = slashMenuEditor();
    const slashes = field.querySelector('span[data-lexical-text]') as HTMLElement;
    let deleted = 0;
    field.addEventListener('beforeinput', (event) => {
      event.preventDefault();
      deleted += 1;
      const now = deleted;
      queueMicrotask(() => { slashes.textContent = '//'.slice(now); });
    });

    await expect(deleteTypedTriggerByEditor(field)).resolves.toBe('removed');
    expect(slashes.textContent).toBe('');
  });

  it('keeps the rest of the draft and reads it kept', async () => {
    const field = lexicalEditable('<p><span data-lexical-text="true">Hi //there</span></p>');
    document.getSelection()?.collapse(field.querySelector('span')?.firstChild as Text, 5);
    ownEditor(field);

    await expect(deleteTypedTriggerByEditor(field)).resolves.toBe('removed');
    expect(field.textContent).toBe('Hi there');
  });

  it('reads the field unchanged when the editor cancels the events and deletes nothing', async () => {
    const field = slashMenuEditor();
    const events = ownEditor(field, { deletes: false });

    await expect(deleteTypedTriggerByEditor(field)).resolves.toBe('unchanged');
    expect(events).toHaveLength(2);
  });

  it.each([
    ['in the next frame', (draw: () => void) => { window.requestAnimationFrame(draw); }],
    ['in a later task', (draw: () => void) => { window.setTimeout(draw, 0); }],
  ])('reads the field once an editor that draws %s has drawn, so the // goes once', async (_when, later) => {
    const field = slashMenuEditor();
    const slashes = field.querySelector('span[data-lexical-text]') as HTMLElement;
    let deleted = 0;
    field.addEventListener('beforeinput', (event) => {
      event.preventDefault();
      deleted += 1;
      const now = deleted;
      later(() => { slashes.textContent = '//'.slice(now); });
    });

    await expect(deleteTypedTriggerByEditor(field)).resolves.toBe('removed');
    expect(slashes.textContent).toBe('');
  });

  it('reads the field unchanged when it holds a non-breaking space the browser wrote', async () => {
    const field = lexicalEditable('<p><span data-lexical-text="true">Hi \u00a0//</span></p>');
    document.getSelection()?.collapse(field.querySelector('span')?.firstChild as Text, 6);
    ownEditor(field, { deletes: false });

    await expect(deleteTypedTriggerByEditor(field)).resolves.toBe('unchanged');
  });

  it('reads the field changed when the editor deletes one slash only', async () => {
    const field = slashMenuEditor();
    const events = ownEditor(field);
    let sent = 0;
    // Its own handler runs first: the second event it cancels, and deletes nothing
    field.addEventListener('beforeinput', (event) => {
      sent += 1;
      if (sent === 2) {
        event.stopImmediatePropagation();
        event.preventDefault();
      }
    }, { capture: true });

    await expect(deleteTypedTriggerByEditor(field)).resolves.toBe('changed');
    expect(events).toHaveLength(1);
    expect(plainTextOf(field)).toBe('/');
  });

  it('leaves the // to removeTypedTrigger when the editor does not cancel the event, after one event', async () => {
    const field = slashMenuEditor();
    const events = ownEditor(field, { cancels: false });

    await expect(deleteTypedTriggerByEditor(field)).resolves.toBeNull();
    expect(events).toHaveLength(1);
    expect(plainTextOf(field)).toBe('//');
  });

  it.each([
    ['the two slashes are in two text nodes', '<p><span>Hi /</span><span>/</span></p>', 'span:last-child', 1],
    ['the caret is not right after the //', '<p><span>Hi // there</span></p>', 'span', 6],
    ['the caret is right after the // but not in a text node', '<p><span>Hi //</span></p>', 'p', 1],
  ])('sends nothing when %s', async (_case, html, at, offset) => {
    const field = lexicalEditable(html);
    const element = field.querySelector(at) as HTMLElement;
    document.getSelection()?.collapse(at === 'p' ? element : element.firstChild, offset);
    const events = ownEditor(field);

    await expect(deleteTypedTriggerByEditor(field)).resolves.toBeNull();
    expect(events).toEqual([]);
  });

  it('sends nothing to an editor that is not Lexical\'s', async () => {
    const field = editable('<p><span>Hi //</span></p>');
    document.getSelection()?.collapse(field.querySelector('span')?.firstChild as Text, 5);
    const events = ownEditor(field);

    await expect(deleteTypedTriggerByEditor(field)).resolves.toBeNull();
    expect(events).toEqual([]);
  });

  it('sends nothing to a text control, wherever the page\'s selection is', async () => {
    const field = textarea('Hi //');
    // The page's selection after a // in a text node elsewhere
    const elsewhere = editable('<p>Hi //</p>');
    document.getSelection()?.collapse(elsewhere.querySelector('p')?.firstChild as Text, 5);
    const events: Event[] = [];
    field.addEventListener('beforeinput', (event) => { events.push(event); event.preventDefault(); });

    await expect(deleteTypedTriggerByEditor(field)).resolves.toBeNull();
    expect(events).toEqual([]);
  });
});

describe('focusAtEnd', () => {
  it('focuses a textarea with the caret after its last character', () => {
    const field = textarea('Hello', 0);
    focusAtEnd(field);
    expect(document.activeElement).toBe(field);
    expect(field.selectionStart).toBe(5);
    expect(field.selectionEnd).toBe(5);
  });

  it('focuses a contenteditable with a collapsed caret at its end', () => {
    const field = editable('<p>First</p><p>Second</p>');
    field.tabIndex = 0;
    focusAtEnd(field);
    const selection = document.getSelection();
    expect(selection?.isCollapsed).toBe(true);
    expect(field.contains(selection?.focusNode ?? null)).toBe(true);
    expect(textBeforeCaret(field)).toBe('First\nSecond');
  });
});

// My-Prompt-Manager-ikk3 and My-Prompt-Manager-zhye: the strategies refuse a field that takes no
// Prompt, and the Prompt selector gives the keyboard to another control in its place
describe('takesPrompt', () => {
  const inputOf = (type: string | null): HTMLInputElement => {
    const field = document.createElement('input');
    if (type !== null) {
      field.setAttribute('type', type);
    }
    return field;
  };

  it.each([null, 'text', 'search', 'url', 'tel', 'email', 'not-a-type'])('takes an <input type="%s">, which the user types text in', (type) => {
    expect(takesPrompt(inputOf(type))).toBe(true);
  });

  it.each(['submit', 'button', 'reset', 'image', 'checkbox', 'radio', 'hidden', 'file', 'number', 'range', 'color', 'date', 'password'])(
    'refuses an <input type="%s">',
    (type) => {
      expect(takesPrompt(inputOf(type))).toBe(false);
    }
  );

  it('takes a textarea, and an editable element', () => {
    expect(takesPrompt(document.createElement('textarea'))).toBe(true);
    expect(takesPrompt(editable('draft'))).toBe(true);
  });

  it('refuses a disabled or read-only field', () => {
    const disabled = Object.assign(document.createElement('textarea'), { disabled: true });
    const readOnly = Object.assign(inputOf('text'), { readOnly: true });

    expect([takesPrompt(disabled), takesPrompt(readOnly)]).toEqual([false, false]);
  });

  // My-Prompt-Manager-ljuc: a // is not taken from a field for good because the page locks it for now
  it('tells a text field locked for now, which takes a Prompt by its kind, from one that never takes any', () => {
    const readOnly = Object.assign(inputOf('text'), { readOnly: true });
    const password = inputOf('password');

    expect([takesPromptByKind(readOnly), takesPromptByKind(password)]).toEqual([true, false]);
    password.type = 'text';
    expect(takesPromptByKind(password)).toBe(true);
  });

  it('refuses an element that is neither a text field nor editable: a <button>, a <div>', () => {
    const button = document.createElement('button');
    button.textContent = 'Send';

    expect([takesPrompt(button), takesPrompt(document.createElement('div'))]).toEqual([false, false]);
  });

  // A page served as application/xhtml+xml keeps its tag names lowercase ('textarea'), and its
  // <textarea> is an HTMLTextAreaElement all the same: told apart by its tag name, it was refused
  it('tells the fields of an XHTML page apart by what they are, not by their lowercase tag name', () => {
    expect(takesPrompt(asInXhtml(document.createElement('textarea')))).toBe(true);
    expect(takesPrompt(asInXhtml(inputOf('text')))).toBe(true);
    expect(takesPrompt(asInXhtml(inputOf('submit')))).toBe(false);
    expect(takesPrompt(asInXhtml(Object.assign(document.createElement('textarea'), { readOnly: true })))).toBe(false);
  });
});

describe('textAround', () => {
  /** A range in `field`, from a point to another (the same one for a caret). */
  const rangeIn = (start: Node, startOffset: number, end = start, endOffset = startOffset): Range => {
    const range = document.createRange();
    range.setStart(start, startOffset);
    range.setEnd(end, endOffset);
    return range;
  };

  it('reads the text before and after a caret inside a line', () => {
    const field = editable('before after');

    expect(textAround(field, rangeIn(field.firstChild as Text, 7))).toEqual({ before: 'before ', after: 'after' });
  });

  it('leaves the selected text out', () => {
    const field = editable('before selected after');
    const text = field.firstChild as Text;

    expect(textAround(field, rangeIn(text, 7, text, 15))).toEqual({ before: 'before ', after: ' after' });
  });

  it('counts the line break before a caret that sits right after a <br>', () => {
    const field = editable('one<br>two');

    // Read on its own, the text up to the caret would end with a <br> that reads as no line
    expect(textAround(field, rangeIn(field, 2))).toEqual({ before: 'one\n', after: 'two' });
  });

  it('tells the end of a paragraph from the start of the next one', () => {
    const field = editable('<p>one</p><p>two</p>');
    const [first, second] = Array.from(field.querySelectorAll('p'));

    expect(textAround(field, rangeIn(first.firstChild as Text, 3))).toEqual({ before: 'one', after: '\ntwo' });
    expect(textAround(field, rangeIn(second.firstChild as Text, 0))).toEqual({ before: 'one\n', after: 'two' });
  });

  it('reads a caret on an empty line between two paragraphs', () => {
    const field = editable('<p>one</p><p><br></p><p>two</p>');
    const empty = field.querySelectorAll('p')[1];

    expect(textAround(field, rangeIn(empty, 0))).toEqual({ before: 'one\n', after: '\ntwo' });
  });

  it('reads a caret at the end of the field', () => {
    const field = editable('<p>one</p><p>two</p>');

    expect(textAround(field, rangeIn(field, 2))).toEqual({ before: 'one\ntwo', after: '' });
  });
});

describe('insertionPointOf and selectInsertionPoint', () => {
  it('give a textarea its selection back', () => {
    const field = textarea('before selected after');
    field.setSelectionRange(7, 15);
    const point = insertionPointOf(field);
    field.setSelectionRange(0, 0);

    selectInsertionPoint(field, point);

    expect([field.selectionStart, field.selectionEnd]).toEqual([7, 15]);
  });

  it('give a textarea its selection back in the direction it was made', () => {
    const field = textarea('before selected after');
    field.setSelectionRange(7, 15, 'backward');
    const point = insertionPointOf(field);
    field.setSelectionRange(0, 0);

    selectInsertionPoint(field, point);

    expect(field.selectionDirection).toBe('backward');
  });

  it('keep the selection of a textarea inside a value that got shorter meanwhile', () => {
    const field = textarea('before selected after');
    field.setSelectionRange(7, 15);
    const point = insertionPointOf(field);
    field.value = 'short';

    selectInsertionPoint(field, point);

    expect([field.selectionStart, field.selectionEnd]).toEqual([5, 5]);
  });

  it('give a contenteditable its selection back once the page\'s selection has gone elsewhere', () => {
    const field = editable('before selected after');
    const text = field.firstChild as Text;
    document.getSelection()?.setBaseAndExtent(text, 7, text, 15);
    const point = insertionPointOf(field);
    document.getSelection()?.removeAllRanges();

    selectInsertionPoint(field, point);

    expect(document.getSelection()?.toString()).toBe('selected');
  });

  // Pull request #841: Chromium gives a contenteditable the focus when the selection goes in it, and
  // the page's focus handler selected the whole draft, which the Prompt then replaced
  it.each([
    ['selects everything', (field: HTMLElement) => { document.getSelection()?.selectAllChildren(field); }],
    ['changes the range that is selected', (field: HTMLElement) => { document.getSelection()?.getRangeAt(0).selectNodeContents(field); }]
  ])('give a contenteditable its caret back when the page, as the field takes the focus, %s', (_name, onFocus) => {
    const field = editable('before after');
    document.getSelection()?.collapse(field.firstChild, 7);
    const point = insertionPointOf(field);
    (document.activeElement as HTMLElement | null)?.blur();
    const heard = vi.fn(() => { onFocus(field); });
    field.addEventListener('focus', heard);
    const selection = document.getSelection() as Selection;
    const addRange = selection.addRange.bind(selection);
    const spy = vi.spyOn(selection, 'addRange').mockImplementation((range) => {
      addRange(range);
      field.focus();
    });

    selectInsertionPoint(field, point);
    spy.mockRestore();

    expect(heard).toHaveBeenCalledTimes(1);
    expect(textBeforeCaret(field)).toBe('before ');
  });

  it('read no point in a contenteditable the selection is not in, and then select its end', () => {
    const field = editable('draft');
    const other = editable('elsewhere');
    document.getSelection()?.collapse(other.firstChild, 3);

    const point = insertionPointOf(field);
    selectInsertionPoint(field, point);

    expect(point).toBeNull();
    expect(textBeforeCaret(field)).toBe('draft');
  });

  it('select the end of the field when the Platform has removed what the point was in', () => {
    const field = editable('<p>before after</p>');
    document.getSelection()?.collapse(field.querySelector('p')?.firstChild as Text, 7);
    const point = insertionPointOf(field);
    const elsewhere = document.createElement('div');
    elsewhere.append(field.querySelector('p') as HTMLElement);
    field.innerHTML = '<p>rebuilt</p>';

    selectInsertionPoint(field, point);

    expect(textBeforeCaret(field)).toBe('rebuilt');
  });
});

// My-Prompt-Manager-ljuc: a page masks a field again at any time, between two of these calls too
describe('a password', () => {
  it('has neither its value nor its caret read, nor its caret moved', () => {
    const field = document.createElement('input');
    field.type = 'password';
    document.body.append(field);
    const touched: string[] = [];
    for (const name of ['value', 'selectionStart', 'selectionEnd', 'selectionDirection']) {
      Object.defineProperty(field, name, { get: () => { touched.push(name); return null; } });
    }
    field.setSelectionRange = () => { touched.push('setSelectionRange'); };

    expect(textBeforeCaret(field)).toBeNull();
    expect(insertionPointOf(field)).toBeNull();
    selectInsertionPoint(field, { start: 1, end: 2 });
    selectInsertionPoint(field, null);
    focusAtEnd(field);

    expect(document.activeElement).toBe(field);
    expect(touched).toEqual([]);
  });
});

// My-Prompt-Manager-ofp0: told apart by its uppercase tag name, a field of a page served as XHTML was
// read as an editable element. It held no text (Undo emptied the draft), had no caret of its own and
// never showed a //. Proved on such a page in tests/e2e/content/custom-site.spec.ts
describe('the fields of a page served as XHTML', () => {
  const textInput = (value: string, caret = value.length): HTMLInputElement => {
    const field = document.createElement('input');
    field.type = 'text';
    document.body.append(field);
    field.value = value;
    field.setSelectionRange(caret, caret);
    return field;
  };

  describe.each([
    ['a <textarea>', textarea],
    ['a text <input>', textInput]
  ])('%s', (_name, make) => {
    it('gives the text it holds, and the text before its caret', () => {
      const field = asInXhtml(make('Hello draft', 5));

      expect(readInputText(field)).toBe('Hello draft');
      expect(textBeforeCaret(field)).toBe('Hello');
    });

    it('lets the // typed in it go, and has no editor to ask or to wait for', async () => {
      const field = asInXhtml(make('My draft // goes on', 11));

      expect(await deleteTypedTriggerByEditor(field)).toBeNull();
      expect(await removeTypedTrigger(field)).toBe(true);
      await editorSettled(field);
      expect(field.value).toBe('My draft  goes on');
      expect(field.selectionStart).toBe(9);
    });

    it('gives its caret and takes it back, as offsets in its value', () => {
      const field = asInXhtml(make('before selected after'));
      field.setSelectionRange(7, 15);
      const point = insertionPointOf(field);
      field.setSelectionRange(0, 0);

      selectInsertionPoint(field, point);
      expect(point).toMatchObject({ start: 7, end: 15 });
      expect([field.selectionStart, field.selectionEnd]).toEqual([7, 15]);

      selectInsertionPoint(field, null);
      expect([field.selectionStart, field.selectionEnd]).toEqual([21, 21]);
    });

    it('takes the caret at its end, and the page keeps its own selection', () => {
      const field = asInXhtml(make('Hello draft', 0));
      const page = editable('elsewhere');
      document.getSelection()?.collapse(page.firstChild, 4);

      focusAtEnd(field);
      expect(document.activeElement).toBe(field);
      expect(field.selectionStart).toBe(11);
      expect(field.contains(document.getSelection()?.focusNode ?? null)).toBe(false);
    });
  });

  it('an editable element gives its lines, a <br> and an empty paragraph included', () => {
    const lines = '<div>first<br>second</div><p><br></p><p>last</p>';
    const field = asInXhtml(editable(lines));

    expect(readInputText(field)).toBe('first\nsecond\n\nlast');
    expect(readInputText(field)).toBe(readInputText(editable(lines)));
  });
});

describe('removeTypedTrigger, the page having moved the user to another field', () => {
  it('leaves the // where it is, and asks for no command, which would delete in that field', async () => {
    const command = vi.fn(() => true);
    document.execCommand = command;
    const password = document.body.appendChild(document.createElement('input'));
    password.type = 'password';
    try {
      const field = textarea('Hi //');
      password.focus();
      expect([await removeTypedTrigger(field), field.value]).toEqual([false, 'Hi //']);

      // An editor that deletes the // itself, and puts its caret back, is not asked
      const editor = editable('<p>Hi //</p>');
      editor.setAttribute('data-lexical-editor', 'true');
      const asked = vi.fn();
      editor.addEventListener('beforeinput', asked);
      document.getSelection()?.collapse(editor.querySelector('p')?.firstChild ?? null, 5);
      expect([await removeTypedTrigger(editor), editor.textContent]).toEqual([false, 'Hi //']);
      expect(asked).not.toHaveBeenCalled();

      // Asked, it leaves the //, and the page moves them meanwhile
      (document.activeElement as HTMLElement).blur();
      const removal = removeTypedTrigger(editor);
      password.focus();
      expect([await removal, editor.textContent]).toEqual([false, 'Hi //']);
      expect(asked).toHaveBeenCalled();
      expect(command).not.toHaveBeenCalled();
    } finally {
      delete (document as Partial<Document>).execCommand;
    }
  });
});

describe('whether the user is in another field', () => {
  /** The element with the id `focused` in `html`, with the focus */
  const focusIn = (html: string): HTMLElement => {
    const page = document.body.appendChild(document.createElement('div'));
    page.innerHTML = html;
    const focused = page.querySelector<HTMLElement>('#focused') as HTMLElement;
    focused.tabIndex = 0;
    focused.focus();
    expect(document.activeElement).toBe(focused);
    return focused;
  };

  it.each([
    ...['password', 'text', 'search', 'email', 'number', 'date', 'made-up'].map((type) => `<input id="focused" type="${type}">`),
    '<textarea id="focused"></textarea>', '<div id="focused" contenteditable="true"></div>', '<input id="focused" readonly>',
    '<select id="focused"></select>', '<iframe id="focused"></iframe>',
  ])('in %s, they are', (html) => {
    const field = textarea('Hi ');
    focusIn(html);
    expect(isFocusInAnotherField(field)).toBe(true);
  });

  it.each([
    '<button id="focused"></button>', '<a id="focused" href="#"></a>', '<div id="focused"></div>',
    ...['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit'].map((type) => `<input id="focused" type="${type}">`),
  ])('on %s, where no text is typed, they are not', (html) => {
    const field = textarea('Hi ');
    focusIn(html);
    expect(isFocusInAnotherField(field)).toBe(false);
  });

  it('in the field itself, what it holds, what holds it, or nowhere, they are not', () => {
    const outer = editable('<div id="field"><span id="inner" contenteditable="true"></span><div id="part"></div></div>');
    const [field, inner, part] = ['#field', '#inner', '#part'].map((id) => outer.querySelector<HTMLElement>(id) as HTMLElement);
    expect(isFocusInAnotherField(field)).toBe(false);
    for (const element of [field, inner, outer]) {
      element.tabIndex = 0;
      element.focus();
      expect([document.activeElement === element, isFocusInAnotherField(field)]).toEqual([true, false]);
    }
    // A Custom site's selector can name what holds the field the user types in, in a shadow root too: no editor
    const holder = document.body.appendChild(document.createElement('div'));
    holder.append(part);
    part.attachShadow({ mode: 'open' }).appendChild(document.createElement('input')).focus();
    expect([document.activeElement === part, isFocusInAnotherField(holder)]).toEqual([true, false]);
  });

  // The path of a key typed there has the editor in it, and the editor "contains" it
  it.each([
    ...['password', 'text', 'number'].map((type) => `<input id="inner" type="${type}">`),
    '<textarea id="inner"></textarea>', '<select id="inner"></select>', '<iframe id="inner"></iframe>',
  ])('in %s inside the editor itself, they are: what is typed there is no text of the editor', (html) => {
    const field = editable(`<p>Hi </p><div contenteditable="false">${html}</div><div id="host"></div>`);
    const inner = field.querySelector<HTMLElement>('#inner') as HTMLElement;
    inner.tabIndex = 0;
    inner.focus();
    expect([document.activeElement === inner, isFocusInAnotherField(field)]).toEqual([true, true]);
    const root = (field.querySelector('#host') as HTMLElement).attachShadow({ mode: 'open' });
    root.append(inner);
    inner.focus();
    expect([root.activeElement === inner, isFocusInAnotherField(field)]).toEqual([true, true]);
  });

  it.each(['<button id="inner"></button>', '<input id="inner" type="checkbox">', '<div id="inner" contenteditable="true"></div>'])('in %s inside the editor, they are not', (html) => {
    const field = editable(`<p>Hi </p><div contenteditable="false">${html}</div>`);
    const inner = field.querySelector<HTMLElement>('#inner') as HTMLElement;
    inner.tabIndex = 0;
    inner.focus();
    expect([document.activeElement === inner, isFocusInAnotherField(field)]).toEqual([true, false]);
  });

  it('in an element whose text the page writes itself, with an EditContext, they are', () => {
    const field = textarea('Hi ');
    const canvas = focusIn('<canvas id="focused"></canvas>');
    Object.defineProperty(canvas, 'editContext', { value: null, configurable: true });
    expect(isFocusInAnotherField(field)).toBe(false);
    Object.defineProperty(canvas, 'editContext', { value: {} });
    expect(isFocusInAnotherField(field)).toBe(true);
  });

  it('in the field itself once the page made another control of it, they are, as long as it is one', () => {
    const field = document.body.appendChild(document.createElement('input'));
    field.focus();
    const kinds = ['text', 'password', 'number', 'checkbox', 'submit', 'search'].map((type) => {
      field.type = type;
      return isFocusInAnotherField(field);
    });
    expect(kinds).toEqual([false, true, true, true, true, false]);
    // Locked for now, it is the same field
    field.readOnly = true;
    expect(isFocusInAnotherField(field)).toBe(false);
  });

  it('in the search field of the Prompt selector, they are not', () => {
    const field = textarea('Hi ');
    const host = document.body.appendChild(document.createElement('div'));
    host.attachShadow({ mode: 'open' }).appendChild(document.createElement('input')).focus();
    expect(isFocusInAnotherField(field)).toBe(true);
    host.id = 'mpm-prompt-selector';
    expect(isFocusInAnotherField(field)).toBe(false);
  });

  it('in a shadow root, a closed one too, they are, unless Chrome answers the script no more', () => {
    const field = textarea('Hi ');
    const host = document.body.appendChild(document.createElement('div'));
    const root = host.attachShadow({ mode: 'open' });
    const password = root.appendChild(document.createElement('input'));
    password.type = 'password';
    password.focus();
    expect(isFocusInAnotherField(field)).toBe(true);

    // A closed one: the page's script does not have it, chrome.dom does
    Object.defineProperty(host, 'shadowRoot', { value: null });
    const find = vi.mocked(chrome.dom.openOrClosedShadowRoot);
    find.mockImplementation((element) => element === host ? root : null);
    expect(isFocusInAnotherField(field)).toBe(true);
    find.mockImplementation(() => { throw new Error('Extension context invalidated.'); });
    expect(isFocusInAnotherField(field)).toBe(false);
    find.mockImplementation((element) => element.shadowRoot);
  });

  it('an event is in the field it is dropped on, or in the one that has the focus', () => {
    const field = textarea('Hi ');
    const [other, button] = [textarea(''), document.body.appendChild(document.createElement('button'))];
    const isElsewhere = (target: EventTarget): boolean => {
      let elsewhere = false;
      window.addEventListener('drop', (event) => { elsewhere = isInAnotherField(event, field); }, { capture: true, once: true });
      target.dispatchEvent(new Event('drop', { bubbles: true, composed: true }));
      return elsewhere;
    };
    expect([field, other, button, document.body, document].map(isElsewhere)).toEqual([false, true, false, false, false]);
    other.focus();
    expect(isElsewhere(document)).toBe(true);
  });
});

describe('typeAtCaret', () => {
  /** The browser's editing command, which the test DOM lacks: writes in the <textarea> that has the focus */
  const editingCommand = vi.fn((_command: string, _showsUi?: boolean, text?: string): boolean => {
    const focused = document.activeElement;
    if (!(focused instanceof HTMLTextAreaElement)) {
      return false;
    }
    focused.setRangeText(text ?? '', focused.selectionStart, focused.selectionEnd, 'end');
    return true;
  });
  const withEditingCommand = (): void => { document.execCommand = editingCommand; };
  const heard = (field: HTMLElement): string[] => {
    const types: string[] = [];
    field.addEventListener('input', (event) => { types.push((event as InputEvent).inputType); });
    return types;
  };

  beforeEach(() => { editingCommand.mockClear(); });
  afterEach(() => { delete (document as Partial<Document>).execCommand; });

  it('types with the editing command where the caret of the focused field is, whatever the point says', () => {
    withEditingCommand();
    const field = textarea('Hi  there', 3);
    field.focus();

    typeAtCaret(field, ' a  b ', { start: 0, end: 0 });

    expect(field.value).toBe('Hi  a  b  there');
    expect(editingCommand).toHaveBeenCalledExactlyOnceWith('insertText', false, ' a  b ');
  });

  it('does nothing while a control inside the editor has the focus: the editing command would type in it', () => {
    withEditingCommand();
    const field = editable('<p>Hi </p><textarea></textarea>');
    const inner = field.querySelector('textarea') as HTMLTextAreaElement;
    inner.focus();
    expect([typeAtCaret(field, 'you', null), inner.value, editingCommand.mock.calls.length]).toEqual([false, '', 0]);
  });

  it.each([
    ['text', (field: HTMLElement) => { const text = field.querySelector('p')?.firstChild; document.getSelection()?.setBaseAndExtent(text as Node, 3, text as Node, 8); }, '<p>Hi you</p>'],
    ['whole lines', (field: HTMLElement) => { document.getSelection()?.setBaseAndExtent(field, 0, field, 1); }, 'you'],
  ])('without the editing command, replaces the %s selected in an editable element, as a key does', (_what, select, expected) => {
    const field = editable('<p>Hi there</p>');
    field.tabIndex = 0;
    field.focus();
    select(field);

    typeAtCaret(field, 'you', insertionPointOf(field));

    expect(field.innerHTML).toBe(expected);
    expect(textBeforeCaret(field)?.endsWith('you')).toBe(true);
  });

  it('knows a field in a shadow root to have the focus', () => {
    const root = document.body.appendChild(document.createElement('div')).attachShadow({ mode: 'open' });
    const field = root.appendChild(document.createElement('textarea'));
    field.value = 'Hi ';
    field.focus();
    expect([typeAtCaret(field, 'you', null), field.value]).toEqual([true, 'Hi you']);
  });

  it.each([
    ['a password', '<input type="password">'],
    ['a button', '<button type="button"></button>'],
    ['a link', '<a href="#sign-in">Sign in</a>'],
    ['a checkbox', '<input type="checkbox">'],
    ['a dialog', '<div role="dialog" tabindex="-1"></div>'],
    ['nothing', ''],
  ])('does nothing while %s has the focus, which stays there: the page hears nothing', (_what, markup) => {
    withEditingCommand();
    const field = textarea('Hi ');
    document.body.insertAdjacentHTML('beforeend', markup);
    if (markup !== '') { (document.body.lastElementChild as HTMLElement).focus(); }
    const focused = document.activeElement;
    expect(focused === document.body).toBe(markup === '');
    const page = vi.fn();
    const moves = ['focus', 'focusin', 'blur', 'focusout', 'change', 'input'];
    for (const type of moves) { window.addEventListener(type, page, true); }

    expect(typeAtCaret(field, 'you', { start: 3, end: 3 })).toBe(false);

    for (const type of moves) { window.removeEventListener(type, page, true); }
    expect([field.value, document.activeElement === focused, page.mock.calls.length]).toEqual(['Hi ', true, 0]);
    expect(editingCommand).not.toHaveBeenCalled();
  });

  it.each([
    ['in its text', '<p>Hi there</p>', (field: HTMLElement) => [field.querySelector('p')?.firstChild, 3] as const, '<p>Hi youthere</p>'],
    ['in an empty paragraph', '<p><br></p>', (field: HTMLElement) => [field.querySelector('p'), 0] as const, '<p>you<br></p>'],
  ])('without the editing command, writes in an editable element %s, the caret after it', (_where, html, caretOf, expected) => {
    const field = editable(html);
    field.tabIndex = 0;
    field.focus();
    const [node, offset] = caretOf(field);
    document.getSelection()?.collapse(node ?? null, offset);
    const types = heard(field);

    typeAtCaret(field, 'you', insertionPointOf(field));

    expect([field.innerHTML, types]).toEqual([expected, ['insertText']]);
    expect(textBeforeCaret(field)?.endsWith('you')).toBe(true);
  });
});
