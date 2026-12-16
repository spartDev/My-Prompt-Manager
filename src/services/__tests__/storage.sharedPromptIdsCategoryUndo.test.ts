import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { leaveRoom, storeBytes } from '../../test/helpers/full-storage';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../types';
import { StorageManager } from '../storage';

/**
 * Deleting a Category that holds two Prompts stored under one id, then Undo, with storage close to QUOTA_BYTES
 * (My-Prompt-Manager-ejjq; Copilot 4948015594 and CodeRabbit 4948034954 on PR #863). The read gives the later
 * Prompt an id of its own (My-Prompt-Manager-3dh7), which adds bytes: storage too full for it refused it, so
 * the deletion moved both under the shared id and recorded it twice. The deletion freed room, App's read after
 * it gave the later one its id, and the Undo, finding the Prompts it moved by id, put back the first only: the
 * other stayed in the default Category. The deletion now writes, in its own write, the new ids the read could not
 * write, those of the Prompts it moves and of any other pair, and records them; the Undo finds each Prompt it
 * moved once, by the id it moved it under, and, when storage cannot hold the new ids, puts each back under the
 * id it shared, the Library then exactly as it was before the deletion.
 *
 * The storage holds at most a few bytes more than the Library seeded (leaveRoom, the whole store counted, as
 * Chrome counts it), so a deletion frees room for the writes after it.
 */

const SHARED = 'x';
const LONG = 'L'.repeat(50);
const PINK = '#DB2777';

const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };

/** A stored Prompt, its fields in the order the extension writes them, so a write of it as read adds nothing */
const prompt = (id: string, title: string, category: string, updatedAt: number, content = `  ${title}, as written \n`): Prompt => ({
  id,
  title,
  content,
  category,
  createdAt: 1_700_000_000_000,
  updatedAt,
  usageCount: 2,
  lastUsedAt: 1_700_000_200_000
});

const storedPrompts = async (): Promise<Prompt[]> => (await chrome.storage.local.get('prompts')).prompts as Prompt[];
const storedCategories = async (): Promise<Category[]> => (await chrome.storage.local.get('categories')).categories as Category[];

/** The Library as seeded: Weekly report and Standup notes, both under SHARED, in `category`, each with its own last edit */
const seed = async (category: Category, others: Prompt[] = []): Promise<{ weekly: Prompt; standup: Prompt }> => {
  const weekly = prompt(SHARED, 'Weekly report', category.name, 1_700_000_100_000);
  const standup = prompt(SHARED, 'Standup notes', category.name, 1_700_000_150_000);
  await chrome.storage.local.set({ categories: [uncategorized, category], prompts: [weekly, standup, ...others] });
  return { weekly, standup };
};

/** Each of the two in the Category, Verbatim, every field as seeded but its id, and once each */
const expectBothBack = async (category: Category, { weekly, standup }: { weekly: Prompt; standup: Prompt }): Promise<Prompt[]> => {
  const twins = (await storedPrompts()).filter(({ title }) => title === weekly.title || title === standup.title);
  expect(twins.map(({ id: _id, ...fields }) => fields)).toEqual([weekly, standup].map(({ id: _id, ...fields }) => fields));
  expect(twins.map(({ category: name }) => name)).toEqual([category.name, category.name]);
  expect(await storedCategories()).toEqual([uncategorized, category]);
  return twins;
};

