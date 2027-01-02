/**
 * The letters typed right after a `//`, while its Prompt selector opens (My-Prompt-Manager-hlok).
 *
 * They are the search the user goes on to, as those typed once the selector shows, so they are held
 * out of the input field for the selector to open with. They stay the user's own words: kept in memory
 * alone, never logged, and typed in the field, in order and as they are, when the selector does not
 * open with them.
 */

import { debug } from '../utils/logger';

import { type InsertionPoint, insertionPointOf, isAnotherKind, isFocusIn, isFocusInAnotherField, isInAnotherField, selectInsertionPoint, takesPrompt, typeAtCaret } from './inputText';
import type { FindReplacement, Replacement } from './loadingField';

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

/** The Enter that sends the message on the page; Shift+Enter and Alt+Enter, a line break, do not. */
const isSendingEnter = (event: KeyboardEvent): boolean => event.key === 'Enter' && !event.shiftKey && !event.altKey && !composes(event);

/** The browser does nothing with `event`, and what listens after this has none of it: all the page, but for its own capture on the window. */
const keepFromPage = (event: Event): true => {
  event.preventDefault();
  event.stopImmediatePropagation();
  return true;
};

/**
 * The keys kept from the page that are still down. It has not had them go down, so it does not have them go
 * up, when some sites send the message, nor an Enter among them repeat. They can go up once the opening is
 * over, so they are listened for apart from it: until the last one is up, or is pressed again, having gone up
 * unheard, or the window loses the focus, and the keys with it. In another field, which `isElsewhere` tells,
 * nothing is kept from the page. No cleanup ends it: an Enter still down as the site is turned off would repeat
 * on the page, and send the message (privacy-policy.md says so).
 */
class KeysDown {
  private readonly codes = new Set<string>();

  constructor(private readonly isElsewhere: (event: Event) => boolean) {}

  add(event: KeyboardEvent): void {
    this.codes.add(event.code || event.key);
    for (const type of ['keydown', 'keyup', 'blur']) {
      window.addEventListener(type, this.hear, true);
    }
  }

  private readonly hear = (event: Event): void => {
    if (!event.isTrusted) {
      return;
    }
    if (!(event instanceof KeyboardEvent)) {
      // A field that loses the focus is heard here too
      if (!(event.target instanceof Node)) {
        this.codes.clear();
      }
    } else if (this.codes.has(event.code || event.key)) {
      const repeats = event.type === 'keydown' && event.repeat && event.key === 'Enter';
      if (!repeats) {
        this.codes.delete(event.code || event.key);
      }
      // A letter that repeats is text, as one pressed again: for the opening to hold, or for who has the focus
      if ((repeats || event.type === 'keyup') && !this.isElsewhere(event)) {
        keepFromPage(event);
      }
    }
    if (this.codes.size === 0) {
      for (const type of ['keydown', 'keyup', 'blur']) {
        window.removeEventListener(type, this.hear, true);
      }
    }
  };
}

/** How long the page may take to come to the keys that wait. */
const WAITING_KEYS_MS = 1000;

/**
 * Keeps from the page an Enter pressed in the input field before now, which still waits: the user pressed it for
 * the Prompt selector the page has just closed as it opened, and on the page it would send the message. One
 * pressed from now on is the page's, and so is one that comes after a click, which waited with it. `fieldNow` is
 * asked at each key: the field can be replaced meanwhile. No cleanup ends it, as for KeysDown: the site can be
 * turned off as the selector opens.
 */
export function keepWaitingEnter(fieldNow: () => HTMLElement): void {
  const now = performance.now();
  const isElsewhere = (event: Event): boolean => isInAnotherField(event, fieldNow());
  const down = new KeysDown(isElsewhere);
  const over = new AbortController();
  const listening = { capture: true, signal: over.signal };
  window.addEventListener('keydown', (event) => {
    if (event.isTrusted && event.timeStamp <= now && isSendingEnter(event) && event.composedPath().includes(fieldNow()) && !isElsewhere(event)) {
      down.add(event);
      keepFromPage(event);
    }
  }, listening);
  window.addEventListener('pointerdown', (event) => {
    if (event.isTrusted) {
      over.abort();
    }
  }, listening);
  window.setTimeout(() => { over.abort(); }, WAITING_KEYS_MS);
}

interface Wait {
  text: string;
  /** The field and its caret, or null once it is gone, and the text with it */
  findPlace: () => Replacement | null;
  /** The page's address as the user typed the text: at another one, the same field is another conversation's */
  address: string;
}

/** `place`, or null once the page made a password of its field, or another control that takes no Prompt: no letter is typed in it. */
const plainOnly = (place: Replacement | null): Replacement | null => place && !isAnotherKind(place.field) ? place : null;

/**
 * The letters typed after a `//` that wait for the user to be back in its field. Until the field has the focus,
 * they are not typed, and nothing is taken from what has it: a button or a link the user went to is theirs to
 * press, and the search of the Prompt selector is theirs to type in. Every cleanup forgets them.
 */
export class WaitingLetters {
  private readonly waits = new Set<Wait>();

  /** Types `text` where the caret is when the field has the focus, else keeps it until it has. */
  type(text: string, findPlace: Wait['findPlace'], address = window.location.href): void {
    const place = plainOnly(findPlace());
    if (place && !typeAtCaret(place.field, text, place.point)) {
      this.waits.add({ text, findPlace, address });
      window.addEventListener('focusin', this.look, true);
    }
  }

