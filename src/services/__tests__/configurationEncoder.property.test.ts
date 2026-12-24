import fc from 'fast-check';
import { compressToEncodedURIComponent } from 'lz-string';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { anyText, EMOJI, FLAGS, hiddenCharacter, pastedText, removedPassByPass, runs, SPACES } from '../../test/arbitraries';
import { asChromeStoresIt } from '../../test/helpers/chrome-stored-text';
import type { CustomSite, CustomSiteConfiguration, ElementFingerprint } from '../../types';
import { holdsRestOfId } from '../../utils/configurationSecurity';
import { tokenizeCss } from '../../utils/cssTokenizer';
import { keepsAttribute, keepsIdentifier, keepsLabel, selectorKeepsOnlyKeptValues } from '../../utils/pickedValues';
import { ConfigurationEncoder, ConfigurationEncoderError } from '../configurationEncoder';

/**
 * Configuration codes (a Custom site shared as text) as properties: a code gives back the Custom site as
 * typed, cleaned only as docs/ARCHITECTURE.md (Configuration security) says, checked against a model
 * of its own, never against the encoder's own cleaning; the encoder refuses a site only when it is not
 * valid or not safe; and decoding any other string refuses it with the encoder's own error, never an
 * unexpected one. What a code keeps of a fingerprint and a selector is what a pick keeps
 * (My-Prompt-Manager-je37): the model takes those rules from src/utils/pickedValues.ts, whose own
 * tests check them, and applies them as that doc says.
 */

/**
 * The lengths the encoder cuts text at: 40 characters of a tag name, 60 of an attribute's name, 80 of a
 * display name or a class, 120 of a type or a role, 128 of a text hash, 160 of a description, an id or
 * an attribute's value, 200 of a text content
 */
const CUT_LENGTHS = [40, 60, 80, 120, 128, 160, 200];

/** Text with a space next to one of those lengths, where the encoder cuts it */
const spaceAtCut: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom(...CUT_LENGTHS), fc.integer({ min: -2, max: 1 }), fc.constantFrom(...SPACES))
  .map(([cut, shift, space]) => `${'x'.repeat(cut + shift)}${space}tail`);

/**
 * Text with an emoji across one of those lengths, or right before or after it, where the encoder cuts it
 * (My-Prompt-Manager-s8du): a flag made of tag characters, 14 code units long, among them
 */
const emojiAtCut: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom(...CUT_LENGTHS), fc.integer({ min: -14, max: 1 }), fc.constantFrom(...EMOJI, ...FLAGS))
  .map(([cut, shift, emoji]) => `${'x'.repeat(cut + shift)}${emoji} tail`);

/** Text a user could give a Custom site: pasted text, any string, text with markup in it, or a space or an emoji where it is cut */
const siteText = (maxLength: number): fc.Arbitrary<string> =>
  fc.oneof(
    { weight: 3, arbitrary: pastedText(8).map((text) => text.raw) },
    { weight: 2, arbitrary: anyText(maxLength) },
    { weight: 1, arbitrary: fc.constantFrom('Tom & Jerry <3', 'Q&A <beta>', 'Chat <b>beta</b>', '  Padded  ', 'a'.repeat(maxLength)) },
    { weight: 1, arbitrary: spaceAtCut },
    { weight: 1, arbitrary: emojiAtCut }
  );

/** Selectors as the Element picker or a user writes them, unsafe ones included */
const selector: fc.Arbitrary<string> = fc.oneof(
  {
    weight: 3,
    arbitrary: fc.constantFrom(
      '#prompt-textarea',
      'div > button',
      'form textarea[name="q"]',
      '.composer .send',
      'main [data-testid="composer"]',
      'textarea[data-placeholder="/api/*"]',
      '#curl\\(1\\)',
      '#curl\\(1\\)\u00A0',
      '#Jane Doe',
      '#chat textarea',
      'div[data-content="composer"]',
      '   '
    )
  },
  { weight: 1, arbitrary: fc.constantFrom('a[href="javascript:alert(1)"]', 'div[onclick=run()]', '<img src=x>', 'p`x`') },
  { weight: 2, arbitrary: siteText(40) }
);

/**
 * Attribute names whose value a pick keeps when it has a kept shape (src/utils/pickedValues.ts): test
 * ids, a `data-` switch, ids of other elements, an ARIA token
 */
