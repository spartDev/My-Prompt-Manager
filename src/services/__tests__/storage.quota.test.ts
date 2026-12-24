import { v4 as uuidv4 } from 'uuid';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildPrompt } from '../../test/builders';
import { type Category, DEFAULT_CATEGORY, type DeletedCategory, type Prompt } from '../../types';
import { QUOTA_THRESHOLDS, storedSize } from '../../utils/storageQuota';
import type { PromptPack } from '../../welcome/types';
import { admitNew } from '../promptAdmission';
import { StorageManager } from '../storage';

/** The time the tests set: a new Prompt, and a Prompt a Category write moves, take it */
const NOW = new Date('2026-12-09T00:00:00Z').getTime();

/** A time 123 ms past NOW, which Chrome writes in 18 bytes where it writes NOW, which ends in zeros, in 13 */
const LATER = NOW + 123;

/**
 * What LATER takes over buildPrompt's time, as Chrome writes them: a literal, so a test that expects it
 * fails when storedSize counts a time otherwise (My-Prompt-Manager-4bam)
 */
const LATER_OVER_BUILT = '1.796774400123e+12'.length - '1.7356896e+12'.length;

/**
 * What each writer of the Prompts and the Categories counts against Chrome's quota
 * (My-Prompt-Manager-mvme, as My-Prompt-Manager-0trg made a restore count it): the bytes the stored
 * lists gain, a new entry's comma included. Such a write must leave Chrome storage under the
 * extension's 98% threshold (QUOTA_THRESHOLDS.DANGER); one that frees as many bytes as it adds, or
 * more, goes through even past it, and so do the writes docs/SERVICES_AND_HOOKS.md (quota) names as
 * going through: deleting a Prompt, deleting a Category and its Undo, pinning a Prompt, counting a
 * use, the default Category a read of the Categories writes, and the upgrade pass.
 *
 * The storage fake counts 1 KB per key (getBytesInUse), so the usage is mocked. Its quota,
 * QUOTA_BYTES, is 5 MiB, at which the threshold falls 0.4 byte past a whole byte (5,138,022.4): with
 * Chrome storage N bytes under 5,138,022, a write of N bytes fits and one of N + 1 does not.
 */
