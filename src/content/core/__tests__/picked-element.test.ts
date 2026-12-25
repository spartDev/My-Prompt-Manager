/**
 * Which element of the page is the picked one, once the page of a Custom site has rendered it again
 * (My-Prompt-Manager-tkl7): `again` gives it as soon as it is there, and nothing in its place, a look-alike or a
 * toolbar rendered in part, while it is not.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CustomSitePositioning } from '../../../types';
import { getElementFingerprintGenerator } from '../../utils/element-fingerprint';
import { PickedElement } from '../picked-element';

vi.mock('../../utils/logger', () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), isDebugMode: vi.fn().mockReturnValue(false) }));

const button = (name: string, more = ''): string => `<button type="button" aria-label="${name}"${more}>${name}</button>`;
const toolbar = (...buttons: string[]): string => `<div class="toolbar">${buttons.join('')}</div>`;
/** The buttons of the composer, and a note above it with the same: what the picked one shows does not tell it, its place does */
const BUTTONS = [button('Attach'), button('Dictate'), button('Send')];
const COMPOSER = `<form><textarea></textarea><div id="slot">${toolbar(button('Attach'), button('Dictate'), button('Send'))}</div></form>`;

const at = (selector: string): HTMLElement => document.querySelector(selector) as HTMLElement;
const field = (): HTMLElement => at('textarea');

/** The changes of the page, as a MutationObserver of the page's body gives them */
const changesOf = (change: () => void): MutationRecord[] => {
  const observer = new MutationObserver(() => undefined);
  observer.observe(document.body, { childList: true, subtree: true });
  change();
  const changes = observer.takeRecords();
  observer.disconnect();
  return changes;
};

