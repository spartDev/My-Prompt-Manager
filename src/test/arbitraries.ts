/**
 * Generators (fast-check arbitraries) for the property-based tests, and the seed they all run from.
 *
 * A property states what holds for any input (decode(encode(p)) equals p for any Prompt): fast-check
 * generates the inputs from these generators and shrinks a failure to the smallest counterexample. They
 * reach the inputs that matter to Prompt text: emoji, Hidden characters, the invisible characters
 * Admission keeps, line breaks (CRLF), lone surrogates, very long text, and names that differ only by
 * case or spacing. docs/testing/property-tests.md says where the properties live, their run
 * counts, and how to replay a failure from its seed.
 */
import fc from 'fast-check';

import { PROMPT_LIMITS, type PromptField } from '../services/promptAdmission';
import { DEFAULT_CATEGORY } from '../types';

import { asChromeStoresIt } from './helpers/chrome-stored-text';
import { PROPERTY_SEED } from './propertySeed';

export { PROPERTY_SEED };

/** The parameters of `fc.assert` for one property: the fixed seed and its run count */
export const runs = (numRuns: number): { seed: number; numRuns: number } => ({ seed: PROPERTY_SEED, numRuns });

/**
 * The Hidden characters of ADR-001 ("Hidden characters"), its closed list, as ranges of code points.
 * Written from the ADR, not from the code under test, so a character dropped from the code's list
 * shows. Tag characters are Hidden but inside the England, Scotland and Wales flags (FLAGS).
 */
const HIDDEN_RANGES: readonly (readonly [number, number])[] = [
  // Control characters but tab (U+0009), line feed (U+000A) and carriage return (U+000D)
  [0x00, 0x08],
  [0x0b, 0x0c],
  [0x0e, 0x1f],
  // Delete and the C1 control characters
  [0x7f, 0x9f],
  // Zero-width space
  [0x200b, 0x200b],
  // Bidirectional embeddings and overrides
  [0x202a, 0x202e],
  // Word joiner, invisible operators, bidirectional isolates, deprecated format characters
  [0x2060, 0x206f],
  // Byte-order mark
  [0xfeff, 0xfeff],
  // Tag characters
  [0xe0000, 0xe007f]
];

const isHiddenCodePoint = (codePoint: number): boolean =>
  HIDDEN_RANGES.some(([min, max]) => codePoint >= min && codePoint <= max);

/** The three flag emoji built from tag characters, which Admission keeps: England, Scotland, Wales */
export const FLAGS: readonly string[] = [
  '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}',
  '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}',
  '\u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F}'
];

/** The black flag that begins the three flags: alone, followed by tag characters, it could start one */
const BLACK_FLAG = '\u{1F3F4}';

/** The Hidden characters in `text`, outside the three flags. Text Admission has admitted holds none */
export function hiddenCharactersIn(text: string): string[] {
  const found: string[] = [];
  let index = 0;
  while (index < text.length) {
    const flag = FLAGS.find((candidate) => text.startsWith(candidate, index));
    if (flag !== undefined) {
      index += flag.length;
      continue;
    }
    // A lone surrogate reads as its own code unit, a pair as its code point
    const codePoint = text.codePointAt(index) ?? 0;
    if (isHiddenCodePoint(codePoint)) {
      found.push(String.fromCodePoint(codePoint));
    }
    index += codePoint > 0xffff ? 2 : 1;
  }
  return found;
}

/** One pass over the text: the tag characters outside the three flags, as Admission removed them before My-Prompt-Manager-jqca */
const TAG_PASS =
  /\u{1F3F4}\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F}|[\u{E0000}-\u{E007F}]/gu;

/**
 * The model of how Admission removes Hidden characters (My-Prompt-Manager-jqca): those below U+FFFF, then
 * one pass over the tag characters repeated until the text stops changing, since removing one can join
 * two lone halves into another. promptAdmission.ts must give the same text without the passes, and so must
 * a configuration code for a Custom site's name (My-Prompt-Manager-w52f)
 */
export const removedPassByPass = (raw: string): { text: string; passes: number } => {
  // A Hidden character below U+FFFF is one code unit, never half of a pair
  let text = Array.from(raw)
    .filter((character) => character.length === 2 || hiddenCharactersIn(character).length === 0)
    .join('');
  for (let passes = 1; ; passes++) {
    const next = text.replace(TAG_PASS, (match) => (FLAGS.includes(match) ? match : ''));
    if (next === text) {
      return { text, passes };
    }
    text = next;
  }
};

