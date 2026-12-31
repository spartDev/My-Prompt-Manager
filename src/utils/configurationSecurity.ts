import { asStored, cleanLabel } from '../services/promptAdmission';
import type {
  CustomSiteConfiguration,
  CustomSitePositioning,
  ElementFingerprint,
  SecurityWarning
} from '../types';

import { type CssToken, tokenizeCss } from './cssTokenizer';
import { keepsAttribute, keepsIdentifier, keepsLabel, MAX_SELECTOR_LENGTH, selectorKeepsOnlyKeptValues } from './pickedValues';
import { cutWithoutSplittingPairs } from './truncate';

const MAX_OFFSET = 500;
const MAX_Z_INDEX = 2147483647;
export const HOSTNAME_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
/** Script in a selector: a javascript: or vbscript: url, the expression() of old Internet Explorer, a backtick */
const SCRIPT_PATTERNS: readonly RegExp[] = [/javascript\s*:/i, /vbscript\s*:/i, /expression\s*\(/i, /`/];
/**
 * The behavior: property of old Internet Explorer (behaviour: too), by each name Internet Explorer read it
 * under: behavior:, -ms-behavior: (IE8's own) and the hacks of IE6 that put a "_" or a "-" first
 * (`_behavior:`, `-behavior:`; a run of them too, `__behavior:`, the safe side). The name whole: not right
 * after a code point of a name (a letter, a digit, "-", "_", or one from U+00A0 on), which makes it the end
 * of a longer name, such as a custom element's that the Element picker writes in a path
 * (`x-behavior:nth-of-type(2) > textarea`, `x-ms-behavior`, My-Prompt-Manager-t917). Internet Explorer read
 * names as CSS 2.1 does, where U+0080 to U+009F are part of none, though Chromium reads them in one, so
 * behavior: after one of those is the property (My-Prompt-Manager-g0sm). A line feed is a comment
 * (`holdsIeBehavior`), which can be anywhere in the name: it is nothing there, and ends the name before it.
 * Between the name and its colon there can be spaces, and comments as typed. Chrome never reads the property;
 * a placeholder can hold the word (`[placeholder="Expected behavior: it works"]`), so what a quoted value holds
 * is looked at only in a selector that holds a declaration's text (`holdsIeBehavior`)
 */
const IE_BEHAVIOR =
  /(?<![-\w\u00A0-\u{10FFFF}])(?:-\n*m\n*s\n*-\n*|[-_]\n*)*b\n*e\n*h\n*a\n*v\n*i\n*o\n*(?:u\n*)?r(?:\s|\/\*[^*]*\*+(?:[^/*][^*]*\*+)*\/)*:/iu;
/**
 * The pseudo-classes the browser knows that are written as a name alone (`:hover`), taken from Selectors
 * Level 4, HTML, CSS Scoping, Fullscreen and Picture-in-Picture, none with a vendor prefix; Chromium 158
 * reads each, which tests/e2e/storage/custom-site-selector.spec.ts checks. Chromium reads some the lists
 * lack (`:active-view-transition`, `:target-current`): after behavior: those are refused, the safe side,
 * as any name the list lacks is. After the colon that follows behavior, one makes a selector of the name
 * before it, never the property (`.behavior:hover`, My-Prompt-Manager-t917)
 */
export const PSEUDO_CLASSES: ReadonlySet<string> = new Set([
  'active', 'any-link', 'autofill', 'buffering', 'checked', 'current', 'default', 'defined', 'disabled', 'empty',
  'enabled', 'first-child', 'first-of-type', 'focus', 'focus-visible', 'focus-within', 'fullscreen', 'future', 'host',
  'hover', 'in-range', 'indeterminate', 'invalid', 'last-child', 'last-of-type', 'link', 'modal', 'muted',
  'only-child', 'only-of-type', 'open', 'optional', 'out-of-range', 'past', 'paused', 'picture-in-picture',
  'placeholder-shown', 'playing', 'popover-open', 'read-only', 'read-write', 'required', 'root', 'scope', 'seeking',
  'stalled', 'target', 'user-invalid', 'user-valid', 'valid', 'visited', 'volume-locked'
]);
/** The pseudo-classes the browser knows that are written as a function (`:nth-of-type(2)`), chosen as `PSEUDO_CLASSES` */
export const FUNCTIONAL_PSEUDO_CLASSES: ReadonlySet<string> = new Set([
  'dir', 'has', 'host', 'host-context', 'is', 'lang', 'not', 'nth-child', 'nth-last-child', 'nth-last-of-type',
  'nth-of-type', 'state', 'where'
]);
/** A tab or a line break, which the browser's URL parser drops wherever they are in a url */
const URL_DROPPED_CHARACTERS = /[\t\n\r]/g;
/**
 * An event handler written as markup: a "<", then "on" where a name starts, letters and "=". Not "on" right
 * after a letter, which makes it part of a longer word, no event handler's name (`month=12`,
 * My-Prompt-Manager-t917), unless that letter ends an escape (`\0000aonclick=`, a line feed then onclick=)
 */
const EVENT_HANDLER_MARKUP = /<[\s\S]*(?<!(?<!\\[\da-f]{0,5})[a-z])on[a-z]+\s*=/i;
/** The name of an event handler attribute: "on" then letters, the whole name */
const EVENT_HANDLER_NAME = /^on[a-z]+$/i;
/** What comes before the "=" of an attribute matcher other than "=" itself: ~=, |=, ^=, $= and *= */
const MATCHER_PREFIXES = new Set(['~', '|', '^', '$', '*']);

const CONTROL_CHARACTER_PATTERN = /[\r\n\t]/;
const NULL_CHARACTER = String.fromCharCode(0);

/**
 * Whether the token holds a "<" that is markup (My-Prompt-Manager-13zv, My-Prompt-Manager-b9sb): a "<"
 * the browser reads as a token of its own (a delim, or the "<!--" of a CDO), or a "<" that only the
 * browser's recovery from an error keeps out of markup: inside a quoted value, a url() or a comment that
 * the end of the selector ends rather than its own closing quote, ")" or "*\/", or inside one the browser
 * reads as broken (a bad-string, which a line break ends; a bad-url, which a quote, a space, a "(" or a
 * control character inside spoils). A "<" escaped (`#a\<b`, as the Element picker escaped an id before
 * My-Prompt-Manager-je37), or inside a quoted value, a url() or a comment that closes, is a character of
 * it.
 */
const holdsMarkup = (token: CssToken): boolean => {
  switch (token.type) {
    case 'delim':
      return token.value === '<';
    case 'CDO':
      return true;
    case 'bad-string':
    case 'bad-url':
      return token.source.includes('<');
    case 'string':
    case 'url':
    case 'comment':
      return token.unclosed && token.source.includes('<');
    default:
      return false;
  }
};

/**
 * The token as the browser reads it where script could be: its escapes read, a comment as nothing,
 * whitespace as one space. An id (a hash) is read as typed: it names an element and runs nothing, and the
 * Element picker escaped the punctuation of one before My-Prompt-Manager-je37
 * (`#javascript\:void\(0\)`), where reading the escapes would make a script word of it. A hash is never a value: the browser takes no hash in an attribute
 * selector
 */
const readingOf = (token: CssToken): string => {
  switch (token.type) {
    case 'comment':
      return '';
    case 'whitespace':
      return ' ';
    case 'ident':
    case 'string':
    case 'bad-string':
      return token.value;
    case 'function':
      return `${token.value}(`;
    case 'at-keyword':
      return `@${token.value}`;
    case 'url':
    case 'bad-url':
      return `url(${token.value})`;
    case 'dimension':
      return `${token.value}${token.unit}`;
    default:
      return token.source;
  }
};

/**
 * The text a value can hold, escapes read but in a comment, where none is one: a quoted value, a value
 * not quoted (an ident, `[title=\<b\>]`), a url() or a comment; none for the other tokens. Not an id's:
 * the Element picker wrote `#onclick\=x` for the id onclick=x before My-Prompt-Manager-je37
 */
const textOf = (token: CssToken): string | undefined => {
  switch (token.type) {
    case 'ident':
    case 'string':
    case 'bad-string':
    case 'url':
    case 'bad-url':
      return token.value;
    case 'comment':
      return token.source;
    default:
      return undefined;
  }
};

/** The name a token gives, its escapes read: an ident's, a hash's or an at-keyword's, or a dimension's unit; none for the others */
const nameOf = (token: CssToken): string | undefined => {
  switch (token.type) {
    case 'ident':
    case 'hash':
    case 'at-keyword':
      return token.value;
    case 'dimension':
      return token.unit;
    default:
      return undefined;
  }
};

const isDelim = (token: CssToken | undefined, value: string): boolean => token?.type === 'delim' && token.value === value;

/** Whether `first` and `second` start an attribute matcher: "=", or "~", "|", "^", "$" or "*" then "=" */
const startsMatcher = (first: CssToken | undefined, second: CssToken | undefined): boolean =>
  isDelim(first, '=') || (first?.type === 'delim' && MATCHER_PREFIXES.has(first.value) && isDelim(second, '='));

/**
 * Whether the selector names an event handler (My-Prompt-Manager-b9sb): an attribute whose whole name, as
 * the browser reads it, is "on" then letters, compared with a value (`[onclick=run()]`, `[o\6e click^=x]`),
 * whitespace and comments between them read as nothing; or an event handler written as markup, after a
 * "<", inside a value or a comment (`[title="<img src=x onerror=alert(1)>"]`). Without a "<" such text is
 * no markup, and a selector goes to `querySelector` and to React text, never to HTML: the Element picker
 * wrote `[data-href="/c?conversation=1"]` before My-Prompt-Manager-je37, and after a "<" "on" inside a word
 * starts no event handler's name (`[placeholder="Use < 1 and month=12"]`). A name that only holds "on"
 * (`[data-content="composer"]`, `[aria-controls="chat"]`) names no event handler.
 */
const namesEventHandler = (tokens: readonly CssToken[]): boolean => {
  if (tokens.some((token) => EVENT_HANDLER_MARKUP.test(textOf(token) ?? ''))) {
    return true;
  }
  const significant = tokens.filter((token) => token.type !== 'whitespace' && token.type !== 'comment');
  return significant.some(
    (token, index) => EVENT_HANDLER_NAME.test(nameOf(token) ?? '') && startsMatcher(significant[index + 1], significant[index + 2])
  );
};

/**
 * The text as typed, trimmed and cut to `maxLength` characters, never between the two halves of an emoji
 * (My-Prompt-Manager-s8du); a value that is not text is none. Nothing is escaped or removed: the popup
 * shows the text as React text and the content script compares it with the page's own text or reads it as
 * a selector, so nothing parses it as HTML, and "Tom & Jerry <3" stays so (My-Prompt-Manager-13zv). A cut
 * that ends on a space is trimmed too, so text cleaned once comes out of a second cleaning unchanged: a
 * configuration code gives back the configuration it carried, which its decoding cleans again.
 */
const sanitizeText = (value: unknown, maxLength = Number.POSITIVE_INFINITY): string =>
  typeof value === 'string' ? cutWithoutSplittingPairs(value.trim(), maxLength).trimEnd() : '';

/**
 * The display name or the description of a Custom site: cleaned of Hidden characters and trimmed as Admission
 * cleans a label (ADR-001, "Custom site names", My-Prompt-Manager-w52f), since a code can come from someone
 * else, and U+202E shows a name reversed; then cut as `sanitizeText` cuts. Cleaned again after the cut, which
 * can leave the first tag characters of the flag of England, Scotland or Wales, Hidden characters outside it.
 * Then each lone surrogate as U+FFFD, as Admission writes one and Chrome stores it (`asStored`): a code of
 * Release 2.0.1, which cut a name through an emoji, carries half of it.
 */
const sanitizeLabel = (value: unknown, maxLength: number): string =>
  typeof value === 'string' ? asStored(cleanLabel(cutWithoutSplittingPairs(cleanLabel(value), maxLength))) : '';

/** The whitespace of CSS: a space, a tab, a line feed, a carriage return or a form feed */
const CSS_WHITESPACE = new Set([' ', '\t', '\n', '\r', '\f']);

/**
 * The text without the CSS whitespace at either end, found by one scan from each end, so the time grows
 * with the text's length. A regular expression for the end (`[ \t\n\r\f]+$`) retries from each space of a
 * run that something follows: its time grew with the square of the length, 10.7 s for "a", 80,000 spaces
 * and "b", which an imported configuration code reaches before the selector's length is checked
 */
const trimCssWhitespace = (text: string): string => {
  let start = 0;
  let end = text.length;
  while (start < end && CSS_WHITESPACE.has(text.charAt(start))) {
    start += 1;
  }
  while (end > start && CSS_WHITESPACE.has(text.charAt(end - 1))) {
    end -= 1;
  }
  return text.slice(start, end);
};

/**
 * The selector as typed, trimmed of CSS whitespace only (My-Prompt-Manager-t917): the browser reads U+00A0,
 * and any other space of Unicode, as part of a name, so an id that ends with one keeps it (`#curl\(1\)` then
 * U+00A0, the Element picker's selector of the id `curl(1)` then U+00A0), where trimming it would name
 * another element. A selector of spaces alone, of any kind, is empty, as `isSelectorSafe` and the encoder
 * find it.
 */
const sanitizeSelector = (value: unknown): string =>
  typeof value === 'string' && value.trim() !== '' ? trimCssWhitespace(value) : '';

const sanitizeTextValue = (value: unknown, maxLength = 200): string | undefined => {
  const sanitized = sanitizeText(value, maxLength);
  return sanitized.length > 0 ? sanitized : undefined;
};

/**
 * A value that a rule of src/utils/pickedValues.ts decides on, sanitized whole and left out when
 * longer than maxLength, never cut: a cut could drop the word the rule refuses, as a label's
 * `session` after its first 160 characters. The matcher compares such a value whole with the page's
 * (calculateMatchScore in src/content/utils/element-fingerprint.ts), so a cut one never found the
 * element either.
 */
const sanitizeWholeValue = (value: string, maxLength: number): string | undefined => {
  const sanitized = sanitizeText(value);
  return sanitized.length > 0 && sanitized.length <= maxLength ? sanitized : undefined;
};

/**
 * An identifier (an `id`, a test id, a `name`) keepsIdentifier keeps, read as stored and again once
 * sanitized: sanitizing trims, so ` composer ` would become `composer`, a value the
 * page never gave the element, which the matcher would look for on another one
 */
const keptIdentifier = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || !keepsIdentifier(value)) {
    return undefined;
  }
  const sanitized = sanitizeText(value);
  return keepsIdentifier(sanitized) ? sanitized : undefined;
};

