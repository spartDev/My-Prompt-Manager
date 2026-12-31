/**
 * ChatGPT, while it loads, shows a <textarea> in its composer, then puts its editor in that place with
 * the text carried over. Two things follow for a `//` typed there (My-Prompt-Manager-0c6i,
 * My-Prompt-Manager-p7a4):
 * - The document never hears it. A handler of the page on `window`, in the capture phase, calls
 *   stopPropagation() on the <textarea>'s keydown, beforeinput, input, paste, compositionstart,
 *   pointerdown and click, among others. Another listener of `window` still hears them.
 * - The field it was typed in leaves the page as the Prompt selector opens over it, or soon after.
 *
 * Nothing here applies to the editor ChatGPT then keeps, to the other Platforms or to the Custom sites.
 */

import { getPlatformByHostname } from '../../config/platforms';

import { type InsertionPoint, readInputText, textAround } from './inputText';

/** The field in the place of the loading one, and where its caret goes. */
export interface Replacement {
  field: HTMLElement;
  point: InsertionPoint;
}

/** Finds the field that took the place of `old`, whose caret was at `point`; null when there is none, or it cannot be told. */
export type FindReplacement = (old: HTMLElement, point: InsertionPoint) => Replacement | null;

const isChatGPT = (hostname: string): boolean => getPlatformByHostname(hostname)?.id === 'chatgpt';

/** The page's handler marks its field with `data-has-text`, which stays on it once it has left the page. */
const isLoadingField = (field: Element): field is HTMLTextAreaElement =>
  field instanceof HTMLTextAreaElement && field.dataset.hasText !== undefined;

/** Where the `//` typed in `field`, and what the user does around its Prompt selector, are heard: the window for ChatGPT's loading field, the document for any other. */
export const heardOn = (field: Element, hostname: string): EventTarget => isChatGPT(hostname) && isLoadingField(field) ? window : document;

/** Where a slash is listened to: `heardOn` tells, for the field it was typed in, which of the two counts. */
export const slashTargets = (hostname: string): EventTarget[] => isChatGPT(hostname) ? [document, window] : [document];

/**
 * The fields that can take that place, among those that show: ChatGPT's editor, or another loading
 * <textarea>, which React puts there first when it does not keep the one the server sent. Not one in a
 * dialog.
 */
const candidates = (): HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>('textarea[data-has-text], .ProseMirror[contenteditable="true"]')]
    .filter((field) => field.getClientRects().length > 0 && !field.closest('dialog, [role="dialog"]'));

/** The place `caret` characters into `text`, which the editor holds one paragraph per line; null when it does not. */
function placeInEditor(editor: HTMLElement, text: string, caret: number): Range | null {
  const before = text.slice(0, caret);
  const lines = before.split('\n');
  const paragraph = editor.children.item(lines.length - 1);
  const node = paragraph?.firstChild instanceof Text ? paragraph.firstChild : paragraph;
  const offset = lines[lines.length - 1].length;
  if (!node || offset > (node.nodeValue ?? '').length) {
    return null;
  }
  const range = document.createRange();
  range.setStart(node, offset);
  return textAround(editor, range)?.before === before ? range : null;
}

/**
 * What finds, from now on, the field that takes the place of `field`, in which a `//` was typed; null
 * unless `field` is ChatGPT's loading one. The new field must be the only one of its kind to show since,
 * at the same address, with the text the old one still holds: with any doubt, there is none.
 */
export function replacementOf(field: HTMLElement, hostname: string): FindReplacement | null {
  if (!isChatGPT(hostname) || !isLoadingField(field)) {
    return null;
  }
  const address = location.href;
  const shown = new Set(candidates());
  return (old, point) => {
    if (location.href !== address || !isLoadingField(old)) {
      return null;
    }
    const [next, ...others] = candidates().filter((candidate) => !shown.has(candidate));
    if (!next || others.length > 0 || readInputText(next) !== old.value) {
      return null;
    }
    if (isLoadingField(next)) {
      return { field: next, point };
    }
    const place = placeInEditor(next, old.value, point && !(point instanceof Range) ? point.start : old.value.length);
    return place && { field: next, point: place };
  };
}
