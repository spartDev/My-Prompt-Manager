/**
 * The plain text of a Platform's input field, and the `//` that opens the Prompt selector from it.
 *
 * Plain TypeScript, loaded with the content script (ADR-002): it reads what the field holds
 * (so an Insertion can be undone), tells whether the user just typed `//` where it opens the
 * selector, removes those two characters, remembers where the caret is (so an Insertion goes
 * there once the selector has closed), types at that caret the letters the selector did not open
 * with, puts the caret at the end of the field, and tells whether the field takes a Prompt at all,
 * and whether the user is in another field of the page.
 *
 * An input field is a <textarea>, an <input>, or a contenteditable element. The text of a
 * contenteditable is read block by block: one line per paragraph, so rich content comes back as
 * plain text.
 */

import { SELECTOR_HOST_ID } from './host';

/** Keys that do nothing on their own: pressing one is not the user going on to something else. */
export const MODIFIER_KEYS: ReadonlySet<string> = new Set([
  'Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'OS', 'CapsLock', 'NumLock', 'ScrollLock', 'Fn', 'FnLock', 'Hyper', 'Super', 'Symbol', 'SymbolLock'
]);

/** The two characters that open the Prompt selector when typed in the input field. */
export const SELECTOR_TRIGGER = '//';

/**
 * Characters an editor puts in its markup that the user neither typed nor sees, such as the
 * zero-width space Lexical keeps beside the caret: not text of the field for the `//`. Not the
 * zero-width joiner and non-joiner (U+200C, U+200D): the user writes those (Persian and Indic
 * scripts, emoji), so two slashes they separate are not a `//`.
 */
const INVISIBLE = /[\u200B\u2060\uFEFF]/g;

const visible = (text: string): string => text.replace(INVISIBLE, '');

/**
 * Zero-width characters, the joiners included, in an element of the field hidden from assistive
 * technology: the marks a Platform's own menu leaves there, not the user's text. M365 Copilot's
 * slash menu ends the paragraph with `<span aria-hidden="true">` holding U+200B U+200C while it is
 * open. A joiner the user writes sits in the editor's ordinary text: an editable hidden span that
 * holds only joiners between two slashes is taken for such marks, as one holding U+200B is.
 */
const HIDDEN_MARKS = /[\u200B-\u200D\u2060\uFEFF]/g;

/**
 * Whether `node` is, or is inside, an element hidden from assistive technology, below `root`: what
 * is around the root itself is not looked at
 */
const isHidden = (node: Node, root: Node): boolean => {
  for (let current: Node | null = node; current && current !== root; current = current.parentNode) {
    if (current.nodeType === Node.ELEMENT_NODE && (current as Element).getAttribute('aria-hidden') === 'true') {
      return true;
    }
  }
  return false;
};

const BLOCK_TAGS = new Set([
  'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DIV', 'DL', 'DT', 'FIGCAPTION', 'FIGURE', 'FOOTER',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HR', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION',
  'TABLE', 'TR', 'UL'
]);

/**
 * Whether the input field is a <textarea> or an <input>, whose text is its value. By instance, as
 * the strategies tell one, not by tag name: a page served as application/xhtml+xml keeps its tag
 * names lowercase ('textarea'). Read as an editable element there, the field held no text of its
 * own: Undo emptied the draft, and the caret was put in the page's text, not in the field
 * (My-Prompt-Manager-ofp0).
 */
const isTextControl = (element: Element): element is HTMLTextAreaElement | HTMLInputElement =>
  element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement;

/**
 * The types of <input> an Insertion puts a Prompt in (takesPrompt): those the user types text in,
 * password excepted. Any other type holds a value the user does not type. A button's label
 * (submit, button, reset, image), a checkbox's or a radio's value and a hidden value read back as
 * they are set: a Prompt appended to a Send button made it 'SendPROMPT', and the Insertion reported
 * success and counted a use (My-Prompt-Manager-ikk3). The browser empties or resets a value it
 * cannot read as a number, a color or a date (number, range, color, the date and time types):
 * those lost the value they held. A file input takes no value at all.
 *
 * A missing or unknown type is text to the browser, and `type` reads 'text' for it.
 *
 * password is left out although the user types in it, for three reasons. Its value is masked, so
 * the user cannot see that the Prompt arrived Verbatim. The page and the browser take it as a
 * credential: the browser offers to save it in its password manager once the form is sent. And the
 * Element picker already refuses to pick a password field (docs/ELEMENT_PICKER_SECURITY.md), so a
 * Custom site reaches one only through a selector typed or imported by hand. The refusal is a
 * failed Insertion, which is announced and counts no use.
 */