/** A label (`aria-label`, `placeholder`) keepsLabel keeps, read as stored and again once sanitized */
const keptLabel = (value: unknown, maxLength: number): string | undefined => {
  if (typeof value !== 'string' || !keepsLabel(value)) {
    return undefined;
  }
  const sanitized = sanitizeWholeValue(value, maxLength);
  return keepsLabel(sanitized) ? sanitized : undefined;
};

/**
 * A tag, a `type`, a `role` or a class name, read as stored: left out when sanitizing would change it, by its
 * spaces or its length. A type ` button ` made into `button` is a value the page never gave the element, which the
 * matcher would find on another one (My-Prompt-Manager-j6ge)
 */
const keptAsStored = (value: unknown, maxLength: number): string | undefined => {
  const sanitized = sanitizeTextValue(value, maxLength);
  return sanitized === value ? sanitized : undefined;
};

const sanitizeNumericValue = (value: unknown): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return undefined;
  }
  return value;
};

/**
 * The attributes `keeps` keeps, each name and value read as stored and again once sanitized, whole
 * (sanitizeWholeValue)
 */
const sanitizeStringRecord = (
  value: unknown,
  { maxEntries, maxKeyLength, maxValueLength, keeps }: {
    maxEntries: number;
    maxKeyLength: number;
    maxValueLength: number;
    keeps: (name: string, value: string) => boolean;
  }
): Record<string, string> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([key]) => typeof key === 'string')
    .slice(0, maxEntries)
    .map(([key, rawValue]) => {
      if (typeof rawValue !== 'string' || !keeps(key, rawValue)) {
        return null;
      }
      const sanitizedKey = sanitizeWholeValue(key, maxKeyLength);
      const sanitizedValue = sanitizeWholeValue(rawValue, maxValueLength);

      if (!sanitizedKey || !sanitizedValue || !keeps(sanitizedKey, sanitizedValue)) {
        return null;
      }

      return [sanitizedKey, sanitizedValue] as const;
    })
    .filter((entry): entry is readonly [string, string] => entry !== null);

  return Object.fromEntries(entries);
};

