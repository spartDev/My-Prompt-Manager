import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildPrompt } from '../../test/builders';
import { asChromeStoresIt, valueAsChromeStoresIt } from '../../test/helpers/chrome-stored-text';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../types';
import { AdmissionRefusedError, asStored } from '../promptAdmission';
import { categoriesToRestore, StorageManager } from '../storage';

/**
 * The ids of a Backup's Prompts and Categories, as a restore takes them (My-Prompt-Manager-86zn).
 *
 * - A Backup taken before the read gave each Category an id of its own (My-Prompt-Manager-szi4) can hold two
 *   Categories with one id. importCategory matches a Category by its id, so the second took the first's
 *   place: categoriesToRestore gives it an id of its own first, by the read's own rule.
 * - Chrome stores a lone surrogate as U+FFFD (tests/e2e/storage/backup-restore-ids.spec.ts), so an id or a
 *   Category name that holds one, which only a hand edit of the Backup leaves, never found its own stored
 *   copy: the restore matches each id and each name as Chrome stores it (asStored). Admission keeps a lone
 *   surrogate in a name (My-Prompt-Manager-imoy waits on that rule). The storage fake keeps one as it is
 *   given, so these tests store a copy as Chrome wrote it, with U+FFFD in its place, or make the fake store
 *   every write as Chrome does (storeAsChrome).
 */

const PINK = '#DB2777';
const GREEN = '#10B981';
const TEAL = '#0F766E';

const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
const work: Category = { id: 'work', name: 'Work', color: PINK };
// Work's entry copied by hand and renamed: it kept Work's id
const other: Category = { id: 'work', name: 'Other', color: GREEN };
const notes: Category = { id: 'notes', name: 'Notes', color: TEAL };

// A lone high half, a lone low half, a pair (an emoji), a low half after the pair, a high half at the end
const LONE_ID = 'restored-\uD800a\uDC00\uD83D\uDE00\uDFFF\uDBFF';
// The same id as Chrome stores it: each lone half U+FFFD, the pair kept
const LONE_ID_STORED = 'restored-\uFFFDa\uFFFD\uD83D\uDE00\uFFFD\uFFFD';

/** The storage fake stores every write of the test as Chrome does (valueAsChromeStoresIt) */
const storeAsChrome = (): void => {
  const set = vi.mocked(chrome.storage.local.set);
  const write = set.getMockImplementation();
  if (!write) {
    throw new Error('chrome.storage.local.set has no implementation to wrap');
  }
  set.mockImplementation(((items: Record<string, unknown>, ...rest: unknown[]) =>
    (write as (...args: unknown[]) => Promise<void>)(valueAsChromeStoresIt(items), ...rest)) as typeof write);
};

/** Restores a Backup as Settings' Import does (SettingsView, handleImportData), a refusal of Admission skipped */
const restoreBackup = async (backup: { categories: Category[]; prompts: Prompt[] }): Promise<void> => {
  const storageManager = StorageManager.getInstance();
  for (const category of categoriesToRestore(backup.categories)) {
    try {
      await storageManager.importCategory(category);
    } catch (error) {
      if (!(error instanceof AdmissionRefusedError)) {
        throw error;
      }
    }
  }
  await storageManager.importPrompts(backup.prompts, { imported: () => undefined, refused: () => undefined });
};

const ids = (categories: readonly Category[]): string[] => categories.map(category => category.id);
const storedCategories = async (): Promise<Category[]> => (await chrome.storage.local.get('categories')).categories as Category[];
const storedPrompts = async (): Promise<Prompt[]> => (await chrome.storage.local.get('prompts')).prompts as Prompt[];

