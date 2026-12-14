import type {
  CustomSiteConfiguration,
  CustomSitePositioning,
  ElementFingerprint,
  SecurityWarning
} from '../types';

import { keepsAttribute, keepsIdentifier, keepsLabel, MAX_SELECTOR_LENGTH, selectorKeepsOnlyKeptValues } from './pickedValues';

const MAX_OFFSET = 500;
const MAX_Z_INDEX = 2147483647;
export const HOSTNAME_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
const UNSAFE_SELECTOR_PATTERNS: RegExp[] = [
  /javascript\s*:/i,
  /vbscript\s*:/i,
  /expression\s*\(/i,
  /behaviour\s*:/i,
  /url\s*\(\s*["']?\s*javascript:/i,
  /[`]/,
  /on[a-z]+\s*=\s*/i
];

const CONTROL_CHARACTER_PATTERN = /[\r\n\t]/;
const NULL_CHARACTER = String.fromCharCode(0);
/** The line breaks of CSS, which end a quoted value that has not ended (CSS Syntax, consume a string token) */
const CSS_NEWLINES = new Set(['\n', '\r', '\f']);
/** A CSS escape: a backslash and up to six hex digits, with the one space that may end them, or any one character */
const CSS_ESCAPE = /\\(?:([0-9a-f]{1,6})[ \t\n\r\f]?|([\s\S]))/gi;
const MAX_CODE_POINT = 0x10ffff;

/** The selector with its escapes read as the characters they stand for, as the browser reads them */
const withoutEscapes = (selector: string): string =>
  selector.replace(CSS_ESCAPE, (_escape, hex: string | undefined, character: string | undefined) => {
    if (hex === undefined) {
      return character ?? '';
    }
    const codePoint = Number.parseInt(hex, 16);
    return codePoint > 0 && codePoint <= MAX_CODE_POINT ? String.fromCodePoint(codePoint) : '\uFFFD';
  });

/**
 * Whether the selector holds "/*" or "url(" anywhere, inside a quoted value too (My-Prompt-Manager-13zv).
 * In a comment or a url() not quoted, a quote opens no quoted value for the browser, while
 * hasMarkupAngleBracket opens one at every quote it meets outside another, so it could take a "<" after
 * that quote for a character of a value: its reading of quotes is the browser's only in a selector that
 * holds neither. The check reads characters, not CSS tokens: "/*" as written, and "url(" in any case once
 * each escape is read as the character it stands for, so `u\rl(` and `\75 rl(` are refused. It refuses
 * more than it must: a quoted value that holds either, or an id that holds "url(", both of which the
 * Element picker wrote before My-Prompt-Manager-je37 (`textarea[data-placeholder="/api/*"]`,
 * `#curl\(1\)`), is refused too, though the browser reads no comment and no url() there.
 */
const hasCommentOrUrl = (selector: string): boolean => selector.includes('/*') || /url\(/i.test(withoutEscapes(selector));

/**
 * Whether the selector holds a "<" that is markup, not a character of a value (My-Prompt-Manager-13zv).
 * It reads the selector as the browser's CSS tokenizer does: a backslash escapes the character after it,
 * a quote and a backslash included, inside a quoted value or out; a quoted value ends at its own quote,
 * not escaped, or at a line break. A "<" escaped (`#a\<b`) or in a quoted value
 * (`[data-placeholder="Ask <anything>"]`), as the Element picker wrote them before My-Prompt-Manager-je37,
 * is a character the browser matches, which this check takes (a configuration code leaves out both of
 * those selectors: sanitizePositioning); anywhere else a selector has none, so it is refused. A quoted
 * value that never closes and holds a "<" is refused too: nothing ends the value but the selector
 * itself. It reads a selector right only when it holds no comment and no url(), where a quote opens
 * nothing: isSelectorSafe refuses those first (hasCommentOrUrl).
 */
const hasMarkupAngleBracket = (selector: string): boolean => {
  let quote: string | null = null;
  let quoteStart = 0;
  for (let index = 0; index < selector.length; index += 1) {
    const character = selector[index];
    if (character === '\\') {
      // The next character is escaped, whatever it is
      index += 1;
    } else if (quote !== null) {
      if (character === quote || CSS_NEWLINES.has(character)) {
        quote = null;
      }
    } else if (character === '"' || character === "'") {
      quote = character;
      quoteStart = index;
    } else if (character === '<') {
      return true;
    }
  }
  return quote !== null && selector.includes('<', quoteStart);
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
    const value = sanitizeTextValue(secondarySource[key], 120);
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
    const parentTagName = sanitizeTextValue(context.parentTagName, 40);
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

  const classPatterns = sanitizeStringArray(input.classPatterns, {
    maxEntries: 20,
    maxItemLength: 80
  });
  if (classPatterns) {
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

const sanitizePositioning = (positioning: CustomSitePositioning): CustomSitePositioning => {
  const typed = sanitizeText(positioning.selector);
  // A selector a pick stored before ticket My-Prompt-Manager-je37 can name a value of the page (an id
  // that is a token, a draft copied into an attribute): it is left out, and only the fingerprint can
  // place the button. With no fingerprint either, the configuration has no element and is refused.
  // A selector longer than isSelectorSafe allows is kept as it is, unread, and refused as unsafe
  const selector = typed.length > MAX_SELECTOR_LENGTH || selectorKeepsOnlyKeptValues(typed) ? typed : '';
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

  return (
    !UNSAFE_SELECTOR_PATTERNS.some((pattern) => pattern.test(selector)) &&
    !hasCommentOrUrl(selector) &&
    !hasMarkupAngleBracket(selector)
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
