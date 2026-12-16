/**
 * CSS text read as tokens, as the browser reads it: CSS Syntax Module Level 3, section 4, Tokenization
 * (https://www.w3.org/TR/css-syntax-3/#tokenization) (My-Prompt-Manager-b9sb).
 *
 * isSelectorSafe (`configurationSecurity.ts`) reads a Custom site's selector with it, to tell a "<" that
 * is markup from one inside a quoted value, a url() or a comment, or escaped, and to find a script pattern
 * where the browser reads one. Four departures from the specification, each on what isSelectorSafe needs:
 *
 * - A comment is a token of its own, `comment`, where the specification drops it: the check reads what a
 *   comment holds.
 * - Every code point from U+0080 on may be part of a name, as Chromium 158 reads names
 *   (`IsNameStartCodePoint` in its CSS parser, and measured: tests/e2e/storage/custom-site-selector.spec.ts);
 *   the current specification takes fewer of them, not U+00A0 or U+00D7. It decides where a url() starts:
 *   "url(" after such a code point is the end of a longer name, a function's (U+00D7 then `url(a b)`),
 *   whose quotes open quoted values, where after any other code point it starts a url, which a quote or
 *   a space spoils.
 * - A bad-string and a bad-url keep a value, the text read up to where the browser stopped reading it as
 *   a quoted value or a url, escapes read, where the specification gives them none: the check looks for
 *   script in it.
 * - A string, a url or a comment that the end of the text ended, rather than its own closing quote, ")"
 *   or "*\/", is marked `unclosed`, which the specification does not record: a "<" inside one is a
 *   character only because the text stopped.
 */

export type CssTokenType =
  | 'ident'
  | 'function'
  | 'at-keyword'
  | 'hash'
  | 'string'
  | 'bad-string'
  | 'url'
  | 'bad-url'
  | 'delim'
  | 'number'
  | 'percentage'
  | 'dimension'
  | 'whitespace'
  | 'CDO'
  | 'CDC'
  | 'colon'
  | 'semicolon'
  | 'comma'
  | '['
  | ']'
  | '('
  | ')'
  | '{'
  | '}'
  | 'comment';

export interface CssToken {
  readonly type: CssTokenType;
  /**
   * What the token holds, its escapes read: the name of an ident, a function, an at-keyword or a hash
   * (without its "(", "@" or "#"); the text of a string or a url (without its quotes or its "url(" and
   * ")"), and of a bad-string or a bad-url up to where the browser stopped reading it as one; the code
   * point of a delim; the number of a number, a percentage or a dimension, as written. Empty for the
   * others
   */
  readonly value: string;
  /** The unit of a dimension, its escapes read; empty for the others */
  readonly unit: string;
  /** The text the token was read from, as written once preprocessed (a form feed or a carriage return read as a line feed) */
  readonly source: string;
  /** A string, a url or a comment that the end of the text ended, not its own closing quote, ")" or "*\/" */
  readonly unclosed: boolean;
}

const REPLACEMENT_CHARACTER = '�';
const MAX_CODE_POINT = 0x10ffff;
const MAX_HEX_DIGITS = 6;
const LINE_FEED = '\n';

const isDigit = (codePoint: string | undefined): boolean => codePoint !== undefined && codePoint >= '0' && codePoint <= '9';

const isHexDigit = (codePoint: string | undefined): boolean => codePoint !== undefined && /^[0-9a-f]$/i.test(codePoint);

const isNameStart = (codePoint: string | undefined): boolean =>
  codePoint !== undefined && (/^[a-z_]$/i.test(codePoint) || (codePoint.codePointAt(0) ?? 0) >= 0x80);

const isNameCodePoint = (codePoint: string | undefined): boolean => isNameStart(codePoint) || isDigit(codePoint) || codePoint === '-';

const isWhitespace = (codePoint: string | undefined): boolean => codePoint === LINE_FEED || codePoint === '\t' || codePoint === ' ';

