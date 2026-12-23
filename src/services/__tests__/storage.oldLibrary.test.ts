import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { leaveRoom, storeBytes } from '../../test/helpers/full-storage';
import { pauseWrite, settle } from '../../test/utils/storageGates';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../types';
import { storedSize } from '../../utils/storageQuota';
import { StorageManager } from '../storage';

/**
 * A Library stored before 1.8.0, whose Prompts have no usage fields, in a storage full or nearly so
 * (My-Prompt-Manager-omo9). Each change to one Prompt wrote every Prompt back as it is read, 47 bytes longer each:
 * deleting a Prompt to free room added more than it freed, and Chrome refused it, so nothing could be deleted; an
 * edit that shortened its Prompt, which the Library cap does not check, took the Prompts past the cap. A write now
 * puts back each Prompt it does not change as it is stored, so a change takes the room of that change alone.
 *
 * Storage is counted and refused as Chrome does (leaveRoom).
 */

/** Two times Chrome writes in 18 bytes, 1.700000000123e+12: a move changes no Prompt's length by its time */
const CREATED = 1_700_000_000_123;
const NOW = 1_800_000_000_123;
const LIBRARY_CAP = 8_000_000;

/** A Prompt as a Release before 1.8.0 stored it */
const old = (id: string, fields: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  title: `Title of ${id}`,
  // Verbatim: the spaces and the line break around the text are the user's
  content: `  Content of ${id} \n`,
  category: DEFAULT_CATEGORY,
  createdAt: CREATED,
  updatedAt: CREATED,
  ...fields
});
/** The usage fields a use gives such a Prompt */
const FIRST_USE = ',"usageCount":1,"lastUsedAt":1.800000000123e+12'.length;

const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };
/** Shorter than Uncategorized: its deletion lengthens each of its Prompts */
const short: Category = { id: 'short', name: 'Job', color: '#DB2777' };
/** Longer than Uncategorized: its deletion shortens each of its Prompts */
const long: Category = { id: 'long', name: 'Research and writing', color: '#10B981' };

const storedPrompts = async (): Promise<Record<string, unknown>[]> =>
  (await chrome.storage.local.get('prompts')).prompts as Record<string, unknown>[];
const everything = (): Promise<Record<string, unknown>> => chrome.storage.local.get(null);

/** A StorageManager of its own context, as the popup and the side panel each have: its own memory, the shared storage and locks */
const context = (): StorageManager => Reflect.construct(StorageManager, []);

const STORAGE_FULL = { type: 'STORAGE_QUOTA_EXCEEDED' };

