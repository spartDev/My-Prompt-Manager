/**
 * The letters typed right after a `//`, while its Prompt selector opens (My-Prompt-Manager-hlok).
 *
 * They are the search the user goes on to, as those typed once the selector shows, so they are held
 * out of the input field for the selector to open with. They stay the user's own words: kept in memory
 * alone, never logged, and typed in the field, in order and as they are, when the selector does not
 * open with them.
 */

import { debug } from '../utils/logger';

import { type InsertionPoint, insertionPointOf, takesPrompt, typeAtCaret } from './inputText';
import type { FindReplacement } from './loadingField';

/** The code of every key an input method takes (Chinese, Japanese, Korean...), the first of a word included, which `isComposing` misses. */
const INPUT_METHOD_KEY = 229;

const composes = (event: KeyboardEvent): boolean => event.isComposing || event.keyCode === INPUT_METHOD_KEY;

/**
 * Whether the key types one character of its own: not a shortcut, nor a key of an input method, whose
 * text the browser writes in the field whatever is done with the key.
 */
const typesCharacter = (event: KeyboardEvent): boolean =>
  /^.$/u.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey && !composes(event);

/** Whether the key typed right after a `//` starts a search. A space or a slash does not: that is text, as in `// note` or `///`. */
export const startsSearch = (event: KeyboardEvent): boolean => typesCharacter(event) && !/[\s/]/.test(event.key);

const keepFromPage = (event: Event): true => {
  event.preventDefault();
  event.stopImmediatePropagation();
  return true;
};

export class HeldLetters {
  private letters = '';
  /** The keys held and still down, by their code: the page does not hear them go up either */
  private readonly down = new Set<string>();
  /** The caret of the field as the `//` was read: a range follows what the editor does with its text since */
  private readonly caret: InsertionPoint;

  constructor(private readonly field: HTMLElement, private readonly findReplacement: FindReplacement | null) {
    this.caret = insertionPointOf(field);
  }

  /** The letters held so far, as typed. */
  get text(): string {
    return this.letters;
  }

  /**
   * Holds `event` when it goes on with the search, so neither the field nor the page has it: a letter,
   * then any character, with a key or without one (the emoji picker, a dictation), or the Enter that ends
   * them. That Enter writes nothing: on the page it would send the message without its Prompt, as it goes
   * down or, on some sites, up; Shift+Enter and Alt+Enter, a line break, would not. Returns whether it did.
   */
  hold(event: Event): boolean {
    if (event.type === 'keyup') {
      return event instanceof KeyboardEvent && this.down.delete(event.code) && keepFromPage(event);
    }
    const typed = event instanceof KeyboardEvent ? this.typedBy(event) : this.writtenBy(event);
    if (typed === null) {
      return false;
    }
    if (event instanceof KeyboardEvent) {
      this.down.add(event.code);
    }
    this.letters += typed;
    return keepFromPage(event);
  }

  /** What a key adds to the letters, nothing for the Enter that ends them; null when it is not to be held. */
  private typedBy(event: KeyboardEvent): string | null {
    if (this.letters !== '' && event.key === 'Enter' && !event.shiftKey && !event.altKey && !composes(event)) {
      return '';
    }
    return (this.letters === '' ? startsSearch(event) : typesCharacter(event)) ? event.key : null;
  }

  /** The text a beforeinput event is about to write after the letters, which would otherwise be before them. */
  private writtenBy(event: Event): string | null {
    return this.letters !== '' && event instanceof InputEvent && event.type === 'beforeinput' && event.inputType === 'insertText'
      ? event.data
      : null;
  }

  /** Hands the letters over, once: to the selector that shows, or to the field. */
  take(): string {
    const { letters } = this;
    this.letters = '';
    return letters;
  }

  /**
   * The selector does not open with the letters: the field takes them, before anything else happens in
   * it. A field that left the page gives them to the one in its place: the one ChatGPT's loading field
   * is followed into, else the one that has the focus, where the next key goes too.
   */
  giveBack(): void {
    const letters = this.take();
    if (letters === '') {
      return;
    }
    const caret = insertionPointOf(this.field) ?? this.caret;
    const place = this.field.isConnected ? { field: this.field, point: caret } : this.findReplacement?.(this.field, caret) ?? focusedField();
    if (!place) {
      debug('The input field left the page with the letters typed after a //');
      return;
    }
    typeAtCaret(place.field, letters, place.point);
  }
}

/** The text field of the page that has the focus and the caret, or null. */
function focusedField(): { field: HTMLElement; point: InsertionPoint } | null {
  const active = document.activeElement;
  const point = active instanceof HTMLElement && takesPrompt(active) ? insertionPointOf(active) : null;
  return point && { field: active as HTMLElement, point };
}