describe('categoriesToRestore: a Backup\'s Categories, each with an id of its own as Chrome stores it', () => {
  it('two Categories with one id: the first keeps it, the second takes one of its own, every other field and the order as they are', () => {
    const backup = [uncategorized, work, other, notes];

    const restored = categoriesToRestore(backup);

    expect(restored).toEqual([uncategorized, work, { ...other, id: expect.any(String) }, notes]);
    expect(restored[2].id).not.toBe('work');
    expect(new Set(ids(restored)).size).toBe(4);
    // The Categories that keep their id are the Backup's own, and the Backup is left as it was
    expect(restored[1]).toBe(work);
    expect(backup).toEqual([uncategorized, work, other, notes]);
  });

  it.each<{ backup: string; categories: Category[] }>([
    { backup: 'three Categories with one id', categories: [uncategorized, work, other, { ...notes, id: 'work' }] },
    { backup: 'a Category with the id of the default Category', categories: [uncategorized, { ...work, id: 'default' }, notes] },
    { backup: 'two pairs', categories: [uncategorized, work, other, notes, { ...uncategorized, name: 'Ideas', id: 'notes' }] },
    { backup: 'two Categories with no id', categories: [uncategorized, { name: 'Ideas' } as Category, { name: 'Drafts' } as Category] },
    { backup: 'no two with one id', categories: [uncategorized, work, notes] }
  ])('$backup: the same Categories keep their id as when the read finds them stored', async ({ categories }) => {
    await chrome.storage.local.set({ categories });

    const read = await StorageManager.getInstance().getCategories();
    const restored = categoriesToRestore(categories);

    const kept = (renewed: readonly Category[]): boolean[] => categories.map((category, index) => renewed[index].id === category.id);
    expect(kept(restored)).toEqual(kept(read));
    expect(restored.map(({ id: _id, ...fields }) => fields)).toEqual(categories.map(({ id: _id, ...fields }) => fields));
  });

  it('writes an id that holds a lone surrogate as Chrome stores it, and leaves every other id as it is', () => {
    const lone: Category = { id: LONE_ID, name: 'Work', color: PINK };

    const restored = categoriesToRestore([uncategorized, lone, notes]);

    expect(restored).toEqual([uncategorized, { ...lone, id: LONE_ID_STORED }, notes]);
    expect(restored[0]).toBe(uncategorized);
    expect(restored[2]).toBe(notes);
  });

  it('two ids that differ only by a lone surrogate are one once stored: the second takes an id of its own', () => {
    const restored = categoriesToRestore([uncategorized, { ...work, id: 'work-\uD800' }, { ...other, id: 'work-\uDBFF' }]);

    expect(restored).toEqual([uncategorized, { ...work, id: 'work-\uFFFD' }, { ...other, id: expect.any(String) }]);
    expect(new Set(ids(restored)).size).toBe(3);
  });

  it('leaves a Category without a string id as it is: importCategory gives it one', () => {
    const nameless = { name: 'Ideas', id: 42 } as unknown as Category;

    expect(categoriesToRestore([uncategorized, nameless])).toEqual([uncategorized, nameless]);
  });
});