const PROMPT_INPUT_TYPES: ReadonlySet<string> = new Set(['text', 'search', 'url', 'tel', 'email']);

/**
 * Whether `field` is of a kind that takes a Prompt: a <textarea>, an <input> of PROMPT_INPUT_TYPES,
 * or an editable element. The type is read at each call: a "Show password" button changes it.
 */
export function takesPromptByKind(field: Element): boolean {
  if (isTextControl(field)) {
    return field instanceof HTMLTextAreaElement || PROMPT_INPUT_TYPES.has(field.type);
  }
  // An editable element as DefaultStrategy and the base restore() tell one, plaintext-only included
  return field instanceof HTMLElement && (field.isContentEditable || field.getAttribute('contenteditable') === 'true');
}

/**
 * Whether the user can type a Prompt in `field`: one of a kind that takes a Prompt
 * (takesPromptByKind), and not locked for now: neither disabled (a disabled <fieldset> around it
 * included, which `:disabled` matches) nor read-only. Any other element takes no Prompt, such as a
 * Send button a Custom site's selector names. The strategies fail the Insertion there before they
 * change anything (PlatformStrategy.takesPrompt), the Prompt selector, as it starts to close, gives
 * the keyboard to another control, since the next Enter or Space would press that Send button, and
 * a `//` typed there is left alone (listenForSelectorTrigger in core/injector.ts).
 */
export function takesPrompt(field: Element): boolean {
  return takesPromptByKind(field) && !(isTextControl(field) && (field.matches(':disabled') || field.readOnly));
}

/** The element's tag name as an HTML page gives it: a page served as XHTML keeps it lowercase ('br') */
const tagOf = (element: Element): string => element.tagName.toUpperCase();

const isBlock = (node: Node | null): boolean =>
  node !== null && node.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has(tagOf(node as Element));

/** The node after `node` in its parent, skipping what holds no content (comments, empty text). */
const nextContent = (node: Node): Node | null => {
  let next = node.nextSibling;
  while (next && (next.nodeType === Node.COMMENT_NODE || (next.nodeType === Node.TEXT_NODE && next.nodeValue === ''))) {
    next = next.nextSibling;
  }
  return next;
};

/**
 * The text under `root`, one line per block. A <br> breaks the line, except the one an editor
 * leaves at the end of a block to keep it open (an empty paragraph is `<p><br></p>`).
 * The zero-width characters of elements hidden from assistive technology (HIDDEN_MARKS) are left
 * out: a Platform's menu leaves them, wherever its editor then moves them (M365 Copilot puts its
 * slash menu's span after an inserted Prompt, read live on 2026-11-16), and they are not the user's.
 */
export function plainTextOf(root: Node): string {
  const lines: string[] = [''];
  // A block has just ended: what comes next starts a new line
  let blockEnded = false;

  const startContent = (): void => {
    if (blockEnded) {
      lines.push('');
      blockEnded = false;
    }
  };

  const walk = (node: Node): void => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        const raw = child.nodeValue ?? '';
        const text = isHidden(child, root) ? raw.replace(HIDDEN_MARKS, '') : raw;
        // Indentation of the markup between two blocks is not text of the field
        const betweenBlocks = text.trim() === '' && (isBlock(child.previousSibling) || isBlock(child.nextSibling));
        if (text !== '' && !betweenBlocks) {
          startContent();
          lines[lines.length - 1] += text;
        }
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const element = child as Element;
        const tag = tagOf(element);
        if (tag === 'BR') {
          if (nextContent(element) !== null) {
            startContent();
            lines.push('');
          }
        } else if (BLOCK_TAGS.has(tag)) {
          if (blockEnded) {
            lines.push('');
            blockEnded = false;
          } else if (lines[lines.length - 1] !== '') {
            lines.push('');
          }
          walk(element);
          blockEnded = true;
        } else {
          walk(element);
        }
      }
    }
  };

  walk(root);
  return lines.join('\n');
}

/** The plain text the input field holds now. */
export function readInputText(field: HTMLElement): string {
  return isTextControl(field) ? field.value : plainTextOf(field);
}