/** The class names of a fingerprint, each read as stored (keptAsStored), without repeats and in order */
const keptClassPatterns = (value: unknown, { maxEntries, maxItemLength }: { maxEntries: number; maxItemLength: number }): string[] => {
  const names = (Array.isArray(value) ? value : [])
    .map((name) => keptAsStored(name, maxItemLength))
    .filter((name) => name !== undefined)
    .slice(0, maxEntries);
  return Array.from(new Set(names)).sort();
};

/**
 * The fingerprint a configuration code holds, going out or coming in: only what a pick keeps now
 * (src/utils/pickedValues.ts). A fingerprint stored or shared before ticket My-Prompt-Manager-je37
 * can hold the page's address, the element's text (which can be the user's draft) and values that
 * are not identifiers: none of them is kept.
 */
const sanitizeFingerprint = (fingerprint: unknown): ElementFingerprint | undefined => {
  if (!fingerprint || typeof fingerprint !== 'object' || Array.isArray(fingerprint)) {
    return undefined;
  }

  const input = fingerprint as Partial<ElementFingerprint> & {
    primary?: Partial<ElementFingerprint['primary']>;
    secondary?: Partial<ElementFingerprint['secondary']>;
    content?: Partial<ElementFingerprint['content']>;
    context?: Partial<ElementFingerprint['context']>;
    attributes?: Record<string, unknown>;
    classPatterns?: unknown;
    meta?: Partial<ElementFingerprint['meta']>;
  };

  // A tag with a space at an end is no element's: trimmed, it would be another's. One too long is cut, and finds nothing
  const typedTag: unknown = input.secondary?.tagName;
  const tagName = sanitizeTextValue(typedTag, 40);
  if (!tagName || sanitizeText(typedTag) !== typedTag) {
    return undefined;
  }

  const sanitized: ElementFingerprint = {
    primary: {},
    secondary: {
      tagName
    },
    content: {},
    context: {},
    attributes: {},
    meta: {
      generatedAt: Date.now(),
      confidence: 'low'
    }
  };

  const primarySource: Partial<ElementFingerprint['primary']> = input.primary ?? {};
  const primaryKeys = ['id', 'dataTestId', 'dataId', 'name'] as const;
  for (const key of primaryKeys) {
    const value = keptIdentifier(primarySource[key]);
    if (value) {
      sanitized.primary[key] = value;
    }
  }
  const ariaLabel = keptLabel(primarySource.ariaLabel, 160);
  if (ariaLabel) {
    sanitized.primary.ariaLabel = ariaLabel;
  }

  const secondarySource: Partial<ElementFingerprint['secondary']> = input.secondary ?? {};
  const secondaryKeys = ['type', 'role'] as const;
  for (const key of secondaryKeys) {
    const value = keptAsStored(secondarySource[key], 120);
    if (value) {
      sanitized.secondary[key] = value;
    }
  }
  const placeholder = keptLabel(secondarySource.placeholder, 120);
  if (placeholder) {
    sanitized.secondary.placeholder = placeholder;
  }

  // The element's text is never kept: `content` stays empty

  if (input.context) {
    const context: Partial<ElementFingerprint['context']> = input.context;
    const contextIdentifierKeys = ['parentId', 'parentDataTestId'] as const;
    for (const key of contextIdentifierKeys) {
      const value = keptIdentifier(context[key]);
      if (value) {
        sanitized.context[key] = value;
      }
    }
    const parentTagName = keptAsStored(context.parentTagName, 40);
    if (parentTagName) {
      sanitized.context.parentTagName = parentTagName;
    }

    const contextNumberKeys = ['siblingIndex', 'siblingCount', 'depth'] as const;
    for (const key of contextNumberKeys) {
      const value = sanitizeNumericValue(context[key]);
      if (value !== undefined) {
        sanitized.context[key] = value;
      }
    }
  }

  sanitized.attributes = sanitizeStringRecord(input.attributes, {
    maxEntries: 20,
    maxKeyLength: 60,
    maxValueLength: 160,
    keeps: keepsAttribute
  });

  const classPatterns = keptClassPatterns(input.classPatterns, {
    maxEntries: 20,
    maxItemLength: 80
  });
  if (classPatterns.length > 0) {
    sanitized.classPatterns = classPatterns;
  }

  // The page's address is never kept: `meta` holds no `url`
  const meta: Partial<ElementFingerprint['meta']> = input.meta ?? {};
  const generatedAt = sanitizeNumericValue(meta.generatedAt);
  const confidence = meta.confidence;

  sanitized.meta = {
    generatedAt: generatedAt ?? Date.now(),
    confidence: confidence === 'high' || confidence === 'medium' || confidence === 'low' ? confidence : 'low'
  };

  return sanitized;
};