describe('PickedElement', () => {
  let picked: PickedElement;
  let positioning: CustomSitePositioning;

  /** The button stands by the element that matches, picked on this page */
  const standBy = (html: string, selector: string): HTMLElement => {
    document.body.innerHTML = html;
    const element = at(selector);
    positioning = { mode: 'custom', placement: 'after', selector, fingerprint: getElementFingerprintGenerator().generate(element) };
    picked.standsBy(element);
    return element;
  };
  /** The page renders `html` in the place of what the slot holds, in one go. It takes the element away once */
  const render = (html: string): void => {
    const there = (picked as unknown as { stood: { element: Element } | null }).stood?.element.isConnected;
    const changes = changesOf(() => { at('#slot').innerHTML = html; });
    if (there) { picked.lost(changes); }
  };
  const again = (): HTMLElement | null => picked.again(positioning, field());

  beforeEach(() => {
    picked = new PickedElement();
    // happy-dom gives each element a box; in Chrome, one in a hidden element has none
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(function (this: Element) {
      return (this.closest('[hidden]') ? [] : [this.getBoundingClientRect()]) as unknown as DOMRectList;
    });
  });

  afterEach(() => {
    picked.forget();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('is the button of the toolbar rendered again, the state and the numbers of the ids aside', () => {
    standBy(COMPOSER.replace('aria-label="Send"', 'aria-label="Send" id=":r12:" aria-pressed="false"'), '[aria-label="Send"]');

    render(toolbar(button('Attach'), button('Dictate'), button('Send', ' id=":r47:" aria-pressed="true"')));

    expect(again()).toBe(at('[aria-label="Send"]'));
  });

  it('is told by its text, the numbers aside', () => {
    const plain = (...texts: string[]): string => toolbar(...texts.map((text) => `<button type="button">${text}</button>`));
    standBy(`<form><textarea></textarea><div id="slot">${plain('Attach', '3 messages')}</div></form>`, '#slot button:nth-of-type(2)');

    // One more button in the toolbar, so that its place says nothing
    render(plain('Emoji', '12 messages', 'Attach'));

    expect(again()?.textContent).toBe('12 messages');
  });

  /** Two elements that differ by one thing, the second picked; then rendered again with one more, so that the place says nothing */
  const toldApart = (one: (what: 'a' | 'b') => string, selector = ''): void => {
    standBy(`<form><textarea></textarea><div id="slot">${toolbar(one('a'), one('b'))}</div></form>`, `.toolbar > :nth-child(2) ${selector}`);
    render(toolbar(button('Emoji'), one('b'), one('a')));
    expect(again()).toBe(at(`.toolbar > :nth-child(2) ${selector}`));
  };

  it.each([
    ['type', 'button', 'submit'], ['role', 'tab', 'switch'], ['name', 'a', 'b'], ['aria-label', 'a', 'b'], ['title', 'a', 'b'],
    ['placeholder', 'a', 'b'], ['data-testid', 'a', 'b']
  ])('is told by its %s', (attribute, a, b) => {
    toldApart((what) => `<button ${attribute}="${what === 'a' ? a : b}"></button>`);
  });

  it.each([['d', 'path'], ['points', 'polygon'], ['href', 'use']])('is told by the %s of its icon', (attribute, shape) => {
    toldApart((what) => `<button type="button"><svg><${shape} ${attribute}="${what}"></${shape}></svg></button>`);
  });

  it.each([['button', 'button'], ['div', 'div role="button"'], ['a', 'a']])('is told by the %s that holds it, when the pick is what that holds', (tag, open) => {
    toldApart((what) => `<${open} aria-label="${what}"><span></span></${tag}>`, 'span');
  });

  it('is none while the page renders the toolbar in parts, then the button once it is there', () => {
    standBy(COMPOSER, '[aria-label="Send"]');

    render('');
    expect(again()).toBeNull();
    render(toolbar(button('Attach')));
    expect(again()).toBeNull();
    render(toolbar(button('Attach'), button('Dictate')));
    expect(again()).toBeNull();
    render(toolbar(button('Attach'), button('Dictate'), button('Send')));
    expect(again()).toBe(at('[aria-label="Send"]'));
  });

  it('is found wherever the page renders it, among other buttons, when no other showed the same', () => {
    standBy(COMPOSER, '[aria-label="Send"]');

    render(`<section>${toolbar(button('Send'), button('Emoji'))}</section>`);

    expect(again()).toBe(at('[aria-label="Send"]'));
  });

  it('is found in another part of the page too, when no other on the page showed the same', () => {
    standBy(`${COMPOSER}<aside></aside>`, '[aria-label="Send"]');

    render('');
    at('aside').innerHTML = toolbar(button('Send'));

    expect(again()).toBe(at('aside [aria-label="Send"]'));
  });

  it('is not a button that was on the page beside it and shows the same', () => {
    const twin = toolbar(button('Attach'), button('Dictate'), button('Send'));
    standBy(`<article>${twin}</article>${COMPOSER}`, '#slot [aria-label="Send"]');

    render('');
    expect(again()).toBeNull();
    // Nor that one, rendered again
    at('article').innerHTML = twin;
    expect(again()).toBeNull();
    render(twin);
    expect(again()).toBe(at('#slot [aria-label="Send"]'));
  });

  it('is not a button of a toolbar the page had before, and renders again after it', () => {
    const note = `<article>${toolbar(...BUTTONS)}</article>`;
    standBy(note + COMPOSER, '#slot [aria-label="Send"]');

    // The page renders one toolbar after the other: as it renders the picked one, no other shows the same
    at('article').innerHTML = '';
    render(toolbar(...BUTTONS));
    picked.standsBy(at('#slot [aria-label="Send"]'));
    render('');
    at('article').innerHTML = toolbar(...BUTTONS);

    expect(again()).toBeNull();
  });

  it('is nothing the extension shows', () => {
    standBy(COMPOSER, '[aria-label="Send"]');

    render('');
    document.body.insertAdjacentHTML('beforeend', `<div id="mpm-prompt-selector">${button('Send')}</div>`);

    expect(again()).toBeNull();
  });

  describe('among toolbars that show the same, told by its place', () => {
    const BAR = toolbar(...BUTTONS);
    /** The page has these toolbars, and the picked one is the Send button of the `nth` */
    const among = (bars: number, nth: number): HTMLElement =>
      standBy(`<textarea></textarea><div id="slot">${BAR.repeat(bars)}</div>`, `#slot > :nth-child(${String(nth)}) [aria-label="Send"]`).closest('.toolbar') as HTMLElement;
    const sendOf = (nth: number): HTMLElement => at(`#slot > :nth-child(${String(nth)}) [aria-label="Send"]`);

    it('is the one rendered again where it was', () => {
      const bar = among(3, 2);
      picked.lost(changesOf(() => { bar.outerHTML = BAR; }));
      expect(again()).toBe(sendOf(2));
    });

    it('is the one rendered again where it was, among other buttons', () => {
      const bar = among(3, 2);
      picked.lost(changesOf(() => { bar.outerHTML = BAR.replaceAll('Attach', 'Add files'); }));
      expect(again()).toBe(sendOf(2));
    });

    it('is none when the page takes its toolbar away, and adds one at the end', () => {
      const bar = among(3, 2);
      picked.lost(changesOf(() => {
        bar.remove();
        at('#slot').insertAdjacentHTML('beforeend', BAR);
      }));
      expect(again()).toBeNull();
    });

    it('is none until the page has rendered as many as it had', () => {
      among(3, 1);
      render(BAR);
      expect(again()).toBeNull();
      render(BAR.repeat(2));
      expect(again()).toBeNull();
      render(BAR.repeat(3));
      expect(again()).toBe(sendOf(1));
    });

    it('is at the place it had as the page took it away, what it added since counted', () => {
      const bar = among(2, 2);
      at('#slot').insertAdjacentHTML('afterbegin', BAR);
      picked.lost(changesOf(() => { bar.outerHTML = BAR; }));
      expect(again()).toBe(sendOf(3));
    });

    it('is at its place whatever the extension shows there', () => {
      const bar = among(2, 2);
      at('#slot').insertAdjacentHTML('afterbegin', `<div id="mpm-prompt-selector"></div>${BAR}`);
      picked.lost(changesOf(() => { bar.outerHTML = BAR; }));
      at('#mpm-prompt-selector').remove();
      expect(again()).toBe(sendOf(3));
    });
  });

  it('is the button the page rendered in its place before it took the old one away', () => {
    const old = standBy(COMPOSER, '[aria-label="Send"]').closest('.toolbar') as HTMLElement;
    old.insertAdjacentHTML('afterend', old.outerHTML);
    const added = at('#slot > :nth-child(2) [aria-label="Send"]');

    picked.lost(changesOf(() => { old.remove(); }));

    expect(again()).toBe(added);
  });

  it('is what stands in its place, as Stop in the place of Send, where the rest of the toolbar is as it was', () => {
    standBy(COMPOSER, '[aria-label="Send"]');

    render(toolbar(button('Attach'), button('Dictate'), button('Stop')));
    expect(again()).toBe(at('[aria-label="Stop"]'));

    // Another toolbar, of as many buttons
    render(toolbar(button('Bold'), button('Italic'), button('Link')));
    expect(again()).toBeNull();
  });

  it('is what stands in its place when the toolbar holds nothing else', () => {
    standBy(`<form><textarea></textarea><div id="slot">${toolbar(button('Send'))}</div></form>`, '[aria-label="Send"]');

    render(toolbar(button('Stop')));

    expect(again()).toBe(at('[aria-label="Stop"]'));
  });

  describe('beside something else than buttons', () => {
    /** The picked button is alone in its toolbar: what stands beside that toolbar tells whether Stop is in the place of Send */
    const stopBeside = (before: string, after = before): HTMLElement | null => {
      standBy(`<div id="slot"><div class="beside">${before}</div>${toolbar(button('Send'))}</div><textarea></textarea>`, '[aria-label="Send"]');
      render(`<div class="beside">${after}</div>${toolbar(button('Stop'))}`);
      return again();
    };

    it('is what stands in its place, whatever the user has written beside it', () => {
      const draft = (link: string): string => `<div contenteditable="true">See <a href="#">${link}</a></div>`;
      expect(stopBeside(draft('the plan'), draft('the notes'))).toBe(at('[aria-label="Stop"]'));
    });

    it('is none beside a part of the page as long as a chat, which is not read', () => {
      expect(stopBeside('<p></p>'.repeat(390))).toBe(at('[aria-label="Stop"]'));
      expect(stopBeside('<p></p>'.repeat(410))).toBeNull();
    });

    it('is none when the buttons beside its toolbar are others, by their names or by what they hold', () => {
      expect(stopBeside(button('Attach'))).toBe(at('[aria-label="Stop"]'));
      expect(stopBeside(button('Attach'), button('Bold'))).toBeNull();
      expect(stopBeside('<button>Attach</button>', '<button>Bold</button>')).toBeNull();
    });
  });

  it('is told by what it showed before the page emptied it to take it away', () => {
    standBy(COMPOSER, '[aria-label="Send"]');

    picked.lost(changesOf(() => {
      at('[aria-label="Send"]').textContent = '';
      at('#slot').innerHTML = toolbar(button('Emoji'), ...BUTTONS);
    }));

    expect(again()).toBe(at('[aria-label="Send"]'));
  });

  it('is the one in its place when the page shows two that show the same', () => {
    standBy(COMPOSER, '[aria-label="Send"]');

    render(`${toolbar(...BUTTONS)}<section>${toolbar(...BUTTONS)}</section>`);

    expect(again()).toBe(at('#slot > .toolbar [aria-label="Send"]'));
  });

  it('is the one of two the page shows, or none when it shows two', () => {
    standBy(COMPOSER, '[aria-label="Send"]');

    render(`<div hidden>${button('Send')}</div><div id="wide">${button('Send')}</div>`);
    expect(again()).toBe(at('#wide button'));

    render(`<div>${button('Send')}</div><div>${button('Send')}</div>`);
    expect(again()).toBeNull();
  });

  it('is the same element when the page hides it and shows it again, with another button in its place meanwhile', () => {
    const element = standBy(COMPOSER, '[aria-label="Send"]');
    at('#slot').hidden = true;
    picked.lost([]);
    expect(again()).toBe(element);
    element.insertAdjacentHTML('beforebegin', button('Emoji'));
    expect(again()).toBe(element);
  });

  it('is no more an element the button could not be placed by', () => {
    standBy(COMPOSER, '[aria-label="Send"]');
    render(toolbar(button('Attach'), button('Dictate'), button('Send')));
    picked.refuse(at('[aria-label="Send"]'));

    expect(again()).toBeNull();
  });

  describe('on a page that renders the toolbar again after each placement', () => {
    /** The page renders its toolbar again at this pace, up to 100 times: how many times the button could stand by the element */
    const rendersEach = (ms: number): number => {
      let placements = 0;
      while (placements < 100) {
        vi.advanceTimersByTime(ms);
        render(toolbar(...BUTTONS));
        const element = again();
        if (!element) { break; }
        picked.standsBy(element);
        placements++;
      }
      return placements;
    };

    beforeEach(() => {
      vi.useFakeTimers();
      standBy(COMPOSER, '[aria-label="Send"]');
    });
    afterEach(() => { vi.useRealTimers(); });

    it('is none any more after 20 placements, none of them a second after the last', () => {
      expect(rendersEach(999)).toBe(19);
      vi.advanceTimersByTime(60_000);
      render(toolbar(...BUTTONS));
      expect(again()).toBeNull();
    });

    it('is the one rendered again each time on a page that takes a second and more', () => {
      expect(rendersEach(1000)).toBe(100);
    });

    it('counts anew once the content script starts over', () => {
      rendersEach(10);
      picked.startOver();
      expect(again()).toBe(at('[aria-label="Send"]'));
    });

    it('counts anew once the site is turned off, or its pick changes', () => {
      rendersEach(10);
      picked.forget();
      expect(again()).toBe(at('[aria-label="Send"]'));
    });
  });

  it('is forgotten when the site is turned off', () => {
    // The selector tells a place, which is not enough for an element never seen
    standBy(COMPOSER, '#slot button:nth-of-type(3)');
    picked.forget();
    render(toolbar(button('Attach'), button('Dictate'), button('Send')));

    expect(again()).toBeNull();
  });

  describe('as the site starts', () => {
    it('is the element that fits the pick best', () => {
      const element = standBy(COMPOSER, '[aria-label="Send"]');
      expect(new PickedElement().onStart(positioning, field())).toBe(element);
    });

    it('is not, after a navigation inside the page, a button that stood beside the one the page took away', () => {
      const twin = toolbar(button('Attach'), button('Dictate'), button('Send'));
      standBy(`<article>${twin}</article>${COMPOSER}`, '#slot > div > button:nth-of-type(3)');
      render('');
      picked.startOver();

      // What fits the pick best is the button of the note
      expect(new PickedElement().onStart(positioning, field())).toBe(at('article [aria-label="Send"]'));
      expect(picked.onStart(positioning, field())).toBeNull();
      expect(again()).toBeNull();
      render(twin);
      expect(again()).toBe(at('#slot [aria-label="Send"]'));
    });

    it('is the picked button of another page, after a navigation, wherever that page has it', () => {
      standBy(COMPOSER, '#slot > div > button:nth-of-type(3)');
      render('');
      picked.startOver();
      document.body.innerHTML = `<textarea></textarea><footer>${toolbar(...BUTTONS)}</footer>`;

      expect(picked.onStart(positioning, field())).toBe(at('footer [aria-label="Send"]'));
    });

    it('is the text field the site works on, before another its selector matches', () => {
      document.body.innerHTML = '<textarea></textarea><textarea id="second"></textarea>';
      expect(picked.onStart({ mode: 'custom', placement: 'after', selector: 'textarea' }, at('#second'))).toBe(at('#second'));
    });

    it('is a button that stood beside it when it is the one its selector names', () => {
      const twin = toolbar(button('Attach'), button('Dictate'), button('Send'));
      standBy(`<article>${twin}</article>${COMPOSER}`, '#slot [aria-label="Send"]');
      // The button stood by the one of the note, the other away
      picked.standsBy(at('article [aria-label="Send"]'));
      picked.lost(changesOf(() => { at('article').innerHTML = ''; }));

      expect(picked.onStart(positioning, field())).toBe(at('#slot [aria-label="Send"]'));
    });

    it('is not, after a navigation inside the page, what shows the same on another page', () => {
      // Picked where the page has another button, which fits the pick better
      standBy(`${COMPOSER}<article>${toolbar(...BUTTONS)}</article>`, 'article [aria-label="Send"]');
      picked.forget();
      picked.standsBy(at('#slot [aria-label="Send"]'));
      render('');
      picked.startOver();
      render(toolbar(...BUTTONS));

      expect(again()).toBeNull();
      // Once the button stands by it on that page, it is told as on any
      picked.standsBy(at('#slot [aria-label="Send"]'));
      render(toolbar(...BUTTONS));
      expect(again()).toBe(at('#slot [aria-label="Send"]'));
    });
  });

  describe('what the user writes in an editable part', () => {
    /** What this reads on the page: each element, and the attribute or the text */
    const readsOf = (act: () => void): [Element, string][] => {
      const reads: [Element, string][] = [];
      const getAttribute = Element.prototype.getAttribute;
      const text = Object.getOwnPropertyDescriptor(Element.prototype, 'textContent') as Required<PropertyDescriptor>;
      const spies = [
        vi.spyOn(Element.prototype, 'getAttribute').mockImplementation(function (this: Element, name) {
          reads.push([this, name]);
          return getAttribute.call(this, name);
        }),
        vi.spyOn(Element.prototype, 'textContent', 'get').mockImplementation(function (this: Element) {
          reads.push([this, 'textContent']);
          return text.get.call(this) as string;
        })
      ];
      act();
      spies.forEach((spy) => { spy.mockRestore(); });
      // happy-dom itself reads the id, as it looks for a selector
      return reads.filter(([, what]) => what !== 'id');
    };
    /** The button stands by the element, the page renders the slot again: what is read then, and what is found */
    const renderedAgain = (selector: string, html = at('#slot').innerHTML): { found: HTMLElement | null; reads: [Element, string][] } => {
      let found: HTMLElement | null = null;
      positioning = { mode: 'custom', placement: 'after', selector };
      const reads = readsOf(() => { picked.standsBy(at(selector)); });
      const changes = changesOf(() => { at('#slot').innerHTML = html; });
      reads.push(...readsOf(() => {
        picked.lost(changes);
        found = again();
      }));
      return { found, reads };
    };
    const inDraft = ([element, what]: [Element, string]): boolean =>
      element.closest('[contenteditable]') !== null || (what === 'textContent' && element.querySelector('[contenteditable], textarea') !== null);
    const DRAFT = `<div contenteditable="true">
      See <a href="#" title="ann@notes" aria-label="Ann Lee">@Ann</a> ${button('Remove file', ' title="plan.pdf"')}<span role="button" title="chip">chip</span>
    </div>`;

    // Alone in its toolbar, so that what stands beside the element is what stands beside the slot
    it.each([
      ['beside the element', `<div id="slot">${toolbar(button('Send'))}</div>${DRAFT}<textarea></textarea>`],
      ['in a role="button" that holds an editable part, beside the element', `<div id="slot">${toolbar(button('Send'))}</div><div role="button">${DRAFT}</div><textarea></textarea>`],
      ['in a role="button" that holds the text field, beside the element', `<div id="slot">${toolbar(button('Send'))}</div><div role="button"><textarea>my draft</textarea></div>`],
      ['in the role="button" that holds the text field and the element', `<div role="button"><textarea>my draft</textarea><div id="slot"><span aria-label="Send"></span></div></div>`]
    ])('is not read, labels included, %s', (_, html) => {
      document.body.innerHTML = html;
      const { found, reads } = renderedAgain('#slot [aria-label="Send"]');

      expect(found).toBe(at('#slot [aria-label="Send"]'));
      expect(reads.length).toBeGreaterThan(10);
      expect(reads.filter(inDraft).map(([element, what]) => `${element.tagName} ${what}`)).toEqual([]);
    });

    it('is not read when the element is in it: rendered again, only its selector can give it', () => {
      const page = `<div contenteditable="true"><div id="slot">${toolbar(...BUTTONS)}</div></div><textarea></textarea>`;
      for (const [selector, given] of [['[aria-label="Send"]', true], ['#slot button:nth-of-type(3)', false]] as const) {
        document.body.innerHTML = page;
        const { found, reads } = renderedAgain(selector);

        expect(found !== null).toBe(given);
        expect(reads.map(([element, what]) => `${element.tagName} ${what}`)).toEqual([]);
      }
    });

    it.each([true, false])('is not read when it is the element, which is the same once the page shows it again (picked up to 2.0.1: %s)', (old) => {
      document.body.innerHTML = `<form><div id="editor" contenteditable="true" role="textbox" aria-label="Message">my draft</div></form><textarea></textarea>`;
      const element = at('#editor');
      positioning = { mode: 'custom', placement: 'after', selector: 'form > div:nth-of-type(1)', fingerprint: getElementFingerprintGenerator().generate(element) };
      if (old && positioning.fingerprint) { positioning.fingerprint.meta.url = 'https://notes.example/'; }
      const reads = readsOf(() => {
        picked.standsBy(element);
        at('form').hidden = true;
        picked.lost([]);
        expect(again()).toBe(element);
        at('form').hidden = false;
        expect(again()).toBe(element);
      });
      expect(reads.filter(inDraft)).toEqual([]);
      picked.forget();
      expect(again()).toBeNull();
    });

    it('is not read nor taken for the element when it stands in its place', () => {
      // Two toolbars that show the same: the place tells the element
      const bar = toolbar(...BUTTONS);
      document.body.innerHTML = `<textarea></textarea><div id="slot">${bar}${bar}</div>`;
      const { found, reads } = renderedAgain('#slot > :nth-child(2) [aria-label="Send"]', `${bar}<div contenteditable="true">${BUTTONS.join('')}</div>`);

      expect(found).toBeNull();
      expect(reads.filter(inDraft).map(([element, what]) => `${element.tagName} ${what}`)).toEqual([]);
    });
  });

  describe('an element the page did not have as the site started', () => {
    const pick = (selector: string): void => {
      document.body.innerHTML = COMPOSER;
      positioning = { mode: 'custom', placement: 'after', selector, fingerprint: getElementFingerprintGenerator().generate(at(selector)) };
      at('#slot').innerHTML = '';
    };

    it('is the one its selector names', () => {
      pick('[aria-label="Send"]');
      expect(again()).toBeNull();
      at('#slot').innerHTML = toolbar(button('Attach'), button('Send'));
      expect(again()).toBe(at('[aria-label="Send"]'));
    });

    it('is none when the selector tells a place, names two elements, or was made up to 2.0.1', () => {
      pick('#slot button:nth-of-type(3)');
      at('#slot').innerHTML = toolbar(button('Attach'), button('Dictate'), button('Send'));
      expect(again()).toBeNull();

      pick('[aria-label="Send"]');
      at('#slot').innerHTML = toolbar(button('Send'), button('Send'));
      expect(again()).toBeNull();

      pick('[aria-label="Send"]');
      at('#slot').innerHTML = toolbar(button('Send'));
      if (positioning.fingerprint) { positioning.fingerprint.meta.url = 'https://notes.example/'; }
      expect(again()).toBeNull();
    });

    it('is none when the browser cannot read the selector', () => {
      document.body.innerHTML = COMPOSER;
      positioning = { mode: 'custom', placement: 'after', selector: '[[' };
      expect(again()).toBeNull();
    });
  });
});
