import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  admittedText,
  anyText,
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
import { DEFAULT_CATEGORY } from '../../types';
import { admit, PROMPT_LIMITS, type PromptField, readmitCategoryName } from '../promptAdmission';

/**
 * Admission (CONTEXT.md, ADR-001) as properties, for any text: it removes the Hidden characters and
 * nothing else, trims the title and the Category name but never the content, refuses (never shortens)
 * text that is empty or too long, and admitting admitted text changes nothing. Every Prompt in the
 * Library went through it, so the other properties (Share codes, Backups) rest on these.
 */

const FIELDS: readonly PromptField[] = ['title', 'content', 'category'];

describe('Admission, for any text', () => {
  it('removes the Hidden characters and nothing else: the content is Verbatim, the title and the Category name trimmed', () => {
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

  it('leaves no Hidden character in any field it admits, whatever the text holds', () => {
    fc.assert(
      fc.property(anyText(40), anyText(200), anyText(40), (title, content, category) => {
        const admission = admit({ title, content, category });
        if (admission.ok) {
          expect(hiddenCharactersIn(admission.text.title)).toEqual([]);
          expect(hiddenCharactersIn(admission.text.content)).toEqual([]);
          expect(hiddenCharactersIn(admission.text.category)).toEqual([]);
        }
      }),
      runs(1000)
    );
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