/**
 * The plain text between the start of the field and the caret, as the `//` is read: without the
 * zero-width marks of elements hidden from assistive technology (HIDDEN_MARKS). Null when there is
 * no caret in the field (nothing is focused there, or text is selected), or when it takes no Prompt by
 * its kind: a password is not read.
 */
export function textBeforeCaret(field: HTMLElement): string | null {
  if (isTextControl(field)) {
    if (!takesPromptByKind(field)) {
      return null;
    }
    const { selectionStart, selectionEnd } = field;
    return selectionStart === null || selectionStart !== selectionEnd ? null : field.value.slice(0, selectionStart);
  }

  const selection = field.ownerDocument.getSelection();
  if (!selection?.isCollapsed || !selection.focusNode || !field.contains(selection.focusNode)) {
    return null;
  }
  const range = field.ownerDocument.createRange();
  range.setStart(field, 0);
  range.setEnd(selection.focusNode, selection.focusOffset);
  return plainTextOf(range.cloneContents());
}

/**
 * The plain text a contenteditable field holds before and after `range`, a caret or a selection in
 * it: what an Insertion there must leave as it is. Null when it cannot be told from the markup.
 *
 * Both are measured from the end of the field. The text up to a point cannot be read on its own:
 * a <br> that ends it reads as the break that keeps a line open, not as a line.
 */
export function textAround(field: HTMLElement, range: Range): { before: string; after: string } | null {
  const whole = plainTextOf(field);
  const textFrom = (container: Node, offset: number): string => {
    const rest = field.ownerDocument.createRange();
    rest.selectNodeContents(field);
    rest.setStart(container, offset);
    return plainTextOf(rest.cloneContents());
  };
  const fromStart = textFrom(range.startContainer, range.startOffset);
  const after = textFrom(range.endContainer, range.endOffset);
  if (!whole.endsWith(fromStart) || !fromStart.endsWith(after)) {
    return null;
  }
  return { before: whole.slice(0, whole.length - fromStart.length), after };
}

/**
 * Whether the text before the caret ends with a `//` that opens the Prompt selector: at the very
 * start of the field, or right after a space or a line break. The `//` of `https://` opens nothing.
 */
export function endsWithSelectorTrigger(before: string): boolean {
  const seen = visible(before);
  if (!seen.endsWith(SELECTOR_TRIGGER)) {
    return false;
  }
  const preceding = seen.charAt(seen.length - SELECTOR_TRIGGER.length - 1);
  return preceding === '' || /\s/.test(preceding);
}

/**
 * True when the selection holds text only: no element without text (an image, an icon drawn by
 * the page, a chip the user cannot edit that holds only a zero-width space) that deleting it
 * would take with the slashes. An editor's own span around a zero-width space holds text. The
 * page's elements are judged, not a copy of the selection: a copy holds an empty piece of the
 * element the selection starts at the end of (bold text before the slashes).
 */
function holdsOnlyText(selection: Selection, field: HTMLElement): boolean {
  if (selection.rangeCount === 0) {
    return false;
  }
  const range = selection.getRangeAt(0);
  const root = range.commonAncestorContainer;
  const scope = root.nodeType === Node.ELEMENT_NODE ? (root as Element) : root.parentElement;
  return Array.from(scope?.querySelectorAll('*') ?? []).every((element) => {
    // A chip the user cannot edit holds no text when all it holds is invisible. A text node of
    // Lexical holds text even when empty, as one the slash menu of M365 Copilot leaves
    if (element.getAttribute('data-lexical-text') === 'true' && !element.closest('[contenteditable="false"]')) {
      return true;
    }
    // read as the // is: hidden, its joiners are marks too
    const raw = element.textContent ?? '';
    const chipText = isHidden(element, field) ? raw.replace(HIDDEN_MARKS, '') : visible(raw);
    const text = element.closest('[contenteditable="false"]') ? chipText : raw;
    return text !== '' || !range.intersectsNode(element);
  });
}

/**
 * Reads whether the `//` before the caret of a contenteditable field is gone, the rest kept: the
 * field as it must be afterwards is its text now without the two characters. An editor whose own
 * handler puts the // back, or changes the rest of the draft, did not take the removal. Two things
 * the removal itself changes are not differences: the browser turns a space left at the end of a
 * line into a non-breaking one, and the one line break before a // that ended the field becomes the
 * break that keeps the last line open, which is not read as a line. Neither is a character the user
 * does not see, which an editor may add or drop as it pleases.
 *
 * @param before - The text before the caret, read now, ending with the //
 */
