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
 * A "<" in a selector (My-Prompt-Manager-13zv). The Element picker writes one inside a quoted attribute
 * value (`[data-placeholder="Ask <anything>"]`) or escaped in an id (`#a\<b`): a character of the value,
 * as the browser reads it. Anywhere else a selector has none, so a "<" there is markup, refused.
 */
describe('isSelectorSafe: a "<" in a selector', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it.each([
    ['escaped, as the Element picker escapes an id', '#a\\<b', '<div id="a&lt;b"></div>'],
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
