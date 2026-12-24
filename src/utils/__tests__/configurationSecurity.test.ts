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
    ['behaviour:', 'p behaviour:x'],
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
 *
 * Refused after My-Prompt-Manager-b9sb (My-Prompt-Manager-t917): a path through a custom element whose name
 * ends in "behavior", which the picker writes with a pseudo-class when the element has siblings of its
 * name, read as the behavior: property; and a placeholder holding a "<" then "month=", read as an event
 * handler. Release 2.0.1 took those paths, but for one spelled "behaviour", and refused the placeholder
 * for its "<".
 *
 * Refused by every Release up to My-Prompt-Manager-e4wq: a script word in the value of a label or a data-
 * attribute, which a selector only compares with the page's, and a placeholder can ask about JavaScript; and
 * one at the end of a custom element's tag (`x-javascript`), in such a path. The picker writes a data-
 * attribute and the path; a `placeholder`, an `aria-label`, or a class before one, is a user's or a
 * configuration code's. Release 2.0.1 took a class holding "url(" before a label holding "behavior:".
 */
describe('isSelectorSafe: what the Element picker writes, or wrote before My-Prompt-Manager-je37, and a label', () => {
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
    ],
    [
      'a path through the second of two custom elements whose name ends in "behavior"',
      'x-behavior:nth-of-type(2) > textarea',
      '<x-behavior></x-behavior><x-behavior><textarea data-target></textarea></x-behavior>'
    ],
    [
      'a longer path through such a custom element',
      'main > chat-behavior:nth-of-type(2) > div > textarea',
      '<main><chat-behavior><p></p></chat-behavior><chat-behavior><div><textarea data-target></textarea></div></chat-behavior></main>'
    ],
    ['such a custom element, the second child of its parent', 'my-behavior:nth-child(2)', '<p></p><my-behavior data-target></my-behavior>'],
    [
      'a path through an element named behavior, then a pseudo-class',
      'behavior:nth-of-type(2) > textarea',
      '<behavior></behavior><behavior><textarea data-target></textarea></behavior>'
    ],
    [
      'a placeholder holding a "<" then "month=", where "on" starts no name',
      'textarea[data-placeholder="Use < 1 and month=12"]',
      '<textarea data-placeholder="Use &lt; 1 and month=12" data-target></textarea>'
    ],
    [
      'a placeholder holding "JavaScript:"',
      'textarea[placeholder="Ask about JavaScript: closures"]',
      '<textarea placeholder="Ask about JavaScript: closures" data-target></textarea>'
    ],
    ['a placeholder holding "expression ("', '[placeholder="Type an expression (2+2)"]', '<input placeholder="Type an expression (2+2)" data-target>'],
    ['a label holding "VBScript:"', 'textarea[aria-label="VBScript: a macro"]', '<textarea aria-label="VBScript: a macro" data-target></textarea>'],
    ['a placeholder holding a backtick', 'textarea[placeholder="Ask about `code`"]', '<textarea placeholder="Ask about `code`" data-target></textarea>'],
    ['a data value holding "javascript:"', 'a[data-href="javascript:void(0)"]', '<a data-href="javascript:void(0)" data-target></a>'],
    [
      'a data value holding a "<" and "javascript:"',
      'textarea[data-placeholder="<url> or javascript: code"]',
      '<textarea data-placeholder="&lt;url&gt; or javascript: code" data-target></textarea>'
    ],
    [
      'a class holding "url(", escaped, before a placeholder holding "behavior:"',
      '.x-\\[url\\(\\/a\\.png\\)\\] [placeholder="Expected behavior: it works"]',
      '<div class="x-[url(/a.png)]"><textarea placeholder="Expected behavior: it works" data-target></textarea></div>'
    ],
    [
      'a class that starts with "url(", escaped, before a placeholder holding "JavaScript:"',
      '.url\\(1\\) [placeholder="Ask about JavaScript: closures"]',
      '<div class="url(1)"><textarea placeholder="Ask about JavaScript: closures" data-target></textarea></div>'
    ],
    [
      'a path through the second of two custom elements whose name ends in "javascript"',
      'x-javascript:nth-of-type(2) > textarea',
      '<x-javascript></x-javascript><x-javascript><textarea data-target></textarea></x-javascript>'
    ],
    [
      'a longer path through one whose name ends in "vbscript"',
      'main > chat-vbscript:nth-of-type(2) > div > textarea',
      '<main><chat-vbscript><p></p></chat-vbscript><chat-vbscript><div><textarea data-target></textarea></div></chat-vbscript></main>'
    ],
    ['an id that ends with U+00A0, part of the id', '#curl\\(1\\)\u00A0', '<div id="curl(1)\u00A0" data-target></div><div id="curl(1)"></div>']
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
 * typed. Not in the quoted value of a label or a data- attribute, typed with no escape
 * (My-Prompt-Manager-e4wq): the browser compares it with the page's, and runs nothing; nor at the end of a
 * longer tag before a pseudo-class, as the Element picker writes a custom element in a path. behavior:
 * (behaviour: too) outside a quoted value only, as a whole name, not before a
 * pseudo-class the browser knows (My-Prompt-Manager-t917): as typed, or as the browser reads it, escapes
 * read and a comment read as nothing and as a space. An event handler as the name of an attribute
 * compared with a value, or as text after a "<", "on" starting a name: in the selector as typed, or inside
 * a quoted value, a value not quoted, a url() or a comment as the browser reads it. That is markup, which
 * no selector needs.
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
    // My-Prompt-Manager-e4wq: in a label's or a data- attribute's quoted value a script word is text, but only
    // typed with no escape, closed, alone between its brackets, in no selector that holds a declaration's
    // text, where Internet Explorer could read the quotes otherwise; and in no other attribute
    ['a scheme in a quoted title', '[title="javascript:alert(1)"]'],
    ['a scheme in a quoted src', 'img[src="javascript:alert(1)"]'],
    ['expression() in a quoted style', 'div[style="width: expression(1)"]'],
    ['a scheme in a label, spelled with a hex escape', 'a[aria-label="java\\73 cript:alert(1)"]'],
    ['a scheme in a placeholder, its colon spelled with an escape', 'textarea[placeholder="javascript\\3a alert(1)"]'],
    ['a scheme in a placeholder whose quote never closes', 'textarea[placeholder="javascript:alert(1)'],
    ['a scheme in a placeholder not quoted', 'textarea[placeholder=javascript\\:x]'],
    ['a scheme after a placeholder that holds one', 'textarea[placeholder="JavaScript: x"] javascript:y'],
    ['a backtick after a placeholder that holds one', 'textarea[placeholder="`x`"]`'],
    ['a scheme in a quoted value that no attribute is compared with', 'p:not("javascript:x")'],
    ['a scheme in a quoted value that follows a comment', 'a[placeholder=/**/"javascript:x"]'],
    ['a scheme in a quoted value after a label\'s name and no "="', '[placeholder,"javascript:x"]'],
    ['a scheme in a quoted value after a label\'s name, in no brackets', 'placeholder="javascript:x"]'],
    ['a scheme in a placeholder whose bracket never closes', '[placeholder="javascript:x"'],
    ['a scheme in an attribute whose name only ends as a label\'s', 'a[x-placeholder="javascript:x"]'],
    ['a scheme in an attribute whose name is spelled with an escape', 'a[\\70 laceholder="javascript:x"]'],
    ['a scheme in a data value after a broken url, whose quotes CSS 2.1 pairs otherwise', 'url(a "x)" [data-x="y);z:url(javascript:alert(1))"]'],
    ['a scheme in a data value, in a block', 'div{x:url(a.htc)}[data-x="javascript:y"]'],
    ['a scheme in a data value after U+0085, part of no name in CSS 2.1, then a url', ':\u0085url(a "x)" [data-x="y);z:url(javascript:alert(1))"]'],
    // but at the end of a longer tag, typed with no escape, before a pseudo-class the browser knows, in a
    // selector that holds no declaration's text: a custom element the Element picker names in a path
    ['a scheme as a tag, before a pseudo-class', 'javascript:nth-of-type(2) > textarea'],
    ['a scheme as a tag, further on', 'main > vbscript:hover'],
    ['a scheme at the end of a longer tag, before no pseudo-class', 'x-javascript:y'],
    ['a scheme at the end of a longer tag, before the name of a pseudo-class as a function', 'x-javascript:hover(1)'],
    ['a scheme at the end of a longer tag, a space before its colon', 'x-javascript :hover'],
    ['a scheme at the end of a longer tag, a comment before its colon', 'x-javascript/**/:hover'],
    ['a scheme at the end of a longer tag, split by a comment', 'x-java/**/script:hover'],
    ['a scheme after a comment that splits a longer tag', 'x-/**/javascript:hover'],
    ['a scheme at the end of a longer name after a comment that splits it', 'x/**/y-javascript:hover'],
    ['a scheme at the end of a longer tag, spelled with an escape', 'x-java\\73 cript:hover'],
    ['a scheme after an escaped space in a tag', 'x\\20 javascript:hover'],
    ['a scheme at the end of a longer tag that holds another, spelled with an escape', 'x-vbscript-java\\73 cript:hover'],
    ['a scheme after U+0085, part of no name in CSS 2.1', 'x\u0085javascript:hover'],
    ['a scheme at the end of a longer class', '.x-javascript:hover'],
    ['a scheme at the end of a longer id', '#x-javascript:hover'],
    ['a scheme at the end of the name of a pseudo-class', 'p:x-javascript:hover'],
    ['a scheme at the end of a longer tag, before a pseudo-class, then a url', 'x-javascript:hover url(a.htc)'],
    ['a scheme at the end of a longer tag, before a pseudo-class, in a block', 'div{x-javascript:hover}'],
    ['a scheme after a longer tag that ends in one', 'x-javascript:hover javascript:y'],
    ['a scheme in a quoted value inside the pseudo-class after a longer tag', 'x-javascript:not([title="javascript:y"])'],
    ['expression() after a longer tag that ends in a scheme', 'x-javascript:hover expression(1)'],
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
    ['a backtick spelled with an escape, outside an id', 'div[title="a\\60 b"]'],
    // My-Prompt-Manager-t917: behavior: is the property wherever no pseudo-class the browser knows follows it
    ['behaviour: spelled with an escape, before a colon that starts no pseudo-class', 'div behaviou\\72:x'],
    ['behaviour: split from its colon by a comment', 'behaviour/**/:'],
    ['behavior: in capitals, a space before its colon', 'div Behavior :url(a.htc)'],
    ['behaviour: as a class, before url()', '.behaviour:url(a.htc)'],
    ['behavior: before url() written as a function', 'div behavior:url("a.htc")'],
    ['behavior: before the name of a pseudo-class written as a function', 'div behavior:hover(1)'],
    ['behavior: before the name of a functional pseudo-class without its "("', 'div behavior:not'],
    ['behavior: before a name the Kelvin sign spells, a "k" only in Unicode\'s lower case', '.behavior:lin\u212A'],
    ['behaviour: after a comment, which ends the name before it', 'a/**/behaviou\\72:url(a.htc)'],
    ['behaviour split by a comment', 'behavi/**/our:url(a.htc)'],
    // and, as My-Prompt-Manager-b9sb refused them, split by a tab or a line feed an escape writes, which the
    // readings leave out as they do for a script word
    ['behavior split by a tab an escape writes', 'div behavio\\9 r:url(a.htc)'],
    ['behavior split by a comment and a tab an escape writes', 'behavi/**/o\\9 r:url(a.htc)'],
    ['behavior split by a line feed an escape writes, after a comment that ends the name before it', 'x/**/behavio\\a r:url(a.htc)'],
    ['an event handler in a value after a "<" in another, its line feed spelled "\\a"', '[title="<details "][data-x="\\aontoggle=1"]'],
    [
      'an event handler in a value after a "<" in another, its line feed spelled with six hex digits',
      '[title="<details "][data-x="\\00000aontoggle=1"]'
    ],
    // As typed, a letter that ends an escape in hex is no letter before "on": the browser reads the escape
    // as another code point, which the check as typed does not read (U+0BEA here)
    ['an event handler in a value after a "<" in another, after an escape in hex ending in a letter', '[title="<details "][data-x="\\beaontoggle=1"]'],
    // The other spellings Internet Explorer read: -ms-behavior:, its own from IE8, and the hacks _behavior:
    // and -behavior: of IE6, in any case or escaped: the property's name, never the end of a longer one
    ['-ms-behavior:, as Internet Explorer 8 spells it, in a block', 'div{-ms-behavior:url(a.htc)}'],
    ['-ms-behavior: after a space', 'div -ms-behavior: url(a.htc)'],
    ['-ms-behavior: in capitals', 'div{-MS-BEHAVIOR:url(a.htc)}'],
    ['-ms-behavior: its "-" spelled with an escape', 'div{\\2d ms-behavior:url(a.htc)}'],
    ['_behavior:, a hack of Internet Explorer 6', 'div{_behavior:url(a.htc)}'],
    ['-behavior:, another hack of it', 'div{-behavior:url(a.htc)}'],
    ['_behavior: as a class, its colon escaped', '._behavior\\:open'],
    ['behavior: after more than one of those first, refused on the safe side', 'div{__behavior:url(a.htc)}'],
    // and behavior: before a pseudo-class in a selector that holds what a declaration holds and no selector
    // does: a url, a brace, a ";" or a "!"
    ['behavior: before a pseudo-class, then a url, in a block', 'div{behavior:link url(a.htc)}'],
    ['behavior: before a pseudo-class, then a url', 'behavior:hover url(a.htc)'],
    ['behavior: before a pseudo-class, then a "," and a url', 'behavior:hover,url(a.htc)'],
    ['behavior: before a pseudo-class, then url() of a quoted value', 'behavior:hover url("a.htc")'],
    ['behavior: before a pseudo-class, then URL() in capitals', 'behavior:hover URL("a.htc")'],
    ['behavior: before a pseudo-class, then url() spelled with an escape', 'behavior:hover u\\72l(a.htc)'],
    ['behavior: before a pseudo-class, then a broken url', 'behavior:hover url(a"b)'],
    ['behavior: before a functional pseudo-class that holds a url', 'behavior:not(url(a.htc))'],
    ['behavior: before a pseudo-class, in a block', 'div{behavior:active}'],
    ['behavior: before a pseudo-class, in a block not closed', 'div{behavior:active'],
    ['behavior: before a pseudo-class, then a ";" and a declaration', 'behavior:hover;x:url(a.htc)'],
    ['behavior: before a pseudo-class, then a ";"', 'behavior:hover;x:y'],
    ['behavior: before a pseudo-class, then !important', 'behavior:hover !important'],
    ['behavior: before a pseudo-class, then a "}"', 'behavior:hover}'],
    // and a url however it is split, read as the behavior: check reads: a comment read as nothing or as a
    // space, a space, an escape, a tab an escape writes; and a "(" or a function where a selector has none
    ['behavior: before a pseudo-class, then a url split from its "(" by a comment', 'behavior:hover url/**/(a.htc)'],
    ['behavior: before a pseudo-class, then a url split by a comment', 'behavior:hover u/**/rl(a.htc)'],
    ['behavior: before a pseudo-class, then a url split by a comment, further on', 'behavior:hover ur/**/l(a.htc)'],
    ['behavior: before a pseudo-class, then a url split by three comments', 'behavior:hover u/**/r/**/l/**/(a.htc)'],
    ['behavior: before a pseudo-class, then a url of IE\'s own split by a comment', 'div behavior:link url/**/(#default#VML)'],
    ['-ms-behavior: before a pseudo-class, then a url split by a comment', '-ms-behavior:hover url/**/(a.htc)'],
    ['_behavior: before a pseudo-class, then a url split by a comment', '_behavior:hover url/**/(a.htc)'],
    ['behavior: before a pseudo-class, then a url split from its "(" by a space', 'behavior:hover url (a.htc)'],
    ['behavior: before a pseudo-class, then a url split from its "(" by a form feed', 'behavior:hover url\f(a.htc)'],
    ['behavior: before a pseudo-class, then a url split from its "(" by an escaped space', 'behavior:hover url\\ (a.htc)'],
    ['behavior: before a pseudo-class, then a url split from its "(" by a tab an escape writes', 'behavior:hover url\\9(a.htc)'],
    ['behavior: before a pseudo-class, then a url spelled with an escape and split by a comment', 'behavior:hover u\\72l/**/(a.htc)'],
    ['behavior: before a pseudo-class, then a url whose "u" is escaped, split by a comment', 'behavior:hover \\75rl/**/(a.htc)'],
    ['behavior: before a pseudo-class, then a url whose "(" is escaped', 'behavior:hover url\\28 a.htc)'],
    ['behavior: before a pseudo-class, then a url split by a comment, its "(" escaped', 'behavior:hover ur/**/l\\28 a.htc)'],
    ['behavior: before a pseudo-class, then a url after a comment that ends a name', 'behavior:hover a/**/url(a.htc)'],
    ['behavior: before a pseudo-class, then a url after a comment that ends a name, split by another', 'behavior:hover a/**/u/**/rl\\28 a.htc)'],
    ['behavior: before a pseudo-class, then a url after a tab an escape writes', 'behavior:hover:a\\9 url(a.htc)'],
    ['behavior: before a pseudo-class, then a url after U+0085, part of no name in CSS 2.1', 'behavior:hover:\u0085url(a.htc)'],
    ['behavior: before a pseudo-class, then url( in capitals after a colon', 'behavior:hover:URL("a.htc")'],
    ['behavior: before a pseudo-class, then url( after a colon, an escaped space before its "("', 'behavior:hover:url\\20(a.htc)'],
    ['behavior: before a pseudo-class, then url( after a colon, split by a tab an escape writes', 'behavior:hover:ur\\9 l(a.htc)'],
    ['behavior: before a functional pseudo-class that holds a url split by a comment', 'behavior:not(url/**/(a.htc))'],
    ['behavior: before a pseudo-class, then a ")" that closes nothing', 'behavior:hover x)'],
    ['behavior: before a functional pseudo-class closed twice', 'behavior:not(p))'],
    ['behavior: before a pseudo-class, then a "(" that opens no function', 'behavior:hover (a.htc)'],
    ['behavior: before a pseudo-class, then a "(" that opens no function and never closes', 'behavior:hover (a.htc'],
    ['behavior: before a pseudo-class, then a function that follows no colon', 'behavior:hover x(a.htc)'],
    // and on each text the behavior: check reads: behavior: split by a comment, which only the reading with
    // a comment as nothing joins, behaviour: after a comment, which only the one with a comment as a space
    // ends a name before, and behavior: as typed after an escape, which reads as a longer name (abehavior:)
    ['behavior split by a comment, before a pseudo-class, then a url', 'behavi/**/or:hover url(a.htc)'],
    ['behaviour: after a comment, before a pseudo-class, then a url', 'a/**/behaviou\\72:hover url(a.htc)'],
    ['behavior: as typed after an escape, before a pseudo-class, then a url', '\\61 behavior:hover url(a.htc)'],
    // My-Prompt-Manager-g0sm: what CSS 2.1, which Internet Explorer read, reads otherwise than Chromium. A
    // quote inside a url Chromium reads as broken opens a quoted value, so the next one closes it, where
    // Chromium reads that one as opening another
    ['behavior: after a broken url, in what only Chromium reads as a quoted value', 'url(a "x)" );behavior:url(c.htc)'],
    ['_behavior: after a broken url, in what only Chromium reads as a quoted value', 'url(a "x)" );_behavior:url(c.htc)'],
    ['behavior: in single quotes after a broken url', "url(a 'x)' );behavior:url(c.htc)"],
    ['behavior: in a quoted value after a broken url that only CSS 2.1 reads, its name after U+0085', ':\u0085url(a "x)" );behavior:url(c.htc)'],
    ['behavior: after a broken url, spelled with an escape, a comment before its colon', 'url(a "x)" );\\62 ehavior/* " */:url(c.htc)'],
    ['behavior: after a broken url and a quoted "/*", a comment for Chromium', 'url(a "x)" );x:"/*";behavior/**/:url(c.htc)'],
    ['behavior: inside what Chromium reads as the broken url', 'url(a b;behavior/**/:url(c.htc))'],
    ['behavior: spelled with an escape, after a quoted value', 'url("a"\\62 ehavior:x'],
    ['behavior: in a quoted value, after a block', 'div{x:y}[title="behavior:url(a.htc)"]'],
    // U+0080 to U+009F are part of no name in CSS 2.1, so behavior: after one is the property's name whole
    ['behavior: after U+0085', 'div \u0085behavior:url(a.htc)'],
    ['behavior: after U+0085, in a block', 'div{\u0085behavior:url(a.htc)}'],
    ['-ms-behavior: after U+009F, in a block', 'div{\u009F-ms-behavior:url(a.htc)}'],
    // An id, its escapes read, as any other name is; its colon escaped is its own (`#behaviour\:x`, taken)
    ['-ms-behavior: in an id, its first "-" escaped', '#\\2d ms-behavior:url(a.htc)'],
    ['-ms-behavior: in an id, its "m" escaped', '#-\\6d s-behavior:url(a.htc)'],
    ['_behavior: in an id, its "_" escaped with six hex digits', '#\\00005fbehavior:url(a.htc)'],
    // A comment that ends the name before it, then one inside the property's name: neither a comment read as
    // nothing nor one read as a space shows both
    ['behaviour: split by a comment, after another that ends a name', 'div a/**/behavi/**/our:url(a.htc)'],
    ['-ms-behavior: split by comments, after another that ends a name', 'div a/**/-m/**/s-/**/behavi/**/or/**/:url(a.htc)'],
    ['_behavior: split by a comment, after another that ends a name', 'div a/**/_/**/behavior:url(a.htc)'],
    ['behavior: split by a comment, after another that ends a name, before a pseudo-class, then a url', 'a/**/behavi/**/or:hover url(a.htc)'],
    ['behavior: before a pseudo-class, then a comment and a function', 'behavior:hover/**/x(a.htc)'],
    ['behavior split by a comment, after an id whose name ends in an escape in hex', '#\\behavi/**/or:url(a.htc)']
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
    ['behavior: in a quoted value, which only matches an attribute\'s text: no browser reads it as CSS there', 'div[style="behavior: url(a.htc)"]'],
    ['behavior: in a quoted value a form feed breaks', 'p[title="Expected behavior:\fit works"]'],
    // My-Prompt-Manager-t917: a name and a pseudo-class are a selector, not the property
    ['behavior: as a class, before a pseudo-class', '.behavior:hover'],
    ['behaviour: before a pseudo-class, both in capitals', '.BEHAVIOUR:Focus-Within'],
    ['behavior: before a functional pseudo-class', 'div behavior:not(p)'],
    ['behavior: before a pseudo-class spelled with an escape, read as the browser reads it', '.behavior:\\68 over'],
    ['behavior: before a pseudo-class, a url in a quoted value: text an attribute is compared with', 'behavior:hover[data-x="url(a.htc)"]'],
    ['behavior: before a pseudo-class, a url in a comment', 'behavior:hover /* url(a.htc) */'],
    ['behavior: before a pseudo-class, after an id holding "url(" escaped, as the Element picker writes it', '#curl\\(1\\) behavior:hover'],
    ['behavior: before a functional pseudo-class inside another', 'behavior:not(:is(p)) > textarea'],
    // and "url(" at the end of a longer name, a class's or a value's, which the browser reads as no url
    ['behavior: before a pseudo-class, then a class whose name ends with "url(", escaped', '.behavior:hover .curl\\(1\\)'],
    ['behavior: before a pseudo-class, then a value not quoted that ends with "url(", escaped', '.behavior:hover [data-x=curl\\(1\\)]'],
    ['behavior: before a pseudo-class, then a class with "url(" after a "-"', '.behavior:hover .my-url\\(1\\)'],
    ['behavior: before a pseudo-class, then a class with "url(" after a digit', '.behavior:hover .v2url\\(1\\)'],
    ['behavior: before a pseudo-class, then a class with "url(" after a code point from U+00A0 on', '.behavior:hover .\u00A0url\\(1\\)'],
    // nor is "url(" where a name starts, its "(" escaped: a part of the name, for CSS 2.1 too, which opens nothing
    ['behavior: before a pseudo-class, then a class that starts with "url(", escaped', '.behavior:hover .url\\(1\\)'],
    ['behavior: before a pseudo-class, then an id that starts with "url(", escaped', '.behavior:hover #url\\28 1\\29'],
    ['behavior: before a pseudo-class, then a value not quoted that starts with "url(", escaped', '.behavior:hover [data-x=url\\(1\\)]'],
    ['behavior: before a pseudo-class, then a class with "url(" after a "[", both escaped', '.behavior:hover .x-\\[url\\(1\\)\\]'],
    ['behavior: before a pseudo-class, then a class with "url", a space and "(", escaped', '.behavior:hover .url\\ \\(1\\)'],
    // and a script word at the end of a longer tag, before a pseudo-class, is that tag's
    ['a scheme at the end of a longer tag in capitals', 'X-JavaScript:Nth-Of-Type(2)'],
    ['a scheme at the end of a longer tag, after a ","', 'textarea,x-javascript:hover'],
    ['a scheme at the end of a longer tag, after a combinator with no space', 'main>x-javascript:hover+my-vbscript:hover~a-javascript:empty'],
    ['a scheme at the end of a longer tag, inside a functional pseudo-class', 'main:not(x-javascript:first-child)'],
    // and behavior: at the end of a longer name is no property: a class holding a colon, escaped
    ['behavior: after "-"', '.chat-behavior\\:open'],
    ['behavior: after a letter', '.chatbehavior\\:open'],
    ['behavior: after a digit', '.v2behavior\\:open'],
    ['behavior: after a letter and "_"', '.x_behavior\\:open'],
    ['-ms-behavior: after a letter', '.x-ms-behavior\\:open'],
    ['-behavior: after a digit', '.v2-behavior\\:open'],
    ['behavior: after a code point from U+00A0 on', '.\u00A0behavior\\:open'],
    ['behavior: after a letter with an accent', '.ébehavior\\:open'],
    ['behavior: after a letter and a tab an escape writes, part of the name', '.x\\9 behavior\\:open'],
    // My-Prompt-Manager-g0sm: an id read with its escapes, whose colon is its own
    ['an id holding "behaviour:", spelled with an escape', '#\\62 ehaviour\\:x'],
    ['an id holding "-ms-behavior:", spelled with an escape', '#\\2d ms-behavior\\3a x'],
    ['an escape past the last code point, in a selector that holds a url', 'p.x url(\\ffffff)'],
    ['an id named -ms-behavior, spelled with an escape, before a pseudo-class', '#\\2d ms-behavior:hover'],
    ['a comment inside a name that only holds "behavior"', 'chat-behavi/**/or:hover'],
    ['a form feed, a space for the browser, between "behav" and "ior"', 'behav\fior:before']
  ])('%s: taken', (_, selector) => {
    expect(isSelectorSafe(selector)).toBe(true);
  });
});
