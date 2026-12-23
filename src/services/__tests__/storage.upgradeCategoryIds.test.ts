import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildPrompt } from '../../test/builders';
import { leaveRoom } from '../../test/helpers/full-storage';
import { type Category, DEFAULT_CATEGORY, type Prompt } from '../../types';
import { StorageManager } from '../storage';

/**
 * The upgrade pass between a refused read of the Categories and the user's action (My-Prompt-Manager-pj9s).
 * Three Categories, the second and the third under one id, which only a hand edit leaves, and the first two
 * apart by a Hidden character, or an outer space, alone. With storage full, the read cannot store the new id of
 * the third: it returns it, and the second stays under the one they share (mendedCategories,
 * My-Prompt-Manager-c5p0). The pass, in the service worker, then merged the second into the first and left the
 * third the shared id, which the screen shows on the second: deleting, renaming or recoloring the second changed
 * the third, and its Prompts moved with it.
 */

const uncategorized: Category = { id: 'default', name: DEFAULT_CATEGORY };

/** The three Categories of a shape, by the name of each, `shared` the id of the last two */
const library = (names: readonly [string, string, string], first: string, shared: string): Category[] => [
  { id: first, name: names[0], color: '#DB2777' },
  { id: shared, name: names[1], color: '#10B981' },
  { id: shared, name: names[2], color: '#0F766E' }
];

const SHAPES: ReadonlyArray<{ shape: string; names: readonly [string, string, string] }> = [
  { shape: 'a Hidden character', names: ['Foo', 'Foo\u200B', 'Bar'] },
  { shape: 'an outer space', names: ['Work', ' Work', 'Notes'] }
];

/** Ids as the extension makes them, which a new one replaces without a byte more, and hand-written ones, which it lengthens */
const IDS = [
  { ids: 'UUIDs', first: '0b9f5a8e-6d57-4a06-9a55-0c9a3b1d2e4f', shared: 'c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e5f' },
  { ids: 'short ids', first: 'x', shared: 's' }
];

const DEFAULTS = [{ stored: 'stored', before: [uncategorized] }, { stored: 'missing', before: [] }];

/** Storage refuses the read's write in each: with UUIDs and the default Category stored, it adds no byte, so it is stored */
const CASES = SHAPES.flatMap(shape => IDS.flatMap(ids => DEFAULTS.map(byDefault => ({ ...shape, ...ids, ...byDefault }))))
  .filter(({ ids, stored }) => ids === 'short ids' || stored === 'missing');

const RECOLORED = '#1D4ED8';
const ACTIONS: ReadonlyArray<{ action: string; write: (storage: StorageManager, id: string) => Promise<unknown>; change: (category: Category) => Category[]; moves: string | undefined }> = [
  { action: 'a deletion', write: (storage, id) => storage.deleteCategory(id), change: () => [], moves: DEFAULT_CATEGORY },
  { action: 'a rename', write: (storage, id) => storage.updateCategory(id, { name: 'Renamed' }), change: category => [{ ...category, name: 'Renamed' }], moves: 'Renamed' },
  { action: 'a new color', write: (storage, id) => storage.updateCategory(id, { color: RECOLORED }), change: category => [{ ...category, color: RECOLORED }], moves: undefined }
];

const promptIn = (category: string, at: number): Prompt => buildPrompt({ id: `prompt-${String(at)}`, title: `In ${category.trim()} ${String(at)}`, category });

interface Library { categories: Category[]; prompts: Prompt[] }
const storedLibrary = async (): Promise<Library> => (await chrome.storage.local.get(['categories', 'prompts'])) as unknown as Library;
const namesOf = (prompts: readonly Prompt[]): string[] => prompts.map(prompt => prompt.category);

/** A StorageManager of its own context, the service worker's here: its own memory, the shared storage and locks */
const context = (): StorageManager => Reflect.construct(StorageManager, []);