const KEPT_ATTRIBUTE_NAMES = ['data-testid', 'data-qa', 'data-state', 'aria-describedby', 'aria-expanded'];

/** Values of those shapes, one with spaces around (kept only once trimmed, so left out) and one with a sensitive word */
const KEPT_ATTRIBUTE_VALUES = ['composer-input', 'chat-hint send-hint', 'true', 'false', ' composer-input ', 'session-hint'];

/** A fingerprint as the Element picker makes it, with its text from `text` */
const fingerprintOf = (text: (maxLength: number) => fc.Arbitrary<string>): fc.Arbitrary<ElementFingerprint> =>
  fc.record(
    {
      primary: fc.record(
        { id: text(30), dataTestId: text(30), dataId: text(30), name: text(30), ariaLabel: text(30) },
        { requiredKeys: [] }
      ),
      secondary: fc.record(
        {
          tagName: fc.oneof(fc.constantFrom('button', 'div', 'textarea'), text(20)),
          type: text(20),
          role: text(20),
          placeholder: text(40)
        },
        { requiredKeys: ['tagName'] }
      ),
      content: fc.record({ textContent: text(60), textHash: text(20) }, { requiredKeys: [] }),
      context: fc.record(
        {
          parentId: text(30),
          parentDataTestId: text(30),
          parentTagName: text(20),
          siblingIndex: fc.integer({ min: 0, max: 50 }),
          siblingCount: fc.integer({ min: 0, max: 50 }),
          depth: fc.integer({ min: 0, max: 50 })
        },
        { requiredKeys: [] }
      ),
      attributes: fc.dictionary(
        fc.oneof(text(20), fc.constantFrom(...KEPT_ATTRIBUTE_NAMES)),
        fc.oneof(text(40), fc.constantFrom(...KEPT_ATTRIBUTE_VALUES)),
        { maxKeys: 4 }
      ),
      classPatterns: fc.array(text(20), { maxLength: 4 }),
      meta: fc.record({
        generatedAt: fc.integer({ min: 0, max: 2_000_000_000_000 }),
        url: fc.oneof(fc.webUrl(), text(60)),
        confidence: fc.constantFrom('high', 'medium', 'low')
      })
    },
    { requiredKeys: ['primary', 'secondary', 'content', 'context', 'attributes', 'meta'] }
  );

const fingerprint = fingerprintOf(siteText);

const positioning: fc.Arbitrary<NonNullable<CustomSite['positioning']>> = fc.record(
  {
    mode: fc.constant('custom' as const),
    selector,
    fingerprint,
    placement: fc.constantFrom('before' as const, 'after' as const, 'inside-start' as const, 'inside-end' as const),
    offset: fc.record({ x: fc.integer({ min: -600, max: 600 }), y: fc.integer({ min: -600, max: 600 }) }),
    zIndex: fc.oneof(fc.integer({ min: -10, max: 2_147_483_647 }), fc.double()),
    description: siteText(200)
  },
  { requiredKeys: ['mode', 'placement'] }
);

const customSite: fc.Arbitrary<CustomSite> = fc.record(
  {
    hostname: fc.oneof({ weight: 4, arbitrary: fc.mixedCase(fc.domain()) }, { weight: 1, arbitrary: siteText(40) }),
    displayName: siteText(100),
    enabled: fc.boolean(),
    dateAdded: fc.nat(),
    positioning
  },
  { requiredKeys: ['hostname', 'displayName', 'enabled', 'dateAdded'] }
);

/**
 * The code points of `text`, from the first, that fit whole in `maxLength` UTF-16 code units: a pair, as an
 * emoji is made of, is kept or left out whole (My-Prompt-Manager-s8du). A model of its own, one code point
 * at a time, not the cut of src/utils/truncate.ts, which the encoder uses
 */
const cutBetweenCodePoints = (text: string, maxLength: number): string => {
  let kept = '';
  for (const codePoint of text) {
    if (kept.length + codePoint.length > maxLength) {
      break;
    }
    kept += codePoint;
  }
  return kept;
};

/**
 * Text as the encoder must clean it (docs/ARCHITECTURE.md, Configuration security): trimmed, cut to the
 * field's length between two code points, trimmed again, and none when nothing is left. Nothing else: no
 * tag removed, no character escaped ("Tom & Jerry <3" stays so, My-Prompt-Manager-13zv)
 */