/** U+0000 to U+0008, U+000B, U+000E to U+001F and U+007F, which spoil a url() not quoted */
const isNonPrintable = (codePoint: string | undefined): boolean => {
  const value = codePoint?.codePointAt(0);
  return value !== undefined && (value <= 0x08 || value === 0x0b || (value >= 0x0e && value <= 0x1f) || value === 0x7f);
};

/** Whether a backslash and the code point after it are an escape: any code point but a line break, the end of the text included */
const isValidEscape = (first: string | undefined, second: string | undefined): boolean => first === '\\' && second !== LINE_FEED;

const startsName = (first: string | undefined, second: string | undefined, third: string | undefined): boolean => {
  if (first === '-') {
    return isNameStart(second) || second === '-' || isValidEscape(second, third);
  }
  return isNameStart(first) || isValidEscape(first, second);
};

const startsNumber = (first: string | undefined, second: string | undefined, third: string | undefined): boolean => {
  if (first === '+' || first === '-') {
    return isDigit(second) || (second === '.' && isDigit(third));
  }
  if (first === '.') {
    return isDigit(second);
  }
  return isDigit(first);
};

/**
 * The text's code points as the tokenizer reads them: a carriage return, a form feed, or a carriage return
 * and a line feed, as one line feed; a NUL character and a surrogate on its own as U+FFFD
 */
const preprocess = (text: string): string[] =>
  Array.from(text.replace(/\r\n?|\f/g, LINE_FEED), (codePoint) => {
    const value = codePoint.codePointAt(0) ?? 0;
    return value === 0 || (value >= 0xd800 && value <= 0xdfff) ? REPLACEMENT_CHARACTER : codePoint;
  });

const SINGLE_CODE_POINT_TOKENS: Readonly<Partial<Record<string, CssTokenType>>> = {
  '(': '(',
  ')': ')',
  '[': '[',
  ']': ']',
  '{': '{',
  '}': '}',
  ',': 'comma',
  ':': 'colon',
  ';': 'semicolon'
};

class Tokenizer {
  private position = 0;

  constructor(private readonly codePoints: readonly string[]) {}

  tokens(): CssToken[] {
    const tokens: CssToken[] = [];
    for (let token = this.next(); token !== undefined; token = this.next()) {
      tokens.push(token);
    }
    return tokens;
  }

  private peek(offset = 0): string | undefined {
    return this.codePoints[this.position + offset];
  }

  private consume(): string | undefined {
    const codePoint = this.codePoints[this.position];
    this.position += 1;
    return codePoint;
  }

  private token(type: CssTokenType, start: number, fields: Partial<Pick<CssToken, 'value' | 'unit' | 'unclosed'>> = {}): CssToken {
    return {
      type,
      value: fields.value ?? '',
      unit: fields.unit ?? '',
      source: this.codePoints.slice(start, this.position).join(''),
      unclosed: fields.unclosed ?? false
    };
  }

  /** Consume a token (section 4.3.1), or a comment, which the specification consumes before it */
  private next(): CssToken | undefined {
    const start = this.position;
    if (this.peek() === '/' && this.peek(1) === '*') {
      return this.comment(start);
    }

    const codePoint = this.consume();
    if (codePoint === undefined) {
      return undefined;
    }
    if (isWhitespace(codePoint)) {
      while (isWhitespace(this.peek())) {
        this.position += 1;
      }
      return this.token('whitespace', start);
    }
    if (codePoint === '"' || codePoint === "'") {
      return this.string(codePoint, start);
    }
    if (codePoint === '#') {
      return isNameCodePoint(this.peek()) || isValidEscape(this.peek(), this.peek(1))
        ? this.token('hash', start, { value: this.name() })
        : this.token('delim', start, { value: codePoint });
    }
    if (codePoint === '+' || codePoint === '.') {
      return this.numberOrDelim(codePoint, start);
    }
    if (codePoint === '-') {
      if (startsNumber(codePoint, this.peek(), this.peek(1))) {
        return this.numeric(start);
      }
      if (this.peek() === '-' && this.peek(1) === '>') {
        this.position += 2;
        return this.token('CDC', start);
      }
      return startsName(codePoint, this.peek(), this.peek(1)) ? this.identLike(start) : this.token('delim', start, { value: codePoint });
    }
    if (codePoint === '<') {
      if (this.peek() === '!' && this.peek(1) === '-' && this.peek(2) === '-') {
        this.position += 3;
        return this.token('CDO', start);
      }
      return this.token('delim', start, { value: codePoint });
    }
    if (codePoint === '@') {
      return startsName(this.peek(), this.peek(1), this.peek(2))
        ? this.token('at-keyword', start, { value: this.name() })
        : this.token('delim', start, { value: codePoint });
    }
    if (codePoint === '\\') {
      return isValidEscape(codePoint, this.peek()) ? this.identLike(start) : this.token('delim', start, { value: codePoint });
    }
    if (isDigit(codePoint)) {
      return this.numeric(start);
    }
    if (isNameStart(codePoint)) {
      return this.identLike(start);
    }
    const single = SINGLE_CODE_POINT_TOKENS[codePoint];
    return single === undefined ? this.token('delim', start, { value: codePoint }) : this.token(single, start);
  }

