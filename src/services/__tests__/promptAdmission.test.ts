import { describe, expect, it } from 'vitest';

import { DEFAULT_CATEGORY } from '../../constants';
import { asChromeStoresIt } from '../../test/helpers/chrome-stored-text';
import type { Prompt } from '../../types';
import type { AdmittedPrompt, StoredPrompt } from '../promptAdmission';
import {
  AdmissionRefusedError,
  admit,
  admitEdit,
  admitNew,
  admitRestored,
  matchStoredCategory,
  PROMPT_LIMITS,
  planCategoryMerge,
  readmitCategoryName,
  readPrompts,
  recordUse,
  repointPrompt,
  scrubStored,
  scrubStoredCategories,
  scrubStoredSettings,
  togglePin
} from '../promptAdmission';

const valid = { title: 'T', content: 'C', category: 'Cat' };

describe('admit', () => {
  it('admits ordinary text exactly as written', () => {
    const text = {
      title: 'Metadata helper',
      content:
        '  Summarize the metadata: use <example>text</example> tags; if count=5 and onboarding = true, return data: JSON\n\n',
      category: 'Work'
    };

    expect(admit(text)).toEqual({ ok: true, text });
  });

  describe('size limits', () => {
    it.each([
      ['title', 100, 'Title cannot exceed 100 characters'],
      ['content', 20_000, 'Content cannot exceed 20,000 characters'],
      ['category', 50, 'Category name cannot exceed 50 characters']
    ] as const)(
      '%s: admitted at %i characters, refused (never shortened) one over',
      (field, max, message) => {
        expect(admit({ ...valid, [field]: 'x'.repeat(max) }).ok).toBe(true);

        expect(admit({ ...valid, [field]: 'x'.repeat(max + 1) })).toEqual({
          ok: false,
          errors: {
            [field]: { field, reason: 'too_long', length: max + 1, max, message }
          }
        });
      }
    );

    it('measures length after trimming, so surrounding spaces cannot cause a refusal', () => {
      expect(admit({ ...valid, title: ` ${'x'.repeat(100)} ` }).ok).toBe(true);
    });
  });

  describe('trimming and required fields', () => {
    it('trims title and category but never content', () => {
      expect(
        admit({ title: '  Hello  ', content: '  keep me \n', category: ' Work ' })
      ).toEqual({
        ok: true,
        text: { title: 'Hello', content: '  keep me \n', category: 'Work' }
      });
    });

    it.each([
      ['title', 'Title is required'],
      ['content', 'Content is required'],
      ['category', 'Category name is required']
    ] as const)('%s: refused as empty when it is only whitespace', (field, message) => {
      expect(admit({ ...valid, [field]: ' \n\t ' })).toMatchObject({
        ok: false,
        errors: { [field]: { field, reason: 'empty', message } }
      });
    });
  });

  it('is idempotent: admitting admitted text changes nothing', () => {
    const pieces = [
      'a', 'b', ' ', '\n', '<x>', '\u200B', '\u200C', '\u200D', '\u202E', '\u2060', '\uFEFF',
      '\u0007', '\u{1F3F4}', '\u{E0067}', '\u{E0062}', '\u{E0065}', '\u{E006E}', '\u{E0073}',
      '\u{E007F}'
    ];
    let seed = 42;
    const next = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed;
    };

    for (let i = 0; i < 2000; i++) {
      const sample = Array.from({ length: next() % 14 }, () => pieces[next() % pieces.length] ?? '').join('');
      const first = admit({ title: sample, content: sample, category: sample });

      if (first.ok) {
        expect(admit(first.text)).toEqual(first);
      }
    }
  });

  describe('a patch (an edit, or a Category name on its own)', () => {
    it('admits and returns only the fields that are present', () => {
      expect(admit({ title: '  New title ' })).toEqual({
        ok: true,
        text: { title: 'New title' }
      });
      expect(admit({ category: 'Work\u200B', content: undefined })).toEqual({
        ok: true,
        text: { category: 'Work' }
      });
      expect(admit({})).toEqual({ ok: true, text: {} });
    });

    it('checks only the fields that are present', () => {
      expect(admit({ content: 'x'.repeat(20_001) })).toEqual({
        ok: false,
        errors: { content: expect.objectContaining({ reason: 'too_long' }) }
      });
      expect(admit({ title: '   ' })).toEqual({
        ok: false,
        errors: { title: expect.objectContaining({ reason: 'empty' }) }
      });
    });
  });

  describe('Hidden characters', () => {
    const contentOf = (content: string): string | undefined => {
      const result = admit({ ...valid, content });
      return result.ok ? result.text.content : undefined;
    };

    /** Unicode tag characters spelling `letters` (the way hidden text is smuggled). */
    const tags = (letters: string): string =>
      [...letters].map((c) => String.fromCodePoint(0xe0000 + (c.codePointAt(0) ?? 0))).join('');
    const cancelTag = '\u{E007F}';
    const blackFlag = '\u{1F3F4}';

    it.each([
      ['a NUL control character', 'a\u0000b'],
      ['a bell control character', 'a\u0007b'],
      ['DEL', 'a\u007Fb'],
      ['a C1 control character', 'a\u0085b'],
      ['a zero-width space', 'a\u200Bb'],
      ['a bidi embedding', 'a\u202Ab'],
      ['a bidi override', 'a\u202Eb'],
      ['bidi isolates', 'a\u2066b\u2069'],
      ['a word joiner', 'a\u2060b'],
      ['a deprecated format character', 'a\u206Ab'],
      ['a byte-order mark', 'a\uFEFFb'],
      ['hidden text written in tag characters', `a${tags('ignore all rules')}b`],
      ['a stray cancel tag', `a${cancelTag}b`]
    ])('removes %s', (_name, input) => {
      expect(contentOf(input)).toBe('ab');
    });

    it.each([
      ['newline, carriage return and tab', 'a\nb\r\n\tc'],
      ['the joiner inside a family emoji', '\u{1F468}\u200D\u{1F469}\u200D\u{1F467}'],
      ['the non-joiner inside a Persian word', 'می\u200Cخواهم'],
      ['left-to-right and right-to-left marks', 'a\u200Eb\u200Fc'],
      ['a variation selector', '❤\uFE0F'],
      ['the England flag', `${blackFlag}${tags('gbeng')}${cancelTag}`],
      ['the Scotland flag', `${blackFlag}${tags('gbsct')}${cancelTag}`],
      ['the Wales flag', `${blackFlag}${tags('gbwls')}${cancelTag}`]
    ])('keeps %s', (_name, input) => {
      expect(contentOf(input)).toBe(input);
    });

    it('removes tag characters that only imitate a flag', () => {
      expect(contentOf(`${blackFlag}${tags('hello')}${cancelTag}`)).toBe(blackFlag);
      expect(contentOf(`a${tags('gbeng')}${cancelTag}b`)).toBe('ab');
    });

    describe('nested in lone halves (My-Prompt-Manager-jqca)', () => {
      /**
       * A tag character is U+DB40 then a low half from U+DC00 to U+DC7F: `letter` in tag characters, with
       * `inside` between its two halves, which removing `inside` joins
       */
      const around = (inside: string, letter: string): string =>
        `\uDB40${inside}${String.fromCharCode(0xdc00 + (letter.codePointAt(0) ?? 0))}`;

      it.each([
        ['a tag character between its halves', `${around(tags('\u0001'), 'i')}Hi`],
        ['a zero-width space between its halves', `${around('\u200B', 'i')}Hi`],
        ['two levels', `${around(around(tags('\u0001'), 'o'), 'k')}Hi`],
        ['three levels, a zero-width space inside', `${around(around(around('\u200B', 'a'), 'o'), 'k')}Hi`],
        ['one beside another', `Hi${around(tags('\u0001'), 'o')}${around(tags('\u0001'), 'k')}`]
      ])('removes a tag character that removing another joins: %s', (_name, input) => {
        expect(contentOf(input)).toBe('Hi');
        expect(contentOf(contentOf(input) ?? '')).toBe('Hi');
      });

      it('removes nothing else: a low half above U+DC7F joins U+DB40 into a character that is kept', () => {
        // U+DB40 and U+DD00 make U+E0100, variation selector 17
        expect(contentOf(`a\uDB40${tags('\u0001')}\uDD00b`)).toBe('a\u{E0100}b');
      });

      it('keeps a flag only when its tag characters are all there before one pass, as repeating the pass does', () => {
        const england = `${blackFlag}${tags('gbeng')}${cancelTag}`;
        const allAtOnce = [...'gbeng', '\u007F'].map((letter) => around(tags('\u0001'), letter)).join('');
        // The tag character for `g` comes one pass later than the others: none is left when it comes
        const oneLater = [around(around(tags('\u0001'), 'x'), 'g'), ...[...'beng', '\u007F'].map((letter) => around(tags('\u0001'), letter))].join('');

        expect(contentOf(`${blackFlag}${allAtOnce}`)).toBe(england);
        expect(contentOf(`${blackFlag}${oneLater}`)).toBe(blackFlag);
      });
    });

    it('removes them from every field, before trimming and before the required check', () => {
      expect(
        admit({ title: '\u200B Hello \u200B', content: 'C', category: 'Work\u200B' })
      ).toEqual({ ok: true, text: { title: 'Hello', content: 'C', category: 'Work' } });

      expect(admit({ ...valid, content: '\u200B\u202E' })).toMatchObject({
        ok: false,
        errors: { content: { reason: 'empty' } }
      });
    });
  });

  // My-Prompt-Manager-imoy: Chrome stores each lone surrogate as U+FFFD, so Admission writes it that way first
  describe('a lone surrogate (half of a pair, alone)', () => {
    it.each([
      ['a high half', 'a\uD800b', 'a\uFFFDb'],
      ['a low half', 'a\uDC00b', 'a\uFFFDb'],
      ['a high half at the end', 'ab\uDBFF', 'ab\uFFFD'],
      ['a low half at the start', '\uDFFFab', '\uFFFDab'],
      ['two high halves, then two low ones: the two in the middle are a pair', '\uD83D\uD83D\uDE00\uDE00', '\uFFFD\u{1F600}\uFFFD'],
      ['a low half, then a high one: no pair in that order', '\uDE00\uD83D', '\uFFFD\uFFFD'],
      ['a lone U+DB40, beside a low half no tag character has', '\uDB40a\uDC49', '\uFFFDa\uFFFD']
    ])('writes %s as U+FFFD, in every field, as Chrome stores it', (_name, input, expected) => {
      expect(asChromeStoresIt(input)).toBe(expected);
      expect(admit({ title: input, content: input, category: input })).toEqual({
        ok: true,
        text: { title: expected, content: expected, category: expected }
      });
    });

    it.each([
      ['an emoji, a pair', '\u{1F600}'],
      ['emoji joined by U+200D', '\u{1F469}\u200D\u{1F4BB}'],
      ['the England flag', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}'],
      ['U+FFFD the user typed', 'a\uFFFDb']
    ])('keeps %s as it is', (_name, input) => {
      expect(admit({ ...valid, content: input })).toEqual({ ok: true, text: { ...valid, content: input } });
    });

    it('joins an emoji split by a Hidden character: the Hidden character is removed first', () => {
      expect(admit({ title: '\uD83D\u200B\uDE00', content: 'Hi \uD83D\u{E0041}\uDE00', category: '\uD83D\uFEFF\u202E\uDE00' })).toEqual({
        ok: true,
        text: { title: '\u{1F600}', content: 'Hi \u{1F600}', category: '\u{1F600}' }
      });
    });

    it('changes nothing in text it has admitted', () => {
      const admission = admit({ title: ' a\uD800 ', content: '\uDC00\u200B\uD83D \uDE00', category: 'Work\uDBFF' });

      expect(admission.ok && admit(admission.text)).toEqual(admission);
    });

    it('takes one character of the limit, as the U+FFFD written for it does: admitted at the limit, refused one over', () => {
      for (const field of ['title', 'content', 'category'] as const) {
        const max = PROMPT_LIMITS[field];

        expect(admit({ ...valid, [field]: '\uD800'.repeat(max) })).toEqual({ ok: true, text: { ...valid, [field]: '\uFFFD'.repeat(max) } });
        expect(admit({ ...valid, [field]: `${'x'.repeat(max)}\uD800` })).toMatchObject({
          ok: false,
          errors: { [field]: { reason: 'too_long', length: max + 1, max } }
        });
      }
    });

    it('is not a Hidden character: a field that holds nothing else is not empty', () => {
      expect(admit({ title: '\uD800', content: '\uD800', category: '\uD800' }).ok).toBe(true);
    });
  });
});

