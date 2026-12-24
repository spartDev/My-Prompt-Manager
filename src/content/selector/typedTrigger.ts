/**
 * A `//` the user typed, followed into the field the Platform puts in the place of the one it was
 * typed in. ChatGPT, while it loads, shows a <textarea> for 1 to 2.6 s, then puts its editor there and
 * carries the text over (read live on 2026-12-23): a `//` typed in that time was lost, or its selector
 * closed as soon as it had opened (My-Prompt-Manager-0c6i, My-Prompt-Manager-p7a4).
 *
 * A `//` read in a field proves nothing about who wrote it (a draft the page restores, a code
 * comment), so one is followed only from the field the user typed it in, into a field that was not in
 * the page then and holds the very same text. Who follows it stops when the user does anything else.
 */

import {
  endsWithSelectorTrigger, type InsertionPoint, insertionPointOf, isTextControl, readInputText, SELECTOR_TRIGGER, takesPrompt, takesPromptByKind, textAround, textBeforeCaret, visible
} from './inputText';

/** How often the new field is looked for once the old one is gone, and for how long at most: the page may carry the text a little later. */
const LOOK_EVERY_MS = 50;
const LOOK_FOR_MS = 1000;

/** The field that took the place of another, and where its caret goes: null for after what it holds. */
export interface FollowedField {
  field: HTMLElement;
  point: InsertionPoint;
}

/** Whether the page took the field away: out of the document, or left there without a box (`display: none`). */
export const isGone = (field: HTMLElement): boolean => !field.isConnected || !field.checkVisibility();

/** Text as two fields are compared by: a <textarea> and an editor do not write a space, or what the user does not see, alike. */
const comparable = (text: string): string => visible(text).replace(/\u00a0/g, ' ');

const caretIn = (node: Node, offset: number): Range => {
  const range = document.createRange();
  range.setStart(node, offset);
  return range;
};

/** The place in `field` with `before` on its left and `after` on its right; undefined when it cannot be told. */
function placeBetween(field: HTMLElement, before: string, after: string): InsertionPoint | undefined {
  if (isTextControl(field)) {
    const start = before.length;
    return comparable(field.value.slice(0, start)) === before ? { start, end: start } : undefined;
  }
  const isThere = (range: Range): boolean => {
    const around = textAround(field, range);
    return around !== null && comparable(around.before) === before && comparable(around.after) === after;
  };
  const own = insertionPointOf(field);
  if (own instanceof Range && own.collapsed && isThere(own)) {
    return own;
  }
  const texts: Node[] = [];
  for (const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT); walker.nextNode();) {
    texts.push(walker.currentNode);
  }
  // The last text that starts at or before the place: the texts come in the order of the field
  const startOf = (text: Node): number => comparable(textAround(field, caretIn(text, 0))?.before ?? '').length;
  let low = 0;
  for (let high = texts.length - 1; low < high;) {
    const middle = Math.ceil((low + high) / 2);
    if (startOf(texts[middle]) <= before.length) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  const text = texts.at(low);
  if (text) {
    const place = caretIn(text, Math.max(0, Math.min(before.length - startOf(text), text.nodeValue?.length ?? 0)));
    if (isThere(place)) {
      return place;
    }
  }
  return after === '' ? null : undefined;
}

export class TypedTrigger {
  /** The fields that showed as the `//` was typed, and those followed since: none is the field that takes the place of this one */
  private readonly known: Set<Element>;
  /** The `//` is out of the field */
  private removed = false;
  private dropped = false;
  private wake: (() => void) | null = null;

  /**
   * @param field - The field the `//` is in: the one it was typed in, then the one that took its place
   * @param before - Its text before the caret, ending with the `//` until it is removed
   * @param after - Its text after the caret
   */
  private constructor(public field: HTMLElement, private before: string, private readonly after: string, private readonly selectors: () => string[]) {
    this.known = new Set<Element>(this.shown()).add(field);
  }

  /**
   * The `//` right before the caret of `field`, where it opens the Prompt selector; null when there is
   * none, or when the field takes no Prompt by its kind: a password is not read. By its kind alone: a
   * field the page locks as it hears the character has the `//` all the same.
   *
   * @param selectors - The Platform's selectors of its input field
   */
  static in(field: HTMLElement, selectors: () => string[]): TypedTrigger | null {
    const typed = takesPromptByKind(field) ? textBeforeCaret(field) : null;
    if (typed === null || !endsWithSelectorTrigger(typed)) {
      return null;
    }
    const before = comparable(typed);
    return new TypedTrigger(field, before, comparable(readInputText(field)).slice(before.length), selectors);
  }

  /** The `//` was taken out of the field: the field that takes its place holds the text without it. */
  markRemoved(): void {
    this.removed = true;
    this.before = this.before.slice(0, -SELECTOR_TRIGGER.length);
  }

  /** The user went on to something else: the `//` is not followed any more. */
  drop(): void {
    this.dropped = true;
    this.wake?.();
  }

  /**
   * Waits for the field that takes the place of this one, a second at most, and follows the `//` into
   * it. Null when none does, or once `wanted` no longer holds.
   */
  async next(wanted: () => boolean): Promise<FollowedField | null> {
    for (let waited = 0; wanted() && !this.dropped; waited += LOOK_EVERY_MS) {
      const found = this.find();
      if (found) {
        this.field = found.field;
        this.known.add(found.field);
        return found;
      }
      if (waited >= LOOK_FOR_MS) {
        return null;
      }
      await new Promise<void>((resolve) => {
        this.wake = resolve;
        window.setTimeout(resolve, LOOK_EVERY_MS);
      });
    }
    return null;
  }

  /** The one new field that holds the text; null for none, or for two that are not one inside the other: which is the user's cannot be told. */
  private find(): FollowedField | null {
    const found: FollowedField[] = [];
    for (const field of this.shown()) {
      const point = this.known.has(field) ? undefined : this.placeIn(field);
      if (point !== undefined) {
        found.push({ field, point });
      }
    }
    const [first] = found;
    return first && found.every(({ field }) => field.contains(first.field) || first.field.contains(field)) ? first : null;
  }

  /**
   * Where the caret goes in a new field that holds the same text; undefined when it does not. While the
   * `//` is still in that text, the field must have the focus, and its caret right after the `//`: nothing
   * is taken out of a field from any other place.
   */
  private placeIn(field: HTMLElement): InsertionPoint | undefined {
    if (comparable(readInputText(field)) !== this.before + this.after) {
      return undefined;
    }
    if (this.removed) {
      return placeBetween(field, this.before, this.after);
    }
    const caretIsThere = field.contains(document.activeElement) && comparable(textBeforeCaret(field) ?? '') === this.before;
    return caretIsThere ? null : undefined;
  }

  /** The fields of the Platform that show and take a Prompt now, in the order of its selectors */
  private shown(): HTMLElement[] {
    const fields = new Set<HTMLElement>();
    for (const selector of this.selectors()) {
      let named: NodeListOf<HTMLElement>;
      try {
        named = document.querySelectorAll<HTMLElement>(selector);
      } catch {
        // A custom site's selector the browser does not parse
        continue;
      }
      for (const field of named) {
        const { width, height } = field.getBoundingClientRect();
        if (width > 0 && height > 0 && takesPrompt(field)) {
          fields.add(field);
        }
      }
    }
    return [...fields];
  }
}