describe('StorageManager: the quota each writer of the Prompts and the Categories checks', () => {
  let storage: StorageManager;

  /** The most Chrome storage may hold without passing QUOTA_THRESHOLDS.DANGER: 5,138,022 */
  const limit = (): number => Math.floor(QUOTA_THRESHOLDS.DANGER * chrome.storage.local.QUOTA_BYTES);

  /** Chrome storage in use, as getBytesInUse answers */
  const inUse = (bytes: number): void => {
    // The Promise form of getBytesInUse: vi.mocked would type its last overload, the callback one
    const getBytesInUse: () => Promise<number> = chrome.storage.local.getBytesInUse;
    vi.mocked(getBytesInUse).mockResolvedValue(bytes);
  };

  /** Chrome storage `bytes` under the threshold, and 0.4: a write of `bytes` fits, one of a byte more does not */
  const roomFor = (bytes: number): void => {
    inUse(limit() - bytes);
  };

  /** Chrome storage already 10,000 bytes past the threshold, as other data or a Library an earlier Release let grow can leave it */
  const pastThreshold = (): void => {
    inUse(limit() + 10_000);
  };

  /** The Prompts and the Categories as stored */
  const stored = (): Promise<Record<string, unknown>> => chrome.storage.local.get(['prompts', 'categories']);

  /** The bytes a key takes in Chrome storage: its name and its JSON, as getBytesInUse counts them, and none when it is absent */
  const keyBytes = (key: string, value: unknown): number => (value === undefined ? 0 : key.length + storedSize(value));

  /** The bytes the Prompts and the Categories take in Chrome storage */
  const storedBytes = async (): Promise<number> => {
    const { prompts, categories } = await stored();
    return keyBytes('prompts', prompts) + keyBytes('categories', categories);
  };

  /** With room for `added` bytes and not one more, `write` goes through, and Chrome storage grows by just as many */
  const expectFits = async (write: () => Promise<unknown>, added: number): Promise<void> => {
    roomFor(added);
    const before = await storedBytes();

    await write();

    expect((await storedBytes()) - before).toBe(added);
  };

  /** With room for a byte less than `added`, `write` is refused for the quota, which counts `added`, and nothing is written */
  const expectRefused = async (write: () => Promise<unknown>, added: number): Promise<void> => {
    roomFor(added - 1);
    const before = await stored();

    await expect(write()).rejects.toMatchObject({
      type: 'STORAGE_QUOTA_EXCEEDED',
      details: { estimatedSize: added, currentUsage: limit() - added + 1, totalQuota: chrome.storage.local.QUOTA_BYTES }
    });

    expect(await stored()).toEqual(before);
  };

  const defaultCategory: Category = { id: 'default', name: DEFAULT_CATEGORY };
  const work: Category = { id: 'work', name: 'Work' };
  /** Two Prompts of Work, and one of the default Category */
  const library = () => [
    buildPrompt({ id: 'work-1', title: 'Work 1', category: 'Work' }),
    buildPrompt({ id: 'work-2', title: 'Work 2', category: 'Work' }),
    buildPrompt({ id: 'other', title: 'Other' })
  ];
  /** Work renamed: 9 characters longer, so 9 bytes more in the Category and in each of its two Prompts */
  const LONGER = 'Work and more';
  const longer = (LONGER.length - work.name.length) * 3;
  /** The bytes a color adds to a Category that has none: `,"color":"#123456"` */
  const colored = storedSize({ ...work, color: '#123456' }) - storedSize(work);

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    storage = StorageManager.getInstance();
    await chrome.storage.local.set({ prompts: [], categories: [defaultCategory] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /** A Prompt to save */
  const input = { title: 'Newcomer', content: 'Body', category: DEFAULT_CATEGORY };

  /** The bytes of a new Prompt as savePrompt or addPacks stores it: a UUID, its text, and the time set for its dates */
  const newPromptBytes = (text: { title: string; content: string; category: string }): number => {
    const admission = admitNew(text, { id: uuidv4(), now: Date.now() });
    if (!admission.ok) {
      throw new Error('Admission refused the test Prompt');
    }
    return storedSize(admission.prompt);
  };

  /** The bytes of `input` as savePrompt stores it */
  const promptBytes = (): number => newPromptBytes(input);

  // The ticket's first case: the quota counted the new Prompt and not the comma before it, so Chrome
  // storage could end 0.6 byte past the threshold
  describe('savePrompt', () => {
    it('saves a Prompt into an empty list of Prompts, which gains the Prompt alone', async () => {
      await expectFits(() => storage.savePrompt(input), promptBytes());
    });

    // Every write keeps the stored entries that are not readable Prompts, after the Prompts: a stored
    // list that holds only such an entry is not empty, and gains the comma between it and the Prompt
    const listed: Array<[string, unknown[]]> = [
      ['a Prompt of the Library', [buildPrompt({ id: 'stored', title: 'Stored' })]],
      ['only an entry that is not a Prompt, null', [null]]
    ];

    it.each(listed)('saves a Prompt into a stored list that holds %s with room for the Prompt and the comma before it', async (_case, prompts) => {
      await chrome.storage.local.set({ prompts });

      await expectFits(() => storage.savePrompt(input), promptBytes() + 1);
    });

    it.each(listed)('refuses a Prompt into a stored list that holds %s with room for the Prompt alone, its comma passing the threshold', async (_case, prompts) => {
      await chrome.storage.local.set({ prompts });

      await expectRefused(() => storage.savePrompt(input), promptBytes() + 1);
    });
  });

  // Creating a Category is refused near a full quota, as creating a Prompt is
  describe('saveCategory', () => {
    const category = { name: 'A new Category', color: '#123456' };
    /** The list of Categories, which holds the default one, gains the new Category, a UUID and its fields, and the comma before it */
    const added = (): number => storedSize({ ...category, id: uuidv4() }) + 1;

    it('creates a Category with room for it and the comma before it', async () => {
      await expectFits(() => storage.saveCategory(category), added());
    });

    it('refuses it with a byte less, writing nothing', async () => {
      await expectRefused(() => storage.saveCategory(category), added());
    });
  });

  // A rename lengthens the Category and every Prompt in it, as many edits of Prompts would
  describe('updateCategory', () => {
    beforeEach(async () => {
      await chrome.storage.local.set({ prompts: library(), categories: [defaultCategory, work] });
    });

    it('renames a Category to a longer name with room for the bytes it and its Prompts gain', async () => {
      await expectFits(() => storage.updateCategory('work', { name: LONGER }), longer);
    });

    it('refuses that rename with a byte less, leaving the Category and its Prompts as they were', async () => {
      await expectRefused(() => storage.updateCategory('work', { name: LONGER }), longer);
    });

    it('refuses a color given to a Category that has none, with room for a byte less than it adds', async () => {
      await expectRefused(() => storage.updateCategory('work', { color: '#123456' }), colored);
    });

    it('renames a Category to a shorter name with Chrome storage past the threshold, as it frees bytes', async () => {
      pastThreshold();
      const before = await storedBytes();

      await expect(storage.updateCategory('work', { name: 'W' })).resolves.toEqual({ id: 'work', name: 'W' });

      expect((await storedBytes()) - before).toBe(-3 * 3);
      expect(((await stored()).prompts as Array<{ category: string }>).map(prompt => prompt.category)).toEqual(['W', 'W', DEFAULT_CATEGORY]);
    });

    // The edge of the check: a write that adds nothing is not checked, one that adds a byte is
    it('renames a Category to a name of the same length with Chrome storage past the threshold, as it adds nothing', async () => {
      pastThreshold();
      const before = await storedBytes();

      await expect(storage.updateCategory('work', { name: 'Play' })).resolves.toEqual({ id: 'work', name: 'Play' });

      expect((await storedBytes()) - before).toBe(0);
    });

    it('refuses a rename one byte longer of a Category with no Prompts, with Chrome storage at the threshold', async () => {
      await chrome.storage.local.set({ prompts: [] });

      await expectRefused(() => storage.updateCategory('work', { name: 'Works' }), 1);
    });
  });

  // A Backup's Category, new or matched to a stored one, checked as the same change made in the Library
  describe('importCategory', () => {
    const travel: Category = { id: 'travel', name: 'Travel', color: '#123456' };

    beforeEach(async () => {
      await chrome.storage.local.set({ prompts: library(), categories: [defaultCategory, work] });
    });

    const imports: Array<[string, Category, () => number]> = [
      ['a new Category, and the comma before it', travel, () => storedSize(travel) + 1],
      ['a stored Category matched by id and renamed, its Prompts with it', { id: 'work', name: LONGER }, () => longer],
      ['a stored Category matched by id that takes a color', { ...work, color: '#123456' }, () => colored],
      ['a stored Category matched by name that takes a color', { id: 'elsewhere', name: 'work', color: '#123456' }, () => colored]
    ];

    it.each(imports)('imports %s with room for the bytes it adds', async (_case, category, added) => {
      await expectFits(() => storage.importCategory(category), added());
    });

    it.each(imports)('refuses %s with a byte less, writing nothing', async (_case, category, added) => {
      await expectRefused(() => storage.importCategory(category), added());
    });

    // As a Backup restored over the Library it was saved from: its Categories change nothing
    it('imports a Category the same as the stored one with Chrome storage past the threshold, as it adds nothing', async () => {
      pastThreshold();
      const before = await storedBytes();

      await expect(storage.importCategory({ ...work })).resolves.toEqual(work);

      expect((await storedBytes()) - before).toBe(0);
    });
  });

  // What a write adds beside its own change (My-Prompt-Manager-7cnp). Nothing for the Prompts it does not
  // change: each goes back as it is stored, one stored before 1.8.0 without the usage fields readPrompt fills
  // in, one stored without a Category without the default one (My-Prompt-Manager-omo9; each took them at the
  // first write of any other). A key that is absent (a fresh store, or after Clear All Data) gains its name and
  // the list's brackets, and a value that is not a list is replaced by one: each check counts those bytes, so a
  // write fits with room for all it adds, and is refused with a byte less
  describe('what a write adds beside its own change', () => {
    /** A time whose JSON Chrome writes in 18 bytes: no zero at its end */
    const CREATED = 1_735_689_600_123;
    const CREATED_IN_CHROME = '1.735689600123e+12';

    /** A Prompt as a Release before 1.8.0 stored it: no usageCount, no lastUsedAt */
    const beforeUsage = (id: string, category = 'Work'): Record<string, unknown> =>
      ({ id, title: `Title of ${id}`, content: 'Body', category, createdAt: CREATED, updatedAt: CREATED });
    /** What its first use adds to it: its usage fields, which a reader fills in meanwhile, last used when it was created (readPrompt) */
    const USAGE_FIELDS = `,"usageCount":0,"lastUsedAt":${CREATED_IN_CHROME}`.length;

    /** A Prompt stored without a Category */
    const withoutCategory = (): Record<string, unknown> => {
      const { category: _category, ...prompt } = buildPrompt({ id: 'no-category', title: 'No category' });
      return prompt;
    };

    /** Two Prompts stored before 1.8.0 and one without a Category */
    const oldLibrary = (): Record<string, unknown>[] => [beforeUsage('old-1'), beforeUsage('old-2'), withoutCategory()];
    /** The first stored entries, as many as `entries`, are `entries`, every field as it was stored and none more */
    const expectAsStored = async (entries: readonly unknown[]): Promise<void> => {
      expect(((await stored()).prompts as unknown[]).slice(0, entries.length)).toEqual(entries);
    };

    /** Values stored under a key that are not a list, and their JSON */
    const notLists: Array<[string, unknown, string]> = [
      ['the number 0', 0, '0'],
      ['a string', 'abc', '"abc"'],
      ['null', null, 'null']
    ];

    /** Restores `backup` as Settings does; the error that stops it rejects */
    const restore = (backup: Prompt[]): Promise<void> =>
      storage.importPrompts(backup, { imported: () => undefined, refused: () => undefined });

    it('checks the values above against the bytes Chrome writes', () => {
      expect(storedSize(CREATED)).toBe(18);
      expect(storedSize(NOW)).toBe(13);
      expect(storedSize(LATER)).toBe(18);
      expect(storedSize(LATER) - storedSize(buildPrompt().updatedAt)).toBe(LATER_OVER_BUILT);
      expect(LATER_OVER_BUILT).toBe(5);
      expect(USAGE_FIELDS).toBe(47);
    });

    describe('savePrompt', () => {
      it('saves a Prompt next to Prompts stored before 1.8.0 and one without a Category, with room for it and its comma alone, the others as stored', async () => {
        await chrome.storage.local.set({ prompts: oldLibrary() });

        await expectFits(() => storage.savePrompt(input), promptBytes() + 1);
        await expectAsStored(oldLibrary());
      });

      it('refuses that Prompt with a byte less, writing nothing', async () => {
        await chrome.storage.local.set({ prompts: oldLibrary() });

        await expectRefused(() => storage.savePrompt(input), promptBytes() + 1);
      });

      // An entry readPrompt reads with another value in one of its fields: it goes back as it is stored,
      // not as it is read, so it neither gains nor loses a byte
      const readOtherwise: Array<[string, Record<string, unknown>]> = [
        ['a lastUsedAt of 0, read as the time it was created', { ...buildPrompt({ id: 'stored' }), lastUsedAt: 0 }],
        ['a category of null, read as the default Category', { ...buildPrompt({ id: 'stored' }), category: null }],
        ['a usageCount of 2.5, read as 2', { ...buildPrompt({ id: 'stored' }), usageCount: 2.5 }],
        ['a field no reader knows', { ...buildPrompt({ id: 'stored' }), note: 'Left by another Release' }]
      ];

      it.each(readOtherwise)('saves a Prompt next to one stored with %s, with room for it and its comma alone, the other as stored', async (_case, entry) => {
        await chrome.storage.local.set({ prompts: [entry] });

        await expectFits(() => storage.savePrompt(input), promptBytes() + 1);
        await expectAsStored([entry]);
      });

      it('saves the first Prompt of a store with no prompts key, which gains the key and the list\'s brackets', async () => {
        await chrome.storage.local.remove('prompts');

        await expectFits(() => storage.savePrompt(input), promptBytes() + 'prompts'.length + 2);
      });

      it('refuses the first Prompt of a store with no prompts key with a byte less', async () => {
        await chrome.storage.local.remove('prompts');

        await expectRefused(() => storage.savePrompt(input), promptBytes() + 'prompts'.length + 2);
      });

      it.each(notLists)('saves a Prompt over %s stored under the prompts key, which becomes a list', async (_case, value, json) => {
        await chrome.storage.local.set({ prompts: value });

        await expectFits(() => storage.savePrompt(input), promptBytes() + '[]'.length - json.length);
      });

      it.each(notLists)('refuses a Prompt over %s stored under the prompts key with a byte less', async (_case, value, json) => {
        await chrome.storage.local.set({ prompts: value });

        await expectRefused(() => storage.savePrompt(input), promptBytes() + '[]'.length - json.length);
      });
    });

    describe('updatePrompt', () => {
      it('takes an edit that shortens a Prompt next to one stored before 1.8.0 with Chrome storage past the threshold, as it frees bytes', async () => {
        await chrome.storage.local.set({ prompts: [beforeUsage('old-1'), buildPrompt({ id: 'edited', content: 'x'.repeat(40) })] });
        pastThreshold();
        const before = await storedBytes();

        await storage.updatePrompt('edited', { content: 'x'.repeat(20) });

        expect((await storedBytes()) - before).toBe(-20);
        await expectAsStored([beforeUsage('old-1')]);
      });

      // Never used, it is read as it was before the edit without its usage fields: they stay out
      const lengthen = () => storage.updatePrompt('old-1', { content: `Body${'x'.repeat(20)}` });
      const LENGTHENED = 20 + storedSize(NOW) - storedSize(CREATED);

      it('takes an edit of a Prompt stored before 1.8.0 with room for its text and its time, without the usage fields', async () => {
        await chrome.storage.local.set({ prompts: [beforeUsage('old-1')] });

        await expectFits(lengthen, LENGTHENED);
        await expectAsStored([{ ...beforeUsage('old-1'), content: `Body${'x'.repeat(20)}`, updatedAt: NOW }]);
      });

      it('refuses that edit with a byte less', async () => {
        await chrome.storage.local.set({ prompts: [beforeUsage('old-1')] });

        await expectRefused(lengthen, LENGTHENED);
      });

      // The time it was created is read from the time of its last edit, and would change with it: the edit
      // stores the Prompt whole, and counts what that adds
      it('refuses an edit of a Prompt stored without the time it was created with a byte less than storing it whole adds', async () => {
        const { createdAt: _createdAt, ...entry } = beforeUsage('old-1');
        await chrome.storage.local.set({ prompts: [entry] });
        const whole = { ...beforeUsage('old-1'), content: 'Text', updatedAt: NOW, usageCount: 0, lastUsedAt: CREATED };

        await expectRefused(() => storage.updatePrompt('old-1', { content: 'Text' }), storedSize(whole) - storedSize(entry));
      });

      // The time an edit stamps is counted as Chrome writes it, as is the one it replaces: 1.7356896e+12
      // for the 18 bytes of 1.796774400123e+12
      it('refuses an edit that keeps the text\'s length with a byte less than the 5 its later time adds', async () => {
        await chrome.storage.local.set({ prompts: [buildPrompt({ id: 'edited', title: 'Sample Prompt' })] });
        vi.setSystemTime(LATER);

        await expectRefused(() => storage.updatePrompt('edited', { title: 'Prompt Sample' }), LATER_OVER_BUILT);
      });
    });

    describe('updateCategory and importCategory', () => {
      it('renames a Category in a store with no prompts key, which the write adds with its brackets', async () => {
        await chrome.storage.local.remove('prompts');
        await chrome.storage.local.set({ categories: [defaultCategory, work] });

        await expectFits(() => storage.updateCategory('work', { name: 'Works' }), 1 + 'prompts'.length + 2);
      });

      it('refuses that rename with a byte less', async () => {
        await chrome.storage.local.remove('prompts');
        await chrome.storage.local.set({ categories: [defaultCategory, work] });

        await expectRefused(() => storage.updateCategory('work', { name: 'Works' }), 1 + 'prompts'.length + 2);
      });

      // Each of Work's two Prompts takes LATER where it had 1.7356896e+12: 5 bytes more than the name adds
      it('refuses a rename with a byte less than its name and the later time it stamps on each Prompt of the Category add', async () => {
        await chrome.storage.local.set({ prompts: library(), categories: [defaultCategory, work] });
        vi.setSystemTime(LATER);

        await expectRefused(() => storage.updateCategory('work', { name: LONGER }), longer + 2 * LATER_OVER_BUILT);
      });

      const renames: Array<[string, () => Promise<unknown>]> = [
        ['updateCategory', () => storage.updateCategory('work', { name: 'Works' })],
        ['importCategory', () => storage.importCategory({ id: 'work', name: 'Works' })]
      ];

      it.each(renames)('%s renames a Category next to a Prompt stored before 1.8.0, with room for the name alone', async (_case, rename) => {
        await chrome.storage.local.set({ prompts: [beforeUsage('old-1', DEFAULT_CATEGORY)], categories: [defaultCategory, work] });

        await expectFits(rename, 1);
        await expectAsStored([beforeUsage('old-1', DEFAULT_CATEGORY)]);
      });

      it.each(renames)('%s refuses that rename with a byte less', async (_case, rename) => {
        await chrome.storage.local.set({ prompts: [beforeUsage('old-1', DEFAULT_CATEGORY)], categories: [defaultCategory, work] });

        await expectRefused(rename, 1);
      });
    });

    describe('importPrompts', () => {
      const newcomer = buildPrompt({ id: 'newcomer', title: 'Newcomer', content: 'Body' });
      /** Newcomer in Restored, a Category the Library does not have, which the restore creates */
      const inRestored = buildPrompt({ id: 'newcomer', title: 'Newcomer', content: 'Body', category: 'Restored' });
      /** Restored as a restore creates it: a UUID and the name */
      const restoredBytes = (): number => storedSize({ id: uuidv4(), name: 'Restored' });

      it('restores a Prompt next to Prompts stored before 1.8.0 and one without a Category, with room for it and its comma alone, the others as stored', async () => {
        await chrome.storage.local.set({ prompts: oldLibrary() });

        await expectFits(() => restore([newcomer]), storedSize(newcomer) + 1);
        await expectAsStored(oldLibrary());
      });

      it('refuses that Prompt with a byte less', async () => {
        await chrome.storage.local.set({ prompts: oldLibrary() });

        await expectRefused(() => restore([newcomer]), storedSize(newcomer) + 1);
      });

      it('restores a Prompt that replaces one as long next to a Prompt stored before 1.8.0 with Chrome storage past the threshold, as it adds nothing', async () => {
        await chrome.storage.local.set({ prompts: [beforeUsage('old-1'), buildPrompt({ id: 'same' })] });
        pastThreshold();
        const before = await storedBytes();

        await restore([buildPrompt({ id: 'same' })]);

        expect((await storedBytes()) - before).toBe(0);
        await expectAsStored([beforeUsage('old-1')]);
      });

      it('leaves the Prompts stored before 1.8.0 as stored through every Prompt of a batch', async () => {
        await chrome.storage.local.set({ prompts: oldLibrary() });
        const second = buildPrompt({ id: 'newcomerB', title: 'Newcomer', content: 'Body' });
        const before = await storedBytes();

        await restore([newcomer, second]);

        expect((await storedBytes()) - before).toBe(storedSize(newcomer) + storedSize(second) + 2);
        await expectAsStored(oldLibrary());
      });

      it('restores the first Prompt of a store with no prompts key, which gains the key and the list\'s brackets', async () => {
        await chrome.storage.local.remove('prompts');

        await expectFits(() => restore([newcomer]), storedSize(newcomer) + 'prompts'.length + 2);
      });

      it('refuses the first Prompt of a store with no prompts key with a byte less', async () => {
        await chrome.storage.local.remove('prompts');

        await expectRefused(() => restore([newcomer]), storedSize(newcomer) + 'prompts'.length + 2);
      });

      // My-Prompt-Manager-0trg round 2: a value that is not a list holds no entry, whatever its length
      it.each(notLists)('restores a Prompt over %s stored under the prompts key, which becomes a list', async (_case, value, json) => {
        await chrome.storage.local.set({ prompts: value });

        await expectFits(() => restore([newcomer]), storedSize(newcomer) + '[]'.length - json.length);
      });

      it.each(notLists)('refuses a Prompt over %s stored under the prompts key with a byte less', async (_case, value, json) => {
        await chrome.storage.local.set({ prompts: value });

        await expectRefused(() => restore([newcomer]), storedSize(newcomer) + '[]'.length - json.length);
      });

      it('restores a Prompt that creates a Category in a store with no categories key, which gains the key and the list\'s brackets', async () => {
        await chrome.storage.local.remove('categories');

        await expectFits(() => restore([inRestored]), storedSize(inRestored) + restoredBytes() + 'categories'.length + 2);
      });

      it('refuses that Prompt with a byte less', async () => {
        await chrome.storage.local.remove('categories');

        await expectRefused(() => restore([inRestored]), storedSize(inRestored) + restoredBytes() + 'categories'.length + 2);
      });

      it.each(notLists)('restores a Prompt that creates a Category over %s stored under the categories key, which becomes a list', async (_case, value, json) => {
        await chrome.storage.local.set({ categories: value });

        await expectFits(() => restore([inRestored]), storedSize(inRestored) + restoredBytes() + '[]'.length - json.length);
      });

      it.each(notLists)('refuses a Prompt that creates a Category over %s stored under the categories key with a byte less', async (_case, value, json) => {
        await chrome.storage.local.set({ categories: value });

        await expectRefused(() => restore([inRestored]), storedSize(inRestored) + restoredBytes() + '[]'.length - json.length);
      });

      // The 0trg round 1 test gap: a list of Categories that holds entries, none of them a Category,
      // gains a comma before the Category created, as a list that holds Categories does
      it('restores a Prompt that creates a Category beside stored entries that are not Categories, with room for the comma before it', async () => {
        await chrome.storage.local.set({ categories: [{ color: '#000000' }] });

        await expectFits(() => restore([inRestored]), storedSize(inRestored) + restoredBytes() + 1);
      });

      it('refuses that Prompt with room for the Category and not the comma before it', async () => {
        await chrome.storage.local.set({ categories: [{ color: '#000000' }] });

        await expectRefused(() => restore([inRestored]), storedSize(inRestored) + restoredBytes() + 1);
      });
    });

    describe('addPacks', () => {
      const pack: PromptPack = {
        id: 'writing',
        name: 'Writing',
        color: '#9333EA',
        defaultSelected: true,
        prompts: [
          { title: 'Follow-up email', content: 'Write a follow-up email to {{name}}.' },
          { title: 'Tighten', content: 'Make this text shorter:\n\n{{text}}' }
        ]
      };
      /** The Pack's Prompts as addPacks stores them, each alone */
      const packPromptBytes = (): number[] => pack.prompts.map(({ title, content }) => newPromptBytes({ title, content, category: pack.name }));
      /** Writing as addPacks creates it: a UUID, the name and the color */
      const writingBytes = (): number => storedSize({ id: uuidv4(), name: pack.name, color: pack.color });
      /** The default Category as a write creates it when it is missing */
      const defaultBytes = (): number => storedSize({ id: uuidv4(), name: DEFAULT_CATEGORY });
      const sum = (sizes: number[]): number => sizes.reduce((total, size) => total + size, 0);

      // Each list gains its entries and a comma before each one, as both hold entries already: one byte
      // less than counting the new entries as one list, brackets included
      it('adds a Pack to a Library with Prompts and Categories, with room for exactly what the two lists gain', async () => {
        await chrome.storage.local.set({ prompts: library(), categories: [defaultCategory, work] });

        await expectFits(() => storage.addPacks([pack]), sum(packPromptBytes()) + 2 + writingBytes() + 1);
      });

      it('refuses that Pack with a byte less', async () => {
        await chrome.storage.local.set({ prompts: library(), categories: [defaultCategory, work] });

        await expectRefused(() => storage.addPacks([pack]), sum(packPromptBytes()) + 2 + writingBytes() + 1);
      });

      // A first install: neither key, so each gains its name and its brackets, its first entry without a
      // comma, and the list of Categories the default Category first
      const firstInstall = (): number =>
        'prompts'.length + 2 + sum(packPromptBytes()) + 1 +
        'categories'.length + 2 + defaultBytes() + 1 + writingBytes();

      it('adds a Pack to an empty store, as at a first install, with room for both keys', async () => {
        await chrome.storage.local.clear();

        await expectFits(() => storage.addPacks([pack]), firstInstall());
      });

      it('refuses that Pack with a byte less', async () => {
        await chrome.storage.local.clear();

        await expectRefused(() => storage.addPacks([pack]), firstInstall());
      });

      it('adds a Pack next to Prompts stored before 1.8.0 and one without a Category, with room for what the Pack adds alone, the others as stored', async () => {
        await chrome.storage.local.set({ prompts: oldLibrary() });

        await expectFits(() => storage.addPacks([pack]), sum(packPromptBytes()) + 2 + writingBytes() + 1);
        await expectAsStored(oldLibrary());
      });

      it('refuses that Pack with a byte less', async () => {
        await chrome.storage.local.set({ prompts: oldLibrary() });

        await expectRefused(() => storage.addPacks([pack]), sum(packPromptBytes()) + 2 + writingBytes() + 1);
      });
    });

    // Named in docs/SERVICES_AND_HOOKS.md (quota): a deletion is not checked. On these eleven it added 281 bytes
    // more than it freed, the ten Prompts taking their usage fields (My-Prompt-Manager-omo9)
    it('deletes a Prompt next to ten Prompts stored before 1.8.0 with Chrome storage past the threshold, freeing its bytes and its comma', async () => {
      const deleted = buildPrompt({ id: 'deleted' });
      const old = Array.from({ length: 10 }, (_, i) => beforeUsage(`old-${String(i)}`));
      await chrome.storage.local.set({ prompts: [...old, deleted] });
      pastThreshold();
      const before = await storedBytes();

      await storage.deletePrompt('deleted');

      expect((await storedBytes()) - before).toBe(-storedSize(deleted) - 1);
      expect((await stored()).prompts).toEqual(old);
    });
  });

  // Named in docs/SERVICES_AND_HOOKS.md (quota) as going through
  describe('the writes that go through past the threshold', () => {
    // The Undo adds back what the deletion freed moments before: refused, it would lose the Category,
    // which past the threshold the user could not create again
    it('puts back a deleted Category and its Prompts, which add bytes coming back', async () => {
      // 20 characters, 7 more than Uncategorized: each Prompt the Undo moves back gains 7 bytes
      const research: Category = { id: 'research', name: 'Research and writing' };
      await chrome.storage.local.set({
        prompts: [
          buildPrompt({ id: 'research-1', title: 'Research 1', category: research.name }),
          buildPrompt({ id: 'research-2', title: 'Research 2', category: research.name })
        ],
        categories: [defaultCategory, research]
      });
      const deleted: DeletedCategory = await storage.deleteCategory('research');
      pastThreshold();
      const before = await storedBytes();

      await expect(storage.restoreCategory(deleted)).resolves.toEqual(research);

      // The Category, the comma before it, and 7 bytes in each of its two Prompts
      expect((await storedBytes()) - before).toBe(storedSize(research) + 1 + 7 * 2);
      expect(((await stored()).prompts as Array<{ category: string }>).map(prompt => prompt.category)).toEqual([research.name, research.name]);
    });

    // My-Prompt-Manager-pdru: a Prompt moved, then edited from another window, gets its Category name
    // back but keeps the edit's time (repointPrompt), so the Undo does not take back what the deletion's
    // time added over the Prompt's own, whether the name is longer than Uncategorized or shorter
    it.each(['Research and writing', 'W'])('puts back a deleted Category %s whose Prompt was edited meanwhile, adding what the deletion\'s later time had over the Prompt\'s own', async name => {
      const research: Category = { id: 'research', name };
      await chrome.storage.local.set({
        prompts: [
          buildPrompt({ id: 'research-1', title: 'Research 1', category: research.name }),
          buildPrompt({ id: 'research-2', title: 'Research 2', category: research.name })
        ],
        categories: [defaultCategory, research]
      });
      // The deletion stamps each Prompt it moves with a time Chrome writes 5 bytes longer than theirs
      vi.setSystemTime(LATER);
      const beforeDeletion = await storedBytes();
      const deleted: DeletedCategory = await storage.deleteCategory('research');
      const freed = beforeDeletion - (await storedBytes());
      // Another window edits a moved Prompt, which stays in the default Category: a title as long, at a
      // time as long as the deletion's
      vi.setSystemTime(LATER + 1);
      await storage.updatePrompt('research-1', { title: 'Research 9' });
      pastThreshold();
      const before = await storedBytes();

      await expect(storage.restoreCategory(deleted)).resolves.toEqual(research);

      expect((await storedBytes()) - before).toBe(freed + LATER_OVER_BUILT);
      expect((await stored()).prompts).toMatchObject([
        { id: 'research-1', category: research.name, updatedAt: LATER + 1 },
        { id: 'research-2', category: research.name, updatedAt: buildPrompt().updatedAt }
      ]);
    });

    // My-Prompt-Manager-pdru: the Undo puts back only the Prompts still in the default Category, so what
    // the deletion added to a Prompt deleted meanwhile from another window is not taken back
    it('puts back a deleted Category whose Prompt was deleted meanwhile, adding what the deletion had added to that Prompt', async () => {
      const short: Category = { id: 'short', name: 'W' };
      await chrome.storage.local.set({
        prompts: [buildPrompt({ id: 'short-1', title: 'Short 1', category: short.name })],
        categories: [defaultCategory, short]
      });
      // The Prompt takes Uncategorized, 12 bytes longer than W, and a time Chrome writes 5 bytes longer
      vi.setSystemTime(LATER);
      const beforeDeletion = await storedBytes();
      const deleted: DeletedCategory = await storage.deleteCategory('short');
      const freed = beforeDeletion - (await storedBytes());
      await storage.deletePrompt('short-1');
      pastThreshold();
      const before = await storedBytes();

      await expect(storage.restoreCategory(deleted)).resolves.toEqual(short);

      expect((await storedBytes()) - before).toBe(freed + 12 + LATER_OVER_BUILT);
      expect((await stored()).prompts).toEqual([]);
    });

    // My-Prompt-Manager-grx9: nor is what the deletion added to a Prompt moved meanwhile to another
    // Category, from another window: Uncategorized over the deleted Category's name, as Chrome writes both
    // (中 takes 3 bytes), and the 5 bytes the deletion's later time adds here, so 18 bytes less the name's.
    // Over a name of 18 bytes the Undo adds what the deletion freed, and over a longer one, less
    it.each([
      ['W', 17],
      ['中', 15],
      ['Eighteen-byte name', 0],
      ['Research and writing', -2]
    ])('puts back a deleted Category %s whose Prompt was moved elsewhere meanwhile, what the deletion added to that Prompt staying (%i bytes)', async (name, added) => {
      const research: Category = { id: 'research', name };
      expect(added).toBe(DEFAULT_CATEGORY.length - (storedSize(name) - '""'.length) + LATER_OVER_BUILT);
      await chrome.storage.local.set({
        prompts: [buildPrompt({ id: 'moved', title: 'Moved', category: research.name })],
        categories: [defaultCategory, research, { id: 'notes', name: 'Notes' }]
      });
      vi.setSystemTime(LATER);
      const beforeDeletion = await storedBytes();
      const deleted: DeletedCategory = await storage.deleteCategory('research');
      const freed = beforeDeletion - (await storedBytes());
      vi.setSystemTime(LATER + 1);
      await storage.updatePrompt('moved', { category: 'Notes' });
      pastThreshold();
      const before = await storedBytes();

      await expect(storage.restoreCategory(deleted)).resolves.toEqual(research);

      expect((await storedBytes()) - before).toBe(freed + added);
      expect((await stored()).prompts).toMatchObject([{ id: 'moved', category: 'Notes', updatedAt: LATER + 1 }]);
    });

    // My-Prompt-Manager-7aim: an Undo that merges the deleted Category into the one that held its name,
    // cleaned, puts back no Category, and each Prompt takes that Category's name and its last edit from
    // before the move. That name is the deleted one's cleaned, ignoring case: fewer bytes, as cleaning
    // shortened it, but where the two differ in case by a letter Chrome writes in more bytes, as the Kelvin
    // sign (U+212A, 3 bytes) for k (1), each Prompt gains bytes over what the Library held before
    it.each([
      ['"drafts " into drafts', -1, 'drafts ', 'drafts'],
      ['"kkkk " into four Kelvin signs', 7, 'kkkk ', '\u{212A}'.repeat(4)]
    ])('merges %s, each of its Prompts taking %i bytes over what it had before the deletion', async (_, perPrompt, name, holder) => {
      const merged: Category = { id: 'merged', name };
      const holding: Category = { id: 'holding', name: holder };
      expect(perPrompt).toBe(storedSize(holder) - storedSize(name));
      await chrome.storage.local.set({
        prompts: [
          buildPrompt({ id: 'merged-1', title: 'Merged 1', category: name }),
          buildPrompt({ id: 'merged-2', title: 'Merged 2', category: name })
        ],
        categories: [defaultCategory, holding, merged]
      });
      const beforeDeletion = await storedBytes();
      const deleted: DeletedCategory = await storage.deleteCategory('merged');
      pastThreshold();

      await expect(storage.restoreCategory(deleted)).resolves.toEqual(holding);

      // Its two Prompts, less the Category and the comma before it, which do not come back
      expect((await storedBytes()) - beforeDeletion).toBe(2 * perPrompt - storedSize(merged) - 1);
      expect((await stored()).prompts).toMatchObject([
        { id: 'merged-1', category: holder, updatedAt: buildPrompt().updatedAt },
        { id: 'merged-2', category: holder, updatedAt: buildPrompt().updatedAt }
      ]);
    });

    it('deletes a Category whose Prompts, moving to the default Category, add more bytes than the Category frees', async () => {
      // Work, 4 characters: each of its twenty Prompts takes Uncategorized, 9 bytes longer
      const prompts = Array.from({ length: 20 }, (_, i) => buildPrompt({ id: `work-${String(i)}`, title: `Work ${String(i)}`, category: 'Work' }));
      await chrome.storage.local.set({ prompts, categories: [defaultCategory, work] });
      pastThreshold();
      const before = await storedBytes();

      await expect(storage.deleteCategory('work')).resolves.toMatchObject({ category: work, index: 1 });

      const grown = (await storedBytes()) - before;
      expect(grown).toBe(9 * 20 - (storedSize(work) + 1));
      expect(grown).toBeGreaterThan(0);
    });

    // My-Prompt-Manager-pdru: a Category stored with an empty name (a hand edit, an earlier Release) is
    // read as it is, and so are its Prompts: each takes all 13 characters of Uncategorized
    it('deletes a Category named "", each of its Prompts taking Uncategorized, 13 bytes longer', async () => {
      const unnamed: Category = { id: 'unnamed', name: '' };
      await chrome.storage.local.set({
        prompts: [
          buildPrompt({ id: 'unnamed-1', title: 'Unnamed 1', category: '' }),
          buildPrompt({ id: 'unnamed-2', title: 'Unnamed 2', category: '' }),
          buildPrompt({ id: 'unnamed-3', title: 'Unnamed 3', category: '' })
        ],
        categories: [defaultCategory, unnamed]
      });
      pastThreshold();
      const before = await storedBytes();

      await expect(storage.deleteCategory('unnamed')).resolves.toMatchObject({ category: unnamed, index: 1 });

      // Three Prompts, so the deletion grows Chrome storage: a checked deletion would be refused
      const grown = (await storedBytes()) - before;
      expect(grown).toBe(3 * 13 - (storedSize(unnamed) + 1));
      expect(grown).toBeGreaterThan(0);
      expect(((await stored()).prompts as Array<{ category: string }>).map(prompt => prompt.category)).toEqual([DEFAULT_CATEGORY, DEFAULT_CATEGORY, DEFAULT_CATEGORY]);
    });

    it('pins a Prompt, which adds `,"pinned":true` to it', async () => {
      const prompt = buildPrompt({ id: 'pin-me', title: 'Pin me' });
      await chrome.storage.local.set({ prompts: [prompt] });
      pastThreshold();
      const before = await storedBytes();

      await expect(storage.togglePinned('pin-me')).resolves.toMatchObject({ pinned: true });

      expect((await storedBytes()) - before).toBe(storedSize({ ...prompt, pinned: true }) - storedSize(prompt));
    });

    it('counts a use of a Prompt, the count gaining a digit', async () => {
      const prompt = buildPrompt({ id: 'used', title: 'Used', usageCount: 9 });
      await chrome.storage.local.set({ prompts: [prompt] });
      pastThreshold();
      const before = await storedBytes();

      await expect(storage.incrementUsageCount('used')).resolves.toMatchObject({ usageCount: 10, lastUsedAt: NOW });

      expect((await storedBytes()) - before).toBe(1);
    });

    // The time of the use, which lastUsedAt takes, counts as Chrome writes it
    it('counts a use at a time Chrome writes longer than the last use, the count gaining a digit', async () => {
      await chrome.storage.local.set({ prompts: [buildPrompt({ id: 'used', title: 'Used', usageCount: 9 })] });
      vi.setSystemTime(LATER);
      pastThreshold();
      const before = await storedBytes();

      await expect(storage.incrementUsageCount('used')).resolves.toMatchObject({ usageCount: 10, lastUsedAt: LATER });

      expect((await storedBytes()) - before).toBe(1 + LATER_OVER_BUILT);
    });

    // My-Prompt-Manager-pdru: a Backup restores any count, and Chrome writes one past 2,147,483,647 as a
    // double, so the count can gain more than a byte: 2147483647 to 2147483648.0, 1e+12 to
    // 1.000000000001e+12, and 1e+15 to 1.000000000000001e+15, the most a use adds to the count
    it.each([
      [2_147_483_647, 2],
      [1_000_000_000_000, 13],
      [1_000_000_000_000_000, 16]
    ])('counts a use of a Prompt used %i times, the count gaining %i bytes as Chrome writes it', async (count, added) => {
      await chrome.storage.local.set({ prompts: [buildPrompt({ id: 'used', title: 'Used', usageCount: count })] });
      pastThreshold();
      const before = await storedBytes();

      await expect(storage.incrementUsageCount('used')).resolves.toMatchObject({ usageCount: count + 1, lastUsedAt: NOW });

      expect((await storedBytes()) - before).toBe(added);
    });

    // My-Prompt-Manager-pdru: from 2^53 a double holds only even counts, so a use raises the count by 2 or
    // leaves it as it is, and from 2^54, where it holds only multiples of 4, leaves it as it is. The counts
    // are literals: count + 1 in the test would round as the code does
    it.each([
      [9_007_199_254_740_992, 9_007_199_254_740_992],
      [9_007_199_254_740_994, 9_007_199_254_740_996],
      [9_007_199_254_740_996, 9_007_199_254_740_996],
      [18_014_398_509_481_982, 18_014_398_509_481_984],
      [18_014_398_509_481_984, 18_014_398_509_481_984]
    ])('counts a use of a Prompt used %i times, which stores the count %i', async (count, counted) => {
      await chrome.storage.local.set({ prompts: [buildPrompt({ id: 'used', title: 'Used', usageCount: count })] });
      pastThreshold();

      await storage.incrementUsageCount('used');

      expect((await stored()).prompts).toMatchObject([{ id: 'used', usageCount: counted, lastUsedAt: NOW }]);
    });

    // The time of the deletion, which each Prompt moved takes as updatedAt, counts as Chrome writes it
    it('deletes a Category at a time Chrome writes longer, each Prompt moved taking it and the default Category', async () => {
      await chrome.storage.local.set({ prompts: library(), categories: [defaultCategory, work] });
      vi.setSystemTime(LATER);
      pastThreshold();
      const before = await storedBytes();

      await expect(storage.deleteCategory('work')).resolves.toMatchObject({ category: work, index: 1 });

      // Work's two Prompts each take Uncategorized, 9 bytes longer than Work, and the later time; Work
      // and the comma before it are freed
      expect((await storedBytes()) - before).toBe(2 * (9 + LATER_OVER_BUILT) - (storedSize(work) + 1));
    });

    it('runs the upgrade pass, which gives an id to a Prompt stored without one', async () => {
      const { id: _id, ...withoutId } = buildPrompt({ title: 'No id' });
      await chrome.storage.local.set({ prompts: [withoutId] });
      pastThreshold();
      const before = await storedBytes();

      await expect(storage.upgradeStoredData()).resolves.toEqual({ promptsChanged: true, categoriesChanged: false });

      expect((await storedBytes()) - before).toBe(storedSize({ ...withoutId, id: uuidv4() }) - storedSize(withoutId));
    });

    it('writes the default Category that a read of the Categories finds missing', async () => {
      await chrome.storage.local.set({ categories: [work] });
      pastThreshold();
      const before = await storedBytes();

      const categories = await storage.getCategories();

      expect(categories.map(category => category.name)).toEqual([DEFAULT_CATEGORY, 'Work']);
      expect((await storedBytes()) - before).toBe(storedSize(categories[0]) + 1);
    });

    // My-Prompt-Manager-3dh7: a read must not fail, so the new id it gives a Prompt that carries the id of
    // one before it goes through, 36 bytes more at most, over an id stored as ""
    it('writes the new id that a read of the Prompts gives a Prompt stored under the id of one before it', async () => {
      const first = buildPrompt({ id: '', title: 'First' });
      const second = buildPrompt({ id: '', title: 'Second' });
      await chrome.storage.local.set({ prompts: [first, second] });
      pastThreshold();
      const before = await storedBytes();

      const prompts = await storage.getPrompts();

      expect(prompts.map(prompt => prompt.title)).toEqual(['First', 'Second']);
      expect((await storedBytes()) - before).toBe(storedSize(prompts[1].id) - storedSize(''));
      expect((await storedBytes()) - before).toBe(36);
    });
  });

  // My-Prompt-Manager-khzm: the writes above that go through, and a checked write whose room another
  // context took after the check, meet Chrome's own refusal. It must reach the user as a full storage
  // (the StorageWarning), not as a generic failure that shows Chrome's message
  describe("Chrome's own refusal of a write past its quota", () => {
    /**
     * What chrome.storage.local.set rejects with past QUOTA_BYTES, recorded from an extension page of
     * the built extension (tests/e2e/storage/chrome-quota-refusal.spec.ts): Google Chrome 158 and
     * Chromium 141, then Chromium 133 and 136. 'QUOTA_EXCEEDED' is the text read before them
     */
    const refusals = [
      'Resource::kQuotaBytes quota exceeded',
      'QUOTA_BYTES quota exceeded',
      'QUOTA_EXCEEDED'
    ];

    /** Chrome refuses the next write with `message`, as it does past its quota */
    const chromeRefusesTheNextWrite = (message: string): Error => {
      const refusal = new Error(message);
      vi.mocked(chrome.storage.local.set).mockRejectedValueOnce(refusal);
      return refusal;
    };

    /** The rejection a full storage gives: StorageWarning opens for its type */
    const fullStorage = (refusal: Error) => ({
      type: 'STORAGE_QUOTA_EXCEEDED',
      message: 'Storage quota exceeded. Please delete some prompts to free up space.',
      details: refusal
    });

    describe.each(refusals)('refused with "%s"', (message) => {
      it('rejects a pin as a full storage, the Prompt left unpinned', async () => {
        await chrome.storage.local.set({ prompts: [buildPrompt({ id: 'pin-me', title: 'Pin me' })] });
        const before = await stored();
        const refusal = chromeRefusesTheNextWrite(message);

        await expect(storage.togglePinned('pin-me')).rejects.toMatchObject(fullStorage(refusal));

        expect(await stored()).toEqual(before);
      });

      it('rejects a use counted as a full storage, the count left as it was', async () => {
        await chrome.storage.local.set({ prompts: [buildPrompt({ id: 'used', title: 'Used', usageCount: 9 })] });
        const before = await stored();
        const refusal = chromeRefusesTheNextWrite(message);

        await expect(storage.incrementUsageCount('used')).rejects.toMatchObject(fullStorage(refusal));

        expect(await stored()).toEqual(before);
      });

      it('rejects a Category deletion as a full storage, the Category and its Prompts left as they were', async () => {
        await chrome.storage.local.set({ prompts: library(), categories: [defaultCategory, work] });
        const before = await stored();
        const refusal = chromeRefusesTheNextWrite(message);

        await expect(storage.deleteCategory('work')).rejects.toMatchObject(fullStorage(refusal));

        expect(await stored()).toEqual(before);
      });

      // The quota check passed: another context (the service worker, another popup) filled Chrome
      // storage between the check and the write
      it('rejects a save that passed the quota check as a full storage, nothing written', async () => {
        roomFor(10_000);
        const before = await stored();
        const refusal = chromeRefusesTheNextWrite(message);

        await expect(storage.savePrompt({ title: 'Newcomer', content: 'Body', category: DEFAULT_CATEGORY }))
          .rejects.toMatchObject(fullStorage(refusal));

        expect(await stored()).toEqual(before);
      });
    });

    // Review round 1 of My-Prompt-Manager-khzm: a refusal of the extension's own carries the user's
    // Category name, which can hold Chrome's words. It stays the refusal it is, its message intact,
    // never a full storage, nor a storage that is unavailable
    describe("a refusal of the extension's own whose Category name holds Chrome's words", () => {
      const named = (id: string, name: string): Category => ({ id, name });
      const taken = (name: string) => ({
        type: 'VALIDATION_ERROR',
        message: `Category with name "${name}" already exists`
      });

      it.each(['quota exceeded', 'QUOTA_EXCEEDED', 'Api Quota Exceeded'])('refuses creating "%s", a name the Library holds in another case, as taken', async (name) => {
        await chrome.storage.local.set({ categories: [defaultCategory, named('taken', name.toUpperCase())] });
        const before = await stored();

        await expect(storage.saveCategory({ name })).rejects.toMatchObject(taken(name));

        expect(await stored()).toEqual(before);
      });

      it('refuses renaming Work to "Api quota exceeded", a name the Library holds, as taken', async () => {
        await chrome.storage.local.set({ prompts: library(), categories: [defaultCategory, work, named('api', 'Api quota exceeded')] });
        const before = await stored();

        await expect(storage.updateCategory('work', { name: 'API QUOTA EXCEEDED' })).rejects.toMatchObject(taken('API QUOTA EXCEEDED'));

        expect(await stored()).toEqual(before);
      });

      it('refuses the Undo of a deleted "Quota exceeded" when the Library holds that name again, as taken', async () => {
        await chrome.storage.local.set({ categories: [defaultCategory, named('gone', 'Quota exceeded')] });
        const deleted = await storage.deleteCategory('gone');
        await chrome.storage.local.set({ categories: [defaultCategory, named('again', 'quota exceeded')] });
        const before = await stored();

        await expect(storage.restoreCategory(deleted)).rejects.toMatchObject(taken('Quota exceeded'));

        expect(await stored()).toEqual(before);
      });

      it('refuses the Undo of a "Quota exceeded" still in the Library as already there', async () => {
        const still = named('still', 'Quota exceeded');
        await chrome.storage.local.set({ categories: [defaultCategory, still] });
        const deleted = await storage.deleteCategory('still');
        // Back in the Library meanwhile, as another window's restore of a Backup puts it
        await chrome.storage.local.set({ categories: [defaultCategory, still] });
        const before = await stored();

        await expect(storage.restoreCategory(deleted)).rejects.toMatchObject({
          type: 'VALIDATION_ERROR',
          message: 'Category "Quota exceeded" is already in the Library'
        });

        expect(await stored()).toEqual(before);
      });

      // The same misreading, by the other words handleStorageError looks for
      it('refuses creating "storage API", a name the Library holds, as taken', async () => {
        await chrome.storage.local.set({ categories: [defaultCategory, named('api', 'Storage API')] });

        await expect(storage.saveCategory({ name: 'storage API' })).rejects.toMatchObject(taken('storage API'));
      });
    });
  });
});
