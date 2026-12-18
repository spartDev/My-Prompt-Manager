import type { RefObject } from 'react';
import { useLayoutEffect, useRef } from 'react';

import { prefersReducedMotion } from '../theme/motion';

/**
 * The room kept around a control for its focus ring, at the list's top and bottom: the widest ring of the
 * focus classes, `focus-primary`'s 2px outline 2px out
 */
const RING_ROOM = 4;

/** How far the ring of `control` runs past the top (negative) or the bottom (positive) of `view`: 0 inside */
const ringPast = (control: Element, view: Element): number => {
  const box = control.getBoundingClientRect();
  const area = view.getBoundingClientRect();
  if (box.top - RING_ROOM < area.top) { return box.top - RING_ROOM - area.top; }
  return Math.max(0, box.bottom + RING_ROOM - area.bottom);
};

/** The height of `item` with its scroll margin above and below, which a scroll into view keeps clear */
const heightWithMargins = (item: Element): number => {
  const style = window.getComputedStyle(item);
  const margin = (value: string | undefined): number => Number.parseFloat(value ?? '') || 0;
  return item.getBoundingClientRect().height + margin(style.scrollMarginTop) + margin(style.scrollMarginBottom);
};

/**
 * Keeps in view the control with the keyboard whose item a change moves within a list
 * (My-Prompt-Manager-5pz8). React reorders the nodes, the item's own or those around it; the control keeps
 * the keyboard or gets it back, and the scroll of every container around it stays where it was: the control
 * can end up out of the list's visible area, its ring unseen (WCAG 2.4.11). Under All, Enter on the top
 * card's Unpin sends the card to the end of the list, and Enter on the bottom card's Pin sends it to the top.
 *
 * In the commit that moves the item, once the control has kept the keyboard or been given it back, before any
 * passive effect: when the control with the keyboard is in an item of `list` whose place in `keys` the change
 * moved, it matches `:focus-visible`, and its ring (RING_ROOM around its box) is not whole inside `scroller`
 * from top to bottom, the item is scrolled into view, `block: 'nearest'`, with its scroll margin. When the item and
 * its scroll margin are taller than the scroller, the scroller moves the control alone the nearest way, its
 * ring clear of the edge. Smoothly, but at once under `prefers-reduced-motion`.
 *
 * `:focus-visible` is Chrome's mark of a keyboard focus, not of a ring drawn: a control whose ring draws on
 * `:focus` (`focus-interactive`) shows it after a click too. A click on a control the keyboard did not reach
 * with Tab, one that did not have the keyboard or one an earlier click gave it to, leaves it without
 * `:focus-visible`, and the list stays where the user left it; a click on the control that has the
 * keyboard, reached with Tab, leaves it `:focus-visible`, and the list follows its item. Nothing scrolls
 * when the ring stays in view, when the item keeps its place, or when the keyboard is outside the list.
 *
 * `scroller` opts out of scroll anchoring (`overflow-anchor: none`): Chrome's anchoring moves the scroll at
 * the change, before this hook runs, to keep in place a node the change moved. In the Library, under a
 * search, it scrolled the list after a click and with the ring in view, and the keyboard's scroll became a
 * jump.
 *
 * `keys` are the keys of the items of `list`, in their order: the item at index i of `list` is keys[i].
 */
export const useKeyboardInViewOnMove = (
  list: RefObject<HTMLElement | null>,
  scroller: RefObject<HTMLElement | null>,
  keys: readonly string[]
): void => {
  const keysBefore = useRef(keys);
  useLayoutEffect(() => {
    const before = keysBefore.current;
    keysBefore.current = keys;
    const items = list.current;
    const view = scroller.current;
    const control = document.activeElement;
    if (items === null || view === null || control === null) { return; }
    const index = Array.from(items.children).findIndex(item => item.contains(control));
    // The keyboard outside the list
    if (index === -1) { return; }
    const item = items.children.item(index);
    const indexBefore = before.indexOf(keys[index] ?? '');
    if (item === null || indexBefore === -1 || indexBefore === index) { return; }
    const past = ringPast(control, view);
    if (!control.matches(':focus-visible') || past === 0) { return; }
    const behavior: ScrollBehavior = prefersReducedMotion() ? 'instant' : 'smooth';
    if (heightWithMargins(item) <= view.clientHeight) {
      item.scrollIntoView({ block: 'nearest', behavior });
    } else {
      view.scrollBy({ top: past, behavior });
    }
  }, [keys, list, scroller]);
};