  /** A comment, from its "/*" to its "*\/" or the end of the text (section 4.3.2) */
  private comment(start: number): CssToken {
    this.position += 2;
    while (this.position < this.codePoints.length) {
      if (this.peek() === '*' && this.peek(1) === '/') {
        this.position += 2;
        return this.token('comment', start);
      }
      this.position += 1;
    }
    return this.token('comment', start, { unclosed: true });
  }

  /** A "+" or a "." that starts a number, or a delim */
  private numberOrDelim(codePoint: string, start: number): CssToken {
    return startsNumber(codePoint, this.peek(), this.peek(1)) ? this.numeric(start) : this.token('delim', start, { value: codePoint });
  }

  /** A number, a percentage or a dimension, from `start` (section 4.3.3) */
  private numeric(start: number): CssToken {
    this.position = start;
    if (this.peek() === '+' || this.peek() === '-') {
      this.position += 1;
    }
    this.skipDigits();
    if (this.peek() === '.' && isDigit(this.peek(1))) {
      this.position += 2;
      this.skipDigits();
    }
    const exponent = this.peek() === 'e' || this.peek() === 'E';
    if (exponent && isDigit(this.peek(1))) {
      this.position += 2;
      this.skipDigits();
    } else if (exponent && (this.peek(1) === '+' || this.peek(1) === '-') && isDigit(this.peek(2))) {
      this.position += 3;
      this.skipDigits();
    }
    const value = this.codePoints.slice(start, this.position).join('');

    if (startsName(this.peek(), this.peek(1), this.peek(2))) {
      return this.token('dimension', start, { value, unit: this.name() });
    }
    if (this.peek() === '%') {
      this.position += 1;
      return this.token('percentage', start, { value });
    }
    return this.token('number', start, { value });
  }

  private skipDigits(): void {
    while (isDigit(this.peek())) {
      this.position += 1;
    }
  }

  /** An ident, a function, or a url, from `start` (section 4.3.4) */
  private identLike(start: number): CssToken {
    this.position = start;
    const name = this.name();
    if (this.peek() !== '(') {
      return this.token('ident', start, { value: name });
    }
    this.position += 1;
    // "url" in any case of its ASCII letters only: no other code point is read as one of them
    if (!/^url$/i.test(name)) {
      return this.token('function', start, { value: name });
    }

    // url( followed by a quote, after whitespace or not, is a function whose argument is a string
    while (isWhitespace(this.peek()) && isWhitespace(this.peek(1))) {
      this.position += 1;
    }
    const next = isWhitespace(this.peek()) ? this.peek(1) : this.peek();
    return next === '"' || next === "'" ? this.token('function', start, { value: name }) : this.url(start);
  }

