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
    ['opening "<!--", which the browser reads as a token of its own', 'div<!--p'],
    ['after a quoted value', 'p[title="x"]<b'],
    ['after an escaped backslash, which escapes nothing more', 'p\\\\<b'],
    ['in a value whose quote never closes', 'p[title="a<b]'],
    ['escaped, in a value whose quote never closes', 'p[title="a\\<b]'],
    ['after a form feed, which ends a quoted value as a line break does', 'p[title="a\f<b"]']
  ])('%s: refused', (_, selector) => {
    expect(isSelectorSafe(selector)).toBe(false);
  });

  // In a comment or an unquoted url(), a quote opens no quoted value for the browser, so the "<" after
  // it is bare: the four bypasses review round 1 of My-Prompt-Manager-13zv found, and url() spelled
  // otherwise. The selector is read as the browser's CSS tokens, comments and urls included
  // (My-Prompt-Manager-b9sb)
  it.each([
    ['a quote in comments around a tag', 'p/*"*/<img src=x>/*"*/'],
    ['a single quote in comments around a tag', "p/*'*/<b>/*'*/"],
    ['a quote in comments after a quoted value', 'p[title="x"]/*"*/<b/*"*/'],
    ['a quote in an unquoted url()', 'p url(a")<img src=x>"'],
    ['url() in capitals', 'p URL(a")<b>"'],
    ['url() spelled with an escape, which the browser reads as url()', 'p u\\rl(a")<b>"'],
    ['url() spelled with a hex escape', 'p \\75 rl(a")<b>"']
  ])('after a comment or a url(), as the browser reads them: refused, %s', (_, selector) => {
    expect(isSelectorSafe(selector)).toBe(false);
  });

  // A "<" inside a quoted value, a url() or a comment that the end of the selector closes, rather than
  // its own end, or inside one the browser reads as broken (a line break ends the quoted value, a quote
  // spoils the url): only the browser's recovery from the error keeps it out of markup
  it.each([
    ['in a comment that never closes', 'p /* <b'],
    ['in a url() that never closes', 'p url(<b'],
    ['in a url() a quote spoils', 'p url(a"<b>")'],
    ['in a quoted value a form feed ends, taken before', 'p[title="a<\fb"]']
  ])('%s: refused', (_, selector) => {
    expect(isSelectorSafe(selector)).toBe(false);
  });

  // A comment or a url() whose "<" is a character of it, as the browser reads it: the comment is no
  // markup, and a url() is no selector at all (the browser refuses one in a selector)
  it.each([
    ['in a comment', 'main /* <b> */ textarea'],
    ['in a url()', 'p url(<b>)']
  ])('%s: taken', (_, selector) => {
    expect(isSelectorSafe(selector)).toBe(true);
  });

  it('the other checks are unchanged: a "<" in a quoted value does not let a script through', () => {
    expect(isSelectorSafe('a[href="javascript:alert(\'<x>\')"]')).toBe(false);
    expect(isSelectorSafe('div[title="<x>"][onclick=run()]')).toBe(false);
    expect(isSelectorSafe('p[title="<x>"]`')).toBe(false);
    expect(isSelectorSafe(`p[title="<${'x'.repeat(300)}>"]`)).toBe(false);
  });
});

/**
 * Each script pattern and an event handler, in a class, a pseudo-class or a url(), where a configuration
 * code keeps the selector: it leaves out one that names an attribute's value a pick does not keep before
 * this check reads it (My-Prompt-Manager-je37), so `a[href="vbscript:run"]` never reaches these patterns
 * from a code, and these do.
 */