const clampNumber = (value: number, min: number, max: number): number => {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(Math.max(value, min), max);
};

/**
 * The selector as selectorKeepsOnlyKeptValues reads it: each comment and each url() not quoted as one
 * space. The browser reads no id and no attribute in either, and a quote there opens no quoted value,
 * while that rule reads characters: `main /* box #1 *\/ textarea` would name the id 1, and a quote in a
 * comment could hide the value after it. isSelectorSafe takes both since My-Prompt-Manager-b9sb
 */
const withoutCommentsAndUrls = (selector: string): string =>
  tokenizeCss(selector)
    .map((token) => (token.type === 'comment' || token.type === 'url' || token.type === 'bad-url' ? ' ' : token.source))
    .join('');

/**
 * The tags of HTML, SVG and MathML, in lower case. Not MathML's `mi`, `mn`, `mo` and `ms`, which are names too
 * (`#Jane Mo`), nor its content markup, which is made of ordinary words (`real`, `card`)
 */
const KNOWN_TAGS: ReadonlySet<string> = new Set((
  'a abbr acronym address applet area article aside audio b base basefont bdi bdo big blink blockquote body br button canvas caption '
  + 'center cite code col colgroup data datalist dd del details dfn dialog dir div dl dt em embed fieldset figcaption figure font '
  + 'footer form frame frameset h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd label legend li link main '
  + 'map mark marquee menu meta meter nav nobr noframes noscript object ol optgroup option output p param picture pre progress q rp '
  + 'rt ruby s samp script search section select slot small source span strike strong style sub summary sup svg table tbody td '
  + 'template textarea tfoot th thead time title tr track tt u ul var video wbr '
  + 'altglyph altglyphdef altglyphitem animate animatecolor animatemotion animatetransform circle clippath cursor defs desc discard '
  + 'ellipse feblend fecolormatrix fecomponenttransfer fecomposite feconvolvematrix fediffuselighting fedisplacementmap '
  + 'fedistantlight fedropshadow feflood fefunca fefuncb fefuncg fefuncr fegaussianblur feimage femerge femergenode femorphology '
  + 'feoffset fepointlight fespecularlighting fespotlight fetile feturbulence filter foreignobject g glyph glyphref hkern image line '
  + 'lineargradient marker mask metadata mpath path pattern polygon polyline radialgradient rect set stop switch symbol text textpath '
  + 'tref tspan use view vkern '
  + 'annotation maction maligngroup malignmark math menclose merror mfenced mfrac mglyph mlabeledtr mlongdiv mmultiscripts mover '
  + 'mpadded mphantom mprescripts mroot mrow mscarries mscarry msgroup msline mspace msqrt msrow mstack mstyle msub msubsup msup '
  + 'mtable mtd mtext mtr munder munderover none semantics'
).split(' '));