describe('StorageManager.upgradeStoredData between a refused read of the Categories and an action (My-Prompt-Manager-pj9s)', () => {
  let storage: StorageManager;

  beforeEach(() => {
    storage = StorageManager.getInstance();
  });

  /** Seeds the Library, one Prompt in each Category, and reads its Categories with storage full to the byte */
  const readFull = async (categories: readonly Category[], fields: Partial<Prompt> = {}): Promise<{ shown: Category[]; giveRoomBack: () => void }> => {
    await chrome.storage.local.clear();
    await chrome.storage.local.set({ categories, prompts: categories.map(({ name }, at) => ({ ...promptIn(name, at), ...fields })) });
    const giveRoomBack = await leaveRoom(0);
    const shown = await storage.getCategories();
    // The read could not store the ids it returns
    expect((await storedLibrary()).categories).toEqual(categories);
    return { shown, giveRoomBack };
  };

  for (const { action, write, change, moves } of ACTIONS) {
    it.each(CASES.flatMap(it => [
      { ...it, room: 'the room freed before the pass', freed: 'before' },
      { ...it, room: 'the room freed after it', freed: 'after' }
    ]))(`names apart by $shape, $ids, the default Category $stored, $room: ${action} reaches the Category shown, or is refused, never another`, async ({ names, first, shared, before, freed }) => {
      const reached: string[] = [];
      const rows = library(names, first, shared);
      for (const [row, chosenAsStored] of rows.entries()) {
        const { shown, giveRoomBack } = await readFull([...before, ...rows]);
        const chosen = shown[before.length + row];
        expect(chosen.name).toBe(chosenAsStored.name);
        if (freed === 'before') { giveRoomBack(); }
        await context().upgradeStoredData();
        giveRoomBack();
        const passed = await storedLibrary();

        const done = await write(storage, chosen.id).then(() => true, (error: unknown) => {
          expect(error).toMatchObject({ type: 'VALIDATION_ERROR', message: `Category with id ${chosen.id} not found` });
          return false;
        });

        const which = `${chosen.name}, row ${String(row + 1)}`;
        const after = await storedLibrary();
        const others = (categories: readonly Category[]): Category[] => categories.filter(({ name }) => name !== chosen.name && name !== 'Renamed' && name !== DEFAULT_CATEGORY);
        // By its name and its color: an id the pass could not store is stored by the write
        const looks = (categories: readonly Category[]): Partial<Category>[] => categories.map(({ name, color }) => ({ name, color }));
        expect(looks(others(after.categories)), which).toEqual(looks(others(passed.categories)));
        if (done) {
          reached.push(chosen.name);
          expect(looks(after.categories.filter(({ name }) => name === chosen.name || name === 'Renamed')), which).toEqual(looks(change(chosen)));
          expect(namesOf(after.prompts), which).toEqual(namesOf(passed.prompts).map(name => (name === chosen.name && moves !== undefined ? moves : name)));
        } else {
          expect(namesOf(after.prompts), which).toEqual(namesOf(passed.prompts));
        }
      }
      // Refused is not enough for the two the pass keeps: each is reached
      expect(reached).toEqual(expect.arrayContaining([names[0], names[2]]));
    });
  }

  it.each(CASES)('names apart by $shape, $ids, the default Category $stored: the pass completes with storage full, and once there is room it has cleaned and merged them, each Category under the id the screen shows', async ({ names, first, shared, before }) => {
    const { shown, giveRoomBack } = await readFull([...before, ...library(names, first, shared)], { content: 'Bo\u200Bdy' });

    await expect(context().upgradeStoredData()).resolves.toMatchObject({ promptsChanged: true });

    // The text is cleaned whatever the room
    const { prompts } = await storedLibrary();
    expect(prompts.map(({ content }) => content)).toEqual(prompts.map(() => 'Body'));

    giveRoomBack();
    await context().upgradeStoredData();

    const passed = await storedLibrary();
    expect(passed.categories).toEqual([...before, shown[before.length], shown[before.length + 2]]);
    expect(namesOf(passed.prompts)).toEqual([...before.map(({ name }) => name), names[0], names[0], names[2]]);
    vi.mocked(chrome.storage.local.set).mockClear();
    await expect(context().upgradeStoredData()).resolves.toEqual({ promptsChanged: false, categoriesChanged: false });
    expect(chrome.storage.local.set).not.toHaveBeenCalled();
  });

  // Foo cleaned is the name of the third, which a read showed under an id made from that name: the merged one keeps
  // the id it was shown under, never the third's
  it('a Category cleaned into the name of the next, both under the id of a first: the one kept has the id the screen shows it under, and the other is refused', async () => {
    const stored: Category[] = [{ id: 's', name: 'Notes' }, { id: 's', name: 'Foo\u200B', color: '#DB2777' }, { id: 's', name: 'Foo', color: '#10B981' }];
    const { shown, giveRoomBack } = await readFull(stored);
    giveRoomBack();

    await context().upgradeStoredData();

    const passed = await storedLibrary();
    expect(passed.categories).toEqual([shown[0], { ...shown[1], name: 'Foo' }]);
    await expect(storage.deleteCategory(shown[2].id)).rejects.toThrow('not found');
    expect(namesOf((await storedLibrary()).prompts)).toEqual(['Notes', 'Foo', 'Foo']);
  });
});

