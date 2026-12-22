/**
 * NotificationSlot: the room a screen makes for the Notification under its header keeps the tallest
 * room one took, so a Notification that goes moves nothing of the screen. The room kept is the slot's
 * height as laid out, never as drawn: the screen around it can be scaled while a Notification arrives
 * (a Section behind a closing Category sheet at 0.93, beneath the editor at 0.96), and a room kept from
 * the drawn box was that much short of the room the pill took (My-Prompt-Manager-dmoc). As laid out in a
 * real page: tests/e2e/sidepanel/section-notification.spec.ts.
 */
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