/** The tag of a site's own element, which always has a dash and no capital: an address with a dash is none */
const CUSTOM_ELEMENT_TAG = /^[a-z][^A-Z@]*-[^A-Z@]*$/;

/**
 * Whether a selector goes on with words that are no tag, set apart from an id by a space: the rest of an id that
 * holds a space (`#Jane Doe`). 1.3.0 to 2.0.1 escaped the punctuation of an id, not its spaces, so such a
 * selector never found the element, but names what the page wrote in its id: a person, or an address, whose
 * escapes are read here (My-Prompt-Manager-j6ge). An id that starts with a space left a `#` alone (`# Jane Doe`).
 * The other combinators and the punctuation of a selector end the id: `#chat > message` is a path
 */
export const holdsRestOfId = (tokens: readonly CssToken[]): boolean => {
  let afterId = false;
  return tokens.some((token, index) => {
    const isApart = afterId && tokens[index - 1]?.type === 'whitespace';
    switch (token.type) {
      case 'hash':
        afterId = true;
        return false;
      case 'whitespace':
      case 'comment':
        return false;
      case 'ident':
        return isApart && !KNOWN_TAGS.has(token.value.toLowerCase()) && !CUSTOM_ELEMENT_TAG.test(token.value);
      case 'number':
      case 'dimension':
        return isApart;
      default:
        if (isApart && isDelim(token, '-')) {
          return true;
        }
        afterId = isDelim(token, '#');
        return false;
    }
  });
};

const sanitizePositioning = (positioning: CustomSitePositioning): CustomSitePositioning => {
  const typed = sanitizeSelector(positioning.selector);
  // A selector a pick stored before ticket My-Prompt-Manager-je37 can name a value of the page (an id
  // that is a token, a draft copied into an attribute): it is left out, and only the fingerprint can
  // place the button. With no fingerprint either, the configuration has no element and is refused.
  // A selector longer than isSelectorSafe allows is kept as it is, unread, and refused as unsafe
  const keepsOnlyKeptValues = () => selectorKeepsOnlyKeptValues(withoutCommentsAndUrls(typed)) && !holdsRestOfId(tokenizeCss(typed));
  const selector = typed.length > MAX_SELECTOR_LENGTH || keepsOnlyKeptValues() ? typed : '';
  const sanitized: CustomSitePositioning = {
    mode: 'custom',
    selector,
    placement: positioning.placement,
    offset: positioning.offset ? {
      x: clampNumber(positioning.offset.x, -MAX_OFFSET, MAX_OFFSET),
      y: clampNumber(positioning.offset.y, -MAX_OFFSET, MAX_OFFSET)
    } : undefined,
    zIndex: positioning.zIndex !== undefined ? clampNumber(positioning.zIndex, 0, MAX_Z_INDEX) : undefined,
    // A description cleaned to nothing is none, as a configuration code carries it (configToPayload)
    description: sanitizeLabel(positioning.description, 160) || undefined
  };

  const fingerprint = sanitizeFingerprint(positioning.fingerprint);
  if (fingerprint) {
    sanitized.fingerprint = fingerprint;
  }

  if (sanitized.offset && sanitized.offset.x === 0 && sanitized.offset.y === 0) {
    delete sanitized.offset;
  }

  if (sanitized.selector && sanitized.selector.length === 0) {
    // Don't delete selector as it's required, set to empty string instead
    sanitized.selector = '';
  }

  if (sanitized.zIndex === 0) {
    delete sanitized.zIndex;
  }

  return sanitized;
};

