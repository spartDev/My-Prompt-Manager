import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  admittedText,
  anyText,
  FLAGS,
  hiddenCharacter,
  hiddenCharactersIn,
  KEPT_INVISIBLE,
  type PastedText,
  pastedCategoryName,
  pastedPromptText,
  refusalOf,
  runs,
  SPACES
} from '../../test/arbitraries';
import { asChromeStoresIt, valueAsChromeStoresIt } from '../../test/helpers/chrome-stored-text';
import { DEFAULT_CATEGORY } from '../../types';
import { admit, PROMPT_LIMITS, type PromptField, readmitCategoryName, scrubStored } from '../promptAdmission';

/**
 * Admission (CONTEXT.md, ADR-001) as properties, for any text: it removes the Hidden characters and
 * nothing else, writes each lone surrogate as U+FFFD, as Chrome stores it, trims the title and the Category
 * name but never the content, refuses (never shortens) text that is empty or too long, and admitting
 * admitted text changes nothing. Every Prompt in the Library went through it, so the other properties
 * (Share codes, Backups) rest on these.
 */

const FIELDS: readonly PromptField[] = ['title', 'content', 'category'];

/** One pass over the text: the tag characters outside the three flags, as Admission removed them before My-Prompt-Manager-jqca */
const TAG_PASS =
  /\u{1F3F4}\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F}|[\u{E0000}-\u{E007F}]/gu;

/**
 * The model of how Admission removes Hidden characters (My-Prompt-Manager-jqca): those below U+FFFF, then
 * one pass over the tag characters repeated until the text stops changing, since removing one can join
 * two lone halves into another. promptAdmission.ts must give the same text without the passes
 */
const removedPassByPass = (raw: string): { text: string; passes: number } => {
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

/**
 * A character that lone halves make after `depth` passes: at depth 0 the character itself, then its high
 * half, a tag character made one pass earlier, and its low half. For the black flag, U+D83C and U+DFF4
 */
const madeAfter = (depth: number, character: string): string =>
  depth === 0 ? character : `${character[0]}${madeAfter(depth - 1, '\u{E0001}')}${character[1]}`;

/** One of the three flags, its seven characters made after as many passes each, or all after the same */
const madeFlag: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(...FLAGS),
    fc.oneof(
      fc.integer({ min: 0, max: 3 }).map((depth) => Array<number>(7).fill(depth)),
      fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 7, maxLength: 7 })
    )
  )
  .map(([flag, depths]) => Array.from(flag, (character, place) => madeAfter(depths[place], character)).join(''));

/** Up to 300 lone U+DB40, a Hidden character, and as many low halves, most of them making tag characters */
const deepNest: fc.Arbitrary<string> = fc
  .tuple(
    fc.integer({ min: 1, max: 300 }),
    hiddenCharacter,
    fc.oneof({ weight: 3, arbitrary: fc.integer({ min: 0xdc00, max: 0xdc7f }) }, { weight: 1, arbitrary: fc.integer({ min: 0xdc80, max: 0xdfff }) })
  )
  .map(([depth, inside, low]) => `${'\uDB40'.repeat(depth)}${inside}${String.fromCharCode(low).repeat(depth)}`);

/** Text full of tag characters: any text (the nests of anyText among it), flags made of lone halves, deep nests, halves */
const tagText: fc.Arbitrary<string> = fc
  .array(
    fc.oneof(
      { weight: 3, arbitrary: anyText(6) },
      { weight: 3, arbitrary: madeFlag },
      { weight: 1, arbitrary: deepNest },
      { weight: 2, arbitrary: fc.constantFrom(...FLAGS, '\u{1F3F4}', '\uD83C', '\uDFF4', '\uDB40', '\uDC67', '\u{E0067}', '\u{E007F}', '\u200B') }
    ),
    { maxLength: 10 }
  )
  .map((pieces) => pieces.join(''));

