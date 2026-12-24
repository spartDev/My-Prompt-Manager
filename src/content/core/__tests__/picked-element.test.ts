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

  it('is told by what it showed as it went, not as the button came to stand by it', () => {
    const model = standBy(COMPOSER.replaceAll('Send', 'Model A'), '[aria-label="Model A"]');
    model.setAttribute('aria-label', 'Model B');
    model.textContent = 'Model B';

    // One more button in the toolbar, so that its place says nothing
    render(toolbar(button('Emoji'), button('Attach'), button('Dictate'), button('Model B')));

    expect(again()).toBe(at('[aria-label="Model B"]'));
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

  it('is none on a page that renders the toolbar again at each placement', () => {
    standBy(COMPOSER, '[aria-label="Send"]');
    let placements = 1;
    for (let element = again(); element && placements < 1000; element = again()) {
      render(toolbar(button('Attach'), button('Dictate'), button('Send')));
      picked.standsBy(at('[aria-label="Send"]'));
      placements++;
    }

    expect(placements).toBeLessThan(30);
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
