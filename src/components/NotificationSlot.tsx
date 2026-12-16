import type { FC, ReactNode, RefObject } from 'react';
import { createContext, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { bringKeyboardRingIntoView } from '../hooks/useKeyboardInViewOnMove';
import { cn } from '../utils';

/** Marks the slot: what is in it belongs to the Notification, not to the screen around it */
export const NOTIFICATION_SLOT = '[data-notification-slot]';

/**
 * The control of the screen around a slot that takes the keyboard when the Notification in the slot
 * leaves with it (its action pressed, or Escape on it), read by ToastContainer: the slot's `landing`.
 * None outside a slot, nor in a slot given none
 */
export const NotificationLanding = createContext<RefObject<HTMLElement | null> | null>(null);

export interface NotificationSlotProps {
  /** The Notification in the flow (App's ToastContainer with `inFlow`), or nothing while none shows */
  children: ReactNode;
  /** Names the slot for the tests: one per screen */
  testId: string;
  /** Its room around the pill: the screen's spacing (the Welcome's `pt-2`, the editor's) */
  className?: string;
  /**
   * The control that takes the keyboard when the Notification leaves with it, before its pill leaves,
   * so the keyboard is never on the document: the Welcome's primary button, which tries the same add
   * again (My-Prompt-Manager-o9ro). Left out, the Notification moves no keyboard as it leaves: the
   * editor's room, where App gives Undo's keyboard its place
   */
  landing?: RefObject<HTMLElement | null>;
  /**
   * The screen's content scrolls under the slot (its `[data-scroll-container]`, after the slot): as the
   * room opens or grows it moves that content down, and the control with the keyboard there, its ring
   * past the scroller, is brought back into view (bringKeyboardRingIntoView; My-Prompt-Manager-og9g).
   * A Section's room. Left out, the room moves the content and nothing follows the keyboard
   */
  keyboardInView?: boolean;
}

/**
 * The slot's height as laid out, to the fraction: the used height of its box (border-box, as every box
 * here). Not as drawn (getBoundingClientRect), which a transform of the screen around it scales: a
 * Section scaled to 0.93 behind a Category sheet still leaving kept 59.43px of a 59.69px room, and its
 * list moved 0.26px as the Notification left (My-Prompt-Manager-dmoc). Nor offsetHeight, rounded to whole
 * pixels: a room of 59.4px kept as 59px moves the screen 0.4px all the same
 */
const laidOutHeight = (slot: HTMLElement): number => Number.parseFloat(getComputedStyle(slot).height);

/**
 * The control with the keyboard in the scroller under the slot, its ring past it as the room has moved the
 * scroller's content down, is brought back into view (My-Prompt-Manager-og9g): Enter on the lowest Copy of
 * a 340px side panel showed "Prompt copied" in the Library's room, and the Copy went 28px past the list,
 * its centre on the tab bar. The keyboard elsewhere (the tab bar, the slot's own action) moves nothing
 */
const keyboardBelowInView = (slot: HTMLElement): void => {
  const scroller = document.activeElement?.closest('[data-scroll-container]');
  // After the slot, not around it (an ancestor precedes it)
  if (scroller && (slot.compareDocumentPosition(scroller) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0) {
    bringKeyboardRingIntoView(scroller);
  }
};

/**
 * The room a screen makes for the Notification in its own layout, under its header, where the header has
 * no room for a floating pill clear of its controls: the Welcome (My-Prompt-Manager-5lf), the Prompt
 * editor, whose bar holds Cancel, its heading and Save (My-Prompt-Manager-apyz), and a Section where a
 * floating pill would lie over a control: the Analytics tab's Full Dashboard in the side panel, and under
 * 360px the controls below every Section's header, which the pill laid out whole grew onto
 * (SectionHeader, ViewHeader; My-Prompt-Manager-dmoc). The screen gives way below it, so the
 * Notification lies over nothing (DESIGN_GUIDELINES.md, Notification). Empty, it takes
 * none. Once a Notification has shown there, it keeps the tallest room one took for as long as the slot
 * is mounted: a Notification that goes moves nothing of the screen under the pointer or the caret, and
 * the next one shows in the same room. The screen mounts it anew where it gives the room back (the
 * Welcome at each step change, the editor as it opens, a Section as it arrives).
 * The Notification takes Escape itself (ToastContainer): a screen whose own Escape listener would act on
 * a key from inside the slot, the editor's Cancel, leaves the keys of `data-keeps-escape` to it.
 * A screen can name the control that takes the keyboard when the Notification leaves with it
 * (`landing`, given to the Notification through NotificationLanding)
 */
const NotificationSlot: FC<NotificationSlotProps> = ({ children, testId, className, landing, keyboardInView = false }) => {
  const slotRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<number | null>(null);
  // The slot's height as last laid out: 0 while it is empty and takes no room (hidden)
  const heightRef = useRef(0);

  // The slot's height while a Notification is in it, the tallest kept. Grown, it has moved the screen's
  // content down, before the paint: the keyboard's control under it is brought back into view
  const keep = useCallback((): void => {
    const slot = slotRef.current;
    if (!slot) {
      return;
    }
    const height = laidOutHeight(slot) || 0;
    const grew = height > heightRef.current;
    heightRef.current = height;
    if (grew && keyboardInView) {
      keyboardBelowInView(slot);
    }
    if (slot.childElementCount === 0) {
      return;
    }
    if (height > 0) {
      setRoom((kept) => (kept !== null && kept >= height ? kept : height));
    }
  }, [keyboardInView]);

  // After each render, before the paint: the one that brings a Notification records its room
  useLayoutEffect(keep);

  // And when the slot grows outside a render (a late font swap wrapping the pill onto two lines)
  useEffect(() => {
    const slot = slotRef.current;
    if (!slot || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(keep);
    observer.observe(slot);
    return () => {
      observer.disconnect();
    };
  }, [keep]);

  return (
    <div
      ref={slotRef}
      data-testid={testId}
      data-notification-slot=""
      data-keeps-escape=""
      className={cn('flex-none', className, room === null && 'empty:hidden')}
      style={room === null ? undefined : { minHeight: room }}
    >
      <NotificationLanding value={landing ?? null}>{children}</NotificationLanding>
    </div>
  );
};

export default NotificationSlot;