const cleaned = (text: unknown, maxLength = Number.POSITIVE_INFINITY): string | undefined => {
  if (typeof text !== 'string') {
    return undefined;
  }
  const kept = cutBetweenCodePoints(text.trim(), maxLength).trimEnd();
  return kept === '' ? undefined : kept;
};

/** `text` without its Hidden characters, trimmed, as Admission cleans a label: from the model of arbitraries.ts, written from ADR-001 */
const visibleLabel = (text: string): string => removedPassByPass(text).text.trim();

/**
 * A display name or a description as the encoder must clean it (ADR-001, "Custom site names",
 * My-Prompt-Manager-w52f): without its Hidden characters, trimmed, cut between two code points, and cleaned
 * again, as a cut through a flag made of tag characters leaves Hidden ones; a lone surrogate as U+FFFD, as
 * Admission writes one (asChromeStoresIt, a model written apart from the encoder's asStored); none when
 * nothing is left
 */
const cleanedLabel = (text: string, maxLength: number): string | undefined =>
  asChromeStoresIt(visibleLabel(cutBetweenCodePoints(visibleLabel(text), maxLength))) || undefined;

/** The whitespace of CSS: a space, a tab, a line feed, a carriage return and a form feed. Not U+00A0, which a name can hold */
const CSS_WHITESPACE = new Set([' ', '\t', '\n', '\r', '\f']);

/**
 * The selector as the encoder must clean it (My-Prompt-Manager-t917): trimmed of the whitespace of CSS only,
 * so a U+00A0 at an end, part of an id for the browser, stays; empty when it holds spaces alone, of any kind
 */
const cleanedSelector = (selector: string | undefined): string => {
  if (selector === undefined || selector.trim() === '') {
    return '';
  }
  let start = 0;
  let end = selector.length;
  while (CSS_WHITESPACE.has(selector[start])) {
    start += 1;
  }
  while (CSS_WHITESPACE.has(selector[end - 1])) {
    end -= 1;
  }
  return selector.slice(start, end);
};

/** The fields of `source` named in `lengths`, those that cleaning to their length would change left out (My-Prompt-Manager-j6ge) */
const unchangedFields = (source: object | undefined, lengths: Record<string, number>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(lengths).flatMap(([key, maxLength]) => {
      const value = (source as Record<string, unknown> | undefined)?.[key];
      return typeof value === 'string' && cleaned(value, maxLength) === value ? [[key, value]] : [];
    })
  );

/** A number kept within its bounds; one that is not finite is 0 */
const clamped = (value: number, min: number, max: number): number => (Number.isFinite(value) ? Math.min(Math.max(value, min), max) : 0);

const Z_INDEX_MAX = 2_147_483_647;

/** The identifiers of `source` named in `keys` that a pick keeps, as stored: the others left out */
const keptIdentifiers = (source: object | undefined, keys: readonly string[]): Record<string, string> =>
  Object.fromEntries(
    keys.flatMap((key) => {
      const value = (source as Record<string, unknown> | undefined)?.[key];
      return typeof value === 'string' && keepsIdentifier(value) ? [[key, value]] : [];
    })
  );

/** Text trimmed and kept whole, left out when longer than `maxLength` or when nothing is left */
const whole = (text: unknown, maxLength: number): string | undefined => {
  const kept = cleaned(text);
  return kept !== undefined && kept.length <= maxLength ? kept : undefined;
};

/** A label a pick keeps, trimmed and whole */
const keptLabel = (text: unknown, maxLength: number): string | undefined => {
  const label = whole(text, maxLength);
  return label !== undefined && keepsLabel(label) ? label : undefined;
};

/**
 * The fingerprint as the encoder must clean it: none without a tag name, or with one that has a space at an end; what a pick keeps
 * (My-Prompt-Manager-je37): no page address and no text content; an id, a test id, a data id, a name, a
 * parent id or a parent test id only when it is an identifier a pick keeps, as stored; an aria-label
 * (160 characters) or a placeholder (120) a pick keeps, an attribute a pick keeps as stored and once
 * trimmed (60 characters of a name, 160 of a value), each trimmed and whole, left out when longer;
 * the tag name cut to 40 characters; a type or a role (120 characters), a parent's tag name (40) and a class
 * (80) left out when cleaning would change it; the classes without repeats and in order
 */
