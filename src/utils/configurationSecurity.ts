import type {
  CustomSiteConfiguration,
  CustomSitePositioning,
  ElementFingerprint,
  SecurityWarning
} from '../types';

import { type CssToken, tokenizeCss } from './cssTokenizer';

const MAX_OFFSET = 500;
const MAX_Z_INDEX = 2147483647;
export const HOSTNAME_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
const MAX_SELECTOR_LENGTH = 300;
/** Script in a selector: a javascript: or vbscript: url, the expression() of old Internet Explorer, a backtick */
const SCRIPT_PATTERNS: readonly RegExp[] = [/javascript\s*:/i, /vbscript\s*:/i, /expression\s*\(/i, /`/];
/**
 * The behavior: property of old Internet Explorer (behaviour: too). Chrome never reads it; it is refused
 * outside a quoted value only, where a placeholder the Element picker writes can hold the word
 * (`[data-placeholder="Expected behavior: it works"]`)
 */
const IE_BEHAVIOR = /behaviou?r\s*:/i;
/** A tab or a line break, which the browser's URL parser drops wherever they are in a url */
const URL_DROPPED_CHARACTERS = /[\t\n\r]/g;
/** An event handler written as markup: a "<", then "on", letters and "=" */
const EVENT_HANDLER_MARKUP = /<[\s\S]*on[a-z]+\s*=/i;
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
 * control character inside spoils). A "<" escaped (`#a\<b`, as the Element picker escapes an id), or
 * inside a quoted value, a url() or a comment that closes, is a character of it.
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
 * Element picker escapes the punctuation of one (`#javascript\:void\(0\)`), where reading the escapes
 * would make a script word of it. A hash is never a value: the browser takes no hash in an attribute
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
 * the Element picker writes `#onclick\=x` for the id onclick=x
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
 * writes `[data-href="/c?conversation=1"]`. A name that only holds "on" (`[data-content="composer"]`,
 * `[aria-controls="chat"]`) names no event handler.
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
 * The text as typed, trimmed and cut to `maxLength` characters; a value that is not text is none. Nothing
 * is escaped or removed: the popup shows the text as React text and the content script compares it with
 * the page's own text or reads it as a selector, so nothing parses it as HTML, and "Tom & Jerry <3"
 * stays so (My-Prompt-Manager-13zv). A cut that ends on a space is trimmed too, so text cleaned once
 * comes out of a second cleaning unchanged: a configuration code gives back the configuration it
 * carried, which its decoding cleans again.
 */
const sanitizeText = (value: unknown, maxLength = Number.POSITIVE_INFINITY): string =>
  typeof value === 'string' ? value.trim().slice(0, maxLength).trimEnd() : '';

const sanitizeTextValue = (value: unknown, maxLength = 200): string | undefined => {
  const sanitized = sanitizeText(value, maxLength);
  return sanitized.length > 0 ? sanitized : undefined;
};

const sanitizeNumericValue = (value: unknown): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return undefined;
  }
  return value;
};

const sanitizeStringRecord = (
  value: unknown,
  { maxEntries, maxKeyLength, maxValueLength }: { maxEntries: number; maxKeyLength: number; maxValueLength: number }
): Record<string, string> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([key]) => typeof key === 'string')
    .slice(0, maxEntries)
    .map(([key, rawValue]) => {
      const sanitizedKey = sanitizeTextValue(key, maxKeyLength);
      const sanitizedValue = sanitizeTextValue(rawValue, maxValueLength);

      if (!sanitizedKey || !sanitizedValue) {
        return null;
      }

      return [sanitizedKey, sanitizedValue] as const;
    })
    .filter((entry): entry is readonly [string, string] => entry !== null);

  return Object.fromEntries(entries);
};