describe('StorageManager: Undo of a Category deletion, two of its Prompts stored under one id (My-Prompt-Manager-ejjq)', () => {
  it('with room: the read gives the later one its id, and the Undo puts both back under their own ids', async () => {
    const work: Category = { id: 'work', name: 'Work', color: PINK };
    const seeded = await seed(work);
    const storageManager = StorageManager.getInstance();
    await storageManager.getPrompts();

    const deleted = await storageManager.deleteCategory('work');
    await storageManager.getPrompts();
    await storageManager.restoreCategory(deleted);

    const twins = await expectBothBack(work, seeded);
    expect(twins[0].id).toBe(SHARED);
    expect(twins[1].id).not.toBe(SHARED);
    expect(deleted.movedPrompts.map(({ id }) => id)).toEqual(twins.map(({ id }) => id));
  });

  it('the deletion writes the new id the read could not, and records it; room freed before the Undo: both back under their own ids', async () => {
    const long: Category = { id: 'long', name: LONG, color: PINK };
    const old = prompt('old', 'Old notes', DEFAULT_CATEGORY, 1_700_000_000_000, 'O'.repeat(300));
    const seeded = await seed(long, [old]);
    await leaveRoom(20);
    const storageManager = StorageManager.getInstance();
    // The read: the new id refused
    expect((await storageManager.getPrompts()).map(({ id }) => id)).toEqual([SHARED, SHARED, 'old']);

    const deleted = await storageManager.deleteCategory('long');

    const moved = await storedPrompts();
    expect(moved.map(({ category }) => category)).toEqual([DEFAULT_CATEGORY, DEFAULT_CATEGORY, DEFAULT_CATEGORY]);
    expect(moved[0].id).toBe(SHARED);
    expect(moved[1].id).not.toBe(SHARED);
    expect(deleted.movedPrompts.map(({ id }) => id)).toEqual([SHARED, moved[1].id]);
    // App's read after the deletion: nothing left to give an id
    expect((await storageManager.getPrompts()).map(({ id }) => id)).toEqual(moved.map(({ id }) => id));
    // Room freed meanwhile
    await storageManager.deletePrompt('old');

    await storageManager.restoreCategory(deleted);

    const twins = await expectBothBack(long, seeded);
    expect(twins.map(({ id }) => id)).toEqual([SHARED, moved[1].id]);
    expect(await storedPrompts()).toHaveLength(2);
  });

  it('the deletion\'s write with the new id refused: written without it, and the Undo finds both under the id they share, each with its own last edit', async () => {
    // Work frees fewer bytes than the new id adds: each Prompt takes a longer name, Uncategorized
    const work: Category = { id: 'work', name: 'Work', color: PINK };
    const seeded = await seed(work);
    const before = await chrome.storage.local.get(null);
    await leaveRoom(1);
    const storageManager = StorageManager.getInstance();
    expect((await storageManager.getPrompts()).map(({ id }) => id)).toEqual([SHARED, SHARED]);

    const deleted = await storageManager.deleteCategory('work');

    expect((await storedPrompts()).map(({ id, category }) => ({ id, category }))).toEqual([
      { id: SHARED, category: DEFAULT_CATEGORY },
      { id: SHARED, category: DEFAULT_CATEGORY }
    ]);
    expect(deleted.movedPrompts.map(({ id }) => id)).toEqual([SHARED, SHARED]);
    // App's read after the deletion: the new id still refused
    expect((await storageManager.getPrompts()).map(({ id }) => id)).toEqual([SHARED, SHARED]);

    await storageManager.restoreCategory(deleted);

    const twins = await expectBothBack(work, seeded);
    expect(twins.map(({ id }) => id)).toEqual([SHARED, SHARED]);
    expect(await chrome.storage.local.get(null)).toEqual(before);
  });

  it('the Undo with the new id refused: written again under the id they share, the Library exactly as before the deletion; App\'s read then shows the ids stored', async () => {
    const long: Category = { id: 'long', name: LONG, color: PINK };
    const seeded = await seed(long);
    const before = await chrome.storage.local.get(null);
    const bytesBefore = await storeBytes();
    await leaveRoom(20);
    const storageManager = StorageManager.getInstance();
    expect((await storageManager.getPrompts()).map(({ id }) => id)).toEqual([SHARED, SHARED]);

    const deleted = await storageManager.deleteCategory('long');
    const renewed = (await storedPrompts())[1].id;
    expect(renewed).not.toBe(SHARED);
    expect((await storageManager.getPrompts()).map(({ id }) => id)).toEqual([SHARED, renewed]);

    await storageManager.restoreCategory(deleted);

    await expectBothBack(long, seeded);
    expect(await chrome.storage.local.get(null)).toEqual(before);
    expect(await storeBytes()).toBe(bytesBefore);
    // App reads again after the Undo: the ids stored, the new one refused again
    const read = await storageManager.getPrompts();
    expect(read.map(({ id }) => id)).toEqual([SHARED, SHARED]);
    expect(read.map(({ id }) => id)).toEqual((await storedPrompts()).map(({ id }) => id));
  });

  // The read after the deletion would give the pair its new id with the room the deletion freed, which the Undo
  // needs: the Undo was refused, and the Category lost (Undo of a Category deletion, beside a pair it does not move)
  it.each([
    { category: 'that holds another Prompt', draft: true },
    { category: 'that holds no Prompt', draft: false }
  ])('a pair the deletion does not move, beside a Category $category: the deletion writes their new id too, and the Undo, refused with it, puts the Library back as it was', async ({ draft }) => {
    const long: Category = { id: 'long', name: LONG, color: PINK };
    // The pair in the default Category, apart from the Category deleted
    const weekly = prompt(SHARED, 'Weekly report', DEFAULT_CATEGORY, 1_700_000_100_000);
    const standup = prompt(SHARED, 'Standup notes', DEFAULT_CATEGORY, 1_700_000_150_000);
    const inLong = draft ? [prompt('draft', 'Draft email', LONG, 1_700_000_120_000)] : [];
    await chrome.storage.local.set({ categories: [uncategorized, long], prompts: [weekly, standup, ...inLong] });
    const before = await chrome.storage.local.get(null);
    await leaveRoom(20);
    const storageManager = StorageManager.getInstance();
    expect((await storageManager.getPrompts()).map(({ id }) => id)).toEqual([SHARED, SHARED, ...inLong.map(({ id }) => id)]);

    const deleted = await storageManager.deleteCategory('long');

    const renewed = (await storedPrompts())[1].id;
    expect(renewed).not.toBe(SHARED);
    expect(deleted.renewedIds).toEqual([{ id: renewed, sharedId: SHARED }]);
    expect(deleted.movedPrompts.map(({ id }) => id)).toEqual(inLong.map(({ id }) => id));
    expect((await storageManager.getPrompts()).map(({ id }) => id)).toEqual([SHARED, renewed, ...inLong.map(({ id }) => id)]);

    await storageManager.restoreCategory(deleted);

    expect(await chrome.storage.local.get(null)).toEqual(before);
    expect((await storageManager.getPrompts()).map(({ id }) => id)).toEqual((await storedPrompts()).map(({ id }) => id));
  });

  it('the deletion\'s write with the new id refused, then room freed before the Undo, whose own read gives the later one its id: both back', async () => {
    const work: Category = { id: 'work', name: 'Work', color: PINK };
    const old = prompt('old', 'Old notes', DEFAULT_CATEGORY, 1_700_000_000_000, 'O'.repeat(300));
    const seeded = await seed(work, [old]);
    await leaveRoom(1);
    const storageManager = StorageManager.getInstance();
    const deleted = await storageManager.deleteCategory('work');
    expect(deleted.movedPrompts.map(({ id }) => id)).toEqual([SHARED, SHARED]);
    // Room freed meanwhile, from another window: the read of the Undo can give the later one its id
    await Reflect.construct(StorageManager, []).deletePrompt('old');

    await storageManager.restoreCategory(deleted);

    const twins = await expectBothBack(work, seeded);
    expect(twins[0].id).toBe(SHARED);
    expect(twins[1].id).not.toBe(SHARED);
  });

  // A twin the deletion did not move, in the default Category already and before the moved one in the stored
  // order: the Undo gave the move to the first Prompt of the id, which went into a Category it was never in, and
  // the moved one stayed in the default Category (review round 1 of My-Prompt-Manager-ejjq, probe P4a)
  describe('a twin already in the default Category, before the one the deletion moved', () => {
    const work: Category = { id: 'work', name: 'Work', color: PINK };
    const apart = prompt(SHARED, 'Apart', DEFAULT_CATEGORY, 1_700_000_050_000);
    const twin = prompt(SHARED, 'Moved twin', 'Work', 1_700_000_150_000);
    const others = ['C', 'D', 'E'].map(title => prompt(title.toLowerCase(), title, 'Work', 1_700_000_100_000));
    const where = async (): Promise<{ title: string; category: string }[]> =>
      (await storedPrompts()).map(({ title, category }) => ({ title, category }));

    /** The deletion, written without the new id (storage too full for it), then App's read after it */
    const deleteWork = async (): Promise<{ storageManager: StorageManager; deleted: Awaited<ReturnType<StorageManager['deleteCategory']>> }> => {
      await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [apart, twin, ...others] });
      await leaveRoom(10);
      const storageManager = StorageManager.getInstance();
      expect((await storageManager.getPrompts()).map(({ id }) => id)).toEqual([SHARED, SHARED, 'c', 'd', 'e']);
      const deleted = await storageManager.deleteCategory('work');
      expect((await storedPrompts()).map(({ id }) => id)).toEqual([SHARED, SHARED, 'c', 'd', 'e']);
      expect(deleted.movedPrompts.map(({ id }) => id)).toEqual([SHARED, 'c', 'd', 'e']);
      await storageManager.getPrompts();
      return { storageManager, deleted };
    };

    /** Another window changes the stored Prompts meanwhile, as its writer would */
    const meanwhile = async (change: (stored: Prompt[]) => Prompt[]): Promise<void> => {
      await chrome.storage.local.set({ prompts: change(await storedPrompts()) });
    };

    it('the move goes to the one the deletion moved, Verbatim with its own last edit; the other stays where it was', async () => {
      const { storageManager, deleted } = await deleteWork();

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([apart, twin, ...others]);
    });

    it('the moved one edited since: it comes back, keeping its edit; the other stays', async () => {
      const { storageManager, deleted } = await deleteWork();
      const editedAt = deleted.movedPrompts[0].movedAt + 1_000;
      await meanwhile(stored => stored.map(entry => (entry.title === 'Moved twin' ? { ...entry, content: 'Edited', updatedAt: editedAt } : entry)));

      await storageManager.restoreCategory(deleted);

      expect(await where()).toEqual([
        { title: 'Apart', category: DEFAULT_CATEGORY },
        { title: 'Moved twin', category: 'Work' },
        ...others.map(({ title }) => ({ title, category: 'Work' }))
      ]);
      expect((await storedPrompts())[1]).toMatchObject({ content: 'Edited', updatedAt: editedAt });
      expect((await storedPrompts())[0]).toEqual(apart);
    });

    it('the moved one deleted since: the other, never moved, stays in the default Category', async () => {
      const { storageManager, deleted } = await deleteWork();
      await meanwhile(stored => stored.filter(({ title }) => title !== 'Moved twin'));

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([apart, ...others]);
    });
  });

  // Twins moved by one deletion share its time (movedAt), and one edited since from another window, by the shared
  // id, which its writer finds first: matched by the stamp first, the stamped twin took the edited one's move, and
  // with it the other's last edit (review round 2 of My-Prompt-Manager-ejjq, probes R2-1 to R2-7). The moves now
  // go to the twins in the stored order. Storage refuses any write of the Prompts that brings an id it does not
  // hold, as when the new ids do not fit, and takes every other
  describe('twins edited since the deletion, from another window', () => {
    const NOW = 1_700_000_200_000;
    const work: Category = { id: 'work', name: 'Work', color: PINK };

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    const refuseNewIds = (): void => {
      const set = vi.mocked(chrome.storage.local.set);
      const write = set.getMockImplementation() as unknown as (items: Record<string, unknown>) => Promise<void>;
      set.mockImplementation((async (items: Record<string, unknown>) => {
        if (Array.isArray(items.prompts)) {
          const known = new Set((await storedPrompts()).map(({ id }) => id));
          if ((items.prompts as Prompt[]).some(({ id }) => !known.has(id))) {
            throw new Error('Resource::kQuotaBytes quota exceeded');
          }
        }
        await write(items);
      }) as never);
    };

    /** The deletion of Work and App's read after it, then an edit, at NOW + 5s, of the Prompt the shared id finds first */
    const deleteThenEditFirst = async (seeded: Prompt[], content: string) => {
      await chrome.storage.local.set({ categories: [uncategorized, work], prompts: seeded });
      refuseNewIds();
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      const deleted = await storageManager.deleteCategory('work');
      await storageManager.getPrompts();
      vi.setSystemTime(NOW + 5_000);
      await Reflect.construct(StorageManager, []).updatePrompt(SHARED, { content });
      return { storageManager, deleted };
    };

    it('both moved, the first edited since: each back in Work, the edited one keeping its edit, the other its own last edit', async () => {
      const weekly = prompt(SHARED, 'Weekly report', 'Work', 1_700_000_100_000);
      const standup = prompt(SHARED, 'Standup notes', 'Work', 1_700_000_150_000);
      const { storageManager, deleted } = await deleteThenEditFirst([weekly, standup], 'Weekly, edited');
      expect(deleted.movedPrompts.map(({ id }) => id)).toEqual([SHARED, SHARED]);

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([{ ...weekly, content: 'Weekly, edited', updatedAt: NOW + 5_000 }, standup]);
    });

    it('the twin already in Uncategorized, first, edited since: the moved one comes back, the edited one stays', async () => {
      const apart = prompt(SHARED, 'Apart', DEFAULT_CATEGORY, 1_700_000_050_000);
      const moved = prompt(SHARED, 'Moved twin', 'Work', 1_700_000_150_000);
      const { storageManager, deleted } = await deleteThenEditFirst([apart, moved], 'Apart, edited');

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([{ ...apart, content: 'Apart, edited', updatedAt: NOW + 5_000 }, moved]);
    });

    it('the moved twin first, edited since, the one in Uncategorized second: it comes back with its edit, the other stays', async () => {
      const moved = prompt(SHARED, 'Moved twin', 'Work', 1_700_000_150_000);
      const apart = prompt(SHARED, 'Apart', DEFAULT_CATEGORY, 1_700_000_050_000);
      const { storageManager, deleted } = await deleteThenEditFirst([moved, apart], 'Moved, edited');

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([{ ...moved, content: 'Moved, edited', updatedAt: NOW + 5_000 }, apart]);
    });

    it('three twins, one in Uncategorized first, two moved, none edited: the Library exactly as seeded', async () => {
      const apart = prompt(SHARED, 'Apart', DEFAULT_CATEGORY, 1_700_000_050_000);
      const one = prompt(SHARED, 'Moved one', 'Work', 1_700_000_110_000);
      const two = prompt(SHARED, 'Moved two', 'Work', 1_700_000_160_000);
      await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [apart, one, two] });
      const before = await chrome.storage.local.get(null);
      refuseNewIds();
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      const deleted = await storageManager.deleteCategory('work');
      expect(deleted.movedPrompts.map(({ id }) => id)).toEqual([SHARED, SHARED]);
      await storageManager.getPrompts();

      await storageManager.restoreCategory(deleted);

      expect(await chrome.storage.local.get(null)).toEqual(before);
    });
  });
});