/** Only the ASCII letters in lower case, as the browser compares the name of a pseudo-class */
const asciiLowerCase = (text: string): string => text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

/** Whether the token, right after a colon, is a pseudo-class the browser knows: its name, escapes read, in any case */
const startsPseudoClass = (token: CssToken | undefined): boolean =>
  (token?.type === 'ident' && PSEUDO_CLASSES.has(asciiLowerCase(token.value))) ||
  (token?.type === 'function' && FUNCTIONAL_PSEUDO_CLASSES.has(asciiLowerCase(token.value)));

/**
 * The name of a function that can open a url, escapes read: one that ends in "url", in any case, the tabs and
 * line breaks an escape writes nothing inside it, a space after it too (`URL(`, `url\20(`, `ur\9 l(`,
 * `a\9 url(`). No pseudo-class has a name that ends so
 */
const URL_FUNCTION = /u[\t\n\r]*r[\t\n\r]*l\s*$/i;

/**
 * Whether the token, after `previous`, is one a declaration holds and no selector does: a url, broken too; a
 * brace; a ";"; a "!" (`!important`); a "(" that opens no function (`url (a.htc)`, `url/**\/(a.htc)`); a function
 * after anything but a colon, where a selector has only a pseudo-class's (`u/**\/rl(a.htc)`, `x(a)`), or one that
 * opens a url after it (`:url("a.htc")`, `URL_FUNCTION`). A quoted value or a comment is a token of its own, none
 * of these, and so is a name: a "(" escaped in one is a part of it, for CSS 2.1 too, and opens nothing
 * (`.url\(1\)`, `.bg-\[url\(\/a\.png\)\]`)
 */
const isDeclarationToken = (token: CssToken, previous: CssToken | undefined): boolean => {
  switch (token.type) {
    case 'url':
    case 'bad-url':
    case '{':
    case '}':
    case 'semicolon':
    case '(':
      return true;
    case 'function':
      return previous?.type !== 'colon' || URL_FUNCTION.test(token.value);
    case 'delim':
      return token.value === '!';
    default:
      return false;
  }
};

/**
 * The selector's text for the behavior: check, each token from `read`, but a quoted value as nothing but its
 * quotes and, when `pseudoClasses`, the colon of a pseudo-class the browser knows as nothing:
 * `.behavior:hover` or `behavior:nth-of-type(2)` is a name and a pseudo-class, a selector, where
 * `behavior: url(a.htc)` and `div behaviou\72:x` are not
 */
const behaviorText = (tokens: readonly CssToken[], read: (token: CssToken) => string, pseudoClasses: boolean): string =>
  tokens
    .map((token, index) => {
      if (token.type === 'string' || token.type === 'bad-string') {
        return '""';
      }
      return pseudoClasses && token.type === 'colon' && startsPseudoClass(tokens[index + 1]) ? '' : read(token);
    })
    .join('');

/**
 * Whether the selector holds what a declaration holds and no selector does: a token of one
 * (`isDeclarationToken`), or a ")" that closes nothing, as a url's does when its "(" is escaped (`url\28 a.htc)`).
 * Chromium parses such text only inside :is() or :where(), which drop what they cannot read, so what is refused
 * for it costs no selector (tests/e2e/storage/custom-site-selector.spec.ts)
 */
const holdsDeclaration = (tokens: readonly CssToken[]): boolean => {
  let open = 0;
  return tokens.some((token, index) => {
    if (token.type === 'function') {
      open += 1;
    } else if (token.type === ')') {
      open -= 1;
    }
    return open < 0 || isDeclarationToken(token, tokens[index - 1]);
  });
};

/** An escape: a backslash, then a code point in up to six hex digits and the space that may end them, or any other one */
const ESCAPE = /\\(?:([\da-f]{1,6})[ \t\n\r\f]?|([\s\S]))/gi;

/**
 * The text with the escapes of a letter, a digit, "-" and "_" read, wherever they are, and every other as typed,
 * so none becomes a quote or the end of a comment
 */
const withNameEscapesRead = (text: string): string =>
  text.replace(ESCAPE, (asTyped, hex: string | undefined, typed: string | undefined) => {
    const character = typed ?? String.fromCharCode(Math.min(Number.parseInt(hex ?? '', 16), 0x80));
    return /[-\w]/.test(character) ? character : asTyped;
  });

