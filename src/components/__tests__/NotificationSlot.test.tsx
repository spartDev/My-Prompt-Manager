/**
 * NotificationSlot: the room a screen makes for the Notification under its header keeps the tallest
 * room one took, so a Notification that goes moves nothing of the screen. The room kept is the slot's
 * height as laid out, never as drawn: the screen around it can be scaled while a Notification arrives
 * (a Section behind a closing Category sheet at 0.93, beneath the editor at 0.96), and a room kept from
 * the drawn box was that much short of the room the pill took (My-Prompt-Manager-dmoc). As laid out in a
 * real page: tests/e2e/sidepanel/section-notification.spec.ts.
 */
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import NotificationSlot from '../NotificationSlot';

/** "Category saved" in a Section's room at 320px, as laid out */
const LAID_OUT = 59.6875;
/** The same room drawn in a Section scaled to 0.93 behind a Category sheet still leaving: the box getBoundingClientRect gives */
const DRAWN = LAID_OUT * 0.93;

/**
 * happy-dom lays nothing out: the slot, with a Notification in it, measures LAID_OUT as laid out
 * (its used height) and DRAWN as drawn (its client rect)
 */
const layOut = (): void => {
  const holdsANotification = (element: Element): boolean =>
    element instanceof HTMLElement && element.dataset.testid === 'room' && element.childElementCount > 0;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const height = holdsANotification(this) ? DRAWN : 0;
    return { x: 0, y: 0, left: 0, top: 0, width: 0, height, right: 0, bottom: height, toJSON: () => ({}) } as DOMRect;
  });
  const computed = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element: Element, pseudo?: string | null) => {
    const style = computed(element, pseudo);
    if (!holdsANotification(element)) {
      return style;
    }
    return new Proxy(style, {
      get: (target, property) => {
        if (property === 'height') {
          return `${String(LAID_OUT)}px`;
        }
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      }
    });
  });
};

describe('NotificationSlot', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the room the Notification took as laid out, not as drawn in a scaled screen, so its leaving moves nothing', () => {
    layOut();
    const { rerender } = render(<NotificationSlot testId="room"><p>Category saved</p></NotificationSlot>);
    const room = screen.getByTestId('room');

    expect(room.style.minHeight).toBe(`${String(LAID_OUT)}px`);

    // The Notification gone, its room stays, whole
    rerender(<NotificationSlot testId="room">{null}</NotificationSlot>);
    expect(room).toBeEmptyDOMElement();
    expect(room.style.minHeight).toBe(`${String(LAID_OUT)}px`);
  });

  it('takes no room before a Notification has shown', () => {
    layOut();
    render(<NotificationSlot testId="room">{null}</NotificationSlot>);

    const room = screen.getByTestId('room');
    expect(room).toHaveClass('empty:hidden');
    expect(room.style.minHeight).toBe('');
  });
});

/**
 * My-Prompt-Manager-og9g: a Section's room opening under its header moves the Section's content down. The
 * control with the keyboard there could go past the bottom of the Section's scroller, its ring unseen:
 * Enter on the lowest Copy of a 340px side panel, and the Copy went 28px past the list. As laid out in a
 * real page: tests/e2e/sidepanel/notification-room-keyboard.spec.ts.
 */

/** A Section: its close button, its room under the header, then its scroller with the Copy */
const Section = ({ notification, keyboardInView = true }: { notification: string | null; keyboardInView?: boolean }) => (
  <>
    <button type="button">Close side panel</button>
    <NotificationSlot testId="room" keyboardInView={keyboardInView}>
      {notification === null ? null : <div role="status">{notification}</div>}
    </NotificationSlot>
    <main data-testid="scroller" data-scroll-container>
      <button type="button">Copy</button>
      <section tabIndex={-1} aria-label="Your Categories" />
    </main>
  </>
);

/**
 * App as Cmd/Ctrl+S closes the Prompt editor from its Content: the Section, its room under its header and
 * its scroller, then the editor's sheet, rendered after the Section, with a scroller of its own that still
 * holds the keyboard as the Section's room opens (App gives the keyboard back in a layout effect of its own,
 * after the slot's). `scrolls` false, a Section whose content has no scroller, as Settings while it loads
 */
