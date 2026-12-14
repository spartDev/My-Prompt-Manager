/**
 * @vitest-environment jsdom
 *
 * jsdom, not happy-dom: the test asks `document.querySelector` whether a selector parses, and
 * happy-dom refuses an escaped quote inside a quoted value (`p[title="x\"<y"]`), which Chrome and
 * jsdom read.
 */
import { afterEach, describe, expect, it } from 'vitest';

import { isSelectorSafe } from '../configurationSecurity';

/**
 * A "<" in a selector (My-Prompt-Manager-13zv). The Element picker wrote one, before
 * My-Prompt-Manager-je37, inside a quoted attribute value (`[data-placeholder="Ask <anything>"]`) or
 * escaped in an id (`#a\<b`): a character of the value, as the browser reads it. Anywhere else a
 * selector has none, so a "<" there is markup, refused.
 */
describe('isSelectorSafe: a "<" in a selector', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it.each([
    ['escaped, as the Element picker escaped an id before My-Prompt-Manager-je37', '#a\\<b', '<div id="a&lt;b"></div>'],
    ['in a double-quoted attribute value', 'textarea[data-placeholder="Ask <anything>"]', '<textarea data-placeholder="Ask &lt;anything&gt;"></textarea>'],
    ['in a single-quoted attribute value', "textarea[data-placeholder='Ask <anything>']", '<textarea data-placeholder="Ask &lt;anything&gt;"></textarea>'],
    ['in a quoted value after an escaped quote', 'p[title="x\\"<y"]', '<p title="x&quot;&lt;y"></p>'],
    ['in a single-quoted value holding a double quote', `p[title='"<y']`, '<p title="&quot;&lt;y"></p>']
  ])('%s: taken, and the browser finds the element by it', (_, selector, page) => {
    document.body.innerHTML = page;

    expect(isSelectorSafe(selector)).toBe(true);
    expect(document.querySelector(selector)).toBe(document.body.firstElementChild);
  });

  it.each([
    ['a tag', '<img src=x>'],
    ['between two selectors', 'div<p'],
    ['after a quoted value', 'p[title="x"]<b'],
    ['after an escaped backslash, which escapes nothing more', 'p\\\\<b'],
    ['in a value whose quote never closes', 'p[title="a<b]'],
    ['escaped, in a value whose quote never closes', 'p[title="a\\<b]'],
    ['after a form feed, which ends a quoted value as a line break does', 'p[title="a\f<b"]']
  ])('%s: refused', (_, selector) => {
    expect(isSelectorSafe(selector)).toBe(false);
  });

  // In a comment or an unquoted url(), a quote opens no quoted value for the browser,
  // so the "<" after it is bare. Neither the Element picker nor a selector written by hand needs either:
  // a selector holding one is refused, whatever it holds
  it.each([
    ['a quote in comments around a tag', 'p/*"*/<img src=x>/*"*/'],
    ['a single quote in comments around a tag', "p/*'*/<b>/*'*/"],
    ['a quote in comments after a quoted value', 'p[title="x"]/*"*/<b/*"*/'],
    ['a quote in an unquoted url()', 'p url(a")<img src=x>"'],
    ['a comment alone', 'div /* the composer */ textarea'],
    ['url() in capitals', 'p URL(a")<b>"'],
    ['url() spelled with an escape, which the browser reads as url()', 'p u\\rl(a")<b>"'],
    ['url() spelled with a hex escape', 'p \\75 rl(a")<b>"']
  ])('a comment or url(): refused, %s', (_, selector) => {
    expect(isSelectorSafe(selector)).toBe(false);
  });

  it('the other checks are unchanged: a "<" in a quoted value does not let a script through', () => {
    expect(isSelectorSafe('a[href="javascript:alert(\'<x>\')"]')).toBe(false);
    expect(isSelectorSafe('div[title="<x>"][onclick=run()]')).toBe(false);
    expect(isSelectorSafe('p[title="<x>"]`')).toBe(false);
    expect(isSelectorSafe(`p[title="<${'x'.repeat(300)}>"]`)).toBe(false);
  });
});

/**
 * Each of UNSAFE_SELECTOR_PATTERNS, in a selector that none of the other checks refuses: a configuration
 * code leaves out a selector that names an attribute's value a pick does not keep before it checks it
 * (My-Prompt-Manager-je37), so `a[href="vbscript:run"]` no longer reaches these patterns from a code,
 * and only a test of isSelectorSafe itself shows that each one still refuses. `url(` holding
 * `javascript:` is refused by the `javascript:` pattern and by the check of `url(` as well: no selector
 * is refused by that pattern alone.
 */
describe('isSelectorSafe: each unsafe pattern', () => {
  it.each([
    ['javascript:', 'a.javascript:hover'],
    ['vbscript:', 'a.vbscript:hover'],
    ['expression(', 'div:not(.expression(1))'],
    ['behaviour:', 'p.behaviour:hover'],
    ['url( holding javascript:', 'p.x url(javascript:y)'],
    ['a backtick', 'p.x`y`'],
    ['an on…= handler', 'div.onclick=run']
  ])('%s: refused', (_, selector) => {
    expect(isSelectorSafe(selector)).toBe(false);
  });

  it('the same selectors without the unsafe text: taken', () => {
    for (const selector of ['a.javascript-link:hover', 'a.vbscript-link:hover', 'div:not(.expression)', 'p.behaviour-x:hover', 'p.x', 'div.onclick']) {
      expect(isSelectorSafe(selector), selector).toBe(true);
    }
  });
});
