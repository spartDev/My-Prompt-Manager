import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import { ignoreHeldEnter } from '../keyboard';

/** A key event as the browser sends it, on the target */
const key = (target: HTMLElement, type: 'keydown' | 'keyup', init: KeyboardEventInit): KeyboardEvent => {
  const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

// My-Prompt-Manager-zqfe: Undo, pressed with Enter, hands the keyboard to a control that the key's
// auto-repeat must not press
describe('ignoreHeldEnter', () => {
  let target: HTMLButtonElement;
  let heard: Mock<(event: Event) => void>;

  beforeEach(() => {
    target = document.createElement('button');
    document.body.append(target);
    heard = vi.fn<(event: Event) => void>();
    target.addEventListener('keydown', heard);
  });

  afterEach(() => {
    // Ends any guard a test left on
    key(target, 'keyup', { key: 'Enter' });
    target.remove();
  });

  it('stops the repeats of the Enter held down before any listener hears them, and prevents what they would do, until Enter is let go', () => {
    ignoreHeldEnter();

    const repeat = key(target, 'keydown', { key: 'Enter', repeat: true });
    expect(repeat.defaultPrevented).toBe(true);
    expect(heard).not.toHaveBeenCalled();

    key(target, 'keyup', { key: 'Enter' });
    const later = key(target, 'keydown', { key: 'Enter', repeat: true });

    expect(later.defaultPrevented).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('ends at the first other key, so the next Enter, held or not, goes through (a press with the pointer)', () => {
    ignoreHeldEnter();

    const fresh = key(target, 'keydown', { key: 'Enter' });
    const repeat = key(target, 'keydown', { key: 'Enter', repeat: true });

    expect(fresh.defaultPrevented).toBe(false);
    expect(repeat.defaultPrevented).toBe(false);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
