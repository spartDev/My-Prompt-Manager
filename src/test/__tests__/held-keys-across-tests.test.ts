/**
 * src/test/setup.ts lets Enter, Space and Escape go after each test (My-Prompt-Manager-xjcn): a test that
 * leaves one held, its guard of src/utils/keyboard.ts on, leaves the next test neither the guard nor the
 * key down. Without it, the guard stopped the next test's repeats of its key, and a guard asked for there
 * after a press with the pointer turned on at once, as if the key were still held. With the key not
 * heard down, such a guard waits instead, and another key pressed first (Tab) drops it; a guard on stays
 * on through Tab. A fresh press of the key would end either, so it would tell nothing here.
 *
 * The tests of the describe run in order: the first leaves a state the second meets.
 */

import { describe, expect, it } from 'vitest';

import { ignoreHeldEnter, ignoreHeldEscape, ignoreHeldSpace } from '../../utils/keyboard';

const guards = [
  { held: 'Enter', ignore: ignoreHeldEnter },
  { held: ' ', ignore: ignoreHeldSpace },
  { held: 'Escape', ignore: ignoreHeldEscape }
];

const keydown = (init: KeyboardEventInit): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  document.body.dispatchEvent(event);
  return event;
};

describe('the held-key guards from one test to the next', () => {
  it('lets a test end with Enter, Space and Escape held, the guard of each on', () => {
    for (const { held, ignore } of guards) {
      keydown({ key: held });
      ignore();
    }

    expect(guards.map(({ held }) => keydown({ key: held, repeat: true }).defaultPrevented)).toEqual([true, true, true]);
  });

  it('gives the next test no guard on and no key down: a guard asked for after a press with the pointer waits, and Tab pressed first drops it, so the repeats go through', () => {
    for (const { ignore } of guards) { ignore(); }
    keydown({ key: 'Tab' });
    const repeats = guards.map(({ held }) => keydown({ key: held, repeat: true }));

    expect(repeats.map(repeat => repeat.defaultPrevented)).toEqual([false, false, false]);
  });
});