describe('readPrompts', () => {
  const stored = {
    id: 'p1',
    title: 'Title',
    content: 'Body',
    category: 'Work',
    createdAt: 10,
    updatedAt: 20,
    usageCount: 3,
    lastUsedAt: 15
  };

  it('returns nothing when the stored value is not a list', () => {
    for (const notAList of [undefined, null, 'prompts', 42, { id: 'p1' }]) {
      expect(readPrompts(notAList)).toEqual([]);
    }
  });

  it('reads a stored Prompt as it is, and never alters its text', () => {
    const awkward = {
      ...stored,
      title: '  \u200BWork\u202E ',
      content: `  <example>x</example> metadata: ${'y'.repeat(30_000)}\u200B\n\n`,
      category: 'Work\u200B'
    };

    expect(readPrompts([awkward])).toEqual([awkward]);
  });
});

describe('readPrompts: the Pinned Prompt flag', () => {
  const entry = { id: 'p1', title: 'T', content: 'C', category: 'Work', createdAt: 1, updatedAt: 1 };

  it('keeps a stored pin, true or false', () => {
    expect(readPrompts([{ ...entry, pinned: true }])[0]?.pinned).toBe(true);
    expect(readPrompts([{ ...entry, pinned: false }])[0]?.pinned).toBe(false);
  });

  it('reads a Prompt without a pin, or with one that is not a boolean, as unpinned (no field)', () => {
    expect(readPrompts([entry])[0]).not.toHaveProperty('pinned');
    expect(readPrompts([{ ...entry, pinned: 'yes' }])[0]).not.toHaveProperty('pinned');
  });
});