const expectedFingerprint = (fingerprint: ElementFingerprint | undefined): ElementFingerprint | undefined => {
  const tagName = cleaned(fingerprint?.secondary.tagName, 40);
  if (fingerprint === undefined || tagName === undefined || cleaned(fingerprint.secondary.tagName) !== fingerprint.secondary.tagName) {
    return undefined;
  }

  const classPatterns = [
    ...new Set(
      (fingerprint.classPatterns ?? [])
        .filter((name) => cleaned(name, 80) === name)
        .slice(0, 20)
    )
  ].sort();

  const ariaLabel = keptLabel(fingerprint.primary.ariaLabel, 160);
  const placeholder = keptLabel(fingerprint.secondary.placeholder, 120);

  return {
    primary: {
      ...keptIdentifiers(fingerprint.primary, ['id', 'dataTestId', 'dataId', 'name']),
      ...(ariaLabel !== undefined && { ariaLabel })
    },
    secondary: {
      tagName,
      ...unchangedFields(fingerprint.secondary, { type: 120, role: 120 }),
      ...(placeholder !== undefined && { placeholder })
    },
    content: {},
    context: {
      ...keptIdentifiers(fingerprint.context, ['parentId', 'parentDataTestId']),
      ...unchangedFields(fingerprint.context, { parentTagName: 40 }),
      ...Object.fromEntries(
        (['siblingIndex', 'siblingCount', 'depth'] as const).flatMap((key) => {
          const value = fingerprint.context[key];
          return typeof value === 'number' && Number.isFinite(value) ? [[key, value]] : [];
        })
      )
    },
    attributes: Object.fromEntries(
      Object.entries(fingerprint.attributes)
        .slice(0, 20)
        .flatMap(([key, value]) => {
          const name = whole(key, 60);
          const text = whole(value, 160);
          return name === undefined || text === undefined || !keepsAttribute(key, value) || !keepsAttribute(name, text)
            ? []
            : [[name, text]];
        })
    ),
    ...(classPatterns.length > 0 && { classPatterns }),
    meta: {
      generatedAt: fingerprint.meta.generatedAt,
      confidence: fingerprint.meta.confidence
    }
  };
};

/**
 * The selector as the encoder must keep it: cleaned (cleanedSelector); left out when it names an id or an attribute's
 * value that a pick does not keep (My-Prompt-Manager-je37), outside a comment or a url() not quoted,
 * where the browser reads neither, or goes on after an id with words that are no tag (My-Prompt-Manager-j6ge), but for one over the 300 characters isSelectorSafe reads, which is
 * kept to be refused
 */
const expectedSelector = (selector: string | undefined): string => {
  const typed = cleanedSelector(selector);
  const read = tokenizeCss(typed)
    .map((token) => (['comment', 'url', 'bad-url'].includes(token.type) ? ' ' : token.source))
    .join('');
  return typed.length > 300 || (selectorKeepsOnlyKeptValues(read) && !holdsRestOfId(tokenizeCss(typed))) ? typed : '';
};

/**
 * The configuration a code must give back for a Custom site the encoder accepts, from a model of its own
 * (docs/ARCHITECTURE.md, Configuration security), not from the encoder: the hostname trimmed and in
 * lowercase; the display name without its Hidden characters and cut to 80 characters, and the description,
 * the same, to 160 (none when empty); the selector trimmed of the whitespace of CSS only, or left out
 * (expectedSelector); the offset within 500 pixels each way, none when it is 0, 0; the z-index from 0 to its
 * maximum, none when it is 0
 */
const expectedConfiguration = (site: CustomSite): CustomSiteConfiguration => {
  const expected: CustomSiteConfiguration = {
    hostname: (cleaned(site.hostname) ?? '').toLowerCase(),
    displayName: cleanedLabel(site.displayName, 80) ?? ''
  };

  const placed = site.positioning;
  if (placed !== undefined) {
    const offset = placed.offset && { x: clamped(placed.offset.x, -500, 500), y: clamped(placed.offset.y, -500, 500) };
    const zIndex = placed.zIndex === undefined ? 0 : clamped(placed.zIndex, 0, Z_INDEX_MAX);
    const description = placed.description ? cleanedLabel(placed.description, 160) : undefined;
    const fingerprint = expectedFingerprint(placed.fingerprint);
    expected.positioning = {
      mode: 'custom',
      placement: placed.placement,
      selector: expectedSelector(placed.selector),
      ...(offset !== undefined && (offset.x !== 0 || offset.y !== 0) && { offset }),
      ...(zIndex !== 0 && { zIndex }),
      ...(description !== undefined && { description }),
      ...(fingerprint !== undefined && { fingerprint })
    };
  }

  return expected;
};