/** One Hidden character, any of the list */
export const hiddenCharacter: fc.Arbitrary<string> = fc
  .oneof(...HIDDEN_RANGES.map(([min, max]) => fc.integer({ min, max })))
  .map((codePoint) => String.fromCodePoint(codePoint));

/**
 * Invisible characters that are not Hidden and that Admission keeps (CONTEXT.md, Hidden character;
 * ADR-001, "Known limits"): the joiners, the direction marks, variation selectors, and the invisible
 * code points outside the closed list
 */
export const KEPT_INVISIBLE: readonly string[] = [
  '\u200C', // zero-width non-joiner
  '\u200D', // zero-width joiner
  '\u200E', // left-to-right mark
  '\u200F', // right-to-left mark
  '\uFE0E', // variation selector 15
  '\uFE0F', // variation selector 16
  '\u{E0100}', // variation selector 17
  '\u00AD', // soft hyphen
  '\u034F', // combining grapheme joiner
  '\u061C', // Arabic letter mark
  '\u3164', // Hangul filler
  '\u180E', // Mongolian vowel separator
  '\u2028', // line separator
  '\u2029', // paragraph separator
  '\u2800', // Braille blank
  '\uFFF9', // interlinear annotation anchor
  '\u{1D173}' // musical symbol begin beam
];

/** Emoji, among them sequences joined by U+200D, a skin tone, a variation selector and the three tag flags */
export const EMOJI: readonly string[] = [
  '\u{1F600}', // grinning face
  '\u{1F469}\u200D\u{1F4BB}', // woman technologist
  '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}', // family
  '\u{1F44D}\u{1F3FD}', // thumbs up, medium skin tone
  '\u2764\uFE0F', // red heart
  '\u{1F1EB}\u{1F1F7}', // flag of France, two regional indicators
  ...FLAGS
];

/** Line breaks: CRLF, LF and CR */
export const LINE_BREAKS: readonly string[] = ['\r\n', '\n', '\r'];

/** Spaces a label is trimmed of: space, tab, no-break space, em space, ideographic space */
export const SPACES: readonly string[] = [' ', '\t', '\u00A0', '\u2003', '\u3000'];

/** Text that JSON escapes or that looks like markup or a Variable: Verbatim keeps it as it is */
const MARKUP: readonly string[] = ['"', '\\', '<b>', '</script>', '&amp;', '{{name}}', '\\u200B'];

/**
 * A lone surrogate: half of a pair, alone. Not U+DB40 or U+D83C: beside a lone low half, once Admission
 * removes a Hidden character between them, those make a tag character, which Admission removes too, or
 * the black flag, which could start a flag. Either way Admission would not keep the `visible` text that
 * pastedText builds from its pieces. `anyText` draws both, as it has no model of what Admission keeps
 */
export const loneSurrogate: fc.Arbitrary<string> = fc
  .oneof(
    fc.integer({ min: 0xd800, max: 0xdbff }).filter((unit) => unit !== 0xdb40 && unit !== 0xd83c),
    fc.integer({ min: 0xdc00, max: 0xdfff })
  )
  .map((unit) => String.fromCharCode(unit));

/** Visible text: no Hidden character, and no black flag that is not in a flag */
const isVisible = (text: string): boolean => hiddenCharactersIn(text).length === 0 && !text.includes(BLACK_FLAG);

/**
 * One piece of visible text, which Admission keeps as it is, but for a lone surrogate, written as U+FFFD
 * (admittedText): ASCII, any printable grapheme, any code point, emoji, kept invisible characters, line
 * breaks, spaces, lone surrogates, markup
 */
export const visiblePiece: fc.Arbitrary<string> = fc.oneof(
  { weight: 5, arbitrary: fc.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 8 }) },
  { weight: 3, arbitrary: fc.string({ unit: 'grapheme', minLength: 1, maxLength: 3 }).filter(isVisible) },
  { weight: 2, arbitrary: fc.string({ unit: 'binary', minLength: 1, maxLength: 3 }).filter(isVisible) },
  { weight: 2, arbitrary: fc.constantFrom(...EMOJI) },
  { weight: 2, arbitrary: fc.constantFrom(...KEPT_INVISIBLE) },
  { weight: 2, arbitrary: fc.constantFrom(...LINE_BREAKS) },
  { weight: 2, arbitrary: fc.constantFrom(...SPACES) },
  { weight: 1, arbitrary: loneSurrogate },
  { weight: 1, arbitrary: fc.constantFrom(...MARKUP) }
);

