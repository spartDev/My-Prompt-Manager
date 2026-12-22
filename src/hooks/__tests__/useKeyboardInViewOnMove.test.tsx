import { cleanup, render, screen } from '@testing-library/react';
import { type FC, useEffect, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { bringKeyboardRingIntoView, useKeyboardInViewOnMove } from '../useKeyboardInViewOnMove';

/** The layout the tests give the list: each item ITEM px from the next, its Pin PIN_TOP px down it */
const ITEM = 100;
const PIN_TOP = 10;
const PIN_HEIGHT = 20;
/** The room the hook keeps around a control for its ring */
const RING_ROOM = 4;

/** What a passive effect of a child of the list saw: how many scrolls had been asked by then */
const seenByAPassiveEffect: number[] = [];

/** A child of the list whose passive effect runs at each commit, after every layout effect of it, and before its parent's passive effects */
const PassiveProbe: FC = () => {
  useEffect(() => {
    seenByAPassiveEffect.push(scrolled.length);
  });
  return null;
};

/** A list wired the way LibraryView wires its cards: the scroller, the list, an item per key with its Pin */
const List: FC<{ keys: string[] }> = ({ keys }) => {
  const list = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLElement>(null);
  useKeyboardInViewOnMove(list, scroller, keys);
  return (
    <>
      <button type="button">Outside</button>
      <main ref={scroller} data-testid="scroller">
        <div ref={list} role="list">
          {keys.map(key => (
            <div key={key} role="listitem" data-key={key}>
              <button type="button">{`Pin ${key}`}</button>
            </div>
          ))}
        </div>
        <PassiveProbe />
      </main>
    </>
  );
};

const rect = (top: number, height: number): DOMRect =>
  ({ top, bottom: top + height, left: 0, right: 300, width: 300, height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

let view = 250;
/** How far the list is scrolled: the items lie this much higher */
let scrollTop = 0;
/** How far the list can scroll, or null for its six items under the view */
let furthest: number | null = null;
let itemHeight = ITEM - 10;
let itemMargin = 0;
/** The height of each Pin: PIN_HEIGHT, or more than the scroller shows */
let pinHeight = PIN_HEIGHT;
let focusVisible = true;
let reducedMotion = false;
const scrolled: { target: string; options: ScrollIntoViewOptions | ScrollToOptions | boolean | undefined }[] = [];

beforeEach(() => {
  view = 250;
  scrollTop = 0;
  furthest = null;
  itemHeight = ITEM - 10;
  itemMargin = 0;
  pinHeight = PIN_HEIGHT;
  focusVisible = true;
  reducedMotion = false;
  scrolled.length = 0;
  seenByAPassiveEffect.length = 0;
  // Each item lies at its index's place; its Pin near its top; the scroller shows `view` px from 0
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.getAttribute('data-testid') === 'scroller') { return rect(0, view); }
    const item = this.closest('[data-key]');
    if (item === null || item.parentElement === null) { return rect(0, 0); }
    const top = Array.from(item.parentElement.children).indexOf(item) * ITEM - scrollTop;
    return this === item ? rect(top, itemHeight) : rect(top + PIN_TOP, pinHeight);
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.getAttribute('data-testid') === 'scroller' ? view : 0;
  });
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
    return this.getAttribute('data-testid') === 'scroller' ? (furthest === null ? SIX.length * ITEM : furthest + view) : 0;
  });
  vi.spyOn(Element.prototype, 'scrollTop', 'get').mockImplementation(function (this: Element) {
    return this.getAttribute('data-testid') === 'scroller' ? scrollTop : 0;
  });
  // happy-dom has no scroll margin: each item gets `itemMargin` above and below, the two the hook reads
  const getComputedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element: Element) => {
    if (!element.hasAttribute('data-key')) { return getComputedStyle(element); }
    const margins: Pick<CSSStyleDeclaration, 'scrollMarginTop' | 'scrollMarginBottom'> = {
      scrollMarginTop: `${String(itemMargin)}px`,
      scrollMarginBottom: `${String(itemMargin)}px`
    };
    return margins as CSSStyleDeclaration;
  });
  vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element, options?: ScrollIntoViewOptions | boolean) {
    scrolled.push({ target: this.getAttribute('data-key') ?? this.textContent, options });
  });
  vi.spyOn(Element.prototype, 'scrollBy').mockImplementation(function (this: Element, options?: ScrollToOptions | number) {
    scrolled.push({ target: this.getAttribute('data-testid') ?? '', options: typeof options === 'number' ? undefined : options });
  });
  // happy-dom matches :focus-visible on any focused element: a control a click gave the keyboard to is told apart here
  const matches = Element.prototype.matches;
  vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector: string) {
    return selector === ':focus-visible' ? focusVisible && this === document.activeElement : matches.call(this, selector);
  });
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
    matches: reducedMotion && query === '(prefers-reduced-motion: reduce)',
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn()
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

