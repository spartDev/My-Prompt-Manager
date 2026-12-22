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
 * No extension: a page of Playwright's Chromium.
 */
import { expect, type Page, test } from '@playwright/test';
import fc from 'fast-check';

import { PROPERTY_SEED } from '../../../src/test/propertySeed';
import { isSelectorSafe } from '../../../src/utils/configurationSecurity';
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
});
