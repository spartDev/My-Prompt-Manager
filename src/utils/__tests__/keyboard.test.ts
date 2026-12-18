import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';

import { ignoreHeldEnter, ignoreHeldEscape, ignoreHeldSpace, ignoreRepeatedEnter } from '../keyboard';

/** A key event as the browser sends it, on the target */
const key = (target: HTMLElement, type: 'keydown' | 'keyup', init: KeyboardEventInit): KeyboardEvent => {
  const event = new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

// Each guard is turned on as the code turns it on: by the press of a control (Undo, a menu's Remove),
// its key down, the page having heard its keydown. src/test/setup.ts lets every key go after each test,
// which ends any guard a test left on

// My-Prompt-Manager-zqfe: Undo, pressed with Enter, hands the keyboard to a control that the key's
// auto-repeat must not press
describe('ignoreHeldEnter', () => {
  /** The control pressed (Undo), and the one the keyboard lands on after it */
  let pressed: HTMLButtonElement;
  let target: HTMLButtonElement;
  let heard: Mock<(event: Event) => void>;

  beforeEach(() => {
    pressed = document.createElement('button');
    target = document.createElement('button');
    document.body.append(pressed, target);
    heard = vi.fn<(event: Event) => void>();
    target.addEventListener('keydown', heard);
  });

  afterEach(() => {
    pressed.remove();
    target.remove();
  });

  it('stops the repeats of the Enter held down before any listener hears them, and prevents what they would do, until Enter is let go', () => {
    key(pressed, 'keydown', { key: 'Enter' });
    ignoreHeldEnter();

    const repeat = key(target, 'keydown', { key: 'Enter', repeat: true });
    expect(repeat.defaultPrevented).toBe(true);
    expect(heard).not.toHaveBeenCalled();

    key(target, 'keyup', { key: 'Enter' });
    const later = key(target, 'keydown', { key: 'Enter', repeat: true });

    expect(later.defaultPrevented).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('ends at a fresh Enter, which goes through, as do its repeats: the Enter held was let go unseen (its keyup went to another window)', () => {
    key(pressed, 'keydown', { key: 'Enter' });
    ignoreHeldEnter();

    const fresh = key(target, 'keydown', { key: 'Enter' });
    const repeat = key(target, 'keydown', { key: 'Enter', repeat: true });

    expect(fresh.defaultPrevented).toBe(false);
    expect(repeat.defaultPrevented).toBe(false);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('stays on through another key pressed and let go while Enter is held, Shift: the Enter\'s next repeats are still stopped', () => {
    key(pressed, 'keydown', { key: 'Enter' });
    ignoreHeldEnter();

    const shift = key(target, 'keydown', { key: 'Shift' });
    key(target, 'keyup', { key: 'Shift' });
    const repeat = key(target, 'keydown', { key: 'Enter', repeat: true });

    expect([shift.defaultPrevented, repeat.defaultPrevented]).toEqual([false, true]);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  // An Enter held as the page opens: the page never heard its press, only its repeats. Its guard turns on
  // at once, as for a press heard, not waiting: Shift pressed meanwhile leaves it on
  it('turns on for an Enter whose press the page did not hear, held down: its repeats tell it is down', () => {
    key(pressed, 'keydown', { key: 'Enter', repeat: true });
    ignoreHeldEnter();
    key(target, 'keydown', { key: 'Shift' });
    key(target, 'keyup', { key: 'Shift' });

    expect(key(target, 'keydown', { key: 'Enter', repeat: true }).defaultPrevented).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});

// My-Prompt-Manager-vx3b: a custom site's Remove, chosen with Space in its menu, hands the keyboard to
// "Add a custom site" or a Platform's switch as its row goes; the key's repeats would arm that control,
// and the key let go would press it
describe('ignoreHeldSpace', () => {
  /** The control pressed (the menu's Remove), and the one the keyboard lands on after it */
  let pressed: HTMLButtonElement;
  let landing: HTMLButtonElement;
  let heard: Mock<(event: Event) => void>;

  beforeEach(() => {
    pressed = document.createElement('button');
    landing = document.createElement('button');
    document.body.append(pressed, landing);
    heard = vi.fn<(event: Event) => void>();
    landing.addEventListener('keydown', heard);
  });

  afterEach(() => {
    pressed.remove();
    landing.remove();
  });

  it('stops the repeats of the Space held down, on the control the keyboard lands on, before any listener hears them, and prevents what they would do, until Space is let go', () => {
    key(pressed, 'keydown', { key: ' ' });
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
    key(pressed, 'keydown', { key: ' ' });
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
    key(pressed, 'keydown', { key: ' ' });
    ignoreHeldSpace();

    const fresh = key(landing, 'keydown', { key: ' ' });
    const repeat = key(landing, 'keydown', { key: ' ', repeat: true });

    expect([fresh.defaultPrevented, repeat.defaultPrevented]).toEqual([false, false]);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('leaves a held Enter alone, and ignoreHeldEnter a held Space: each guards its own key, both held down', () => {
    key(pressed, 'keydown', { key: ' ' });
    key(pressed, 'keydown', { key: 'Enter' });
    ignoreHeldSpace();
    const enter = key(landing, 'keydown', { key: 'Enter', repeat: true });
    key(landing, 'keyup', { key: ' ' });

    key(pressed, 'keydown', { key: ' ' });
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
    // The row keeps Escape to itself, as CategoryChips' handleEscape does
    inTheRow.addEventListener('keydown', (event) => { event.stopPropagation(); });
    heard = vi.fn<(event: Event) => void>();
    // The editor's Escape listens around both, as its root does
    document.body.addEventListener('keydown', heard);
  });

  afterEach(() => {
    document.body.removeEventListener('keydown', heard);
    inTheRow.remove();
    landing.remove();
  });

  it('stops the repeats of an Escape that closed the row, on the control the keyboard lands on, before any listener hears them, until Escape is let go', () => {
    // The press closes the row: its control leaves, the keyboard goes to New category
    key(inTheRow, 'keydown', { key: 'Escape' });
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
    key(inTheRow, 'keydown', { key: 'Escape' });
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
    key(inTheRow, 'keydown', { key: 'Escape' });
    ignoreHeldEscape();

    const other = key(landing, 'keydown', { key: 'Tab' });
    const repeat = key(landing, 'keydown', { key: 'Escape', repeat: true });
    const fresh = key(landing, 'keydown', { key: 'Escape' });
    const freshRepeat = key(landing, 'keydown', { key: 'Escape', repeat: true });

    expect([other.defaultPrevented, repeat.defaultPrevented, fresh.defaultPrevented, freshRepeat.defaultPrevented]).toEqual([false, true, false, false]);
    expect(heard).toHaveBeenCalledTimes(3);
  });

  it('leaves a held Enter alone, as ignoreHeldEnter leaves a held Escape alone: each guards its own key, both held down', () => {
    key(inTheRow, 'keydown', { key: 'Escape' });
    key(inTheRow, 'keydown', { key: 'Enter' });
    ignoreHeldEscape();
    const enter = key(landing, 'keydown', { key: 'Enter', repeat: true });
    key(landing, 'keyup', { key: 'Escape' });

    key(inTheRow, 'keydown', { key: 'Escape' });
    ignoreHeldEnter();
    const escapeRepeat = key(landing, 'keydown', { key: 'Escape', repeat: true });
    key(landing, 'keyup', { key: 'Enter' });

    expect([enter.defaultPrevented, escapeRepeat.defaultPrevented]).toEqual([false, false]);
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

// My-Prompt-Manager-xjcn: a guard turned on with its key up (Undo or Remove clicked, the editor closed
// with the pointer, a landing that waited for Chrome and a save while the key was let go) stayed on
// until its key's next press: two listeners on the window each, piling up, and the first Enter or Space
// the page heard only as a repeat was stopped, as after an IME's keydown (key 'Process') on Windows. Yet
// a key the page never heard go down can be held: pressed on Chrome's permission prompt, whose button
// Space presses as it goes down on macOS, it is still held as Add Site's landing asks for its guards
// (review of round 1). Such a guard waits: the next keydown the page hears tells which
describe('a guard asked for with its key not heard down', () => {
  const guards = [
    { name: 'ignoreHeldEnter', held: 'Enter', ignore: ignoreHeldEnter },
    { name: 'ignoreHeldSpace', held: ' ', ignore: ignoreHeldSpace },
    { name: 'ignoreHeldEscape', held: 'Escape', ignore: ignoreHeldEscape }
  ];
  let field: HTMLInputElement;
  let heard: Mock<(event: Event) => void>;

  beforeEach(() => {
    field = document.createElement('input');
    document.body.append(field);
    heard = vi.fn<(event: Event) => void>();
    field.addEventListener('keydown', heard);
  });

  afterEach(() => {
    field.remove();
  });

  it('adds no listener to the window, nor does any guard: no key held (a press with the pointer), its key let go before, or its key down', () => {
    const added = vi.spyOn(window, 'addEventListener');
    const keyListeners = () => added.mock.calls.filter(([type]) => type === 'keydown' || type === 'keyup').length;

    // Undo or Remove clicked, twice: nothing held
    for (const { ignore } of guards) { ignore(); ignore(); }
    // Each key pressed and let go before the landing asks, as the import's does once Chrome and the save end
    for (const { held, ignore } of guards) {
      key(field, 'keydown', { key: held });
      key(field, 'keyup', { key: held });
      ignore();
    }
    // Each key down as its guard is asked for
    for (const { held, ignore } of guards) {
      key(field, 'keydown', { key: held });
      ignore();
    }

    expect(keyListeners()).toBe(0);
    added.mockRestore();
  });

  it.each(guards)('$name asked for after a press with the pointer stops nothing: the repeats that follow an IME\'s keydown (key \'Process\'), as Windows sends them once the key ends a composition, go through', ({ held, ignore }) => {
    ignore();

    const composing = key(field, 'keydown', { key: 'Process', isComposing: true });
    const repeats = [key(field, 'keydown', { key: held, repeat: true }), key(field, 'keydown', { key: held, repeat: true })];

    expect([composing, ...repeats].map(event => event.defaultPrevented)).toEqual([false, false, false]);
    expect(heard).toHaveBeenCalledTimes(3);
  });

  // The probe of the review: Add Site pressed with Enter and let go, Chrome's prompt answered with the key,
  // which the page does not hear, still held as the switch of the site added takes the keyboard
  it.each(guards)('$name asked for while its key, pressed on Chrome\'s permission prompt, is held unheard: the first repeat the page hears turns it on and is stopped, as are the next, until the key is let go; a fresh press then goes through', ({ held, ignore }) => {
    ignore();

    const repeats = [key(field, 'keydown', { key: held, repeat: true }), key(field, 'keydown', { key: held, repeat: true })];
    const shift = key(field, 'keydown', { key: 'Shift' });
    key(field, 'keyup', { key: 'Shift' });
    const afterShift = key(field, 'keydown', { key: held, repeat: true });
    expect([...repeats, shift, afterShift].map(event => event.defaultPrevented)).toEqual([true, true, false, true]);
    expect(heard).toHaveBeenCalledTimes(1);

    key(field, 'keyup', { key: held });
    const fresh = key(field, 'keydown', { key: held });
    const freshRepeat = key(field, 'keydown', { key: held, repeat: true });

    expect([fresh.defaultPrevented, freshRepeat.defaultPrevented]).toEqual([false, false]);
    expect(heard).toHaveBeenCalledTimes(3);
  });

  // The first keydown the page hears after the guard was asked for is not a repeat of its key: the key
  // was not held, or was let go and pressed again where the page hears it
  it.each([
    ['another key, Tab', { key: 'Tab' }],
    ['a repeat of another key, Space held elsewhere', { key: ' ', repeat: true }],
    ['a fresh Enter', { key: 'Enter' }]
  ])('ignoreHeldEnter asked for with Enter not heard down is dropped by %s first: that keydown and the Enter repeats after it go through', (_first, first) => {
    ignoreHeldEnter();

    const events = [key(field, 'keydown', first), key(field, 'keydown', { key: 'Enter', repeat: true }), key(field, 'keydown', { key: 'Enter', repeat: true })];

    expect(events.map(event => event.defaultPrevented)).toEqual([false, false, false]);
    expect(heard).toHaveBeenCalledTimes(3);
  });

  // The import's landing asks once Chrome and the save have ended, the Enter that pressed Import
  // Configuration long let go
  it('ignoreHeldEnter asked for once Enter was pressed and let go waits, as with no key held: Tab first drops it, and the Enter repeats after it go through', () => {
    key(field, 'keydown', { key: 'Enter' });
    key(field, 'keyup', { key: 'Enter' });
    ignoreHeldEnter();

    const events = [key(field, 'keydown', { key: 'Tab' }), key(field, 'keydown', { key: 'Enter', repeat: true })];

    expect(events.map(event => event.defaultPrevented)).toEqual([false, false]);
    expect(heard).toHaveBeenCalledTimes(3);
  });

  it('ignoreHeldEnter asked for with Enter not heard down is dropped by its keyup: Enter let go on Chrome\'s prompt, the page hearing only the keyup', () => {
    ignoreHeldEnter();
    key(field, 'keyup', { key: 'Enter' });

    expect(key(field, 'keydown', { key: 'Enter', repeat: true }).defaultPrevented).toBe(false);
    expect(heard).toHaveBeenCalledTimes(1);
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