/**
 * Whether the selector holds behavior: (`IE_BEHAVIOR`) outside a quoted value, but before a pseudo-class the
 * browser knows (My-Prompt-Manager-t917): in its text as typed, a comment's text included, or as the browser
 * reads it, escapes read (`behaviou\72:`) and a comment as a line feed, which is nothing inside the name and
 * ends the one before it (`behavi/**\/our:`, `behaviour/**\/:`, `a/**\/behavi/**\/our:`,
 * My-Prompt-Manager-g0sm). As read, the tabs and line breaks an escape writes are left out, as
 * `SCRIPT_PATTERNS` reads them, so what My-Prompt-Manager-b9sb refused that way stays refused
 * (`div behavio\9 r:url(a.htc)`).
 *
 * A pseudo-class makes a selector, and a quoted value a text, only of a selector's text. In one that holds a
 * declaration's (`holdsDeclaration`), behavior: is refused before any name (`behavior:hover url(a.htc)`,
 * `div{behavior:active}`), and wherever it is typed, with escapes or not, in a quoted value or an id too
 * (My-Prompt-Manager-g0sm): CSS 2.1, which Internet Explorer read, pairs the quotes after a broken url
 * otherwise than Chromium, so it reads a declaration where Chromium reads a quoted value
 * (`url(a "x)" );behavior:url(c.htc)`), and My-Prompt-Manager-b9sb refused one in an id
 * (`#\2d ms-behavior:url(a.htc)`), which without such text names an element (`#\2d ms-behavior:hover`)
 */
const holdsIeBehavior = (tokens: readonly CssToken[]): boolean => {
  const declaration = holdsDeclaration(tokens);
  const texts = [
    // As typed, a line feed is a form feed preprocessed: a space for the browser, not a comment
    behaviorText(tokens, (token) => token.source.replaceAll('\n', ' '), !declaration),
    behaviorText(tokens, (token) => (token.type === 'comment' ? '\n' : readingOf(token).replace(URL_DROPPED_CHARACTERS, '')), !declaration)
  ];
  if (declaration) {
    texts.push(withNameEscapesRead(tokens.map((token) => token.source).join('')));
  }
  return texts.some((text) => IE_BEHAVIOR.test(text));
};

/**
 * The attributes whose quoted value is text of the page: a label's, `placeholder` or `aria-label`, which a user
 * writes in a selector or a configuration code brings, and a data- attribute's, which the Element picker writes
 * too. The name typed with no escape
 */
const LABEL_ATTRIBUTE = /^(?:placeholder|aria-label|data-[^\\]+)$/i;

/**
 * Whether the token at `index` is the value of a label or of a data- attribute, `[placeholder="…"]` or
 * `[data-placeholder="…"]`: the closed quoted value a LABEL_ATTRIBUTE is compared with, no escape in it, nothing
 * else between the brackets, the form the Element picker writes a data- attribute's in. What it holds is what
 * the page shows, which can be about JavaScript, and the browser only compares it (My-Prompt-Manager-e4wq). An
 * `href` or a `style` is not one: script is refused there, though a selector runs none of it
 */
const isLabelValue = (tokens: readonly CssToken[], index: number): boolean => {
  const token = tokens[index];
  const name = tokens[index - 2] as CssToken | undefined;
  return (
    token.type === 'string' &&
    !token.source.includes('\\') &&
    isDelim(tokens[index - 1], '=') &&
    name?.type === 'ident' &&
    LABEL_ATTRIBUTE.test(name.source) &&
    tokens[index - 3]?.type === '[' &&
    tokens[index + 1]?.type === ']'
  );
};

/**
 * A tag that ends in a script word and is longer, as a custom element's can be (`x-javascript`), typed with no
 * escape. Not after U+0080 to U+009F, which end a name for CSS 2.1, so for Internet Explorer
 */
const LONGER_SCRIPT_TAG = /^[a-z][^\\\u0080-\u009F]*(?:java|vb)script$/i;

/** The combinators written as a sign; a descendant's is whitespace */
const COMBINATORS: ReadonlySet<string> = new Set(['>', '+', '~']);

/** Whether a tag can come right after the token: nothing, a space, a ",", a combinator, or a pseudo-class's "(" */
const comesBeforeTag = (token: CssToken | undefined): boolean =>
  token === undefined ||
  token.type === 'whitespace' ||
  token.type === 'comma' ||
  token.type === 'function' ||
  (token.type === 'delim' && COMBINATORS.has(token.value));

/**
 * Whether the token at `index` is the colon between a LONGER_SCRIPT_TAG and a pseudo-class the browser knows, as
 * the Element picker writes them in a path (`x-javascript:nth-of-type(2) > textarea`, My-Prompt-Manager-e4wq): a
 * tag and a pseudo-class, as after `x-behavior` (My-Prompt-Manager-t917). `javascript:hover` is not one: it is
 * the scheme itself
 */
const isScriptTagColon = (tokens: readonly CssToken[], index: number): boolean => {
  const tag = tokens[index - 1] as CssToken | undefined;
  return (
    tokens[index].type === 'colon' &&
    tag?.type === 'ident' &&
    LONGER_SCRIPT_TAG.test(tag.source) &&
    comesBeforeTag(tokens[index - 2]) &&
    startsPseudoClass(tokens[index + 1])
  );
};

/**
 * Whether the selector holds a script word (`SCRIPT_PATTERNS`), in its text as typed or as the browser reads it
 * (`readingOf`), the tabs and line breaks an escape writes left out, as the URL parser drops them. Not in a
 * label's value (`isLabelValue`), nor at the end of a longer tag before a pseudo-class (`isScriptTagColon`),
 * unless the selector holds a declaration's text (`holdsDeclaration`): Internet Explorer, which read CSS 2.1,
 * pairs the quotes after a broken url otherwise, so what Chrome reads as a quoted value it could read as a
 * declaration (`url(a "x)" [data-x="y);z:url(javascript:alert(1))"]`)
 */