const SIX = ['a', 'b', 'c', 'd', 'e', 'f'];
/** The first moved last, as the top card unpinned under All */
const FIRST_LAST = ['b', 'c', 'd', 'e', 'f', 'a'];
/** The last moved first, as the bottom card pinned under All */
const LAST_FIRST = ['f', 'a', 'b', 'c', 'd', 'e'];

const pin = (key: string): HTMLElement => screen.getByRole('button', { name: `Pin ${key}` });

/** Where the ring of `control` lies once the list has scrolled by `by`: its box with RING_ROOM around it */
const ringAfter = (control: HTMLElement, by: number): { top: number; bottom: number } => {
  const box = control.getBoundingClientRect();
  return { top: box.top - by - RING_ROOM, bottom: box.bottom - by + RING_ROOM };
};

describe('useKeyboardInViewOnMove (My-Prompt-Manager-5pz8)', () => {
  it('scrolls the moved item into view, nearest and smoothly, when the ring of the control with the keyboard ends up out of view', () => {
    const { rerender } = render(<List keys={SIX} />);
    pin('a').focus();

    rerender(<List keys={FIRST_LAST} />);

    expect(pin('a')).toHaveFocus();
    expect(scrolled).toEqual([{ target: 'a', options: { block: 'nearest', behavior: 'smooth' } }]);
  });

  it('scrolls back up to an item moved from the bottom to the top', () => {
    // The list scrolled to its end: the sixth's Pin at 210 to 230, in view
    scrollTop = 300;
    const { rerender } = render(<List keys={SIX} />);
    pin('f').focus();

    rerender(<List keys={LAST_FIRST} />);

    expect(pin('f')).toHaveFocus();
    expect(scrolled).toEqual([{ target: 'f', options: { block: 'nearest', behavior: 'smooth' } }]);
  });

  it('scrolls in the commit that moves the item, before any passive effect of it', () => {
    const { rerender } = render(<List keys={SIX} />);
    pin('a').focus();

    rerender(<List keys={FIRST_LAST} />);

    // A child's passive effect runs before its parent's: with the scroll in a passive effect it would see none
    expect(seenByAPassiveEffect).toEqual([0, 1]);
  });

  it('jumps at once under prefers-reduced-motion', () => {
    reducedMotion = true;
    const { rerender } = render(<List keys={SIX} />);
    pin('a').focus();

    rerender(<List keys={FIRST_LAST} />);

    expect(scrolled).toEqual([{ target: 'a', options: { block: 'nearest', behavior: 'instant' } }]);
  });

  it('does not scroll when the ring of the control stays in view', () => {
    const { rerender } = render(<List keys={SIX} />);
    pin('a').focus();

    // Second: its Pin at 110 to 130, its ring at 106 to 134, inside the 250px shown
    rerender(<List keys={['b', 'a', 'c', 'd', 'e', 'f']} />);

    expect(pin('a')).toHaveFocus();
    expect(scrolled).toEqual([]);
  });

  it('scrolls when the control is in view but its ring is cut at the edge', () => {
    // Third, its Pin at 210 to 230 inside the 232px shown, its ring down to 234
    view = 232;
    const { rerender } = render(<List keys={SIX} />);
    pin('a').focus();

    rerender(<List keys={['b', 'c', 'a', 'd', 'e', 'f']} />);

    expect(scrolled).toEqual([{ target: 'a', options: { block: 'nearest', behavior: 'smooth' } }]);
  });

  it('does not scroll for a control that does not match :focus-visible, as one a click gave the keyboard to', () => {
    focusVisible = false;
    const { rerender } = render(<List keys={SIX} />);
    pin('a').focus();

    rerender(<List keys={FIRST_LAST} />);

    expect(pin('a')).toHaveFocus();
    expect(scrolled).toEqual([]);
  });

  it('does not scroll when the keyboard is outside the list', () => {
    const { rerender } = render(<List keys={SIX} />);
    screen.getByRole('button', { name: 'Outside' }).focus();

    rerender(<List keys={FIRST_LAST} />);

    expect(scrolled).toEqual([]);
  });

  it('does not scroll when the item with the keyboard keeps its place, out of view as the user left it', () => {
    const { rerender } = render(<List keys={SIX} />);
    // Fifth, its Pin at 410: out of view, as after the user scrolled the list away from it
    pin('e').focus();

    rerender(<List keys={['b', 'a', 'c', 'd', 'e', 'f']} />);

    expect(pin('e')).toHaveFocus();
    expect(scrolled).toEqual([]);
  });

  it('does not scroll at a render that moves nothing', () => {
    const { rerender } = render(<List keys={SIX} />);
    pin('a').focus();

    rerender(<List keys={[...SIX]} />);

    expect(scrolled).toEqual([]);
  });

  describe('an item taller than the list shown', () => {
    it('moved down, scrolls the list by the control alone, its ring clear of the bottom', () => {
      itemHeight = 251;
      const { rerender } = render(<List keys={SIX} />);
      pin('a').focus();

      rerender(<List keys={FIRST_LAST} />);

      // The Pin at 510 to 530: down until its ring ends at the list's bottom
      expect(scrolled).toEqual([{ target: 'scroller', options: { top: 530 + RING_ROOM - 250, behavior: 'smooth' } }]);
      const ring = ringAfter(pin('a'), 530 + RING_ROOM - 250);
      expect(ring.top).toBeGreaterThanOrEqual(0);
      expect(ring.bottom).toBeLessThanOrEqual(250);
    });

    it('moved up, scrolls the list by the control alone, its ring clear of the top', () => {
      itemHeight = 251;
      scrollTop = 300;
      const { rerender } = render(<List keys={SIX} />);
      pin('f').focus();

      rerender(<List keys={LAST_FIRST} />);

      // The Pin at -290 to -270: up until its ring starts at the list's top
      expect(scrolled).toEqual([{ target: 'scroller', options: { top: -290 - RING_ROOM, behavior: 'smooth' } }]);
      const ring = ringAfter(pin('f'), -290 - RING_ROOM);
      expect(ring.top).toBeGreaterThanOrEqual(0);
      expect(ring.bottom).toBeLessThanOrEqual(250);
    });

    it('counts the item\'s scroll margin: an item that fits alone but not with its margin moves the control alone', () => {
      itemHeight = 230;
      itemMargin = 12;
      const { rerender } = render(<List keys={SIX} />);
      pin('a').focus();

      rerender(<List keys={FIRST_LAST} />);

      expect(scrolled).toEqual([{ target: 'scroller', options: { top: 530 + RING_ROOM - 250, behavior: 'smooth' } }]);
    });
  });
});