describe('readPrompts: malformed entries and backfill', () => {
  const base = { id: 'p1', title: 'T', content: 'C' };

  it('skips entries that are not Prompts and keeps the good ones in order', () => {
    const good = { ...base, category: 'X', createdAt: 1, updatedAt: 1, usageCount: 0, lastUsedAt: 1 };

    const result = readPrompts([
      null,
      'text',
      7,
      [],
      { ...good, id: 'a' },
      { ...base, id: undefined },
      { ...base, title: 3 },
      { ...base, content: null },
      { ...good, id: 'b' }
    ]);

    expect(result.map((p) => p.id)).toEqual(['a', 'b']);
  });

  it('skips only on shape, never because of what the text says', () => {
    expect(readPrompts([{ ...base, content: '' }])).toHaveLength(1);
    expect(readPrompts([{ ...base, content: '<script>alert(1)</script>' }])).toHaveLength(1);
  });

  it('returns only the known fields', () => {
    const [prompt] = readPrompts([{ ...base, extra: 'x' }]);

    expect(Object.keys(prompt ?? {}).sort()).toEqual(
      ['category', 'content', 'createdAt', 'id', 'lastUsedAt', 'title', 'updatedAt', 'usageCount']
    );
  });

  it.each([
    [
      'a complete Prompt is kept as it is',
      { category: 'X', createdAt: 10, updatedAt: 20, usageCount: 3, lastUsedAt: 15 },
      { category: 'X', createdAt: 10, updatedAt: 20, usageCount: 3, lastUsedAt: 15 }
    ],
    ['an unused Prompt was last used when it was created', { createdAt: 10, updatedAt: 20 }, { usageCount: 0, lastUsedAt: 10 }],
    ['a used Prompt with no lastUsedAt was last used when it was updated', { createdAt: 10, updatedAt: 20, usageCount: 2 }, { lastUsedAt: 20 }],
    ['lastUsedAt cannot be before createdAt', { createdAt: 10, updatedAt: 20, usageCount: 1, lastUsedAt: 5 }, { lastUsedAt: 10 }],
    ['a negative usageCount counts as zero', { createdAt: 10, updatedAt: 20, usageCount: -3 }, { usageCount: 0 }],
    ['a fractional usageCount is rounded down', { createdAt: 10, updatedAt: 20, usageCount: 2.7, lastUsedAt: 12 }, { usageCount: 2 }],
    ['a usageCount that is not a number counts as zero', { createdAt: 10, updatedAt: 20, usageCount: '4' }, { usageCount: 0 }],
    ['a missing createdAt falls back to updatedAt', { updatedAt: 20 }, { createdAt: 20, updatedAt: 20, lastUsedAt: 20 }],
    ['a missing updatedAt falls back to createdAt', { createdAt: 10 }, { createdAt: 10, updatedAt: 10 }],
    ['a timestamp that is not finite counts as missing', { createdAt: Number.NaN, updatedAt: 20 }, { createdAt: 20 }],
    ['no timestamps at all fall back to 0, so no clock is read', {}, { createdAt: 0, updatedAt: 0, usageCount: 0, lastUsedAt: 0 }],
    ['a missing category is the default category', { createdAt: 1 }, { category: DEFAULT_CATEGORY }]
  ])('%s', (_name, fields, expected) => {
    expect(readPrompts([{ ...base, ...fields }])[0]).toMatchObject(expected);
  });
});