describe('restoring an id that holds a lone surrogate, over the copy Chrome stored', () => {
  let storageManager: StorageManager;

  beforeEach(() => {
    storageManager = StorageManager.getInstance();
  });

  it('importCategory restoring it again, under the same name: one Category, which keeps its stored id and takes the Backup\'s color', async () => {
    await chrome.storage.local.set({ categories: [uncategorized, { id: 'work-\uFFFD', name: 'Work', color: TEAL }] });

    const imported = await storageManager.importCategory({ id: 'work-\uDC00', name: 'Work', color: PINK });

    expect(imported).toEqual({ id: 'work-\uFFFD', name: 'Work', color: PINK });
    expect(await storedCategories()).toEqual([uncategorized, { id: 'work-\uFFFD', name: 'Work', color: PINK }]);
  });

  it('importCategory finds the Category by its id, renamed since: it is renamed back, its Prompts with it, and no other Category is made', async () => {
    const job: Category = { id: 'work-\uFFFD', name: 'Job', color: TEAL };
    await chrome.storage.local.set({
      categories: [uncategorized, job],
      prompts: [buildPrompt({ id: 'weekly', title: 'Weekly report', category: 'Job' })]
    });

    const imported = await storageManager.importCategory({ id: 'work-\uDC00', name: 'Work', color: TEAL });

    expect(imported).toEqual({ id: 'work-\uFFFD', name: 'Work', color: TEAL });
    expect(await storedCategories()).toEqual([uncategorized, { id: 'work-\uFFFD', name: 'Work', color: TEAL }]);
    expect((await storedPrompts()).map(prompt => prompt.category)).toEqual(['Work']);
  });

  // A Backup taken from a Library before My-Prompt-Manager-3dh7, or while storage was too full for the read's
  // new ids, can hold two Prompts under one id, and a hand edit too. The second replaced the first, so into
  // an empty Library the first was lost (My-Prompt-Manager-uclj). It now takes an id of its own, made from
  // the stored id and its rank, so restoring the Backup again replaces it as it replaces every other Prompt
  describe('two Prompts of one Backup under one id, as Chrome stores it (My-Prompt-Manager-uclj)', () => {
    const backupOf = (first: string, second: string): Prompt[] => [
      buildPrompt({ id: first, title: 'First', content: '  First content, as written \n' }),
      buildPrompt({ id: second, title: 'Second', content: 'Second content' })
    ];
    const restore = async (prompts: Prompt[]): Promise<string[]> => {
      const reported: string[] = [];
      await storageManager.importPrompts(prompts, { imported: prompt => { reported.push(prompt.id); }, refused: () => undefined });
      return reported;
    };

    it.each<{ backup: string; first: string; second: string; stored: string }>([
      { backup: 'ids equal as given', first: 'twice', second: 'twice', stored: 'twice' },
      { backup: 'ids that differ only by a lone surrogate', first: 'twice-\uD800', second: 'twice-\uDBFF', stored: 'twice-\uFFFD' }
    ])('$backup, into an empty Library: both stored, Verbatim, the first under the id Chrome stores, the second under one of its own', async ({ first, second, stored: id }) => {
      const reported = await restore(backupOf(first, second));

      const stored = await storedPrompts();
      expect(stored.map(({ title, content }) => ({ title, content }))).toEqual([
        { title: 'First', content: '  First content, as written \n' },
        { title: 'Second', content: 'Second content' }
      ]);
      expect(stored[0].id).toBe(id);
      expect(stored[1].id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      // Each reported once, under the id it is stored under
      expect(reported).toEqual(stored.map(prompt => prompt.id));
    });

    it('restored twice: each Prompt replaced, none stored twice, the second under the same id of its own', async () => {
      const backup = [...backupOf('twice', 'twice'), buildPrompt({ id: 'other', title: 'Other', content: 'Other content' })];
      await restore(backup);
      const once = await storedPrompts();

      await restore(backup.map(prompt => ({ ...prompt, content: `${prompt.content}, restored again` })));

      const twice = await storedPrompts();
      expect(twice.map(({ id }) => id)).toEqual(once.map(({ id }) => id));
      expect(twice.map(({ content }) => content)).toEqual(backup.map(({ content }) => `${content}, restored again`));
    });

    it('a Backup that holds the id the second would take, and a third under the same id: each stored under an id of its own, none replacing another', async () => {
      await restore(backupOf('twice', 'twice'));
      const made = (await storedPrompts())[1].id;
      await chrome.storage.local.clear();

      await restore([
        ...backupOf('twice', 'twice'),
        buildPrompt({ id: made, title: 'Holds it', content: 'Holds it' }),
        buildPrompt({ id: 'twice', title: 'Third', content: 'Third content' })
      ]);

      const stored = await storedPrompts();
      expect(stored.map(({ title }) => title)).toEqual(['First', 'Second', 'Holds it', 'Third']);
      expect(stored[2].id).toBe(made);
      expect(new Set(stored.map(({ id }) => id)).size).toBe(4);
    });
  });

  it('importPrompts replaces the Prompt by its id, its fields from the Backup, rather than adding it again', async () => {
    await chrome.storage.local.set({
      categories: [uncategorized],
      prompts: [buildPrompt({ id: LONE_ID_STORED, title: 'Weekly report', content: 'As restored before', usageCount: 3 })]
    });
    const restored: string[] = [];

    await storageManager.importPrompts(
      [buildPrompt({ id: LONE_ID, title: 'Weekly report', content: 'As the Backup holds it', usageCount: 5 })],
      { imported: prompt => { restored.push(prompt.id); }, refused: () => undefined }
    );

    const stored = await storedPrompts();
    expect(stored.map(({ id, content, usageCount }) => ({ id, content, usageCount }))).toEqual([
      { id: LONE_ID_STORED, content: 'As the Backup holds it', usageCount: 5 }
    ]);
    expect(restored).toEqual([LONE_ID_STORED]);
  });
});

describe('restoring a Category name that holds a lone surrogate, stored as Chrome stores it', () => {
  beforeEach(() => {
    storeAsChrome();
  });

  it('asStored writes text as Chrome stores it', () => {
    // A leading U+FEFF is kept, as Chrome keeps it (review round 3 of My-Prompt-Manager-86zn)
    for (const text of [LONE_ID, 'Work-\uD800', '\uDC00Work', 'Work \uD83D\uDE00', '\uFEFFWork', '\uFEFF\uD800', 'Work', '']) {
      expect(asStored(text)).toBe(asChromeStoresIt(text));
    }
  });

  it('two Categories of a Backup with one id, named alike once stored, restored twice: one Category', async () => {
    const backup = {
      categories: [{ id: 'same', name: 'Work-\uFFFD' }, { id: 'same', name: 'Work-\uD800' }],
      prompts: []
    };

    await restoreBackup(backup);
    await restoreBackup(backup);

    const categories = await storedCategories();
    expect(categories.map(({ name }) => name)).toEqual([DEFAULT_CATEGORY, 'Work-\uFFFD']);
    expect(categories[1].id).toBe('same');
  });

  it('a Backup Category and its Prompt, restored into an empty Library and again: one Category, with its color, holding the Prompt', async () => {
    const backup = {
      categories: [{ id: 'w', name: 'Work\uD800', color: PINK }],
      prompts: [buildPrompt({ id: 'weekly', title: 'Weekly report', category: 'Work\uD800' })]
    };

    await restoreBackup(backup);
    await restoreBackup(backup);

    expect(await storedCategories()).toEqual([
      { id: expect.any(String), name: DEFAULT_CATEGORY },
      { id: 'w', name: 'Work\uFFFD', color: PINK }
    ]);
    expect((await storedPrompts()).map(({ id, category }) => ({ id, category }))).toEqual([{ id: 'weekly', category: 'Work\uFFFD' }]);
  });

  // Found by the Backup property (storage.backup.property.test.ts, the second) at seed 3, 2000 runs: run 1584,
  // shrunk to this Backup, whose Categories had no id (neither is found by its id either way). Chrome stores
  // both names as U+FFFD: the restore keeps the first Category and puts the Prompt in it.
  it('two Categories named by a lone surrogate alone, a Prompt in the second: one Category, holding the Prompt', async () => {
    await restoreBackup({
      categories: [{ id: 'first', name: '\uD800' }, { id: 'second', name: '\uD801' }],
      prompts: [buildPrompt({ id: '00000000-0000-1000-8000-000000000000', title: '!', content: '\u200C', category: '\uD801' })]
    });

    expect(await storedCategories()).toEqual([
      { id: expect.any(String), name: DEFAULT_CATEGORY },
      { id: 'first', name: '\uFFFD' }
    ]);
    expect((await storedPrompts()).map(({ id, category }) => ({ id, category }))).toEqual([
      { id: '00000000-0000-1000-8000-000000000000', category: '\uFFFD' }
    ]);
  });

  it('a Prompt that names a Category of the Library in another case: it goes into it, and no Category is made', async () => {
    await chrome.storage.local.set({ categories: [uncategorized, { id: 'w', name: 'Work\uD800', color: PINK }] });

    await restoreBackup({ categories: [], prompts: [buildPrompt({ id: 'weekly', category: 'work\uDBFF' })] });

    expect(await storedCategories()).toEqual([uncategorized, { id: 'w', name: 'Work\uFFFD', color: PINK }]);
    expect((await storedPrompts()).map(({ category }) => category)).toEqual(['Work\uFFFD']);
  });

  it('importCategory, matched by its id, under its own name once stored: no rename, and the Prompts are not written', async () => {
    await chrome.storage.local.set({
      categories: [uncategorized, { id: 'w', name: 'Work\uD800', color: TEAL }],
      prompts: [buildPrompt({ id: 'weekly', category: 'Work\uD800' })]
    });
    vi.mocked(chrome.storage.local.set).mockClear();

    await expect(StorageManager.getInstance().importCategory({ id: 'w', name: 'Work\uDC00', color: PINK })).resolves.toEqual({ id: 'w', name: 'Work\uFFFD', color: PINK });

    expect(vi.mocked(chrome.storage.local.set).mock.calls.map(([items]) => Object.keys(items))).toEqual([['categories']]);
    expect(await storedCategories()).toEqual([uncategorized, { id: 'w', name: 'Work\uFFFD', color: PINK }]);
  });

  it('importCategory, matched by its id, renames no Category into a name that, once stored, another holds', async () => {
    await chrome.storage.local.set({ categories: [uncategorized, { id: 'job', name: 'Job' }, { id: 'w', name: 'Work\uD800', color: TEAL }] });

    await expect(StorageManager.getInstance().importCategory({ id: 'job', name: 'work\uDC00', color: PINK })).resolves.toEqual({ id: 'job', name: 'Job', color: PINK });

    expect((await storedCategories()).map(({ name }) => name)).toEqual([DEFAULT_CATEGORY, 'Job', 'Work\uFFFD']);
  });
});
