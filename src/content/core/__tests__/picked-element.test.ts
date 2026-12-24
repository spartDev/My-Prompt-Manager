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
  /** The page renders `html` in the place of what the slot holds, in one go */
  const render = (html: string): void => { picked.lost(changesOf(() => { at('#slot').innerHTML = html; })); };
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

  it('is told by its icon', () => {
    const icon = (path: string): string => `<button type="button"><svg><path d="${path}"></path></svg></button>`;
    standBy(`<form><textarea></textarea><div id="slot">${toolbar(icon('M1 1'), icon('M2 2'))}</div></form>`, '#slot button:nth-of-type(2)');

    render(toolbar(icon('M0 0'), icon('M2 2'), icon('M1 1')));

    expect(again()).toBe(at('#slot button:nth-of-type(2)'));
  });

  it('is told by the button that holds it, when the pick is what the button holds', () => {
    const labelled = (name: string): string => `<button type="button" aria-label="${name}"><span></span></button>`;
    standBy(`<form><textarea></textarea><div id="slot">${toolbar(labelled('Attach'), labelled('Send'))}</div></form>`, '[aria-label="Send"] span');

    render(toolbar(labelled('Emoji'), labelled('Attach'), labelled('Send')));

    expect(again()).toBe(at('[aria-label="Send"] span'));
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

  it('is not a button that came while the button stood by it, once the page takes it away', () => {
    standBy(COMPOSER, '[aria-label="Send"]');
    document.body.insertAdjacentHTML('beforeend', `<article>${toolbar(button('Send'))}</article>`);

    render('');

    expect(again()).toBeNull();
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

  it('is at the place it had as the button came to stand by it, once a new toolbar beside the old one stays alone', () => {
    const old = standBy(`<article>${toolbar(...BUTTONS)}</article>${COMPOSER}`, '#slot [aria-label="Send"]').closest('.toolbar') as HTMLElement;
    old.insertAdjacentHTML('afterend', old.outerHTML);
    const added = at('#slot > :nth-child(2) [aria-label="Send"]');

    picked.lost(changesOf(() => { old.remove(); }));

    expect(again()).toBe(added);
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

  it('is told by what it showed as it went, not as the button came to stand by it', () => {
    const model = standBy(COMPOSER.replaceAll('Send', 'Model A'), '[aria-label="Model A"]');
    model.setAttribute('aria-label', 'Model B');
    model.textContent = 'Model B';

    // One more button in the toolbar, so that its place says nothing
    render(toolbar(button('Emoji'), button('Attach'), button('Dictate'), button('Model B')));

    expect(again()).toBe(at('[aria-label="Model B"]'));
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

  it('is the same element when the page hides it and shows it again', () => {
    const element = standBy(COMPOSER, '[aria-label="Send"]');
    at('#slot').hidden = true;
    picked.lost([]);
    expect(again()).toBe(element);
  });

  it('is no more an element the button could not be placed by', () => {
    standBy(COMPOSER, '[aria-label="Send"]');
    render(toolbar(button('Attach'), button('Dictate'), button('Send')));
    picked.refuse(at('[aria-label="Send"]'));

    expect(again()).toBeNull();
  });

  describe('on a page that renders the toolbar again after each placement', () => {
    /** How many placements in a row, up to 1000, the page may or may not be answering */
    const inARow = (mayAnswer: boolean): number => {
      let placements = 0;
      while (picked.mayAnswer === mayAnswer && placements < 1000) {
        render(toolbar(...BUTTONS));
        if (picked.mayAnswer !== mayAnswer) { break; }
        picked.standsBy(again() as HTMLElement);
        placements++;
      }
      return placements;
    };

    it('says after a while that the page may be answering, and no more once it renders again though nothing was written', () => {
      standBy(COMPOSER, '[aria-label="Send"]');
      const marked = inARow(false);
      expect(marked).toBeGreaterThan(10);
      expect(marked).toBeLessThan(30);
      // The answers to what the last placement wrote can come one by one
      const unmarked = inARow(true);
      expect(unmarked).toBeGreaterThan(3);
      expect(unmarked).toBeLessThan(10);
      expect(inARow(false)).toBeGreaterThanOrEqual(marked);
    });

    it.each(['startOver', 'forget'] as const)('counts anew after %s()', (start) => {
      standBy(COMPOSER, '[aria-label="Send"]');
      inARow(false);
      picked[start]();
      expect(picked.mayAnswer).toBe(false);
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