const SectionUnderEditor = ({ notification, scrolls = true, editorLeaving = false }: { notification: string | null; scrolls?: boolean; editorLeaving?: boolean }) => (
  <>
    <div>
      <header>
        <NotificationSlot testId="room" keyboardInView>
          {notification === null ? null : <div role="status">{notification}</div>}
        </NotificationSlot>
      </header>
      {scrolls ? (
        <main data-testid="scroller" data-scroll-container>
          <button type="button">Copy</button>
        </main>
      ) : <p>Loading settings...</p>}
    </div>
    <div data-testid="editor-sheet" inert={editorLeaving}>
      <div data-testid="editor-scroller" data-scroll-container>
        <textarea aria-label="Content" />
      </div>
    </div>
  </>
);

describe('NotificationSlot: the keyboard in view as the room opens', () => {
  /** The scroller under the slot: from SCROLLER_TOP, pushed down by the room, to BOTTOM, which stays */
  const SCROLLER_TOP = 100;
  const BOTTOM = 500;
  /** The Copy, 40px high, its ring whole 16px above the bottom while the slot takes no room */
  const COPY_TOP = 440;
  const COPY_HEIGHT = 40;
  /** The room kept around a control for its ring (useKeyboardInViewOnMove's RING_ROOM) */
  const RING_ROOM = 4;

  /** The height the pill in the slot takes, room and spacing: "Prompt copied" at 340px, as laid out */
  let pillRoom = 59.6875;
  /** The slot's own margin above it, once it shows: the Library's `-mt-3` */
  let slotMarginTop = 0;
  /** The list of Categories, a card taller than the scroller: from its top on screen, with no room taken, to 20px above BOTTOM */
  let cardTop = 0;
  const CARD_BOTTOM = 480;
  let focusVisible = true;
  let reducedMotion = false;
  /** How far the scroller has scrolled, by the scrolls asked of it */
  let scrolled = 0;
  const scrolls: { target: string; options: ScrollToOptions | undefined }[] = [];

  const slotHeight = (slot: HTMLElement): number => {
    const kept = Number.parseFloat(slot.style.minHeight) || 0;
    return slot.childElementCount > 0 ? Math.max(kept, pillRoom) : kept;
  };
  /** What the slot pushes the scroller down by: its height and its margin, none of either while hidden */
  const roomTaken = (): number => {
    const slot = document.querySelector<HTMLElement>('[data-testid="room"]');
    const height = slot ? slotHeight(slot) : 0;
    return height > 0 ? height + slotMarginTop : 0;
  };
  const rect = (top: number, height: number): DOMRect =>
    ({ x: 0, y: top, left: 0, top, width: 300, height, right: 300, bottom: top + height, toJSON: () => ({}) }) as DOMRect;

  beforeEach(() => {
    pillRoom = 59.6875;
    slotMarginTop = 0;
    cardTop = 0;
    focusVisible = true;
    reducedMotion = false;
    scrolled = 0;
    scrolls.length = 0;
    // happy-dom lays nothing out: the slot is as high as the pill in it (or the room it keeps), hidden while
    // empty and keeping none; below it the scroller and the Copy, which the room moves down
    const computed = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element: Element, pseudo?: string | null) => {
      const style = computed(element, pseudo);
      if (!(element instanceof HTMLElement) || element.dataset.testid !== 'room') {
        return style;
      }
      const height = slotHeight(element);
      return new Proxy(style, {
        get: (target, property) => {
          if (property === 'height') {
            return height > 0 ? `${String(height)}px` : 'auto';
          }
          if (property === 'marginTop') {
            return `${String(slotMarginTop)}px`;
          }
          const value: unknown = Reflect.get(target, property, target);
          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        }
      });
    });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.getAttribute('data-testid') === 'scroller') {
        const top = SCROLLER_TOP + roomTaken();
        return rect(top, BOTTOM - top);
      }
      if (this.textContent === 'Copy') {
        return rect(COPY_TOP + roomTaken() - scrolled, COPY_HEIGHT);
      }
      if (this.getAttribute('aria-label') === 'Your Categories') {
        return rect(cardTop + roomTaken() - scrolled, CARD_BOTTOM - cardTop);
      }
      // The editor's scroller, from 60 to 360, and its Content, cut 24px at its bottom
      if (this.getAttribute('data-testid') === 'editor-scroller') {
        return rect(60, 300);
      }
      if (this.getAttribute('aria-label') === 'Content') {
        return rect(260, 120);
      }
      return rect(0, 0);
    });
    vi.spyOn(Element.prototype, 'scrollBy').mockImplementation(function (this: Element, options?: ScrollToOptions | number) {
      const by = typeof options === 'number' ? options : options?.top ?? 0;
      scrolled += by;
      scrolls.push({ target: this.getAttribute('data-testid') ?? '', options: typeof options === 'number' ? undefined : options });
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

  /** What the Copy's ring runs past the scroller's bottom once the room has opened, rounded up to the whole pixel */
  const pastOnceOpened = (): number => Math.ceil(COPY_TOP + pillRoom + COPY_HEIGHT + RING_ROOM - BOTTOM);

  const copy = (): HTMLElement => screen.getByRole('button', { name: 'Copy' });

  it('the room opening pushes the Copy with the keyboard past the scroller: the scroller moves by what its ring runs past, smoothly', () => {
    const { rerender } = render(<Section notification={null} />);
    act(() => { copy().focus(); });

    rerender(<Section notification="Prompt copied" />);

    expect(pastOnceOpened()).toBeGreaterThan(0);
    expect(scrolls).toEqual([{ target: 'scroller', options: { top: pastOnceOpened(), behavior: 'smooth' } }]);
  });

  it('under reduced motion, in one step', () => {
    reducedMotion = true;
    const { rerender } = render(<Section notification={null} />);
    act(() => { copy().focus(); });

    rerender(<Section notification="Prompt copied" />);

    expect(scrolls).toEqual([{ target: 'scroller', options: { top: pastOnceOpened(), behavior: 'instant' } }]);
  });

  it('a Copy a click gave the keyboard to (no :focus-visible) stays where the room puts it: the list stays where the user left it', () => {
    focusVisible = false;
    const { rerender } = render(<Section notification={null} />);
    act(() => { copy().focus(); });

    rerender(<Section notification="Prompt copied" />);

    expect(scrolls).toEqual([]);
  });

  it('nothing scrolls when the ring stays in view, nor with the keyboard outside the scroller, nor in a slot that does not ask', () => {
    // A short Notification: the Copy's ring still inside
    pillRoom = 12;
    const { rerender, unmount } = render(<Section notification={null} />);
    act(() => { copy().focus(); });
    rerender(<Section notification="Saved" />);
    expect(scrolls).toEqual([]);
    unmount();

    // The keyboard on the close button, above the room
    pillRoom = 59.6875;
    const second = render(<Section notification={null} />);
    act(() => { screen.getByRole('button', { name: 'Close side panel' }).focus(); });
    second.rerender(<Section notification="Prompt copied" />);
    expect(scrolls).toEqual([]);
    second.unmount();

    // A slot that keeps no keyboard in view
    const third = render(<Section notification={null} keyboardInView={false} />);
    act(() => { copy().focus(); });
    third.rerender(<Section notification="Prompt copied" keyboardInView={false} />);
    expect(scrolls).toEqual([]);
  });

  // Round 2: the slot read its height at every render, empty too, as in every commit of App with a
  // Section mounted: getComputedStyle(...).height can force a layout in Chrome. Main reads it only with a
  // Notification in the slot; empty, its height is known (none, or the room it keeps)
  it('an empty slot reads no height at its renders, before any Notification or once one has gone', () => {
    const measuredRoom = (): number => vi.mocked(window.getComputedStyle).mock.calls
      .filter(([element]) => element instanceof HTMLElement && element.dataset.testid === 'room').length;
    const { rerender } = render(<Section notification={null} />);
    act(() => { copy().focus(); });
    rerender(<Section notification={null} />);
    rerender(<Section notification={null} />);
    expect(measuredRoom()).toBe(0);

    rerender(<Section notification="Prompt copied" />);
    expect(measuredRoom()).toBeGreaterThan(0);
    expect(scrolls).toHaveLength(1);

    // Gone, its room kept: nothing read, and the next one as tall moves nothing
    rerender(<Section notification={null} />);
    vi.mocked(window.getComputedStyle).mockClear();
    rerender(<Section notification={null} />);
    rerender(<Section notification={null} />);
    expect(measuredRoom()).toBe(0);
    rerender(<Section notification="Prompt copied" />);
    expect(scrolls).toHaveLength(1);
  });

  // Copilot on PR #864: any scroller after the slot in the document was taken for the Section's, the
  // editor's too, which Cmd/Ctrl+S leaves with the keyboard in its Content as the Section's room opens
  it('only the scroller of the slot\'s own screen moves: the keyboard in the leaving editor\'s Content, cut at its bottom, scrolls nothing', () => {
    const { rerender } = render(<SectionUnderEditor notification={null} />);
    act(() => { screen.getByRole('textbox', { name: 'Content' }).focus(); });

    rerender(<SectionUnderEditor notification="Prompt saved" />);

    expect(scrolls).toEqual([]);
  });

  // CodeRabbit on PR #864: a Section with no scroller yet, as Settings while it loads
  it('with no scroller in the slot\'s own screen, the leaving editor\'s, inert, is not taken for it', () => {
    const { rerender } = render(<SectionUnderEditor notification={null} scrolls={false} />);
    act(() => { screen.getByRole('textbox', { name: 'Content' }).focus(); });

    rerender(<SectionUnderEditor notification="Prompt saved" scrolls={false} editorLeaving />);

    expect(document.activeElement).toBe(document.querySelector('textarea'));
    expect(scrolls).toEqual([]);
  });

  it('under the same arrangement, the keyboard in the Section\'s own scroller still brings its ring back into view', () => {
    const { rerender } = render(<SectionUnderEditor notification={null} />);
    act(() => { copy().focus(); });

    rerender(<SectionUnderEditor notification="Prompt copied" />);

    expect(scrolls).toEqual([{ target: 'scroller', options: { top: pastOnceOpened(), behavior: 'smooth' } }]);
  });

  it('the room kept, the next Notification moves nothing unless it is taller, which moves the Copy again', () => {
    const { rerender } = render(<Section notification={null} />);
    act(() => { copy().focus(); });
    rerender(<Section notification="Prompt copied" />);
    expect(scrolls).toHaveLength(1);

    // Gone, its room kept; the next one as tall, in the same room: nothing moves
    rerender(<Section notification={null} />);
    rerender(<Section notification="Prompt copied" />);
    expect(scrolls).toHaveLength(1);

    // Taller by 20px: the room grows, and the Copy, back in view, goes 20px past again
    pillRoom += 20;
    rerender(<Section notification="Category deleted" />);
    expect(scrolls).toHaveLength(2);
    expect(scrolls[1]).toEqual({ target: 'scroller', options: { top: 20, behavior: 'smooth' } });
  });

  // Review og9g r3: the room moved the list to any part of the ring out of the scroller, up too. The last of
  // ten Categories deleted from the keyboard, the list at its end, then Undo refused at the quota: the
  // keyboard is on the list's card, taller than the scroller, its top scrolled out of it, and as the room grew
  // from 59.7 to 94.7px for the refusal the list jumped to the top of the card (151 to 12)
  it('a taller Notification, the keyboard on a card taller than the scroller, its top scrolled out: the list stays where it is', () => {
    cardTop = -39;
    const { rerender } = render(<Section notification={null} />);
    rerender(<Section notification="Category deleted" />);
    act(() => { screen.getByRole('region', { name: 'Your Categories' }).focus(); });

    pillRoom = 94.6875;
    rerender(<Section notification="Couldn't restore Category" />);

    expect(scrolls).toEqual([]);
  });

  it('the Copy already cut at the bottom before the room opens: the list moves by the room alone, the Library\'s margin off it', () => {
    // The Copy at 470 to 510, its ring 14px past the bottom before; the room pushes by its height less the 12px it takes from the title's own room
    slotMarginTop = -12;
    scrolled = COPY_TOP - 470;
    const { rerender } = render(<Section notification={null} />);
    act(() => { copy().focus(); });

    rerender(<Section notification="Prompt copied" />);

    expect(scrolls).toEqual([{ target: 'scroller', options: { top: pillRoom - 12, behavior: 'smooth' } }]);
  });

  it('a shorter Notification in the room kept, and a slot that shrinks: nothing moves', () => {
    const { rerender } = render(<Section notification={null} />);
    act(() => { copy().focus(); });
    pillRoom = 94.6875;
    rerender(<Section notification="Couldn't copy Prompt" />);
    expect(scrolls).toHaveLength(1);

    // Back past the bottom, as the user scrolled the list; then a Notification shorter by 35px
    scrolled = 0;
    pillRoom = 59.6875;
    rerender(<Section notification="Prompt copied" />);
    expect(scrolls).toHaveLength(1);

    // The room kept given up by the slot itself: its height goes down with the pill's
    screen.getByTestId('room').style.minHeight = '';
    rerender(<Section notification="Prompt saved" />);
    expect(scrolls).toHaveLength(1);
  });
});