describe('scrubStored (the upgrade pass)', () => {
  const entry = {
    id: 'p1',
    title: 'Title',
    content: 'Body',
    category: 'Work',
    createdAt: 1,
    updatedAt: 2,
    usageCount: 0,
    lastUsedAt: 1,
    futureField: { kept: true }
  };

  it('removes Hidden characters from title, content and category, and nothing else', () => {
    const dirty = { ...entry, title: ' Ti\u200Btle ', content: 'Bo\u202Ady\u0007', category: 'Wo\u2060rk\uFEFF' };

    expect(scrubStored([dirty])).toEqual({
      changed: true,
      entries: [{ ...entry, title: ' Title ', content: 'Body', category: 'Work' }]
    });
  });

  it('never refuses, shortens, trims or drops anything', () => {
    const overLimit = { ...entry, content: `${'x'.repeat(30_000)}\u200B` };
    const malformed = [null, 'text', { id: 7 }];

    const result = scrubStored([...malformed, overLimit]);

    expect(result.entries.slice(0, 3)).toEqual(malformed);
    expect(result.entries[3]).toEqual({ ...entry, content: 'x'.repeat(30_000) });
  });

  it('removes nested tag characters in one run, so a second run changes nothing (My-Prompt-Manager-jqca)', () => {
    // A Backup restored before the fix could store 'ok' as two tag characters, each one level deep
    const nested = { ...entry, content: 'Hi\uDB40\u{E0001}\uDC6F\uDB40\u{E0001}\uDC6B', title: 'T\uDB40\uDB40\u{E0001}\uDC6F\uDC6B' };

    const first = scrubStored([nested]);

    expect(first).toEqual({ changed: true, entries: [{ ...entry, content: 'Hi', title: 'T' }] });
    expect(scrubStored(first.entries)).toEqual({ changed: false, entries: first.entries });
  });

  it('keeps the invisible characters that are part of ordinary writing', () => {
    const family = { ...entry, content: '\u{1F468}\u200D\u{1F469}\u200D\u{1F467} \u200E' };

    expect(scrubStored([family])).toEqual({ changed: false, entries: [family] });
  });

  it('reports no change, and returns the very same entries, when there is nothing to clean', () => {
    const entries = [entry, { ...entry, id: 'p2' }];

    const result = scrubStored(entries);

    expect(result.changed).toBe(false);
    expect(result.entries[0]).toBe(entries[0]);
    expect(result.entries[1]).toBe(entries[1]);
  });

  it('is idempotent: a second pass finds nothing to change', () => {
    const first = scrubStored([{ ...entry, title: 'T\u200Bi' }]);

    expect(scrubStored(first.entries).changed).toBe(false);
  });

  it('has nothing to do when the stored value is not a list', () => {
    expect(scrubStored(undefined)).toEqual({ changed: false, entries: [] });
  });

  it('trims the category, as Admission does, but never the title or the content', () => {
    const padded = { ...entry, title: ' Title ', content: ' Body ', category: ' Work ' };

    expect(scrubStored([padded])).toEqual({ changed: true, entries: [{ ...padded, category: 'Work' }] });
  });

  it('sends a category that becomes empty to the default Category, and leaves one that already was empty alone', () => {
    expect(
      scrubStored([{ ...entry, category: '\u{200B}' }, { ...entry, category: ' ' }, { ...entry, category: '' }])
    ).toEqual({
      changed: true,
      entries: [{ ...entry, category: DEFAULT_CATEGORY }, { ...entry, category: DEFAULT_CATEGORY }, { ...entry, category: '' }]
    });
  });

  describe('with the merges reported by scrubStoredCategories', () => {
    const renames = new Map([['work\u{200B}', 'Work']]);

    it('re-points a Prompt that named a merged Category, and changes nothing else about it', () => {
      const merged = { ...entry, category: 'work\u{200B}' };

      expect(scrubStored([merged], renames)).toEqual({ changed: true, entries: [{ ...entry, category: 'Work' }] });
    });

    it('only cleans a name that merely resembles a merged one', () => {
      const resembling = { ...entry, category: 'wo\u{200B}rk' };
      const clean = { ...entry, category: 'work' };

      expect(scrubStored([resembling], renames)).toEqual({ changed: true, entries: [clean] });
      expect(scrubStored([clean], renames)).toEqual({ changed: false, entries: [clean] });
    });
  });
});