function removalCheck(field: HTMLElement, before: string): () => RemovalByEditor {
  const spaces = (text: string): string => text.replace(/\u00a0/g, ' ');
  const original = visible(plainTextOf(field));
  const typed = visible(before);
  const expected = spaces(original.slice(0, typed.length - SELECTOR_TRIGGER.length) + original.slice(typed.length));
  // Only a // with nothing after it can leave such a break: elsewhere a missing line is a change
  const endedField = original.length === typed.length;
  return () => {
    const now = spaces(visible(plainTextOf(field)));
    if (now === expected || (endedField && expected.endsWith('\n') && now === expected.slice(0, -1))) {
      return 'removed';
    }
    return now === spaces(original) ? 'unchanged' : 'changed';
  };
}

/**
 * What the editor did with the two Backspaces deleteTypedTriggerByEditor sent: took the // out and
 * kept the rest, left the field as it was, or changed it some other way (one slash gone, more than
 * the //), which nothing else may then touch.
 */
export type RemovalByEditor = 'removed' | 'unchanged' | 'changed';

/**
 * Asks the editor of a contenteditable field to delete the `//` before the caret itself, as two
 * presses of Backspace do: one beforeinput event of `deleteContentBackward` per slash. An editor
 * that writes its own DOM (Lexical) handles such an event and cancels it. What the browser's editing
 * command deletes behind its back may come back: Microsoft 365 Copilot's slash menu, while open,
 * puts the // back (read live on 2026-11-16; Lexical 0.41 alone does not).
 *
 * The events go to the field, where such an editor listens: the browser sends them at the caret,
 * from where they reach it, but the editor may have drawn the caret's node anew after the first.
 * Only Lexical, which marks the element it edits with data-lexical-editor, is asked: other editors
 * do not take such an event, or take it their own way. Lexical commits its update in a microtask,
 * which this waits for.
 *
 * Resolves to null when this is not for the editor to do, and removeTypedTrigger removes the //
 * instead: the field is a text control or not a Lexical editor, the caret is not right after the
 * two slashes in one text node, or the editor left the first event alone and the field as it was. Otherwise resolves, once
 * the editor has drawn its change, to what it did with the field (RemovalByEditor): an editor that
 * left the event alone but changed the field took it its own way, and nothing else may touch it.
 */
export async function deleteTypedTriggerByEditor(field: HTMLElement): Promise<RemovalByEditor | null> {
  if (isTextControl(field)) {
    return null;
  }
  const before = textBeforeCaret(field);
  const selection = field.ownerDocument.getSelection();
  const node = selection?.focusNode;
  const offset = selection?.focusOffset ?? 0;
  if (before === null || node?.nodeType !== Node.TEXT_NODE
    || (node.nodeValue ?? '').slice(offset - SELECTOR_TRIGGER.length, offset) !== SELECTOR_TRIGGER) {
    return null;
  }
  const editor = node.parentElement?.closest('[data-lexical-editor="true"]');
  if (!editor || !(field.contains(editor) || editor.contains(field))) {
    return null;
  }
  const removed = removalCheck(field, before);
  const backspace = (): boolean => {
    const event = new InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true, cancelable: true, composed: true });
    field.dispatchEvent(event);
    return event.defaultPrevented;
  };
  // An editor that took the first slash, cancelling the event or changing the field as it heard
  // it, is sent the second
  const cancelled = backspace();
  const took = cancelled || removed() !== 'unchanged';
  if (took) {
    backspace();
  }
  // Lexical draws its change once its update is committed, in a microtask queued by the events
  await Promise.resolve();
  let removal = removed();
  if (cancelled && removal === 'unchanged') {
    // An editor that draws in the next frame, or a later task: the editing command would delete
    // two more characters from a draft that has dropped the // already
    await nextFrame();
    removal = removed();
  }
  // An editor that left the event alone and the field as it was: the // is not its to remove
  return !took && removal === 'unchanged' ? null : removal;
}

/** How long nextFrame waits, at most, for a frame that does not come (a page in the background). */
const FRAME_WAIT_MS = 100;

