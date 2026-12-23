import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { leaveRoom, storeBytes } from '../../test/helpers/full-storage';
import { expectCostRatioUnder } from '../../test/utils/costRatio';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../types';
import { matchMoves, StorageManager } from '../storage';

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
 *
 * Then My-Prompt-Manager-37g7, from review round 3 of My-Prompt-Manager-ejjq and the bots on PR #871: the Undo
 * matched the moves of each id with a pass over the whole Library, a second for a Category of 10,000 Prompts; a
 * twin moved elsewhere since kept the other's move from it; a Prompt edited since on a clock set back stayed
 * in the default Category; and a split written by another window's read before the Undo (kept, documented).
 */

const SHARED = 'x';
const LONG = 'L'.repeat(50);
const PINK = '#DB2777';
const BLUE = '#3B82F6';
/** The time of the deletion in the tests that set the clock */
const NOW = 1_700_000_200_000;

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

/** Another window's StorageManager, which reads and writes the same storage */
const otherWindow = (): StorageManager => Reflect.construct(StorageManager, []);

/**
 * Storage refuses any write of the Prompts that brings an id it does not hold, as when the new ids do not fit,
 * and takes every other; returns what frees room, after which it takes every write
 */
const refuseNewIds = (): (() => void) => {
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
  return () => {
    set.mockImplementation(write as never);
  };
};

/** Where each Prompt is, by its title */
const where = async (): Promise<{ title: string; category: string }[]> =>
  (await storedPrompts()).map(({ title, category }) => ({ title, category }));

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

    /** The deletion, written without the new id (storage too full for it), then App's read after it */
    const deleteWork = async (): Promise<{ storageManager: StorageManager; deleted: Awaited<ReturnType<StorageManager['deleteCategory']>> }> => {
      await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [apart, twin, ...others] });
      await leaveRoom(10);
      const storageManager = StorageManager.getInstance();
      expect((await storageManager.getPrompts()).map(({ id }) => id)).toEqual([SHARED, SHARED, 'c', 'd', 'e']);
      const deleted = await storageManager.deleteCategory('work');
      expect((await storedPrompts()).map(({ id }) => id)).toEqual([SHARED, SHARED, 'c', 'd', 'e']);
      expect(deleted.movedPrompts.map(({ id }) => id)).toEqual([SHARED, 'c', 'd', 'e']);
      // Apart, which it did not move, bears the id of one it moved: the record holds the two, in the stored order
      expect(deleted.sharedBearers).toEqual([apart, twin].map(({ title, content, createdAt, updatedAt }) => (
        { id: SHARED, title, content, createdAt, updatedAt, movedAt: title === 'Apart' ? undefined : deleted.movedPrompts[0].movedAt })));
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
  // with it the other's last edit (review round 2 of My-Prompt-Manager-ejjq, probes R2-1 to R2-7). Each now
  // goes back by what the deletion recorded of it (matchMoves). Storage refuses any write of the Prompts that brings
  // an id it does not hold, as when the new ids do not fit, and takes every other
  describe('twins edited since the deletion, from another window', () => {
    const work: Category = { id: 'work', name: 'Work', color: PINK };

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(NOW);
    });
    afterEach(() => {
      vi.useRealTimers();
    });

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

