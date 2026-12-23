import { beforeEach, describe, expect, it, vi } from 'vitest';

import { leaveRoom, refuseGrowthOf } from '../../test/helpers/full-storage';
import { FakeLockManager, installNavigatorLocks } from '../../test/utils/FakeLockManager';
import { DEFAULT_CATEGORY, type Prompt, type PromptIdAsRead } from '../../types';
import { promptIdAsRead } from '../../utils/promptIdAsRead';
import type { PromptPack } from '../../welcome/types';
import { PromptChangedError, StorageManager } from '../storage';

/**
 * Two Prompts stored under one id (My-Prompt-Manager-3dh7). Before My-Prompt-Manager-86zn, restoring twice a
 * Backup whose Prompt id holds a lone surrogate stored the Prompt again under the same stored id, as Chrome
 * writes each lone surrogate as U+FFFD; a hand edit can leave the same. deletePrompt filtered by id, so
 * deleting one deleted both, with no Undo, and updatePrompt edited only the first. The read now gives each
 * Prompt that carries the id of one before it an id of its own, written once, as the read of the Categories
 * does since My-Prompt-Manager-szi4, and so does the upgrade pass.
 */

// As Chrome stored a restore of 'restored-' and a lone high half: U+FFFD in its place
const SHARED = 'restored-\uFFFD';

/** A stored entry as an earlier Release wrote it, with a field no reader knows, which is kept */
const stored = (id: string, title: string, fields: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  title,
  // Verbatim: the spaces and the line break around the text are the user's
  content: `  ${title}, as written \n`,
  category: 'Work',
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_100_000,
  usageCount: 2,
  lastUsedAt: 1_700_000_200_000,
  note: 'kept as it is',
  ...fields
});

const weekly = stored(SHARED, 'Weekly report');
// Created after Weekly report: a writer that finds a Prompt by its rank under the id tells them apart by it
const standup = stored(SHARED, 'Standup notes', { pinned: true, createdAt: 1_700_000_010_000 });
const review = stored('review', 'Code review');

const storedPrompts = async (): Promise<Record<string, unknown>[]> =>
  (await chrome.storage.local.get('prompts')).prompts as Record<string, unknown>[];

/** A stored entry as a writer of the Prompts writes it back: every field a reader knows, as stored, and no other */
const asWritten = (entry: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(entry).filter(([field]) => field !== 'note'));

/** Seeds storage, then forgets the seeding so a test asserts only on what the code under test writes */
const seed = async (prompts: unknown[]): Promise<void> => {
  await chrome.storage.local.set({ prompts, categories: [{ id: 'default', name: DEFAULT_CATEGORY }, { id: 'work', name: 'Work' }] });
  vi.mocked(chrome.storage.local.set).mockClear();
};

const promptWrites = (): number =>
  vi.mocked(chrome.storage.local.set).mock.calls.filter(([items]) => 'prompts' in items).length;

/** A StorageManager of its own context: its own memory, the shared storage and the shared locks */
const context = (): StorageManager => Reflect.construct(StorageManager, []);