  /** A url not quoted, after its "url(" (section 4.3.6) */
  private url(start: number): CssToken {
    let value = '';
    while (isWhitespace(this.peek())) {
      this.position += 1;
    }
    for (;;) {
      const codePoint = this.consume();
      if (codePoint === ')') {
        return this.token('url', start, { value });
      }
      if (codePoint === undefined) {
        this.position = this.codePoints.length;
        return this.token('url', start, { value, unclosed: true });
      }
      if (isWhitespace(codePoint)) {
        while (isWhitespace(this.peek())) {
          this.position += 1;
        }
        if (this.peek() === ')') {
          this.position += 1;
          return this.token('url', start, { value });
        }
        if (this.peek() === undefined) {
          return this.token('url', start, { value, unclosed: true });
        }
        return this.badUrl(start, `${value} `);
      }
      if (codePoint === '"' || codePoint === "'" || codePoint === '(' || isNonPrintable(codePoint)) {
        return this.badUrl(start, value + codePoint);
      }
      if (codePoint === '\\') {
        if (!isValidEscape(codePoint, this.peek())) {
          return this.badUrl(start, value + codePoint);
        }
        value += this.escape();
      } else {
        value += codePoint;
      }
    }
  }

  /**
   * What is left of a url once it is bad, to its ")" or the end of the text, an escaped ")" included
   * (section 4.3.14). The specification gives a bad-url no value; this one keeps the text read, `read`
   * and the rest, escapes read
   */
  private badUrl(start: number, read: string): CssToken {
    let value = read;
    for (;;) {
      const codePoint = this.consume();
      if (codePoint === undefined) {
        this.position = this.codePoints.length;
        return this.token('bad-url', start, { value, unclosed: true });
      }
      if (codePoint === ')') {
        return this.token('bad-url', start, { value });
      }
      value += isValidEscape(codePoint, this.peek()) ? this.escape() : codePoint;
    }
  }

  /** A string, after its opening quote, to the same quote not escaped (section 4.3.5) */
  private string(quote: string, start: number): CssToken {
    let value = '';
    for (;;) {
      const codePoint = this.consume();
      if (codePoint === quote) {
        return this.token('string', start, { value });
      }
      if (codePoint === undefined) {
        this.position = this.codePoints.length;
        return this.token('string', start, { value, unclosed: true });
      }
      if (codePoint === LINE_FEED) {
        // The line break ends the string, broken, and stays for the next token. The specification gives
        // a bad-string no value; this one keeps the text read
        this.position -= 1;
        return this.token('bad-string', start, { value });
      }
      if (codePoint !== '\\') {
        value += codePoint;
      } else if (this.peek() === LINE_FEED) {
        // An escaped line break continues the string
        this.position += 1;
      } else if (this.peek() !== undefined) {
        value += this.escape();
      }
    }
  }

  /** A name: name code points and escapes, each read (section 4.3.12) */
  private name(): string {
    let name = '';
    for (;;) {
      const codePoint = this.peek();
      if (isNameCodePoint(codePoint)) {
        name += codePoint;
        this.position += 1;
      } else if (isValidEscape(codePoint, this.peek(1))) {
        this.position += 1;
        name += this.escape();
      } else {
        return name;
      }
    }
  }

  /**
   * The code point an escape stands for, after its backslash (section 4.3.7): up to six hex digits and
   * the one whitespace that may end them, or the code point itself; U+FFFD for zero, a surrogate, a
   * number past U+10FFFF, or the end of the text
   */
  private escape(): string {
    const codePoint = this.consume();
    if (codePoint === undefined) {
      this.position = this.codePoints.length;
      return REPLACEMENT_CHARACTER;
    }
    if (!isHexDigit(codePoint)) {
      return codePoint;
    }
    let hex = codePoint;
    while (hex.length < MAX_HEX_DIGITS && isHexDigit(this.peek())) {
      hex += this.consume();
    }
    if (isWhitespace(this.peek())) {
      this.position += 1;
    }
    const value = Number.parseInt(hex, 16);
    return value === 0 || (value >= 0xd800 && value <= 0xdfff) || value > MAX_CODE_POINT ? REPLACEMENT_CHARACTER : String.fromCodePoint(value);
  }
}

/** The tokens of `text`, in order, comments included, as the browser reads them */
export const tokenizeCss = (text: string): CssToken[] => new Tokenizer(preprocess(text)).tokens();