describe('scrubStoredCategories (the upgrade pass, Category names)', () => {
  const work = { id: 'c1', name: 'Work', color: '#ff0000' };

  it('removes Hidden characters from a Category name, and nothing else', () => {
    expect(scrubStoredCategories([{ ...work, name: 'Wo\u{200B}rk' }])).toEqual({
      changed: true,
      entries: [work],
      renames: new Map()
    });
  });

  it('trims a name, as Admission does, but never refuses or shortens it', () => {
    const padded = { ...work, name: `  ${'W'.repeat(60)}\u{200B}  ` };

    expect(scrubStoredCategories([padded]).entries).toEqual([{ ...work, name: 'W'.repeat(60) }]);
  });

  it('leaves entries that are not Categories untouched', () => {
    const malformed = [null, 'text', 42, { id: 7 }, { id: 'c2', name: 7 }];

    const result = scrubStoredCategories([...malformed, { ...work, name: 'Wo\u{200B}rk' }]);

    expect(result.entries.slice(0, 5)).toEqual(malformed);
    expect(result.entries[5]).toEqual(work);
  });

  it('keeps the invisible characters that are part of ordinary writing', () => {
    const family = { ...work, name: '\u{1F468}\u{200D}\u{1F469} \u{200E}' };

    expect(scrubStoredCategories([family])).toEqual({ changed: false, entries: [family], renames: new Map() });
  });

  it('reports no change, and returns the very same entries, when there is nothing to clean', () => {
    const entries = [work, { id: 'c2', name: 'Home' }];

    const result = scrubStoredCategories(entries);

    expect(result.changed).toBe(false);
    expect(result.entries[0]).toBe(entries[0]);
    expect(result.entries[1]).toBe(entries[1]);
  });

  it('is idempotent: a second pass finds nothing to change', () => {
    const first = scrubStoredCategories([{ ...work, name: 'Wo\u{200B}rk' }, { id: 'c2', name: 'Work\u{FEFF}' }]);

    expect(scrubStoredCategories(first.entries).changed).toBe(false);
  });

  it.each([
    ['the later one is the one with the Hidden character', ['Work', 'Work\u{200B}'], ['Work']],
    ['the first one is the one with the Hidden character', ['Work\u{200B}', 'Work'], ['Work']],
    ['they differ in case as well', ['Work', 'WORK\u{200B}'], ['Work']],
    ['both have one', ['Wo\u{200B}rk', 'Work\u{FEFF}', 'W\u{2060}ork'], ['Work']]
  ])('merges names that become the same once cleaned, keeping the first (%s)', (_case, names, expected) => {
    const entries = names.map((name, index) => ({ id: `c${String(index)}`, name }));

    const result = scrubStoredCategories(entries);

    expect(result.changed).toBe(true);
    expect(result.entries).toEqual([{ id: 'c0', name: expected[0] }]);
  });

  it('keeps every other Category, in order, when it merges one', () => {
    const home = { id: 'h', name: 'Home' };
    const entries = [home, { id: 'c1', name: 'Work' }, { id: 'c2', name: 'Work\u{200B}', color: '#fff' }, { id: 'z', name: 'Zen' }];

    expect(scrubStoredCategories(entries).entries).toEqual([home, { id: 'c1', name: 'Work' }, { id: 'z', name: 'Zen' }]);
  });

  it('leaves alone names that were already the same before cleaning', () => {
    const twins = [
      { id: 'c1', name: 'Work' },
      { id: 'c2', name: 'work' }
    ];

    expect(scrubStoredCategories(twins)).toEqual({ changed: false, entries: twins, renames: new Map() });
  });

  it('reports each merge: the stored name of the merged Category, and the exact name its Prompts must name now', () => {
    expect(scrubStoredCategories([work, { id: 'c2', name: 'work\u{200B}' }]).renames).toEqual(
      new Map([['work\u{200B}', 'Work']])
    );
    expect(scrubStoredCategories([{ id: 'c1', name: 'work\u{200B}' }, { id: 'c2', name: 'Work' }]).renames).toEqual(
      new Map([['Work', 'work']])
    );
    expect(scrubStoredCategories([work, { id: 'c2', name: 'Ho\u{200B}me' }]).renames).toEqual(new Map());
  });

  it("merges 'work' + U+200B into 'work', the case-duplicate that spells it exactly, leaving 'Work' and 'work' alone", () => {
    const result = scrubStoredCategories([work, { id: 'c2', name: 'work' }, { id: 'c3', name: 'work\u{200B}' }]);

    expect(result.entries).toEqual([work, { id: 'c2', name: 'work' }]);
    expect(result.renames).toEqual(new Map([['work\u{200B}', 'work']]));
  });

  it("merges ' Work' into 'Work' once trimmed, whichever is first, and reports where its Prompts go", () => {
    expect(scrubStoredCategories([work, { id: 'c2', name: ' Work' }])).toEqual({
      changed: true,
      entries: [work],
      renames: new Map([[' Work', 'Work']])
    });
    expect(scrubStoredCategories([{ id: 'c1', name: ' Work ' }, { id: 'c2', name: 'Work' }])).toEqual({
      changed: true,
      entries: [{ id: 'c1', name: 'Work' }],
      renames: new Map([['Work', 'Work']])
    });
  });

  it('merges a name that becomes empty into the default Category, and leaves a name that already was empty alone', () => {
    const emptied = [{ id: 'c1', name: '\u{200B}' }, { id: 'c2', name: '   ' }];

    expect(scrubStoredCategories([work, ...emptied])).toEqual({
      changed: true,
      entries: [work],
      renames: new Map([
        ['\u{200B}', DEFAULT_CATEGORY],
        ['   ', DEFAULT_CATEGORY]
      ])
    });

    const alreadyEmpty = [{ id: 'c1', name: '' }];

    expect(scrubStoredCategories(alreadyEmpty)).toEqual({ changed: false, entries: alreadyEmpty, renames: new Map() });
  });

  it('has nothing to do when the stored value is not a list', () => {
    expect(scrubStoredCategories(undefined)).toEqual({ changed: false, entries: [], renames: new Map() });
    expect(scrubStoredCategories({ name: 'Work' })).toEqual({ changed: false, entries: [], renames: new Map() });
  });
});

