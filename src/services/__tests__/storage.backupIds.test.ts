import { beforeEach, describe, expect, it } from 'vitest';

import { buildPrompt } from '../../test/builders';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../types';
import { categoriesToRestore, StorageManager } from '../storage';

/**
 * The ids of a Backup's Prompts and Categories, as a restore takes them (My-Prompt-Manager-86zn).
 *
 * - A Backup taken before the read gave each Category an id of its own (My-Prompt-Manager-szi4) can hold two
 *   Categories with one id. importCategory matches a Category by its id, so the second took the first's
 *   place: categoriesToRestore gives it an id of its own first, by the read's own rule.
 * - Chrome stores a lone surrogate as U+FFFD (tests/e2e/storage/backup-restore-ids.spec.ts), so an id that
 *   holds one, which only a hand edit of the Backup leaves, never found its own stored copy: the restore
 *   matches each id as Chrome stores it. The storage fake keeps a lone surrogate as it is given, so these
 *   tests store a copy as Chrome wrote it, with U+FFFD in its place.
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
    await chrome.storage.local.set({ categories: [uncategorized, { id: 'work-�', name: 'Work', color: TEAL }] });

    const imported = await storageManager.importCategory({ id: 'work-\uDC00', name: 'Work', color: PINK });

    expect(imported).toEqual({ id: 'work-�', name: 'Work', color: PINK });
    expect(await storedCategories()).toEqual([uncategorized, { id: 'work-�', name: 'Work', color: PINK }]);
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

  it.each<{ backup: string; first: string; second: string; stored: string }>([
    { backup: 'ids equal as given', first: 'twice', second: 'twice', stored: 'twice' },
    { backup: 'ids that differ only by a lone surrogate', first: 'twice-\uD800', second: 'twice-\uDBFF', stored: 'twice-\uFFFD' }
  ])('two Prompts of one Backup with $backup: the second replaces the first, under the id Chrome stores', async ({ first, second, stored: id }) => {
    const restored: string[] = [];

    await storageManager.importPrompts(
      [
        buildPrompt({ id: first, title: 'First', content: 'First content' }),
        buildPrompt({ id: second, title: 'Second', content: 'Second content' })
      ],
      { imported: prompt => { restored.push(prompt.id); }, refused: () => undefined }
    );

    const stored = await storedPrompts();
    expect(stored.map(prompt => ({ id: prompt.id, title: prompt.title }))).toEqual([{ id, title: 'Second' }]);
    expect(restored).toEqual([id, id]);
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