/** Text as it was pasted (`raw`), and what is left of it once its Hidden characters are removed (`visible`) */
export interface PastedText {
  raw: string;
  visible: string;
}

const joinPasted = (pieces: readonly PastedText[]): PastedText => ({
  raw: pieces.map((piece) => piece.raw).join(''),
  visible: pieces.map((piece) => piece.visible).join('')
});

const pastedPiece: fc.Arbitrary<PastedText> = fc.oneof(
  { weight: 3, arbitrary: visiblePiece.map((visible) => ({ raw: visible, visible })) },
  { weight: 1, arbitrary: hiddenCharacter.map((hidden) => ({ raw: hidden, visible: '' })) }
);

/** Visible pieces with Hidden characters among them, so what Admission must keep is known by construction */
export const pastedText = (maxPieces: number): fc.Arbitrary<PastedText> =>
  fc.array(pastedPiece, { maxLength: maxPieces }).map(joinPasted);

/**
 * Very long text: a short piece, or one character of any kind (a lone surrogate, a Hidden character),
 * repeated, whole, so a flag or a pair is never cut in two, from 1,000 characters to 1,000 past the
 * content limit (21,000), which Admission refuses once its Hidden characters are removed
 */
export const longPastedText: fc.Arbitrary<PastedText> = fc
  .tuple(
    fc.oneof(
      { weight: 2, arbitrary: pastedText(4) },
      { weight: 1, arbitrary: pastedPiece },
      { weight: 1, arbitrary: loneSurrogate.map((lone) => ({ raw: lone, visible: lone })) }
    ),
    fc.integer({ min: 1_000, max: PROMPT_LIMITS.content + 1_000 })
  )
  .map(([piece, length]) => {
    const times = Math.max(1, Math.floor(length / Math.max(1, piece.raw.length)));
    return { raw: piece.raw.repeat(times), visible: piece.visible.repeat(times) };
  });

/**
 * Stems of names a Library confuses when it compares inexactly: the Default Category's name, letters
 * whose case changes their length or meaning (U+00DF, U+0130, the Kelvin sign U+212A), a combining accent
 */
const NAME_STEMS: readonly string[] = [
  'Work',
  DEFAULT_CATEGORY,
  'Dev notes',
  'Stra\u00DFe',
  '\u0130stanbul',
  '\u212Aelvin',
  'Caf\u00E9',
  'Cafe\u0301'
];

const around: fc.Arbitrary<PastedText> = fc
  .array(
    fc.oneof(
      fc.constantFrom(...SPACES).map((space) => ({ raw: space, visible: space })),
      hiddenCharacter.map((hidden) => ({ raw: hidden, visible: '' }))
    ),
    { maxLength: 2 }
  )
  .map(joinPasted);

/**
 * Text around a field's limit (PROMPT_LIMITS): pasted text filled with visible characters up to a few
 * characters under or over the limit, or well past it, then spaces and Hidden characters, which a
 * label is trimmed of and no limit counts. Admission refuses the text whose admitted form is over the
 * limit, and never shortens it (ADR-001)
 */
export const nearLimit = (limit: number): fc.Arbitrary<PastedText> =>
  fc
    .tuple(
      pastedText(6),
      fc.oneof({ weight: 3, arbitrary: fc.integer({ min: -2, max: 2 }) }, { weight: 1, arbitrary: fc.integer({ min: 3, max: limit }) }),
      around
    )
    .map(([text, shift, after]) => {
      const filler = 'n'.repeat(Math.max(0, limit + shift - text.visible.length));
      return joinPasted([text, { raw: filler, visible: filler }, after]);
    });

/**
 * A name that differs from others only by case, by the spaces around it or by a Hidden character in it:
 * a stem in mixed case, with spaces and Hidden characters around it and a Hidden character inside it
 */
