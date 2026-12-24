// @vitest-environment jsdom
/**
 * The CSS selector a pick stores parses, and finds the element picked (My-Prompt-Manager-y3v6): an id, a
 * `data-` attribute or a tag whose name holds what CSS reads as something else, a digit first, a space, a
 * colon, is escaped as CSS writes it. What a pick keeps, and what stays out of it, is
 * src/utils/pickedValues.ts's to say (My-Prompt-Manager-je37): an id that is a token, a UUID or a text is
 * left out, and the selector names the element by another route.
 *
 * In jsdom, which reads escapes in a selector as Chrome does; happy-dom refuses them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isSelectorSafe } from '../../../utils/configurationSecurity';
import { selectorKeepsOnlyKeptValues } from '../../../utils/pickedValues';
import { ElementPicker } from '../element-picker';

const UUID = ['9b1deb4d', '3b7d', '4bad', '9bdd', '2b0d7b3dcb6d'].join('-');

/**
 * Calls the picker's listener of this event as for the user's mouse: the picker takes trusted events alone,
 * and jsdom lets nothing make one, so the event is the test's own object
 */
const hears = (listeners: ReadonlyArray<Parameters<typeof document.addEventListener>>, type: 'mousemove' | 'click'): void => {
  const listener = listeners.find(([heard]) => heard === type)?.[1] as EventListener;
  const nothing = () => undefined;
  listener({ type, isTrusted: true, detail: 1, buttons: 0, clientX: 10, clientY: 10, preventDefault: nothing, stopPropagation: nothing, stopImmediatePropagation: nothing } as unknown as MouseEvent);
};

/** The selector of the ELEMENT_SELECTED message the picker sends when the user clicks this element */
const selectorPicked = (element: Element): string => {
  const picker = new ElementPicker();
  Object.assign(document, { elementFromPoint: () => element });
  const listeners = vi.spyOn(document, 'addEventListener');
  picker.activate();
  for (const type of ['mousemove', 'click'] as const) {
    hears(listeners.mock.calls, type);
  }
  listeners.mockRestore();
  picker.deactivate();
  const sent = vi.mocked(chrome.runtime.sendMessage).mock.calls
    .map(([message]) => message as { type?: string; data?: { selector?: string } })
    .find((message) => message.type === 'ELEMENT_SELECTED');
  if (typeof sent?.data?.selector !== 'string') {
    throw new Error('The picker sent no ELEMENT_SELECTED');
  }
  return sent.data.selector;
};

describe('Element picker: the selector of a pick parses and finds the element', () => {
  beforeEach(() => { vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ success: true } as never); });

  afterEach(() => {
    document.body.replaceChildren();
    Reflect.deleteProperty(document, 'elementFromPoint');
  });

  /** `picked` finds the element the user clicks, `leftOut` is what of its id the pick keeps out */
  const ROWS = [
    { name: 'an id that starts with a digit', html: '<textarea></textarea><textarea id="1abc"></textarea>', picked: '[id^="1"]', leftOut: '1abc' },
    { name: 'a UUID id', html: `<textarea></textarea><textarea id="${UUID}"></textarea>`, picked: '[id^="9"]', leftOut: '9b1deb4d' },
    { name: 'an id with a space', html: '<textarea></textarea><textarea id="ask the bot"></textarea>', picked: '[id^="ask"]', leftOut: 'ask' },
    { name: 'an ancestor whose id starts with a digit', html: '<div><p></p></div><div id="2nd pane"><p></p></div>', picked: '[id^="2"] p', leftOut: '2nd' },
    { name: 'a switch whose name holds a colon', html: '<button data-on:send="true"></button><button></button>', picked: 'button', keeps: 'button[data-on\\:send="true"]' },
    { name: 'a switch whose name holds a dot', html: '<button data-x.open=""></button><button></button>', picked: 'button', keeps: 'button[data-x\\.open=""]' },
    { name: 'a tag that holds a colon', html: '<o:p></o:p><o:p></o:p>', picked: 'body > :nth-child(2)', keeps: 'o\\:p:nth-of-type(2)' },
    { name: 'an ancestor whose tag holds a colon', html: '<p><b></b></p><o:p><b></b></o:p>', picked: 'body > :nth-child(2) b', keeps: 'o\\:p > b' },
    { name: 'a tag that holds a colon at each level of a path that goes past five', html: `${'<o:p>'.repeat(5)}<b></b>${'</o:p>'.repeat(5)}`.repeat(2), picked: 'body > :nth-child(2) b', keeps: 'o\\:p:nth-of-type(2) > o\\:p > o\\:p > o\\:p > o\\:p > b' },
    { name: 'a tag that holds a dot, with a class', html: '<chat-box.v2></chat-box.v2><chat-box.v2 class="send"></chat-box.v2>', picked: '.send', keeps: 'chat-box\\.v2.send' }
  ];

  it.each(ROWS)('$name', ({ html, picked, leftOut, keeps }) => {
    document.body.innerHTML = html;
    const element = document.querySelector(picked);
    if (!element) { throw new Error(`no element matches ${picked}`); }

    const selector = selectorPicked(element);

    expect(Array.from(document.querySelectorAll(selector)), selector).toEqual([element]);
    if (leftOut !== undefined) { expect(selector).not.toContain(leftOut); }
    if (keeps !== undefined) { expect(selector).toBe(keeps); }
    expect(isSelectorSafe(selector) && selectorKeepsOnlyKeptValues(selector), 'its configuration code keeps it').toBe(true);
  });
});
