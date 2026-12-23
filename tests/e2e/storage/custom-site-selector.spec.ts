/**
 * A Custom site's selector as Chromium reads it (My-Prompt-Manager-b9sb).
 *
 * isSelectorSafe (src/utils/configurationSecurity.ts) reads a selector as CSS tokens
 * (src/utils/cssTokenizer.ts): it refuses a "<" that is markup and takes one inside a quoted value, a
 * url(), a comment or an escape. The oracle here is Chromium, the browser that runs the selector, not a
 * second tokenizer, which would share the first one's reading of the specification and its mistakes.
 * Three properties, from the seed of the unit suite's properties (src/test/propertySeed.ts):
 *
 * 1. No selector isSelectorSafe takes holds a "<" Chromium reads as bare: `querySelector` throws on it,
 *    and parses it once each "<" is an "x". A "<" Chromium reads inside a quoted value, a comment or an
 *    escape is a character there, as an "x" is, so the two parse alike.
 * 2. The tokenizer reads a "<" as bare exactly where Chromium does, wherever Chromium can tell: where the
 *    selector parses once each "<" is an "x", outside :is() and :where(), which drop what they cannot read.
 * 3. The tokenizer reads url(…) as one value exactly where Chromium does (`CSS.supports` of
 *    background-image), and finds a broken url() or quoted value, or a ")" that closes nothing, exactly
 *    where Chromium refuses the text as a custom property's value (`CSS.supports` of --x): a url() makes
 *    any selector invalid, so the first two cannot see where one starts or ends. The second reading shows
 *    where "url(" starts a url and where it is part of a longer name, a function's (U+00D7 then `url(a b)`).
 *
 * And one check over every case it names, no seed (My-Prompt-Manager-t917): isSelectorSafe takes
 * behavior: before a colon only where Chromium reads a pseudo-class there, and takes it before each
 * pseudo-class it knows, then a selector's text; never then a declaration's (a url, split by a comment or
 * a space or spelled with an escape too, a "(" that opens no function, a ")" that closes nothing, a function
 * after no colon, a brace, ";", "!"). Nor does it take, before a url, behavior: where CSS 2.1, which Internet
 * Explorer read, reads it and Chromium does not (My-Prompt-Manager-g0sm), in what Chromium reads as a quoted
 * value after a broken url, or after U+0080 to U+009F; nor in an id, escaped, or split by a comment after
 * another; Chromium parses none. And it takes a tag that ends in a script word and is longer before each of those pseudo-classes,
 * and before no other name (My-Prompt-Manager-e4wq).
 *
 * No extension: a page of Playwright's Chromium.
 */
import { expect, type Page, test } from '@playwright/test';
import fc from 'fast-check';

import { PROPERTY_SEED } from '../../../src/test/propertySeed';
import { FUNCTIONAL_PSEUDO_CLASSES, isSelectorSafe, PSEUDO_CLASSES } from '../../../src/utils/configurationSecurity';
import { tokenizeCss } from '../../../src/utils/cssTokenizer';

/** Runs of each property, each on up to 100 selectors or urls */
const RUNS = 200;

/**
 * Pieces that move where a quoted value, a comment, a url() or an escape starts or ends, and "<". U+00A0,
 * U+00B7 and U+00D7 before "url(" make it a function for Chromium, which reads any code point from U+0080
 * as part of a name, where the current specification reads U+00A0 and U+00D7 as a delim
 */
const RISKY = [
  '"', "'", '\\', '\\"', "\\'", '\\\\', '\\22', '\\27', '\\5c', '\\\f', '\f', '\\3c', '\\3c ', '<', '<b>', '<!--', '-->',
  ' i', ' ', '/*', '*/', '/*"*/', "/*'*/", 'url(', 'URL(', 'url(a")', '(', ')', 'a', 'b', ' ', '·', '×'
];