/**
 * Selectors the encoder takes: no script, no event handler, no control character, no "<" but in a quoted
 * value, a comment or a url(), or escaped, 300 characters at most. A comment, a url(), an attribute
 * whose name holds "on", "on…=" with no "<" before it, an id holding a script word, its punctuation
 * escaped, or "behavior:" in a quoted value is no fault in itself (My-Prompt-Manager-b9sb); nor are
 * "behavior:" at the end of a longer name or before a pseudo-class, "on…=" inside a word after a "<", and
 * a name that ends with U+00A0, which the encoder keeps (My-Prompt-Manager-t917), a script word at the end of
 * a longer tag before a pseudo-class, and "url(" in a class, its "(" escaped. A code leaves out the
 * rows from `#a\<b` on, whose id or data- value a pick does not keep (expectedSelector)
 */
const SAFE_SELECTORS = [
  '#prompt-textarea',
  'div > button',
  'main > div:nth-of-type(2) > textarea',
  'form textarea[name="q"]',
  '.composer .send',
  'main [data-testid="composer"]',
  'main /* the composer */ textarea',
  'main /* box #1, the [big] one */ textarea',
  'div[data-component="composer"]',
  'div[aria-controls="composer"]',
  'textarea[placeholder="/files/*"]',
  'textarea[aria-label="url(x)"]',
  'textarea[placeholder="Expected behavior: it works"]',
  'x-behavior:nth-of-type(2) > textarea',
  '.behavior:hover',
  'x-javascript:nth-of-type(2) > textarea',
  '.x-\\[url\\(\\/a\\.png\\)\\] [placeholder="Expected behavior: it works"]',
  'textarea[placeholder="Use < 1 and month=12"]',
  'textarea[placeholder="Ask about JavaScript: closures"]',
  '[placeholder="Type an expression (2+2)"]',
  'textarea[aria-label="Ask about `code`"]',
  '.composer\u00A0',
  '#a\\<b',
  'textarea[data-placeholder="Ask <anything>"]',
  'textarea[data-placeholder="/api/*"]',
  'textarea[data-placeholder="url(x)"]',
  '#curl\\(1\\)',
  'div[data-content="composer"]',
  '#javascript\\:void\\(0\\)',
  'div[data-href="/c?conversation=1"]',
  'textarea[data-placeholder="Expected behavior: it works"]',
  'textarea[data-placeholder="Use < 1 and month=12"]',
  '#curl\\(1\\)\u00A0'
];

/**
 * Selectors the encoder refuses as unsafe, a bare "<" included: it refuses them, never rewrites them. One
 * that names an id or an attribute's value a pick does not keep is left out before it is checked
 * (expectedSelector), and refused only when no fingerprint is left to place the button
 */