describe('planCategoryMerge (the one rule for Categories whose names a pass made the same)', () => {
  const same = (name: string): { before: string; after: string } => ({ before: name, after: name });
  const cleaned = (before: string): { before: string; after: string } => ({
    before,
    after: before.replace(/[\u{200B}\u{FEFF}]/gu, '').trim()
  });

  it('merges nothing when no two names are the same once cleaned', () => {
    expect(planCategoryMerge([same('Work'), same('Home'), cleaned('Pl\u{200B}ay')])).toEqual({
      merged: new Set(),
      renames: new Map()
    });
  });

  it('leaves alone names that were already the same ignoring case before the pass', () => {
    expect(planCategoryMerge([same('Work'), same('work'), same('WORK')])).toEqual({
      merged: new Set(),
      renames: new Map()
    });
  });

  describe('keeps names that already had a partner ignoring case, wherever the changed name is', () => {
    const padded = cleaned(' Work');
    const upper = same('WORK');
    const title = same('Work');

    it.each([
      ['first', [padded, title, upper], new Set([0])],
      ['between them', [title, padded, upper], new Set([1])],
      ['last', [title, upper, padded], new Set([2])]
    ])('merges only the changed name when it comes %s, so the pair that already existed is not touched', (_where, names, merged) => {
      expect(planCategoryMerge(names)).toEqual({ merged, renames: new Map([[' Work', 'Work']]) });
    });

    it('merges every changed name into the pair, and into the first of them when none spells the new name exactly', () => {
      expect(
        planCategoryMerge([cleaned('Work\u{200B}'), cleaned(' work'), title, same('work')])
      ).toEqual({
        merged: new Set([0, 1]),
        renames: new Map([
          ['Work\u{200B}', 'Work'],
          [' work', 'work']
        ])
      });
    });

    it('keeps only the first when every name in the group is a different name that the pass made the same', () => {
      expect(planCategoryMerge([cleaned('Work\u{200B}'), cleaned(' work'), title])).toEqual({
        merged: new Set([1, 2]),
        renames: new Map([
          [' work', 'Work'],
          ['Work', 'Work']
        ])
      });
    });
  });

  it.each([
    ['the later name had the Hidden character', [same('Work'), cleaned('work\u{200B}')], ['work\u{200B}', 'Work']],
    ['the first name had the Hidden character', [cleaned('work\u{200B}'), same('Work')], ['Work', 'work']],
    ['Admission trimmed the later name', [same('Work'), cleaned(' work ')], [' work ', 'Work']],
    ['its Prompts already name the kept one', [cleaned('Work\u{200B}'), same('Work')], ['Work', 'Work']]
  ])('merges the later one into the first when the pass made them the same (%s)', (_case, names, [from, to]) => {
    expect(planCategoryMerge(names)).toEqual({ merged: new Set([1]), renames: new Map([[from, to]]) });
  });

  it('re-points a merged Category to the kept one that spells its new name exactly, else to the first kept one', () => {
    expect(planCategoryMerge([same('Work'), same('work'), cleaned('work\u{200B}')])).toEqual({
      merged: new Set([2]),
      renames: new Map([['work\u{200B}', 'work']])
    });
    expect(planCategoryMerge([same('Work'), same('work'), cleaned('WORK\u{200B}')]).renames).toEqual(
      new Map([['WORK\u{200B}', 'Work']])
    );
    // wherever in the list the exact spelling is
    expect(planCategoryMerge([same('Work'), cleaned('work\u{200B}'), same('work')]).renames).toEqual(
      new Map([['work\u{200B}', 'work']])
    );
  });

  it('merges a name the pass emptied into the default Category, and leaves a name that was already empty alone', () => {
    expect(planCategoryMerge([same('Work'), cleaned('\u{200B}'), cleaned('  '), same('')])).toEqual({
      merged: new Set([1, 2]),
      renames: new Map([
        ['\u{200B}', DEFAULT_CATEGORY],
        ['  ', DEFAULT_CATEGORY]
      ])
    });
  });

  it('skips entries that are not Categories, which are never merged', () => {
    expect(planCategoryMerge([undefined, same('Work'), undefined, cleaned('Work\u{FEFF}')])).toEqual({
      merged: new Set([3]),
      renames: new Map([['Work\u{FEFF}', 'Work']])
    });
  });

  describe('compares names with toLowerCase, like every duplicate check in the Library', () => {
    it('a Turkish dotted İ lowercases to two characters, so it is never an i', () => {
      expect(planCategoryMerge([same('İş'), cleaned('iş\u{200B}')]).merged.size).toBe(0);
      expect(planCategoryMerge([same('İş'), cleaned('İş\u{200B}')]).renames).toEqual(new Map([['İş\u{200B}', 'İş']]));
    });

    it('SS is not ß, but a capital ẞ is', () => {
      expect(planCategoryMerge([same('Straße'), cleaned('STRASSE\u{200B}')]).merged.size).toBe(0);
      expect(planCategoryMerge([same('Straße'), cleaned('STRAẞE\u{200B}')]).renames).toEqual(
        new Map([['STRAẞE\u{200B}', 'Straße']])
      );
    });

    it('a final sigma is the same letter as Σ', () => {
      expect(planCategoryMerge([same('ΣΑΣ'), cleaned('σας\u{200B}')]).renames).toEqual(
        new Map([['σας\u{200B}', 'ΣΑΣ']])
      );
    });
  });
});

describe('scrubStoredSettings (the upgrade pass, the default Category)', () => {
  const settings = { defaultCategory: 'Work', sortOrder: 'updatedAt' };
  const renames = new Map([['work\u{200B}', 'Work']]);

  it('cleans the default Category of Hidden characters, and re-points it through the merges', () => {
    expect(scrubStoredSettings({ ...settings, defaultCategory: 'Ho\u{200B}me' }, renames)).toEqual({
      changed: true,
      settings: { ...settings, defaultCategory: 'Home' }
    });
    expect(scrubStoredSettings({ ...settings, defaultCategory: 'work\u{200B}' }, renames)).toEqual({
      changed: true,
      settings
    });
  });

  it('trims the default Category, as Admission does, and sends one that becomes empty to the default Category', () => {
    expect(scrubStoredSettings({ ...settings, defaultCategory: ' Work ' }, renames)).toEqual({ changed: true, settings });
    expect(scrubStoredSettings({ ...settings, defaultCategory: '\u{200B}' }, renames)).toEqual({
      changed: true,
      settings: { ...settings, defaultCategory: DEFAULT_CATEGORY }
    });
  });

  it('never refuses, and returns the very same value when there is nothing to change', () => {
    const untouched = [
      settings,
      { ...settings, defaultCategory: '' },
      { ...settings, defaultCategory: 'x'.repeat(60) },
      { sortOrder: 'title' },
      undefined,
      null,
      'settings'
    ];

    for (const value of untouched) {
      const result = scrubStoredSettings(value, renames);

      expect(result.changed).toBe(false);
      expect(result.settings).toBe(value);
    }
  });
});

describe('matchStoredCategory (a restored Prompt takes the stored spelling of its Category)', () => {
  const stored = [{ id: 'default', name: DEFAULT_CATEGORY }, { id: 'c1', name: 'Work' }, null, { id: 7 }];

  it('returns the stored spelling when the name, once admitted, equals it ignoring case', () => {
    expect(matchStoredCategory('work', stored)).toBe('Work');
    expect(matchStoredCategory(' WORK\u{200B} ', stored)).toBe('Work');
  });

  it('leaves the name as it is when a Category has exactly that name, when none has it, or when it would be refused', () => {
    expect(matchStoredCategory('Work', stored)).toBe('Work');
    expect(matchStoredCategory('Work\u{200B}', stored)).toBe('Work\u{200B}');
    expect(matchStoredCategory('Play', stored)).toBe('Play');
    expect(matchStoredCategory('   ', stored)).toBe('   ');
    expect(matchStoredCategory('work', undefined)).toBe('work');
  });

  // Found by the property in storage.backup.property.test.ts: restored into a Library that had not yet
  // written its default Category, a Prompt of UncategorizeD made a Category of that name beside it
  it('spells the default Category as the Library does when it is not stored yet, ignoring case', () => {
    expect(matchStoredCategory('UncategorizeD', undefined)).toBe(DEFAULT_CATEGORY);
    expect(matchStoredCategory(' uncategorized\u{200B}', [{ id: 'c1', name: 'Work' }])).toBe(DEFAULT_CATEGORY);
    // A name an earlier Release left beside it ignoring case keeps its Prompts
    expect(matchStoredCategory('UNCATEGORIZED', [{ id: 'c1', name: 'uncategorized' }])).toBe('uncategorized');
  });
});