const holdsScriptWord = (tokens: readonly CssToken[]): boolean => {
  const declaration = holdsDeclaration(tokens);
  const isOfSelector = (index: number): boolean => !declaration && (isLabelValue(tokens, index) || isScriptTagColon(tokens, index));
  // A pair of quotes in its place, which is part of no script word
  const textOfTokens = (read: (token: CssToken) => string): string =>
    tokens.map((token, index) => (isOfSelector(index) ? '""' : read(token))).join('');
  const texts = [textOfTokens((token) => token.source), textOfTokens(readingOf).replace(URL_DROPPED_CHARACTERS, '')];
  return SCRIPT_PATTERNS.some((pattern) => texts.some((text) => pattern.test(text)));
};

/**
 * Whether a Custom site's selector may be stored and shared: refused, never rewritten. A selector is used
 * only in `querySelector` and `matches` and shown as React text, so none of these checks guards an HTML
 * sink. They keep out of a selector what no selector needs: a "<" the browser reads as markup, an event
 * handler written after a "<", an event handler attribute compared with a value, and script words. A
 * "<" escaped or inside a quoted value, a url() or a comment that closes stays, as a character the
 * browser matches, and so does a script word in an id or in the quoted value of a label
 * (`[placeholder="Ask about JavaScript: closures"]`) or at the end of a longer tag before a pseudo-class
 * (`x-javascript:nth-of-type(2)`), behavior: at the end of a longer name, or, in a selector's text, in a quoted
 * value or before a pseudo-class, and "on…=" inside a word after a "<" (`month=`).
 *
 * A selector that is empty, over 300 characters, or holds a line break, a tab or a NUL character is
 * refused. Any other is read as the browser reads it, as CSS tokens (`tokenizeCss`,
 * My-Prompt-Manager-b9sb), and refused when it holds:
 *
 * - a "<" that is markup (`holdsMarkup`);
 * - "on" where a name starts, letters and "=" after a "<" in its text as typed (`EVENT_HANDLER_MARKUP`),
 *   which catches markup spread over two values or a value and a comment
 *   (`[title="<details "] /* open ontoggle=x *\/`);
 * - a script pattern (`SCRIPT_PATTERNS`) in its text as typed or as the browser reads it (`readingOf`:
 *   escapes read, an id as typed, comments left out, and the tabs and line breaks an escape writes left
 *   out too, as the URL parser drops them: `java\73 cript:`, `java\9 script:`), but, in a selector that holds
 *   none of a declaration's text, in the quoted value of a label or a data- attribute, typed with no escape, or
 *   at the end of a longer tag before a pseudo-class the browser knows (`holdsScriptWord`);
 * - behavior: as a whole name (-ms-behavior:, _behavior: and -behavior: too), but, in a selector that holds
 *   none of a declaration's text, in a quoted value or before a pseudo-class the browser knows
 *   (`holdsIeBehavior`). A declaration's text (`holdsDeclaration`): a url (split by a comment or a space, or its
 *   name spelled with escapes, too), a "(" that opens no function, a ")" that closes nothing, a function after
 *   anything but a colon, a brace, ";" or "!";
 * - an event handler (`namesEventHandler`).
 *
 * A comment or a url() is no fault in itself: the tokens say where each starts and ends, and that a quote
 * inside either opens no quoted value. So `textarea[data-placeholder="/api/*"]`,
 * `textarea[data-placeholder="url(x)"]`, `#curl\(1\)` and `#javascript\:void\(0\)`, which the Element
 * picker wrote before My-Prompt-Manager-je37, are taken, and a "<" after a quote inside a comment is
 * refused, bare as the browser reads it. A configuration code leaves out those four all the same, before
 * this check: they name an id or a value a pick no longer keeps (sanitizePositioning).
 */
export const isSelectorSafe = (selector: string): boolean => {
  if (!selector || selector.trim().length === 0) {
    return false;
  }

  if (selector.length > MAX_SELECTOR_LENGTH) {
    return false;
  }

  if (CONTROL_CHARACTER_PATTERN.test(selector) || selector.includes(NULL_CHARACTER)) {
    return false;
  }

  const tokens = tokenizeCss(selector);
  return (
    !tokens.some(holdsMarkup) &&
    !EVENT_HANDLER_MARKUP.test(selector) &&
    !holdsScriptWord(tokens) &&
    !holdsIeBehavior(tokens) &&
    !namesEventHandler(tokens)
  );
};

export const sanitizeConfiguration = (config: CustomSiteConfiguration): CustomSiteConfiguration => {
  const hostname = sanitizeText(config.hostname).toLowerCase();
  const displayName = sanitizeLabel(config.displayName, 80);

  const sanitizedConfig: CustomSiteConfiguration = {
    hostname,
    displayName
  };

  if (config.positioning) {
    sanitizedConfig.positioning = sanitizePositioning(config.positioning);
  }

  return sanitizedConfig;
};

export const detectMaliciousContent = (config: CustomSiteConfiguration): SecurityWarning[] => {
  const warnings: SecurityWarning[] = [];

  if (!HOSTNAME_PATTERN.test(config.hostname)) {
    warnings.push({
      field: 'hostname',
      message: 'Hostname does not look like a valid public domain.',
      severity: 'error'
    });
  }

  if (config.positioning?.selector && !isSelectorSafe(config.positioning.selector)) {
    warnings.push({
      field: 'positioning.selector',
      message: 'Selector contains potentially unsafe patterns.',
      severity: 'error'
    });
  }

  if (config.positioning?.description && config.positioning.description.length > 160) {
    warnings.push({
      field: 'positioning.description',
      message: 'Description is too long and was truncated for safety.',
      severity: 'warning'
    });
  }

  return warnings;
};
