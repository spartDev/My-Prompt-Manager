import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildPrompt } from '../../test/builders';
import { refuseGrowthOf } from '../../test/helpers/full-storage';
import { FakeLockManager, installNavigatorLocks } from '../../test/utils/FakeLockManager';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../types';
import { categoriesToRestore, StorageManager } from '../storage';

/**
 * Two Categories of the very same stored name (My-Prompt-Manager-3dh7). Before My-Prompt-Manager-86zn,
 * restoring twice a Backup whose Category name holds a lone surrogate made a second Category under the same
 * stored name (Chrome writes U+FFFD in its place), and a hand edit can leave the same. A Prompt names its
 * Category by name, so it sat in both: deleting one moved every Prompt of that name to the default Category
 * and left the other, empty. The read merges them: the first keeps its id, its color and its place, each
 * later one is dropped, and no Prompt changes. Pairs that differ only by case stay apart (CONTEXT.md,
 * Category), and so does the upgrade pass.
 */

const PINK = '#DB2777';
const GREEN = '#10B981';
const TEAL = '#0F766E';

const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
// As Chrome stored a restore of 'Work' and a lone high half: U+FFFD in its place
const work: Category = { id: 'work', name: 'Work\uFFFD', color: PINK };
const workAgain: Category = { id: 'work-again', name: 'Work\uFFFD', color: GREEN };
const notes: Category = { id: 'notes', name: 'Notes', color: TEAL };

const inWork = [
  buildPrompt({ id: 'weekly', title: 'Weekly report', category: 'Work\uFFFD' }),
  buildPrompt({ id: 'standup', title: 'Standup notes', category: 'Work\uFFFD' })
];

const storedCategories = async (): Promise<unknown> => (await chrome.storage.local.get('categories')).categories;
const storedPrompts = async (): Promise<unknown> => (await chrome.storage.local.get('prompts')).prompts;

/** Seeds storage, then forgets the seeding so a test asserts only on what the code under test writes */
const seed = async (data: Record<string, unknown>): Promise<void> => {
  await chrome.storage.local.set(data);
  vi.mocked(chrome.storage.local.set).mockClear();
};

/** The keys each write of the test wrote, in order */
const writes = (): string[][] => vi.mocked(chrome.storage.local.set).mock.calls.map(([items]) => Object.keys(items));

/** A StorageManager of its own context: its own memory, the shared storage and the shared locks */
const context = (): StorageManager => Reflect.construct(StorageManager, []);