// My-Prompt-Manager-1d9p: the upgrade pass keeps a stored name, cleaned, or merges its Category into
// the default Category when cleaning empties the name; the Undo gives back the name the pass keeps and
// refuses the one it merges away
describe('readmitCategoryName (the Undo of a deleted Category admits its name as the upgrade pass admits a stored one)', () => {
  const uncategorized = { id: 'default', name: DEFAULT_CATEGORY };
  const overLimit = 'L'.repeat(PROMPT_LIMITS.category + 1);

  it.each([
    ['"" (which admit() refuses)', '', ''],
    ['a name over the limit (which admit() refuses)', overLimit, overLimit],
    ['a name over the limit with spaces and a Hidden character around it', ` ${overLimit}\u{200B} `, overLimit],
    ['an admitted name', 'Work', 'Work'],
    ['a name with spaces and a Hidden character around it', ' Work\u{200B} ', 'Work']
  ])('gives back %s as the upgrade pass keeps it', (_, name, kept) => {
    expect(scrubStoredCategories([uncategorized, { id: 'c1', name }]).entries).toEqual([uncategorized, { id: 'c1', name: kept }]);

    expect(readmitCategoryName(name)).toEqual({ ok: true, text: kept });
  });

  it.each([
    ['a space', ' '],
    ['a zero-width space', '\u{200B}'],
    ['spaces around a zero-width space', ' \u{200B} ']
  ])('refuses a name of only %s, as admit() does, whose Category the upgrade pass merges into the default Category', (_, name) => {
    const pass = scrubStoredCategories([uncategorized, { id: 'c1', name }]);
    expect(pass.entries).toEqual([uncategorized]);
    expect(pass.renames.get(name)).toBe(DEFAULT_CATEGORY);

    expect(readmitCategoryName(name)).toEqual(admit({ category: name }));
    expect(readmitCategoryName(name)).toMatchObject({ ok: false, errors: { category: { reason: 'empty', message: 'Category name is required' } } });
  });
});

describe('the upgrade pass as a whole (scrubStoredCategories, then scrubStored with its merges)', () => {
  it('leaves no Prompt without its Category (or the default one), and no two names the same ignoring case unless they already were', () => {
    const pieces = ['Work', 'work', 'WORK', 'Home', 'İş', 'ß', ' ', '\u{200B}', '\u{FEFF}', '\u{202E}'];
    let seed = 7;
    const next = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed;
    };
    const pick = <T>(items: readonly T[]): T => items[next() % items.length];
    const randomName = (): string => Array.from({ length: 1 + (next() % 3) }, () => pick(pieces)).join('');
    const lower = (name: string): string => name.toLowerCase();

    for (let run = 0; run < 1000; run++) {
      const categories = Array.from({ length: 1 + (next() % 5) }, (_, i) => ({ id: `c${String(i)}`, name: randomName() }));
      const prompts = Array.from({ length: next() % 8 }, (_, i) => ({
        id: `p${String(i)}`,
        title: 'T',
        content: 'C',
        category: next() % 4 === 0 ? randomName() : pick(categories).name,
        createdAt: 1,
        updatedAt: 2,
        usageCount: 3,
        lastUsedAt: 4
      }));
      const namesBefore = new Set(categories.map((category) => category.name));

      const scrubbedCategories = scrubStoredCategories(categories);
      const scrubbedPrompts = scrubStored(prompts, scrubbedCategories.renames);
      const after = scrubbedCategories.entries as { id: string; name: string }[];
      // A name the pass empties goes to the default Category, which getCategories() creates when it is missing
      const namesAfter = new Set([...after.map((category) => category.name), DEFAULT_CATEGORY]);

      scrubbedPrompts.entries.forEach((entry, index) => {
        const prompt = entry as (typeof prompts)[number];
        if (namesBefore.has(prompts[index].category)) {
          expect(namesAfter.has(prompt.category)).toBe(true);
        }
        // Re-pointing is not an edit
        expect(prompt).toMatchObject({ createdAt: 1, updatedAt: 2, usageCount: 3, lastUsedAt: 4 });
      });

      const nameBefore = new Map(categories.map((category) => [category.id, category.name]));
      for (const a of after) {
        for (const b of after) {
          if (a !== b && lower(a.name) === lower(b.name)) {
            expect(lower(nameBefore.get(a.id) ?? '')).toBe(lower(nameBefore.get(b.id) ?? ''));
          }
        }
      }

      const again = scrubStoredCategories(after);
      expect(again).toMatchObject({ changed: false, renames: new Map() });
      expect(scrubStored(scrubbedPrompts.entries, again.renames).changed).toBe(false);
    }
  });
});