const sanitizeStringArray = (
  value: unknown,
  { maxEntries, maxItemLength }: { maxEntries: number; maxItemLength: number }
): string[] | undefined => {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const sanitized = value
    .map(item => sanitizeTextValue(item, maxItemLength))
    .filter((item): item is string => typeof item === 'string')
    .slice(0, maxEntries);

  if (sanitized.length === 0) {
    return undefined;
  }

  return Array.from(new Set(sanitized)).sort();
};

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

  const tagName = sanitizeTextValue(input.secondary?.tagName, 40);
  if (!tagName) {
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
      url: '',
      confidence: 'low'
    }
  };

  const primarySource: Partial<ElementFingerprint['primary']> = input.primary ?? {};
  const primaryKeys = ['id', 'dataTestId', 'dataId', 'name', 'ariaLabel'] as const;
  for (const key of primaryKeys) {
    const value = sanitizeTextValue(primarySource[key], 160);
    if (value) {
      sanitized.primary[key] = value;
    }
  }

  const secondarySource: Partial<ElementFingerprint['secondary']> = input.secondary ?? {};
  const secondaryKeys = ['type', 'role', 'placeholder'] as const;
  for (const key of secondaryKeys) {
    const value = sanitizeTextValue(secondarySource[key], 120);
    if (value) {
      sanitized.secondary[key] = value;
    }
  }

  const contentSource: Partial<ElementFingerprint['content']> = input.content ?? {};
  const contentEntries: Array<[keyof ElementFingerprint['content'], number]> = [
    ['textContent', 200],
    ['textHash', 128]
  ];
  for (const [key, maxLength] of contentEntries) {
    const value = sanitizeTextValue(contentSource[key], maxLength);
    if (value) {
      sanitized.content[key] = value;
    }
  }

  if (input.context) {
    const context: Partial<ElementFingerprint['context']> = input.context;
    const contextStringEntries: Array<[Extract<keyof ElementFingerprint['context'], 'parentId' | 'parentDataTestId' | 'parentTagName'>, number]> = [
      ['parentId', 160],
      ['parentDataTestId', 160],
      ['parentTagName', 40]
    ];
    for (const [key, maxLength] of contextStringEntries) {
      const value = sanitizeTextValue(context[key], maxLength);
      if (value) {
        sanitized.context[key] = value;
      }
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
    maxValueLength: 160
  });

  const classPatterns = sanitizeStringArray(input.classPatterns, {
    maxEntries: 20,
    maxItemLength: 80
  });
  if (classPatterns) {
    sanitized.classPatterns = classPatterns;
  }

  const meta: Partial<ElementFingerprint['meta']> = input.meta ?? {};
  const generatedAt = sanitizeNumericValue(meta.generatedAt);
  const metaUrl = sanitizeTextValue(meta.url, 2048);
  const confidence = meta.confidence;

  sanitized.meta = {
    generatedAt: generatedAt ?? Date.now(),
    url: metaUrl ?? '',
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

const sanitizePositioning = (positioning: CustomSitePositioning): CustomSitePositioning => {
  const selector = sanitizeText(positioning.selector);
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
    description: sanitizeText(positioning.description, 160) || undefined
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

/** A quoted value as nothing but its quotes, for a check that reads only outside quoted values */
const withoutQuotedValue = (read: (token: CssToken) => string) => (token: CssToken): string =>
  token.type === 'string' || token.type === 'bad-string' ? '""' : read(token);

/**
 * Whether a Custom site's selector may be stored and shared: refused, never rewritten. A selector is used
 * only in `querySelector` and `matches` and shown as React text, so none of these checks guards an HTML
 * sink. They keep out of a selector what no selector needs: a "<" the browser reads as markup, an event
 * handler written after a "<", an event handler attribute compared with a value, and script words. A
 * "<" escaped or inside a quoted value, a url() or a comment that closes stays, as a character the
 * browser matches, and so does a script word in an id, or behavior: in a quoted value.
 *
 * A selector that is empty, over 300 characters, or holds a line break, a tab or a NUL character is
 * refused. Any other is read as the browser reads it, as CSS tokens (`tokenizeCss`,
 * My-Prompt-Manager-b9sb), and refused when it holds:
 *
 * - a "<" that is markup (`holdsMarkup`);
 * - "on", letters and "=" after a "<" in its text as typed (`EVENT_HANDLER_MARKUP`), which catches markup
 *   spread over two values or a value and a comment (`[title="<details "] /* open ontoggle=x *\/`);
 * - a script pattern (`SCRIPT_PATTERNS`) in its text as typed or as the browser reads it (`readingOf`:
 *   escapes read, an id as typed, comments left out, and the tabs and line breaks an escape writes left
 *   out too, as the URL parser drops them: `java\73 cript:`, `java\9 script:`);
 * - behavior: (`IE_BEHAVIOR`) read the same two ways, outside a quoted value;
 * - an event handler (`namesEventHandler`).
 *
 * A comment or a url() is no fault in itself: the tokens say where each starts and ends, and that a quote
 * inside either opens no quoted value. So the Element picker's `textarea[data-placeholder="/api/*"]`,
 * `textarea[data-placeholder="url(x)"]`, `#curl\(1\)` and `#javascript\:void\(0\)` are taken, and a "<"
 * after a quote inside a comment is refused, bare as the browser reads it.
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
  const reading = tokens.map(readingOf).join('').replace(URL_DROPPED_CHARACTERS, '');
  const typedOutsideQuotes = tokens.map(withoutQuotedValue((token) => token.source)).join('');
  const readingOutsideQuotes = tokens.map(withoutQuotedValue(readingOf)).join('').replace(URL_DROPPED_CHARACTERS, '');
  return (
    !tokens.some(holdsMarkup) &&
    !EVENT_HANDLER_MARKUP.test(selector) &&
    !SCRIPT_PATTERNS.some((pattern) => pattern.test(selector) || pattern.test(reading)) &&
    !IE_BEHAVIOR.test(typedOutsideQuotes) &&
    !IE_BEHAVIOR.test(readingOutsideQuotes) &&
    !namesEventHandler(tokens)
  );
};

export const sanitizeConfiguration = (config: CustomSiteConfiguration): CustomSiteConfiguration => {
  const hostname = sanitizeText(config.hostname).toLowerCase();
  const displayName = sanitizeText(config.displayName, 80);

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