/** Selectors Chromium parses, with a hole for risky pieces */
const TEMPLATES: ReadonlyArray<(hole: string) => string> = [
  (hole) => `p[title="${hole}"]`,
  (hole) => `p[title='${hole}']`,
  (hole) => `p${hole}`,
  (hole) => `#x${hole}`,
  (hole) => `p[title="x"]${hole}`,
  (hole) => `p ${hole} b`,
  (hole) => `p /*${hole}*/ b`,
  (hole) => `p:not(${hole})`
];

const holed = fc
  .tuple(fc.constantFrom(...TEMPLATES), fc.array(fc.constantFrom(...RISKY), { minLength: 1, maxLength: 4 }))
  .map(([template, pieces]) => template(pieces.join('')));

/**
 * Pieces holding a quote that the browser reads inside a comment, a quoted value, an escape or a url():
 * a "<" between two of them is bare, unless a reader takes such a quote to open a quoted value, as the
 * four bypasses of review round 1 of My-Prompt-Manager-13zv did
 */
const QUOTE_CARRIERS = ['/*"*/', "/*'*/", '[title="x"]', '[title=\'"\']', '[title="\\""]', '\\"', "\\'", '\\22', '\\22 ', 'url(a")', "url(a')", '"', "'"];

const sandwich = fc
  .tuple(fc.constantFrom(...QUOTE_CARRIERS), fc.constantFrom(...QUOTE_CARRIERS), fc.constantFrom('', ' '))
  .map(([before, after, space]) => `p${before}${space}<b${space}${after} b`);