/** Resolves after the next frame, then a task: when an editor that draws late has drawn. */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    const settle = (): void => {
      window.clearTimeout(timer);
      window.setTimeout(resolve, 0);
    };
    const timer = window.setTimeout(settle, FRAME_WAIT_MS);
    window.requestAnimationFrame(settle);
  });
}

/**
 * Removes the `//` just typed before the caret, as two presses of Backspace would: the rest of the
 * field is not rewritten, and the Platform's editor hears of it through its usual input events.
 * The editor of a contenteditable is asked first to delete them itself (deleteTypedTriggerByEditor):
 * Microsoft 365 Copilot's slash menu puts back a // deleted behind the editor's back, and Lexical
 * (Perplexity) drops an emptied text node together with the key typed into it. An editor that
 * does not take that, or takes it and leaves the field as it was, gets the editing command. When
 * that command is missing or refused, or the `//` is the whole text of an inline element, the two
 * characters are taken out of their text node (only a // with no character the user does not see
 * between or after its slashes: otherwise the selector stays closed and the field as it was). The
 * marks a Platform's menu leaves after the slashes in hidden elements (HIDDEN_MARKS) go with them
 * only by the editing command. Resolves to whether they are gone: the selector does not open over
 * a `//` it could not remove. The editor may still have to tidy up after it: `editorSettled` says
 * when it is done. `wanted` is read once the editor was asked: when it no longer holds (the site was
 * turned off meanwhile), a `//` the editor left stays. So does one whose field has lost the focus to
 * another: the editing command would delete there, a character of a password for one.
 */
export async function removeTypedTrigger(field: HTMLElement, wanted: () => boolean = () => true): Promise<boolean> {
  if (isFocusInAnotherField(field)) {
    return false;
  }
  const byEditor = await deleteTypedTriggerByEditor(field);
  if (byEditor !== null && byEditor !== 'unchanged') {
    return byEditor === 'removed';
  }
  return wanted() && !isFocusInAnotherField(field) && removeByCommand(field);
}

/** removeTypedTrigger without asking the editor: the editing command, or the text node. */
function removeByCommand(field: HTMLElement): boolean {
  const before = textBeforeCaret(field);
  if (before === null || !visible(before).endsWith(SELECTOR_TRIGGER)) {
    return false;
  }
  const document = field.ownerDocument;
  const canExec = typeof document.execCommand === 'function';

  if (isTextControl(field)) {
    if (!before.endsWith(SELECTOR_TRIGGER)) {
      return false;
    }
    const caret = field.selectionStart ?? 0;
    const start = caret - SELECTOR_TRIGGER.length;
    const original = field.value;
    // The field as it must be afterwards: the same text, without the two characters
    const expected = original.slice(0, start) + original.slice(caret);
    field.setSelectionRange(start, caret);
    if (!(canExec && document.execCommand('delete')) && field.value === original) {
      // No editing command here: remove the range, then tell the page as typing would
      field.setRangeText('', start, caret, 'end');
      field.setSelectionRange(start, start);
      field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
    }
    // A page whose own handler put the // back, or changed the rest of the draft, did not take it. One
    // that made a password of the field as it heard the change: it takes no Prompt any more, nor is it read
    return takesPromptByKind(field) && field.value === expected;
  }

  const selection = document.getSelection();
  if (!selection) {
    return false;
  }
  const removed = removalCheck(field, before);

  // A // that is the whole text of an inline element (Lexical's <span data-lexical-text>, in a
  // field that held nothing before it) is not removed by the editing command: the browser removes
  // the element it empties, and an editor that owns the element renders it again, // and all.
  // Its two characters are then taken out of the text node, which such an editor takes: Lexical
  // 0.38 to 0.45 takes the emptied text node out a moment later (see editorSettled)
  const focus = selection.focusNode;
  const fillsInline = focus?.nodeType === Node.TEXT_NODE && focus.nodeValue === SELECTOR_TRIGGER
    && focus.parentNode !== field && !isBlock(focus.parentNode);

  if (canExec && typeof selection.modify === 'function' && !fillsInline) {
    // Back over the two slashes, and over a character the user does not see between them or
    // after them (Lexical's zero-width space)
    // The selection is read as the // is: the marks of a hidden element are not text
    // A selection wholly inside a hidden element is cloned without it: its marks are judged on the page
    const selected = (): string => {
      if (selection.rangeCount === 0) {
        return '';
      }
      const range = selection.getRangeAt(0);
      const text = plainTextOf(range.cloneContents());
      return visible(isHidden(range.commonAncestorContainer, field) ? text.replace(HIDDEN_MARKS, '') : text);
    };
    for (let i = 0; i < SELECTOR_TRIGGER.length + 4 && selected().length < SELECTOR_TRIGGER.length; i++) {
      selection.modify('extend', 'backward', 'character');
    }
    // A selection that took in an element without text (an image) is not deleted
    if (selected() === SELECTOR_TRIGGER && holdsOnlyText(selection, field) && document.execCommand('delete')) {
      // Chrome deletes on the page at once and sends no beforeinput for the editing command, so
      // the editor hears only input. An editor that puts its own DOM back later (from a mutation
      // observer, after this read) is not seen here: the live check covers Copilot
      return removed() === 'removed';
    }
    if (!selection.isCollapsed) {
      selection.collapseToEnd();
    }
  }

  // The editing command is missing or was refused: take the two characters out of their text
  // node, then tell the page as typing would
  const node = selection.focusNode;
  const offset = selection.focusOffset;
  const start = offset - SELECTOR_TRIGGER.length;
  if (node?.nodeType !== Node.TEXT_NODE || start < 0 || (node.nodeValue ?? '').slice(start, offset) !== SELECTOR_TRIGGER) {
    return false;
  }
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, offset);
  range.deleteContents();
  selection.collapse(node, start);
  field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
  return removed() === 'removed';
}