describe('StorageManager: two Prompts stored under one id (My-Prompt-Manager-3dh7)', () => {
  let storageManager: StorageManager;

  beforeEach(() => {
    storageManager = StorageManager.getInstance();
  });

  describe('the read', () => {
    it('gives the later one an id of its own, written once; the first keeps the id, and every other field and entry stays as stored', async () => {
      await seed([weekly, null, standup, { id: SHARED, title: 'No content' }, review]);

      const prompts = await storageManager.getPrompts();

      expect(prompts.map(prompt => prompt.title)).toEqual(['Weekly report', 'Standup notes', 'Code review']);
      const renewed = prompts[1].id;
      expect(prompts[0].id).toBe(SHARED);
      expect(renewed).not.toBe(SHARED);
      expect(new Set(prompts.map(prompt => prompt.id)).size).toBe(3);
      // Only the id changes, in its place; an entry that is not a readable Prompt is not compared and stays
      expect(await storedPrompts()).toEqual([weekly, null, { ...standup, id: renewed }, { id: SHARED, title: 'No content' }, review]);
      expect(Object.keys((await storedPrompts())[2])).toEqual(Object.keys(standup));
      expect(promptWrites()).toBe(1);

      // Read again: the same ids, nothing written
      vi.mocked(chrome.storage.local.set).mockClear();
      expect(await storageManager.getPrompts()).toEqual(prompts);
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
    });

    it('three Prompts under one id, and two pairs: the first of each keeps its id, the others take one each, of their own', async () => {
      const third = stored(SHARED, 'Third');
      const reviewAgain = stored('review', 'Code review, again');
      await seed([weekly, review, standup, reviewAgain, third]);

      const prompts = await storageManager.getPrompts();

      expect(prompts.map(prompt => prompt.title)).toEqual(['Weekly report', 'Code review', 'Standup notes', 'Code review, again', 'Third']);
      expect(prompts.slice(0, 2).map(prompt => prompt.id)).toEqual([SHARED, 'review']);
      expect(new Set(prompts.map(prompt => prompt.id)).size).toBe(5);
      expect(promptWrites()).toBe(1);
    });

    it('an ordinary Library is read as it is stored: nothing written, no lock taken', async () => {
      // A lock manager of the test's own, to read its log (setup.ts gives the next test a new one)
      const locks = new FakeLockManager();
      installNavigatorLocks(locks);
      const ordinary = [weekly, null, stored('standup', 'Standup notes'), review];
      await seed(ordinary);

      await context().getPrompts();

      expect(chrome.storage.local.set).not.toHaveBeenCalled();
      expect(locks.log).toEqual([]);
      expect(await storedPrompts()).toEqual(ordinary);
    });
  });

  describe('after the read', () => {
    it('deleting the first leaves the other', async () => {
      await seed([weekly, standup, review]);
      const [first] = await storageManager.getPrompts();

      await storageManager.deletePrompt(first.id);

      expect((await storageManager.getPrompts()).map(prompt => prompt.title)).toEqual(['Standup notes', 'Code review']);
    });

    it('deleting the second leaves the first', async () => {
      await seed([weekly, standup, review]);
      const [, second] = await storageManager.getPrompts();

      await storageManager.deletePrompt(second.id);

      expect((await storageManager.getPrompts()).map(prompt => prompt.title)).toEqual(['Weekly report', 'Code review']);
    });

    it.each([
      { which: 'the first', index: 0, edited: ['Weekly report, edited', 'Standup notes'] },
      { which: 'the second', index: 1, edited: ['Weekly report', 'Standup notes, edited'] }
    ])('editing $which edits that one only', async ({ index, edited }) => {
      await seed([weekly, standup, review]);
      const prompt: Prompt = (await storageManager.getPrompts())[index];

      await storageManager.updatePrompt(prompt.id, { title: `${prompt.title}, edited` });

      const prompts = await storageManager.getPrompts();
      expect(prompts.slice(0, 2).map(({ title }) => title)).toEqual(edited);
      // The other keeps its text Verbatim
      expect(prompts[1 - index].content).toBe(`  ${edited[1 - index]}, as written \n`);
    });
  });

  describe('a writer that meets them before any read', () => {
    // The id names two Prompts until the deletion's own read gives the later one an id of its own: which one
    // was meant cannot be told, so nothing is deleted and the caller reads again (My-Prompt-Manager-ejjq,
    // CodeRabbit 4948034938). Before, the first was deleted, whichever was meant
    it('deletePrompt by the shared id is refused: nothing deleted, and the Prompts keep the ids its read gave them', async () => {
      await seed([weekly, standup, review]);

      await expect(storageManager.deletePrompt(SHARED)).rejects.toBeInstanceOf(PromptChangedError);

      const prompts = await storageManager.getPrompts();
      expect(prompts.map(prompt => prompt.title)).toEqual(['Weekly report', 'Standup notes', 'Code review']);
      expect(prompts[0].id).toBe(SHARED);
      expect(new Set(prompts.map(prompt => prompt.id)).size).toBe(3);
    });

    it('updatePrompt by the shared id edits the first only, and the second keeps an id of its own', async () => {
      await seed([weekly, standup, review]);

      await storageManager.updatePrompt(SHARED, { title: 'Edited' });

      const prompts = await storageManager.getPrompts();
      expect(prompts.map(({ id, title }) => ({ id: id === SHARED ? SHARED : 'own', title }))).toEqual([
        { id: SHARED, title: 'Edited' },
        { id: 'own', title: 'Standup notes' },
        { id: 'own', title: 'Code review' }
      ]);
      expect(new Set(prompts.map(prompt => prompt.id)).size).toBe(3);
    });

    it.each([
      { writer: 'incrementUsageCount', write: (manager: StorageManager) => manager.incrementUsageCount(SHARED) },
      { writer: 'togglePinned', write: (manager: StorageManager) => manager.togglePinned(SHARED) },
      { writer: 'savePrompt', write: (manager: StorageManager) => manager.savePrompt({ title: 'New', content: 'Body', category: 'Work' }) },
      { writer: 'deleteCategory', write: (manager: StorageManager) => manager.deleteCategory('work') }
    ])('$writer goes through, under the lock it already holds, and leaves the Prompts with ids of their own', async ({ write }) => {
      await seed([weekly, standup, review]);

      await write(storageManager);

      const prompts = await storageManager.getPrompts();
      expect(prompts.slice(0, 3).map(prompt => prompt.title)).toEqual(['Weekly report', 'Standup notes', 'Code review']);
      expect(prompts[0].id).toBe(SHARED);
      expect(new Set(prompts.map(prompt => prompt.id)).size).toBe(prompts.length);
    });
  });

  // A new id adds bytes, so Chrome can refuse the write at QUOTA_BYTES. getPrompts, exportData and every
  // writer of the Prompts rejected then, where they resolved before: Error Loading Data at each opening, and
  // no Prompt could be deleted to free room
  describe('when storage is full and refuses their new ids', () => {
    it('getPrompts reads them as stored, ids shared, so it hands out no id that is not stored; with room, the next read gives them', async () => {
      await seed([weekly, standup, review]);
      const giveRoom = refuseGrowthOf('prompts');

      const prompts = await storageManager.getPrompts();

      expect(prompts.map(prompt => prompt.id)).toEqual([SHARED, SHARED, 'review']);
      expect(await storedPrompts()).toEqual([weekly, standup, review]);

      giveRoom();
      const repaired = await storageManager.getPrompts();
      expect(repaired[0].id).toBe(SHARED);
      expect(new Set(repaired.map(prompt => prompt.id)).size).toBe(3);
      expect((await storedPrompts()).map(prompt => prompt.id)).toEqual(repaired.map(prompt => prompt.id));
    });

    it('exportData resolves, with the Prompts as stored', async () => {
      await seed([weekly, standup, review]);
      refuseGrowthOf('prompts');

      const exported = JSON.parse(await storageManager.exportData()) as { prompts: Prompt[] };

      expect(exported.prompts.map(({ id, title }) => ({ id, title }))).toEqual([
        { id: SHARED, title: 'Weekly report' },
        { id: SHARED, title: 'Standup notes' },
        { id: 'review', title: 'Code review' }
      ]);
    });

    // The list shown was read while the new ids were refused, so it holds the shared id twice. Deleting another
    // Prompt frees room; the next deletion's own read then gives the later one its id: the id the screen gave
    // names two Prompts, and either card could be the one meant. Before, the first was deleted, even when the
    // user had chosen the second, and the second, kept, was hidden until the next read (CodeRabbit 4948034938)
    it.each([
      { card: 'the first', title: 'Weekly report', left: 'Standup notes' },
      { card: 'the second', title: 'Standup notes', left: 'Weekly report' }
    ])('deleting $card card once another deletion freed room: refused, nothing deleted; read again, each has its own id and the one chosen goes', async ({ title, left }) => {
      const old = stored('old', 'Old notes', { content: 'O'.repeat(200) });
      await seed([weekly, standup, old]);
      await leaveRoom(10);
      const shown = await storageManager.getPrompts();
      expect(shown.map(prompt => prompt.id)).toEqual([SHARED, SHARED, 'old']);

      await storageManager.deletePrompt('old');
      const refused = storageManager.deletePrompt(SHARED);

      await expect(refused).rejects.toBeInstanceOf(PromptChangedError);
      await expect(refused).rejects.toMatchObject({ type: 'VALIDATION_ERROR' });
      const read = await storageManager.getPrompts();
      expect(read.map(prompt => prompt.title)).toEqual(['Weekly report', 'Standup notes']);
      expect(read[0].id).toBe(SHARED);
      expect(read[1].id).not.toBe(SHARED);
      expect((await storedPrompts()).map(prompt => prompt.id)).toEqual(read.map(prompt => prompt.id));

      const chosen = read.find(prompt => prompt.title === title);
      await storageManager.deletePrompt(chosen?.id ?? '');

      // The other one stays, its text Verbatim
      const kept = read.find(prompt => prompt.title === left);
      expect((await storedPrompts()).map(({ id, title: name, content }) => ({ id, title: name, content }))).toEqual([
        { id: kept?.id, title: left, content: `  ${left}, as written \n` }
      ]);
    });

    // Deleting by the id alone deleted both, with no Undo, whichever was meant (My-Prompt-Manager-idcm): the id
    // names the first, as it does for every other writer
    it('deleting by the shared id alone while their new ids are refused deletes the first only', async () => {
      await seed([weekly, standup, review]);
      refuseGrowthOf('prompts');

      await storageManager.deletePrompt(SHARED);

      expect(await storedPrompts()).toEqual([standup, review].map(asWritten));
    });

    it('deleting another Prompt frees room: it goes, and the two stay as stored', async () => {
      await seed([weekly, standup, review]);
      refuseGrowthOf('prompts');

      await storageManager.deletePrompt('review');

      expect((await storedPrompts()).map(({ id, title }) => ({ id, title }))).toEqual([
        { id: SHARED, title: 'Weekly report' },
        { id: SHARED, title: 'Standup notes' }
      ]);
    });

  });

  // The cards were read while storage refused the new ids, and it still does: both carry the shared id. Every writer
  // found the first by it: the second card's edit wrote its title and text over the first's, Verbatim lost, its
  // deletion deleted both, with no Undo, its pin pinned the first, and an Insertion of it counted on the first
  // (My-Prompt-Manager-idcm, review rounds of My-Prompt-Manager-2jk9). The caller passes the card's rank among the
  // Prompts under the id, and the writer reaches that one
  describe('while storage still refuses their new ids, a card\'s write reaches its own Prompt, by its rank under the id (My-Prompt-Manager-idcm)', () => {
    /**
     * The two cards as the screen read them, storage refusing their new ids: what each passes on of its id, and what
     * gives storage its room back
     */
    const readAtTheQuota = async (): Promise<{ first: PromptIdAsRead; second: PromptIdAsRead; giveRoom: () => void }> => {
      await seed([weekly, standup, review]);
      const giveRoom = refuseGrowthOf('prompts');
      const shown = await storageManager.getPrompts();
      expect(shown.map(prompt => prompt.id)).toEqual([SHARED, SHARED, 'review']);
      return { first: promptIdAsRead(shown, shown[0]), second: promptIdAsRead(shown, shown[1]), giveRoom };
    };

    it('the second card\'s edit edits Standup notes only: Weekly report Verbatim, every field as stored', async () => {
      const { second } = await readAtTheQuota();

      // Shorter, so the full storage takes it
      const edited = await storageManager.updatePrompt(SHARED, { title: 'Standup' }, second);

      expect(edited).toMatchObject({ id: SHARED, title: 'Standup', content: standup.content });
      const [first, after, rest] = await storedPrompts();
      expect(first).toEqual(asWritten(weekly));
      expect(after).toMatchObject({ id: SHARED, title: 'Standup', content: standup.content, createdAt: standup.createdAt });
      expect(rest).toEqual(asWritten(review));
    });

    it.each([
      { card: 'the second', which: 'second' as const, left: [weekly, review] },
      { card: 'the first', which: 'first' as const, left: [standup, review] }
    ])('deleting $card card deletes that one only, the other as stored', async ({ which, left }) => {
      const cards = await readAtTheQuota();

      await storageManager.deletePrompt(SHARED, cards[which]);

      expect(await storedPrompts()).toEqual(left.map(asWritten));
    });

    it('the second card\'s pin changes Standup notes only, never Weekly report', async () => {
      const { second } = await readAtTheQuota();

      // Standup notes is stored pinned, Weekly report not: the pin unpins it, in no more room
      const toggled = await storageManager.togglePinned(SHARED, second);

      expect(toggled).toMatchObject({ title: 'Standup notes', pinned: false });
      const [first, after] = await storedPrompts();
      expect(first).toEqual(asWritten(weekly));
      expect(after).toMatchObject({ title: 'Standup notes', pinned: false });
    });

    it('an Insertion of the second counts on Standup notes only', async () => {
      // A use, from 2 to 3, at a time as long as the last, takes no more room: storage still full
      const { second } = await readAtTheQuota();

      await storageManager.incrementUsageCount(SHARED, second);

      const [first, after] = await storedPrompts();
      expect(first).toEqual(asWritten(weekly));
      expect(after).toMatchObject({ title: 'Standup notes', usageCount: 3 });
    });

    // The Prompts under the id as many as in the read, but another in the card's place: Weekly report deleted, then,
    // under the id it shared, a Prompt restored, or one the Undo of a deleted Category wrote back under the id it
    // shared before the deletion gave it its own (restoreCategory, refused at the quota). Acting by rank alone, the
    // first card reached Standup notes and the second the Prompt restored
    it.each([
      { writer: 'updatePrompt', write: (manager: StorageManager, asRead: PromptIdAsRead) => manager.updatePrompt(SHARED, { title: 'Edited' }, asRead) },
      { writer: 'deletePrompt', write: (manager: StorageManager, asRead: PromptIdAsRead) => manager.deletePrompt(SHARED, asRead) },
      { writer: 'togglePinned', write: (manager: StorageManager, asRead: PromptIdAsRead) => manager.togglePinned(SHARED, asRead) },
      { writer: 'incrementUsageCount', write: (manager: StorageManager, asRead: PromptIdAsRead) => manager.incrementUsageCount(SHARED, asRead) }
    ])('$writer: as many Prompts under the id as the card\'s read held, another in its place: refused, nothing written', async ({ write }) => {
      const cards = await readAtTheQuota();
      // Shorter than Weekly report: the full storage takes it, and still refuses its new id
      const restored = stored(SHARED, 'Restored', { createdAt: 1_700_000_050_000 });
      await chrome.storage.local.set({ prompts: [standup, review, restored] });

      for (const asRead of [cards.first, cards.second]) {
        await expect(write(storageManager, asRead)).rejects.toBeInstanceOf(PromptChangedError);
      }

      // Only the read's new id was tried, and refused
      expect(await storedPrompts()).toEqual([standup, review, restored]);
    });

    it.each([
      { writer: 'togglePinned', write: (manager: StorageManager, asRead: PromptIdAsRead) => manager.togglePinned(SHARED, asRead) },
      { writer: 'incrementUsageCount', write: (manager: StorageManager, asRead: PromptIdAsRead) => manager.incrementUsageCount(SHARED, asRead) }
    ])('$writer: once a read with room gave Standup notes its own id, either card is refused, nothing written', async ({ write }) => {
      const cards = await readAtTheQuota();
      cards.giveRoom();
      // Another window's read, with room
      await context().getPrompts();
      const split = await storedPrompts();
      vi.mocked(chrome.storage.local.set).mockClear();

      for (const asRead of [cards.first, cards.second]) {
        await expect(write(storageManager, asRead)).rejects.toBeInstanceOf(PromptChangedError);
      }

      expect(promptWrites()).toBe(0);
      expect(await storedPrompts()).toEqual(split);
    });
  });

  // Weekly report deleted alone leaves the shared id to Standup notes, its own then; a Backup taken while the two shared
  // it, restored from another window, gives it to Weekly report again, and Standup notes one of its own. The card of
  // Standup notes read in between, which no write from another window refreshes, wrote over Weekly report, or deleted it
  // (CodeRabbit 5021044588 on PR #920)
  describe('an id its read held once, given to another Prompt since by a Backup restored from another window', () => {
    it.each([
      { writer: 'updatePrompt', write: (manager: StorageManager, asRead: PromptIdAsRead) => manager.updatePrompt(SHARED, { title: 'Edited' }, asRead) },
      { writer: 'deletePrompt', write: (manager: StorageManager, asRead: PromptIdAsRead) => manager.deletePrompt(SHARED, asRead) },
      { writer: 'togglePinned', write: (manager: StorageManager, asRead: PromptIdAsRead) => manager.togglePinned(SHARED, asRead) },
      { writer: 'incrementUsageCount', write: (manager: StorageManager, asRead: PromptIdAsRead) => manager.incrementUsageCount(SHARED, asRead) }
    ])('$writer: refused, nothing written', async ({ write }) => {
      await seed([weekly, standup]);
      const giveRoom = await leaveRoom(10);
      const backup = await storageManager.getPrompts();
      expect(backup.map(({ id }) => id)).toEqual([SHARED, SHARED]);
      await storageManager.deletePrompt(SHARED, promptIdAsRead(backup, backup[0]));
      const [card, ...others] = await storageManager.getPrompts();
      expect(others).toEqual([]);
      expect(card).toMatchObject({ id: SHARED, title: 'Standup notes' });
      giveRoom();
      await context().importPrompts(backup, { imported: () => undefined, refused: () => undefined });
      const restored = await storedPrompts();
      expect(restored.map(({ id, title }) => ({ id: id === SHARED ? SHARED : 'own', title }))).toEqual([
        { id: SHARED, title: 'Weekly report' }, { id: 'own', title: 'Standup notes' }]);

      await expect(write(storageManager, promptIdAsRead([card], card))).rejects.toBeInstanceOf(PromptChangedError);

      expect(await storedPrompts()).toEqual(restored);
    });
  });

  // A card is found by its rank among the Prompts under its id, in the stored order: a writer that changed that order
  // would send the second card's write to the first. Each writer of the prompts key maps the Prompts in place, takes
  // one out, or adds at the end (docs/SERVICES_AND_HOOKS.md, My-Prompt-Manager-idcm): after each, storage still
  // refusing the new ids, the second card read before it still edits Standup notes, never Weekly report
  describe('every writer of the prompts key keeps the stored order: the second card read before it still edits its own Prompt (My-Prompt-Manager-idcm)', () => {
    const pack: PromptPack = { id: 'notes', name: 'Notes', color: '#2563EB', defaultSelected: true, prompts: [{ title: 'Retro', content: 'What went well?' }] };

    /**
     * Storage that refuses the new ids alone, as a full one refuses the bytes they add while it takes the writers'
     * own writes, which here may add a Prompt: a write that gives Standup notes an id other than the shared one is
     * refused, every other is taken
     */
    const refuseNewIds = (): void => {
      const set = vi.mocked(chrome.storage.local.set);
      const write = set.getMockImplementation() as unknown as (items: Record<string, unknown>) => Promise<void>;
      set.mockImplementation((async (items: Record<string, unknown>) => {
        const prompts: unknown = items.prompts;
        const renewed = Array.isArray(prompts) && prompts.some((entry: unknown) =>
          typeof entry === 'object' && entry !== null
          && Reflect.get(entry, 'createdAt') === standup.createdAt && Reflect.get(entry, 'id') !== SHARED);
        if (renewed) {
          throw new Error('QUOTA_BYTES quota exceeded');
        }
        await write(items);
      }) as never);
    };
    const backup: Prompt[] = [
      { id: 'review', title: 'Code review, restored', content: 'Review this diff.', category: 'Work', createdAt: 1, updatedAt: 2 },
      { id: 'restored-new', title: 'Restored', content: 'From the Backup.', category: 'Work', createdAt: 1, updatedAt: 2 }
    ];

    it.each([
      { writer: 'getPrompts (the read, its new ids refused)', write: (manager: StorageManager) => manager.getPrompts() },
      { writer: 'savePrompt', write: (manager: StorageManager) => manager.savePrompt({ title: 'New', content: 'Body', category: 'Work' }) },
      { writer: 'updatePrompt of another', write: (manager: StorageManager) => manager.updatePrompt('review', { title: 'Code review, edited' }) },
      { writer: 'deletePrompt of another', write: (manager: StorageManager) => manager.deletePrompt('review') },
      { writer: 'togglePinned of the first', write: async (manager: StorageManager) => {
        const read = await manager.getPrompts();
        return manager.togglePinned(SHARED, promptIdAsRead(read, read[0]));
      } },
      { writer: 'incrementUsageCount of the first', write: (manager: StorageManager) => manager.incrementUsageCount(SHARED) },
      { writer: 'importPrompts (one replaced, one added)', write: (manager: StorageManager) => manager.importPrompts(backup, { imported: () => undefined, refused: () => undefined }) },
      { writer: 'importCategory (a rename that moves the Prompts)', write: (manager: StorageManager) => manager.importCategory({ id: 'work', name: 'Office' }) },
      { writer: 'updateCategory (a rename)', write: (manager: StorageManager) => manager.updateCategory('work', { name: 'Office' }) },
      { writer: 'deleteCategory', write: (manager: StorageManager) => manager.deleteCategory('work') },
      { writer: 'deleteCategory, then its Undo (restoreCategory)', write: async (manager: StorageManager) => manager.restoreCategory(await manager.deleteCategory('work')) },
      { writer: 'addPacks', write: (manager: StorageManager) => manager.addPacks([pack]) },
      { writer: 'upgradeStoredData (the upgrade pass)', write: (manager: StorageManager) => manager.upgradeStoredData() }
    ])('$writer', async ({ write }) => {
      await seed([weekly, standup, review]);
      refuseNewIds();
      const shown = await storageManager.getPrompts();
      const second = promptIdAsRead(shown, shown[1]);

      await write(storageManager);
      await storageManager.updatePrompt(SHARED, { title: 'Standup, edited' }, second);

      const [first, after] = await storedPrompts();
      expect(first).toMatchObject({ id: SHARED, title: 'Weekly report', content: weekly.content, createdAt: weekly.createdAt });
      expect(after).toMatchObject({ id: SHARED, title: 'Standup, edited', content: standup.content, createdAt: standup.createdAt });
    });
  });

  // The list shown was read while storage refused the new ids, so it holds the shared id twice. A deletion of
  // another Prompt frees room, and the read of a later write, a second deletion of another Prompt in the same
  // window or a read of another window, gives Standup notes its id. The id the screen gives then names Weekly
  // report alone: deleting Standup notes' card deleted Weekly report, with no Undo, and editing it wrote its
  // title and text over Weekly report's (review round 1 of My-Prompt-Manager-ejjq, probes P9 and P10,
  // My-Prompt-Manager-2jk9). The caller says its read held the id twice, and the write is refused: the Prompts
  // under the id are no longer as many as its read held (findAsRead, My-Prompt-Manager-idcm)
  describe('when storage freed room and an earlier read gave them their ids, the list shown holding the shared id twice (My-Prompt-Manager-2jk9)', () => {
    const old = stored('old', 'Old notes', { content: 'O'.repeat(300) });

    /** The reviewer's state: the list shown read at the quota, Old notes deleted, then Code review, whose read writes the new id */
    const splitByAnEarlierDeletion = async (): Promise<Prompt[]> => {
      await seed([weekly, standup, old, review]);
      await leaveRoom(10);
      const shown = await storageManager.getPrompts();
      expect(shown.map(prompt => prompt.id)).toEqual([SHARED, SHARED, 'old', 'review']);

      await storageManager.deletePrompt('old');
      await storageManager.deletePrompt('review');

      const ids = (await storedPrompts()).map(prompt => prompt.id);
      expect(ids[0]).toBe(SHARED);
      expect(ids[1]).not.toBe(SHARED);
      return shown;
    };

    /** The Prompts stored: Weekly report under the shared id, Standup notes under its own, each text Verbatim */
    const bothAsStored = async (): Promise<void> => {
      expect((await storedPrompts()).map(({ id, title, content }) => ({ id: id === SHARED ? SHARED : 'own', title, content }))).toEqual([
        { id: SHARED, title: 'Weekly report', content: '  Weekly report, as written \n' },
        { id: 'own', title: 'Standup notes', content: '  Standup notes, as written \n' }
      ]);
    };

    it.each([
      { card: 'the second', index: 1, title: 'Standup notes', left: 'Weekly report' },
      { card: 'the first', index: 0, title: 'Weekly report', left: 'Standup notes' }
    ])('deleting $card card: refused, nothing deleted; read again, the one chosen goes, the other stays Verbatim', async ({ index, title, left }) => {
      const shown = await splitByAnEarlierDeletion();

      const refused = storageManager.deletePrompt(shown[index].id, promptIdAsRead(shown, shown[index]));

      await expect(refused).rejects.toBeInstanceOf(PromptChangedError);
      await expect(refused).rejects.toMatchObject({ type: 'VALIDATION_ERROR' });
      await bothAsStored();

      const read = await storageManager.getPrompts();
      const chosen = read.find(prompt => prompt.title === title);
      expect(chosen).toBeDefined();
      if (chosen !== undefined) {
        await storageManager.deletePrompt(chosen.id, promptIdAsRead(read, chosen));
      }

      expect((await storedPrompts()).map(({ title: name, content }) => ({ title: name, content }))).toEqual([
        { title: left, content: `  ${left}, as written \n` }
      ]);
    });

    it.each([
      { card: 'the second', index: 1 },
      { card: 'the first', index: 0 }
    ])('editing $card card: refused, both stay as stored, Weekly report Verbatim', async ({ index }) => {
      const shown = await splitByAnEarlierDeletion();

      const refused = storageManager.updatePrompt(shown[index].id, { title: 'Edited', content: 'Edited text' }, promptIdAsRead(shown, shown[index]));

      await expect(refused).rejects.toBeInstanceOf(PromptChangedError);
      await bothAsStored();
    });

    it('the ids given by a read of another window: deleting and editing the second card refused alike', async () => {
      await seed([weekly, standup, old]);
      await leaveRoom(10);
      const shown = await storageManager.getPrompts();
      // Its read refused the new id; the deletion frees room
      await storageManager.deletePrompt('old');
      // The side panel, or the service worker counting a use, reads the Prompts now: their ids written
      await context().getPrompts();

      const card = promptIdAsRead(shown, shown[1]);
      await expect(storageManager.deletePrompt(shown[1].id, card)).rejects.toBeInstanceOf(PromptChangedError);
      await expect(storageManager.updatePrompt(shown[1].id, { title: 'Edited' }, card)).rejects.toBeInstanceOf(PromptChangedError);

      await bothAsStored();
    });

    it('a card of an id its read held once is deleted and edited by it, as before', async () => {
      await splitByAnEarlierDeletion();
      const read = await storageManager.getPrompts();
      const [first, second] = read;

      await storageManager.updatePrompt(first.id, { title: 'Weekly report, edited' }, promptIdAsRead(read, first));
      await storageManager.deletePrompt(second.id, promptIdAsRead(read, second));

      expect((await storedPrompts()).map(({ id, title }) => ({ id, title }))).toEqual([{ id: SHARED, title: 'Weekly report, edited' }]);
    });
  });

  describe('across contexts', () => {
    it('in the popup and the side panel at once: one write, and both read the same ids', async () => {
      await seed([weekly, standup, review]);

      const [inPopup, inPanel] = await Promise.all([context().getPrompts(), context().getPrompts()]);

      expect(inPopup).toEqual(inPanel);
      expect(promptWrites()).toBe(1);
      expect(new Set(inPopup.map(prompt => prompt.id)).size).toBe(3);
    });

    it('in the popup, it cannot overwrite a Prompt the service worker saves meanwhile', async () => {
      await seed([weekly, standup, review]);
      const read = vi.mocked(chrome.storage.local.get).getMockImplementation() as unknown as (keys: unknown) => Promise<Record<string, unknown>>;
      let slowed = false;
      // The popup's first read returns after the worker's write
      vi.mocked(chrome.storage.local.get).mockImplementation(async (keys) => {
        const result = await read(keys);
        if (!slowed && String(keys) === 'prompts') {
          slowed = true;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return result;
      });

      const [prompts, saved] = await Promise.all([
        context().getPrompts(),
        context().savePrompt({ title: 'Saved meanwhile', content: 'Body', category: 'Work' })
      ]);

      expect(prompts.map(prompt => prompt.title)).toEqual(['Weekly report', 'Standup notes', 'Code review', 'Saved meanwhile']);
      expect(prompts[3]).toEqual(saved);
      expect(new Set(prompts.map(prompt => prompt.id)).size).toBe(4);
      expect((await storedPrompts()).map(prompt => prompt.id)).toEqual(prompts.map(prompt => prompt.id));
    });
  });

  describe('the upgrade pass', () => {
    it('gives the later one an id of its own, every other field as stored, and a second run writes nothing', async () => {
      await seed([weekly, null, standup, review]);

      const result = await storageManager.upgradeStoredData();

      expect(result.promptsChanged).toBe(true);
      const after = await storedPrompts();
      expect(after).toEqual([weekly, null, { ...standup, id: expect.any(String) }, review]);
      expect(after[2].id).not.toBe(SHARED);
      expect(promptWrites()).toBe(1);

      vi.mocked(chrome.storage.local.set).mockClear();
      expect(await storageManager.upgradeStoredData()).toEqual({ promptsChanged: false, categoriesChanged: false });
      expect(chrome.storage.local.set).not.toHaveBeenCalled();
      expect(await storedPrompts()).toEqual(after);
    });

    it('cleans a Hidden character and gives the later one its id in one write', async () => {
      await seed([stored(SHARED, 'One\u200B'), standup, review]);

      expect(await storageManager.upgradeStoredData()).toEqual({ promptsChanged: true, categoriesChanged: false });

      const after = await storedPrompts();
      expect(after).toEqual([stored(SHARED, 'One'), { ...standup, id: expect.any(String) }, review]);
      expect(after[1].id).not.toBe(SHARED);
      expect(promptWrites()).toBe(1);
    });

    // A new id adds bytes: storage within that many bytes of QUOTA_BYTES refused the pass's one write, so the
    // pass failed at every startup and the Hidden character stayed, where it was cleaned before the new ids
    // (My-Prompt-Manager-i495)
    it('when storage refuses the new ids, writes the cleaning without them: the Prompts keep the id they share; with room, the next pass gives it', async () => {
      await seed([stored(SHARED, 'One\u200B'), standup, review]);
      const giveRoom = refuseGrowthOf('prompts');

      expect(await storageManager.upgradeStoredData()).toEqual({ promptsChanged: true, categoriesChanged: false });

      expect(await storedPrompts()).toEqual([stored(SHARED, 'One'), standup, review]);

      giveRoom();
      vi.mocked(chrome.storage.local.set).mockClear();
      expect(await storageManager.upgradeStoredData()).toEqual({ promptsChanged: true, categoriesChanged: false });
      const after = await storedPrompts();
      expect(after).toEqual([stored(SHARED, 'One'), { ...standup, id: expect.any(String) }, review]);
      expect(after[1].id).not.toBe(SHARED);
      expect(promptWrites()).toBe(1);
    });

    it('when storage refuses the new ids and there is nothing else to clean: nothing written, and the pass resolves', async () => {
      await seed([weekly, standup, review]);
      refuseGrowthOf('prompts');

      expect(await storageManager.upgradeStoredData()).toEqual({ promptsChanged: false, categoriesChanged: false });

      expect(await storedPrompts()).toEqual([weekly, standup, review]);
    });

    it('a write that fails for another reason than the quota still fails the pass, and nothing is written', async () => {
      await seed([stored(SHARED, 'One\u200B'), standup, review]);
      vi.mocked(chrome.storage.local.set).mockRejectedValueOnce(new Error('IO error: 000003.log: No space left on device'));

      await expect(storageManager.upgradeStoredData()).rejects.toThrow('No space left on device');

      expect(await storedPrompts()).toEqual([stored(SHARED, 'One\u200B'), standup, review]);
      expect(promptWrites()).toBe(1);
    });

    it('an ordinary Library: nothing written', async () => {
      const ordinary = [weekly, stored('standup', 'Standup notes'), review];
      await seed(ordinary);

      expect(await storageManager.upgradeStoredData()).toEqual({ promptsChanged: false, categoriesChanged: false });

      expect(chrome.storage.local.set).not.toHaveBeenCalled();
      expect(await storedPrompts()).toEqual(ordinary);
    });
  });
});
