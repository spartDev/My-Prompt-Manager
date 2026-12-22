import { beforeEach, describe, expect, it, vi } from 'vitest';

import { leaveRoom, refuseGrowthOf } from '../../test/helpers/full-storage';
import { FakeLockManager, installNavigatorLocks } from '../../test/utils/FakeLockManager';
import { DEFAULT_CATEGORY, type Prompt } from '../../types';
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
const standup = stored(SHARED, 'Standup notes', { pinned: true });
const review = stored('review', 'Code review');

const storedPrompts = async (): Promise<Record<string, unknown>[]> =>
  (await chrome.storage.local.get('prompts')).prompts as Record<string, unknown>[];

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

    it('deleting one of the two while their new ids are refused deletes both, as before the repair', async () => {
      await seed([weekly, standup, review]);
      refuseGrowthOf('prompts');

      await storageManager.deletePrompt(SHARED);

      expect((await storedPrompts()).map(({ id, title }) => ({ id, title }))).toEqual([{ id: 'review', title: 'Code review' }]);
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

    it('a caller that read the id twice and deletes by it while the new ids are still refused deletes both, as before the repair', async () => {
      await seed([weekly, standup, review]);
      refuseGrowthOf('prompts');

      await storageManager.deletePrompt(SHARED, { sharedWhenRead: true });

      expect((await storedPrompts()).map(({ id, title }) => ({ id, title }))).toEqual([{ id: 'review', title: 'Code review' }]);
    });
  });

  // The list shown was read while storage refused the new ids, so it holds the shared id twice. A deletion of
  // another Prompt frees room, and the read of a later write, a second deletion of another Prompt in the same
  // window or a read of another window, gives Standup notes its id. The id the screen gives then names Weekly
  // report alone: deleting Standup notes' card deleted Weekly report, with no Undo, and editing it wrote its
  // title and text over Weekly report's (review round 1 of My-Prompt-Manager-ejjq, probes P9 and P10,
  // My-Prompt-Manager-2jk9). The caller says its read held the id twice, and the write is refused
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

      const refused = storageManager.deletePrompt(shown[index].id, { sharedWhenRead: true });

      await expect(refused).rejects.toBeInstanceOf(PromptChangedError);
      await expect(refused).rejects.toMatchObject({ type: 'VALIDATION_ERROR' });
      await bothAsStored();

      const read = await storageManager.getPrompts();
      await storageManager.deletePrompt(read.find(prompt => prompt.title === title)?.id ?? '', { sharedWhenRead: false });

      expect((await storedPrompts()).map(({ title: name, content }) => ({ title: name, content }))).toEqual([
        { title: left, content: `  ${left}, as written \n` }
      ]);
    });

    it.each([
      { card: 'the second', index: 1 },
      { card: 'the first', index: 0 }
    ])('editing $card card: refused, both stay as stored, Weekly report Verbatim', async ({ index }) => {
      const shown = await splitByAnEarlierDeletion();

      const refused = storageManager.updatePrompt(shown[index].id, { title: 'Edited', content: 'Edited text' }, { sharedWhenRead: true });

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

      await expect(storageManager.deletePrompt(shown[1].id, { sharedWhenRead: true })).rejects.toBeInstanceOf(PromptChangedError);
      await expect(storageManager.updatePrompt(shown[1].id, { title: 'Edited' }, { sharedWhenRead: true })).rejects.toBeInstanceOf(PromptChangedError);

      await bothAsStored();
    });

    it('a card of an id its read held once is deleted and edited by it, as before', async () => {
      await splitByAnEarlierDeletion();
      const [first, second] = await storageManager.getPrompts();

      await storageManager.updatePrompt(first.id, { title: 'Weekly report, edited' }, { sharedWhenRead: false });
      await storageManager.deletePrompt(second.id, { sharedWhenRead: false });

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