const UNSAFE_SELECTORS = [
  'a[href="javascript:alert(1)"]',
  'a[href="vbscript:run"]',
  'div[onclick=run()]',
  'div[style="width: expression(1)"]',
  'p`x`',
  'div\n> p',
  'div\t.x',
  `#${'x'.repeat(300)}`,
  '<img src=x>',
  'div<p',
  'p[title="a<b]',
  `#a${String.fromCharCode(0)}b`,
  // A quote in a comment or an unquoted url() opens no quoted value: the "<" after it is bare
  'p/*"*/<img src=x>/*"*/',
  "p/*'*/<b>/*'*/",
  'p[title="x"]/*"*/<b/*"*/',
  'p url(a")<img src=x>"',
  // The faults of the rows above that name an id or an attribute's value a pick does not keep, where
  // a code keeps the selector (My-Prompt-Manager-je37): in a class, a pseudo-class or a `type`, so
  // that isSelectorSafe refuses them, not the pick's rules. One row for each of its unsafe patterns
  'a.javascript:hover',
  'a.vbscript:hover',
  'javascript:nth-of-type(2) > textarea',
  'x-javascript:y',
  'x-javascript:hover url(a.htc)',
  'div:not(.expression(1))',
  'p behaviour:x',
  'p.x url(javascript:y)',
  'div.onclick=run',
  'p:not("a<b)',
  `p[type="a${String.fromCharCode(0)}b"]`,
  'p[type="x"]/*"*/<b/*"*/',
  // Script where the browser reads it: an event handler however compared, or after a "<" in a value not
  // quoted or anywhere in the selector as typed; a scheme spelled with an escape, or split by a tab an
  // escape writes; behavior: outside a quoted value, spelled with an escape or split by a comment too, as
  // -ms-behavior: or _behavior: too, or before a pseudo-class with a url after it
  'div[onclick~=run]',
  'div[title=\\<img\\ src\\=x\\ onerror\\=alert\\(1\\)\\>]',
  '[title="<details "] /* open ontoggle=alert(1) */ > p',
  'a[href="java\\73 cript:alert(1)"]',
  'a[href="java\\9 script:alert(1)"]',
  'div behavior: url(a.htc)',
  'div behaviou\\72:x',
  'behaviour/**/:',
  'div{-ms-behavior:url(a.htc)}',
  'div{_behavior:url(a.htc)}',
  'behavior:hover url(a.htc)',
  // and behavior: where only CSS 2.1, which Internet Explorer read, reads it (My-Prompt-Manager-g0sm)
  'url(a "x)" );behavior:url(c.htc)',
  'div \u0085behavior:url(a.htc)',
  'div a/**/behavi/**/our:url(a.htc)',
  // The same, in a label, whose value a pick keeps
  '[aria-label="<details "] /* open ontoggle=alert(1) */ > p',
  'a[aria-label="java\\73 cript:alert(1)"]',
  'a[aria-label="java\\9 script:alert(1)"]',
  // A script word in a label, taken as typed (SAFE_SELECTORS), in a selector that holds a declaration's
  // text: a brace, or a url broken by a quote, whose quotes CSS 2.1 pairs otherwise (My-Prompt-Manager-e4wq)
  'div{x:y}[aria-label="javascript:x"]',
  'p url(a "x)" [aria-label="y);z:url(javascript:alert(1))"]'
];

/** Hostnames that are not a public domain */
const NOT_A_DOMAIN = ['localhost', 'example', 'example.com/chat', 'exa mple.com', '-example.com', 'example.c0m', 'example..com', ''];

const SPACE_AROUND = ['', ' ', '  ', '\t'];

const PLACEMENTS = ['before', 'after', 'inside-start', 'inside-end'] as const;

/** A Custom site the encoder must accept, built so: a public domain, a display name, a safe selector a code keeps or a fingerprint with a tag name */
const acceptedSite: fc.Arbitrary<CustomSite> = fc.record(
  {
    hostname: fc
      .tuple(fc.constantFrom(...SPACE_AROUND), fc.mixedCase(fc.domain()), fc.constantFrom(...SPACE_AROUND))
      .map(([before, domain, after]) => `${before}${domain}${after}`),
    displayName: siteText(100).filter((name) => cleanedLabel(name, 80) !== undefined),
    enabled: fc.boolean(),
    dateAdded: fc.nat(),
    positioning: fc
      .record(
        {
          mode: fc.constant('custom' as const),
          selector: fc.oneof(
            fc
              .tuple(fc.constantFrom(...SPACE_AROUND), fc.constantFrom(...SAFE_SELECTORS))
              .map(([space, chosen]) => `${space}${chosen}${space}`),
            fc.constantFrom('', '   ')
          ),
          fingerprint,
          placement: fc.constantFrom(...PLACEMENTS),
          offset: fc.record({ x: fc.integer({ min: -600, max: 600 }), y: fc.integer({ min: -600, max: 600 }) }),
          zIndex: fc.oneof(
            fc.integer({ min: -10, max: Z_INDEX_MAX }),
            fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY)
          ),
          description: siteText(200)
        },
        { requiredKeys: ['mode', 'placement'] }
      )
      .filter((placed) => expectedSelector(placed.selector) !== '' || expectedFingerprint(placed.fingerprint) !== undefined)
  },
  { requiredKeys: ['hostname', 'displayName', 'enabled', 'dateAdded'] }
);