/** How long `editorSettled` waits, at most, for the Platform's editor to take an emptied text out. */
const EDITOR_SETTLE_MS = 100;

/**
 * Resolves once the Platform's editor is done with the removal of the `//`, so that the Prompt
 * selector takes the focus after it. Most editors are done at once. A Lexical editor (Perplexity)
 * whose field the `//` was the whole text of keeps the text node it was taken out of, empty, with
 * the caret in it, and takes it out about 20 ms later, in an update whose commit puts the caret
 * back in the field: in Chrome, that also takes the focus back from whatever has it. The removal
 * is done once that text node has left the page, or after 100 ms for an editor that keeps it.
 */
export function editorSettled(field: HTMLElement): Promise<void> {
  const caret = isTextControl(field) ? null : field.ownerDocument.getSelection()?.focusNode ?? null;
  const emptied = caret !== null && caret.nodeType === Node.TEXT_NODE && caret.nodeValue === ''
    && field.contains(caret) && caret.parentNode !== field && !isBlock(caret.parentNode);
  if (!emptied) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const done = (): void => {
      observer.disconnect();
      window.clearTimeout(timer);
      resolve();
    };
    const observer = new MutationObserver(() => {
      if (!caret.isConnected) {
        done();
      }
    });
    observer.observe(field, { childList: true, subtree: true });
    const timer = window.setTimeout(done, EDITOR_SETTLE_MS);
  });
}

/**
 * Where an Insertion puts the Prompt in an input field: the caret or the selection the field had,
 * as offsets in the value of a <textarea> or an <input>, as a range in a contenteditable. Null
 * when the field has no caret: the Prompt then goes after what the field holds.
 */
export type InsertionPoint = { start: number; end: number; direction?: 'forward' | 'backward' | 'none' } | Range | null;

/**
 * The caret or the selection of the input field now, to be put back with `selectInsertionPoint`. Not
 * read in a control that takes no Prompt by its kind, a password among them: null, as with no caret.
 */
export function insertionPointOf(field: HTMLElement): InsertionPoint {
  if (isTextControl(field)) {
    if (!takesPromptByKind(field)) {
      return null;
    }
    try {
      const { selectionStart, selectionEnd, selectionDirection } = field;
      // The direction too: it says at which end of a selection the caret is
      return selectionStart === null
        ? null
        : { start: selectionStart, end: selectionEnd ?? selectionStart, direction: selectionDirection ?? undefined };
    } catch {
      // An <input> of a type without a text selection
      return null;
    }
  }
  const selection = field.ownerDocument.getSelection();
  if (!selection || selection.rangeCount === 0) {
    return null;
  }
  const range = selection.getRangeAt(0);
  // A copy: the page's selection moves on (into the Prompt selector), the copy stays in the field
  return field.contains(range.startContainer) && field.contains(range.endContainer) ? range.cloneRange() : null;
}

