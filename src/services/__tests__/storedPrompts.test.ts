import { describe, expect, it } from 'vitest';

import { keyBytes, storedSize } from '../../utils/storageQuota';
import { admitNew, readPrompt, recordUse, repointPrompt, type StoredPrompt, togglePin } from '../promptAdmission';
import { StoredPrompts } from '../storedPrompts';

/**
 * The list of Prompts a writer holds from its read to its write (My-Prompt-Manager-omo9): the write puts back each
 * Prompt it did not change as it is stored, and changes in the others only what the writer changed. What it adds,
 * for the quota, and what the Prompts take, for the Library cap, are kept without measuring the whole list, so the
 * two refuse exactly what measuring it would only if the sums are exact to the byte (My-Prompt-Manager-2vxm).
 */
describe('StoredPrompts', () => {
  const CREATED = 1_735_689_600_123;
  const EDITED = 1_796_774_400_000;

  /** Entries as a Library holds them, each counted its own way: escapes, multi-byte text, missing and malformed fields */
  const beforeUsage = { id: 'old', title: 'Before 1.8.0', content: '  Verbatim \n', category: 'Work', createdAt: CREATED, updatedAt: CREATED };
  const whole = { ...beforeUsage, id: 'whole', title: '中文', content: '中'.repeat(300), usageCount: 3, lastUsedAt: EDITED, pinned: true };
  const escaped = { ...beforeUsage, id: 'escaped', content: '<b>\u{2028}\u{2029}\n"\\ \u{1F469}\u{200D}\u{1F4BB} é' };
  const noCategory = { id: 'no-category', title: 'No category', content: 'Body', createdAt: CREATED, updatedAt: CREATED };
  const malformed = { ...beforeUsage, id: 'malformed', category: null, usageCount: 2.5, lastUsedAt: 0, note: 'Left by another Release' };
  const noCreation = { id: 'no-creation', title: 'No creation', content: 'Body', category: 'Work', updatedAt: CREATED };
  const unreadable: unknown[] = [null, 'text', { id: 'no-title', content: 'Kept' }];
  const LIBRARY: readonly unknown[] = [beforeUsage, null, whole, escaped, 'text', noCategory, malformed, noCreation, { id: 'no-title', content: 'Kept' }];
  const READABLE: readonly unknown[] = [beforeUsage, whole, escaped, noCategory, malformed, noCreation];

  const read = (stored: unknown): StoredPrompts => StoredPrompts.read('prompts', stored);

  const newcomer = (title: string): StoredPrompt => {
    const admission = admitNew({ title, content: `Content of ${title}`, category: 'Work' }, { id: title, now: EDITED });
    if (!admission.ok) {
      throw new Error('Admission refused the test Prompt');
    }
    return admission.prompt;
  };

  /** `list` with the Prompt of `id` changed by `change` */
  const changing = (list: StoredPrompts, id: string, change: (prompt: StoredPrompt) => StoredPrompt): StoredPrompts =>
    list.with(list.prompts.map((prompt) => (prompt.id === id ? change(prompt) : prompt)));

  const entryOf = (list: StoredPrompts, id: string): unknown =>
    list.value.find((entry) => (entry as { id?: unknown } | null)?.id === id);

  describe('the value written', () => {
    it('of a list nothing changed in is every entry, the very objects stored, those that are not Prompts after the Prompts', () => {
      const list = read(LIBRARY);

      for (const value of [list.value, list.with(list.prompts).value]) {
        expect(value).toHaveLength(LIBRARY.length);
        for (const [index, entry] of [...READABLE, ...unreadable].entries()) {
          expect(value[index]).toEqual(entry);
        }
        expect(value.slice(0, READABLE.length).every((entry, index) => entry === READABLE[index])).toBe(true);
      }
    });

    it('with a Prompt changed holds its entry with the change alone, every other as stored', () => {
      const list = changing(read(LIBRARY), 'old', (prompt) => repointPrompt(prompt, 'Uncategorized'));

      expect(list.value).toEqual([{ ...beforeUsage, category: 'Uncategorized' }, ...READABLE.slice(1), ...unreadable]);
    });

    it('with a use counted on a Prompt stored before 1.8.0 gives that Prompt its usage fields, and no other', () => {
      const list = changing(read(LIBRARY), 'old', (prompt) => recordUse(prompt, EDITED));

      expect(list.value).toEqual([{ ...beforeUsage, usageCount: 1, lastUsedAt: EDITED }, ...READABLE.slice(1), ...unreadable]);
    });

    it('with a malformed Prompt changed keeps the fields it did not change as they are stored', () => {
      const list = changing(read(LIBRARY), 'malformed', togglePin);

      expect(entryOf(list, 'malformed')).toEqual({ ...malformed, pinned: true });
    });

    // createdAt is read from updatedAt when it is missing: an edit that wrote updatedAt alone would move it
    it('holds the whole Prompt when its entry with the change alone would not read as the Prompt the writer made', () => {
      const [stored] = read([noCreation]).prompts;
      const admitted = readPrompt({ ...stored, title: 'Edited', updatedAt: EDITED });
      if (admitted === null) {
        throw new Error('The test Prompt is not readable');
      }

      const list = changing(read(LIBRARY), 'no-creation', () => admitted);

      expect(entryOf(list, 'no-creation')).toEqual({ ...admitted });
      expect(admitted.createdAt).toBe(CREATED);
    });

    // The entry with the changes alone would keep its pin: a change writes the fields a Prompt has, and none it lost
    it('holds the whole Prompt when the writer made it without a field its entry has', () => {
      const unpinned = readPrompt({ ...whole, title: 'Restored', pinned: 'yes' });
      if (unpinned === null) {
        throw new Error('The test Prompt is not readable');
      }
      expect(unpinned).not.toHaveProperty('pinned');

      const list = changing(read(LIBRARY), 'whole', () => unpinned);

      expect(entryOf(list, 'whole')).toEqual({ ...unpinned });
    });

    it('without a Prompt keeps every other entry as stored, a Prompt of the same id included', () => {
      const twin = { ...beforeUsage, title: 'Twin' };

      expect(read([beforeUsage, twin, null, whole]).without(0).value).toEqual([twin, whole, null]);
      expect(read([beforeUsage, twin, null, whole]).without(1).value).toEqual([beforeUsage, whole, null]);
    });

    it.each([['no list', undefined], ['null', null], ['a number', 0], ['an object', { prompts: [] }]])('over %s is a list of the new Prompts', (_label, stored) => {
      expect(read(stored).value).toEqual([]);
      expect(read(stored).with([newcomer('first')]).value).toEqual([{ ...newcomer('first') }]);
    });
  });

  describe('growth and size', () => {
    /** Every way a writer changes a list. With no Prompt to delete, the list is returned as it is */
    const STEPS: ReadonlyArray<[string, (list: StoredPrompts) => StoredPrompts]> = [
      ['a Prompt added', (list) => list.with([...list.prompts, newcomer('added')])],
      ['two Prompts added', (list) => list.with([...list.prompts, newcomer('one'), newcomer('two')])],
      ['every Prompt moved', (list) => list.with(list.prompts.map((prompt) => repointPrompt(prompt, 'Elsewhere, 中')))],
      ['a use of the first', (list) => list.with(list.prompts.map((prompt, at) => (at === 0 ? recordUse(prompt, EDITED) : prompt)))],
      ['the first deleted', (list) => (list.prompts.length === 0 ? list : list.without(0))],
      ['the last pinned', (list) => list.with(list.prompts.map((prompt, at) => (at === list.prompts.length - 1 ? togglePin(prompt) : prompt)))]
    ];
    const STORED: ReadonlyArray<[string, unknown]> = [
      ['no key', undefined],
      ['null', null],
      ['a string', 'x'.repeat(100)],
      ['an empty list', []],
      ['one Prompt', [beforeUsage]],
      ['only entries that are not Prompts', unreadable],
      ['a Library', LIBRARY]
    ];

    /** What the key gains by a write of `made` over `before` */
    const grownFrom = (made: StoredPrompts, before: unknown): number => keyBytes('prompts', made.value) - keyBytes('prompts', before);
    const readableOf = (list: StoredPrompts): unknown[] => list.value.slice(0, list.prompts.length);

    describe.each(STORED)('from %s', (_label, stored) => {
      it.each(STEPS)('%s, then each other step: `growth` is what the key gains at each write, `size` what the Prompts take', (_step, first) => {
        for (const [, second] of STEPS) {
          // Measured before the second step, as a restore does from its first Prompt on, or only after it
          for (const measuredFirst of [true, false]) {
            const asRead = read(stored);
            const once = first(asRead);
            if (once !== asRead) {
              expect(once.growth).toBe(grownFrom(once, stored));
            }
            if (measuredFirst) {
              expect(once.size).toBe(storedSize(readableOf(once)));
            }
            const twice = second(once);
            if (twice !== once) {
              expect(twice.growth).toBe(grownFrom(twice, once === asRead ? stored : once.value));
            }
            expect(twice.size).toBe(storedSize(readableOf(twice)));
          }
        }
      });
    });
  });
});