/** The positioning of a site, or one with a safe selector when it has none, for a fault to change */
const placedOf = (site: CustomSite): NonNullable<CustomSite['positioning']> =>
  site.positioning ?? { mode: 'custom', placement: 'before', selector: '#prompt-textarea' };

/** A Custom site the encoder must refuse, built so: an accepted one with one fault */
const refusedSite: fc.Arbitrary<CustomSite> = fc
  .tuple(
    acceptedSite,
    fc.oneof(
      // No name, or one of Hidden characters and spaces alone
      fc
        .oneof(fc.constantFrom('', '   ', '\t'), fc.array(fc.oneof(hiddenCharacter, fc.constantFrom(...SPACES)), { minLength: 1, maxLength: 4 }).map((pieces) => pieces.join('')))
        .map((displayName) => (site: CustomSite): CustomSite => ({ ...site, displayName })),
      fc.constantFrom(...NOT_A_DOMAIN).map((hostname) => (site: CustomSite): CustomSite => ({ ...site, hostname })),
      // An unsafe selector a code leaves out, with nothing else to place the button by
      fc
        .constantFrom(...UNSAFE_SELECTORS)
        .map((selector) => (site: CustomSite): CustomSite => ({
          ...site,
          positioning: { ...placedOf(site), selector, ...(expectedSelector(selector) === '' && { fingerprint: undefined }) }
        })),
      // Neither a selector nor a fingerprint to find the field by
      fc.constant(
        (site: CustomSite): CustomSite => ({ ...site, positioning: { ...placedOf(site), selector: '  ', fingerprint: undefined } })
      ),
      // A z-index that is not a whole number
      fc
        .double({ min: 1, max: 1_000_000, noInteger: true, noNaN: true })
        .map((zIndex) => (site: CustomSite): CustomSite => ({ ...site, positioning: { ...placedOf(site), zIndex } }))
    )
  )
  .map(([site, fault]) => fault(site));

const expectEncoderError = (error: unknown): void => {
  expect(error).toBeInstanceOf(ConfigurationEncoderError);
};

/** The 65 characters a configuration code is written with (LZString's URI-safe alphabet) */
const CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$';
const codeCharacter = fc.constantFrom(...CODE_ALPHABET);