describe('isSelectorSafe: each script pattern, in a selector a configuration code keeps', () => {
  it.each([
    ['javascript:', 'a.javascript:hover'],
    ['vbscript:', 'a.vbscript:hover'],
    ['expression(', 'div:not(.expression(1))'],
    ['behaviour:', 'p.behaviour:hover'],
    ['javascript: in a url()', 'p.x url(javascript:y)'],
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

/**
 * Selectors the Element picker wrote before My-Prompt-Manager-je37, and Custom sites still hold, refused
 * before My-Prompt-Manager-b9sb (but the comment, which only a user types): My-Prompt-Manager-13zv
 * refused "/*" and "url(" anywhere, inside a quoted value or an escaped id too, so the site's
 * configuration code could not be exported, and a code of it from an earlier Release was refused at
 * import; and the pattern of an event handler, on…=, which every Release had, matched "ontent=" inside
 * data-content=, and "onversation=" inside a value. The browser reads no comment, no url(), no script and
 * no event handler in any of them, and finds the element by it. An id is read as typed for script: the
 * picker escaped its punctuation (`#javascript\:void\(0\)`), and an id names an element, never runs. A
 * pick still writes `[data-component="composer"]`, whose name holds "onent=".
 */
describe('isSelectorSafe: what the Element picker writes, or wrote before My-Prompt-Manager-je37', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it.each([
    ['a quoted value holding "/*"', 'textarea[data-placeholder="/api/*"]', '<textarea data-placeholder="/api/*" data-target></textarea>'],
    ['a quoted value holding "url("', 'textarea[data-placeholder="url(x)"]', '<textarea data-placeholder="url(x)" data-target></textarea>'],
    ['an id holding "url(", escaped as the Element picker did before My-Prompt-Manager-je37', '#curl\\(1\\)', '<div id="curl(1)" data-target></div>'],
    ['an attribute named data-content', 'div[data-content="composer"]', '<div data-content="composer" data-target></div>'],
    ['an attribute named data-component', 'div[data-component="composer"]', '<div data-component="composer" data-target></div>'],
    ['an attribute named data-control', 'div[data-control="chat"]', '<div data-control="chat" data-target></div>'],
    ['an attribute named aria-controls', 'div[aria-controls="composer"]', '<div aria-controls="composer" data-target></div>'],
    ['a comment between two compound selectors', 'main /* the composer */ textarea', '<main><textarea data-target></textarea></main>'],
    ['an id holding "javascript:"', '#javascript\\:void\\(0\\)', '<a id="javascript:void(0)" data-target></a>'],
    ['an id holding "vbscript:"', '#vbscript\\:main', '<a id="vbscript:main" data-target></a>'],
    ['an id holding "expression("', '#expression\\(x\\)', '<div id="expression(x)" data-target></div>'],
    ['an id holding "behaviour:"', '#behaviour\\:x', '<div id="behaviour:x" data-target></div>'],
    ['a value holding "onversation=", with no "<"', 'div[data-href="/c?conversation=1"]', '<div data-href="/c?conversation=1" data-target></div>'],
    ['a value holding "onth=", with no "<"', 'div[data-q="month=12"]', '<div data-q="month=12" data-target></div>'],
    [
      'a placeholder holding "behavior:"',
      'textarea[data-placeholder="Expected behavior: it works"]',
      '<textarea data-placeholder="Expected behavior: it works" data-target></textarea>'
    ],
    [
      'a placeholder holding "behaviour:"',
      'textarea[data-placeholder="Expected behaviour: it works"]',
      '<textarea data-placeholder="Expected behaviour: it works" data-target></textarea>'
    ]
  ])('%s: taken, and the browser finds the element by it', (_, selector, page) => {
    document.body.innerHTML = page;

    expect(isSelectorSafe(selector)).toBe(true);
    expect(document.querySelector(selector)).toBe(document.querySelector('[data-target]'));
  });
});

/**
 * The script patterns, matched where the browser reads them (My-Prompt-Manager-b9sb): a scheme or
 * expression() in the text as typed or as the browser reads it, escapes read, comments left out, and a
 * tab or a line break an escape writes left out too, as the browser's URL parser drops them; an id as
 * typed; behavior: (behaviour: too) the same way, but outside a quoted value only. An event handler as
 * the name of an attribute compared with a value, or as text after a "<": in the selector as typed, or
 * inside a quoted value, a value not quoted, a url() or a comment as the browser reads it. That is
 * markup, which no selector needs.
 */
describe('isSelectorSafe: script patterns', () => {
  it.each([
    ['an event handler compared with a value', 'div[onclick=run()]'],
    ['an event handler in capitals, quoted', 'div[ONCLICK="run()"]'],
    ['an event handler with spaces around its "="', 'div[onclick = run]'],
    ['an event handler outside brackets', 'div onclick=run'],
    ['an event handler compared by a word', 'div[onclick~=run]'],
    ['an event handler compared by a prefix', 'div[onclick^=run]'],
    ['an event handler in a namespace', 'div[xlink|onclick=run]'],
    ['an event handler spelled with an escape, which the browser reads as onclick', 'div[o\\6e click=run]'],
    ['an event handler and its "=" around a comment', 'div[onclick/**/=run]'],
    ['an event handler after a "<" in a quoted value', 'div[title="<img src=x onerror=alert(1)>"]'],
    ['an event handler after a "<" in a data value', 'div[data-x="<img onerror=alert(1)>"]'],
    ['an event handler after a "<" spelled with an escape', 'div[title="\\3c img src=x onerror=alert(1)>"]'],
    ['an event handler after a "<" in a value not quoted, its spaces escaped', 'div[title=\\<img\\ src\\=x\\ onerror\\=alert\\(1\\)\\>]'],
    ['an event handler after a "<" in a comment', 'div /* <b onclick=run> */'],
    ['an event handler in a comment after a "<" in a quoted value', '[title="<details "] /* open ontoggle=alert(1) */ > p'],
    ['an event handler in a comment after a "<" in a value in single quotes', "[title='<img src=x '] /* onerror=alert(1) */ > p"],
    ['an event handler in a comment after a "<" escaped in an id', '#x\\<details /* open ontoggle=alert(1) */ > p'],
    ['a scheme in a quoted value', 'a[href="javascript:alert(1)"]'],
    ['a scheme in a value not quoted', 'a[href=javascript\\:alert\\(1\\)]'],
    ['a scheme in a comment, as typed', 'div /* javascript:alert(1) */'],
    ['a scheme spelled with a hex escape in a quoted value, which the browser reads as javascript:', 'a[href="java\\73 cript:alert(1)"]'],
    ['a scheme split by an escaped tab, which the URL parser drops', 'a[href="java\\9 script:alert(1)"]'],
    ['a scheme split by an escaped line feed', 'a[href="java\\a script:alert(1)"]'],
    ['a scheme split by an escaped carriage return', 'a[href="java\\d script:alert(1)"]'],
    ['a scheme in a url()', 'p url(javascript:alert(1))'],
    ['a scheme spelled with an escape in a url()', 'p url(java\\73 cript:alert(1))'],
    ['a scheme in a quoted url()', 'p url("vbscript:run")'],
    ['expression() split by a comment', 'div[style=x] expression/**/(1)'],
    ['expression() as a name spelled with an escape', 'div \\65 xpression(1)'],
    ['behavior:, as Internet Explorer spells it, outside a quoted value', 'div behavior: url(a.htc)'],
    ['behaviour: outside a quoted value', 'div[style="x"] behaviour:url(a.htc)'],
    ['behavior: in a value not quoted, its colon escaped', 'div[style=behavior\\:url\\(a\\.htc\\)]'],
    ['behavior: in a comment, as typed', 'div /* behavior: url(a.htc) */'],
    ['a backtick spelled with an escape, outside an id', 'div[title="a\\60 b"]']
  ])('%s: refused', (_, selector) => {
    expect(isSelectorSafe(selector)).toBe(false);
  });

  it.each([
    ['a name that only holds "on"', 'div[data-on="x"]'],
    ['an event handler with no value to compare', 'div[onclick]'],
    ['a value that holds "on" before no "="', 'div[data-x="content"]'],
    ['an event handler in a value with no "<"', 'div[data-x="onclick=run"]'],
    ['an event handler in a comment with no "<"', 'div /* onclick=run */'],
    ['an id holding "onclick=", as the Element picker escaped it before My-Prompt-Manager-je37', '#onclick\\=run'],
    ['an id holding markup with an event handler, escaped: an id names an element', '#\\<b\\ onclick\\=run\\>'],
    ['an id holding a script word spelled with hex escapes, read as typed', '#\\6a avascript\\3a x'],
    ['an id holding a backtick spelled with a hex escape, read as typed', '#a\\60 b'],
    ['behavior: in a quoted value, which only matches an attribute\'s text: no browser reads it as CSS there', 'div[style="behavior: url(a.htc)"]']
  ])('%s: taken', (_, selector) => {
    expect(isSelectorSafe(selector)).toBe(true);
  });
});