export const nearMissName: fc.Arbitrary<PastedText> = fc
  .tuple(
    around,
    fc.mixedCase(fc.constantFrom(...NAME_STEMS)),
    fc.option(fc.tuple(fc.nat(), hiddenCharacter), { nil: undefined }),
    around
  )
  .map(([before, stem, inside, after]) => {
    // The stems are in the Basic Multilingual Plane: any index is between two characters
    const at = inside === undefined ? 0 : inside[0] % (stem.length + 1);
    const raw = inside === undefined ? stem : `${stem.slice(0, at)}${inside[1]}${stem.slice(at)}`;
    return joinPasted([before, { raw, visible: stem }, after]);
  });

/** A Category name as a user could paste it: any pasted text, or a near miss of a common name */
export const pastedCategoryName: fc.Arbitrary<PastedText> = fc.oneof(
  { weight: 2, arbitrary: pastedText(6) },
  { weight: 3, arbitrary: nearMissName }
);

/** The text of a Prompt as pasted: title, content (sometimes very long) and Category name, each sometimes around or past its limit */
export const pastedPromptText: fc.Arbitrary<{ title: PastedText; content: PastedText; category: PastedText }> = fc.record({
  title: fc.oneof({ weight: 4, arbitrary: pastedText(10) }, { weight: 1, arbitrary: nearLimit(PROMPT_LIMITS.title) }),
  content: fc.oneof(
    { weight: 6, arbitrary: pastedText(30) },
    { weight: 1, arbitrary: longPastedText },
    { weight: 1, arbitrary: nearLimit(PROMPT_LIMITS.content) }
  ),
  category: fc.oneof({ weight: 4, arbitrary: pastedCategoryName }, { weight: 1, arbitrary: nearLimit(PROMPT_LIMITS.category) })
});

/**
 * What Admission must make of a field of pasted text, known from how the text was built (ADR-001): its
 * visible text as Chrome stores it, each lone surrogate U+FFFD (asChromeStoresIt, a model written apart from
 * promptAdmission.ts), trimmed for a title or a Category name, never for the content (Verbatim). Over the
 * whole text, not piece by piece: a high half and a low half drawn side by side are a pair, which is kept
 */
export const admittedText = (field: PromptField, text: PastedText): string => {
  const stored = asChromeStoresIt(text.visible);
  return field === 'content' ? stored : stored.trim();
};

/**
 * Why Admission must refuse a field of pasted text, or undefined when it must admit it: empty once
 * admitted (spaces only count as empty), else longer than its limit once admitted. It is refused, never
 * shortened
 */
export const refusalOf = (field: PromptField, text: PastedText): 'empty' | 'too_long' | undefined => {
  const admitted = admittedText(field, text);
  if (admitted.trim() === '') {
    return 'empty';
  }
  return admitted.length > PROMPT_LIMITS[field] ? 'too_long' : undefined;
};

/**
 * Tag characters nested in lone halves: one to three lone U+DB40, a Hidden character, then as many low
 * halves from U+DC00 to U+DC7F. Removing the Hidden character joins the innermost U+DB40 and low half
 * into a tag character, removing that one joins the next two, and so on, one level each time
 * (My-Prompt-Manager-jqca)
 */
const nestedTagCharacters: fc.Arbitrary<string> = fc
  .tuple(hiddenCharacter, fc.array(fc.integer({ min: 0xdc00, max: 0xdc7f }), { minLength: 1, maxLength: 3 }))
  .map(([hidden, lowHalves]) => `${'\uDB40'.repeat(lowHalves.length)}${hidden}${String.fromCharCode(...lowHalves)}`);

/**
 * Any string: every code point, Hidden characters, lone surrogates, U+DB40 and U+D83C included, and tag
 * characters nested in lone halves, which Admission removes level by level. fast-check's 'binary' unit
 * draws no lone surrogate (its alphabet skips U+D800 to U+DFFF) and loneSurrogate, in visiblePiece, no
 * U+DB40 or U+D83C: only the last two units below draw a lone U+DB40, and only the fourth a lone U+D83C
 */
export const anyText = (maxLength: number): fc.Arbitrary<string> =>
  fc.string({
    unit: fc.oneof(
      { weight: 3, arbitrary: fc.string({ unit: 'binary', minLength: 1, maxLength: 1 }) },
      { weight: 2, arbitrary: visiblePiece },
      { weight: 2, arbitrary: hiddenCharacter },
      { weight: 1, arbitrary: fc.integer({ min: 0xd800, max: 0xdfff }).map((unit) => String.fromCharCode(unit)) },
      { weight: 1, arbitrary: nestedTagCharacters }
    ),
    maxLength
  });