/** The Element picker's escape of an id (escapeCSSIdentifier, src/content/modules/element-picker.ts) */
const escapeId = (id: string): string => id.replace(/([!"#$%&'()*+,./:;<=>?@[\\\]^`{|}~])/g, '\\$1');

const PAGE_TEXT = ['a', 'b', ' ', '<', '>', '"', "'", '\\', '/', '*', '(', ')', 'url(', '/*', '*/', '&', '='];
const pageText = fc.array(fc.constantFrom(...PAGE_TEXT), { minLength: 1, maxLength: 8 }).map((pieces) => pieces.join(''));

/** Selectors as the Element picker wrote them, before My-Prompt-Manager-je37, from any id or data attribute, its value not escaped */
const pickerSelector = fc.oneof(
  pageText.map((id) => `#${escapeId(id)}`),
  pageText.map((value) => `textarea[data-placeholder="${value}"]`)
);

const PIECES = [...RISKY, '[', ']', '=', '#', '.', ':', '-', ',', '>', ' > ', 'div', '[title="', '"]', "[title='", "']", ':not(', ':is(', 'u\\rl(', '\\75 rl('];
const randomSelector = fc.array(fc.constantFrom(...PIECES), { minLength: 1, maxLength: 12 }).map((pieces) => pieces.join(''));

/** Batches of selectors holding a "<", each read in one call to the page; `size: 'max'` lets a batch grow to 100 */
const selectors = fc.array(
  fc.oneof(holed, sandwich, pickerSelector, randomSelector).filter((selector) => selector.includes('<')),
  { minLength: 1, maxLength: 100, size: 'max' }
);

/** :is() and :where() drop a selector they cannot read, a bare "<" included, rather than throw */
const FORGIVING = /:(?:is|where)\(/i;

interface ChromiumReading {
  /** `querySelector` throws on the selector */
  throws: boolean;
  /** `querySelector` throws on it once each "<" is an "x" */
  throwsWithX: boolean;
}

const readInChromium = (page: Page, list: string[]): Promise<ChromiumReading[]> =>
  page.evaluate(
    (texts) =>
      texts.map((selector) => {
        const throws = (text: string): boolean => {
          try {
            document.querySelector(text);
            return false;
          } catch {
            return true;
          }
        };
        return { throws: throws(selector), throwsWithX: throws(selector.replaceAll('<', 'x')) };
      }),
    list
  );

/** Whether the tokenizer reads a "<" of the selector as a token of its own: a delim, or the "<!--" of a CDO */
const bareInTokens = (selector: string): boolean =>
  tokenizeCss(selector).some((token) => (token.type === 'delim' && token.value === '<') || token.type === 'CDO');

/** Whether the tokenizer reads the text as one url value: a url, or a url( function holding one string; the end of the text closes what is open */
const readsAsOneUrl = (text: string): boolean => {
  const [first, second, third, ...rest] = tokenizeCss(text).filter((token) => token.type !== 'whitespace' && token.type !== 'comment');
  if (rest.length > 0 || first === undefined) {
    return false;
  }
  if (first.type === 'url') {
    return second === undefined;
  }
  return (
    first.type === 'function' && /^url$/i.test(first.value) && second?.type === 'string' && (third === undefined || third.type === ')')
  );
};

/**
 * Whether the tokenizer reads the text as a value Chromium takes for a custom property: no bad-string, no
 * bad-url, no ")" that closes nothing. The texts hold no "[", "]", "{", "}", ";" or "!", which a custom
 * property's value refuses too. Where a url() is a function, a quote opens a quoted value and a space
 * spoils nothing; where it is a url, a quote or a space spoils it
 */
const readsAsCustomValue = (text: string): boolean => {
  let depth = 0;
  for (const token of tokenizeCss(text)) {
    if (token.type === 'bad-string' || token.type === 'bad-url' || (token.type === ')' && depth === 0)) {
      return false;
    }
    if (token.type === 'function' || token.type === '(') {
      depth += 1;
    } else if (token.type === ')') {
      depth -= 1;
    }
  }
  return true;
};

test.describe('A Custom site selector, read by Chromium', () => {
  test.beforeEach(async ({ page }) => {
    await page.setContent('<!doctype html><body><p title="x">x</p></body>');
  });

  test('no selector isSelectorSafe takes holds a "<" Chromium reads as bare', async ({ page }) => {
    let takenWithAngle = 0;
    let bareRefused = 0;

    await fc.assert(
      fc.asyncProperty(selectors, async (list) => {
        const readings = await readInChromium(page, list);
        const bareInChromium = list.filter((_, index) => readings[index].throws && !readings[index].throwsWithX);
        takenWithAngle += list.filter((selector) => isSelectorSafe(selector)).length;
        bareRefused += bareInChromium.filter((selector) => !isSelectorSafe(selector)).length;

        expect(bareInChromium.filter((selector) => isSelectorSafe(selector))).toEqual([]);
      }),
      { seed: PROPERTY_SEED, numRuns: RUNS }
    );

    test.info().annotations.push({ type: 'selectors', description: JSON.stringify({ takenWithAngle, bareRefused }) });
    // The inputs reach both sides: "<"s that isSelectorSafe takes, and bare ones Chromium sees, all refused;
    // 2,136 and 1,984 on Chromium 158 (2026-12-16)
    expect(takenWithAngle).toBeGreaterThan(1000);
    expect(bareRefused).toBeGreaterThan(900);
  });

  test('the tokenizer reads a "<" as bare exactly where Chromium does, wherever Chromium can tell', async ({ page }) => {
    let compared = 0;
    let bare = 0;

    await fc.assert(
      fc.asyncProperty(selectors, async (list) => {
        const readings = await readInChromium(page, list);
        const told = list.flatMap((selector, index) =>
          readings[index].throwsWithX || FORGIVING.test(selector) ? [] : [{ selector, throws: readings[index].throws }]
        );
        compared += told.length;
        bare += told.filter(({ throws }) => throws).length;

        expect(told.filter(({ selector, throws }) => bareInTokens(selector) !== throws)).toEqual([]);
      }),
      { seed: PROPERTY_SEED, numRuns: RUNS }
    );

    test.info().annotations.push({ type: 'selectors compared', description: JSON.stringify({ compared, bare }) });
    // 3,334 and 1,972 on Chromium 158 (2026-12-16)
    expect(compared).toBeGreaterThan(1500);
    expect(bare).toBeGreaterThan(900);
  });

  test('the tokenizer reads url() as one value, and where a url() or a quoted value breaks, exactly where Chromium does', async ({ page }) => {
    // "url(" in any case, its name escaped, or after a code point that makes it part of a longer name
    const URL_STARTS = ['url(', 'URL(', 'uRl(', 'u\\rl(', '\\75 rl(', ' url(', '·url(', '×url(', 'a url(', '-url('];
    const URL_PIECES = [
      '"', "'", '\\', '<', '>', '(', ')', ' ', '\f', '\t', '\u0001', '\u007f', 'a', 'b', '\\)', '\\(', '\\"', '\\22', '\\29 ', '\\\f', '/*', '*/',
      ' ', '·', '×', 'URL(', 'url('
    ];
    const urls = fc.array(
      fc
        .tuple(fc.constantFrom(...URL_STARTS), fc.array(fc.constantFrom(...URL_PIECES), { maxLength: 6 }))
        .map(([start, pieces]) => `${start}${pieces.join('')})`),
      { minLength: 1, maxLength: 100, size: 'max' }
    );
    let oneValue = 0;
    let takenAsCustomValue = 0;
    let refusedAsCustomValue = 0;

    await fc.assert(
      fc.asyncProperty(urls, async (list) => {
        const readings = await page.evaluate(
          (values) => values.map((value) => ({ image: CSS.supports('background-image', value), custom: CSS.supports('--x', value) })),
          list
        );
        oneValue += readings.filter(({ image }) => image).length;
        takenAsCustomValue += readings.filter(({ custom }) => custom).length;
        refusedAsCustomValue += readings.filter(({ custom }) => !custom).length;

        expect(list.filter((value, index) => readsAsOneUrl(value) !== readings[index].image)).toEqual([]);
        expect(list.filter((value, index) => readsAsCustomValue(value) !== readings[index].custom)).toEqual([]);
      }),
      { seed: PROPERTY_SEED, numRuns: RUNS }
    );

    test.info().annotations.push({
      type: 'urls Chromium reads',
      description: JSON.stringify({ oneValue, takenAsCustomValue, refusedAsCustomValue })
    });
    // 2,040, 6,181 and 2,788 on Chromium 158 (2026-12-16)
    expect(oneValue).toBeGreaterThan(1000);
    expect(takenAsCustomValue).toBeGreaterThan(3000);
    expect(refusedAsCustomValue).toBeGreaterThan(1400);
  });

  test('isSelectorSafe takes behavior: before a colon only where Chromium reads a pseudo-class it knows, and before each', async ({ page }) => {
    // The argument each functional pseudo-class takes; "p" for the others (:not(p), :has(p))
    const ARGUMENTS: Readonly<Record<string, string>> = {
      dir: 'ltr',
      lang: 'en',
      state: 'x',
      'nth-child': '2',
      'nth-last-child': '2',
      'nth-of-type': '2',
      'nth-last-of-type': '2'
    };
    // Each pseudo-class isSelectorSafe knows, and some in other cases or spelled with an escape
    const known = [
      ...PSEUDO_CLASSES,
      ...[...FUNCTIONAL_PSEUDO_CLASSES].map((name) => `${name}(${ARGUMENTS[name] ?? 'p'})`),
      'HOVER',
      'Nth-Of-Type(2)',
      '\\68 over'
    ];
    // What it does not take for one: a pseudo-element, names Chromium does not know, a function as a name
    // and a name as a function, url(), a space or a comment after the colon, a vendor prefix, the Kelvin
    // sign for a "k"
    const OTHERS = [
      'x', 'url(a)', 'url("a")', 'hover(1)', 'not', 'before', ':before', 'blank', 'nth-col(2)', 'target-within', 'hover-x',
      ' hover', '/**/hover', '-webkit-any(p)', 'lin\u212A'
    ];
    // behavior and behaviour, in capitals or spelled with an escape, Internet Explorer's -ms- and _ before
    // it too, as a type, a class or a descendant
    const NAMES = ['behavior', 'behaviour', 'BEHAVIOR', 'behaviou\\72', '\\62 ehavior', '-ms-behavior', '\\2d ms-behavior', '_behavior'];
    const PREFIXES = ['', '.', 'div ', 'main > '];
    const withPrefixes = (pseudoClasses: readonly string[]): string[] =>
      PREFIXES.flatMap((prefix) => NAMES.flatMap((name) => pseudoClasses.map((pseudoClass) => `${prefix}${name}:${pseudoClass}`)));
    const selectors = withPrefixes([...known, ...OTHERS]);

    // Each known pseudo-class, then what a declaration holds and no selector does, as Internet Explorer would
    // read the value of behavior:: a url (quoted, escaped or broken too, or split by a comment, a space, a form
    // feed, an escaped space, an escaped "(" or a tab an escape writes; url( after a colon, or after a comment
    // that ends a name, whole or split by another, too), a "(" that opens no function, a ")" that closes
    // nothing, a function after no colon (after a comment too), a brace, a ";" or a "!"; or a url as the argument
    // of a functional one. And then what a selector holds, a url in a quoted value or a comment, or a name, an id, a class or a value
    // holding "url" or "url(", its "(" escaped, or a label holding script words and behavior:, too
    const DECLARATION_TAILS = [
      ' url(a.htc)', 'url(a.htc)', ',url(a.htc)', ' url("a.htc")', ' u\\72l(a.htc)', ' url(a"b)', ' url(#default#VML)',
      ' url/**/(a.htc)', ' u/**/rl(a.htc)', ' ur/**/l(a.htc)', ' u/**/r/**/l/**/(a.htc)', ' url/**/(#default#VML)', ' url (a.htc)',
      ' url\f(a.htc)', ' url\\ (a.htc)', ' url\\9(a.htc)', ' u\\72l/**/(a.htc)', ' \\75rl/**/(a.htc)', ' url\\28 a.htc)',
      ' ur/**/l\\28 a.htc)', ':URL("a.htc")', ':url\\20(a.htc)', ':ur\\9 l(a.htc)', ' a/**/url(a.htc)', ' a/**/u/**/rl\\28 a.htc)',
      ' (a.htc)', ')', ' x(a.htc)', '/**/x(a.htc)', ';behavior:url(a.htc)', ' ;x:url(a.htc)', ';x:y', '}', '{x}', ' !important'
    ];
    const SELECTOR_TAILS = [
      ' > textarea', '.x', ', p', '[data-x="url(a.htc)"]', ' /* url(a.htc) */', ' > url-box', '#curl\\(1\\)', ' .curl\\(1\\)',
      ' [data-x=curl\\(1\\)]', ' .url\\(1\\)', ' .bg-\\[url\\(1\\)\\]', ' [aria-label="JavaScript: behavior: x"]'
    ];
    const withTails = (prefixes: readonly string[], tails: readonly string[]): string[] =>
      prefixes.flatMap((prefix) =>
        NAMES.flatMap((name) => known.flatMap((pseudoClass) => tails.map((tail) => `${prefix}${name}:${pseudoClass}${tail}`)))
      );
    const declarations = [
      ...withTails([...PREFIXES, 'div{'], DECLARATION_TAILS),
      ...withTails(['div{'], ['', ...SELECTOR_TAILS]),
      ...withPrefixes(['not(url(a.htc))', 'has(url(a.htc))', 'not(url/**/(a.htc))', 'not(u/**/rl(a.htc))', 'has(url (a.htc))'])
    ];
    // :is() and :where() drop what they cannot read, so Chromium parses these, matching nothing by the url
    const forgiving = withPrefixes(['is(url(a.htc))', 'where(url(a.htc))', 'is(url/**/(a.htc))', 'where(u/**/rl(a.htc))']);
    const withSelectorTails = withTails(PREFIXES, SELECTOR_TAILS);
    // What only CSS 2.1 reads as the property: after a url broken by a quote or a space, whose quotes CSS 2.1
    // pairs otherwise, and after U+0085, part of a name for Chromium only; and, refused on the safe side, an id
    // whose "-", "m" or "_" is escaped, and a name split by a comment after a comment that ends another
    const inCss21 = [
      ...NAMES.flatMap((name) => [
        `url(a "x)" );${name}:url(c.htc)`, `url(a 'x)' );${name}:url(c.htc)`, `url(a "x)" );${name}/**/:url(c.htc)`,
        `url(a b;${name}:url(c.htc))`, `div \u0085${name}:url(a.htc)`, `div{\u0085${name}:url(a.htc)}`
      ]),
      ...['#\\2d ms-behavior', '#-\\6d s-behavior', '#\\00005fbehavior', 'a/**/behavi/**/our', 'a/**/-m/**/s-behavi/**/or', 'a/**/_/**/behavior'].flatMap(
        (name) => [`${name}:url(a.htc)`, `${name}:hover url(a.htc)`]
      )
    ];

    // A custom element whose tag ends in a script word, as the Element picker names it in a path
    const withScriptTags = (names: readonly string[]): string[] =>
      ['', 'div ', 'main > '].flatMap((prefix) =>
        ['x-javascript', 'chat-vbscript'].flatMap((tag) => names.map((name) => `${prefix}${tag}:${name}`))
      );
    const scriptTags = withScriptTags(known);
    const scriptTagsBeforeOthers = withScriptTags(OTHERS);

    const parse = (texts: readonly string[]): Promise<boolean[]> =>
      page.evaluate(
        (list) =>
          list.map((selector) => {
            try {
              document.querySelector(selector);
              return true;
            } catch {
              return false;
            }
          }),
        texts
      );
    const parses = await parse(selectors);
    const declarationParses = await parse(declarations);
    const selectorTailParses = await parse(withSelectorTails);
    const inCss21Parses = await parse(inCss21);
    const scriptTagParses = await parse(scriptTags);
    const taken = selectors.filter((selector) => isSelectorSafe(selector));
    const refusedChromiumParses = selectors.filter((selector, index) => !isSelectorSafe(selector) && parses[index]);

    // Taken only where Chromium reads a pseudo-class, so never as the property; and taken before each one known
    expect(selectors.filter((selector, index) => isSelectorSafe(selector) && !parses[index])).toEqual([]);
    expect(withPrefixes(known).filter((selector) => !isSelectorSafe(selector))).toEqual([]);
    // Never in a declaration's text, which Chromium parses as no selector, so refusing it costs none
    expect([...declarations, ...forgiving].filter((selector) => isSelectorSafe(selector))).toEqual([]);
    expect(declarations.filter((_, index) => declarationParses[index])).toEqual([]);
    expect(inCss21.filter((selector, index) => isSelectorSafe(selector) || inCss21Parses[index])).toEqual([]);
    // And taken in a selector's, which Chromium parses
    expect(withSelectorTails.filter((selector, index) => !isSelectorSafe(selector) || !selectorTailParses[index])).toEqual([]);
    expect(scriptTags.filter((selector, index) => !isSelectorSafe(selector) || !scriptTagParses[index])).toEqual([]);
    expect(scriptTagsBeforeOthers.filter((selector) => isSelectorSafe(selector))).toEqual([]);

    // 2,656 selectors, 2,176 taken, and 128 refused that Chromium parses: `before`, `:before` (pseudo-elements),
    // `/**/hover` (a comment after the colon) and `-webkit-any(p)` (a vendor prefix), 32 each; 102,432
    // declarations, all refused, none parsed, and 128 inside :is() or :where(), refused; 60 that CSS 2.1 reads
    // otherwise, refused, none parsed; 26,112 selectors with a tail, all taken and parsed; 408 with a script tag,
    // all taken and parsed, and 90 before another name, refused (Chromium 158, 2026-12-23)
    test.info().annotations.push({
      type: 'behavior: before a colon',
      description: JSON.stringify({
        selectors: selectors.length,
        taken: taken.length,
        refusedChromiumParses: refusedChromiumParses.length,
        refusedChromiumParsesAfterTheColon: [...new Set(refusedChromiumParses.map((selector) => selector.slice(selector.indexOf(':') + 1)))],
        declarations: declarations.length,
        forgiving: forgiving.length,
        inCss21: inCss21.length,
        withSelectorTails: withSelectorTails.length,
        scriptTags: scriptTags.length,
        scriptTagsBeforeOthers: scriptTagsBeforeOthers.length
      })
    });
  });
});
