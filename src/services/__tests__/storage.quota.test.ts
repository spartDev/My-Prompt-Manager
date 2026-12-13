import { v4 as uuidv4 } from 'uuid';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { buildPrompt } from '../../test/builders';
import { type Category, DEFAULT_CATEGORY, type DeletedCategory } from '../../types';
import { QUOTA_THRESHOLDS, storedSize } from '../../utils/storageQuota';
import { admitNew } from '../promptAdmission';
import { StorageManager } from '../storage';

/** The time the tests set: a new Prompt, and a Prompt a Category write moves, take it */
const NOW = new Date('2026-12-09T00:00:00Z').getTime();

/**
 * What each writer of the Prompts and the Categories counts against Chrome's quota
 * (My-Prompt-Manager-mvme, as My-Prompt-Manager-0trg made a restore count it): the bytes the stored
 * lists gain, a new entry's comma included. Such a write must leave Chrome storage under the
 * extension's 98% threshold (QUOTA_THRESHOLDS.DANGER); one that frees as many bytes as it adds, or
 * more, goes through even past it, and so do the writes docs/SERVICES_AND_HOOKS.md (quota) names as
 * going through: deleting a Category and its Undo, pinning a Prompt, counting a use, the default
 * Category a read of the Categories writes, and the upgrade pass.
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

  /** The bytes the Prompts and the Categories take in Chrome storage: each key and its JSON, as getBytesInUse counts them */
  const storedBytes = async (): Promise<number> => {
    const { prompts, categories } = await stored();
    return 'prompts'.length + storedSize(prompts) + 'categories'.length + storedSize(categories);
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

  // The ticket's first case: the quota counted the new Prompt and not the comma before it, so Chrome
  // storage could end 0.6 byte past the threshold
  describe('savePrompt', () => {
    const input = { title: 'Newcomer', content: 'Body', category: DEFAULT_CATEGORY };

    /** The bytes of the new Prompt as savePrompt stores it: a UUID, its text, and the time set for its dates */
    const promptBytes = (): number => {
      const admission = admitNew(input, { id: uuidv4(), now: NOW });
      if (!admission.ok) {
        throw new Error('Admission refused the test Prompt');
      }
      return storedSize(admission.prompt);
    };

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
        await chrome.storage.local.set({ categories: [defaultCategory, named('again', 'quota exceeded')] });
        const deleted: DeletedCategory = { category: named('gone', 'Quota exceeded'), index: 1, movedPrompts: [] };
        const before = await stored();

        await expect(storage.restoreCategory(deleted)).rejects.toMatchObject(taken('Quota exceeded'));

        expect(await stored()).toEqual(before);
      });

      it('refuses the Undo of a "Quota exceeded" still in the Library as already there', async () => {
        const still = named('still', 'Quota exceeded');
        await chrome.storage.local.set({ categories: [defaultCategory, still] });
        const before = await stored();

        await expect(storage.restoreCategory({ category: still, index: 1, movedPrompts: [] })).rejects.toMatchObject({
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
