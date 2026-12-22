/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest';

import { tokenizeCss } from '../cssTokenizer';

/**
 * The tokens of `text`, each as its type, then its value and a dimension's unit in brackets when it has
 * them, then "…" when the end of the text ended it
 */
const read = (text: string): string[] =>
  tokenizeCss(text).map(({ type, value, unit, unclosed }) => {
    const held = [value, unit].filter((part) => part !== '').join(' ');
    return `${type}${held === '' ? '' : `(${held})`}${unclosed ? '…' : ''}`;
  });

/**
 * CSS Syntax Module Level 3, section 4 (https://www.w3.org/TR/css-syntax-3/#tokenization), as Chromium
 * reads it (My-Prompt-Manager-b9sb). Chromium itself checks the tokenizer where it matters to
 * isSelectorSafe, where a "<" is a token of its own and where a url() ends:
 * tests/e2e/storage/custom-site-selector.spec.ts.
 */
describe('tokenizeCss', () => {
  it.each([
    ['a "<" between two names', 'a<b', ['ident(a)', 'delim(<)', 'ident(b)']],
    ['"<!--"', 'p<!--b', ['ident(p)', 'CDO', 'ident(b)']],
    ['"<!-" short of a CDO', '<!-', ['delim(<)', 'delim(!)', 'delim(-)']],
    ['"-->"', 'p --> p-->', ['ident(p)', 'whitespace', 'CDC', 'whitespace', 'ident(p--)', 'delim(>)']],
    ['a "<" escaped', '#a\\<b', ['hash(a<b)']],
    ['a "<" as a hex escape, the space after it read as its end', 'p\\3c b', ['ident(p<b)']],
    ['a hex escape with a second space after it', 'p\\3c  b', ['ident(p<)', 'whitespace', 'ident(b)']]
  ])('a "<": %s', (_, text, tokens) => {
    expect(read(text)).toEqual(tokens);
  });

  it.each([
    ['six hex digits at most', '\\0000411', ['ident(A1)']],
    ['zero', '\\0 a', ['ident(�a)']],
    ['a surrogate', '\\d800 a', ['ident(�a)']],
    ['past U+10FFFF', '\\110000 a', ['ident(�a)']],
    ['the end of the text', 'p\\', ['ident(p�)']],
    ['a quote, outside a quoted value', 'p\\"<b', ['ident(p")', 'delim(<)', 'ident(b)']],
    ['a backslash, which escapes nothing more', 'p\\\\<b', ['ident(p\\)', 'delim(<)', 'ident(b)']],
    ['a line break, which is no escape: a form feed', 'p\\\fb', ['ident(p)', 'delim(\\)', 'whitespace', 'ident(b)']]
  ])('an escape: %s', (_, text, tokens) => {
    expect(read(text)).toEqual(tokens);
  });

  it.each([
    ['ended by its own quote', '"a<b"', ['string(a<b)']],
    ['holding the other quote', `'a"<b'`, ['string(a"<b)']],
    ['holding its own quote escaped', '"a\\"<b"', ['string(a"<b)']],
    ['a backslash escaped before its quote', '"a\\\\"<b', ['string(a\\)', 'delim(<)', 'ident(b)']],
    ['an escaped line break, which continues it', '"a\\\fb"', ['string(ab)']],
    ['broken by a line break, which stays for the next token', '"a<\fb"', ['bad-string(a<)', 'whitespace', 'ident(b)', 'string…']],
    ['a carriage return and a line feed, read as one line break', '"a\r\nb"', ['bad-string(a)', 'whitespace', 'ident(b)', 'string…']],
    ['the end of the text before its quote', 'p[title="a<b]', ['ident(p)', '[', 'ident(title)', 'delim(=)', 'string(a<b])…']],
    ['a backslash at the end of the text', '"a\\', ['string(a)…']]
  ])('a quoted value: %s', (_, text, tokens) => {
    expect(read(text)).toEqual(tokens);
  });

  it.each([
    ['between two names, holding a quote', 'a/*"*/b', ['ident(a)', 'comment', 'ident(b)']],
    ['holding "<"', 'a /* <b> */ b', ['ident(a)', 'whitespace', 'comment', 'whitespace', 'ident(b)']],
    ['the end of the text before its "*/"', 'a /* "<b', ['ident(a)', 'whitespace', 'comment…']],
    ['"/*" in a quoted value', '"/*"', ['string(/*)']]
  ])('a comment: %s', (_, text, tokens) => {
    expect(read(text)).toEqual(tokens);
  });

  it.each([
    ['not quoted', 'url(a<b)', ['url(a<b)']],
    ['with spaces inside', 'url(  a  )', ['url(a)']],
    ['in capitals', 'URL(a)', ['url(a)']],
    ['its name escaped', 'u\\rl(a) \\75 rl(b)', ['url(a)', 'whitespace', 'url(b)']],
    ['after a code point from U+0080: the end of a function\'s name', '×url(a b)  url("a")', ['function(×url)', 'ident(a)', 'whitespace', 'ident(b)', ')', 'whitespace', 'function( url)', 'string(a)', ')']],
    ['after a "-": the end of a function\'s name', '-url(a b)', ['function(-url)', 'ident(a)', 'whitespace', 'ident(b)', ')']],
    ['an escape in it, ")" included', 'url(a\\)b)', ['url(a)b)']],
    ['quoted: a function holding a string', 'url("a")', ['function(url)', 'string(a)', ')']],
    ['quoted after a space', 'url( "a")', ['function(url)', 'whitespace', 'string(a)', ')']],
    ['the end of the text before its ")"', 'url(a', ['url(a)…']],
    ['a quote inside, which spoils it to its ")"', 'url(a")<b>"', ['bad-url(a")', 'delim(<)', 'ident(b)', 'delim(>)', 'string…']],
    ['a space inside', 'url(a b)<c', ['bad-url(a b)', 'delim(<)', 'ident(c)']],
    ['a "(" inside', 'url(a(b)', ['bad-url(a(b)']],
    ['a control character inside', 'url(a\u0001b)', ['bad-url(a\u0001b)']],
    ['spoilt, an escaped ")" in what is left of it', 'url(a"\\)<b)', ['bad-url(a")<b)']],
    ['spoilt, then the end of the text', 'url(a"<b', ['bad-url(a"<b)…']]
  ])('a url(): %s', (_, text, tokens) => {
    expect(read(text)).toEqual(tokens);
  });

  it.each([
    ['an id', '#a-1', ['hash(a-1)']],
    ['a "#" alone', '# a', ['delim(#)', 'whitespace', 'ident(a)']],
    ['an at-keyword', '@media', ['at-keyword(media)']],
    ['an "@" alone', '@ ', ['delim(@)', 'whitespace']],
    ['a name that starts with "-" or "--"', '-a --b', ['ident(-a)', 'whitespace', 'ident(--b)']],
    ['a name that starts with "-" and an escape', '-\\31', ['ident(-1)']],
    ['a function', 'nth-of-type(2)', ['function(nth-of-type)', 'number(2)', ')']],
    ['any code point from U+0080', 'é \u{1F600}', ['ident(é \u{1F600})']],
    ['a NUL character and a surrogate on its own', `a${String.fromCharCode(0)}\uD800b`, ['ident(a��b)']]
  ])('a name: %s', (_, text, tokens) => {
    expect(read(text)).toEqual(tokens);
  });

  it.each([
    ['a number', '+.5', ['number(+.5)']],
    ['an exponent', '1e3 1e-3', ['number(1e3)', 'whitespace', 'number(1e-3)']],
    ['a dimension', '1px', ['dimension(1 px)']],
    ['a dimension whose unit is "e"', '1e', ['dimension(1 e)']],
    ['a dimension whose unit is escaped', '2\\70 x', ['dimension(2 px)']],
    ['a percentage', '50%', ['percentage(50)']],
    ['a "." before a name', '.a', ['delim(.)', 'ident(a)']],
    ['a "-" alone', '- a', ['delim(-)', 'whitespace', 'ident(a)']]
  ])('a number: %s', (_, text, tokens) => {
    expect(read(text)).toEqual(tokens);
  });

  it('punctuation, each a token of its own', () => {
    expect(read('[a]:(,;){}')).toEqual(['[', 'ident(a)', ']', 'colon', '(', 'comma', 'semicolon', ')', '{', '}']);
  });

  it('keeps the text each token was read from, a form feed as a line feed', () => {
    expect(tokenizeCss('p\\3c b /*x*/\f"a').map((token) => token.source)).toEqual(['p\\3c b', ' ', '/*x*/', '\n', '"a']);
  });
});