describe('StorageManager: Undo of a Category deletion, the cases of My-Prompt-Manager-37g7', () => {
  const work: Category = { id: 'work', name: 'Work', color: PINK };
  const docs: Category = { id: 'docs', name: 'Docs', color: BLUE };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // Two Prompts under one id, both moved: an edit by that id from another window reaches the first, so the twin
  // moved elsewhere since is the first, and the one left in the default Category a later one. Matched in the
  // default Category only, the one left took the first move, and with it the other's last edit (review round 3
  // of My-Prompt-Manager-ejjq, probe R3-1, in Chrome's byte model)
  describe('a twin moved elsewhere since the deletion, from another window', () => {
    it('storage too full for the new id: the twin left in the default Category back in Work with its own last edit, the one moved to Docs staying there', async () => {
      const weekly = prompt(SHARED, 'Weekly report', 'Work', 1_700_000_100_000);
      const standup = prompt(SHARED, 'Standup notes', 'Work', 1_700_000_150_000);
      const others = ['C', 'D', 'E'].map(title => prompt(title.toLowerCase(), title, 'Work', 1_700_000_120_000));
      await chrome.storage.local.set({ categories: [uncategorized, work, docs], prompts: [weekly, standup, ...others] });
      await leaveRoom(10);
      const storageManager = StorageManager.getInstance();
      expect((await storageManager.getPrompts()).map(({ id }) => id)).toEqual([SHARED, SHARED, 'c', 'd', 'e']);
      const deleted = await storageManager.deleteCategory('work');
      // Written without the new id: Work frees fewer bytes than it adds
      expect(deleted.movedPrompts.map(({ id }) => id)).toEqual([SHARED, SHARED, 'c', 'd', 'e']);
      expect(deleted.renewedIds).toEqual([]);
      await storageManager.getPrompts();
      vi.setSystemTime(NOW + 5_000);
      await otherWindow().updatePrompt(SHARED, { category: 'Docs' });
      expect(await where()).toEqual([
        { title: 'Weekly report', category: 'Docs' },
        ...['Standup notes', 'C', 'D', 'E'].map(title => ({ title, category: DEFAULT_CATEGORY }))
      ]);

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([{ ...weekly, category: 'Docs', updatedAt: NOW + 5_000 }, standup, ...others]);
    });

    it('then a third Prompt under the id added by a hand edit in the default Category: it stays there, never in Work (probe R3-3)', async () => {
      const weekly = prompt(SHARED, 'Weekly report', 'Work', 1_700_000_100_000);
      const standup = prompt(SHARED, 'Standup notes', 'Work', 1_700_000_150_000);
      await chrome.storage.local.set({ categories: [uncategorized, work, docs], prompts: [weekly, standup] });
      refuseNewIds();
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      const deleted = await storageManager.deleteCategory('work');
      await storageManager.getPrompts();
      vi.setSystemTime(NOW + 5_000);
      await otherWindow().updatePrompt(SHARED, { category: 'Docs' });
      const newcomer = prompt(SHARED, 'Newcomer', DEFAULT_CATEGORY, NOW + 6_000);
      await chrome.storage.local.set({ prompts: [...(await storedPrompts()), newcomer] });

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([{ ...weekly, category: 'Docs', updatedAt: NOW + 5_000 }, standup, newcomer]);
    });
  });

  // A Prompt edited since the deletion on a clock set back has a last edit earlier than the move: the Undo never
  // put back one last edited before the move, which, under an id two Prompts share, may be one the deletion did
  // not move, so a Prompt no other bore the id of stayed in the default Category (Copilot 4953890748 on PR #871).
  // It now puts back one last edited after the last edit the deletion found on it, and, under an id a Prompt it
  // did not move bore too, only one its record tells it moved (Codex 4954731404 on PR #879, PR #920)
  describe('an edit since the deletion on a clock set back, the last edit earlier than the move', () => {
    /** The clock of another window, a minute behind the one that deleted */
    const SET_BACK = NOW - 60_000;

    it('a Prompt no other bore the id of: back in Work, keeping its edit', async () => {
      const draft = prompt('draft', 'Draft email', 'Work', 1_700_000_100_000);
      const notes = prompt('notes', 'Meeting notes', 'Work', 1_700_000_120_000);
      await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [draft, notes] });
      const storageManager = StorageManager.getInstance();
      const deleted = await storageManager.deleteCategory('work');
      expect(deleted.sharedBearers).toEqual([]);
      vi.setSystemTime(SET_BACK);
      await otherWindow().updatePrompt('draft', { content: 'Draft, edited' });

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([{ ...draft, content: 'Draft, edited', updatedAt: SET_BACK }, notes]);
    });

    it('two Prompts under one id, both moved, the first edited: both back in Work, the edited one keeping its edit, the other its own last edit', async () => {
      const weekly = prompt(SHARED, 'Weekly report', 'Work', 1_700_000_100_000);
      const standup = prompt(SHARED, 'Standup notes', 'Work', 1_700_000_150_000);
      await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [weekly, standup] });
      refuseNewIds();
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      const deleted = await storageManager.deleteCategory('work');
      expect(deleted.movedPrompts.map(({ id }) => id)).toEqual([SHARED, SHARED]);
      expect(deleted.sharedBearers.map(({ title, movedAt }) => ({ title, movedAt }))).toEqual([
        { title: 'Weekly report', movedAt: NOW }, { title: 'Standup notes', movedAt: NOW }]);
      await storageManager.getPrompts();
      vi.setSystemTime(SET_BACK);
      await otherWindow().updatePrompt(SHARED, { content: 'Weekly, edited' });

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([{ ...weekly, content: 'Weekly, edited', updatedAt: SET_BACK }, standup]);
    });

    it('a Prompt the deletion did not move bore the id too, after the moved one: the moved one, edited, back in Work with its edit; the other stays', async () => {
      const moved = prompt(SHARED, 'Moved twin', 'Work', 1_700_000_100_000);
      const apart = prompt(SHARED, 'Apart', DEFAULT_CATEGORY, 1_700_000_050_000);
      await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [moved, apart] });
      refuseNewIds();
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      const deleted = await storageManager.deleteCategory('work');
      await storageManager.getPrompts();
      vi.setSystemTime(SET_BACK);
      await otherWindow().updatePrompt(SHARED, { content: 'Moved, edited' });

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([{ ...moved, content: 'Moved, edited', updatedAt: SET_BACK }, apart]);
    });

    // Its last edit cannot tell it from an older copy restored since under its id (Copilot 4954796127 on PR #879,
    // below): it stays, Verbatim, and no Prompt goes into a Category it was never in
    it('set back past the last edit the deletion found on the moved one: it stays in the default Category, and so does the other', async () => {
      const moved = prompt(SHARED, 'Moved twin', 'Work', 1_700_000_150_000);
      const apart = prompt(SHARED, 'Apart', DEFAULT_CATEGORY, 1_700_000_050_000);
      await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [moved, apart] });
      refuseNewIds();
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      const deleted = await storageManager.deleteCategory('work');
      await storageManager.getPrompts();
      vi.setSystemTime(SET_BACK);
      await otherWindow().updatePrompt(SHARED, { content: 'Moved, edited' });

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([
        { ...moved, category: DEFAULT_CATEGORY, content: 'Moved, edited', updatedAt: SET_BACK },
        apart
      ]);
      expect(await storedCategories()).toEqual([uncategorized, work]);
    });
  });

  // A Backup restored from another window between the deletion and its Undo: a Prompt of it that replaces the
  // moved one takes the time of the restore as its last edit, as an edit would, and goes back, as before #871; one
  // restored under the id of a moved one deleted since keeps the last edit it had in the Backup, earlier than the
  // move, and no later than the one the deletion found on the Prompt. Taken for one edited since on a clock set
  // back, it went into Work, over the Category the Backup gave it (Copilot 4954796127 on PR #879)
  describe('a Backup restored since the deletion, from another window', () => {
    const draft = prompt('draft', 'Draft email', 'Work', 1_700_000_100_000);
    const notes = prompt('notes', 'Meeting notes', 'Work', 1_700_000_120_000);
    const backedUp = prompt('draft', 'Draft email', DEFAULT_CATEGORY, 1_700_000_050_000, 'An older draft');

    /** The deletion of Work, then, at NOW + 2s, another window's `change` */
    const deleteThen = async (change: (other: StorageManager) => Promise<void>) => {
      await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [draft, notes] });
      const storageManager = StorageManager.getInstance();
      const deleted = await storageManager.deleteCategory('work');
      vi.setSystemTime(NOW + 2_000);
      await change(otherWindow());
      vi.setSystemTime(NOW + 5_000);
      return { storageManager, deleted };
    };
    const restore = (other: StorageManager): Promise<void> =>
      other.importPrompts([backedUp], { imported: () => undefined, refused: () => undefined });

    it('the moved one deleted, then an older copy of it restored under its id into Uncategorized: it stays there, as restored', async () => {
      const { storageManager, deleted } = await deleteThen(async other => {
        await other.deletePrompt('draft');
        await restore(other);
      });

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([notes, backedUp]);
    });

    it('an older copy restored over the moved one: stamped with the time of the restore, it goes back into Work', async () => {
      const { storageManager, deleted } = await deleteThen(restore);

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([{ ...backedUp, category: 'Work', updatedAt: NOW + 2_000 }, notes]);
    });
  });

  // Two Prompts under one id, storage too full for the new one: the deletion moves one and leaves the other, in
  // another Category or in the default Category already. Found among the Prompts under the id wherever they are,
  // the other took the move when its last edit was the time of the move, written in the very millisecond, and,
  // outside the default Category, did not go back, the moved one left behind (Codex 4954731404 and Copilot
  // 4954796167 on PR #879); alone under the id once another window's read gave the moved one an id of its own,
  // it took the move when edited since, and went into Work, where it never was (My-Prompt-Manager-a5tq)
  describe('a twin the deletion did not move, under the id of the one it moved', () => {
    it('in Docs, first, edited from another window in the very millisecond of the deletion: the moved one back in Work, the other stays in Docs (Codex 4954731404)', async () => {
      const weekly = prompt(SHARED, 'Weekly report', 'Docs', 1_700_000_100_000);
      const standup = prompt(SHARED, 'Standup notes', 'Work', 1_700_000_150_000);
      await chrome.storage.local.set({ categories: [uncategorized, work, docs], prompts: [weekly, standup] });
      refuseNewIds();
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      // An edit by the id the two share reaches the first of them
      await otherWindow().updatePrompt(SHARED, { content: 'Weekly, edited' });
      const deleted = await storageManager.deleteCategory('work');
      await storageManager.getPrompts();
      vi.setSystemTime(NOW + 5_000);

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([{ ...weekly, content: 'Weekly, edited', updatedAt: NOW }, standup]);
    });

    it('in Docs, second, stored in the very millisecond of the deletion, the moved one first and edited since: it comes back with its edit, the other stays in Docs (Copilot 4954796167)', async () => {
      const standup = prompt(SHARED, 'Standup notes', 'Work', 1_700_000_150_000);
      const weekly = prompt(SHARED, 'Weekly report', 'Docs', NOW);
      await chrome.storage.local.set({ categories: [uncategorized, work, docs], prompts: [standup, weekly] });
      refuseNewIds();
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      const deleted = await storageManager.deleteCategory('work');
      await storageManager.getPrompts();
      vi.setSystemTime(NOW + 5_000);
      await otherWindow().updatePrompt(SHARED, { content: 'Standup, edited' });

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([{ ...standup, content: 'Standup, edited', updatedAt: NOW + 5_000 }, weekly]);
    });

    it('in Uncategorized, first, alone under the id once another window\'s read gave the moved one its own, then edited: both stay in Uncategorized (My-Prompt-Manager-a5tq, case A)', async () => {
      const apart = prompt(SHARED, 'Apart', DEFAULT_CATEGORY, 1_700_000_050_000);
      const moved = prompt(SHARED, 'Moved twin', 'Work', 1_700_000_150_000);
      await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [apart, moved] });
      const freeRoom = refuseNewIds();
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      const deleted = await storageManager.deleteCategory('work');
      await storageManager.getPrompts();
      freeRoom();
      const other = otherWindow();
      const split = (await other.getPrompts()).map(({ id }) => id);
      expect(split[0]).toBe(SHARED);
      expect(split[1]).not.toBe(SHARED);
      vi.setSystemTime(NOW + 3_000);
      await other.updatePrompt(SHARED, { content: 'Apart, edited' });
      vi.setSystemTime(NOW + 5_000);

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([
        { ...apart, content: 'Apart, edited', updatedAt: NOW + 3_000 },
        { ...moved, id: split[1], category: DEFAULT_CATEGORY, updatedAt: NOW }
      ]);
      expect(await storedCategories()).toEqual([uncategorized, work]);
    });

    it('in Uncategorized, second, alone under the id once another window has deleted the moved one: it stays in Uncategorized, as stored (CodeRabbit 5018151706)', async () => {
      const moved = prompt(SHARED, 'Moved twin', 'Work', 1_700_000_050_000);
      // Edited after the moved one, before the deletion
      const apart = prompt(SHARED, 'Apart', DEFAULT_CATEGORY, 1_700_000_150_000);
      await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [moved, apart] });
      refuseNewIds();
      const storageManager = StorageManager.getInstance();
      const deleted = await storageManager.deleteCategory('work');
      expect(deleted.sharedBearers.map(({ title, movedAt }) => ({ title, movedAt }))).toEqual([
        { title: 'Moved twin', movedAt: deleted.movedPrompts[0].movedAt }, { title: 'Apart', movedAt: undefined }]);
      await otherWindow().deletePrompt(SHARED, { bearers: 2, rank: 0, createdAt: moved.createdAt });
      expect(await storedPrompts()).toEqual([apart]);

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([apart]);
      expect(await storedCategories()).toEqual([uncategorized, work]);
    });

    it('in Docs, first, alone under the id once another window\'s read gave the moved one its own, then Docs deleted: both stay in Uncategorized (My-Prompt-Manager-a5tq, case B)', async () => {
      const weekly = prompt(SHARED, 'Weekly report', 'Docs', 1_700_000_100_000);
      const standup = prompt(SHARED, 'Standup notes', 'Work', 1_700_000_150_000);
      await chrome.storage.local.set({ categories: [uncategorized, work, docs], prompts: [weekly, standup] });
      const freeRoom = refuseNewIds();
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      const deleted = await storageManager.deleteCategory('work');
      await storageManager.getPrompts();
      freeRoom();
      const other = otherWindow();
      const split = (await other.getPrompts()).map(({ id }) => id);
      expect(split[1]).not.toBe(SHARED);
      vi.setSystemTime(NOW + 3_000);
      await other.deleteCategory('docs');
      vi.setSystemTime(NOW + 5_000);

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([
        { ...weekly, category: DEFAULT_CATEGORY, updatedAt: NOW + 3_000 },
        { ...standup, id: split[1], category: DEFAULT_CATEGORY, updatedAt: NOW }
      ]);
      expect(await storedCategories()).toEqual([uncategorized, work]);
    });
  });

  // The deletion written with the id the two share, its write with the new one refused; another window then frees
  // room and its read writes the later one's own id, a random one, before the Undo. Nothing stored ties that id to
  // the shared one, so the Undo, which finds the Prompts it moved by id, does not find it: it stays in the default
  // Category, Verbatim, under its own id, as on main (Copilot 4953890791 on PR #871; docs/SERVICES_AND_HOOKS.md)
  it('ids split by another window\'s read before the Undo: the first back in Work with its own last edit, the later one, under its own id, stays in the default Category, Verbatim', async () => {
    const old = prompt('old', 'Old notes', DEFAULT_CATEGORY, 1_700_000_000_000, 'O'.repeat(300));
    const { weekly, standup } = await seed(work, [old]);
    await leaveRoom(1);
    const storageManager = StorageManager.getInstance();
    const deleted = await storageManager.deleteCategory('work');
    expect(deleted.movedPrompts.map(({ id }) => id)).toEqual([SHARED, SHARED]);
    expect(deleted.renewedIds).toEqual([]);
    const other = otherWindow();
    await other.deletePrompt('old');
    const split = (await other.getPrompts()).map(({ id }) => id);
    expect(split[0]).toBe(SHARED);
    expect(split[1]).not.toBe(SHARED);
    expect((await storedPrompts()).map(({ id }) => id)).toEqual(split);

    await storageManager.restoreCategory(deleted);

    expect(await storedPrompts()).toEqual([weekly, { ...standup, id: split[1], category: DEFAULT_CATEGORY, updatedAt: NOW }]);
    expect(await storedCategories()).toEqual([uncategorized, work]);
  });

  // The probes of review rounds 2 and 3 of My-Prompt-Manager-ejjq that the tests above do not hold already (R2-1,
  // R2-2, R2-5 and R2-7 are in "twins edited since the deletion", R3-1 and R3-3 above), each with the outcome its
  // round asked for
  describe('the probes of review rounds 2 and 3 of My-Prompt-Manager-ejjq', () => {
    it.each([
      { label: 'createdAt only', fields: { createdAt: 1_600_000_000_000 } },
      { label: 'neither createdAt nor updatedAt', fields: {} }
    ])('R2-3: twins stored before 1.8.0 with no updatedAt ($label): the moved one back, Verbatim, the other stays', async ({ fields }) => {
      const apart = { id: SHARED, title: 'Apart', content: '  Apart text \n', category: DEFAULT_CATEGORY, ...fields };
      const moved = { id: SHARED, title: 'Moved twin', content: '\tMoved text  ', category: 'Work', ...fields };
      const other = { id: 'o', title: 'Other', content: 'Other text', category: 'Work', ...fields };
      await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [apart, moved, other] });
      refuseNewIds();
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      const deleted = await storageManager.deleteCategory('work');
      await storageManager.getPrompts();

      await storageManager.restoreCategory(deleted);

      const after = await storedPrompts();
      expect(after.map(({ title, content, category }) => ({ title, content, category }))).toEqual([
        { title: 'Apart', content: '  Apart text \n', category: DEFAULT_CATEGORY },
        { title: 'Moved twin', content: '\tMoved text  ', category: 'Work' },
        { title: 'Other', content: 'Other text', category: 'Work' }
      ]);
      const created = (fields as { createdAt?: number }).createdAt ?? 0;
      expect((await storageManager.getPrompts()).map(({ updatedAt }) => updatedAt)).toEqual([created, created, created]);
      // Neither the deletion nor its Undo changed it: as stored, the fields it lacks included
      expect(after[0]).toEqual(apart);
    });

    it('R2-4: Undo merged into a namesake (My-Prompt-Manager-7aim), a twin already in Uncategorized first: the moved one goes into the namesake, the other stays', async () => {
      const drafts: Category = { id: 'drafts', name: 'drafts', color: BLUE };
      const hidden: Category = { id: 'dz', name: `Drafts${String.fromCharCode(0x200b)}`, color: PINK };
      const apart = prompt(SHARED, 'Apart', DEFAULT_CATEGORY, 1_700_000_050_000);
      const moved = prompt(SHARED, 'Moved twin', hidden.name, 1_700_000_150_000);
      const other = prompt('o', 'Other', hidden.name, 1_700_000_120_000);
      await chrome.storage.local.set({ categories: [uncategorized, drafts, hidden], prompts: [apart, moved, other] });
      refuseNewIds();
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      const deleted = await storageManager.deleteCategory('dz');
      await storageManager.getPrompts();

      const into = await storageManager.restoreCategory(deleted);

      expect(into.id).toBe('drafts');
      expect(await storedPrompts()).toEqual([apart, { ...moved, category: 'drafts' }, { ...other, category: 'drafts' }]);
    });

    it('R2-6: the Undo refused with the new id, the twin in Uncategorized first: written under the shared id, the Library exactly as before the deletion', async () => {
      const long: Category = { id: 'long', name: LONG, color: PINK };
      const apart = prompt(SHARED, 'Apart', DEFAULT_CATEGORY, 1_700_000_050_000);
      const moved = prompt(SHARED, 'Moved twin', LONG, 1_700_000_150_000);
      await chrome.storage.local.set({ categories: [uncategorized, long], prompts: [apart, moved] });
      const before = await chrome.storage.local.get(null);
      await leaveRoom(20);
      const storageManager = StorageManager.getInstance();
      expect((await storageManager.getPrompts()).map(({ id }) => id)).toEqual([SHARED, SHARED]);
      const deleted = await storageManager.deleteCategory('long');
      expect(deleted.renewedIds).toHaveLength(1);
      await storageManager.getPrompts();

      await storageManager.restoreCategory(deleted);

      expect(await chrome.storage.local.get(null)).toEqual(before);
    });

    it('R2-8: with room, the read splits before the deletion, the moved twin second: back, the other stays, the new id kept', async () => {
      const apart = prompt(SHARED, 'Apart', DEFAULT_CATEGORY, 1_700_000_050_000);
      const moved = prompt(SHARED, 'Moved twin', 'Work', 1_700_000_150_000);
      await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [apart, moved] });
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      const deleted = await storageManager.deleteCategory('work');
      await storageManager.getPrompts();

      await storageManager.restoreCategory(deleted);

      const after = await storedPrompts();
      expect(after.map(({ id: _id, ...fields }) => fields)).toEqual([apart, moved].map(({ id: _id, ...fields }) => fields));
      expect(after[0].id).toBe(SHARED);
      expect(after[1].id).not.toBe(SHARED);
    });

    it.each([
      { label: 'after them', first: false },
      { label: 'before them', first: true }
    ])('R3-2: both twins moved, a third under the id added since by a hand edit in Uncategorized, $label: the two back with their own last edit, the third stays', async ({ first }) => {
      const weekly = prompt(SHARED, 'Weekly report', 'Work', 1_700_000_100_000);
      const standup = prompt(SHARED, 'Standup notes', 'Work', 1_700_000_150_000);
      await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [weekly, standup] });
      refuseNewIds();
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      const deleted = await storageManager.deleteCategory('work');
      await storageManager.getPrompts();
      const newcomer = prompt(SHARED, 'Newcomer', DEFAULT_CATEGORY, NOW + 5_000);
      const now = await storedPrompts();
      await chrome.storage.local.set({ prompts: first ? [newcomer, ...now] : [...now, newcomer] });

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual(first ? [newcomer, weekly, standup] : [weekly, standup, newcomer]);
    });

    it.each([
      { label: 'createdAt only', fields: (created: number) => ({ createdAt: created }) },
      { label: 'neither createdAt nor updatedAt', fields: (_created: number) => ({}) }
    ])('R3-4: both twins moved, stored before 1.8.0 with no updatedAt ($label): each back, Verbatim, with its own last edit', async ({ fields }) => {
      const weekly = { id: SHARED, title: 'Weekly report', content: '  Weekly text \n', category: 'Work', ...fields(1_600_000_000_000) };
      const standup = { id: SHARED, title: 'Standup notes', content: '\tStandup text  ', category: 'Work', ...fields(1_650_000_000_000) };
      await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [weekly, standup] });
      refuseNewIds();
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      const deleted = await storageManager.deleteCategory('work');
      await storageManager.getPrompts();

      await storageManager.restoreCategory(deleted);

      const after = await storedPrompts();
      expect(after.map(({ title, content, category }) => ({ title, content, category }))).toEqual([
        { title: 'Weekly report', content: '  Weekly text \n', category: 'Work' },
        { title: 'Standup notes', content: '\tStandup text  ', category: 'Work' }
      ]);
      expect(after.map(({ updatedAt }) => updatedAt)).toEqual([weekly, standup].map(entry => (entry as { createdAt?: number }).createdAt ?? 0));
    });

    it('R3-5: Undo merged into a namesake, both twins moved, the first edited since from another window: the edit kept, the other its own last edit', async () => {
      const drafts: Category = { id: 'drafts', name: 'drafts', color: BLUE };
      const hidden: Category = { id: 'dz', name: `Drafts${String.fromCharCode(0x200b)}`, color: PINK };
      const weekly = prompt(SHARED, 'Weekly report', hidden.name, 1_700_000_100_000);
      const standup = prompt(SHARED, 'Standup notes', hidden.name, 1_700_000_150_000);
      await chrome.storage.local.set({ categories: [uncategorized, drafts, hidden], prompts: [weekly, standup] });
      refuseNewIds();
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      const deleted = await storageManager.deleteCategory('dz');
      await storageManager.getPrompts();
      vi.setSystemTime(NOW + 5_000);
      await otherWindow().updatePrompt(SHARED, { content: 'Weekly, edited' });

      const into = await storageManager.restoreCategory(deleted);

      expect(into.id).toBe('drafts');
      expect(await storedPrompts()).toEqual([
        { ...weekly, content: 'Weekly, edited', category: 'drafts', updatedAt: NOW + 5_000 },
        { ...standup, category: 'drafts' }
      ]);
    });

    it.each([
      { label: 'Work undone first', workFirst: true },
      { label: 'Docs undone first', workFirst: false }
    ])('R3-6: two twins in two Categories, each deleted from its own window, both undone ($label): each back where it was, with its own last edit', async ({ workFirst }) => {
      const weekly = prompt(SHARED, 'Weekly report', 'Work', 1_700_000_100_000);
      const standup = prompt(SHARED, 'Standup notes', 'Docs', 1_700_000_150_000);
      await chrome.storage.local.set({ categories: [uncategorized, work, docs], prompts: [weekly, standup] });
      refuseNewIds();
      const one = StorageManager.getInstance();
      const two = otherWindow();
      await one.getPrompts();
      const deletedWork = await one.deleteCategory('work');
      vi.setSystemTime(NOW + 5_000);
      await two.getPrompts();
      const deletedDocs = await two.deleteCategory('docs');

      if (workFirst) {
        await one.restoreCategory(deletedWork);
        await two.restoreCategory(deletedDocs);
      } else {
        await two.restoreCategory(deletedDocs);
        await one.restoreCategory(deletedWork);
      }

      expect(await storedPrompts()).toEqual([weekly, standup]);
    });

    it('R3-7: both twins moved, the first pinned and used since from another window, which leaves its last edit: each back with its own', async () => {
      const weekly = prompt(SHARED, 'Weekly report', 'Work', 1_700_000_100_000);
      const standup = prompt(SHARED, 'Standup notes', 'Work', 1_700_000_150_000);
      await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [weekly, standup] });
      refuseNewIds();
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      const deleted = await storageManager.deleteCategory('work');
      await storageManager.getPrompts();
      vi.setSystemTime(NOW + 5_000);
      await otherWindow().togglePinned(SHARED);
      await otherWindow().incrementUsageCount(SHARED);

      await storageManager.restoreCategory(deleted);

      const after = await storedPrompts();
      expect(after.map(({ title, category, updatedAt, pinned, usageCount }) => ({ title, category, updatedAt, pinned: pinned === true, usageCount }))).toEqual([
        { title: 'Weekly report', category: 'Work', updatedAt: weekly.updatedAt, pinned: true, usageCount: 3 },
        { title: 'Standup notes', category: 'Work', updatedAt: standup.updatedAt, pinned: false, usageCount: 2 }
      ]);
      expect(after.map(({ content }) => content)).toEqual([weekly.content, standup.content]);
    });

    it('R3-8: both twins moved; another window frees room, its read splits the ids, and it deletes the second by its own id: the first and the others back, each with its own last edit', async () => {
      const weekly = prompt(SHARED, 'Weekly report', 'Work', 1_700_000_100_000);
      const standup = prompt(SHARED, 'Standup notes', 'Work', 1_700_000_150_000);
      const others = ['C', 'D', 'E'].map(title => prompt(title.toLowerCase(), title, 'Work', 1_700_000_120_000));
      const old = prompt('old', 'Old notes', DEFAULT_CATEGORY, 1_700_000_110_000, 'O'.repeat(300));
      await chrome.storage.local.set({ categories: [uncategorized, work], prompts: [weekly, standup, ...others, old] });
      await leaveRoom(10);
      const storageManager = StorageManager.getInstance();
      await storageManager.getPrompts();
      const deleted = await storageManager.deleteCategory('work');
      expect(deleted.movedPrompts.map(({ id }) => id)).toEqual([SHARED, SHARED, 'c', 'd', 'e']);
      await storageManager.getPrompts();
      const other = otherWindow();
      await other.deletePrompt('old');
      const listed = await other.getPrompts();
      const standupThere = listed.find(({ title }) => title === 'Standup notes');
      expect(standupThere?.id).not.toBe(SHARED);
      await other.deletePrompt(standupThere?.id ?? '');

      await storageManager.restoreCategory(deleted);

      expect(await storedPrompts()).toEqual([weekly, ...others]);
    });
  });

  // Matched with a pass over the whole Library for each id moved, the Undo of a Category of 10,000 Prompts took a
  // second, synchronously in the popup, both storage locks held (Codex 4953753629 and Copilot 4953890695 on PR
  // #871); restoring a Backup can take a Library past the 5,000 Prompts creating allows
  it('matches the moves of a Category of 10,000 Prompts in one pass over the Library, not one for each id', async () => {
    vi.useRealTimers();
    const moves = Array.from({ length: 10_000 }, (_, at) => ({ id: `p-${String(at)}`, updatedAt: 1_700_000_000_000 + at, movedAt: NOW }));
    const prompts = moves.map(({ id, updatedAt }) => ({ id, title: id, content: id, createdAt: updatedAt, updatedAt: NOW, inDefault: true }));
    const none: Parameters<typeof matchMoves>[2] = [];
    const matched = matchMoves(moves, prompts, none);
    expect([...matched].every(([at, move]) => move === moves[at])).toBe(true);
    expect(matched.size).toBe(10_000);

    // The baseline: one pass that finds each Prompt by its id. 4.5 to 4.8 at a load of 17 on 10 cores, 5.9 to 6.1
    // under coverage at 21 (3 ms for matchMoves alone, 6.7 ms over 20,000 Prompts). With #871's pass over the
    // Library for each id, 1,551 (1.06 to 1.27 s for matchMoves alone, 4.05 to 5.18 s over 20,000 Prompts; the
    // whole Undo 1.22 s, where the deletion took 48 ms). The limit, five times the highest measured, leaves load
    // its room and is fifty times under #871's
    await expectCostRatioUnder(
      30,
      () => matchMoves(moves, prompts, none),
      () => new Map(prompts.map(({ id }, at) => [id, at]))
    );
  });

  // The same under one id, the ids above being each its own: Undo compared each Prompt with each that bore the id at the
  // deletion (Copilot 5024651417 and Codex 5024896054 on PR #920). Counted, not timed: each comparison reads the time
  // of the move of one it recorded. 5 to 7 reads a Prompt; 1,000 with the table of every pair it built before
  it.each([
    { label: 'copies', text: () => 'Copy', deleted: 0 },
    { label: 'copies, the first deleted since', text: () => 'Copy', deleted: 1 },
    { label: 'each with its own text', text: (at: number) => `Text ${String(at)}`, deleted: 0 },
    { label: 'each with its own text, the first deleted since', text: (at: number) => `Text ${String(at)}`, deleted: 1 }
  ])('compares each of 1,000 Prompts under one id, created at one time, with a few of those recorded, not with all: $label', ({ text, deleted }) => {
    let reads = 0;
    const left = Array.from({ length: 1_000 }, (_, at) => ({
      id: SHARED, title: text(at), content: text(at), createdAt: 1_700_000_000_000, updatedAt: 1_700_000_100_000
    }));
    const recorded = left.map(bearer => ({ ...bearer, get movedAt() { reads += 1; return NOW; } }));
    const moves = left.map(({ id, updatedAt }) => ({ id, updatedAt, movedAt: NOW }));
    const prompts = left.slice(deleted).map(bearer => ({ ...bearer, updatedAt: NOW, inDefault: true }));

    const matched = matchMoves(moves, prompts, recorded);

    expect([...matched]).toEqual(prompts.map((_, at) => [at, moves[0]]));
    expect(reads).toBeLessThan(20 * recorded.length);
  });
});