describe('Admission, for any text', () => {
  it('removes the Hidden characters and nothing else, each lone surrogate as Chrome stores it: the content is Verbatim, the title and the Category name trimmed', () => {
    fc.assert(
      fc.property(pastedPromptText, (pasted) => {
        const admission = admit({ title: pasted.title.raw, content: pasted.content.raw, category: pasted.category.raw });

        if (FIELDS.every((field) => refusalOf(field, pasted[field]) === undefined)) {
          expect(admission).toEqual({
            ok: true,
            text: {
              title: admittedText('title', pasted.title),
              content: admittedText('content', pasted.content),
              category: admittedText('category', pasted.category)
            }
          });
        } else {
          // Refused, never shortened: each field refused is one that is empty or too long once admitted, for that reason
          expect(admission.ok).toBe(false);
          if (!admission.ok) {
            const reasons = FIELDS.map((field) => admission.errors[field]?.reason);
            expect(reasons).toEqual(FIELDS.map((field) => refusalOf(field, pasted[field])));
          }
        }
      }),
      runs(500)
    );
  });

  it('leaves no Hidden character in any field it admits, and gives what Chrome stores for it, whatever the text holds', () => {
    fc.assert(
      fc.property(anyText(40), anyText(200), anyText(40), (title, content, category) => {
        const admission = admit({ title, content, category });
        if (admission.ok) {
          expect(hiddenCharactersIn(admission.text.title)).toEqual([]);
          expect(hiddenCharactersIn(admission.text.content)).toEqual([]);
          expect(hiddenCharactersIn(admission.text.category)).toEqual([]);
          // No lone surrogate left: Chrome stores each field as it is
          expect(valueAsChromeStoresIt(admission.text)).toEqual(admission.text);
        }
      }),
      runs(1000)
    );
  });

  it('removes tag characters as one pass repeated until the text stops changing does, nested ones and flags included', () => {
    let deepRuns = 0;
    let flagsMadeOfHalves = 0;

    fc.assert(
      fc.property(tagText, (text) => {
        const expected = removedPassByPass(text);
        const [scrubbed] = scrubStored([{ content: text }]).entries as { content: string }[];
        const admission = admit({ content: text });

        expect(scrubbed.content).toBe(expected.text);
        if (admission.ok) {
          // The lone halves left are written as Chrome stores them once no removal can join them
          expect(admission.text.content).toBe(asChromeStoresIt(expected.text));
        }
        deepRuns += expected.passes > 3 ? 1 : 0;
        flagsMadeOfHalves += FLAGS.some((flag) => expected.text.includes(flag) && !text.includes(flag)) ? 1 : 0;
      }),
      runs(1000)
    );

    // The text reaches the cases the passes decide: nests several levels deep, and flags that removals make
    expect(deepRuns).toBeGreaterThan(50);
    expect(flagsMadeOfHalves).toBeGreaterThan(50);
  });

  it('changes nothing in text it has admitted (idempotent)', () => {
    const anyPromptText = fc.oneof(
      fc.record({ title: anyText(40), content: anyText(200), category: anyText(40) }),
      pastedPromptText.map((pasted) => ({ title: pasted.title.raw, content: pasted.content.raw, category: pasted.category.raw }))
    );

    fc.assert(
      fc.property(anyPromptText, (text) => {
        const admission = admit(text);
        if (admission.ok) {
          expect(admit(admission.text)).toEqual(admission);
        }
      }),
      runs(1000)
    );
  });
});

describe('readmitCategoryName (the Undo of a deleted Category), for any name', () => {
  it('gives back the name cleaned and trimmed, never shortened, and refuses only a name that cleaning empties', () => {
    const overLimit = fc
      .tuple(pastedCategoryName, fc.integer({ min: PROMPT_LIMITS.category + 1, max: 3 * PROMPT_LIMITS.category }))
      .map(([name, length]): PastedText => {
        const filler = 'n'.repeat(length);
        return { raw: `${name.raw}${filler}`, visible: `${name.visible}${filler}` };
      });

    fc.assert(
      fc.property(fc.oneof(pastedCategoryName, overLimit, fc.constant({ raw: '', visible: '' })), (name) => {
        const readmitted = readmitCategoryName(name.raw);
        const cleaned = name.visible.trim();

        if (cleaned === '' && name.raw !== '') {
          expect(readmitted).toMatchObject({ ok: false, errors: { category: { reason: 'empty' } } });
        } else {
          expect(readmitted).toEqual({ ok: true, text: cleaned });
          // Readmitting the name it gave back changes nothing
          expect(readmitCategoryName(cleaned)).toEqual(readmitted);
        }
      }),
      runs(500)
    );
  });

  it('matches the Default Category ignoring case only once Hidden characters are removed and the name trimmed', () => {
    // Uncategorized in mixed case, sometimes with a character that is not Hidden inside it (an
    // invisible one Admission keeps, or a space), then Hidden characters anywhere in it and spaces
    // and Hidden characters around it
    const spaceOrHidden = fc.oneof(
      fc.constantFrom(...SPACES).map((space): PastedText => ({ raw: space, visible: space })),
      hiddenCharacter.map((hidden): PastedText => ({ raw: hidden, visible: '' }))
    );
    const uncategorized = fc
      .record({
        stem: fc.mixedCase(fc.constant(DEFAULT_CATEGORY)),
        keptInside: fc.option(
          fc.tuple(
            fc.integer({ min: 1, max: DEFAULT_CATEGORY.length - 1 }),
            fc.oneof(fc.constantFrom(...KEPT_INVISIBLE), fc.constantFrom(...SPACES))
          ),
          { nil: undefined }
        ),
        hiddenInside: fc.array(fc.tuple(fc.nat(), hiddenCharacter), { maxLength: 3 }),
        before: fc.array(spaceOrHidden, { maxLength: 3 }),
        after: fc.array(spaceOrHidden, { maxLength: 3 })
      })
      .map(({ stem, keptInside, hiddenInside, before, after }): PastedText => {
        const visibleStem =
          keptInside === undefined ? stem : `${stem.slice(0, keptInside[0])}${keptInside[1]}${stem.slice(keptInside[0])}`;
        // Hidden characters go between two code points of the stem, never inside a pair
        const codePoints = Array.from(visibleStem);
        for (const [at, hidden] of hiddenInside) {
          codePoints.splice(at % (codePoints.length + 1), 0, hidden);
        }
        const pieces = [...before, { raw: codePoints.join(''), visible: visibleStem }, ...after];
        return {
          raw: pieces.map((piece) => piece.raw).join(''),
          visible: pieces.map((piece) => piece.visible).join('')
        };
      });

    fc.assert(
      fc.property(uncategorized, (name) => {
        const readmitted = readmitCategoryName(name.raw);
        const matchesDefault = readmitted.ok && readmitted.text.toLowerCase() === DEFAULT_CATEGORY.toLowerCase();

        expect(matchesDefault).toBe(name.visible.trim().toLowerCase() === DEFAULT_CATEGORY.toLowerCase());
      }),
      runs(500)
    );
  });
});