/**
 * Whether the caret or the selection is in the contenteditable `field` with the text of `around`
 * on each side of it: the same place, even in an editor that has built its content again since.
 */
export function isSelectedAt(field: HTMLElement, around: { before: string; after: string } | null): boolean {
  const point = insertionPointOf(field);
  const now = point instanceof Range ? textAround(field, point) : null;
  return around !== null && now?.before === around.before && now.after === around.after;
}

/**
 * Makes `point` the caret or the selection of the input field again. With no point, or one the
 * Platform has since removed from the field, the caret goes after the last character of the field.
 *
 * A <textarea> or an <input> does not take the focus from it. A contenteditable does, in Chromium,
 * and a focus handler of the page that selects everything would leave the whole draft selected for
 * the Prompt to replace: the point is then selected once more, in a field that has the focus. A control
 * that takes no Prompt by its kind is left alone: putting a caret in a password reads its length.
 */
export function selectInsertionPoint(field: HTMLElement, point: InsertionPoint): void {
  if (isTextControl(field)) {
    if (!takesPromptByKind(field)) {
      return;
    }
    const end = field.value.length;
    const { start, end: until, direction } = point && !(point instanceof Range) ? point : { start: end, end, direction: undefined };
    try {
      field.setSelectionRange(Math.min(start, end), Math.min(until, end), direction);
    } catch {
      // An <input> of a type without a text selection
    }
    return;
  }
  const selection = field.ownerDocument.getSelection();
  if (!selection) {
    return;
  }
  let range: Range;
  if (point instanceof Range && field.contains(point.startContainer) && field.contains(point.endContainer)) {
    range = point;
  } else {
    range = field.ownerDocument.createRange();
    range.selectNodeContents(field);
    range.collapse(false);
  }
  const around = textAround(field, range);
  selection.removeAllRanges();
  // A copy: the page can change the range that is selected, and this one is needed again
  selection.addRange(range.cloneRange());
  if (!isSelectedAt(field, around)) {
    selection.removeAllRanges();
    selection.addRange(range);
  }
}

/** The shadow root of `element`, one the page keeps closed included, or null. */
function shadowRootOf(element: Element): ShadowRoot | null {
  if (element.shadowRoot || !(element instanceof HTMLElement)) {
    return element.shadowRoot;
  }
  try {
    return chrome.dom.openOrClosedShadowRoot(element);
  } catch {
    // The extension was updated since: Chrome answers this script no more
    return null;
  }
}

/** The element that has the focus, inside the shadow roots of the page too, or null for none. For a field in a frame, it is the frame. */
export function focusedElement(): HTMLElement | null {
  let active: Element | null = null;
  for (let within = document.activeElement; within; within = shadowRootOf(within)?.activeElement ?? null) {
    active = within;
  }
  return active instanceof HTMLElement && active !== document.body ? active : null;
}

/** Whether `inner` is `outer` or in it, in a shadow root it holds too. */
function holds(outer: Element, inner: Element): boolean {
  for (let node: Element | null = inner; node;) {
    if (outer.contains(node)) {
      return true;
    }
    const root = node.getRootNode();
    node = root instanceof ShadowRoot ? root.host : null;
  }
  return false;
}

/** The types of <input> no text is typed in. */
const UNTYPED_INPUTS: ReadonlySet<string> = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit']);

/**
 * Whether what the user types goes to `element` alone, even inside an editor: a control, whether it takes a
 * Prompt or not (a password, a number, a <select>); a frame, whose fields are not looked into and whose keys
 * are not heard; an element whose text the page writes itself (EditContext: a canvas, for one).
 */
function isTypedIn(element: Element): boolean {
  return element instanceof HTMLInputElement
    ? !UNTYPED_INPUTS.has(element.type)
    : element.matches('textarea, select, iframe, object, embed') || ('editContext' in element && element.editContext !== null);
}

/** Whether the page made of the input field a control that takes no Prompt, a password for one. Not one it locks for now. */
export function isAnotherKind(field: HTMLElement): boolean {
  return isTextControl(field) && !takesPromptByKind(field);
}

