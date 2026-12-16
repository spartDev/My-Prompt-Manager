import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import { ignoreHeldEnter, ignoreHeldEscape, ignoreHeldSpace, ignoreRepeatedEnter } from '../keyboard';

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

  it('ends at a fresh Enter, which goes through, as do its repeats: no Enter was held (a press with the pointer), or it was let go unseen', () => {
    ignoreHeldEnter();

    const fresh = key(target, 'keydown', { key: 'Enter' });
    const repeat = key(target, 'keydown', { key: 'Enter', repeat: true });

    expect(fresh.defaultPrevented).toBe(false);
    expect(repeat.defaultPrevented).toBe(false);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('stays on through another key pressed and let go while Enter is held, Shift: the Enter\'s next repeats are still stopped', () => {
    ignoreHeldEnter();

    const shift = key(target, 'keydown', { key: 'Shift' });
    key(target, 'keyup', { key: 'Shift' });
    const repeat = key(target, 'keydown', { key: 'Enter', repeat: true });

    expect([shift.defaultPrevented, repeat.defaultPrevented]).toEqual([false, true]);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

// My-Prompt-Manager-vx3b: a custom site's Remove, chosen with Space in its menu, hands the keyboard to
// "Add a custom site" or a Platform's switch as its row goes; the key's repeats would arm that control,
// and the key let go would press it
describe('ignoreHeldSpace', () => {
  let landing: HTMLButtonElement;
  let heard: Mock<(event: Event) => void>;

  beforeEach(() => {
    landing = document.createElement('button');
    document.body.append(landing);
    heard = vi.fn<(event: Event) => void>();
    landing.addEventListener('keydown', heard);
  });

  afterEach(() => {
    // Ends any guard a test left on
    key(landing, 'keyup', { key: ' ' });
    landing.remove();
  });

  it('stops the repeats of the Space held down, on the control the keyboard lands on, before any listener hears them, and prevents what they would do, until Space is let go', () => {
    ignoreHeldSpace();

    const repeats = [key(landing, 'keydown', { key: ' ', repeat: true }), key(landing, 'keydown', { key: ' ', repeat: true })];
    expect(repeats.map(repeat => repeat.defaultPrevented)).toEqual([true, true]);
    expect(heard).not.toHaveBeenCalled();

    key(landing, 'keyup', { key: ' ' });
    const fresh = key(landing, 'keydown', { key: ' ' });

    expect(fresh.defaultPrevented).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  // A Shift pressed and let go while Space is held ended the guard, and the next repeats armed the
  // control with the keyboard (pull request #866, review)
  it('stays on through another key pressed and let go while Space is held, Shift: the Space\'s next repeats are still stopped, until it is let go', () => {
    ignoreHeldSpace();

    const shift = key(landing, 'keydown', { key: 'Shift' });
    key(landing, 'keyup', { key: 'Shift' });
    const repeats = [key(landing, 'keydown', { key: ' ', repeat: true }), key(landing, 'keydown', { key: ' ', repeat: true, shiftKey: true })];

    expect(shift.defaultPrevented).toBe(false);
    expect(repeats.map(repeat => repeat.defaultPrevented)).toEqual([true, true]);
    expect(heard).toHaveBeenCalledTimes(1);

    key(landing, 'keyup', { key: ' ' });
    expect(key(landing, 'keydown', { key: ' ', repeat: true }).defaultPrevented).toBe(false);
  });

  it('ends at a fresh Space, which goes through, as do its repeats: the Space held was let go unseen', () => {
    ignoreHeldSpace();

    const fresh = key(landing, 'keydown', { key: ' ' });
    const repeat = key(landing, 'keydown', { key: ' ', repeat: true });

    expect([fresh.defaultPrevented, repeat.defaultPrevented]).toEqual([false, false]);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('leaves a held Enter alone, and ignoreHeldEnter a held Space: each guards its own key', () => {
    ignoreHeldSpace();
    const enter = key(landing, 'keydown', { key: 'Enter', repeat: true });
    key(landing, 'keyup', { key: ' ' });

    ignoreHeldEnter();
    const spaceRepeat = key(landing, 'keydown', { key: ' ', repeat: true });
    key(landing, 'keyup', { key: 'Enter' });

    expect([enter.defaultPrevented, spaceRepeat.defaultPrevented]).toEqual([false, false]);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

// My-Prompt-Manager-oaa2: the Prompt editor's new Category row takes Escape, closing itself or, while it
// creates its Category, doing nothing; the key's auto-repeat must not then reach the editor's own Escape
// from the control that has the keyboard after it ("New category", or the chip chosen)
describe('ignoreHeldEscape', () => {
  /** The row's control the press reaches, and the control the keyboard lands on after it */
  let inTheRow: HTMLButtonElement;
  let landing: HTMLButtonElement;
  let heard: Mock<(event: Event) => void>;

  beforeEach(() => {
    inTheRow = document.createElement('button');
    landing = document.createElement('button');
    document.body.append(inTheRow, landing);
    heard = vi.fn<(event: Event) => void>();
    // The editor's Escape listens around both, as its root does
    document.body.addEventListener('keydown', heard);
  });

  afterEach(() => {
    // Ends any guard a test left on
    key(landing, 'keyup', { key: 'Escape' });
    document.body.removeEventListener('keydown', heard);
    inTheRow.remove();
    landing.remove();
  });

  it('stops the repeats of an Escape that closed the row, on the control the keyboard lands on, before any listener hears them, until Escape is let go', () => {
    // The press closes the row: its control leaves, the keyboard goes to New category
    ignoreHeldEscape();
    inTheRow.remove();

    const repeats = [key(landing, 'keydown', { key: 'Escape', repeat: true }), key(landing, 'keydown', { key: 'Escape', repeat: true })];
    expect(repeats.map(repeat => repeat.defaultPrevented)).toEqual([true, true]);
    expect(heard).not.toHaveBeenCalled();

    key(landing, 'keyup', { key: 'Escape' });
    const fresh = key(landing, 'keydown', { key: 'Escape' });

    expect(fresh.defaultPrevented).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('stops the repeats of an Escape held while the row creates its Category, in the row and then on the chip that takes the keyboard as the create ends, until Escape is let go', () => {
    // The press, while the create runs, does nothing: the keyboard stays in the row
    ignoreHeldEscape();
    const whileCreating = key(inTheRow, 'keydown', { key: 'Escape', repeat: true });
    // The create ends: the row closes, the chip chosen has the keyboard
    inTheRow.remove();
    const onTheChip = key(landing, 'keydown', { key: 'Escape', repeat: true });

    expect([whileCreating.defaultPrevented, onTheChip.defaultPrevented]).toEqual([true, true]);
    expect(heard).not.toHaveBeenCalled();

    key(landing, 'keyup', { key: 'Escape' });
    expect(key(landing, 'keydown', { key: 'Escape', repeat: true }).defaultPrevented).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('stays on through another key pressed while Escape is held, Tab, and ends at a fresh Escape, which goes through', () => {
    ignoreHeldEscape();

    const other = key(landing, 'keydown', { key: 'Tab' });
    const repeat = key(landing, 'keydown', { key: 'Escape', repeat: true });
    const fresh = key(landing, 'keydown', { key: 'Escape' });
    const freshRepeat = key(landing, 'keydown', { key: 'Escape', repeat: true });

    expect([other.defaultPrevented, repeat.defaultPrevented, fresh.defaultPrevented, freshRepeat.defaultPrevented]).toEqual([false, true, false, false]);
    expect(heard).toHaveBeenCalledTimes(3);
  });

  it('leaves a held Enter alone, as ignoreHeldEnter leaves a held Escape alone: each guards its own key', () => {
    ignoreHeldEscape();
    const enter = key(landing, 'keydown', { key: 'Enter', repeat: true });
    key(landing, 'keyup', { key: 'Escape' });

    ignoreHeldEnter();
    const escapeRepeat = key(landing, 'keydown', { key: 'Escape', repeat: true });
    key(landing, 'keyup', { key: 'Enter' });

    expect([enter.defaultPrevented, escapeRepeat.defaultPrevented]).toEqual([false, false]);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

// My-Prompt-Manager-6bvn: a Settings switch, busy but never disabled, keeps the keyboard; the repeats of
// the Enter that toggled it would toggle it again each time its save ends
describe('ignoreRepeatedEnter', () => {
  it('prevents what a repeat of Enter would do, and nothing else: the first Enter, a repeat of another key, a fresh Enter', () => {
    const target = document.createElement('button');
    document.body.append(target);
    target.addEventListener('keydown', ignoreRepeatedEnter);

    expect(key(target, 'keydown', { key: 'Enter' }).defaultPrevented).toBe(false);
    expect(key(target, 'keydown', { key: 'Enter', repeat: true }).defaultPrevented).toBe(true);
    expect(key(target, 'keydown', { key: ' ', repeat: true }).defaultPrevented).toBe(false);
    expect(key(target, 'keydown', { key: 'ArrowDown', repeat: true }).defaultPrevented).toBe(false);
    // A fresh Enter after the key is let go
    key(target, 'keyup', { key: 'Enter' });
    expect(key(target, 'keydown', { key: 'Enter' }).defaultPrevented).toBe(false);

    target.remove();
  });
});
