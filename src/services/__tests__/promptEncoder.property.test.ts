import fc from 'fast-check';
import LZString from 'lz-string';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { anyText, longPastedText, pastedCategoryName, pastedText, runs } from '../../test/arbitraries';
import { PROMPT_SHARING_SIZE_LIMITS, type Prompt, type SharedPromptData } from '../../types';
import { decode, encode } from '../promptEncoder';

/**
 * Share codes (CONTEXT.md, Share code) as properties: a code gives back exactly the Prompt it was made
 * from (Verbatim: emoji, Hidden characters, CRLF, lone surrogates, very long text), and decoding any other
 * string refuses it with the encoder's own error, never an unexpected one.
 */

/** A Prompt as the Library holds it, or as an earlier Release left it: any text, Hidden characters included */
const prompt: fc.Arbitrary<Prompt> = fc
  .record({
    title: fc.oneof(pastedText(10).map((text) => text.raw), anyText(120)),
    content: fc.oneof(
      { weight: 3, arbitrary: pastedText(30).map((text) => text.raw) },
      { weight: 2, arbitrary: longPastedText.map((text) => text.raw) },
      { weight: 2, arbitrary: longPastedText.map((text) => text.visible) },
      { weight: 1, arbitrary: anyText(400) }
    ),
    category: fc.oneof(pastedCategoryName.map((name) => name.raw), anyText(60))
  })
  .map((text) => ({ id: 'shared', ...text, createdAt: 1, updatedAt: 2 }));

/**
 * Whether a Prompt is too large to share, from the limits of a Share code and not from the encoder: its
 * code (its title, content and Category as JSON, compressed by LZString) is over 40,000 characters, or
 * its JSON over twice that, 80,000, which decode refuses as a decompression bomb
 */
const tooLargeToShare = ({ title, content, category }: Prompt): boolean => {
  const json = JSON.stringify({ title, content, category });
  return (
    LZString.compressToEncodedURIComponent(json).length > PROMPT_SHARING_SIZE_LIMITS.ENCODED_MAX ||
    json.length > 2 * PROMPT_SHARING_SIZE_LIMITS.ENCODED_MAX
  );
};

/** What a call throws; a call that returns fails the test */
const captureError = (call: () => unknown): unknown => {
  try {
    call();
  } catch (error) {
    return error;
  }
  throw new Error('Expected a refusal, but the call returned');
};

/** The encoder's own error: the one a caller shows (PromptEncoderError is not exported) */
const expectEncoderError = (error: unknown): void => {
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).name).toBe('PromptEncoderError');
  expect(['VALIDATION_ERROR', 'DATA_CORRUPTION']).toContain((error as { type?: unknown }).type);
};

/** Runs decode: what it returns is exactly a Prompt's three strings, and what it throws is its own error */
const decodeOrRefuse = (code: string): SharedPromptData | undefined => {
  try {
    const decoded = decode(code);
    expect(Object.keys(decoded).sort()).toEqual(['category', 'content', 'title']);
    expect([typeof decoded.title, typeof decoded.content, typeof decoded.category]).toEqual(['string', 'string', 'string']);
    return decoded;
  } catch (error) {
    expectEncoderError(error);
    return undefined;
  }
};

/** The 65 characters a Share code is written with (LZString's URI-safe alphabet) */
const CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+-$';
const codeCharacter = fc.constantFrom(...CODE_ALPHABET);

describe('Share codes, for any Prompt and any string', () => {
  beforeEach(() => {
    // A refused code is logged; thousands of them would bury the test output
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('gives back exactly the title, content and Category of any Prompt, and refuses only a Prompt too large to share', () => {
    fc.assert(
      fc.property(prompt, (original) => {
        if (tooLargeToShare(original)) {
          // The one refusal
          const refusal = captureError(() => encode(original));
          expectEncoderError(refusal);
          expect((refusal as Error).message).toBe('Prompt too large to share');
          return;
        }

        expect(decode(encode(original))).toEqual({ title: original.title, content: original.content, category: original.category });
      }),
      runs(300)
    );
  });

  it('refuses any string that is not a Share code with its own error, never an unexpected one', () => {
    const mutatedCode = fc
      .tuple(prompt, fc.nat(), fc.constantFrom('change', 'remove', 'insert', 'truncate'), codeCharacter)
      .map(([original, at, mutation, character]) => {
        let code: string;
        try {
          code = encode(original);
        } catch {
          code = encode({ ...original, content: 'short' });
        }
        const index = at % (code.length + 1);
        switch (mutation) {
          case 'change':
            return `${code.slice(0, index)}${character}${code.slice(index + 1)}`;
          case 'remove':
            return `${code.slice(0, index)}${code.slice(index + 1)}`;
          case 'insert':
            return `${code.slice(0, index)}${character}${code.slice(index)}`;
          default:
            return code.slice(0, index);
        }
      });

    const notACode = fc.oneof(
      anyText(200),
      fc.string({ unit: codeCharacter, maxLength: 200 }),
      mutatedCode,
      anyText(200).map((text) => LZString.compressToEncodedURIComponent(text)),
      fc.jsonValue().map((value) => LZString.compressToEncodedURIComponent(JSON.stringify(value)))
    );

    fc.assert(
      fc.property(notACode, (code) => {
        decodeOrRefuse(code);
      }),
      runs(500)
    );
  });

  it('decodes a code only when it holds an object whose title, content and category are strings, and gives back only those three', () => {
    const field = fc.oneof({ weight: 3, arbitrary: anyText(30) }, { weight: 1, arbitrary: fc.jsonValue() });
    const payload = fc.oneof(
      fc.jsonValue(),
      fc.record(
        { title: field, content: field, category: field, id: fc.string(), url: fc.webUrl() },
        { requiredKeys: [] }
      ),
      fc.array(fc.record({ title: field, content: field, category: field }), { maxLength: 2 })
    );

    fc.assert(
      fc.property(payload, (value) => {
        const decoded = decodeOrRefuse(LZString.compressToEncodedURIComponent(JSON.stringify(value)));
        const fields = typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
        const isSharedPrompt =
          fields !== undefined &&
          typeof fields.title === 'string' &&
          typeof fields.content === 'string' &&
          typeof fields.category === 'string';

        expect(decoded).toEqual(
          isSharedPrompt ? { title: fields.title, content: fields.content, category: fields.category } : undefined
        );
      }),
      runs(500)
    );
  });
});