describe('StorageManager: a Library stored before 1.8.0, storage full (My-Prompt-Manager-omo9)', () => {
  let storage: StorageManager;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    storage = StorageManager.getInstance();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const seed = async (prompts: readonly unknown[], categories: readonly Category[] = [uncategorized, short, long]): Promise<void> => {
    await chrome.storage.local.set({ prompts, categories });
  };

  describe('a deletion', () => {
    it('of a Prompt frees its bytes and its comma, every other Prompt as stored, until the Library is empty', async () => {
      const library = Array.from({ length: 30 }, (_, i) => old(`old-${String(i)}`));
      await seed(library);
      await leaveRoom(0);

      for (let left = library; left.length > 0; left = left.slice(1)) {
        const before = await storeBytes();

        await storage.deletePrompt(left[0].id as string);

        expect(await storedPrompts()).toEqual(left.slice(1));
        expect((await storeBytes()) - before).toBe(-storedSize(left[0]) - (left.length > 1 ? 1 : 0));
      }
    });

    it('keeps an entry that is not a Prompt, and a field no reader knows', async () => {
      const kept = [old('kept', { note: 'Left by another Release', category: null }), { title: 'No id' }];
      await seed([old('deleted'), ...kept]);
      await leaveRoom(0);

      await storage.deletePrompt('deleted');

      expect(await storedPrompts()).toEqual(kept);
    });

    it('of a Category with a longer name than Uncategorized frees room, and its Undo puts everything back as it was', async () => {
      await seed([old('in-long-1', { category: long.name }), old('other'), old('in-long-2', { category: long.name })]);
      const before = await everything();
      const bytes = await storeBytes();
      await leaveRoom(0);

      const deleted = await storage.deleteCategory('long');

      expect(await storeBytes()).toBeLessThan(bytes);
      expect(await storedPrompts()).toEqual([
        old('in-long-1', { updatedAt: NOW }),
        old('other'),
        old('in-long-2', { updatedAt: NOW })
      ]);

      await expect(storage.restoreCategory(deleted)).resolves.toEqual(long);

      expect(await everything()).toEqual(before);
    });

    // The Category's entry is 46 bytes with its comma, and each of its Prompts takes 10 more
    it('of a Category with a shorter name takes the room its own Prompts take, and is refused without it, nothing changed', async () => {
      const inShort = Array.from({ length: 6 }, (_, i) => old(`in-short-${String(i)}`, { category: short.name }));
      const others = Array.from({ length: 20 }, (_, i) => old(`other-${String(i)}`));
      await seed([...inShort, ...others]);
      const needed = 10 * inShort.length - storedSize(short) - 1;
      expect(needed).toBeGreaterThan(0);
      const before = await everything();
      const giveRoomBack = await leaveRoom(needed - 1);

      await expect(storage.deleteCategory('short')).rejects.toMatchObject(STORAGE_FULL);

      expect(await everything()).toEqual(before);
      giveRoomBack();
      await leaveRoom(needed);

      const deleted = await storage.deleteCategory('short');

      expect((await storedPrompts()).slice(inShort.length)).toEqual(others);
      await storage.restoreCategory(deleted);
      expect(await everything()).toEqual(before);
    });
  });

  describe('a pin and a use', () => {
    it('pins a Prompt with room for the pin alone', async () => {
      const library = [old('pinned'), old('other-1'), old('other-2')];
      await seed(library);
      await leaveRoom(',"pinned":true'.length);

      await expect(storage.togglePinned('pinned')).resolves.toMatchObject({ pinned: true, usageCount: 0, lastUsedAt: CREATED });

      expect(await storedPrompts()).toEqual([{ ...library[0], pinned: true }, ...library.slice(1)]);
    });

    it('counts the first use of a Prompt with room for its own usage fields alone', async () => {
      const library = [old('used'), old('other-1'), old('other-2')];
      await seed(library);
      await leaveRoom(FIRST_USE);

      await expect(storage.incrementUsageCount('used')).resolves.toMatchObject({ usageCount: 1, lastUsedAt: NOW });

      expect(await storedPrompts()).toEqual([{ ...library[0], usageCount: 1, lastUsedAt: NOW }, ...library.slice(1)]);
    });
  });

  describe('a write refused or cut short', () => {
    const library = [old('first', { category: long.name }), old('second'), old('third')];
    const writes: Array<[string, (manager: StorageManager) => Promise<unknown>]> = [
      ['a deletion', (manager) => manager.deletePrompt('second')],
      ['an edit', (manager) => manager.updatePrompt('second', { content: 'S' })],
      ['a pin', (manager) => manager.togglePinned('second')],
      ['a use', (manager) => manager.incrementUsageCount('second')],
      ['the deletion of a Category', (manager) => manager.deleteCategory('long')],
      ['the rename of a Category', (manager) => manager.updateCategory('long', { name: 'R' })],
      ['a new Prompt', (manager) => manager.savePrompt({ title: 'New', content: 'New', category: DEFAULT_CATEGORY })]
    ];

    it.each(writes)('%s that storage rejects, whatever the reason, leaves the Library as it was, and goes through at the next try', async (_label, write) => {
      await seed(library);
      const before = await everything();
      vi.mocked(chrome.storage.local.set).mockRejectedValueOnce(new Error('IO error: the disk is gone'));

      await expect(write(storage)).rejects.toThrow();

      expect(await everything()).toEqual(before);
      await write(storage);
      const after = await storedPrompts();
      expect(after.find(({ id }) => id === 'third')).toEqual(old('third'));
    });
  });

  describe('with the popup and the side panel open at once', () => {
    it.each([
      ['the popup deletes, the side panel edits', (popup: StorageManager, panel: StorageManager) => [popup.deletePrompt('deleted'), panel.updatePrompt('edited', { content: 'Short' })]],
      ['the side panel edits, the popup deletes', (popup: StorageManager, panel: StorageManager) => [panel.updatePrompt('edited', { content: 'Short' }), popup.deletePrompt('deleted')]]
    ])('%s while the first write is held: both are stored, every other Prompt as it was', async (_label, act) => {
      const library = [old('kept-1'), old('deleted'), old('edited'), old('kept-2')];
      await seed(library);
      await leaveRoom(0);
      const held = pauseWrite('prompts');

      const both = Promise.all(act(context(), context()));
      await held.reached;
      await settle();
      held.resume();
      await both;

      expect(await storedPrompts()).toEqual([library[0], { ...library[2], content: 'Short', updatedAt: NOW }, library[3]]);
    });

    it('a deletion refused in one leaves the edit of the other, stored while it waited', async () => {
      const inShort = Array.from({ length: 6 }, (_, i) => old(`in-short-${String(i)}`, { category: short.name }));
      await seed([...inShort, old('edited')]);
      await leaveRoom(0);
      const held = pauseWrite('prompts');

      const edit = context().updatePrompt('edited', { title: 'Title of edite' });
      await held.reached;
      const deletion = context().deleteCategory('short');
      // Refused or not, never unhandled while the edit is awaited
      const refused = expect(deletion).rejects.toMatchObject(STORAGE_FULL);
      await settle();
      held.resume();
      await edit;
      await refused;

      expect(await storedPrompts()).toEqual([...inShort, old('edited', { title: 'Title of edite', updatedAt: NOW })]);
      expect((await everything()).categories).toEqual([uncategorized, short, long]);
    });
  });

  // 5,000 Prompts, as the My-Prompt-Manager-omo9 report: 235 KB of usage fields, which the cap did not count
  describe('at the Library cap, 8 MB', () => {
    const OLD_PROMPTS = 5000;
    /** 5,000 Prompts stored before 1.8.0 and `edited`, which take `under` bytes less than the cap */
    const libraryUnderTheCap = (under: number): Record<string, unknown>[] => {
      const prompts = Array.from({ length: OLD_PROMPTS }, (_, i) => old(`old-${String(i)}`, { content: 'x'.repeat(1400) }));
      const edited = (content: string) => old('edited', { content });
      const rest = LIBRARY_CAP - under - storedSize([...prompts, edited('')]);
      // Spread over the Prompts: one content holds 20,000 characters at most
      const each = Math.floor((rest - 100) / OLD_PROMPTS);
      const filled = prompts.map((prompt) => ({ ...prompt, content: 'x'.repeat(1400 + each) }));
      const library = [...filled, edited('y'.repeat(rest - each * OLD_PROMPTS))];
      expect(storedSize(library)).toBe(LIBRARY_CAP - under);
      return library;
    };

    it('an edit that shortens a Prompt leaves the Prompts under it, shorter by what it took away', { timeout: 60_000 }, async () => {
      const library = libraryUnderTheCap(10);
      await seed(library);

      await storage.updatePrompt('edited', { content: 'y'.repeat(50) });

      const after = await storedPrompts();
      const shortened = (library[OLD_PROMPTS].content as string).length - 50;
      expect(shortened).toBeGreaterThan(0);
      expect(storedSize(after)).toBe(LIBRARY_CAP - 10 - shortened);
      expect(after.slice(0, OLD_PROMPTS)).toEqual(library.slice(0, OLD_PROMPTS));
    });

    it('a restored Prompt shorter than the one it replaces leaves the Prompts under it too', { timeout: 60_000 }, async () => {
      const library = libraryUnderTheCap(10);
      await seed(library);
      const backup = { ...library[OLD_PROMPTS], content: 'y'.repeat(50) } as unknown as Prompt;

      await storage.importPrompts([backup], { imported: () => undefined, refused: () => undefined });

      const after = await storedPrompts();
      expect(after[OLD_PROMPTS]).toMatchObject({ id: 'edited', content: 'y'.repeat(50) });
      expect(storedSize(after)).toBeLessThan(LIBRARY_CAP - 10);
      expect(after.slice(0, OLD_PROMPTS)).toEqual(library.slice(0, OLD_PROMPTS));
    });

    it('an edit that lengthens a Prompt goes to the cap, and is refused a byte past it, nothing written', { timeout: 60_000 }, async () => {
      const library = libraryUnderTheCap(10);
      await seed(library);
      const content = library[OLD_PROMPTS].content as string;

      await expect(storage.updatePrompt('edited', { content: `${content}${'z'.repeat(11)}` })).rejects.toMatchObject(STORAGE_FULL);
      expect((await storedPrompts())[OLD_PROMPTS]).toEqual(library[OLD_PROMPTS]);

      await storage.updatePrompt('edited', { content: `${content}${'z'.repeat(10)}` });
      expect(storedSize(await storedPrompts())).toBe(LIBRARY_CAP);
    });
  });
});