/**
 * What the pass writes when Chrome refuses its write for lack of room, beside the new ids of Prompts that share one
 * (My-Prompt-Manager-i495, storage.sharedPromptIds.test.ts): the titles and the contents, cleaned, which only take
 * bytes away. It failed, at every startup, and cleaned nothing.
 */
describe('StorageManager.upgradeStoredData with storage full (My-Prompt-Manager-pj9s)', () => {
  const settings = { defaultCategory: '\u200B', sortOrder: 'updatedAt' };
  const { id: _id, ...withoutId } = buildPrompt({ title: 'Hid\u200Bden', category: 'Work' });

  it.each([
    { repair: 'an id for a Prompt stored without one', categories: [uncategorized], prompts: [withoutId], cleaned: [{ ...withoutId, title: 'Hidden' }] },
    {
      repair: 'Uncategorized for the Prompts of a Category whose name cleaning empties',
      categories: [uncategorized, { id: 'empty', name: '\u200B' }],
      prompts: Array.from({ length: 9 }, (_, at) => ({ ...promptIn('\u200B', at), title: 'Ti\u200Btle' })),
      cleaned: Array.from({ length: 9 }, (_, at) => ({ ...promptIn('\u200B', at), title: 'Title' }))
    }
  ])('$repair, which adds more bytes than the cleaning frees: the text is cleaned, the Categories, their names and the settings stay as stored, and the next pass with room repairs the rest', async ({ categories, prompts, cleaned }) => {
    await chrome.storage.local.set({ categories, prompts, settings });
    const giveRoomBack = await leaveRoom(0);

    await expect(context().upgradeStoredData()).resolves.toEqual({ promptsChanged: true, categoriesChanged: false });

    expect(await chrome.storage.local.get(['categories', 'prompts', 'settings'])).toEqual({ categories, prompts: cleaned, settings });

    giveRoomBack();
    await context().upgradeStoredData();

    const passed = await storedLibrary();
    expect(passed.categories).toEqual([uncategorized]);
    expect(passed.prompts.map(({ id }) => typeof id)).toEqual(prompts.map(() => 'string'));
    expect(passed.prompts.some(({ category }) => category === '\u200B')).toBe(false);
  });

  it('nothing to clean in the text: it resolves, nothing written', async () => {
    await chrome.storage.local.set({ categories: [uncategorized], prompts: [{ ...withoutId, title: 'Hidden' }], settings: { defaultCategory: DEFAULT_CATEGORY } });
    const before = await chrome.storage.local.get(null);
    await leaveRoom(0);

    await expect(context().upgradeStoredData()).resolves.toEqual({ promptsChanged: false, categoriesChanged: false });

    expect(await chrome.storage.local.get(null)).toEqual(before);
  });

  it('refused for another reason than the room: it fails at once, nothing written', async () => {
    await chrome.storage.local.set({ categories: [uncategorized], prompts: [withoutId] });
    vi.mocked(chrome.storage.local.set).mockClear().mockRejectedValueOnce(new Error('An unexpected error occurred'));

    await expect(context().upgradeStoredData()).rejects.toMatchObject({ type: 'VALIDATION_ERROR' });

    expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
    expect((await storedLibrary()).prompts).toEqual([withoutId]);
  });
});