describe('Configuration codes, for any Custom site and any string', () => {
  beforeEach(() => {
    // A refused code is logged; hundreds of them would bury the test output
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('gives back the Custom site as typed, trimmed and cut to its lengths, for any Custom site the encoder accepts', async () => {
    await fc.assert(
      fc.asyncProperty(customSite, async (site) => {
        let code: string;
        try {
          code = await ConfigurationEncoder.encode(site);
        } catch (error) {
          // Refused: not a valid or safe configuration
          expectEncoderError(error);
          expect(['VALIDATION_ERROR', 'SECURITY_VIOLATION']).toContain((error as ConfigurationEncoderError).code);
          return;
        }

        expect(await ConfigurationEncoder.decode(code)).toEqual(expectedConfiguration(site));
      }),
      runs(200)
    );
  });

  it('gives back the Custom site cleaned as the model says, and refuses a site only when it is not valid or not safe', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          { weight: 3, arbitrary: acceptedSite.map((site) => ({ site, accepted: true })) },
          { weight: 1, arbitrary: refusedSite.map((site) => ({ site, accepted: false })) }
        ),
        async ({ site, accepted }) => {
          if (!accepted) {
            const refusal = await ConfigurationEncoder.encode(site).then(
              () => undefined,
              (error: unknown) => error
            );
            expectEncoderError(refusal);
            expect(['VALIDATION_ERROR', 'SECURITY_VIOLATION']).toContain((refusal as ConfigurationEncoderError).code);
            return;
          }

          expect(await ConfigurationEncoder.decode(await ConfigurationEncoder.encode(site))).toEqual(expectedConfiguration(site));
        }
      ),
      runs(200)
    );
  });

  // Each unsafe selector, not left to the draws of the property above: with a fingerprint to place the
  // button, the encoder refuses it when a code keeps it, and leaves it out, never shared, when it names
  // a value a pick does not keep (My-Prompt-Manager-je37)
  it.each(UNSAFE_SELECTORS.map((unsafe) => [JSON.stringify(unsafe), unsafe]))(
    'refuses the unsafe selector %s when a code keeps it, else leaves it out',
    async (_name, unsafe) => {
      const site: CustomSite = {
        hostname: 'example.com',
        displayName: 'Example',
        enabled: true,
        dateAdded: 0,
        positioning: {
          mode: 'custom',
          placement: 'before',
          selector: unsafe,
          fingerprint: { primary: {}, secondary: { tagName: 'textarea' }, content: {}, context: {}, attributes: {}, meta: { generatedAt: 0, confidence: 'high' } }
        }
      };

      if (expectedSelector(unsafe) === '') {
        expect((await ConfigurationEncoder.decode(await ConfigurationEncoder.encode(site))).positioning?.selector).toBe('');
        return;
      }
      const refusal = await ConfigurationEncoder.encode(site).then(
        () => undefined,
        (error: unknown) => error
      );
      expectEncoderError(refusal);
      expect(refusal).toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('Selector contains unsafe characters') as unknown });
    }
  );

  it('refuses any string that is not a configuration code with its own error, never an unexpected one', async () => {
    // A valid code (made in the property, as encoding is async) with one character changed, removed or
    // inserted, or cut short
    const mutatedCode = fc
      .tuple(customSite, fc.nat(), fc.constantFrom('change', 'remove', 'insert', 'truncate'), codeCharacter)
      .map(([site, at, mutation, character]) => ({ site, at, mutation, character }));

    // A payload shaped like a configuration's, each field of the right type or of any other
    const payload = fc.record(
      {
        v: fc.oneof(fc.constant('1.0'), fc.jsonValue()),
        h: fc.oneof(fc.domain(), fc.jsonValue()),
        n: fc.oneof(siteText(20), fc.jsonValue()),
        p: fc.oneof(
          fc.jsonValue(),
          fc.record(
            {
              pl: fc.oneof(fc.constantFrom('before', 'after'), fc.jsonValue()),
              s: fc.oneof(selector, fc.jsonValue()),
              fp: fc.oneof(fc.jsonValue(), fc.record({ secondary: fc.jsonValue(), attributes: fc.jsonValue(), meta: fc.jsonValue() }, { requiredKeys: [] })),
              ox: fc.jsonValue(),
              z: fc.jsonValue(),
              d: fc.jsonValue()
            },
            { requiredKeys: [] }
          )
        ),
        c: fc.oneof(fc.string({ unit: fc.constantFrom(...'0123456789abcdef'), minLength: 16, maxLength: 16 }), fc.jsonValue())
      },
      { requiredKeys: [] }
    );

    const notACode = fc.oneof(
      anyText(200).map((code) => ({ code })),
      fc.string({ unit: codeCharacter, maxLength: 200 }).map((code) => ({ code })),
      fc.jsonValue().map((value) => ({ code: compressToEncodedURIComponent(JSON.stringify(value)) })),
      payload.map((value) => ({ code: compressToEncodedURIComponent(JSON.stringify(value)) })),
      mutatedCode
    );

    await fc.assert(
      fc.asyncProperty(notACode, async (input) => {
        let code: string;
        if ('code' in input) {
          code = input.code;
        } else {
          let valid: string;
          try {
            valid = await ConfigurationEncoder.encode(input.site);
          } catch {
            valid = await ConfigurationEncoder.encode({ hostname: 'example.com', displayName: 'Example', enabled: true, dateAdded: 0 });
          }
          const index = input.at % (valid.length + 1);
          code =
            input.mutation === 'change'
              ? `${valid.slice(0, index)}${input.character}${valid.slice(index + 1)}`
              : input.mutation === 'remove'
                ? `${valid.slice(0, index)}${valid.slice(index + 1)}`
                : input.mutation === 'insert'
                  ? `${valid.slice(0, index)}${input.character}${valid.slice(index)}`
                  : valid.slice(0, index);
        }

        try {
          const decoded = await ConfigurationEncoder.decode(code);
          // Decoded: a configuration its own validation accepts
          expect(ConfigurationEncoder.validate(decoded).isValid).toBe(true);
        } catch (error) {
          expectEncoderError(error);
        }
      }),
      runs(300)
    );
  });
});