describe('StorageManager: two Categories of the very same stored name (My-Prompt-Manager-3dh7)', () => {
  let storageManager: StorageManager;

  beforeEach(() => {
    storageManager = StorageManager.getInstance();
  });

  describe('the read', () => {
    it('merges them into the first, which keeps its id, its color and its place; written once, the Prompts not written', async () => {
      await seed({ categories: [uncategorized, work, null, notes, workAgain], prompts: inWork });

      const categories = await storageManager.getCategories();

      expect(categories).toEqual([uncategorized, work, notes]);
      // An entry that is not a Category is not compared, and stays in its place
      expect(await storedCategories()).toEqual([uncategorized, work, null, notes]);
      expect(writes()).toEqual([['categories']]);
      expect(await storedPrompts()).toEqual(inWork);

      // Read again: nothing written
      vi.mocked(chrome.storage.local.set).mockClear();
      expect(await storageManager.getCategories()).toEqual(categories);
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });

    it('three Categories of one name: the first stays, alone', async () => {
      await seed({ categories: [uncategorized, work, workAgain, notes, { ...workAgain, id: 'third', color: TEAL }], prompts: inWork });

      expect(await storageManager.getCategories()).toEqual([uncategorized, work, notes]);
      expect(await storedCategories()).toEqual([uncategorized, work, notes]);
    });

    it('two default Categories: the first stays', async () => {
      await seed({ categories: [uncategorized, work, { id: 'default-again', name: DEFAULT_CATEGORY }] });

      expect(await storageManager.getCategories()).toEqual([uncategorized, work]);
    });

    it('a pair that differs only by case stays apart, and nothing is written', async () => {
      const pair = [uncategorized, { id: 'work', name: 'Work', color: PINK }, { id: 'lower', name: 'work', color: GREEN }, notes];
      await seed({ categories: pair });

      expect(await storageManager.getCategories()).toEqual(pair);
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });

    it('with a Category that carries the id of one before it: one write merges the namesake and gives the other an id of its own', async () => {
      // Other, Work's entry copied by hand and renamed, kept Work's id (My-Prompt-Manager-szi4)
      const other: Category = { id: 'work', name: 'Other', color: TEAL };
      await seed({ categories: [uncategorized, work, other, { ...workAgain, id: 'work' }, workAgain] });

      const categories = await storageManager.getCategories();

      expect(categories).toEqual([uncategorized, work, { ...other, id: expect.any(String) }]);
      expect(categories[2].id).not.toBe('work');
      expect(await storedCategories()).toEqual(categories);
      expect(writes()).toEqual([['categories']]);
    });

    it('without the default Category stored: one write, the default Category first and the namesake merged', async () => {
      await seed({ categories: [work, workAgain] });

      const categories = await storageManager.getCategories();

      expect(categories).toEqual([{ id: expect.any(String), name: DEFAULT_CATEGORY }, work]);
      expect(await storedCategories()).toEqual(categories);
      expect(writes()).toEqual([['categories']]);
    });

    it('a Library with no two Categories of one name is left as it is, to the byte: nothing written, no lock taken', async () => {
      const locks = new FakeLockManager();
      installNavigatorLocks(locks);
      const library = [uncategorized, work, null, { id: 'lower', name: 'work\uFFFD' }, notes];
      await seed({ categories: library, prompts: inWork });
      const before = JSON.stringify(await chrome.storage.local.get(null));

      await context().getCategories();

      expect(chrome.storage.local.set).not.toHaveBeenCalled();
      expect(locks.log).toEqual([]);
      expect(JSON.stringify(await chrome.storage.local.get(null))).toBe(before);
    });

    it('in the popup and the side panel at once: one write, and both read the same Categories', async () => {
      await seed({ categories: [uncategorized, work, workAgain, notes] });

      const [inPopup, inPanel] = await Promise.all([context().getCategories(), context().getCategories()]);

      expect(inPopup).toEqual([uncategorized, work, notes]);
      expect(inPanel).toEqual(inPopup);
      expect(writes()).toEqual([['categories']]);
    });
  });

  describe('a writer that reads them first', () => {
    it('deleting the Category moves its Prompts to the default Category and leaves no Category of its name; the Undo puts it back with them', async () => {
      await seed({ categories: [uncategorized, work, workAgain, notes], prompts: inWork });

      const deleted = await storageManager.deleteCategory('work');

      expect(await storedCategories()).toEqual([uncategorized, notes]);
      expect((await storageManager.getPrompts()).map(prompt => prompt.category)).toEqual([DEFAULT_CATEGORY, DEFAULT_CATEGORY]);

      await storageManager.restoreCategory(deleted);

      expect(await storedCategories()).toEqual([uncategorized, work, notes]);
      expect((await storageManager.getPrompts()).map(prompt => prompt.category)).toEqual(['Work\uFFFD', 'Work\uFFFD']);
    });

    it('deleting the later one by its id, as a screen that read it before the merge asks: refused as not found, and the first stays with its Prompts', async () => {
      await seed({ categories: [uncategorized, work, workAgain, notes], prompts: inWork });

      await expect(storageManager.deleteCategory('work-again')).rejects.toThrow('not found');

      expect(await storedCategories()).toEqual([uncategorized, work, notes]);
      expect((await storageManager.getPrompts()).map(prompt => prompt.category)).toEqual(['Work\uFFFD', 'Work\uFFFD']);
    });
  });

  describe('the upgrade pass', () => {
    it('merges them into the first, and a second run writes nothing', async () => {
      await seed({ categories: [uncategorized, work, null, workAgain, notes], prompts: inWork });

      expect(await storageManager.upgradeStoredData()).toEqual({ promptsChanged: false, categoriesChanged: true });

      expect(await storedCategories()).toEqual([uncategorized, work, null, notes]);
      expect(writes()).toEqual([['categories']]);
      expect(await storedPrompts()).toEqual(inWork);

      vi.mocked(chrome.storage.local.set).mockClear();
      expect(await storageManager.upgradeStoredData()).toEqual({ promptsChanged: false, categoriesChanged: false });
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });

    // Merged before the cleaning, as a read merges them, so the cleaning finds what it finds after a read, and
    // keeps the Category the read keeps (review round 1): merged after it only, a pair of the very same name
    // was two partners, which the cleaning keeps both of, and the read and the pass kept different ones
    const hidden = { id: 'hidden', name: 'Work\u200B', color: TEAL };
    const plain = { id: 'plain', name: 'Work', color: PINK };
    it.each([
      {
        library: 'Work, then Work + U+200B twice',
        categories: [uncategorized, plain, hidden, { id: 'hidden-again', name: 'Work\u200B', color: GREEN }],
        kept: plain
      },
      {
        library: 'Work + U+200B, then Work twice',
        categories: [uncategorized, hidden, plain, { id: 'plain-again', name: 'Work', color: GREEN }],
        kept: { ...hidden, name: 'Work' }
      }
    ])('$library: the pass keeps the Category a read keeps, run first or after a read', async ({ categories, kept }) => {
      const prompts = [buildPrompt({ id: 'in-hidden', category: 'Work\u200B' }), buildPrompt({ id: 'in-work', category: 'Work' })];
      const passed = async (): Promise<unknown> => {
        await storageManager.upgradeStoredData();
        return { categories: await storedCategories(), prompts: (await storageManager.getPrompts()).map(prompt => prompt.category) };
      };

      await seed({ categories, prompts });
      const passFirst = await passed();
      await chrome.storage.local.clear();
      await seed({ categories, prompts });
      await storageManager.getCategories();
      const readFirst = await passed();

      expect(passFirst).toEqual({ categories: [uncategorized, kept], prompts: ['Work', 'Work'] });
      expect(readFirst).toEqual(passFirst);
    });

    it('a pair that differs only by case: nothing written', async () => {
      await seed({ categories: [uncategorized, { id: 'work', name: 'Work' }, { id: 'lower', name: 'work' }] });

      expect(await storageManager.upgradeStoredData()).toEqual({ promptsChanged: false, categoriesChanged: false });
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });

    it('a Library with no two Categories of one name is left as it is, to the byte', async () => {
      await seed({
        categories: [uncategorized, work, null, { id: 'lower', name: 'work\uFFFD' }, notes],
        prompts: inWork,
        settings: { defaultCategory: DEFAULT_CATEGORY, sortOrder: 'updatedAt' }
      });
      const before = JSON.stringify(await chrome.storage.local.get(null));

      expect(await storageManager.upgradeStoredData()).toEqual({ promptsChanged: false, categoriesChanged: false });

      expect(chrome.storage.local.set).not.toHaveBeenCalled();
      expect(JSON.stringify(await chrome.storage.local.get(null))).toBe(before);
    });
  });

  // The default Category and a new id add bytes, so Chrome can refuse the read's write at QUOTA_BYTES (review
  // round 1). The read does not fail: it returns the Categories as that write would leave them, but for the
  // default Category (My-Prompt-Manager-c5p0). With two that share an id it was refused, and Error Loading Data
  // took the Library's place
  describe('when storage refuses their repair', () => {
    it.each([
      { library: 'without the default Category, two of one name', stored: [work, workAgain, notes], read: [work, notes] },
      { library: 'with it, two that share an id', stored: [uncategorized, work, { ...notes, id: 'work' }], read: [uncategorized, work, { ...notes, id: expect.not.stringMatching(/^work$/) as string }] },
      { library: 'without it, two of one name and one that shares their id', stored: [work, workAgain, { ...notes, id: 'work' }], read: [work, { ...notes, id: expect.not.stringMatching(/^work$/) as string }] }
    ])('$library: getCategories returns them mended, the same at each read, nothing written, and a writer of the Categories is refused', async ({ stored, read }) => {
      await seed({ categories: stored, prompts: inWork });
      refuseGrowthOf('categories');

      const categories = await storageManager.getCategories();

      expect(categories).toEqual(read);
      expect(await storageManager.getCategories()).toEqual(categories);
      for (const { id } of categories.filter(({ name }) => name !== DEFAULT_CATEGORY)) {
        await expect(storageManager.updateCategory(id, { color: GREEN })).rejects.toMatchObject({ type: 'STORAGE_QUOTA_EXCEEDED' });
        await expect(storageManager.deleteCategory(id)).rejects.toMatchObject({ type: 'STORAGE_QUOTA_EXCEEDED' });
      }
      expect(await storedCategories()).toEqual(stored);
    });

    // Review round 1 of My-Prompt-Manager-c5p0: the list returned gave Notes a new id and left the second Work the
    // one they share, which the repair, dropping that Work first, leaves to Notes: a write to that Work, once
    // storage took the repair, changed Notes, and its Prompts moved with it
    describe('the ids it returns are the ones the repair stores, for each Category', () => {
      const first: Category = { id: 'a', name: 'Work', color: PINK };
      const namesake = { id: 'b', name: 'Work' } as Category;
      const sharing: Category = { id: 'b', name: 'Notes', color: TEAL };
      const prompts = [
        buildPrompt({ id: 'weekly', title: 'Weekly report', category: 'Work' }),
        buildPrompt({ id: 'standup', title: 'Standup notes', category: 'Work' }),
        buildPrompt({ id: 'ideas', title: 'Ideas', category: 'Notes' })
      ];

      /** Refuses the read's write, resolves to the list the read returns, then lets the writes through */
      const readRefused = async (refusal: 'quota' | 'another'): Promise<Category[]> => {
        if (refusal === 'another') {
          vi.mocked(chrome.storage.local.set).mockRejectedValueOnce(new Error('An unexpected error occurred'));
          return storageManager.getCategories();
        }
        const giveRoomBack = refuseGrowthOf('categories');
        const categories = await storageManager.getCategories();
        giveRoomBack();
        return categories;
      };

      const WRITES = {
        delete: { write: (id: string) => storageManager.deleteCategory(id), category: () => [], prompts: DEFAULT_CATEGORY },
        rename: { write: (id: string) => storageManager.updateCategory(id, { name: 'Renamed' }), category: (it: Category) => [{ ...it, name: 'Renamed' }], prompts: 'Renamed' },
        recolor: { write: (id: string) => storageManager.updateCategory(id, { color: GREEN }), category: (it: Category) => [{ ...it, color: GREEN }], prompts: null }
      };

      const ORDERS = [
        [first, namesake, sharing], [first, sharing, namesake], [namesake, first, sharing],
        [namesake, sharing, first], [sharing, first, namesake], [sharing, namesake, first]
      ].map(stored => ({ order: stored.map(({ id, name }) => `${name} (${id})`).join(', '), stored }));
      const REPAIRS = [
        { repair: 'the write itself', refusal: 'quota', repairElsewhere: false },
        { repair: 'another surface first', refusal: 'quota', repairElsewhere: true },
        { repair: 'the write itself, the read refused for another reason than the quota', refusal: 'another', repairElsewhere: false }
      ] as const;

      it.each(ORDERS.flatMap(order => REPAIRS.map(repair => ({ ...order, ...repair }))))('$order, repaired by $repair: a deletion, a rename and a new color change the Category chosen, never the other', async ({ stored, refusal, repairElsewhere }) => {
        for (const [name, { write, category, prompts: movedTo }] of Object.entries(WRITES)) {
          let shown: Category[] = [];
          let row = 0;
          do {
            await seed({ categories: stored, prompts });
            shown = await readRefused(refusal);
            if (repairElsewhere) {
              await context().getCategories();
            }
            const chosen = shown[row];

            await write(chosen.id);

            const which = `${name}, row ${String(row + 1)}, ${chosen.name}`;
            expect((await storedPrompts() as Prompt[]).map(it => it.category), which)
              .toEqual(prompts.map(it => (it.category === chosen.name && movedTo !== null ? movedTo : it.category)));
            expect(await storedCategories(), which).toEqual([
              { id: expect.any(String) as string, name: DEFAULT_CATEGORY },
              ...shown.flatMap(it => (it === chosen ? category(it) : [it]))
            ]);
            row += 1;
          } while (row < shown.length);
          // The namesake merged away hides no Prompt: each one's Category is on screen
          expect(shown.map(it => it.name).sort()).toEqual(['Notes', 'Work']);
        }
      });
    });

    it('a derived id another Category already bears is not given twice', async () => {
      const sharing: Category = { id: 'work', name: 'Notes', color: TEAL };
      await seed({ categories: [uncategorized, work, sharing] });
      const derived = (await storageManager.getCategories())[2]?.id ?? '';
      // Renamed since, its id kept, then another Notes copied by hand from Work
      const renamed: Category = { id: derived, name: 'Ideas', color: GREEN };
      await seed({ categories: [uncategorized, work, sharing, renamed] });

      const categories = await storageManager.getCategories();

      expect(categories).toEqual([uncategorized, work, { ...sharing, id: expect.any(String) as string }, renamed]);
      expect(new Set(categories.map(({ id }) => id)).size).toBe(4);
    });
  });
});

// A Backup taken before the read merged them holds both: importCategory, which finds a Category by its id,
// else by its name, met the kept one with the later one, its id no longer stored, and gave it its color
// (review round 1). The restore drops it first, as the read does
describe('categoriesToRestore: a Backup\'s Categories of the very same name (My-Prompt-Manager-3dh7)', () => {
  it('drops each later one of a name, names compared as Chrome stores them, before giving ids', () => {
    const lone = { id: 'lone', name: 'Work\uD800', color: GREEN };

    expect(categoriesToRestore([uncategorized, work, notes, workAgain, lone, { ...uncategorized, id: 'default-again' }])).toEqual([
      uncategorized,
      work,
      notes
    ]);
  });

  it('keeps a pair that differs only by case, and a Category without a string name, which importCategory refuses', () => {
    const lower = { id: 'lower', name: 'work\uFFFD', color: GREEN };
    const nameless = { id: 'nameless', color: TEAL } as unknown as Category;

    expect(categoriesToRestore([uncategorized, work, lower, nameless])).toEqual([uncategorized, work, lower, nameless]);
  });
});
