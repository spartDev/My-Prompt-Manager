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

/**
 * The smooth scrolls of bringKeyboardRingIntoView under way, by scroller: where each ends, and the last place its
 * scroller was seen at. A scroller that leaves the page mid-scroll takes its own along
 */
const scrollsUnderWay = new WeakMap<Element, { end: number; seen: number }>();

/**
 * Forgets the scroll under way once it has ended, or once the list goes up, which it never does itself: the user
 * scrolls back, and their place is theirs
 */
const followScroll = ({ type, currentTarget }: Event): void => {
  if (!(currentTarget instanceof Element)) { return; }
  const scroll = scrollsUnderWay.get(currentTarget);
  if (scroll === undefined) { return; }
  if (type === 'scrollend' || currentTarget.scrollTop < scroll.seen) {
    scrollsUnderWay.delete(currentTarget);
  } else {
    scroll.seen = currentTarget.scrollTop;
  }
};

/** How far the smooth scroll of `scroller` under way still has to go: 0 with none, or once the list has gone up */
const leftToScroll = (scroller: Element): number => {
  const scroll = scrollsUnderWay.get(scroller);
  return scroll === undefined || scroller.scrollTop < scroll.seen ? 0 : Math.max(0, scroll.end - scroller.scrollTop);
};

/**
 * Moves `scroller` down after something above it pushed its content down by `pushed` px, so that the ring of
 * the control with the keyboard in it is not lost past its bottom: a Notification's room opening or growing
 * under a Section's header (NotificationSlot, My-Prompt-Manager-og9g). Only when the keyboard is on a control
 * inside `scroller` that matches `:focus-visible`: the keyboard reached it, not a click, so a pointer user's
 * list stays where they left it. A text field and a `<select>` match it after a click too, and are kept in
 * view on purpose: the next key goes to them.
 *
 * It takes back what the push did, no more: `scroller` moves by what the ring (RING_ROOM around the control's
 * box) runs past its bottom, up to the whole pixel, and by `pushed` at most, so a ring the user had left cut
 * at the bottom stays as cut, and one they had left wholly under it moves nothing. Never up, and never the
 * ring's top out of view: a control already cut at the top, or taller than `scroller`, does not send the list
 * to its top. Smoothly, but at once under `prefers-reduced-motion`. Returns whether it scrolled.
 *
 * A smooth scroll replaces the one under way from where it stands: when a second push comes before the first
 * one's scroll has ended (a taller Notification within about 130 ms), what is left of that scroll counts with it
 */
export const bringKeyboardRingIntoView = (scroller: Element, pushed: number): boolean => {
  const control = document.activeElement;
  if (control === null || control === scroller || !scroller.contains(control) || !control.matches(':focus-visible')) { return false; }
  const box = control.getBoundingClientRect();
  const view = scroller.getBoundingClientRect();
  const ringTop = box.top - RING_ROOM;
  const owed = pushed + leftToScroll(scroller);
  // Under the bottom before the push already
  if (ringTop - owed >= view.bottom) { return false; }
  const past = box.bottom + RING_ROOM - view.bottom;
  const top = Math.min(Math.ceil(past), owed, ringTop - view.top);
  if (top <= 0) { return false; }
  const atOnce = prefersReducedMotion();
  if (atOnce) {
    scrollsUnderWay.delete(scroller);
  } else {
    // At the list's end at most, where the scroll stops
    const end = Math.min(scroller.scrollTop + top, scroller.scrollHeight - scroller.clientHeight);
    scrollsUnderWay.set(scroller, { end, seen: scroller.scrollTop });
    // The same function each time, so each is added once
    scroller.addEventListener('scroll', followScroll);
    scroller.addEventListener('scrollend', followScroll);
  }
  scroller.scrollBy({ top, behavior: atOnce ? 'instant' : 'smooth' });
  return true;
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
