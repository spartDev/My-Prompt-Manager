// @vitest-environment jsdom
/**
 * The CSS selector a pick stores parses, and finds the element picked (My-Prompt-Manager-y3v6): an id, a
 * `data-` attribute or a tag whose name holds what CSS reads as something else, a digit first, a space, a
 * colon, is escaped as CSS writes it. What a pick keeps, and what stays out of it, is
 * src/utils/pickedValues.ts's to say (My-Prompt-Manager-je37): an id that is a token, a UUID or a text is
 * left out, and the selector names the element by another route.
 *
 * Nor does a pick count the Prompts button, which stands among a toolbar's buttons at "Place again": the content
 * script takes it out before it looks for the element (My-Prompt-Manager-j6ge).
 *
 * In jsdom, which reads escapes in a selector as Chrome does; happy-dom refuses them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { pickInJsdom } from '../../../test/helpers/pick-in-jsdom';
import { isSelectorSafe } from '../../../utils/configurationSecurity';
import { selectorKeepsOnlyKeptValues } from '../../../utils/pickedValues';

const UUID = ['9b1deb4d', '3b7d', '4bad', '9bdd', '2b0d7b3dcb6d'].join('-');

/** The selector of the ELEMENT_SELECTED message the picker sends when the user clicks this element */
const selectorPicked = (element: Element): string => {
  const { selector } = pickInJsdom(element);
  if (selector === undefined) {
    throw new Error('The picker sent no ELEMENT_SELECTED');
  }
  return selector;
};

describe('Element picker: the selector of a pick parses and finds the element', () => {
  beforeEach(() => { vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ success: true } as never); });

  afterEach(() => {
    document.body.replaceChildren();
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

// My-Prompt-Manager-j6ge: the third button of a toolbar was written as its fourth, and the Prompts button went beside a neighbour
describe('Element picker: a pick beside the Prompts button is the pick of the page without it', () => {
  beforeEach(() => { vi.mocked(chrome.runtime.sendMessage).mockResolvedValue({ success: true } as never); });

  afterEach(() => {
    document.body.replaceChildren();
  });

  const ICON = '<button type="button" class="prompt-library-cleanup-target" data-prompt-library-icon="true"><span></span><span>Prompts</span></button>';
  const WRAPPED = '<div class="prompt-library-cleanup-target" data-prompt-library-icon="true"><button type="button">Prompts</button></div>';
  const BUTTON = '<button type="button"></button>';
  const PICKED = '<button type="button" data-note="the one picked"></button>';

  /** The pick of the element marked `data-note`, an attribute no pick keeps: its selector, and its description but for the time it was made */
  const pickMarked = () => {
    const element = document.querySelector('[data-note]');
    if (!element) { throw new Error('no element is marked'); }
    const { selector = '', fingerprint } = pickInJsdom(element);
    return { element, selector, fingerprint: { ...fingerprint, meta: { ...fingerprint?.meta, generatedAt: 0 } } };
  };

  /** A toolbar seven levels down, one more than a path takes when it can do without */
  const deep = (tools: string) => `<section>${'<div>'.repeat(6)}${tools}${'</div>'.repeat(6)}</section>`;

  it.each([
    ['before the button picked', `<main><div>${BUTTON}${ICON}${BUTTON}${PICKED}</div></main>`, 'main > div > button:nth-of-type(3)'],
    ['after it', `<main><div>${BUTTON}${PICKED}${ICON}</div></main>`, 'main > div > button:nth-of-type(2)'],
    ['the only other button', `<main><div>${ICON}${PICKED}</div></main>`, 'main > div > button'],
    ['in an element of its own, among elements of that tag', `<main><div>${BUTTON}</div>${WRAPPED}<div>${PICKED}</div></main>`, 'main > div:nth-of-type(2) > button'],
    ['after the button picked, both in the body', `<textarea></textarea>${PICKED}${ICON}`, 'button:nth-child(2)'],
    ['before the button picked, both in the body', `${ICON}<textarea></textarea>${PICKED}`, 'button:nth-child(2)'],
    ['before the button picked, both in the body, with a button at the same place in a toolbar', `${ICON}<main>${BUTTON}${BUTTON}</main>${PICKED}`, 'body > button:nth-child(2)'],
    ['whose own button is at the path of the one picked', deep(`<div>${BUTTON}</div>`) + deep(`<div>${PICKED}</div>${WRAPPED}`), 'section:nth-of-type(2) > div > div > div > div > div > div > div > button'],
    ['which alone told the toolbar from its twin', deep(`${BUTTON}${BUTTON}`) + deep(`${BUTTON}${ICON}${PICKED}`), 'section:nth-of-type(2) > div > div > div > div > div > div > button:nth-of-type(2)'],
    ['which made a twin of another toolbar', deep(`${BUTTON}${ICON}${BUTTON}`) + deep(`${BUTTON}${BUTTON}${PICKED}`), 'div > div > div > div > button:nth-of-type(3)']
  ])('the Prompts button %s', (_name, html, expected) => {
    document.body.innerHTML = html;
    const withButton = pickMarked();
    document.querySelector('[data-prompt-library-icon]')?.remove();
    const without = pickMarked();

    expect(withButton.selector).toBe(expected);
    expect(withButton.fingerprint).toEqual(without.fingerprint);
    expect(without.selector).toBe(expected);
    expect(Array.from(document.querySelectorAll(expected))).toEqual([without.element]);
  });

  it('leaves the page as it is: no change of its toolbar, and the focus where it was', () => {
    document.body.innerHTML = `<main><div>${BUTTON}${ICON}${PICKED}</div></main>`;
    const icon = document.querySelector<HTMLElement>('[data-prompt-library-icon]');
    const main = document.querySelector('main') as HTMLElement;
    const seen = new MutationObserver(() => undefined);
    seen.observe(main, { attributes: true, childList: true, characterData: true, subtree: true });
    icon?.focus();

    pickMarked();

    expect(seen.takeRecords()).toEqual([]);
    expect(document.activeElement).toBe(icon);
  });

  it('names the Prompts button as before when it is the element picked', () => {
    document.body.innerHTML = `<main><div>${BUTTON}${ICON.replace('data-p', 'data-note="the one picked" data-p')}${BUTTON}</div></main>`;

    const { selector, fingerprint } = pickMarked();

    expect(selector).toBe('button[data-prompt-library-icon="true"]');
    expect(fingerprint.context).toMatchObject({ siblingIndex: 1, siblingCount: 3 });
  });

  it('names an element inside the Prompts button as before', () => {
    const inside = ICON.replace('<span>Prompts', '<span data-note="the one picked">Prompts');
    document.body.innerHTML = deep(`${BUTTON}<button type="button"><span></span><span></span></button>`) + deep(`${BUTTON}${inside}`);

    const { element, selector } = pickMarked();

    expect(selector).toBe('section:nth-of-type(2) > div > div > div > div > div > div > button:nth-of-type(2) > span:nth-of-type(2)');
    expect(Array.from(document.querySelectorAll(selector))).toEqual([element]);
  });
});