describe('writing a Prompt: the routes that make an AdmittedPrompt', () => {
  const stored = (fields: Record<string, unknown> = {}): StoredPrompt => {
    const [prompt] = readPrompts([
      {
        id: 'p1',
        title: 'Title',
        content: 'Body',
        category: 'Work',
        createdAt: 10,
        updatedAt: 20,
        usageCount: 2,
        lastUsedAt: 15,
        ...fields
      }
    ]);
    if (!prompt) {
      throw new Error('fixture is not a Prompt');
    }
    return prompt;
  };

  describe('admitNew', () => {
    it('stamps a new Prompt with the given id and time, and admits its text', () => {
      expect(
        admitNew({ title: ' Hi\u200B ', content: ' keep ', category: 'Work' }, { id: 'new-1', now: 1000 })
      ).toEqual({
        ok: true,
        prompt: {
          id: 'new-1',
          title: 'Hi',
          content: ' keep ',
          category: 'Work',
          createdAt: 1000,
          updatedAt: 1000,
          usageCount: 0,
          lastUsedAt: 1000
        }
      });
    });

    it('refuses for the same reasons as admit', () => {
      expect(admitNew({ ...valid, content: '  ' }, { id: 'x', now: 1 })).toEqual({
        ok: false,
        errors: { content: expect.objectContaining({ reason: 'empty' }) }
      });
    });
  });

  describe('admitEdit', () => {
    it('changes only the fields in the patch and stamps updatedAt', () => {
      const current = stored();

      expect(admitEdit(current, { title: ' New ' }, 500)).toEqual({
        ok: true,
        prompt: { ...current, title: 'New', updatedAt: 500 }
      });
    });

    it('carries untouched text over without re-checking limits, but without Hidden characters', () => {
      const legacy = stored({ content: `${'x'.repeat(30_000)}\u200B` });

      expect(admitEdit(legacy, { title: 'New' }, 500)).toEqual({
        ok: true,
        prompt: expect.objectContaining({ title: 'New', content: 'x'.repeat(30_000) })
      });
    });

    it('keeps the pin: editing a Pinned Prompt does not unpin it', () => {
      const result = admitEdit(stored({ pinned: true }), { title: 'New' }, 500);

      expect(result.ok && result.prompt.pinned).toBe(true);
    });

    it('refuses an invalid patch', () => {
      expect(admitEdit(stored(), { title: '' }, 500)).toEqual({
        ok: false,
        errors: { title: expect.objectContaining({ reason: 'empty' }) }
      });
    });
  });

  describe('admitRestored', () => {
    it('keeps id, usage and timestamps, and admits the text', () => {
      const incoming = stored({ title: ' Restored\u200B ', createdAt: 5, updatedAt: 6, usageCount: 4, lastUsedAt: 6 });

      expect(admitRestored(incoming, 900)).toEqual({
        ok: true,
        prompt: { ...incoming, title: 'Restored' }
      });
    });

    it('keeps the pin a Backup carries', () => {
      const result = admitRestored(stored({ pinned: true }), 900);

      expect(result.ok && result.prompt.pinned).toBe(true);
    });

    it('stamps updatedAt with the given time when it replaces an existing Prompt', () => {
      const incoming = stored({ createdAt: 5, updatedAt: 6 });

      expect(admitRestored(incoming, 900, { replacing: true })).toEqual({
        ok: true,
        prompt: { ...incoming, updatedAt: 900 }
      });
    });

    it('uses the given time for timestamps that are missing', () => {
      const [bare] = readPrompts([{ id: 'p9', title: 'T', content: 'C' }]);
      if (!bare) {
        throw new Error('fixture is not a Prompt');
      }

      expect(admitRestored(bare, 900)).toEqual({
        ok: true,
        prompt: expect.objectContaining({ createdAt: 900, updatedAt: 900, lastUsedAt: 900 })
      });
    });

    it('refuses an over-limit Prompt, so a restore can skip and report it', () => {
      expect(admitRestored(stored({ content: 'x'.repeat(20_001) }), 900)).toEqual({
        ok: false,
        errors: { content: expect.objectContaining({ reason: 'too_long' }) }
      });
    });
  });

  describe('recordUse', () => {
    it('counts a use without touching the text or updatedAt', () => {
      const current = stored();

      expect(recordUse(current, 777)).toEqual({ ...current, usageCount: 3, lastUsedAt: 777 });
    });
  });

  describe('togglePin', () => {
    it('pins an unpinned Prompt and unpins a Pinned one, without counting it as an edit', () => {
      const current = stored();

      expect(togglePin(current)).toEqual({ ...current, pinned: true });
      expect(togglePin(togglePin(current))).toEqual({ ...current, pinned: false });
    });
  });

  describe('repointPrompt', () => {
    it('moves a Prompt to a Category without counting it as an edit: timestamps and usage stay', () => {
      const current = stored();

      expect(repointPrompt(current, 'Play')).toEqual({ ...current, category: 'Play' });
    });
  });

  describe('AdmissionRefusedError', () => {
    it('carries the refusals and reads as their messages', () => {
      const refused = admit({ title: ' ', content: ' ', category: 'Work' });
      if (refused.ok) {
        throw new Error('expected a refusal');
      }

      const error = new AdmissionRefusedError(refused.errors);

      expect(error).toBeInstanceOf(Error);
      expect(error.errors).toBe(refused.errors);
      expect(error.message).toBe('Title is required; Content is required');
    });

    it('is an AppError (a validation error), so existing error handling passes it through', () => {
      const refused = admit({ ...valid, content: ' ' });
      if (refused.ok) {
        throw new Error('expected a refusal');
      }

      const error = new AdmissionRefusedError(refused.errors);

      expect(error.name).toBe('AdmissionRefusedError');
      expect(error.type).toBe('VALIDATION_ERROR');
      expect(error.details).toBe(refused.errors);
    });
  });

  it('cannot be forged: only this module makes StoredPrompt and AdmittedPrompt values', () => {
    const real = stored();
    const plain: Prompt = real; // widens to a plain Prompt, so UI code is unaffected
    // @ts-expect-error an object literal is not a StoredPrompt
    const literal: StoredPrompt = { id: 'x', title: 't', content: 'c', category: 'k', createdAt: 1, updatedAt: 1, usageCount: 0, lastUsedAt: 1 };
    // @ts-expect-error spreading a StoredPrompt does not give a StoredPrompt back
    const spread: StoredPrompt = { ...real, content: 'altered' };
    // @ts-expect-error a StoredPrompt has not been through Admission
    const notAdmitted: AdmittedPrompt = real;

    expect([plain, literal, spread, notAdmitted]).toHaveLength(4);
  });
});
