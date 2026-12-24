// @vitest-environment jsdom
/**
 * A form answers by the names of its fields before the DOM's: with `<input name="closest">`, `form.closest` is
 * that field. The Element picker still refuses what it refused, and picks the rest: a check that threw lost the
 * click with no word to the user, and a climb by `parentElement` never ended (CodeRabbit on PR #942).
 *
 * Neither jsdom nor happy-dom makes a form answer so: the test does, as Chrome does it. In Chrome itself:
 * tests/e2e/content/picker-ordinary-elements.spec.ts and picker-selector.spec.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { pickInJsdom } from '../../../test/helpers/pick-in-jsdom';
import { getElementFingerprintGenerator } from '../../utils/element-fingerprint';

/**
 * What the picker reads of an element. Not `shadowRoot`, which Chrome tells it another way (`chrome.dom`), nor
 * `id`, `classList`, `localName` and `attributes`, which jsdom's own selectors read of the form: in Chrome alone
 */
const READ = [
  'className', 'tagName', 'children', 'parentElement', 'textContent', 'isConnected', 'getAttributeNames',
  'getAttribute', 'matches', 'closest', 'querySelectorAll', 'getBoundingClientRect'
];
const PASSWORD = '<input type="password">';

/** The element of this page that `selector` finds, where each form answers by the names of its fields */
const inPage = (html: string, selector: string): Element => {
  document.body.innerHTML = html;
  for (const form of document.forms) {
    for (const field of form.querySelectorAll('[name]')) {
      Object.defineProperty(form, field.getAttribute('name') ?? '', { value: field });
    }
  }
  const element = document.querySelector(selector);
  if (!element) { throw new Error(`no ${selector} in ${html}`); }
  return element;
};

describe.each(READ)('Element picker: a form with a field named "%s"', (name) => {
  const field = `<input name="${name}">`;

  beforeEach(() => {
    // A climb with no end stops here, as a failure
    const escapeCss = CSS.escape;
    let escaped = 0;
    vi.spyOn(CSS, 'escape').mockImplementation((value) => {
      if (++escaped > 1000) { throw new Error('the path has no end'); }
      return escapeCss(value);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it.each([
    ['a card with a password', `<form class="card">${field}${PASSWORD}</form>`, 'form', 'class="[REDACTED]"'],
    ['a card around it, with a password', `<div class="card"><form>${field}${PASSWORD}</form></div>`, 'div', 'class="[REDACTED]"'],
    ['a card number', `<form id="card-number">${field}</form>`, 'form', 'id="[REDACTED]"'],
    ['a card in a sensitive container', `<div class="sensitive"><form class="card">${field}</form></div>`, 'form', 'within a sensitive container']
  ])('is refused, with the reason: %s', (_name, html, selector, reason) => {
    const { warning, selector: picked } = pickInJsdom(inPage(html, selector));
    expect(warning).toContain(reason);
    expect(picked).toBeUndefined();
  });

  // The fingerprint reads a form's own attributes with `getAttribute`, as it did before that pull request
  it.runIf(name !== 'getAttribute')('is picked, by a selector that finds it alone', () => {
    const form = inPage(`<form>${field}</form><form>${field}</form>`, 'form + form');
    const { selector, fingerprint } = pickInJsdom(form);
    expect(selector).toBe('form:nth-of-type(2)');
    expect(fingerprint && getElementFingerprintGenerator().findElement(fingerprint, selector)).not.toBe(document.querySelector('form'));
  });

  it('and what it holds is picked, by a selector that finds it alone', () => {
    const { selector } = pickInJsdom(inPage(`<form>${field}<p></p><p></p></form><form>${field}<p></p><p></p></form>`, 'form + form p + p'));
    expect(selector).toBe('form:nth-of-type(2) > p:nth-of-type(2)');
  });

  it.runIf(name !== 'getAttribute')('is named by its own id', () => {
    expect(pickInJsdom(inPage(`<form id="composer">${field}</form>`, 'form')).selector).toBe('#composer');
  });
});