  /**
   * Gives `field` the focus when letters wait for it, and types them: for what brings the user back there, the
   * selector that closes or the Prompts button. Returns whether it did.
   */
  bringBack(field: HTMLElement): boolean {
    const { size } = this.waits;
    if (![...this.waits].some((wait) => this.placeOf(wait)?.field === field)) {
      return false;
    }
    field.focus({ preventScroll: true });
    // The focus moves with no event while another window has it
    this.look();
    return this.waits.size < size;
  }

  /** Forgets them, and listens to nothing. */
  forget(): void {
    this.waits.clear();
    window.removeEventListener('focusin', this.look, true);
  }

  private placeOf({ findPlace, address }: Wait): Replacement | null {
    return window.location.href === address ? plainOnly(findPlace()) : null;
  }

  /** Types what waits for the field that has the focus now, where its caret was, and forgets what can be typed no more. */
  private readonly look = (): void => {
    for (const wait of this.waits) {
      const place = this.placeOf(wait);
      if (place && !isFocusIn(place.field)) {
        continue;
      }
      // First: the page can move the focus as it hears them typed
      this.waits.delete(wait);
      if (place) {
        // A contenteditable that gets the focus has its caret at its start
        selectInsertionPoint(place.field, place.point);
        typeAtCaret(place.field, wait.text, place.point);
      } else {
        debug('The input field, or its page, is gone with the letters typed after a //');
      }
    }
    if (this.waits.size === 0) {
      this.forget();
    }
  };
}

export class HeldLetters {
  private letters = '';
  private readonly down = new KeysDown((event) => this.isTypedElsewhere(event));
  /** The last caret known in the field, for when the page has taken the focus elsewhere */
  private caret: InsertionPoint;
  /** The page's address at the `//` */
  private readonly address = window.location.href;

  /** @param isInputField - Whether an element is the Platform's input field: the one in the place of `field`, on a page that replaces it */
  constructor(
    private readonly field: HTMLElement,
    private readonly findReplacement: FindReplacement | null,
    private readonly isInputField: (element: HTMLElement) => boolean = () => false
  ) {
    this.caret = insertionPointOf(field);
  }

  /** The letters held so far, as typed. */
  get text(): string {
    return this.letters;
  }

  /**
   * Notes where the caret is, if it is in the field. A range kept from before the editor drew its text
   * again, as Lexical does once the `//` is out, is at the start of that text. With the focus in another field
   * inside an editor, the page's selection is beside that field, and is no caret of the user's.
   */
  followCaret(): void {
    if (!isFocusInAnotherField(this.field)) {
      this.caret = insertionPointOf(this.field) ?? this.caret;
    }
  }

  /**
   * Whether the user made `event` where the letters are typed: in the field, and in no other inside it. Once
   * ChatGPT's loading field has left the page, that is in the one in its place, or in none.
   */
  isTypedHere(event: Event): boolean {
    if (this.isTypedElsewhere(event)) {
      return false;
    }
    const path = event.composedPath();
    if (this.field.isConnected) {
      return path.includes(this.field);
    }
    if (!this.findReplacement) {
      return false;
    }
    const next = this.replacement();
    return path[0] === document.body || path[0] === document.documentElement || (next !== null && path.includes(next.field));
  }

  /** Whether the user made `event` in another field than that one, which can be a password: it is that field's, and the letters stop there. */
  isTypedElsewhere(event: Event): boolean {
    return isInAnotherField(event, this.replacement()?.field ?? this.field);
  }

  /**
   * Holds `event`, typed here (isTypedHere), when it goes on with the search, so the field does not have it: a
   * letter, then any character, with a key or without one (the emoji picker, a dictation), or the Enter that
   * ends them. That Enter writes nothing: on the page it would send the message without its Prompt. Returns
   * whether it did.
   */
  hold(event: Event): boolean {
    const typed = event instanceof KeyboardEvent ? this.typedBy(event) : this.writtenBy(event);
    if (typed === null) {
      return false;
    }
    if (event instanceof KeyboardEvent) {
      this.down.add(event);
    }
    this.followCaret();
    this.letters += typed;
    return keepFromPage(event);
  }

  /** What a key adds to the letters, nothing for the Enter that ends them; null when it is not to be held. */
  private typedBy(event: KeyboardEvent): string | null {
    if (this.letters !== '' && isSendingEnter(event)) {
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
   * The selector does not open with the letters: the field takes them, before anything else happens in it, or
   * once the user is back in it (`waiting`). A field that left the page gives them to the one in its place:
   * the one ChatGPT's loading field is followed into, else the Platform's input field that has the focus now. One
   * that has it later can be another conversation's: with none now, they are gone, as the draft they went on is.
   */
  giveBack(waiting: WaitingLetters): void {
    const letters = this.take();
    if (letters === '') {
      return;
    }
    this.followCaret();
    const inItsPlace = this.field.isConnected ? null : this.focusedInputField();
    waiting.type(letters, () => this.field.isConnected ? { field: this.field, point: this.caret } : this.replacement() ?? inItsPlace, this.address);
  }

  /** The field ChatGPT put in the place of its loading one, once that one has left the page, and its caret; null when there is none. */
  private replacement(): Replacement | null {
    return this.field.isConnected ? null : this.findReplacement?.(this.field, this.caret) ?? null;
  }

  /** The Platform's input field, when it has the focus: no other field gets letters that were not typed in it. */
  private focusedInputField(): Replacement | null {
    const active = document.activeElement;
    return active instanceof HTMLElement && takesPrompt(active) && this.isInputField(active)
      ? { field: active, point: insertionPointOf(active) }
      : null;
  }
}