// My-Prompt-Manager-og9g: the same rule for content pushed down from outside the scroller, a Notification's
// room opening above it (NotificationSlot): only the ring of the control with the keyboard, and only what the
// push sent past the bottom. The boxes below are read once the push is made, as the slot's commit reads them
describe('bringKeyboardRingIntoView (My-Prompt-Manager-og9g)', () => {
  const scroller = (): HTMLElement => screen.getByTestId('scroller');

  it('moves the scroller down by what the push sent the ring past its bottom, smoothly', () => {
    // The fourth's Pin at 310 to 330, its ring down to 334, under the 250px shown; 84px less, whole inside
    render(<List keys={SIX} />);
    pin('d').focus();

    expect(bringKeyboardRingIntoView(scroller(), 100)).toBe(true);

    expect(scrolled).toEqual([{ target: 'scroller', options: { top: 330 + RING_ROOM - 250, behavior: 'smooth' } }]);
  });

  it('rounds up to the whole pixel, never past the push itself, and goes at once under reduced motion', () => {
    reducedMotion = true;
    scrollTop = 0.5;
    render(<List keys={SIX} />);
    pin('d').focus();

    // The ring 83.5px past the bottom
    expect(bringKeyboardRingIntoView(scroller(), 100)).toBe(true);
    expect(bringKeyboardRingIntoView(scroller(), 83.75)).toBe(true);

    expect(scrolled).toEqual([
      { target: 'scroller', options: { top: 84, behavior: 'instant' } },
      { target: 'scroller', options: { top: 83.75, behavior: 'instant' } }
    ]);
  });

  it('a ring already cut at the bottom before the push: by the push alone, the cut the user left stays', () => {
    // 84px past the bottom after a push of 60: 24 of its 28px were past it before
    render(<List keys={SIX} />);
    pin('d').focus();

    expect(bringKeyboardRingIntoView(scroller(), 60)).toBe(true);

    expect(scrolled).toEqual([{ target: 'scroller', options: { top: 60, behavior: 'smooth' } }]);
  });

  it('a ring wholly under the bottom before the push, as the user scrolled away from it: nothing moves', () => {
    render(<List keys={SIX} />);
    pin('d').focus();

    expect(bringKeyboardRingIntoView(scroller(), 56)).toBe(false);

    expect(scrolled).toEqual([]);
  });

  it('a control already cut at the top, which no push down did: never up', () => {
    // Its Pin at -10.5 to 9.5
    scrollTop = 20.5;
    render(<List keys={SIX} />);
    pin('a').focus();

    expect(bringKeyboardRingIntoView(scroller(), 100)).toBe(false);

    expect(scrolled).toEqual([]);
  });

  it('a control taller than the scroller, cut at both ends: nothing moves, neither up to its top nor down', () => {
    // The first's Pin at -140 to 260, its ring from -144 to 264, around the 250px shown
    scrollTop = 150;
    pinHeight = 400;
    render(<List keys={SIX} />);
    pin('a').focus();

    expect(bringKeyboardRingIntoView(scroller(), 35)).toBe(false);

    expect(scrolled).toEqual([]);
  });

  it('a control taller than the scroller, its top in view: down to its ring\'s top at most, which the room did not cut', () => {
    // The first's Pin at 10 to 410, its ring from 6
    pinHeight = 400;
    render(<List keys={SIX} />);
    pin('a').focus();

    expect(bringKeyboardRingIntoView(scroller(), 200)).toBe(true);

    expect(scrolled).toEqual([{ target: 'scroller', options: { top: PIN_TOP - RING_ROOM, behavior: 'smooth' } }]);
  });

  it('no push, or a room that shrinks: nothing moves', () => {
    render(<List keys={SIX} />);
    pin('d').focus();

    expect(bringKeyboardRingIntoView(scroller(), 0)).toBe(false);
    expect(bringKeyboardRingIntoView(scroller(), -35)).toBe(false);

    expect(scrolled).toEqual([]);
  });

  // CodeRabbit and Copilot on PR #864: a second Notification, taller, before the smooth scroll of the first has
  // ended. A smooth scroll replaces the one under way from where it stands, so what was left of it was lost, and
  // the Copy stayed cut by as much (34px, the clipboard refusing Share, then Copy)
  describe('a second push while the smooth scroll of the first is under way', () => {
    /** The list seen at `top` while it scrolls */
    const scrollsTo = (top: number, type: 'scroll' | 'scrollend' = 'scroll'): void => {
      scrollTop = top;
      scroller().dispatchEvent(new Event(type));
    };
    /** The room takes `by` px more: the scroller, its bottom fixed, shows that much less */
    const push = (by: number): boolean => {
      view -= by;
      return bringKeyboardRingIntoView(scroller(), by);
    };
    /** The fourth's Pin, its ring sent 84px past the bottom by a first push of 100: the list scrolls to 84 */
    const firstPush = (): void => {
      render(<List keys={SIX} />);
      pin('d').focus();
      view = 350;
      expect(push(100)).toBe(true);
      expect(scrolled).toEqual([{ target: 'scroller', options: { top: 84, behavior: reducedMotion ? 'instant' : 'smooth' } }]);
      scrolled.length = 0;
    };

    it('part of the way: by the push and what is left of the first scroll', () => {
      firstPush();
      scrollsTo(12);
      scrollsTo(30);

      expect(push(35)).toBe(true);

      // 54 left of the first, and 35
      expect(scrolled).toEqual([{ target: 'scroller', options: { top: 89, behavior: 'smooth' } }]);
    });

    it('in the same frame, the list not moved yet, the ring wholly under the bottom: by both', () => {
      firstPush();

      expect(push(35)).toBe(true);

      expect(scrolled).toEqual([{ target: 'scroller', options: { top: 119, behavior: 'smooth' } }]);
    });

    it('a third counts what is left of both', () => {
      firstPush();
      scrollsTo(30);
      expect(push(35)).toBe(true);
      scrollsTo(60);

      expect(push(18)).toBe(true);

      // To 119, seen at 60, and 18
      expect(scrolled[1]).toEqual({ target: 'scroller', options: { top: 77, behavior: 'smooth' } });
    });

    it('once the first has ended, the push alone: a cut the user makes then stays', () => {
      firstPush();
      scrollsTo(84);
      scrollsTo(84, 'scrollend');
      scrollsTo(60);
      scrollsTo(60, 'scrollend');

      expect(push(35)).toBe(true);

      expect(scrolled).toEqual([{ target: 'scroller', options: { top: 35, behavior: 'smooth' } }]);
    });

    it('stopped short of its end, as by the user\'s hand on the scroll bar: the push alone from there', () => {
      firstPush();
      scrollsTo(60);
      scrollsTo(60, 'scrollend');

      expect(push(35)).toBe(true);

      expect(scrolled).toEqual([{ target: 'scroller', options: { top: 35, behavior: 'smooth' } }]);
    });

    it.each([
      { told: 'told by a scroll event', back: () => { scrollsTo(60); } },
      { told: 'before its scroll event', back: () => { scrollTop = 60; } }
    ])('the user scrolling back meanwhile, $told: the push alone, their place stays', ({ back }) => {
      firstPush();
      scrollsTo(40);
      scrollsTo(70);
      back();

      expect(push(35)).toBe(true);

      expect(scrolled).toEqual([{ target: 'scroller', options: { top: 35, behavior: 'smooth' } }]);
    });

    it('a first scroll that stops at the list\'s end, short of its distance, with no scrollend: nothing is left of it', () => {
      furthest = 70;
      firstPush();
      scrollsTo(70);

      expect(push(35)).toBe(true);

      expect(scrolled).toEqual([{ target: 'scroller', options: { top: 35, behavior: 'smooth' } }]);
    });

    it('under reduced motion, the first scroll done at once, nothing is left of it', () => {
      reducedMotion = true;
      firstPush();
      // The user's place since, with no event heard
      scrollTop = 60;

      expect(push(35)).toBe(true);

      expect(scrolled).toEqual([{ target: 'scroller', options: { top: 35, behavior: 'instant' } }]);
    });

    it('a scroller gone from the page mid-scroll leaves nothing to the next one', () => {
      firstPush();
      cleanup();
      render(<List keys={SIX} />);
      pin('d').focus();
      scrollTop = 60;

      expect(push(35)).toBe(true);

      expect(scrolled).toEqual([{ target: 'scroller', options: { top: 35, behavior: 'smooth' } }]);
    });
  });

  it('moves nothing with the ring whole inside, for a control a click gave the keyboard to, or with the keyboard outside the scroller', () => {
    render(<List keys={SIX} />);
    pin('a').focus();
    expect(bringKeyboardRingIntoView(scroller(), 100)).toBe(false);

    focusVisible = false;
    pin('d').focus();
    expect(bringKeyboardRingIntoView(scroller(), 100)).toBe(false);

    focusVisible = true;
    screen.getByRole('button', { name: 'Outside' }).focus();
    expect(bringKeyboardRingIntoView(scroller(), 100)).toBe(false);

    expect(scrolled).toEqual([]);
  });
});