/**
 * Whether `element` is a field of the page other than the input field `field`, or in one: what the user types
 * there is no search. So is `field` itself once the page made another kind of control of it, and so is a control
 * or a frame inside an editor. What is editable in the editor is the editor's. The search field of the Prompt
 * selector is not the page's.
 *
 * The one rule for a `//`: asked at each key, before the `//` is removed, before the selector shows, and before
 * it takes or gives back the focus.
 */
function isAnotherField(element: Element, field: HTMLElement): boolean {
  if (element === field) {
    return isAnotherKind(field);
  }
  const selector = document.getElementById(SELECTOR_HOST_ID);
  // The field a Custom site's selector names can be a part of the editor
  if (holds(element, field) || (selector && holds(selector, element))) {
    return false;
  }
  // Or hold the field the user types in: it takes no text itself then
  return holds(field, element) ? takesPromptByKind(field) && isTypedIn(element) : isTypedIn(element) || takesPromptByKind(element);
}

/**
 * Whether the user is in a field of the page other than `field`. What they type there is that field's, a
 * password for one, and so are the focus and the caret (My-Prompt-Manager-qxto): the Prompt selector of a `//`
 * typed in `field` does not open, and nothing is written in `field` meanwhile.
 */
export function isFocusInAnotherField(field: HTMLElement): boolean {
  const focused = focusedElement();
  return focused !== null && isAnotherField(focused, field);
}

/** Whether the focus is in `field`, in a shadow root it holds or is in too, and not in another field inside it. */
export function isFocusIn(field: HTMLElement): boolean {
  const focused = focusedElement();
  return focused !== null && holds(field, focused) && !isAnotherField(focused, field);
}

/** Whether the user made `event` in a field of the page other than `field`: the one with the focus, or the one a text is dropped on. */
export function isInAnotherField(event: Event, field: HTMLElement): boolean {
  const [target] = event.composedPath();
  return (target instanceof Element && isAnotherField(target, field)) || isFocusInAnotherField(field);
}

/**
 * Types `text` in the input field, as the keys the user pressed would have: the letters held while the Prompt
 * selector opened (heldLetters.ts). Exactly as given, and before the next key. The browser's editing command
 * writes it, so the Platform's editor hears of it as of typing.
 *
 * That command writes where the focus is: returns false, with nothing done, when it is not in the field. A field
 * that has it takes the text at its caret, or at `point` when it has none.
 */
export function typeAtCaret(field: HTMLElement, text: string, point: InsertionPoint): boolean {
  const document = field.ownerDocument;
  if (!isFocusIn(field)) {
    return false;
  }
  if (!(typeof document.execCommand === 'function' && document.execCommand('insertText', false, text))) {
    writeAtCaret(field, text, point);
  }
  return true;
}

/** typeAtCaret without the editing command, missing or refused: writes in the field, then tells the page, as removeByCommand does. */
function writeAtCaret(field: HTMLElement, text: string, point: InsertionPoint): void {
  if (isTextControl(field)) {
    field.setRangeText(text, field.selectionStart ?? field.value.length, field.selectionEnd ?? field.value.length, 'end');
  } else {
    if (insertionPointOf(field) === null) {
      selectInsertionPoint(field, point);
    }
    const selection = field.ownerDocument.getSelection();
    // What is selected goes, as with a key
    selection?.deleteFromDocument();
    const { focusNode: node, focusOffset: offset } = selection ?? { focusNode: null, focusOffset: 0 };
    if (node instanceof Text) {
      node.insertData(offset, text);
      selection?.collapse(node, offset + text.length);
    } else {
      const written = field.ownerDocument.createTextNode(text);
      selection?.getRangeAt(0).insertNode(written);
      selection?.collapse(written, text.length);
    }
  }
  field.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
}

/**
 * Puts the focus in the input field, with the caret after its last character. The focus alone in a
 * control that takes no Prompt by its kind, such as a password the page has masked again.
 */
export function focusAtEnd(field: HTMLElement): void {
  field.focus({ preventScroll: true });
  if (isTextControl(field)) {
    if (!takesPromptByKind(field)) {
      return;
    }
    try {
      field.setSelectionRange(field.value.length, field.value.length);
    } catch {
      // An <input> of a type without a text selection (email, number): the focus is enough
    }
    return;
  }
  const selection = field.ownerDocument.getSelection();
  if (!selection) {
    return;
  }
  const range = field.ownerDocument.createRange();
  range.selectNodeContents(field);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}
